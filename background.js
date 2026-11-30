import { hashPin, isValidPin, verifyPin } from './lib/crypto.js';
import {
  DEFAULT_BACKOFF,
  DEFAULT_SETTINGS,
  computeNextBackoff,
  extractSlotId,
  getRemainingCooldownMs,
  isLockPageUrl,
  normalizeRestorableUrl,
  normalizeSettings,
  shouldSkipLockingUrl,
} from './lib/policy.js';

const LOCK_PAGE_BASE = chrome.runtime.getURL('lock.html');
const GATE_URL = `${LOCK_PAGE_BASE}?gate=1`;
const EXT_ORIGIN = new URL(LOCK_PAGE_BASE).origin;

const LOCAL_KEYS = {
  PIN_CONFIG: 'pinConfig',
  BACKOFF: 'backoff',
  SETTINGS: 'settings',
  SAVED_URLS: 'savedUrls',
};

const SESSION_KEYS = {
  UNLOCKED: 'unlocked',
  TAB_SLOTS: 'tabSlots',
  WINDOW_LOCK: 'windowLock',
};

// Serialize state-mutating operations to prevent race conditions across concurrent tab events.
let opQueue = Promise.resolve();
function enqueue(fn) {
  const next = opQueue.then(fn, fn);
  opQueue = next.catch(() => {});
  return next;
}

const inFlightTabLocks = new Set();

// Keep window changes ordered with unlocking; Chrome events may arrive during any API call.
let presentationQueue = Promise.resolve();
function present(fn) {
  const next = presentationQueue.then(fn, fn);
  presentationQueue = next.catch(() => {});
  return next;
}

async function getWindowLock() {
  const data = await chrome.storage.session.get(SESSION_KEYS.WINDOW_LOCK);
  return data[SESSION_KEYS.WINDOW_LOCK] || { gateId: null, windows: {}, focusedId: null };
}

async function saveWindowLock(state) {
  await chrome.storage.session.set({ [SESSION_KEYS.WINDOW_LOCK]: state });
}

function gateTab(win) {
  return (win.tabs || []).find(t => (t.pendingUrl || t.url) === GATE_URL);
}

function findGate(windows, state) {
  return windows.find(w => w.type === 'popup' && w.id === state.gateId)
    || windows.find(w => w.type === 'popup' && gateTab(w));
}

async function ensureLockWindow(forceFocus = false) {
  if (!(await isLocked())) return;
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal', 'popup'] });
  const state = await getWindowLock();
  let gate = findGate(windows, state);
  const ordinary = windows.filter(w => w.id !== gate?.id);
  if (!gate && !ordinary.length) return;

  // Persist original states before minimizing. Session storage survives MV3 worker suspension.
  for (const win of ordinary) {
    if (typeof win.id !== 'number') continue;
    if (!(win.id in state.windows)) state.windows[win.id] = win.state || 'normal';
    if (win.focused && state.focusedId === null) state.focusedId = win.id;
  }
  await saveWindowLock(state);

  if (!gate) {
    // A fullscreen popup has no tab strip, address bar or bookmarks bar.
    // Keep normal windows available as a fallback if popup creation is rejected.
    try {
      gate = await chrome.windows.create({ url: GATE_URL, type: 'popup', state: 'fullscreen', focused: true });
    } catch {
      try {
        gate = await chrome.windows.create({ url: GATE_URL, type: 'popup', focused: true });
      } catch {
        return;
      }
    }
    if (typeof gate?.id !== 'number') return;
    state.gateId = gate.id;
    await saveWindowLock(state);
  } else {
    state.gateId = gate.id;
    await saveWindowLock(state);
    if (!gateTab(gate)) {
      const tab = (gate.tabs || [])[0];
      try {
        if (typeof tab?.id === 'number') await chrome.tabs.update(tab.id, { url: GATE_URL });
        else await chrome.tabs.create({ windowId: gate.id, url: GATE_URL });
      } catch {
        return;
      }
    }
  }

  for (const win of ordinary) {
    if (typeof win.id !== 'number' || win.state === 'minimized') continue;
    try {
      await chrome.windows.update(win.id, { state: 'minimized' });
    } catch {
      // Window may already have been closed.
    }
  }

  // Do not repeatedly steal focus from other Windows applications.
  const needsFocus = forceFocus || ordinary.some(w => w.focused);
  if (gate.state !== 'fullscreen' || (needsFocus && !gate.focused)) {
    try {
      await chrome.windows.update(gate.id, {
        state: 'fullscreen',
        ...(needsFocus ? { focused: true } : {}),
      });
    } catch {
      // Popup mode remains available if fullscreen is unsupported.
    }
  }
}

