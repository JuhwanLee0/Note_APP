import {
  DEFAULT_MAX_ATTACHMENT_BYTES,
  attachmentDedupKey,
  isValidSha256Hex,
  sha256Hex,
} from "./attachments";
import { extractBearerToken, verifyToken } from "./auth";
import {
  createFolder,
  folderBelongsToSpace,
  getSpaceRole,
  listFolders,
  registerDocument,
} from "./db";
import { canRead, canWrite, type Role } from "./permissions";
import { YjsRoom } from "./yjsRoom";

export { YjsRoom };

export interface Env {
  YJS_ROOM: DurableObjectNamespace;
  ATTACHMENTS_BUCKET: R2Bucket;
  DB: D1Database;
  AUTH_SECRET: string;
  MAX_ATTACHMENT_BYTES?: string;
}

function json(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function maxAttachmentBytes(value: string | undefined): number {
  const parsed = value ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_MAX_ATTACHMENT_BYTES;
}

export async function handleRequest(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });

  if (segments.length === 1 && segments[0] === "health" && request.method === "GET") {
    return json({ ok: true });
  }

  const isWsUpgrade =
    request.headers.get("Upgrade")?.toLowerCase() === "websocket";
  const token =
    extractBearerToken(request.headers.get("Authorization")) ??
    (isWsUpgrade ? url.searchParams.get("token")?.trim() || null : null);
  const auth = token ? await verifyToken(token, env.AUTH_SECRET) : null;
  if (!auth) {
    return json({ error: "unauthorized" }, 401, {
      "www-authenticate": "Bearer",
    });
  }

  if (segments[0] !== "spaces" || segments.length < 3) {
    return json({ error: "not found" }, 404);
  }

  const spaceId = segments[1];
  const rest = segments.slice(2);

  const role = await getSpaceRole(env.DB, spaceId, auth.sub);
  if (!role || !canRead(role)) {
    return json({ error: "forbidden" }, 403);
  }

  if (rest.length === 1 && rest[0] === "folders") {
    return handleFolders(request, env, spaceId, role);
  }

  if (rest[0] === "attachments") {
    return handleAttachments(request, env, spaceId, rest, role, auth.sub, url);
  }

  if (
    rest.length === 5 &&
    rest[0] === "folders" &&
    rest[2] === "documents" &&
    rest[4] === "ws"
  ) {
    return handleDocumentWebSocket(
      request,
      env,
      spaceId,
      rest[1],
      rest[3],
      role,
      auth.sub,
    );
  }

  return json({ error: "not found" }, 404);
}

async function handleFolders(
  request: Request,
  env: Env,
  spaceId: string,
  role: Role,
): Promise<Response> {
  if (request.method === "GET") {
    const folders = await listFolders(env.DB, spaceId);
    return json({ folders });
  }

  if (request.method === "POST") {
    if (!canWrite(role)) {
      return json({ error: "read-only" }, 403);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "invalid json" }, 400);
    }
    if (typeof body !== "object" || body === null) {
      return json({ error: "invalid json" }, 400);
    }
    const candidate = body as { id?: unknown; path?: unknown };
    const path = typeof candidate.path === "string" ? candidate.path.trim() : "";
    if (!path) {
      return json({ error: "path is required" }, 400);
    }
    const folderId =
      typeof candidate.id === "string" && candidate.id.trim().length > 0
        ? candidate.id.trim()
        : crypto.randomUUID();

    try {
      await createFolder(env.DB, spaceId, folderId, path, Date.now());
    } catch {
      return json({ error: "folder already exists" }, 409);
    }
    return json({ folder: { id: folderId, spaceId, path } }, 201);
  }

  return json({ error: "method not allowed" }, 405);
}

