import {
  DEFAULT_MAX_ATTACHMENT_BYTES,
  attachmentDedupKey,
  isValidSha256Hex,
  sha256Hex,
} from "./attachments";
import {
  extractBearerToken,
  signWsTicket,
  verifyToken,
  verifyWsTicket,
} from "./auth";
import {
  createFolder,
  folderBelongsToSpace,
  getPublishedPage,
  getSpaceRole,
  listFolders,
  registerDocument,
  upsertPublishedPage,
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

  if (segments.length === 2 && segments[0] === "p" && request.method === "GET") {
    return handlePublicPage(env, segments[1]);
  }

  const isWsUpgrade =
    request.headers.get("Upgrade")?.toLowerCase() === "websocket";
  const isDocWsRoute =
    segments[0] === "spaces" &&
    segments.length === 7 &&
    segments[2] === "folders" &&
    segments[4] === "documents" &&
    segments[6] === "ws";

  // Issue 06 Fix: Reject long-lived Bearer tokens in URL query strings.
  // WebSocket upgrades authenticate via Authorization header OR a short-lived
  // single-use `?ticket=` issued by `POST .../ws-ticket`.
  const bearerToken = extractBearerToken(request.headers.get("Authorization"));
  let authSub: string | null = null;
  let ticketRole: Role | null = null;

  if (bearerToken) {
    const verified = await verifyToken(bearerToken, env.AUTH_SECRET);
    if (verified) {
      authSub = verified.sub;
    }
  } else if (isWsUpgrade && isDocWsRoute) {
    const ticket = url.searchParams.get("ticket")?.trim() || null;
    if (ticket) {
      const verifiedTicket = await verifyWsTicket(ticket, env.AUTH_SECRET, {
        spaceId: segments[1],
        folderId: segments[3],
        docId: segments[5],
      });
      if (verifiedTicket) {
        authSub = verifiedTicket.sub;
        ticketRole = verifiedTicket.role;
      }
    }
  }

  if (!authSub) {
    return json({ error: "unauthorized" }, 401, {
      "www-authenticate": "Bearer",
    });
  }

  if (segments[0] !== "spaces" || segments.length < 3) {
    return json({ error: "not found" }, 404);
  }

  const spaceId = segments[1];
  const rest = segments.slice(2);

  const dbRole = await getSpaceRole(env.DB, spaceId, authSub);
  const role = dbRole;
  if (!role || !canRead(role)) {
    return json({ error: "forbidden" }, 403);
  }
  // If connected via a ticket, never escalate above either the ticket role or current DB role.
  const effectiveRole: Role =
    ticketRole === "reader" ? "reader" : role;

  if (rest.length === 1 && rest[0] === "folders") {
    return handleFolders(request, env, spaceId, effectiveRole);
  }

  if (rest.length === 1 && rest[0] === "publish") {
    return handlePublish(request, env, spaceId, effectiveRole, authSub);
  }

  if (rest[0] === "attachments") {
    return handleAttachments(request, env, spaceId, rest, effectiveRole, authSub, url);
  }

  if (
    rest.length === 5 &&
    rest[0] === "folders" &&
    rest[2] === "documents" &&
    rest[4] === "ws-ticket"
  ) {
    return handleIssueWsTicket(
      request,
      env,
      spaceId,
      rest[1],
      rest[3],
      effectiveRole,
      authSub,
    );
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
      effectiveRole,
      authSub,
    );
  }

  return json({ error: "not found" }, 404);
}

async function handleIssueWsTicket(
  request: Request,
  env: Env,
  spaceId: string,
  folderId: string,
  docId: string,
  role: Role,
  userId: string,
): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "method not allowed" }, 405);
  }
  if (!(await folderBelongsToSpace(env.DB, spaceId, folderId))) {
    return json({ error: "folder not found in space" }, 404);
  }

  const { ticket, payload } = await signWsTicket(
    {
      sub: userId,
      spaceId,
      folderId,
      docId,
      role,
    },
    env.AUTH_SECRET,
  );
  return json(
    {
      ticket,
      expiresAt: payload.exp * 1000,
      role: payload.role,
    },
    200,
    { "cache-control": "no-store" },
  );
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

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderMarkdownAsHtml(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith("### ")) {
      out.push(`<h3>${escapeHtml(line.slice(4))}</h3>`);
    } else if (line.startsWith("## ")) {
      out.push(`<h2>${escapeHtml(line.slice(3))}</h2>`);
    } else if (line.startsWith("# ")) {
      out.push(`<h1>${escapeHtml(line.slice(2))}</h1>`);
    } else if (line.startsWith("> ")) {
      out.push(`<blockquote>${escapeHtml(line.slice(2))}</blockquote>`);
    } else if (line.startsWith("- [x] ") || line.startsWith("- [X] ")) {
      out.push(`<p>&#9745; ${escapeHtml(line.slice(6))}</p>`);
    } else if (line.startsWith("- [ ] ")) {
      out.push(`<p>&#9744; ${escapeHtml(line.slice(6))}</p>`);
    } else if (line.startsWith("- ")) {
      out.push(`<p>&bull; ${escapeHtml(line.slice(2))}</p>`);
    } else {
      out.push(`<p>${escapeHtml(line)}</p>`);
    }
  }
  return out.join("\n");
}

async function handlePublish(
  request: Request,
  env: Env,
  spaceId: string,
  role: Role,
  userId: string,
): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "method not allowed" }, 405);
  }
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

  const candidate = body as {
    docId?: unknown;
    title?: unknown;
    markdown?: unknown;
    slug?: unknown;
  };
  const docId = typeof candidate.docId === "string" ? candidate.docId.trim() : "";
  const title = typeof candidate.title === "string" ? candidate.title.trim() : "";
  const markdown = typeof candidate.markdown === "string" ? candidate.markdown : "";
  if (!docId || !title) {
    return json({ error: "docId and title are required" }, 400);
  }

  const rawSlug =
    typeof candidate.slug === "string" && candidate.slug.trim().length > 0
      ? candidate.slug.trim()
      : `${spaceId}-${docId}`;
  const slug = rawSlug.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80);

  const now = Date.now();
  await upsertPublishedPage(env.DB, {
    slug,
    space_id: spaceId,
    doc_id: docId,
    title,
    markdown,
    published_by: userId,
    published_at: now,
  });

  return json({ slug, url: `/p/${slug}`, publishedAt: now }, 201);
}

async function handlePublicPage(env: Env, rawSlug: string): Promise<Response> {
  const slug = rawSlug.trim();
  const page = slug ? await getPublishedPage(env.DB, slug) : null;
  if (!page) {
    return new Response("Not Found", { status: 404 });
  }

  const html = `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(page.title)} · LinkNote</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #09090b; color: #e4e4e7; margin: 0; padding: 2.5rem 1.25rem; line-height: 1.7; }
    main { max-width: 720px; margin: 0 auto; }
    h1, h2, h3 { color: #fafafa; }
    blockquote { border-left: 3px solid #6366f1; margin: 1rem 0; padding-left: 1rem; color: #a1a1aa; }
    .meta { font-size: 0.8rem; color: #71717a; margin-bottom: 2rem; border-bottom: 1px solid #27272a; padding-bottom: 0.75rem; }
  </style>
</head>
<body>
  <main>
    <div class="meta">LinkNote 읽기 전용 공유 페이지 · ${escapeHtml(page.title)}</div>
    ${renderMarkdownAsHtml(page.markdown)}
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
      "cache-control": "public, max-age=60",
    },
  });
}