async function restoreWindows() {
  const state = await getWindowLock();
  const windows = await chrome.windows.getAll({ populate: true, windowTypes: ['normal', 'popup'] });
  const gate = findGate(windows, state);
  const ordinary = windows.filter(w => w.id !== gate?.id);
  let visible = false;
  for (const win of ordinary) {
    const original = state.windows[win.id] || 'normal';
    if (original === 'minimized') continue;
    try {
      await chrome.windows.update(win.id, { state: original });
      visible = true;
    } catch {
      // Window may have been closed during restoration.
    }
  }
  const preferred = ordinary.find(w => w.id === state.focusedId && state.windows[w.id] !== 'minimized')
    || ordinary.find(w => state.windows[w.id] !== 'minimized') || ordinary[0];
  if (preferred) {
    try {
      await chrome.windows.update(preferred.id, visible ? { focused: true } : { state: 'normal', focused: true });
    } catch { /* Window may have been closed. */ }
  } else {
    // A restored popup may be the only window after a browser restart.
    await chrome.windows.create({ type: 'normal', focused: true });
  }
  if (gate) await chrome.windows.remove(gate.id).catch(() => {});
  await chrome.storage.session.remove(SESSION_KEYS.WINDOW_LOCK);
}

async function getLocalState() {
  const data = await chrome.storage.local.get([
    LOCAL_KEYS.PIN_CONFIG,
    LOCAL_KEYS.BACKOFF,
    LOCAL_KEYS.SETTINGS,
    LOCAL_KEYS.SAVED_URLS,
  ]);
  return {
    pinConfig: data[LOCAL_KEYS.PIN_CONFIG] || null,
    backoff: data[LOCAL_KEYS.BACKOFF] || { ...DEFAULT_BACKOFF },
    settings: normalizeSettings(data[LOCAL_KEYS.SETTINGS] || DEFAULT_SETTINGS),
    savedUrls: data[LOCAL_KEYS.SAVED_URLS] || {},
  };
}

async function getSessionState() {
  const data = await chrome.storage.session.get([
    SESSION_KEYS.UNLOCKED,
    SESSION_KEYS.TAB_SLOTS,
  ]);
  return {
    unlocked: data[SESSION_KEYS.UNLOCKED] === true,
    tabSlots: data[SESSION_KEYS.TAB_SLOTS] || {},
  };
}

async function isLocked() {
  const [{ pinConfig }, { unlocked }] = await Promise.all([
    getLocalState(),
    getSessionState(),
  ]);
  return Boolean(pinConfig) && !unlocked;
}

async function updateActionIndicator() {
  const [{ pinConfig }, { unlocked }] = await Promise.all([
    getLocalState(),
    getSessionState(),
  ]);
  if (!pinConfig) {
    await chrome.action.setTitle({ title: 'PIN-Sperre einrichten' });
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: '#4f8cff' });
    return;
  }
  if (!unlocked) {
    await chrome.action.setTitle({ title: 'Browser ist gesperrt' });
    await chrome.action.setBadgeText({ text: 'LOCK' });
    await chrome.action.setBadgeBackgroundColor({ color: '#c63b3b' });
  } else {
    await chrome.action.setTitle({ title: 'Browser sofort sperren' });
    await chrome.action.setBadgeText({ text: '' });
  }
}

async function configureIdleMonitor() {
  const { settings } = await getLocalState();
  const intervalSeconds = settings.autoLockMinutes > 0
    ? Math.max(15, settings.autoLockMinutes * 60)
    : 60;
  try {
    chrome.idle.setDetectionInterval(intervalSeconds);
  } catch {
    // Ignore if Chrome rejects interval during transient startup states.
  }
}

