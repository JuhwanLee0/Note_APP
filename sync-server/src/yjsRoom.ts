import * as Y from "yjs";
import { isRole, type Role } from "./permissions";
import {
  TAG_SYNC_STEP1,
  TAG_SYNC_STEP2,
  TAG_UPDATE,
  decodeMessage,
  encodeMessage,
} from "./protocol";

const SNAPSHOT_KEY = "snapshot";
const PERSIST_DELAY_MS = 500;

interface ConnectionState {
  userId: string;
  role: Role;
  canWrite: boolean;
}

export class YjsRoom {
  private readonly ctx: DurableObjectState;
  private readonly doc: Y.Doc;
  private readonly ready: Promise<void>;
  private dirty = false;

  constructor(ctx: DurableObjectState, _env: unknown) {
    this.ctx = ctx;
    this.doc = new Y.Doc();
    this.ready = ctx.blockConcurrencyWhile(async () => {
      await this.loadSnapshot();
      this.doc.on("update", this.handleDocUpdate);
    });
  }

  async waitForReady(): Promise<void> {
    await this.ready;
  }

  async fetch(request: Request): Promise<Response> {
    await this.ready;

    const url = new URL(request.url);
    if (url.pathname === "/revoke" && request.method === "POST") {
      return this.handleRevoke(request);
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const userId = request.headers.get("x-user-id") ?? "";
    const roleHeader = request.headers.get("x-role");
    if (!userId || !isRole(roleHeader)) {
      return new Response("Missing room identity", { status: 400 });
    }

    const state: ConnectionState = {
      userId,
      role: roleHeader,
      canWrite: roleHeader === "editor" || roleHeader === "admin",
    };

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(state);

    this.safeSend(
      server,
      encodeMessage(TAG_SYNC_STEP1, Y.encodeStateVector(this.doc)),
    );

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    await this.ready;
    if (typeof message === "string") return;

    const decoded = decodeMessage(message);
    if (!decoded) return;

    if (decoded.tag === TAG_SYNC_STEP1) {
      const update = Y.encodeStateAsUpdate(this.doc, decoded.payload);
      this.safeSend(ws, encodeMessage(TAG_SYNC_STEP2, update));
      return;
    }

    const state = this.getConnectionState(ws);
    if (!state || !state.canWrite) {
      try {
        ws.close(1008, "read-only");
      } catch {
        // socket already closed
      }
      return;
    }

    if (decoded.tag === TAG_SYNC_STEP2 || decoded.tag === TAG_UPDATE) {
      try {
        Y.applyUpdate(this.doc, decoded.payload, ws);
      } catch {
        try {
          ws.close(1003, "invalid update");
        } catch {
          // socket already closed
        }
      }
    }
  }

  async webSocketClose(
    _ws: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    await this.ready;
    if (this.dirty) {
      await this.persistSnapshot();
    }
  }

  webSocketError(ws: WebSocket, _error: unknown): void {
    try {
      ws.close(1011, "internal error");
    } catch {
      // socket already closed
    }
  }

  async alarm(): Promise<void> {
    await this.ready;
    if (this.dirty) {
      await this.persistSnapshot();
    }
  }

  private async handleRevoke(request: Request): Promise<Response> {
    let payload: { userId?: unknown } | null = null;
    try {
      payload = (await request.json()) as { userId?: unknown } | null;
    } catch {
      payload = null;
    }
    const userId = typeof payload?.userId === "string" ? payload.userId : "";
    if (!userId) {
      return new Response(JSON.stringify({ error: "userId is required" }), {
        status: 400,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    let revoked = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const state = this.getConnectionState(ws);
      if (state?.userId === userId) {
        try {
          ws.close(1008, "permission revoked");
        } catch {
          // socket already closed
        }
        revoked += 1;
      }
    }
    return new Response(JSON.stringify({ revoked }), {
      status: 200,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  private async loadSnapshot(): Promise<void> {
    const stored = await this.ctx.storage.get<Uint8Array | ArrayBuffer>(
      SNAPSHOT_KEY,
    );
    if (!stored) return;
    const bytes = stored instanceof Uint8Array ? stored : new Uint8Array(stored);
    if (bytes.byteLength > 0) {
      Y.applyUpdate(this.doc, bytes, "snapshot");
    }
  }

  private handleDocUpdate = (update: Uint8Array, origin: unknown): void => {
    this.markDirty();
    const message = encodeMessage(TAG_UPDATE, update);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === origin) continue;
      this.safeSend(ws, message);
    }
  };

  private markDirty(): void {
    this.dirty = true;
    void this.ctx.storage
      .setAlarm(Date.now() + PERSIST_DELAY_MS)
      .catch(() => undefined);
  }

  private async persistSnapshot(): Promise<void> {
    const snapshot = Y.encodeStateAsUpdate(this.doc);
    await this.ctx.storage.put(SNAPSHOT_KEY, snapshot);
    this.dirty = false;
  }

  private getConnectionState(ws: WebSocket): ConnectionState | null {
    try {
      const attachment = ws.deserializeAttachment() as
        | Partial<ConnectionState>
        | null;
      if (
        !attachment ||
        typeof attachment.userId !== "string" ||
        !isRole(attachment.role)
      ) {
        return null;
      }
      return {
        userId: attachment.userId,
        role: attachment.role,
        canWrite: attachment.canWrite === true,
      };
    } catch {
      return null;
    }
  }

  private safeSend(ws: WebSocket, message: Uint8Array): void {
    try {
      ws.send(message);
    } catch {
      // socket closed mid-broadcast
    }
  }
}
