/**
 * Web product Signal chat path — `createProductSignalClient`
 * (browser default → x25519; opt-in OpenE2EE via `lh.signalBackend`).
 * Private identity/session blobs live in IndexedDB via secure-kv.
 */
import {
  createProductChatIdentity,
  getProductSignalClient,
  isProductOpenE2eeIdentityPub,
  isProductX25519IdentityPub,
  productBackendFromIdentityPub,
  productChatDecrypt,
  productChatEncrypt,
  productChatEstablish,
  type DevicePublicKeys,
  type SecureSession,
} from "@logoshome/crypto";
import { api } from "./api";
import { loadProductSignalPrefer } from "./product-signal-prefer";
import { secureGet, secureRemove, secureSet } from "./secure-kv";

export const PRODUCT_PRIV_KEY = "lh.product.signal.priv";
const PRODUCT_SESSION_PREFIX = "lh.product.session.";
const PRODUCT_HEADER_PREFIX = "product:";

type PeerDeviceBundle = {
  deviceId: string;
  identityKeyPub: string | null;
  signedPrekeyPub: string | null;
  signedPrekeySig: string | null;
  signedPrekeyId: number | null;
  registrationId: number | null;
  oneTimePrekey: { id: number; pub: string } | null;
};

function peerMatchesPrefer(
  identityKeyPub: string,
  prefer: ReturnType<typeof loadProductSignalPrefer>,
): boolean {
  if (prefer === "opene2ee") return isProductOpenE2eeIdentityPub(identityKeyPub);
  return isProductX25519IdentityPub(identityKeyPub);
}

/** Generate product identity, persist private blob, return public bundle for upload. */
export async function mintProductIdentityForUpload(): Promise<DevicePublicKeys> {
  const prefer = loadProductSignalPrefer();
  const { identity } = await createProductChatIdentity(prefer);
  await secureSet(PRODUCT_PRIV_KEY, identity.privateState);
  return identity.publicBundle;
}

export async function loadProductPrivate(): Promise<string | null> {
  return secureGet(PRODUCT_PRIV_KEY);
}

export async function hasProductIdentity(): Promise<boolean> {
  return Boolean(await secureGet(PRODUCT_PRIV_KEY));
}

function isProductIdentityPub(identityKeyPub: string): boolean {
  return (
    isProductOpenE2eeIdentityPub(identityKeyPub) || isProductX25519IdentityPub(identityKeyPub)
  );
}

async function fetchPeerProductBundle(peerUserId: string): Promise<DevicePublicKeys | null> {
  const prefer = loadProductSignalPrefer();
  try {
    const res = await api<{ devices: PeerDeviceBundle[] }>(
      `/v1/keys/${encodeURIComponent(peerUserId)}`,
    );
    // Prefer a device that matches local backend; otherwise accept any product bundle
    // (establish uses the peer's backend via productBackendFromIdentityPub).
    const candidates = res.devices.filter(
      (d) =>
        d.identityKeyPub &&
        d.signedPrekeyPub &&
        d.signedPrekeySig &&
        d.signedPrekeyId != null &&
        isProductIdentityPub(d.identityKeyPub),
    );
    const device =
      candidates.find((d) => peerMatchesPrefer(d.identityKeyPub!, prefer)) ?? candidates[0] ?? null;
    if (!device?.identityKeyPub || !device.signedPrekeyPub || !device.signedPrekeySig) {
      return null;
    }
    return {
      identityKeyPub: device.identityKeyPub,
      signedPrekeyPub: device.signedPrekeyPub,
      signedPrekeySig: device.signedPrekeySig,
      signedPrekeyId: device.signedPrekeyId ?? 1,
      oneTimePrekeyPub: device.oneTimePrekey?.pub,
      oneTimePrekeyId: device.oneTimePrekey?.id,
      registrationId: device.registrationId ?? 0,
    };
  } catch {
    return null;
  }
}

/** True when the peer has uploaded a product crypto identity we can establish with. */
export async function peerHasProductKeys(peerUserId: string): Promise<boolean> {
  return Boolean(await fetchPeerProductBundle(peerUserId));
}

/** Peer-scoped so group fan-out can keep one session per member. */
function productSessionKey(conversationId: string, peerUserId: string): string {
  return `${PRODUCT_SESSION_PREFIX}${conversationId}:${peerUserId}`;
}

function sessionLooksUsable(session: SecureSession): boolean {
  try {
    const blob = JSON.parse(
      decodeURIComponent(escape(atob(session.stateBlob))),
    ) as { sharedMaterial?: string; role?: string; usedPQXDH?: boolean };
    // Browser cannot finish PQXDH responder handshakes (no node: internals).
    if (!blob.sharedMaterial) return false;
    return true;
  } catch {
    // x25519 / other backends may use a different stateBlob shape — keep if present.
    return Boolean(session.stateBlob);
  }
}