async function lockSingleTab(tab) {
  if (!tab || typeof tab.id !== 'number') {
    return;
  }
  if (!(await isLocked())) {
    return;
  }

  const candidateUrl = tab.pendingUrl || tab.url || '';
  if (candidateUrl === GATE_URL || shouldSkipLockingUrl(candidateUrl)) {
    return;
  }

  if (isLockPageUrl(candidateUrl, LOCK_PAGE_BASE)) {
    const existingSlot = extractSlotId(candidateUrl, LOCK_PAGE_BASE);
    if (existingSlot) {
      await enqueue(async () => {
        const { tabSlots } = await getSessionState();
        if (tabSlots[tab.id] !== existingSlot) {
          tabSlots[tab.id] = existingSlot;
          await chrome.storage.session.set({ [SESSION_KEYS.TAB_SLOTS]: tabSlots });
        }
      });
      return;
    }
    // Bare lock.html (e.g., left open after setup) gets a fresh slot so it reloads into lock UI.
  }

  if (inFlightTabLocks.has(tab.id)) {
    return;
  }
  inFlightTabLocks.add(tab.id);

  try {
    const slotId = await enqueue(async () => {
      const [{ savedUrls }, { tabSlots }] = await Promise.all([
        getLocalState(),
        getSessionState(),
      ]);

      let slot = tabSlots[tab.id];
      if (!slot || !savedUrls[slot]) {
        slot = crypto.randomUUID();
        savedUrls[slot] = normalizeRestorableUrl(candidateUrl, EXT_ORIGIN);
        tabSlots[tab.id] = slot;
        await Promise.all([
          chrome.storage.local.set({ [LOCAL_KEYS.SAVED_URLS]: savedUrls }),
          chrome.storage.session.set({ [SESSION_KEYS.TAB_SLOTS]: tabSlots }),
        ]);
      }
      return slot;
    });

    // Re-check lock status right before redirecting in case unlock happened mid-flight.
    if (!(await isLocked())) {
      return;
    }

    const lockUrl = `${LOCK_PAGE_BASE}?s=${encodeURIComponent(slotId)}`;
    await chrome.tabs.update(tab.id, { url: lockUrl });
  } catch {
    // Tab may have been closed or is a restricted internal target.
  } finally {
    inFlightTabLocks.delete(tab.id);
  }
}

async function enforceLockedPresentation(forceFocus = false) {
  if (!(await isLocked())) return;
  // Hide regular browser chrome before redirecting its tabs.
  await ensureLockWindow(forceFocus);
  await updateActionIndicator();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map(tab => lockSingleTab(tab)));
}

function enforceLockAllTabs(forceFocus = false) {
  return present(async () => {
    if (await isLocked()) {
      await enforceLockedPresentation(forceFocus);
    } else {
      await updateActionIndicator();
    }
  });
}

async function lockBrowser() {
  const { pinConfig } = await getLocalState();
  if (!pinConfig) {
    return { ok: false, error: 'NO_PIN' };
  }
  return present(async () => {
    await chrome.storage.session.set({ [SESSION_KEYS.UNLOCKED]: false });
    await enforceLockedPresentation(true);
    return { ok: true };
  });
}

async function unlockBrowser() {
  return present(async () => {
  await chrome.storage.session.set({ [SESSION_KEYS.UNLOCKED]: true });
  await updateActionIndicator();
  await configureIdleMonitor();

  const [{ savedUrls }, { tabSlots }, tabs] = await Promise.all([
    getLocalState(),
    getSessionState(),
    chrome.tabs.query({}),
  ]);

  const windowState = await getWindowLock();
  const restoreTasks = tabs.map(async (tab) => {
    if (tab.windowId === windowState.gateId) return;
    if (typeof tab.id !== 'number') {
      return;
    }
    const url = tab.pendingUrl || tab.url || '';
    if (!isLockPageUrl(url, LOCK_PAGE_BASE)) {
      return;
    }
    const slotId = extractSlotId(url, LOCK_PAGE_BASE) || tabSlots[tab.id];
    const targetUrl = (slotId && savedUrls[slotId]) ? savedUrls[slotId] : 'chrome://newtab/';
    try {
      await chrome.tabs.update(tab.id, { url: targetUrl });
    } catch {
      try {
        await chrome.tabs.update(tab.id, { url: 'chrome://newtab/' });
      } catch {
        // Tab closed during restore.
      }
    }
  });

  await Promise.all(restoreTasks);

  await enqueue(async () => {
    await Promise.all([
      chrome.storage.local.set({ [LOCAL_KEYS.SAVED_URLS]: {} }),
      chrome.storage.session.set({ [SESSION_KEYS.TAB_SLOTS]: {} }),
    ]);
  });
  await restoreWindows();
  });
}