async function handleAttachments(
  request: Request,
  env: Env,
  spaceId: string,
  rest: string[],
  role: Role,
  userId: string,
  url: URL,
): Promise<Response> {
  if (rest.length === 1 && request.method === "POST") {
    if (!canWrite(role)) {
      return json({ error: "read-only" }, 403);
    }

    const folderId = url.searchParams.get("folderId");
    if (folderId && !(await folderBelongsToSpace(env.DB, spaceId, folderId))) {
      return json({ error: "folder not found in space" }, 404);
    }

    const limit = maxAttachmentBytes(env.MAX_ATTACHMENT_BYTES);
    const contentLength = Number(request.headers.get("content-length") ?? "");
    if (Number.isFinite(contentLength) && contentLength > limit) {
      return json({ error: "attachment too large" }, 413);
    }

    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > limit) {
      return json({ error: "attachment too large" }, 413);
    }

    const sha256 = await sha256Hex(bytes);
    const declared = url.searchParams.get("sha256") ?? request.headers.get("x-content-sha256");
    if (declared !== null && declared.length > 0) {
      const normalized = declared.toLowerCase();
      if (!isValidSha256Hex(normalized) || normalized !== sha256) {
        return json({ error: "sha256 mismatch" }, 400);
      }
    }

    const key = attachmentDedupKey(spaceId, sha256);
    const existing = await env.ATTACHMENTS_BUCKET.head(key);
    if (existing) {
      return json({
        key,
        sha256,
        size: existing.size,
        deduplicated: true,
      });
    }

    const contentType =
      request.headers.get("content-type") ?? "application/octet-stream";
    await env.ATTACHMENTS_BUCKET.put(key, bytes, {
      httpMetadata: { contentType },
      customMetadata: { sha256, spaceId, uploadedBy: userId },
    });
    return json(
      {
        key,
        sha256,
        size: bytes.byteLength,
        deduplicated: false,
      },
      201,
    );
  }

  if (rest.length === 2 && request.method === "GET") {
    const sha256 = rest[1].toLowerCase();
    if (!isValidSha256Hex(sha256)) {
      return json({ error: "invalid sha256" }, 400);
    }

    const key = attachmentDedupKey(spaceId, sha256);
    const object = await env.ATTACHMENTS_BUCKET.get(key);
    if (!object) {
      return json({ error: "attachment not found" }, 404);
    }

    const headers = new Headers();
    headers.set(
      "content-type",
      object.httpMetadata?.contentType ?? "application/octet-stream",
    );
    headers.set("content-length", String(object.size));
    headers.set("x-content-sha256", sha256);
    headers.set("etag", object.httpEtag);
    headers.set("cache-control", "private, no-store");
    return new Response(object.body, { status: 200, headers });
  }

  return json({ error: "not found" }, 404);
}

async function handleDocumentWebSocket(
  request: Request,
  env: Env,
  spaceId: string,
  folderId: string,
  docId: string,
  role: Role,
  userId: string,
): Promise<Response> {
  if (request.method !== "GET") {
    return json({ error: "method not allowed" }, 405);
  }
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return json({ error: "expected websocket upgrade" }, 426);
  }
  if (!(await folderBelongsToSpace(env.DB, spaceId, folderId))) {
    return json({ error: "folder not found in space" }, 404);
  }

  const writable = canWrite(role);
  if (writable) {
    await registerDocument(env.DB, spaceId, folderId, docId, Date.now());
  }

  const roomId = env.YJS_ROOM.idFromName(`${spaceId}:${docId}`);
  const stub = env.YJS_ROOM.get(roomId);

  const doUrl = new URL("https://yjs-room.internal/connect");
  doUrl.searchParams.set("spaceId", spaceId);
  doUrl.searchParams.set("folderId", folderId);
  doUrl.searchParams.set("docId", docId);

  const headers = new Headers();
  headers.set("Upgrade", "websocket");
  headers.set("x-user-id", userId);
  headers.set("x-role", role);
  headers.set("x-can-write", writable ? "1" : "0");
  headers.set("x-space-id", spaceId);
  headers.set("x-folder-id", folderId);
  headers.set("x-doc-id", docId);

  return stub.fetch(
    new Request(doUrl.toString(), { method: "GET", headers }),
  );
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
