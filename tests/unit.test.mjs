import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PBKDF2_ITERATIONS,
  constantTimeEqual,
  hashPin,
  isValidPin,
  verifyPin,
} from '../lib/crypto.js';
import {
  BACKOFF_STEPS_MS,
  computeNextBackoff,
  extractSlotId,
  getBackoffDelayMs,
  getRemainingCooldownMs,
  isLockPageUrl,
  normalizeRestorableUrl,
  normalizeSettings,
  shouldSkipLockingUrl,
} from '../lib/policy.js';

test('isValidPin accepts only 6 numeric digits', () => {
  assert.equal(isValidPin('000000'), true);
  assert.equal(isValidPin('482910'), true);
  assert.equal(isValidPin('12345'), false);
  assert.equal(isValidPin('1234567'), false);
  assert.equal(isValidPin('12345a'), false);
  assert.equal(isValidPin('123 45'), false);
  assert.equal(isValidPin(123456), false);
  assert.equal(isValidPin(null), false);
});

test('hashPin + verifyPin uses PBKDF2-SHA256 with unique random salt and no plaintext', async () => {
  const pin = '739104';
  const cfg1 = await hashPin(pin);
  const cfg2 = await hashPin(pin);

  assert.equal(cfg1.algorithm, 'PBKDF2-SHA256');
  assert.equal(cfg1.iterations, PBKDF2_ITERATIONS);
  assert.notEqual(cfg1.salt, cfg2.salt);
  assert.notEqual(cfg1.hash, cfg2.hash);
  assert.equal(JSON.stringify(cfg1).includes(pin), false);

  assert.equal(await verifyPin(pin, cfg1), true);
  assert.equal(await verifyPin(pin, cfg2), true);
  assert.equal(await verifyPin('739105', cfg1), false);
  assert.equal(await verifyPin('short', cfg1), false);
  assert.equal(await verifyPin(pin, null), false);
});

test('constantTimeEqual compares byte arrays accurately', () => {
  assert.equal(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false);
  assert.equal(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3])), false);
});

test('progressive backoff escalates and clamps at maximum step', () => {
  const now = 1_700_000_000_000;
  let state = { failedAttempts: 0, lockedUntil: 0 };

  for (let attempt = 1; attempt <= BACKOFF_STEPS_MS.length + 2; attempt++) {
    const next = computeNextBackoff(state, now);
    const expectedDelay = getBackoffDelayMs(attempt);
    assert.equal(next.failedAttempts, attempt);
    assert.equal(next.delayMs, expectedDelay);
    assert.equal(next.lockedUntil, expectedDelay > 0 ? now + expectedDelay : 0);
    state = { failedAttempts: next.failedAttempts, lockedUntil: next.lockedUntil };
  }

  assert.equal(getRemainingCooldownMs({ lockedUntil: now + 5000 }, now + 1500), 3500);
  assert.equal(getRemainingCooldownMs({ lockedUntil: now + 5000 }, now + 6000), 0);
});

test('normalizeSettings validates bounds and defaults', () => {
  assert.deepEqual(normalizeSettings(undefined), { autoLockMinutes: 0, lockOnScreenLock: true });
  assert.deepEqual(normalizeSettings({ autoLockMinutes: 15, lockOnScreenLock: false }), {
    autoLockMinutes: 15,
    lockOnScreenLock: false,
  });
  assert.deepEqual(normalizeSettings({ autoLockMinutes: -5, lockOnScreenLock: 'yes' }), {
    autoLockMinutes: 0,
    lockOnScreenLock: true,
  });
  assert.deepEqual(normalizeSettings({ autoLockMinutes: 99999 }), {
    autoLockMinutes: 0,
    lockOnScreenLock: true,
  });
});

test('URL policy helpers classify lock pages, slots, and restorable URLs', () => {
  const origin = 'chrome-extension://abcdefghijklmnop';
  const lockBase = `${origin}/lock.html`;

  assert.equal(isLockPageUrl(lockBase, lockBase), true);
  assert.equal(isLockPageUrl(`${lockBase}?s=12345678-abcd`, lockBase), true);
  assert.equal(isLockPageUrl(`${origin}/options.html`, lockBase), false);

  assert.equal(extractSlotId(`${lockBase}?s=12345678-abcd`, lockBase), '12345678-abcd');
  assert.equal(extractSlotId(`${lockBase}?s=bad`, lockBase), null);
  assert.equal(extractSlotId('https://example.com', lockBase), null);

  assert.equal(shouldSkipLockingUrl(''), true);
  assert.equal(shouldSkipLockingUrl('devtools://devtools/bundled/inspector.html'), true);
  assert.equal(shouldSkipLockingUrl('https://example.com'), false);
  assert.equal(shouldSkipLockingUrl('chrome://extensions/'), false);

  assert.equal(normalizeRestorableUrl('https://example.com/a', origin), 'https://example.com/a');
  assert.equal(normalizeRestorableUrl(`${origin}/options.html`, origin), 'chrome://newtab/');
  assert.equal(normalizeRestorableUrl('', origin), 'chrome://newtab/');
});