async function verifyPinWithBackoff(pin) {
  return enqueue(async () => {
    const { pinConfig, backoff } = await getLocalState();
    if (!pinConfig) {
      return { ok: false, error: 'NO_PIN' };
    }

    const now = Date.now();
    const remainingMs = getRemainingCooldownMs(backoff, now);
    if (remainingMs > 0) {
      return {
        ok: false,
        error: 'COOLDOWN',
        retryAfterMs: remainingMs,
        lockedUntil: backoff.lockedUntil,
        failedAttempts: backoff.failedAttempts,
      };
    }

    if (!isValidPin(pin)) {
      return { ok: false, error: 'INVALID_FORMAT' };
    }

    const matched = await verifyPin(pin, pinConfig);
    if (matched) {
      await chrome.storage.local.set({ [LOCAL_KEYS.BACKOFF]: { ...DEFAULT_BACKOFF } });
      return { ok: true };
    }

    const next = computeNextBackoff(backoff, Date.now());
    const nextBackoff = {
      failedAttempts: next.failedAttempts,
      lockedUntil: next.lockedUntil,
    };
    await chrome.storage.local.set({ [LOCAL_KEYS.BACKOFF]: nextBackoff });
    return {
      ok: false,
      error: 'WRONG_PIN',
      retryAfterMs: next.delayMs,
      lockedUntil: next.lockedUntil,
      failedAttempts: next.failedAttempts,
    };
  });
}

async function openSetupTab() {
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => isLockPageUrl(t.url || t.pendingUrl || '', LOCK_PAGE_BASE));
  if (existing && typeof existing.id === 'number') {
    await chrome.tabs.update(existing.id, { active: true });
    if (typeof existing.windowId === 'number') {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    return;
  }
  await chrome.tabs.create({ url: LOCK_PAGE_BASE });
}

// --- Lifecycle & Event Listeners ---

chrome.runtime.onInstalled.addListener(async () => {
  await configureIdleMonitor();
  const { pinConfig } = await getLocalState();
  await updateActionIndicator();
  if (!pinConfig) {
    await openSetupTab();
  } else {
    await enforceLockAllTabs();
  }
});

chrome.runtime.onStartup.addListener(async () => {
  await configureIdleMonitor();
  await enforceLockAllTabs();
});

chrome.tabs.onCreated.addListener(() => {
  void enforceLockAllTabs().catch(() => {});
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if ((changeInfo.url || changeInfo.status === 'loading') && (tab.pendingUrl || tab.url) !== GATE_URL) {
    void present(async () => {
      if (!(await isLocked())) return;
      const state = await getWindowLock();
      if (tab.windowId === state.gateId) await ensureLockWindow();
      else await lockSingleTab(tab);
    }).catch(() => {});
  }
});

chrome.tabs.onReplaced.addListener(async (addedTabId) => {
  try {
    const tab = await chrome.tabs.get(addedTabId);
    await present(async () => { await lockSingleTab(tab); });
  } catch {
    // Tab already gone.
  }
});

chrome.windows.onCreated.addListener(() => {
  void enforceLockAllTabs().catch(() => {});
});

chrome.windows.onFocusChanged.addListener(windowId => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) void enforceLockAllTabs().catch(() => {});
});

chrome.windows.onBoundsChanged.addListener(win => {
  if (win.state !== 'minimized') void enforceLockAllTabs().catch(() => {});
});

chrome.windows.onRemoved.addListener(() => {
  void enforceLockAllTabs().catch(() => {});
});

