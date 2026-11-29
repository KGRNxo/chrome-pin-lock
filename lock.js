import { PIN_LENGTH, isValidPin } from './lib/crypto.js';

const titleEl = document.getElementById('lock-title');
const subtitleEl = document.getElementById('lock-subtitle');
const brandMarkEl = document.getElementById('brand-mark');
const formEl = document.getElementById('pin-form');
const wrapperEl = document.getElementById('pin-wrapper');
const inputEl = document.getElementById('pin-input');
const slots = Array.from(wrapperEl.querySelectorAll('.pin-slot'));
const statusEl = document.getElementById('status-line');
const submitBtn = document.getElementById('submit-btn');
const resetStepBtn = document.getElementById('reset-step-btn');
const setupDoneActions = document.getElementById('setup-done-actions');
const continueBtn = document.getElementById('continue-btn');
const openOptionsBtn = document.getElementById('open-options-btn');
const keyboardHintEl = document.getElementById('keyboard-hint');

let mode = 'unlock'; // 'unlock' | 'setup-enter' | 'setup-confirm' | 'done'
let firstSetupPin = '';
let busy = false;
let cooldownTimer = null;
let lockedUntil = 0;

function focusPinInput() {
  if (!inputEl.disabled && mode !== 'done') {
    inputEl.focus({ preventScroll: true });
  }
}

function setStatus(text, tone = '') {
  statusEl.textContent = text;
  statusEl.className = 'status-line' + (tone ? ` is-${tone}` : '');
}

function renderSlots() {
  const value = inputEl.value;
  const focused = document.activeElement === inputEl;
  slots.forEach((slot, index) => {
    slot.classList.toggle('is-filled', index < value.length);
    slot.classList.toggle('is-active', focused && !inputEl.disabled && index === Math.min(value.length, PIN_LENGTH - 1));
  });
}

function triggerErrorShake() {
  wrapperEl.classList.remove('is-shake');
  wrapperEl.classList.add('is-error');
  // Force reflow so repeated errors re-trigger the shake animation.
  void wrapperEl.offsetWidth;
  wrapperEl.classList.add('is-shake');
  setTimeout(() => {
    wrapperEl.classList.remove('is-shake', 'is-error');
  }, 450);
}

function clearPin() {
  inputEl.value = '';
  renderSlots();
  focusPinInput();
}

function setDisabled(disabled) {
  inputEl.disabled = disabled;
  submitBtn.disabled = disabled;
  wrapperEl.classList.toggle('is-disabled', disabled);
  renderSlots();
}

