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
};

// Serialize state-mutating operations to prevent race conditions across concurrent tab events.
let opQueue = Promise.resolve();
function enqueue(fn) {
  const next = opQueue.then(fn, fn);
  opQueue = next.catch(() => {});
  return next;
}

const inFlightTabLocks = new Set();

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
  if (shouldSkipLockingUrl(candidateUrl)) {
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

async function enforceLockAllTabs() {
  if (!(await isLocked())) {
    await updateActionIndicator();
    return;
  }
  await updateActionIndicator();
  const tabs = await chrome.tabs.query({});
  await Promise.all(tabs.map((tab) => lockSingleTab(tab)));
}

async function lockBrowser() {
  const { pinConfig } = await getLocalState();
  if (!pinConfig) {
    return { ok: false, error: 'NO_PIN' };
  }
  await chrome.storage.session.set({ [SESSION_KEYS.UNLOCKED]: false });
  await enforceLockAllTabs();
  return { ok: true };
}

async function unlockBrowser() {
  await chrome.storage.session.set({ [SESSION_KEYS.UNLOCKED]: true });
  await updateActionIndicator();
  await configureIdleMonitor();

  const [{ savedUrls }, { tabSlots }, tabs] = await Promise.all([
    getLocalState(),
    getSessionState(),
    chrome.tabs.query({}),
  ]);

  const restoreTasks = tabs.map(async (tab) => {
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

chrome.tabs.onCreated.addListener((tab) => {
  void lockSingleTab(tab);
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (changeInfo.url || changeInfo.status === 'loading') {
    void lockSingleTab(tab);
  }
});

chrome.tabs.onReplaced.addListener(async (addedTabId) => {
  try {
    const tab = await chrome.tabs.get(addedTabId);
    await lockSingleTab(tab);
  } catch {
    // Tab already gone.
  }
});

chrome.windows.onCreated.addListener(async (win) => {
  if (!(await isLocked()) || typeof win.id !== 'number') {
    return;
  }
  const tabs = await chrome.tabs.query({ windowId: win.id });
  await Promise.all(tabs.map((tab) => lockSingleTab(tab)));
});

chrome.action.onClicked.addListener(async () => {
  const { pinConfig } = await getLocalState();
  if (!pinConfig) {
    await openSetupTab();
    return;
  }
  if (await isLocked()) {
    await enforceLockAllTabs();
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
