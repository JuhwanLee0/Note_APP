import * as Y from "yjs";
import { describe, expect, it } from "vitest";
import {
  TAG_SYNC_STEP1,
  TAG_SYNC_STEP2,
  TAG_UPDATE,
  decodeMessage,
  encodeMessage,
  type ProtocolMessage,
} from "../src/protocol";
import { YjsRoom } from "../src/yjsRoom";
import { FakeDurableObjectState, FakeWebSocket } from "./helpers";

type ConnectionState = {
  userId: string;
  role: "reader" | "editor" | "admin";
  canWrite: boolean;
};

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function attach(
  ctx: FakeDurableObjectState,
  ws: FakeWebSocket,
  state: ConnectionState,
): void {
  ws.serializeAttachment(state);
  ctx.acceptWebSocket(ws.asWebSocket());
}

function newConnection(
  ctx: FakeDurableObjectState,
  userId: string,
  role: ConnectionState["role"],
): FakeWebSocket {
  const ws = new FakeWebSocket();
  attach(ctx, ws, {
    userId,
    role,
    canWrite: role === "editor" || role === "admin",
  });
  return ws;
}

async function sendStep1(
  room: YjsRoom,
  ws: FakeWebSocket,
  stateVector: Uint8Array,
): Promise<void> {
  await room.webSocketMessage(
    ws.asWebSocket(),
    toArrayBuffer(encodeMessage(TAG_SYNC_STEP1, stateVector)),
  );
}

async function sendUpdate(
  room: YjsRoom,
  ws: FakeWebSocket,
  update: Uint8Array,
): Promise<void> {
  await room.webSocketMessage(
    ws.asWebSocket(),
    toArrayBuffer(encodeMessage(TAG_UPDATE, update)),
  );
}

function newMessagesSince(
  ws: FakeWebSocket,
  start: number,
): ProtocolMessage[] {
  const messages: ProtocolMessage[] = [];
  for (const raw of ws.sent.slice(start)) {
    if (!(raw instanceof Uint8Array)) continue;
    const decoded = decodeMessage(raw);
    if (decoded) messages.push(decoded);
  }
  return messages;
}

async function pullFromServer(
  room: YjsRoom,
  ws: FakeWebSocket,
  doc: Y.Doc,
): Promise<Uint8Array[]> {
  const start = ws.sent.length;
  await sendStep1(room, ws, Y.encodeStateVector(doc));
  const responses = newMessagesSince(ws, start).filter(
    (message) => message.tag === TAG_SYNC_STEP2,
  );
  for (const response of responses) {
    Y.applyUpdate(doc, response.payload);
  }
  return responses.map((response) => response.payload);
}

describe("Yjs delta sync helpers", () => {
  it("converges concurrent edits using state-vector deltas without duplication", () => {
    const base = new Y.Doc();
    base.getText("body").insert(0, "line1\nline2");

    const clientA = new Y.Doc();
    const clientB = new Y.Doc();
    const baseUpdate = Y.encodeStateAsUpdate(base);
    Y.applyUpdate(clientA, baseUpdate);
    Y.applyUpdate(clientB, baseUpdate);

    clientA.getText("body").insert(clientA.getText("body").length, "\nA");
    clientB.getText("body").insert(0, "B\n");

    const deltaForB = Y.encodeStateAsUpdate(
      clientA,
      Y.encodeStateVector(clientB),
    );
    const deltaForA = Y.encodeStateAsUpdate(
      clientB,
      Y.encodeStateVector(clientA),
    );

    Y.applyUpdate(clientB, deltaForB);
    Y.applyUpdate(clientA, deltaForA);

    const textA = clientA.getText("body").toString();
    const textB = clientB.getText("body").toString();
    expect(textA).toBe(textB);
    expect(textA).toContain("A");
    expect(textA).toContain("B");
    expect(textA.split("line1")).toHaveLength(2);
  });
});

