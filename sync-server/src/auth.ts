import type { Role } from "./permissions";

const encoder = new TextEncoder();

export interface AuthPayload {
  sub: string;
  exp?: number;
  iat?: number;
  purpose?: string;
}

export interface WsTicketPayload {
  sub: string;
  purpose: "ws-ticket";
  spaceId: string;
  folderId: string;
  docId: string;
  role: Role;
  jti: string;
  iat: number;
  exp: number;
}

const DEFAULT_WS_TICKET_TTL_SECONDS = 30;
const usedTicketJtis = new Map<string, number>();

export function resetUsedTicketsForTest(): void {
  usedTicketJtis.clear();
}

function pruneExpiredTickets(nowSeconds: number): void {
  for (const [jti, exp] of usedTicketJtis) {
    if (exp <= nowSeconds) {
      usedTicketJtis.delete(jti);
    }
  }
}

export function consumeTicketJti(
  jti: string,
  expSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  pruneExpiredTickets(nowSeconds);
  if (usedTicketJtis.has(jti)) {
    return false;
  }
  usedTicketJtis.set(jti, expSeconds);
  return true;
}

export function redactUrlSecrets(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    for (const key of ["token", "ticket", "auth", "authorization"]) {
      if (parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, "[REDACTED]");
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl.replace(/([?&](?:token|ticket|auth)=)[^&]+/gi, "$1[REDACTED]");
  }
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
    // Reject short-lived ws-tickets when verifying regular API Bearer tokens
    if (candidate.purpose === "ws-ticket") return null;
    if (candidate.exp !== undefined) {
      if (typeof candidate.exp !== "number" || !Number.isFinite(candidate.exp)) return null;
      if (candidate.exp <= nowSeconds) return null;
    }
    return candidate as AuthPayload;
  } catch {
    return null;
  }
}

export async function signWsTicket(
  params: {
    sub: string;
    spaceId: string;
    folderId: string;
    docId: string;
    role: Role;
    ttlSeconds?: number;
    nowSeconds?: number;
    jti?: string;
  },
  secret: string,
): Promise<{ ticket: string; payload: WsTicketPayload }> {
  const iat = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(5, Math.min(120, params.ttlSeconds ?? DEFAULT_WS_TICKET_TTL_SECONDS));
  const payload: WsTicketPayload = {
    sub: params.sub,
    purpose: "ws-ticket",
    spaceId: params.spaceId,
    folderId: params.folderId,
    docId: params.docId,
    role: params.role,
    jti: params.jti ?? crypto.randomUUID(),
    iat,
    exp: iat + ttl,
  };
  const payloadPart = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signature = await hmacSha256(payloadPart, secret);
  return {
    ticket: `${payloadPart}.${base64UrlEncode(signature)}`,
    payload,
  };
}

export async function verifyWsTicket(
  ticket: string,
  secret: string,
  expected: { spaceId: string; folderId: string; docId: string },
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<WsTicketPayload | null> {
  if (!secret) return null;
  const parts = ticket.split(".");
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
    const p = parsed as Partial<WsTicketPayload>;
    if (
      p.purpose !== "ws-ticket" ||
      typeof p.sub !== "string" ||
      !p.sub ||
      typeof p.jti !== "string" ||
      !p.jti ||
      typeof p.exp !== "number" ||
      !Number.isFinite(p.exp) ||
      p.exp <= nowSeconds
    ) {
      return null;
    }
    if (
      p.spaceId !== expected.spaceId ||
      p.folderId !== expected.folderId ||
      p.docId !== expected.docId
    ) {
      return null;
    }
    if (p.role !== "reader" && p.role !== "editor" && p.role !== "admin") {
      return null;
    }
    // Single-use enforcement: replay of the same ticket is rejected.
    if (!consumeTicketJti(p.jti, p.exp, nowSeconds)) {
      return null;
    }
    return p as WsTicketPayload;
  } catch {
    return null;
  }
}

export function extractBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}
