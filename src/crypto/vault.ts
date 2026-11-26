/**
 * Cryptographic module — Zero-Knowledge Key Wrapping & Authenticated Encryption
 *
 * - KDF: PBKDF2-SHA512 (600,000 iterations, 32-byte CSPRNG salt) via native Web Crypto API
 * - Key Wrapping: Non-extractable KEK wraps random 256-bit DEK and 256-bit HMAC key
 * - Encryption: AES-256-GCM with fresh 96-bit CSPRNG IV per write & AAD metadata binding
 * - Integrity: Explicit HMAC-SHA256 envelope authentication verified before decryption
 * - Hygiene: Constant-time comparisons & explicit Uint8Array buffer zeroization
 */

import type { AuthVerifier, EncryptedVault } from '@/types';

// ─── Constants ────────────────────────────────────────────────────────────────

export const SALT_LENGTH = 32;
export const IV_LENGTH = 12;
export const KEY_LENGTH = 256;
export const PBKDF2_ITERATIONS = 600_000;
export const PBKDF2_HASH = 'SHA-512';
export const VAULT_VERSION = 2;
export const VAULT_ALGORITHM = 'AES-GCM-256' as const;
export const VAULT_KDF = 'pbkdf2-sha512' as const;

const enc = new TextEncoder();
const dec = new TextDecoder();

// ─── Buffer Zeroization & Constant-Time Comparison ────────────────────────────

export function wipeBuffer(...buffers: Array<Uint8Array | ArrayBuffer | null | undefined>): void {
  for (const buf of buffers) {
    if (!buf) continue;
    if (buf instanceof Uint8Array) {
      buf.fill(0);
    } else if (buf instanceof ArrayBuffer) {
      new Uint8Array(buf).fill(0);
    }
  }
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function constantTimeEqualStrings(a: string, b: string): boolean {
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  try {
    return constantTimeEqual(bufA, bufB);
  } finally {
    wipeBuffer(bufA, bufB);
  }
}

// ─── CSPRNG Helpers ───────────────────────────────────────────────────────────

export function generateSalt(length = SALT_LENGTH): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function generateIV(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(IV_LENGTH));
}

export function generateSecureToken(length = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  try {
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  } finally {
    wipeBuffer(bytes);
  }
}

// ─── AAD & Envelope Builders ──────────────────────────────────────────────────

function toBufferSource(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function buildKeyWrapAAD(
  vaultId: string,
  version: number,
  kdf: string,
  iterations: number,
  purpose: 'dek' | 'mac' | 'webauthn-dek' | 'webauthn-mac'
): Uint8Array {
  return enc.encode(`fortress:wrap:v${version}:${vaultId}:${kdf}:${iterations}:${purpose}`);
}

export interface VaultHeaderMetadata {
  id: string;
  version: number;
  algorithm: string;
  kdf: string;
  kdfIterations: number;
  salt: string;
  wrapIv: string;
  wrappedDek: string;
  macWrapIv: string;
  wrappedMacKey: string;
  createdAt: number;
  updatedAt: number;
}

export function buildVaultAAD(header: VaultHeaderMetadata): Uint8Array {
  const canonical = JSON.stringify([
    'fortress:vault',
    header.id,
    header.version,
    header.algorithm,
    header.kdf,
    header.kdfIterations,
    header.salt,
    header.wrapIv,
    header.wrappedDek,
    header.macWrapIv,
    header.wrappedMacKey,
    header.createdAt,
    header.updatedAt,
  ]);
  return enc.encode(canonical);
}

function buildEnvelopeBytes(aadBytes: Uint8Array, ivBytes: Uint8Array, ciphertextBytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(aadBytes.byteLength + ivBytes.byteLength + ciphertextBytes.byteLength);
  out.set(aadBytes, 0);
  out.set(ivBytes, aadBytes.byteLength);
  out.set(ciphertextBytes, aadBytes.byteLength + ivBytes.byteLength);
  return out;
}

// ─── Key Derivation (Non-Extractable PBKDF2-SHA512) ───────────────────────────

export async function deriveWrappingKeyPBKDF2(
  masterPassword: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS,
  domainPrefix = 'fortress:kek:v2:'
): Promise<CryptoKey> {
  if (iterations < PBKDF2_ITERATIONS) {
    throw new Error(`Unsafe KDF iteration count: ${iterations}`);
  }
  if (salt.byteLength < 16) {
    throw new Error('Salt must be at least 16 bytes');
  }

  const passwordBytes = enc.encode(`${domainPrefix}${masterPassword}`);
  const saltCopy = toBufferSource(salt);
  try {
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      toBufferSource(passwordBytes),
      'PBKDF2',
      false,
      ['deriveKey']
    );

    return await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltCopy,
        iterations,
        hash: PBKDF2_HASH,
      },
      keyMaterial,
      { name: 'AES-GCM', length: KEY_LENGTH },
      false, // non-extractable KEK
      ['wrapKey', 'unwrapKey']
    );
  } finally {
    wipeBuffer(passwordBytes, saltCopy);
  }
}