describe("YjsRoom Durable Object", () => {
  it("handshakes, broadcasts deltas, and serves state vectors", async () => {
    const ctx = new FakeDurableObjectState();
    const room = new YjsRoom(ctx.asState(), {});
    await room.waitForReady();

    const wsA = newConnection(ctx, "alice", "editor");
    const wsB = newConnection(ctx, "bob", "editor");
    const docA = new Y.Doc();
    const docB = new Y.Doc();

    await pullFromServer(room, wsA, docA);
    await pullFromServer(room, wsB, docB);
    expect(docA.getText("body").toString()).toBe("");

    docA.getText("body").insert(0, "Hello");
    const startA = wsA.sent.length;
    const startB = wsB.sent.length;
    await sendUpdate(room, wsA, Y.encodeStateAsUpdate(docA));

    expect(newMessagesSince(wsA, startA)).toHaveLength(0);
    const broadcastToB = newMessagesSince(wsB, startB);
    expect(broadcastToB).toHaveLength(1);
    expect(broadcastToB[0].tag).toBe(TAG_UPDATE);
    Y.applyUpdate(docB, broadcastToB[0].payload);
    expect(docB.getText("body").toString()).toBe("Hello");

    docB.getText("body").insert(5, " world");
    const startA2 = wsA.sent.length;
    await sendUpdate(room, wsB, Y.encodeStateAsUpdate(docB));
    const broadcastToA = newMessagesSince(wsA, startA2);
    expect(broadcastToA).toHaveLength(1);
    Y.applyUpdate(docA, broadcastToA[0].payload);
    expect(docA.getText("body").toString()).toBe("Hello world");
    expect(docA.getText("body").toString()).toBe(docB.getText("body").toString());

    const wsReader = newConnection(ctx, "reader-user", "reader");
    const docReader = new Y.Doc();
    const [fullState] = await pullFromServer(room, wsReader, docReader);
    expect(fullState).toBeInstanceOf(Uint8Array);
    expect(docReader.getText("body").toString()).toBe("Hello world");
  });

  it("sends only the missing delta for a client state vector", async () => {
    const ctx = new FakeDurableObjectState();
    const room = new YjsRoom(ctx.asState(), {});
    await room.waitForReady();
    const writer = newConnection(ctx, "alice", "editor");

    const docA = new Y.Doc();
    docA.getText("body").insert(0, "first");
    await sendUpdate(room, writer, Y.encodeStateAsUpdate(docA));

    const synced = new Y.Doc();
    await pullFromServer(room, writer, synced);
    expect(synced.getText("body").toString()).toBe("first");

    docA.getText("body").insert(5, " second");
    await sendUpdate(room, writer, Y.encodeStateAsUpdate(docA));
    const fullState = Y.encodeStateAsUpdate(docA);

    const responseStart = writer.sent.length;
    await sendStep1(room, writer, Y.encodeStateVector(synced));
    const responses = newMessagesSince(writer, responseStart).filter(
      (message) => message.tag === TAG_SYNC_STEP2,
    );
    expect(responses).toHaveLength(1);
    Y.applyUpdate(synced, responses[0].payload);
    expect(synced.getText("body").toString()).toBe("first second");
    expect(responses[0].payload.byteLength).toBeLessThan(fullState.byteLength);

    const docB = new Y.Doc();
    await pullFromServer(room, writer, docB);
    expect(docB.getText("body").toString()).toBe("first second");
  });

  it("rejects and closes read-only writers without mutating the document", async () => {
    const ctx = new FakeDurableObjectState();
    const room = new YjsRoom(ctx.asState(), {});
    await room.waitForReady();
    const writer = newConnection(ctx, "alice", "editor");

    const doc = new Y.Doc();
    doc.getText("body").insert(0, "Hello world");
    await sendUpdate(room, writer, Y.encodeStateAsUpdate(doc));

    const reader = newConnection(ctx, "bob", "reader");
    const tampered = new Y.Doc();
    Y.applyUpdate(tampered, Y.encodeStateAsUpdate(doc));
    tampered.getText("body").insert(0, "HACK ");

    await sendUpdate(room, reader, Y.encodeStateAsUpdate(tampered));
    expect(reader.closed?.code).toBe(1008);

    const readerStep2 = newConnection(ctx, "carol", "reader");
    await room.webSocketMessage(
      readerStep2.asWebSocket(),
      toArrayBuffer(encodeMessage(TAG_SYNC_STEP2, Y.encodeStateAsUpdate(tampered))),
    );
    expect(readerStep2.closed?.code).toBe(1008);

    const verifier = newConnection(ctx, "dave", "reader");
    const check = new Y.Doc();
    await pullFromServer(room, verifier, check);
    expect(check.getText("body").toString()).toBe("Hello world");
    expect(check.getText("body").toString()).not.toContain("HACK");
  });

  it("persists snapshots via alarms and restores them after hibernation", async () => {
    const ctx = new FakeDurableObjectState();
    const room = new YjsRoom(ctx.asState(), {});
    await room.waitForReady();
    const writer = newConnection(ctx, "alice", "editor");

    const doc = new Y.Doc();
    doc.getText("body").insert(0, "persisted note");
    await sendUpdate(room, writer, Y.encodeStateAsUpdate(doc));
    expect(ctx.alarmAt).not.toBeNull();

    await room.alarm();
    const snapshot = ctx.storageMap.get("snapshot");
    expect(snapshot).toBeInstanceOf(Uint8Array);
    expect(ctx.storageMap.has("snapshot")).toBe(true);

    const restoredCtx = new FakeDurableObjectState();
    restoredCtx.storageMap = ctx.storageMap;
    const restoredRoom = new YjsRoom(restoredCtx.asState(), {});
    await restoredRoom.waitForReady();
    const reader = newConnection(restoredCtx, "bob", "reader");
    const restoredDoc = new Y.Doc();
    await pullFromServer(restoredRoom, reader, restoredDoc);
    expect(restoredDoc.getText("body").toString()).toBe("persisted note");
  });

  it("revokes a user's open connections while keeping others alive", async () => {
    const ctx = new FakeDurableObjectState();
    const room = new YjsRoom(ctx.asState(), {});
    await room.waitForReady();
    const wsAlice = newConnection(ctx, "alice", "editor");
    const wsBob = newConnection(ctx, "bob", "editor");

    const res = await room.fetch(
      new Request("https://yjs-room.internal/revoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "alice" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revoked: 1 });
    expect(wsAlice.closed?.code).toBe(1008);
    expect(wsAlice.closed?.reason).toBe("permission revoked");
    expect(wsBob.closed).toBeNull();

    const notUpgrade = await room.fetch(
      new Request("https://yjs-room.internal/connect"),
    );
    expect(notUpgrade.status).toBe(426);
  });
});
