import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, linkSync, lstatSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

export const MAX_TEXT = 8192; // UTF-8 bytes
export const RPC_MS = 1000;
export const NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;
export const REQUEST_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
export const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_FRAME = 64 * 1024; // accommodates JSON escaping of MAX_TEXT
const SOCKET_BYTES = 103; // macOS sun_path, excluding the terminator
const ENDPOINT = "control.json";

export type Identity = { blockId: string; sessionId: string; runtimeId: string };
export type Target = Identity & { path: string };
export type Delivery = "prompt" | "steer";
export type WorkerState = "busy" | "idle" | "aborted" | "pending-dialog";
export type Receipt = { receipt: string; requestId: string; delivery: Delivery; observed: boolean; outcome?: "settled" | "aborted" };
export type Request = { action: "status"; receipt?: string } | { action: "send"; requestId: string; delivery: Delivery; text: string };
export type Reply = { result: "status" | "accepted" | "busy" | "pending-dialog" | "rejected" | "unknown-receipt";
  state: WorkerState; tracking?: Receipt; reason?: string };

export function isText(value: unknown, max = MAX_TEXT): value is string {
  return typeof value === "string" && !!value.trim() && Buffer.byteLength(value) <= max &&
    !/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(value);
}

export function privateDir(path: string) {
  const info = lstatSync(path);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077)) {
    throw new Error("Control directory must be owned by the current user and private");
  }
}

export function readSmall(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.uid !== process.getuid?.() || info.size > 4096) throw new Error("Invalid control file");
    const buffer = Buffer.alloc(4097);
    const length = readSync(fd, buffer);
    if (length > 4096) throw new Error("Control file too large");
    return buffer.toString("utf8", 0, length).trim();
  } finally {
    closeSync(fd);
  }
}

export function resolveTarget(dir: string): Target {
  privateDir(dir);
  const endpoint = JSON.parse(readSmall(join(dir, ENDPOINT)));
  const blockId = readSmall(join(dir, "block"));
  const sessionId = readSmall(join(dir, "session"));
  if (!isText(blockId, 128) || !UUID.test(sessionId) || endpoint?.blockId !== blockId || endpoint.sessionId !== sessionId ||
    typeof endpoint.runtimeId !== "string" || !UUID.test(endpoint.runtimeId) ||
    typeof endpoint.path !== "string" || !isAbsolute(endpoint.path) || Buffer.byteLength(endpoint.path) > SOCKET_BYTES) {
    throw new Error("Worker endpoint does not match the launched pane and Pi session");
  }
  privateDir(dirname(endpoint.path));
  const socket = lstatSync(endpoint.path);
  if (!socket.isSocket() || socket.uid !== process.getuid?.()) throw new Error("Invalid worker socket");
  return { blockId, sessionId, runtimeId: endpoint.runtimeId, path: endpoint.path };
}

function sameTarget(value: Identity | undefined, target: Identity) {
  return value?.blockId === target.blockId && value?.sessionId === target.sessionId && value?.runtimeId === target.runtimeId;
}

type Frame = { target?: Identity; request?: Request; reply?: Reply } | null;

// One JSON frame per half-connection; require EOF before dispatch. Never append to an inbox.
function readFrame(socket: Socket, onFrame: (frame: Frame) => void) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  socket.on("data", (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > MAX_FRAME) socket.destroy();
    else chunks.push(chunk);
  });
  socket.on("end", () => {
    try { if (!socket.destroyed) onFrame(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
    catch { socket.destroy(); }
  });
}

export async function listen(dir: string, identity: Identity, handle: (request: Request | undefined) => Reply) {
  privateDir(dir);
  const temp = join(dir, `${ENDPOINT}.${identity.runtimeId}`);
  const advertised = join(dir, ENDPOINT);
  const prefix = join(tmpdir(), "pi-rh-");
  const socketDir = mkdtempSync(Buffer.byteLength(prefix) + "XXXXXX/s".length <= SOCKET_BYTES ? prefix : "/tmp/pi-rh-");
  const path = join(socketDir, "s");
  const sockets = new Set<Socket>();
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket);
    const deadline = performance.now() + RPC_MS;
    const timer = setTimeout(() => socket.destroy(), RPC_MS);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => { sockets.delete(socket); clearTimeout(timer); });
    readFrame(socket, (frame) => {
      if (performance.now() >= deadline || !frame || !sameTarget(frame.target, identity)) return socket.destroy();
      socket.end(JSON.stringify({ target: identity, reply: handle(frame.request) }));
    });
  });
  server.maxConnections = 8;
  let published = false;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    if (published) rmSync(advertised, { force: true });
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(temp, { force: true });
    rmSync(socketDir, { recursive: true, force: true });
  };
  try {
    await new Promise<void>((done, reject) => {
      server.once("error", reject);
      server.listen(path, () => { server.off("error", reject); done(); });
    });
    server.on("error", () => { void close(); });
    // Exclusive publish: a second worker must not replace a live endpoint in the same run.
    writeFileSync(temp, JSON.stringify({ ...identity, path }), { mode: 0o600, flag: "wx" });
    // An earlier process may have died without session_shutdown. Do not take over its run.
    // link is atomic and fails if an endpoint is already published.
    linkSync(temp, advertised);
    published = true;
    rmSync(temp);
    return close;
  } catch (error) {
    await close();
    throw error;
  }
}

export function exchange(target: Target, request: Request, deadline: number, signal?: AbortSignal): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const ms = deadline - performance.now();
    if (ms <= 0 || signal?.aborted) return reject(new Error("Control exchange expired or cancelled"));
    const { path, ...identity } = target;
    const socket = createConnection(path, () => {
      if (performance.now() >= deadline || signal?.aborted) socket.destroy();
      else socket.end(JSON.stringify({ target: identity, request }));
    });
    const abort = () => socket.destroy();
    const timer = setTimeout(abort, ms);
    signal?.addEventListener("abort", abort, { once: true });
    socket.on("error", abort);
    socket.on("close", () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(new Error("No matching acknowledgement from worker"));
    });
    readFrame(socket, (frame) => {
      if (performance.now() < deadline && !signal?.aborted && frame?.reply && sameTarget(frame.target, identity)) {
        resolve(frame.reply);
      }
      socket.destroy();
    });
  });
}