export async function deriveAuthVerifier(
  masterPassword: string,
  existingSalt?: Uint8Array,
  iterations = PBKDF2_ITERATIONS
): Promise<AuthVerifier> {
  if (iterations < PBKDF2_ITERATIONS) {
    throw new Error(`Unsafe KDF iteration count: ${iterations}`);
  }
  const salt = existingSalt ? new Uint8Array(existingSalt) : generateSalt(SALT_LENGTH);
  const passwordBytes = enc.encode(`fortress:auth:v2:${masterPassword}`);
  const saltBuf = toBufferSource(salt);
  let bits: ArrayBuffer | null = null;
  let hashBytes: Uint8Array | null = null;

  try {
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      toBufferSource(passwordBytes),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBuf,
        iterations,
        hash: PBKDF2_HASH,
      },
      keyMaterial,
      KEY_LENGTH
    );
    hashBytes = new Uint8Array(bits);
    return {
      hash: bufferToBase64(hashBytes),
      salt: bufferToBase64(salt),
      iterations,
      kdf: VAULT_KDF,
    };
  } finally {
    wipeBuffer(passwordBytes, salt, saltBuf, bits, hashBytes);
  }
}

export async function verifyAuthVerifier(
  masterPassword: string,
  stored: AuthVerifier
): Promise<boolean> {
  if (!stored || stored.kdf !== VAULT_KDF || stored.iterations < PBKDF2_ITERATIONS) {
    return false;
  }
  let saltBytes: Uint8Array | null = null;
  let expectedBytes: Uint8Array | null = null;
  let candidateBytes: Uint8Array | null = null;
  try {
    saltBytes = base64ToBuffer(stored.salt);
    const derived = await deriveAuthVerifier(masterPassword, saltBytes, stored.iterations);
    expectedBytes = base64ToBuffer(stored.hash);
    candidateBytes = base64ToBuffer(derived.hash);
    return constantTimeEqual(expectedBytes, candidateBytes);
  } catch {
    return false;
  } finally {
    wipeBuffer(saltBytes, expectedBytes, candidateBytes);
  }
}

// ─── Master Key Wrapping Architecture (KEK -> DEK + MAC Key) ──────────────────

export interface VaultCryptoKeys {
  dek: CryptoKey; // extractable: false, ['encrypt', 'decrypt']
  macKey: CryptoKey; // extractable: false, ['sign', 'verify']
}