chrome.action.onClicked.addListener(async () => {
  const { pinConfig } = await getLocalState();
  if (!pinConfig) {
    await openSetupTab();
    return;
  }
  if (await isLocked()) {
    await enforceLockAllTabs(true);
  } else {
    await lockBrowser();
  }
});

chrome.idle.onStateChanged.addListener(async (newState) => {
  const { pinConfig, settings } = await getLocalState();
  if (!pinConfig) {
    return;
  }
  if (await isLocked()) {
    return;
  }
  if (newState === 'locked' && settings.lockOnScreenLock) {
    await lockBrowser();
    return;
  }
  if (newState === 'idle' && settings.autoLockMinutes > 0) {
    await lockBrowser();
  }
});

// --- Message API (used by lock.html and options.html) ---

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender || sender.id !== chrome.runtime.id) {
    sendResponse({ ok: false, error: 'FORBIDDEN' });
    return false;
  }

  handleMessage(message)
    .then((res) => sendResponse(res))
    .catch(() => sendResponse({ ok: false, error: 'INTERNAL_ERROR' }));
  return true;
});

async function handleMessage(message) {
  switch (message?.type) {
    case 'GET_STATUS': {
      const [{ pinConfig, backoff, settings }, { unlocked }] = await Promise.all([
        getLocalState(),
        getSessionState(),
      ]);
      const configured = Boolean(pinConfig);
      const locked = configured && !unlocked;
      return {
        ok: true,
        configured,
        locked,
        retryAfterMs: getRemainingCooldownMs(backoff),
        lockedUntil: backoff.lockedUntil || 0,
        failedAttempts: backoff.failedAttempts || 0,
        settings,
      };
    }

    case 'SETUP_PIN': {
      const { pin } = message;
      if (!isValidPin(pin)) {
        return { ok: false, error: 'INVALID_FORMAT' };
      }
      return enqueue(async () => {
        const { pinConfig } = await getLocalState();
        if (pinConfig) {
          return { ok: false, error: 'ALREADY_CONFIGURED' };
        }
        const hashed = await hashPin(pin);
        await chrome.storage.local.set({
          [LOCAL_KEYS.PIN_CONFIG]: hashed,
          [LOCAL_KEYS.BACKOFF]: { ...DEFAULT_BACKOFF },
        });
        await chrome.storage.session.set({ [SESSION_KEYS.UNLOCKED]: true });
        await updateActionIndicator();
        await configureIdleMonitor();
        return { ok: true };
      });
    }

    case 'UNLOCK': {
      const result = await verifyPinWithBackoff(message.pin);
      if (!result.ok) {
        return result;
      }
      await unlockBrowser();
      return { ok: true };
    }

    case 'VERIFY_PIN': {
      return verifyPinWithBackoff(message.pin);
    }

    case 'CHANGE_PIN': {
      const { currentPin, newPin } = message;
      if (!isValidPin(newPin)) {
        return { ok: false, error: 'INVALID_NEW_PIN' };
      }
      const check = await verifyPinWithBackoff(currentPin);
      if (!check.ok) {
        return check;
      }
      return enqueue(async () => {
        const hashed = await hashPin(newPin);
        await chrome.storage.local.set({
          [LOCAL_KEYS.PIN_CONFIG]: hashed,
          [LOCAL_KEYS.BACKOFF]: { ...DEFAULT_BACKOFF },
        });
        return { ok: true };
      });
    }

    case 'UPDATE_SETTINGS': {
      const { currentPin, settings } = message;
      const check = await verifyPinWithBackoff(currentPin);
      if (!check.ok) {
        return check;
      }
      const normalized = normalizeSettings(settings);
      await chrome.storage.local.set({ [LOCAL_KEYS.SETTINGS]: normalized });
      await configureIdleMonitor();
      return { ok: true, settings: normalized };
    }

    case 'LOCK_NOW': {
      return lockBrowser();
    }

    default:
      return { ok: false, error: 'UNKNOWN_MESSAGE' };
  }
}

// Run idempotent startup check whenever the Service Worker wakes up.
void (async () => {
  await configureIdleMonitor();
  await enforceLockAllTabs();
})();
