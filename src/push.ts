// Web Push without dependencies: VAPID (RFC 8292) and message encryption (RFC 8291, aes128gcm).
//
// The payload is encrypted for the browser that subscribed; the push service (Apple, Google, Mozilla,
// Microsoft) only relays bytes it can't read. The server only ever POSTs to those services' hosts, never to
// an address a browser made up.
import { createCipheriv, createDecipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";

export const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
export const unb64u = (s: string) => Buffer.from(s, "base64url");

export type Vapid = { publicKey: string; privateJwk: { kty: "EC"; crv: "P-256"; d: string; x: string; y: string } };
export type PushSub = { endpoint: string; p256dh: string; auth: string };

export function newVapid(): Vapid {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" }) as any;
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), unb64u(jwk.x), unb64u(jwk.y)])), privateJwk: { kty: "EC", crv: "P-256", d: jwk.d, x: jwk.x, y: jwk.y } };
}

/** Push services browsers actually use. Anything else is refused. */
const PUSH_HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

export function validSubscription(s: any): PushSub | null {
  const endpoint = typeof s?.endpoint === "string" ? s.endpoint : "";
  const p256dh = typeof s?.keys?.p256dh === "string" ? s.keys.p256dh : "";
  const auth = typeof s?.keys?.auth === "string" ? s.keys.auth : "";
  if (endpoint.length > 1000) return null;
  let url: URL;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== "https:" || url.port || !PUSH_HOSTS.some((r) => r.test(url.hostname))) return null;
  const k = unb64u(p256dh), a = unb64u(auth);
  if (k.length !== 65 || k[0] !== 4 || a.length !== 16) return null;
  return { endpoint, p256dh, auth };
}

/** Signed VAPID header for one push service origin (valid 12 h). */
export function vapidAuth(vapid: Vapid, endpoint: string, subject: string, now = Date.now()): string {
  const aud = new URL(endpoint).origin;
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = createPrivateKey({ key: vapid.privateJwk, format: "jwk" });
  const sig = sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${vapid.publicKey}`;
}

const hkdf = (ikm: Buffer, salt: Buffer, info: Buffer, len: number) => Buffer.from(hkdfSync("sha256", ikm, salt, info, len));

/** RFC 8291 encryption of one record. `fixed` is only for tests (known salt / server key). */
export function encrypt(payload: Buffer, sub: Pick<PushSub, "p256dh" | "auth">, fixed?: { salt: Buffer; asPrivate: Buffer }): Buffer {
  const uaPublic = unb64u(sub.p256dh);
  const authSecret = unb64u(sub.auth);
  const ecdh = createECDH("prime256v1");
  if (fixed) ecdh.setPrivateKey(fixed.asPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hkdf(shared, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const salt = fixed?.salt ?? randomBytes(16);
  const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

/** The browser's side of RFC 8291 (used by tests to prove `encrypt` is right). */
export function decrypt(data: Buffer, uaPrivate: Buffer, authSecret: Buffer): Buffer {
  const salt = data.subarray(0, 16);
  const idlen = data[20]!;
  const asPublic = data.subarray(21, 21 + idlen);
  const body = data.subarray(21 + idlen);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(uaPrivate);
  const uaPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(asPublic);
  const ikm = hkdf(shared, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]), 32);
  const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(body.subarray(body.length - 16));
  const plain = Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
  return plain.subarray(0, plain.lastIndexOf(2));
}

export type PushResult = { ok: boolean; status: number; gone: boolean };
export type PushSender = (sub: PushSub, payload: object) => Promise<PushResult>;

/** Sends one notification. `gone` = the subscription no longer exists (unsubscribed, app removed). */
export function pushSender(vapid: Vapid, subject: string): PushSender {
  return async (sub, payload) => {
    try {
      const r = await fetch(sub.endpoint, {
        method: "POST",
        headers: {
          TTL: "86400",
          Urgency: "high",
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          Authorization: vapidAuth(vapid, sub.endpoint, subject),
        },
        body: new Uint8Array(encrypt(Buffer.from(JSON.stringify(payload)), sub)),
        signal: AbortSignal.timeout(10_000),
      });
      return { ok: r.ok, status: r.status, gone: r.status === 404 || r.status === 410 };
    } catch {
      return { ok: false, status: 0, gone: false };
    }
  };
}
