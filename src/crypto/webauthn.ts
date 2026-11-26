/**
 * WebAuthn biometric authentication module with PRF key derivation and
 * cryptographic assertion verification (challenge, origin, RP ID hash, UP/UV flags).
 */

import { constantTimeEqual, wipeBuffer } from './vault';

const RP_NAME = 'Fortress Password Manager';
const CHALLENGE_LENGTH = 32;

function getRpId(): string {
  return window.location.hostname || 'localhost';
}

function generateChallenge(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(CHALLENGE_LENGTH));
}

function toBufferSource(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bufferToBase64Url(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function base64UrlToBuffer(base64url: string): Uint8Array {
  const padded = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(
    base64url.length + ((4 - (base64url.length % 4)) % 4),
    '='
  );
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isWebAuthnSupported(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    window.PublicKeyCredential &&
    navigator.credentials
  );
}

async function deriveWrappingKeyFromPrf(prfSecret: ArrayBuffer, prfSalt: Uint8Array): Promise<CryptoKey> {
  const prfBytes = new Uint8Array(prfSecret);
  const info = new TextEncoder().encode('fortress:webauthn-prf-wrap:v2');
  try {
    const baseKey = await crypto.subtle.importKey(
      'raw',
      toBufferSource(prfBytes),
      'HKDF',
      false,
      ['deriveKey']
    );
    return await crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toBufferSource(prfSalt),
        info: toBufferSource(info),
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable wrapping key
      ['wrapKey', 'unwrapKey']
    );
  } finally {
    wipeBuffer(prfBytes, info);
  }
}

async function verifyAssertionResponse(
  response: AuthenticatorAssertionResponse,
  expectedChallenge: Uint8Array,
  expectedType: 'webauthn.get'
): Promise<void> {
  const clientDataBytes = new Uint8Array(response.clientDataJSON);
  const authDataBytes = new Uint8Array(response.authenticatorData);

  try {
    const clientData = JSON.parse(new TextDecoder().decode(clientDataBytes)) as {
      type?: string;
      challenge?: string;
      origin?: string;
    };

    if (clientData.type !== expectedType) {
      throw new Error('Invalid WebAuthn ceremony type');
    }
    if (clientData.origin !== window.location.origin) {
      throw new Error('WebAuthn origin mismatch');
    }
    if (!clientData.challenge) {
      throw new Error('Missing WebAuthn challenge');
    }

    const receivedChallenge = base64UrlToBuffer(clientData.challenge);
    try {
      if (!constantTimeEqual(receivedChallenge, expectedChallenge)) {
        throw new Error('WebAuthn challenge mismatch');
      }
    } finally {
      wipeBuffer(receivedChallenge);
    }

    // Verify authenticatorData: minimum 37 bytes (32 rpIdHash + 1 flags + 4 signCount)
    if (authDataBytes.byteLength < 37) {
      throw new Error('Malformed WebAuthn authenticatorData');
    }
    const rpIdBytes = new TextEncoder().encode(getRpId());
    const expectedRpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', toBufferSource(rpIdBytes)));
    const actualRpIdHash = authDataBytes.subarray(0, 32);
    try {
      if (!constantTimeEqual(actualRpIdHash, expectedRpIdHash)) {
        throw new Error('WebAuthn RP ID mismatch');
      }
    } finally {
      wipeBuffer(rpIdBytes, expectedRpIdHash);
    }

    const flags = authDataBytes[32];
    const userPresent = (flags & 0x01) !== 0;
    const userVerified = (flags & 0x04) !== 0;
    if (!userPresent || !userVerified) {
      throw new Error('Biometric user verification required');
    }
  } finally {
    wipeBuffer(clientDataBytes, authDataBytes);
  }
}

export async function registerBiometric(userId: string, userName: string): Promise<{
  credentialId: string;
  prfSalt: string;
  wrappingKey: CryptoKey;
}> {
  if (!isWebAuthnSupported()) {
    throw new Error('WebAuthn is not supported in this context');
  }

  const challenge = generateChallenge();
  const prfSalt = crypto.getRandomValues(new Uint8Array(32));
  const userIdBytes = new TextEncoder().encode(userId);

  try {
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge: toBufferSource(challenge),
        rp: { id: getRpId(), name: RP_NAME },
        user: {
          id: toBufferSource(userIdBytes),
          name: userName,
          displayName: userName,
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        extensions: {
          prf: {
            eval: {
              first: toBufferSource(prfSalt),
            },
          },
        } as AuthenticationExtensionsClientInputs,
        timeout: 60000,
        attestation: 'none',
      },
    }) as PublicKeyCredential | null;

    if (!credential) {
      throw new Error('Biometric enrollment canceled');
    }

    const credentialId = bufferToBase64Url(credential.rawId);
    const extResults = credential.getClientExtensionResults() as {
      prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } };
    };

    let prfFirst = extResults.prf?.results?.first;

    // Some authenticators report prf.enabled=true on create and evaluate on get()
    if (!prfFirst && extResults.prf?.enabled) {
      const authResult = await authenticateBiometric(credentialId, bufferToBase64Url(prfSalt));
      return {
        credentialId,
        prfSalt: bufferToBase64Url(prfSalt),
        wrappingKey: authResult.wrappingKey,
      };
    }

    if (!prfFirst) {
      throw new Error(
        'Your device authenticator does not support WebAuthn PRF key derivation required for zero-knowledge biometric unlock.'
      );
    }

    const wrappingKey = await deriveWrappingKeyFromPrf(prfFirst, prfSalt);
    return {
      credentialId,
      prfSalt: bufferToBase64Url(prfSalt),
      wrappingKey,
    };
  } finally {
    wipeBuffer(challenge, prfSalt, userIdBytes);
  }
}

export async function authenticateBiometric(
  credentialId: string,
  prfSaltB64Url: string
): Promise<{ verified: boolean; wrappingKey: CryptoKey }> {
  if (!isWebAuthnSupported()) {
    throw new Error('WebAuthn is not supported in this context');
  }
  if (!credentialId || !prfSaltB64Url) {
    throw new Error('Biometric credential is incomplete');
  }

  const challenge = generateChallenge();
  const credIdBytes = base64UrlToBuffer(credentialId);
  const prfSalt = base64UrlToBuffer(prfSaltB64Url);

  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: toBufferSource(challenge),
        rpId: getRpId(),
        allowCredentials: [{ id: toBufferSource(credIdBytes), type: 'public-key' }],
        userVerification: 'required',
        extensions: {
          prf: {
            eval: {
              first: toBufferSource(prfSalt),
            },
          },
        } as AuthenticationExtensionsClientInputs,
        timeout: 60000,
      },
    }) as PublicKeyCredential | null;

    if (!credential) {
      throw new Error('Biometric authentication canceled');
    }

    const response = credential.response as AuthenticatorAssertionResponse;
    await verifyAssertionResponse(response, challenge, 'webauthn.get');

    const extResults = credential.getClientExtensionResults() as {
      prf?: { results?: { first?: ArrayBuffer } };
    };
    const prfFirst = extResults.prf?.results?.first;
    if (!prfFirst) {
      throw new Error('Authenticator did not return PRF key material');
    }

    const wrappingKey = await deriveWrappingKeyFromPrf(prfFirst, prfSalt);
    return { verified: true, wrappingKey };
  } finally {
    wipeBuffer(challenge, credIdBytes, prfSalt);
  }
}
