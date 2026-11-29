export const BACKOFF_STEPS_MS = [
  0,
  0,
  5_000,
  15_000,
  30_000,
  60_000,
  300_000,
  900_000,
];

export const DEFAULT_BACKOFF = Object.freeze({
  failedAttempts: 0,
  lockedUntil: 0,
});

export const DEFAULT_SETTINGS = Object.freeze({
  autoLockMinutes: 0,
  lockOnScreenLock: true,
});

export function getBackoffDelayMs(failedAttempts) {
  if (!Number.isInteger(failedAttempts) || failedAttempts <= 0) {
    return 0;
  }
  const idx = Math.min(failedAttempts - 1, BACKOFF_STEPS_MS.length - 1);
  return BACKOFF_STEPS_MS[idx];
}

export function getRemainingCooldownMs(backoffState, now = Date.now()) {
  const lockedUntil = Number(backoffState?.lockedUntil) || 0;
  return Math.max(0, lockedUntil - now);
}

export function computeNextBackoff(backoffState, now = Date.now()) {
  const prevAttempts = Number.isInteger(backoffState?.failedAttempts) && backoffState.failedAttempts >= 0
    ? backoffState.failedAttempts
    : 0;
  const failedAttempts = prevAttempts + 1;
  const delayMs = getBackoffDelayMs(failedAttempts);
  return {
    failedAttempts,
    lockedUntil: delayMs > 0 ? now + delayMs : 0,
    delayMs,
  };
}

export function normalizeSettings(raw) {
  const minutesRaw = Number(raw?.autoLockMinutes);
  const autoLockMinutes = Number.isFinite(minutesRaw) && minutesRaw >= 0 && minutesRaw <= 1440
    ? Math.floor(minutesRaw)
    : DEFAULT_SETTINGS.autoLockMinutes;
  const lockOnScreenLock = typeof raw?.lockOnScreenLock === 'boolean'
    ? raw.lockOnScreenLock
    : DEFAULT_SETTINGS.lockOnScreenLock;
  return { autoLockMinutes, lockOnScreenLock };
}

export function isLockPageUrl(url, lockPageBase) {
  if (typeof url !== 'string' || typeof lockPageBase !== 'string') {
    return false;
  }
  return url === lockPageBase || url.startsWith(`${lockPageBase}?`) || url.startsWith(`${lockPageBase}#`);
}

export function extractSlotId(url, lockPageBase) {
  if (!isLockPageUrl(url, lockPageBase)) {
    return null;
  }
  try {
    const parsed = new URL(url);
    const slot = parsed.searchParams.get('s');
    return slot && /^[a-zA-Z0-9_-]{8,64}$/.test(slot) ? slot : null;
  } catch {
    return null;
  }
}

export function shouldSkipLockingUrl(url) {
  if (typeof url !== 'string' || url.length === 0) {
    return true;
  }
  return url.startsWith('devtools://');
}

export function normalizeRestorableUrl(url, extensionOrigin) {
  if (typeof url !== 'string' || url.length === 0) {
    return 'chrome://newtab/';
  }
  if (extensionOrigin && url.startsWith(extensionOrigin)) {
    return 'chrome://newtab/';
  }
  return url;
}
