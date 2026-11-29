import { PIN_LENGTH, isValidPin } from './lib/crypto.js';

const gatePanel = document.getElementById('gate-panel');
const settingsPanel = document.getElementById('settings-panel');

const gateForm = document.getElementById('gate-form');
const gateWrapper = document.getElementById('gate-pin-wrapper');
const gateInput = document.getElementById('gate-pin-input');
const gateSlots = Array.from(gateWrapper.querySelectorAll('.pin-slot'));
const gateStatus = document.getElementById('gate-status');
const gateSubmitBtn = document.getElementById('gate-submit-btn');

const lockNowBtn = document.getElementById('lock-now-btn');
const autoLockForm = document.getElementById('auto-lock-form');
const autoLockSelect = document.getElementById('auto-lock-select');
const screenLockCheckbox = document.getElementById('screen-lock-checkbox');
const saveSettingsBtn = document.getElementById('save-settings-btn');
const settingsFeedback = document.getElementById('settings-feedback');

const changePinForm = document.getElementById('change-pin-form');
const newPinInput = document.getElementById('new-pin-input');
const confirmPinInput = document.getElementById('confirm-pin-input');
const changePinBtn = document.getElementById('change-pin-btn');
const pinFeedback = document.getElementById('pin-feedback');

// Kept strictly in memory for authenticated actions while this options tab stays open.
let verifiedPin = null;
let busy = false;
let cooldownTimer = null;
let lockedUntil = 0;

function setFeedback(el, text, tone = '') {
  el.textContent = text;
  const baseClass = el === gateStatus ? 'status-line' : 'inline-feedback';
  el.className = baseClass + (tone ? ` is-${tone}` : '');
}

function renderGateSlots() {
  const value = gateInput.value;
  const focused = document.activeElement === gateInput;
  gateSlots.forEach((slot, index) => {
    slot.classList.toggle('is-filled', index < value.length);
    slot.classList.toggle('is-active', focused && !gateInput.disabled && index === Math.min(value.length, PIN_LENGTH - 1));
  });
}

function setGateDisabled(disabled) {
  gateInput.disabled = disabled;
  gateSubmitBtn.disabled = disabled;
  gateWrapper.classList.toggle('is-disabled', disabled);
  renderGateSlots();
}

function triggerGateShake() {
  gateWrapper.classList.remove('is-shake');
  gateWrapper.classList.add('is-error');
  void gateWrapper.offsetWidth;
  gateWrapper.classList.add('is-shake');
  setTimeout(() => {
    gateWrapper.classList.remove('is-shake', 'is-error');
  }, 450);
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
      setGateDisabled(false);
      setFeedback(gateStatus, '');
      gateInput.focus();
      return;
    }
    setGateDisabled(true);
    setFeedback(gateStatus, `Zu viele Fehlversuche. Nächster Versuch in ${formatSeconds(remaining)}.`, 'error');
  };
  tick();
  cooldownTimer = setInterval(tick, 250);
}

function populateSettings(settings) {
  autoLockSelect.value = String(settings?.autoLockMinutes ?? 0);
  screenLockCheckbox.checked = settings?.lockOnScreenLock !== false;
}

async function handleGateSubmit() {
  if (busy || gateInput.disabled) {
    return;
  }
  const pin = gateInput.value;
  if (!isValidPin(pin)) {
    setFeedback(gateStatus, 'Bitte genau 6 Ziffern eingeben.', 'error');
    triggerGateShake();
    gateInput.focus();
    return;
  }

  busy = true;
  setGateDisabled(true);
  setFeedback(gateStatus, 'PIN wird geprüft …');
  const res = await chrome.runtime.sendMessage({ type: 'VERIFY_PIN', pin });
  busy = false;

  if (res?.ok) {
    verifiedPin = pin;
    gateInput.value = '';
    renderGateSlots();
    const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    populateSettings(status?.settings);
    gatePanel.classList.add('hidden');
    settingsPanel.classList.remove('hidden');
    autoLockSelect.focus();
    return;
  }

  gateInput.value = '';
  renderGateSlots();
  if (res?.lockedUntil && res.lockedUntil > Date.now()) {
    triggerGateShake();
    startCooldown(res.lockedUntil);
  } else {
    setGateDisabled(false);
    triggerGateShake();
    setFeedback(gateStatus, 'Falsche PIN.', 'error');
    gateInput.focus();
  }
}

