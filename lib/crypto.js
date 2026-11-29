export const PIN_LENGTH = 6;
export const PBKDF2_ITERATIONS = 310000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

const encoder = new TextEncoder();

export function isValidPin(pin) {
  return typeof pin === 'string' && /^\d{6}$/.test(pin);
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    throw new Error('Invalid hex string');
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function constantTimeEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function deriveKeyBytes(pin, saltBytes, iterations) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: saltBytes,
      iterations,
    },
    keyMaterial,
    HASH_BITS
  );
  return new Uint8Array(bits);
}

export async function hashPin(pin, options = {}) {
  if (!isValidPin(pin)) {
    throw new Error('PIN muss genau 6 Ziffern enthalten.');
  }
  const iterations = Number.isInteger(options.iterations) && options.iterations >= 10000
    ? options.iterations
    : PBKDF2_ITERATIONS;
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const derived = await deriveKeyBytes(pin, salt, iterations);
  return {
    algorithm: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToHex(salt),
    hash: bytesToHex(derived),
  };
}

export async function verifyPin(pin, pinConfig) {
  if (!isValidPin(pin) || !pinConfig || typeof pinConfig !== 'object') {
    return false;
  }
  if (pinConfig.algorithm !== 'PBKDF2-SHA256' || !Number.isInteger(pinConfig.iterations)) {
    return false;
  }
  try {
    const salt = hexToBytes(pinConfig.salt);
    const expected = hexToBytes(pinConfig.hash);
    const actual = await deriveKeyBytes(pin, salt, pinConfig.iterations);
    return constantTimeEqual(actual, expected);
  } catch {
    return false;
  }
}