export async function createWrappedVaultKeys(
  masterPassword: string,
  vaultId = 'primary'
): Promise<{
  keys: VaultCryptoKeys;
  salt: string;
  wrapIv: string;
  wrappedDek: string;
  macWrapIv: string;
  wrappedMacKey: string;
  kdfIterations: number;
}> {
  const salt = generateSalt(SALT_LENGTH);
  const wrapIv = generateIV();
  const macWrapIv = generateIV();
  const rawDek = crypto.getRandomValues(new Uint8Array(32));
  const rawMac = crypto.getRandomValues(new Uint8Array(32));
  const dekAad = buildKeyWrapAAD(vaultId, VAULT_VERSION, VAULT_KDF, PBKDF2_ITERATIONS, 'dek');
  const macAad = buildKeyWrapAAD(vaultId, VAULT_VERSION, VAULT_KDF, PBKDF2_ITERATIONS, 'mac');

  try {
    const kek = await deriveWrappingKeyPBKDF2(masterPassword, salt, PBKDF2_ITERATIONS);

    // Import temporarily as extractable only for initial wrapping, then wipe raw bytes
    const tempDek = await crypto.subtle.importKey(
      'raw',
      toBufferSource(rawDek),
      { name: 'AES-GCM', length: KEY_LENGTH },
      true,
      ['encrypt', 'decrypt']
    );
    const tempMac = await crypto.subtle.importKey(
      'raw',
      toBufferSource(rawMac),
      { name: 'HMAC', hash: 'SHA-256', length: KEY_LENGTH },
      true,
      ['sign', 'verify']
    );

    const wrappedDekBuf = await crypto.subtle.wrapKey(
      'raw',
      tempDek,
      kek,
      { name: 'AES-GCM', iv: toBufferSource(wrapIv), additionalData: toBufferSource(dekAad) }
    );
    const wrappedMacBuf = await crypto.subtle.wrapKey(
      'raw',
      tempMac,
      kek,
      { name: 'AES-GCM', iv: toBufferSource(macWrapIv), additionalData: toBufferSource(macAad) }
    );

    // Re-unwrap immediately into strictly non-extractable runtime keys
    const dek = await crypto.subtle.unwrapKey(
      'raw',
      wrappedDekBuf,
      kek,
      { name: 'AES-GCM', iv: toBufferSource(wrapIv), additionalData: toBufferSource(dekAad) },
      { name: 'AES-GCM', length: KEY_LENGTH },
      false,
      ['encrypt', 'decrypt']
    );
    const macKey = await crypto.subtle.unwrapKey(
      'raw',
      wrappedMacBuf,
      kek,
      { name: 'AES-GCM', iv: toBufferSource(macWrapIv), additionalData: toBufferSource(macAad) },
      { name: 'HMAC', hash: 'SHA-256', length: KEY_LENGTH },
      false,
      ['sign', 'verify']
    );

    return {
      keys: { dek, macKey },
      salt: bufferToBase64(salt),
      wrapIv: bufferToBase64(wrapIv),
      wrappedDek: bufferToBase64(wrappedDekBuf),
      macWrapIv: bufferToBase64(macWrapIv),
      wrappedMacKey: bufferToBase64(wrappedMacBuf),
      kdfIterations: PBKDF2_ITERATIONS,
    };
  } finally {
    wipeBuffer(salt, wrapIv, macWrapIv, rawDek, rawMac, dekAad, macAad);
  }
}

export async function unwrapVaultKeys(
  masterPassword: string,
  record: EncryptedVault
): Promise<VaultCryptoKeys> {
  if (
    record.version !== VAULT_VERSION ||
    record.algorithm !== VAULT_ALGORITHM ||
    record.kdf !== VAULT_KDF ||
    record.kdfIterations < PBKDF2_ITERATIONS
  ) {
    throw new Error('Unsupported or tampered vault parameters');
  }

  const salt = base64ToBuffer(record.salt);
  const wrapIv = base64ToBuffer(record.wrapIv);
  const wrappedDek = base64ToBuffer(record.wrappedDek);
  const macWrapIv = base64ToBuffer(record.macWrapIv);
  const wrappedMacKey = base64ToBuffer(record.wrappedMacKey);
  const dekAad = buildKeyWrapAAD(record.id, record.version, record.kdf, record.kdfIterations, 'dek');
  const macAad = buildKeyWrapAAD(record.id, record.version, record.kdf, record.kdfIterations, 'mac');

  try {
    const kek = await deriveWrappingKeyPBKDF2(masterPassword, salt, record.kdfIterations);
    const dek = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(wrappedDek),
      kek,
      { name: 'AES-GCM', iv: toBufferSource(wrapIv), additionalData: toBufferSource(dekAad) },
      { name: 'AES-GCM', length: KEY_LENGTH },
      false,
      ['encrypt', 'decrypt']
    );
    const macKey = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(wrappedMacKey),
      kek,
      { name: 'AES-GCM', iv: toBufferSource(macWrapIv), additionalData: toBufferSource(macAad) },
      { name: 'HMAC', hash: 'SHA-256', length: KEY_LENGTH },
      false,
      ['sign', 'verify']
    );
    return { dek, macKey };
  } catch {
    throw new Error('Incorrect master password');
  } finally {
    wipeBuffer(salt, wrapIv, wrappedDek, macWrapIv, wrappedMacKey, dekAad, macAad);
  }
}