gateInput.addEventListener('input', () => {
  const cleaned = gateInput.value.replace(/\D/g, '').slice(0, PIN_LENGTH);
  if (cleaned !== gateInput.value) {
    gateInput.value = cleaned;
  }
  renderGateSlots();
  if (cleaned.length === PIN_LENGTH) {
    void handleGateSubmit();
  }
});

gateInput.addEventListener('focus', renderGateSlots);
gateInput.addEventListener('blur', renderGateSlots);
gateWrapper.addEventListener('click', () => {
  if (!gateInput.disabled) {
    gateInput.focus();
  }
});

gateForm.addEventListener('submit', (event) => {
  event.preventDefault();
  void handleGateSubmit();
});

for (const pinField of [newPinInput, confirmPinInput]) {
  pinField.addEventListener('input', () => {
    const cleaned = pinField.value.replace(/\D/g, '').slice(0, PIN_LENGTH);
    if (cleaned !== pinField.value) {
      pinField.value = cleaned;
    }
  });
}

autoLockForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!verifiedPin) {
    return;
  }
  saveSettingsBtn.disabled = true;
  setFeedback(settingsFeedback, 'Wird gespeichert …');
  const res = await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    currentPin: verifiedPin,
    settings: {
      autoLockMinutes: Number(autoLockSelect.value),
      lockOnScreenLock: screenLockCheckbox.checked,
    },
  });
  saveSettingsBtn.disabled = false;
  if (res?.ok) {
    populateSettings(res.settings);
    setFeedback(settingsFeedback, 'Einstellungen gespeichert.', 'success');
  } else {
    setFeedback(settingsFeedback, 'Speichern fehlgeschlagen.', 'error');
  }
});

changePinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!verifiedPin) {
    return;
  }
  const newPin = newPinInput.value;
  const confirmPin = confirmPinInput.value;
  if (!isValidPin(newPin)) {
    setFeedback(pinFeedback, 'Die neue PIN muss genau 6 Ziffern enthalten.', 'error');
    newPinInput.focus();
    return;
  }
  if (newPin !== confirmPin) {
    setFeedback(pinFeedback, 'Die neuen PINs stimmen nicht überein.', 'error');
    confirmPinInput.focus();
    return;
  }

  changePinBtn.disabled = true;
  setFeedback(pinFeedback, 'PIN wird aktualisiert …');
  const res = await chrome.runtime.sendMessage({
    type: 'CHANGE_PIN',
    currentPin: verifiedPin,
    newPin,
  });
  changePinBtn.disabled = false;

  if (res?.ok) {
    verifiedPin = newPin;
    newPinInput.value = '';
    confirmPinInput.value = '';
    setFeedback(pinFeedback, 'PIN erfolgreich geändert.', 'success');
  } else {
    setFeedback(pinFeedback, 'PIN konnte nicht geändert werden.', 'error');
  }
});

lockNowBtn.addEventListener('click', async () => {
  verifiedPin = null;
  await chrome.runtime.sendMessage({ type: 'LOCK_NOW' });
});

async function init() {
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  if (!status?.ok) {
    setFeedback(gateStatus, 'Hintergrunddienst nicht erreichbar.', 'error');
    return;
  }
  if (!status.configured || status.locked) {
    window.location.href = chrome.runtime.getURL('lock.html');
    return;
  }
  if (status.lockedUntil && status.lockedUntil > Date.now()) {
    startCooldown(status.lockedUntil);
  } else {
    gateInput.focus();
    renderGateSlots();
  }
}

void init();