function formatSeconds(ms) {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  if (totalSec < 60) {
    return `${totalSec} s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins} Min. ${secs} s` : `${mins} Min.`;
}

function stopCooldown() {
  if (cooldownTimer !== null) {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
  }
  lockedUntil = 0;
}

function startCooldown(untilTimestamp) {
  stopCooldown();
  lockedUntil = untilTimestamp;
  const tick = () => {
    const remaining = lockedUntil - Date.now();
    if (remaining <= 0) {
      stopCooldown();
      setDisabled(false);
      setStatus('');
      focusPinInput();
      return;
    }
    setDisabled(true);
    setStatus(`Zu viele Fehlversuche. Nächster Versuch in ${formatSeconds(remaining)}.`, 'error');
  };
  tick();
  cooldownTimer = setInterval(tick, 250);
}

function setMode(nextMode) {
  mode = nextMode;
  resetStepBtn.classList.add('hidden');
  setupDoneActions.classList.add('hidden');
  formEl.classList.remove('hidden');
  keyboardHintEl.classList.remove('hidden');
  brandMarkEl.classList.remove('brand-mark--success');

  if (mode === 'setup-enter') {
    document.title = 'PIN einrichten – PIN-Sperre';
    titleEl.textContent = 'PIN einrichten';
    subtitleEl.textContent = 'Wähle eine 6-stellige numerische PIN für diesen Browser.';
    submitBtn.textContent = 'Weiter';
    firstSetupPin = '';
    setStatus('');
    clearPin();
  } else if (mode === 'setup-confirm') {
    document.title = 'PIN bestätigen – PIN-Sperre';
    titleEl.textContent = 'PIN bestätigen';
    subtitleEl.textContent = 'Gib dieselbe 6-stellige PIN zur Bestätigung erneut ein.';
    submitBtn.textContent = 'PIN speichern';
    resetStepBtn.classList.remove('hidden');
    setStatus('');
    clearPin();
  } else if (mode === 'done') {
    document.title = 'PIN eingerichtet – PIN-Sperre';
    titleEl.textContent = 'PIN eingerichtet';
    subtitleEl.textContent = 'Chrome wird ab sofort bei jedem Start automatisch gesperrt.';
    brandMarkEl.classList.add('brand-mark--success');
    formEl.classList.add('hidden');
    keyboardHintEl.classList.add('hidden');
    setupDoneActions.classList.remove('hidden');
    continueBtn.focus();
  } else {
    document.title = 'Browser gesperrt – PIN-Sperre';
    titleEl.textContent = 'Browser gesperrt';
    subtitleEl.textContent = '6-stellige PIN eingeben, um alle Tabs freizugeben.';
    submitBtn.textContent = 'Entsperren';
    clearPin();
  }
}

async function sendMessageSafe(payload) {
  try {
    return await chrome.runtime.sendMessage(payload);
  } catch {
    return null;
  }
}

async function handlePinSubmit() {
  if (busy || inputEl.disabled || mode === 'done') {
    return;
  }

  const pin = inputEl.value;
  if (!isValidPin(pin)) {
    setStatus('Bitte genau 6 Ziffern eingeben.', 'error');
    triggerErrorShake();
    focusPinInput();
    return;
  }

  if (mode === 'setup-enter') {
    firstSetupPin = pin;
    setMode('setup-confirm');
    return;
  }

  if (mode === 'setup-confirm') {
    if (pin !== firstSetupPin) {
      setStatus('Die PINs stimmen nicht überein. Bitte erneut bestätigen.', 'error');
      triggerErrorShake();
      clearPin();
      return;
    }

    busy = true;
    setDisabled(true);
    setStatus('PIN wird sicher gespeichert …');
    const res = await sendMessageSafe({ type: 'SETUP_PIN', pin });
    firstSetupPin = '';
    busy = false;
    setDisabled(false);

    if (res?.ok) {
      setMode('done');
    } else if (res?.error === 'ALREADY_CONFIGURED') {
      setMode('unlock');
      setStatus('Es ist bereits eine PIN eingerichtet.', 'error');
    } else {
      setStatus('PIN konnte nicht gespeichert werden. Bitte erneut versuchen.', 'error');
      clearPin();
    }
    return;
  }

  // mode === 'unlock'
  busy = true;
  setDisabled(true);
  setStatus('PIN wird geprüft …');
  const res = await sendMessageSafe({ type: 'UNLOCK', pin });
  busy = false;

  if (res?.ok) {
    setStatus('Entsperrt.', 'success');
    return;
  }

  // If the tab is already navigating away after a successful unlock, response may be null.
  if (res === null) {
    return;
  }

  clearPin();
  if (res.lockedUntil && res.lockedUntil > Date.now()) {
    triggerErrorShake();
    startCooldown(res.lockedUntil);
  } else {
    setDisabled(false);
    triggerErrorShake();
    const attempts = Number(res.failedAttempts) || 0;
    const msg = attempts > 0
      ? `Falsche PIN (Fehlversuch ${attempts}).`
      : 'Falsche PIN.';
    setStatus(msg, 'error');
    focusPinInput();
  }
}

inputEl.addEventListener('input', () => {
  const cleaned = inputEl.value.replace(/\D/g, '').slice(0, PIN_LENGTH);
  if (cleaned !== inputEl.value) {
    inputEl.value = cleaned;
  }
  renderSlots();
  if (cleaned.length === PIN_LENGTH) {
    void handlePinSubmit();
  }
});

inputEl.addEventListener('focus', renderSlots);
inputEl.addEventListener('blur', renderSlots);

wrapperEl.addEventListener('click', focusPinInput);

document.addEventListener('keydown', (event) => {
  if (mode === 'done' || inputEl.disabled) {
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    clearPin();
    setStatus('');
    return;
  }
  if (document.activeElement !== inputEl) {
    if (/^\d$/.test(event.key) || event.key === 'Backspace') {
      focusPinInput();
    }
  }
});

formEl.addEventListener('submit', (event) => {
  event.preventDefault();
  void handlePinSubmit();
});

resetStepBtn.addEventListener('click', () => {
  setMode('setup-enter');
});

continueBtn.addEventListener('click', () => {
  window.location.href = 'chrome://newtab/';
});

openOptionsBtn.addEventListener('click', () => {
  window.location.href = chrome.runtime.getURL('options.html');
});

async function init() {
  const status = await sendMessageSafe({ type: 'GET_STATUS' });
  if (!status?.ok) {
    setStatus('Hintergrunddienst nicht erreichbar. Seite neu laden.', 'error');
    return;
  }

  if (!status.configured) {
    setMode('setup-enter');
    return;
  }

  if (!status.locked) {
    window.location.href = 'chrome://newtab/';
    return;
  }

  setMode('unlock');
  if (status.lockedUntil && status.lockedUntil > Date.now()) {
    startCooldown(status.lockedUntil);
  } else {
    focusPinInput();
  }
}

void init();