/**
 * Re-wrap the existing DEK & MAC key under a new master password without
 * re-encrypting the vault payload or storing plaintext passwords.
 */
export async function rewrapVaultKeys(
  oldPassword: string,
  newPassword: string,
  record: EncryptedVault
): Promise<{ updatedRecord: EncryptedVault; keys: VaultCryptoKeys }> {
  if (
    record.version !== VAULT_VERSION ||
    record.algorithm !== VAULT_ALGORITHM ||
    record.kdf !== VAULT_KDF ||
    record.kdfIterations < PBKDF2_ITERATIONS
  ) {
    throw new Error('Unsupported or tampered vault parameters');
  }

  const oldSalt = base64ToBuffer(record.salt);
  const oldWrapIv = base64ToBuffer(record.wrapIv);
  const oldWrappedDek = base64ToBuffer(record.wrappedDek);
  const oldMacWrapIv = base64ToBuffer(record.macWrapIv);
  const oldWrappedMacKey = base64ToBuffer(record.wrappedMacKey);
  const oldDekAad = buildKeyWrapAAD(record.id, record.version, record.kdf, record.kdfIterations, 'dek');
  const oldMacAad = buildKeyWrapAAD(record.id, record.version, record.kdf, record.kdfIterations, 'mac');

  const newSalt = generateSalt(SALT_LENGTH);
  const newWrapIv = generateIV();
  const newMacWrapIv = generateIV();
  const newDekAad = buildKeyWrapAAD(record.id, VAULT_VERSION, VAULT_KDF, PBKDF2_ITERATIONS, 'dek');
  const newMacAad = buildKeyWrapAAD(record.id, VAULT_VERSION, VAULT_KDF, PBKDF2_ITERATIONS, 'mac');

  try {
    const oldKek = await deriveWrappingKeyPBKDF2(oldPassword, oldSalt, record.kdfIterations);
    // Verify integrity before re-wrapping
    const verifyMacKey = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(oldWrappedMacKey),
      oldKek,
      { name: 'AES-GCM', iv: toBufferSource(oldMacWrapIv), additionalData: toBufferSource(oldMacAad) },
      { name: 'HMAC', hash: 'SHA-256', length: KEY_LENGTH },
      false,
      ['sign', 'verify']
    );
    await verifyVaultIntegrity(record, verifyMacKey);

    // Local temporary extractable unwrap solely for re-wrapping under newKek
    const tempDek = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(oldWrappedDek),
      oldKek,
      { name: 'AES-GCM', iv: toBufferSource(oldWrapIv), additionalData: toBufferSource(oldDekAad) },
      { name: 'AES-GCM', length: KEY_LENGTH },
      true,
      ['encrypt', 'decrypt']
    );
    const tempMacKey = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(oldWrappedMacKey),
      oldKek,
      { name: 'AES-GCM', iv: toBufferSource(oldMacWrapIv), additionalData: toBufferSource(oldMacAad) },
      { name: 'HMAC', hash: 'SHA-256', length: KEY_LENGTH },
      true,
      ['sign', 'verify']
    );

    const newKek = await deriveWrappingKeyPBKDF2(newPassword, newSalt, PBKDF2_ITERATIONS);
    const newWrappedDekBuf = await crypto.subtle.wrapKey(
      'raw',
      tempDek,
      newKek,
      { name: 'AES-GCM', iv: toBufferSource(newWrapIv), additionalData: toBufferSource(newDekAad) }
    );
    const newWrappedMacBuf = await crypto.subtle.wrapKey(
      'raw',
      tempMacKey,
      newKek,
      { name: 'AES-GCM', iv: toBufferSource(newMacWrapIv), additionalData: toBufferSource(newMacAad) }
    );

    // Unwrap back to strictly non-extractable runtime keys
    const dek = await crypto.subtle.unwrapKey(
      'raw',
      newWrappedDekBuf,
      newKek,
      { name: 'AES-GCM', iv: toBufferSource(newWrapIv), additionalData: toBufferSource(newDekAad) },
      { name: 'AES-GCM', length: KEY_LENGTH },
      false,
      ['encrypt', 'decrypt']
    );
    const macKey = await crypto.subtle.unwrapKey(
      'raw',
      newWrappedMacBuf,
      newKek,
      { name: 'AES-GCM', iv: toBufferSource(newMacWrapIv), additionalData: toBufferSource(newMacAad) },
      { name: 'HMAC', hash: 'SHA-256', length: KEY_LENGTH },
      false,
      ['sign', 'verify']
    );

    // Note: vault payload blob itself does not need re-encryption with DEK,
    // wait: AAD of blob binds the header fields! So re-encrypt blob with fresh IV and new AAD.
    const decryptedPayload = await decryptVaultPayload<object>(record, dek, verifyMacKey);
    const updatedAt = Date.now();
    const partialRecord: Omit<EncryptedVault, 'iv' | 'blob' | 'integrityHmac'> = {
      id: record.id,
      salt: bufferToBase64(newSalt),
      wrapIv: bufferToBase64(newWrapIv),
      wrappedDek: bufferToBase64(newWrappedDekBuf),
      macWrapIv: bufferToBase64(newMacWrapIv),
      wrappedMacKey: bufferToBase64(newWrappedMacBuf),
      algorithm: VAULT_ALGORITHM,
      kdf: VAULT_KDF,
      kdfIterations: PBKDF2_ITERATIONS,
      version: VAULT_VERSION,
      createdAt: record.createdAt,
      updatedAt,
    };

    const updatedRecord = await encryptVaultPayload(decryptedPayload, dek, macKey, partialRecord);
    return { updatedRecord, keys: { dek, macKey } };
  } finally {
    wipeBuffer(
      oldSalt, oldWrapIv, oldWrappedDek, oldMacWrapIv, oldWrappedMacKey, oldDekAad, oldMacAad,
      newSalt, newWrapIv, newMacWrapIv, newDekAad, newMacAad
    );
  }
}