async function loadOrEstablishSession(
  conversationId: string,
  peerUserId: string,
  localPrivate: string,
  remote: DevicePublicKeys,
): Promise<SecureSession> {
  const key = productSessionKey(conversationId, peerUserId);
  const raw = await secureGet(key);
  if (raw) {
    try {
      const existing = JSON.parse(raw) as SecureSession;
      if (sessionLooksUsable(existing)) return existing;
    } catch {
      /* re-establish */
    }
    await secureRemove(key);
  }
  const prefer = productBackendFromIdentityPub(remote.identityKeyPub);
  const client = await getProductSignalClient(prefer);
  const session = await productChatEstablish(client, localPrivate, remote);
  await secureSet(key, JSON.stringify(session));
  return session;
}

export function isProductRatchetHeader(ratchetHeader: string): boolean {
  return ratchetHeader.startsWith(PRODUCT_HEADER_PREFIX);
}

export async function tryEncryptProductChatMessage(
  conversationId: string,
  plaintext: string,
  peerUserId?: string | null,
  expiresAt?: number,
  cachedOnly = false,
): Promise<{ ratchetHeader: string; ciphertext: string; mode: "product" } | null> {
  if (!peerUserId) return null;
  const localPrivate = await loadProductPrivate();
  if (!localPrivate) return null;

  const sessionKey = productSessionKey(conversationId, peerUserId);

  // Warm path: reuse IndexedDB session — do not hit /v1/keys on every send.
  const cachedRaw = await secureGet(sessionKey);
  if (cachedRaw) {
    try {
      const session = JSON.parse(cachedRaw) as SecureSession;
      if (sessionLooksUsable(session)) {
        const client = await getProductSignalClient(loadProductSignalPrefer());
        const enc = await productChatEncrypt(client, session, plaintext, expiresAt);
        await secureSet(sessionKey, JSON.stringify(session));
        return {
          ratchetHeader: PRODUCT_HEADER_PREFIX + enc.ratchetHeader,
          ciphertext: enc.ciphertext,
          mode: "product",
        };
      }
    } catch {
      await secureRemove(sessionKey);
    }
  }

  if(cachedOnly)return null;
  const remote = await fetchPeerProductBundle(peerUserId);
  if (!remote) return null;

  const prefer = productBackendFromIdentityPub(remote.identityKeyPub);
  const client = await getProductSignalClient(prefer);
  try {
    const session = await loadOrEstablishSession(conversationId, peerUserId, localPrivate, remote);
    const enc = await productChatEncrypt(client, session, plaintext, expiresAt);
    await secureSet(sessionKey, JSON.stringify(session));
    return {
      ratchetHeader: PRODUCT_HEADER_PREFIX + enc.ratchetHeader,
      ciphertext: enc.ciphertext,
      mode: "product",
    };
  } catch {
    // Clear broken sessions (e.g. prior PQXDH + node:module failures) and retry once.
    await secureRemove(sessionKey);
    try {
      const session = await loadOrEstablishSession(conversationId, peerUserId, localPrivate, remote);
      const enc = await productChatEncrypt(client, session, plaintext, expiresAt);
      await secureSet(sessionKey, JSON.stringify(session));
      return {
        ratchetHeader: PRODUCT_HEADER_PREFIX + enc.ratchetHeader,
        ciphertext: enc.ciphertext,
        mode: "product",
      };
    } catch {
      return null;
    }
  }
}

export async function tryDecryptProductChatMessage(
  conversationId: string,
  ratchetHeader: string,
  ciphertext: string,
  peerUserId?: string | null,
): Promise<string | null> {
  if (!isProductRatchetHeader(ratchetHeader)) return null;
  const localPrivate = await loadProductPrivate();
  if (!localPrivate) return null;
  if (!peerUserId) return null;

  const key = productSessionKey(conversationId, peerUserId);
  let sessionRaw = await secureGet(key);
  if (!sessionRaw) {
    const remote = await fetchPeerProductBundle(peerUserId);
    if (remote) {
      await loadOrEstablishSession(conversationId, peerUserId, localPrivate, remote);
      sessionRaw = await secureGet(key);
    }
  }
  if (!sessionRaw) return null;

  let session: SecureSession;
  try {
    session = JSON.parse(sessionRaw) as SecureSession;
  } catch {
    return null;
  }

  const client = await getProductSignalClient(loadProductSignalPrefer());
  const header = ratchetHeader.slice(PRODUCT_HEADER_PREFIX.length);
  try {
    const plain = await productChatDecrypt(client, session, {
      ratchetHeader: header,
      ciphertext,
      contentType: "msg",
    });
    await secureSet(key, JSON.stringify(session));
    return plain;
  } catch {
    return null;
  }
}
