const encoder = new TextEncoder();

export interface AuthPayload {
  sub: string;
  exp?: number;
  iat?: number;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(value: string): Uint8Array | null {
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + "=".repeat(padLength));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function hmacSha256(data: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return new Uint8Array(signature);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export async function signToken(payload: AuthPayload, secret: string): Promise<string> {
  const payloadPart = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signature = await hmacSha256(payloadPart, secret);
  return `${payloadPart}.${base64UrlEncode(signature)}`;
}

export async function verifyToken(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<AuthPayload | null> {
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadPart, signaturePart] = parts;
  if (!payloadPart || !signaturePart) return null;

  const providedSignature = base64UrlDecode(signaturePart);
  if (!providedSignature) return null;

  const expectedSignature = await hmacSha256(payloadPart, secret);
  if (!timingSafeEqual(providedSignature, expectedSignature)) return null;

  const payloadBytes = base64UrlDecode(payloadPart);
  if (!payloadBytes) return null;

  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (typeof parsed !== "object" || parsed === null) return null;
    const candidate = parsed as Partial<AuthPayload>;
    if (typeof candidate.sub !== "string" || candidate.sub.length === 0) return null;
    if (candidate.exp !== undefined) {
      if (typeof candidate.exp !== "number" || !Number.isFinite(candidate.exp)) return null;
      if (candidate.exp <= nowSeconds) return null;
    }
    return candidate as AuthPayload;
  } catch {
    return null;
  }
}

export function extractBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}