// ─── WebAuthn Key Wrapping Helpers ────────────────────────────────────────────

export async function wrapKeysForWebAuthn(
  masterPassword: string,
  record: EncryptedVault,
  wrappingKey: CryptoKey
): Promise<{
  webAuthnWrapIv: string;
  webAuthnWrappedDek: string;
  webAuthnMacWrapIv: string;
  webAuthnWrappedMacKey: string;
}> {
  const salt = base64ToBuffer(record.salt);
  const wrapIv = base64ToBuffer(record.wrapIv);
  const wrappedDek = base64ToBuffer(record.wrappedDek);
  const macWrapIv = base64ToBuffer(record.macWrapIv);
  const wrappedMacKey = base64ToBuffer(record.wrappedMacKey);
  const dekAad = buildKeyWrapAAD(record.id, record.version, record.kdf, record.kdfIterations, 'dek');
  const macAad = buildKeyWrapAAD(record.id, record.version, record.kdf, record.kdfIterations, 'mac');
  const waWrapIv = generateIV();
  const waMacWrapIv = generateIV();
  const waDekAad = buildKeyWrapAAD(record.id, VAULT_VERSION, VAULT_KDF, PBKDF2_ITERATIONS, 'webauthn-dek');
  const waMacAad = buildKeyWrapAAD(record.id, VAULT_VERSION, VAULT_KDF, PBKDF2_ITERATIONS, 'webauthn-mac');

  try {
    const kek = await deriveWrappingKeyPBKDF2(masterPassword, salt, record.kdfIterations);
    const tempDek = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(wrappedDek),
      kek,
      { name: 'AES-GCM', iv: toBufferSource(wrapIv), additionalData: toBufferSource(dekAad) },
      { name: 'AES-GCM', length: KEY_LENGTH },
      true,
      ['encrypt', 'decrypt']
    );
    const tempMac = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(wrappedMacKey),
      kek,
      { name: 'AES-GCM', iv: toBufferSource(macWrapIv), additionalData: toBufferSource(macAad) },
      { name: 'HMAC', hash: 'SHA-256', length: KEY_LENGTH },
      true,
      ['sign', 'verify']
    );

    const waWrappedDek = await crypto.subtle.wrapKey(
      'raw',
      tempDek,
      wrappingKey,
      { name: 'AES-GCM', iv: toBufferSource(waWrapIv), additionalData: toBufferSource(waDekAad) }
    );
    const waWrappedMac = await crypto.subtle.wrapKey(
      'raw',
      tempMac,
      wrappingKey,
      { name: 'AES-GCM', iv: toBufferSource(waMacWrapIv), additionalData: toBufferSource(waMacAad) }
    );

    return {
      webAuthnWrapIv: bufferToBase64(waWrapIv),
      webAuthnWrappedDek: bufferToBase64(waWrappedDek),
      webAuthnMacWrapIv: bufferToBase64(waMacWrapIv),
      webAuthnWrappedMacKey: bufferToBase64(waWrappedMac),
    };
  } finally {
    wipeBuffer(
      salt, wrapIv, wrappedDek, macWrapIv, wrappedMacKey, dekAad, macAad,
      waWrapIv, waMacWrapIv, waDekAad, waMacAad
    );
  }
}

export async function unwrapKeysWithWebAuthn(
  wrappingKey: CryptoKey,
  vaultId: string,
  wrapIvB64: string,
  wrappedDekB64: string,
  macWrapIvB64: string,
  wrappedMacKeyB64: string
): Promise<VaultCryptoKeys> {
  const waWrapIv = base64ToBuffer(wrapIvB64);
  const waWrappedDek = base64ToBuffer(wrappedDekB64);
  const waMacWrapIv = base64ToBuffer(macWrapIvB64);
  const waWrappedMac = base64ToBuffer(wrappedMacKeyB64);
  const waDekAad = buildKeyWrapAAD(vaultId, VAULT_VERSION, VAULT_KDF, PBKDF2_ITERATIONS, 'webauthn-dek');
  const waMacAad = buildKeyWrapAAD(vaultId, VAULT_VERSION, VAULT_KDF, PBKDF2_ITERATIONS, 'webauthn-mac');

  try {
    const dek = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(waWrappedDek),
      wrappingKey,
      { name: 'AES-GCM', iv: toBufferSource(waWrapIv), additionalData: toBufferSource(waDekAad) },
      { name: 'AES-GCM', length: KEY_LENGTH },
      false,
      ['encrypt', 'decrypt']
    );
    const macKey = await crypto.subtle.unwrapKey(
      'raw',
      toBufferSource(waWrappedMac),
      wrappingKey,
      { name: 'AES-GCM', iv: toBufferSource(waMacWrapIv), additionalData: toBufferSource(waMacAad) },
      { name: 'HMAC', hash: 'SHA-256', length: KEY_LENGTH },
      false,
      ['sign', 'verify']
    );
    return { dek, macKey };
  } finally {
    wipeBuffer(waWrapIv, waWrappedDek, waMacWrapIv, waWrappedMac, waDekAad, waMacAad);
  }
}

// ─── Vault Payload Encryption, Integrity & Decryption ─────────────────────────

export async function encryptVaultPayload(
  data: object,
  dek: CryptoKey,
  macKey: CryptoKey,
  header: Omit<EncryptedVault, 'iv' | 'blob' | 'integrityHmac'>
): Promise<EncryptedVault> {
  const iv = generateIV();
  const plaintext = enc.encode(JSON.stringify(data));
  const aadBytes = buildVaultAAD(header);

  try {
    const ciphertextBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toBufferSource(iv), additionalData: toBufferSource(aadBytes) },
      dek,
      toBufferSource(plaintext)
    );
    const ciphertextBytes = new Uint8Array(ciphertextBuf);
    const envelopeBytes = buildEnvelopeBytes(aadBytes, iv, ciphertextBytes);
    const macBuf = await crypto.subtle.sign('HMAC', macKey, toBufferSource(envelopeBytes));
    const macBytes = new Uint8Array(macBuf);

    try {
      return {
        ...header,
        iv: bufferToBase64(iv),
        blob: bufferToBase64(ciphertextBytes),
        integrityHmac: bufferToBase64(macBytes),
      };
    } finally {
      wipeBuffer(ciphertextBytes, envelopeBytes, macBytes);
    }
  } finally {
    wipeBuffer(iv, plaintext, aadBytes);
  }
}

export async function verifyVaultIntegrity(
  record: EncryptedVault,
  macKey: CryptoKey
): Promise<void> {
  if (!record.integrityHmac || !record.iv || !record.blob) {
    throw new Error('Vault integrity metadata missing');
  }
  const aadBytes = buildVaultAAD(record);
  const ivBytes = base64ToBuffer(record.iv);
  const ciphertextBytes = base64ToBuffer(record.blob);
  const storedMac = base64ToBuffer(record.integrityHmac);
  const envelopeBytes = buildEnvelopeBytes(aadBytes, ivBytes, ciphertextBytes);

  try {
    const expectedMacBuf = await crypto.subtle.sign('HMAC', macKey, toBufferSource(envelopeBytes));
    const expectedMac = new Uint8Array(expectedMacBuf);
    try {
      if (!constantTimeEqual(expectedMac, storedMac)) {
        throw new Error('Vault integrity check failed: storage may have been tampered with');
      }
    } finally {
      wipeBuffer(expectedMac);
    }
  } finally {
    wipeBuffer(aadBytes, ivBytes, ciphertextBytes, storedMac, envelopeBytes);
  }
}

export async function decryptVaultPayload<T>(
  record: EncryptedVault,
  dek: CryptoKey,
  macKey: CryptoKey
): Promise<T> {
  await verifyVaultIntegrity(record, macKey);

  const aadBytes = buildVaultAAD(record);
  const ivBytes = base64ToBuffer(record.iv);
  const ciphertextBytes = base64ToBuffer(record.blob);
  let plaintextBuf: ArrayBuffer | null = null;
  let plaintextBytes: Uint8Array | null = null;

  try {
    plaintextBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toBufferSource(ivBytes), additionalData: toBufferSource(aadBytes) },
      dek,
      toBufferSource(ciphertextBytes)
    );
    plaintextBytes = new Uint8Array(plaintextBuf);
    return JSON.parse(dec.decode(plaintextBytes)) as T;
  } catch (err) {
    if (err instanceof Error && err.message.includes('integrity')) {
      throw err;
    }
    throw new Error('Vault decryption failed or ciphertext tampered');
  } finally {
    wipeBuffer(aadBytes, ivBytes, ciphertextBytes, plaintextBuf, plaintextBytes);
  }
}

// ─── Generic AES-GCM + AAD Helpers (Activity Logs, Sealed Secrets, Exports) ───

export async function encryptWithKey(
  data: unknown,
  key: CryptoKey,
  aadContext: string
): Promise<{ iv: string; blob: string }> {
  const iv = generateIV();
  const plaintext = enc.encode(JSON.stringify(data));
  const aadBytes = enc.encode(aadContext);

  try {
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toBufferSource(iv), additionalData: toBufferSource(aadBytes) },
      key,
      toBufferSource(plaintext)
    );
    return {
      iv: bufferToBase64(iv),
      blob: bufferToBase64(ciphertext),
    };
  } finally {
    wipeBuffer(iv, plaintext, aadBytes);
  }
}

export async function decryptWithKey<T>(
  ivB64: string,
  blobB64: string,
  key: CryptoKey,
  aadContext: string
): Promise<T> {
  const iv = base64ToBuffer(ivB64);
  const ciphertext = base64ToBuffer(blobB64);
  const aadBytes = enc.encode(aadContext);
  let plaintextBuf: ArrayBuffer | null = null;

  try {
    plaintextBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toBufferSource(iv), additionalData: toBufferSource(aadBytes) },
      key,
      toBufferSource(ciphertext)
    );
    return JSON.parse(dec.decode(plaintextBuf)) as T;
  } finally {
    wipeBuffer(iv, ciphertext, aadBytes, plaintextBuf);
  }
}

// ─── Password-Protected Export Encryption / Decryption ────────────────────────

export interface EncryptedExportEnvelope {
  format: 'fortress-encrypted-v2';
  version: 2;
  algorithm: 'AES-GCM-256';
  kdf: 'pbkdf2-sha512';
  kdfIterations: number;
  salt: string;
  iv: string;
  blob: string;
  exportedAt: string;
}

export async function encryptExportPayload(
  payload: unknown,
  passphrase: string
): Promise<EncryptedExportEnvelope> {
  const salt = generateSalt(SALT_LENGTH);
  const iv = generateIV();
  const exportedAt = new Date().toISOString();
  const passwordBytes = enc.encode(`fortress:export:v2:${passphrase}`);
  const plaintext = enc.encode(JSON.stringify(payload));
  const aad = enc.encode(`fortress:export:v2:${PBKDF2_ITERATIONS}:${bufferToBase64(salt)}:${exportedAt}`);

  try {
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      toBufferSource(passwordBytes),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    const key = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: toBufferSource(salt),
        iterations: PBKDF2_ITERATIONS,
        hash: PBKDF2_HASH,
      },
      keyMaterial,
      { name: 'AES-GCM', length: KEY_LENGTH },
      false,
      ['encrypt']
    );
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toBufferSource(iv), additionalData: toBufferSource(aad) },
      key,
      toBufferSource(plaintext)
    );

    return {
      format: 'fortress-encrypted-v2',
      version: 2,
      algorithm: VAULT_ALGORITHM,
      kdf: VAULT_KDF,
      kdfIterations: PBKDF2_ITERATIONS,
      salt: bufferToBase64(salt),
      iv: bufferToBase64(iv),
      blob: bufferToBase64(ciphertext),
      exportedAt,
    };
  } finally {
    wipeBuffer(salt, iv, passwordBytes, plaintext, aad);
  }
}

export async function decryptExportPayload<T>(
  envelope: EncryptedExportEnvelope,
  passphrase: string
): Promise<T> {
  if (
    envelope.format !== 'fortress-encrypted-v2' ||
    envelope.version !== 2 ||
    envelope.algorithm !== VAULT_ALGORITHM ||
    envelope.kdf !== VAULT_KDF ||
    envelope.kdfIterations < PBKDF2_ITERATIONS
  ) {
    throw new Error('Invalid or unsupported encrypted export format');
  }

  const salt = base64ToBuffer(envelope.salt);
  const iv = base64ToBuffer(envelope.iv);
  const ciphertext = base64ToBuffer(envelope.blob);
  const passwordBytes = enc.encode(`fortress:export:v2:${passphrase}`);
  const aad = enc.encode(`fortress:export:v2:${envelope.kdfIterations}:${envelope.salt}:${envelope.exportedAt}`);
  let plaintextBuf: ArrayBuffer | null = null;

  try {
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      toBufferSource(passwordBytes),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    const key = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: toBufferSource(salt),
        iterations: envelope.kdfIterations,
        hash: PBKDF2_HASH,
      },
      keyMaterial,
      { name: 'AES-GCM', length: KEY_LENGTH },
      false,
      ['decrypt']
    );
    plaintextBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toBufferSource(iv), additionalData: toBufferSource(aad) },
      key,
      toBufferSource(ciphertext)
    );
    return JSON.parse(dec.decode(plaintextBuf)) as T;
  } catch {
    throw new Error('Incorrect export passphrase or corrupted backup file');
  } finally {
    wipeBuffer(salt, iv, ciphertext, passwordBytes, aad, plaintextBuf);
  }
}

// ─── Base64 Utilities ─────────────────────────────────────────────────────────

export function bufferToBase64(buffer: Uint8Array | ArrayBuffer): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBuffer(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
