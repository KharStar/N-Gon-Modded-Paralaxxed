import express from "express";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import type { IncomingMessage } from "node:http";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  yOff: number;
  crouch: boolean;
  health: number;
  maxHealth: number;
  energy: number;
  fieldMode: number;
  fieldActive: boolean;
  gunId: number;
  levelIndex: number;
  levelsCleared: number;
  alive: boolean;
}

interface RoomPeer {
  id: string;
  name: string;
  color: string;
  ws: WebSocket;
  state: PlayerState;
  joinedAt: number;
}

interface PublicRoom {
  id: string;
  name: string;
  seed: string;
  levelIndex: number;
  levelsCleared: number;
  maxPlayers: number;
  isBuiltin: boolean;
  createdAt: number;
  peers: Map<string, RoomPeer>;
}

interface SharedWorld {
  code: string;
  hostId: string;
  hostPeerId: string;
  hostName: string;
  seed: string;
  levelIndex: number;
  levelsCleared: number;
  levelName: string;
  maxPeers: number;
  isPublicLan: boolean;
  createdAt: number;
  peers: Map<string, { id: string; name: string; color: string; ws: WebSocket; isHost: boolean }>;
}

interface SocketMeta {
  id: string;
  kind: "idle" | "ws" | "signal";
  roomId: string | null;
  worldCode: string | null;
  p2pPeerId: string | null;
  isAlive: boolean;
  msgCount: number;
  windowStart: number;
}

interface P2PLobbyPeer {
  peerId: string;
  name: string;
  clientId: number;
  ws: WebSocket;
  lastSeen: number;
}

const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeClientId(): string {
  return crypto.randomBytes(6).toString("hex");
}

function makeInviteCode(): string {
  const bytes = crypto.randomBytes(6);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += INVITE_ALPHABET[bytes[i]! % INVITE_ALPHABET.length];
  }
  return out;
}

function cleanName(raw: unknown, fallback: string, maxLen = 20): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, maxLen);
  return cleaned || fallback;
}

function cleanColor(raw: unknown): string {
  if (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim().toLowerCase();
  }
  return "#34d399";
}

function cleanRoomId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
}

function cleanCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

function num(raw: unknown, fallback = 0, min = -1e6, max = 1e6): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return fallback;
  if (raw < min) return min;
  if (raw > max) return max;
  return raw;
}

function defaultState(): PlayerState {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    angle: 0,
    yOff: 70,
    crouch: false,
    health: 1,
    maxHealth: 1,
    energy: 1,
    fieldMode: 0,
    fieldActive: false,
    gunId: -1,
    levelIndex: 0,
    levelsCleared: 0,
    alive: true,
  };
}

function sanitizeState(raw: unknown, prev: PlayerState): PlayerState {
  if (!raw || typeof raw !== "object") return prev;
  const r = raw as Record<string, unknown>;
  return {
    x: num(r.x, prev.x, -500000, 500000),
    y: num(r.y, prev.y, -500000, 500000),
    vx: num(r.vx, prev.vx, -500, 500),
    vy: num(r.vy, prev.vy, -500, 500),
    angle: num(r.angle, prev.angle, -Math.PI * 2, Math.PI * 2),
    yOff: num(r.yOff, prev.yOff, 10, 120),
    crouch: typeof r.crouch === "boolean" ? r.crouch : prev.crouch,
    health: num(r.health, prev.health, 0, 100),
    maxHealth: num(r.maxHealth, prev.maxHealth, 0.1, 100),
    energy: num(r.energy, prev.energy, 0, 100),
    fieldMode: Math.round(num(r.fieldMode, prev.fieldMode, 0, 20)),
    fieldActive: typeof r.fieldActive === "boolean" ? r.fieldActive : prev.fieldActive,
    gunId: Math.round(num(r.gunId, prev.gunId, -1, 30)),
    levelIndex: Math.round(num(r.levelIndex, prev.levelIndex, 0, 100)),
    levelsCleared: Math.round(num(r.levelsCleared, prev.levelsCleared, 0, 1000)),
    alive: typeof r.alive === "boolean" ? r.alive : prev.alive,
  };
}

function safeSend(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore closed socket race
    }
  }
}

const publicRooms = new Map<string, PublicRoom>();
const sharedWorlds = new Map<string, SharedWorld>();
const p2pLobbyPeers = new Map<string, P2PLobbyPeer>();

function cleanP2PId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
}

function broadcastP2PLobby(): void {
  const peers = Array.from(p2pLobbyPeers.values()).map((p) => ({
    peerId: p.peerId,
    name: p.name,
    clientId: p.clientId,
    lastSeen: p.lastSeen,
  }));
  const payload = { t: "p2p:lobby", peers };
  for (const p of p2pLobbyPeers.values()) {
    safeSend(p.ws, payload);
  }
}

function seedBuiltinRooms(): void {
  const defaults: Array<{ id: string; name: string; seed: string; maxPlayers: number }> = [
    { id: "sector-01", name: "PUBLIC SECTOR 01 · STANDARD", seed: "SECTOR01", maxPlayers: 12 },
    { id: "sector-02", name: "PUBLIC SECTOR 02 · ARENA", seed: "ARENA02", maxPlayers: 12 },
  ];
  for (const d of defaults) {
    publicRooms.set(d.id, {
      id: d.id,
      name: d.name,
      seed: d.seed,
      levelIndex: 0,
      levelsCleared: 0,
      maxPlayers: d.maxPlayers,
      isBuiltin: true,
      createdAt: Date.now(),
      peers: new Map(),
    });
  }
}

seedBuiltinRooms();

async function startServer(): Promise<void> {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "32kb" }));

  app.get("/api/multiplayer/health", (req, res) => {
    const isSecure = req.secure || req.headers["x-forwarded-proto"] === "https";
    res.json({
      ok: true,
      protocol: isSecure ? "wss" : "ws",
      wsPath: "/ws",
      publicRooms: publicRooms.size,
      sharedWorlds: sharedWorlds.size,
    });
  });

  app.get("/api/multiplayer/servers", (_req, res) => {
    const rooms = Array.from(publicRooms.values()).map((r) => ({
      id: r.id,
      name: r.name,
      seed: r.seed,
      levelIndex: r.levelIndex,
      levelsCleared: r.levelsCleared,
      playersCount: r.peers.size,
      maxPlayers: r.maxPlayers,
      isBuiltin: r.isBuiltin,
    }));
    const lanWorlds = Array.from(sharedWorlds.values())
      .filter((w) => w.isPublicLan)
      .map((w) => ({
        code: w.code,
        hostId: w.hostId,
        hostPeerId: w.hostPeerId,
        hostName: w.hostName,
        seed: w.seed,
        levelIndex: w.levelIndex,
        levelName: w.levelName,
        playersCount: w.peers.size,
        maxPeers: w.maxPeers,
      }));
    res.json({
      rooms,
      lanWorlds,
      sharedWorldCount: sharedWorlds.size,
    });
  });

  const mountStaticRoot = () => {
    const allowedDirs = ["js", "lib", "img", "wasm"];
    for (const dir of allowedDirs) {
      const full = path.resolve(__dirname, dir);
      if (fs.existsSync(full)) {
        app.use(`/${dir}`, express.static(full));
      }
    }
    const allowedFiles = ["index.html", "style.css", "modern.css", "favicon.ico"];
    for (const file of allowedFiles) {
      const full = path.resolve(__dirname, file);
      if (fs.existsSync(full)) {
        app.get(`/${file}`, (_req, res) => res.sendFile(full));
      }
    }
    app.get("*", (_req, res) => {
      res.sendFile(path.resolve(__dirname, "index.html"));
    });
  };

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, "dist");
    if (fs.existsSync(path.join(distDir, "index.html"))) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    } else {
      mountStaticRoot();
    }
  } else {
    try {
      const { createServer: createViteServer } = await import("vite");
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: "spa",
      });
      app.use(vite.middlewares);
    } catch {
      mountStaticRoot();
    }
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 256 * 1024,
  });

  const metas = new WeakMap<WebSocket, SocketMeta>();

  function leaveCurrentSession(ws: WebSocket): void {
    const meta = metas.get(ws);
    if (!meta) return;

    if (meta.kind === "ws" && meta.roomId) {
      const room = publicRooms.get(meta.roomId);
      if (room) {
        room.peers.delete(meta.id);
        for (const peer of room.peers.values()) {
          safeSend(peer.ws, { t: "ws:peer-left", id: meta.id });
        }
        if (!room.isBuiltin && room.peers.size === 0) {
          publicRooms.delete(room.id);
        }
      }
      meta.roomId = null;
    }

    if (meta.kind === "signal" && meta.worldCode) {
      const world = sharedWorlds.get(meta.worldCode);
      if (world) {
        const departing = world.peers.get(meta.id);
        world.peers.delete(meta.id);
        if (departing?.isHost) {
          for (const peer of world.peers.values()) {
            safeSend(peer.ws, { t: "signal:closed", reason: "Host closed the shared world." });
          }
          sharedWorlds.delete(world.code);
        } else {
          for (const peer of world.peers.values()) {
            safeSend(peer.ws, { t: "signal:peer-left", id: meta.id });
          }
          if (world.peers.size === 0) {
            sharedWorlds.delete(world.code);
          }
        }
      }
      meta.worldCode = null;
    }

    meta.kind = "idle";
  }

  function leaveP2PLobby(ws: WebSocket): void {
    const meta = metas.get(ws);
    if (!meta || !meta.p2pPeerId) return;
    const departingId = meta.p2pPeerId;
    meta.p2pPeerId = null;
    const entry = p2pLobbyPeers.get(departingId);
    if (entry && entry.ws === ws) {
      p2pLobbyPeers.delete(departingId);
      for (const peer of p2pLobbyPeers.values()) {
        safeSend(peer.ws, { t: "p2p:closed", peerId: departingId });
      }
      broadcastP2PLobby();
    }
  }

  wss.on("connection", (ws: WebSocket) => {
    const meta: SocketMeta = {
      id: makeClientId(),
      kind: "idle",
      roomId: null,
      worldCode: null,
      p2pPeerId: null,
      isAlive: true,
      msgCount: 0,
      windowStart: Date.now(),
    };
    metas.set(ws, meta);

    ws.on("pong", () => {
      meta.isAlive = true;
    });

    ws.on("close", () => {
      leaveCurrentSession(ws);
      leaveP2PLobby(ws);
    });

    ws.on("error", () => {
      leaveCurrentSession(ws);
      leaveP2PLobby(ws);
    });

    ws.on("message", (rawData) => {
      const now = Date.now();
      if (now - meta.windowStart > 1000) {
        meta.windowStart = now;
        meta.msgCount = 0;
      }
      meta.msgCount++;
      if (meta.msgCount > 150) {
        return;
      }

      let msg: Record<string, unknown>;
      try {
        const text = typeof rawData === "string" ? rawData : rawData.toString("utf8");
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
        msg = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      const t = typeof msg.t === "string" ? msg.t : "";

      switch (t) {
        case "ping": {
          safeSend(ws, { t: "pong", ts: num(msg.ts, now, 0, 1e15) });
          break;
        }

        // ------------------------------------------------------------------
        // Mode 1: Public Multiplayer Servers (Persistent WebSocket / wss://)
        // ------------------------------------------------------------------
        case "ws:create": {
          leaveCurrentSession(ws);
          const roomName = cleanName(msg.roomName, "CUSTOM SECTOR", 30);
          const seed = cleanName(msg.seed, String(Math.floor(Math.random() * 90000) + 10000), 20);
          const id = `srv-${crypto.randomBytes(3).toString("hex")}`;
          const room: PublicRoom = {
            id,
            name: roomName,
            seed,
            levelIndex: Math.round(num(msg.levelIndex, 0, 0, 100)),
            levelsCleared: Math.round(num(msg.levelsCleared, 0, 0, 1000)),
            maxPlayers: Math.round(num(msg.maxPlayers, 12, 2, 16)),
            isBuiltin: false,
            createdAt: now,
            peers: new Map(),
          };
          publicRooms.set(id, room);

          const peer: RoomPeer = {
            id: meta.id,
            name: cleanName(msg.name, `Runner-${meta.id.slice(0, 4)}`),
            color: cleanColor(msg.color),
            ws,
            state: defaultState(),
            joinedAt: now,
          };
          room.peers.set(meta.id, peer);
          meta.kind = "ws";
          meta.roomId = room.id;

          safeSend(ws, {
            t: "ws:joined",
            clientId: meta.id,
            room: {
              id: room.id,
              name: room.name,
              seed: room.seed,
              levelIndex: room.levelIndex,
              levelsCleared: room.levelsCleared,
            },
            peers: [],
          });
          break;
        }

        case "ws:join": {
          const roomId = cleanRoomId(msg.roomId);
          const room = publicRooms.get(roomId);
          if (!room) {
            safeSend(ws, { t: "error", message: "Public server room not found." });
            return;
          }
          if (room.peers.size >= room.maxPlayers) {
            safeSend(ws, { t: "error", message: "That server room is full." });
            return;
          }
          leaveCurrentSession(ws);

          const peer: RoomPeer = {
            id: meta.id,
            name: cleanName(msg.name, `Runner-${meta.id.slice(0, 4)}`),
            color: cleanColor(msg.color),
            ws,
            state: defaultState(),
            joinedAt: now,
          };

          const existingPeers = Array.from(room.peers.values()).map((p) => ({
            id: p.id,
            name: p.name,
            color: p.color,
            state: p.state,
          }));

          room.peers.set(meta.id, peer);
          meta.kind = "ws";
          meta.roomId = room.id;

          safeSend(ws, {
            t: "ws:joined",
            clientId: meta.id,
            room: {
              id: room.id,
              name: room.name,
              seed: room.seed,
              levelIndex: room.levelIndex,
              levelsCleared: room.levelsCleared,
            },
            peers: existingPeers,
          });

          for (const other of room.peers.values()) {
            if (other.id === meta.id) continue;
            safeSend(other.ws, {
              t: "ws:peer-joined",
              peer: { id: peer.id, name: peer.name, color: peer.color, state: peer.state },
            });
          }
          break;
        }

        case "ws:leave": {
          leaveCurrentSession(ws);
          safeSend(ws, { t: "ws:left" });
          break;
        }

        case "ws:state": {
          if (meta.kind !== "ws" || !meta.roomId) return;
          const room = publicRooms.get(meta.roomId);
          const self = room?.peers.get(meta.id);
          if (!room || !self) return;
          self.state = sanitizeState(msg.s, self.state);
          for (const other of room.peers.values()) {
            if (other.id === meta.id) continue;
            safeSend(other.ws, { t: "ws:state", id: meta.id, s: self.state });
          }
          break;
        }

        case "ws:fire": {
          if (meta.kind !== "ws" || !meta.roomId) return;
          const room = publicRooms.get(meta.roomId);
          if (!room || !room.peers.has(meta.id)) return;
          const f = msg.f as Record<string, unknown> | undefined;
          if (!f || typeof f !== "object") return;
          const fireEvent = {
            x: num(f.x, 0, -500000, 500000),
            y: num(f.y, 0, -500000, 500000),
            angle: num(f.angle, 0, -Math.PI * 2, Math.PI * 2),
            gunId: Math.round(num(f.gunId, 0, -1, 30)),
            levelIndex: Math.round(num(f.levelIndex, 0, 0, 100)),
          };
          for (const other of room.peers.values()) {
            if (other.id === meta.id) continue;
            safeSend(other.ws, { t: "ws:fire", id: meta.id, f: fireEvent });
          }
          break;
        }

        case "ws:level": {
          if (meta.kind !== "ws" || !meta.roomId) return;
          const room = publicRooms.get(meta.roomId);
          if (!room || !room.peers.has(meta.id)) return;
          room.levelIndex = Math.round(num(msg.levelIndex, room.levelIndex, 0, 100));
          room.levelsCleared = Math.round(num(msg.levelsCleared, room.levelsCleared, 0, 1000));
          const sender = room.peers.get(meta.id);
          for (const other of room.peers.values()) {
            if (other.id === meta.id) continue;
            safeSend(other.ws, {
              t: "ws:level",
              fromName: sender?.name || "Runner",
              levelIndex: room.levelIndex,
              levelsCleared: room.levelsCleared,
              seed: room.seed,
            });
          }
          break;
        }

        case "ws:chat": {
          if (meta.kind !== "ws" || !meta.roomId) return;
          const room = publicRooms.get(meta.roomId);
          const self = room?.peers.get(meta.id);
          if (!room || !self) return;
          const text = cleanName(msg.text, "", 160);
          if (!text) return;
          for (const peer of room.peers.values()) {
            safeSend(peer.ws, {
              t: "ws:chat",
              id: meta.id,
              name: self.name,
              color: self.color,
              text,
              ts: now,
            });
          }
          break;
        }

        case "ws:list": {
          const rooms = Array.from(publicRooms.values()).map((r) => ({
            id: r.id,
            name: r.name,
            seed: r.seed,
            levelIndex: r.levelIndex,
            levelsCleared: r.levelsCleared,
            playersCount: r.peers.size,
            maxPlayers: r.maxPlayers,
            isBuiltin: r.isBuiltin,
          }));
          safeSend(ws, { t: "ws:rooms", rooms });
          break;
        }

        case "ws:relay-bin": {
          if (meta.kind !== "ws" || !meta.roomId) return;
          const room = publicRooms.get(meta.roomId);
          if (!room || !room.peers.has(meta.id)) return;
          const toId = typeof msg.to === "string" ? msg.to : "";
          const out = {
            t: "ws:relay-bin",
            from: meta.id,
            kind: msg.kind === "json" ? "json" : "bin",
            data: msg.data,
          };
          if (toId) {
            const target = room.peers.get(toId);
            if (target && target.id !== meta.id) {
              safeSend(target.ws, out);
            }
          } else {
            for (const other of room.peers.values()) {
              if (other.id === meta.id) continue;
              safeSend(other.ws, out);
            }
          }
          break;
        }

        // ------------------------------------------------------------------
        // Mode 2 & 3: Shared Worlds (WebRTC P2P + Lightweight Relay Server)
        // ------------------------------------------------------------------
        case "signal:host": {
          leaveCurrentSession(ws);
          let code = makeInviteCode();
          while (sharedWorlds.has(code)) code = makeInviteCode();
          const hostName = cleanName(msg.name, `Host-${meta.id.slice(0, 4)}`);
          const color = cleanColor(msg.color);
          const seed = cleanName(msg.seed, String(Math.floor(Math.random() * 90000) + 10000), 20);
          const hostPeerId = cleanP2PId(msg.hostPeerId) || meta.id;
          const isPublicLan = msg.isPublicLan !== false;
          const world: SharedWorld = {
            code,
            hostId: meta.id,
            hostPeerId,
            hostName,
            seed,
            levelIndex: Math.round(num(msg.levelIndex, 0, 0, 100)),
            levelsCleared: Math.round(num(msg.levelsCleared, 0, 0, 1000)),
            levelName: cleanName(msg.levelName, "initial", 40),
            maxPeers: Math.round(num(msg.maxPeers, 8, 2, 12)),
            isPublicLan,
            createdAt: now,
            peers: new Map(),
          };
          world.peers.set(meta.id, { id: meta.id, name: hostName, color, ws, isHost: true });
          sharedWorlds.set(code, world);
          meta.kind = "signal";
          meta.worldCode = code;

          safeSend(ws, {
            t: "signal:hosted",
            code,
            hostId: meta.id,
            hostPeerId,
            seed: world.seed,
            levelIndex: world.levelIndex,
            levelsCleared: world.levelsCleared,
            levelName: world.levelName,
            isPublicLan,
          });
          break;
        }

        case "signal:list": {
          const worlds = Array.from(sharedWorlds.values())
            .filter((w) => w.isPublicLan)
            .map((w) => ({
              code: w.code,
              hostId: w.hostId,
              hostPeerId: w.hostPeerId,
              hostName: w.hostName,
              seed: w.seed,
              levelIndex: w.levelIndex,
              levelName: w.levelName,
              playersCount: w.peers.size,
              maxPeers: w.maxPeers,
            }));
          safeSend(ws, { t: "signal:worlds", worlds });
          break;
        }

        case "signal:update-world": {
          if (meta.kind !== "signal" || !meta.worldCode) return;
          const world = sharedWorlds.get(meta.worldCode);
          if (!world || world.hostId !== meta.id) return;
          world.levelIndex = Math.round(num(msg.levelIndex, world.levelIndex, 0, 100));
          world.levelsCleared = Math.round(num(msg.levelsCleared, world.levelsCleared, 0, 1000));
          world.levelName = cleanName(msg.levelName, world.levelName, 40);
          if (typeof msg.seed === "string" && msg.seed.trim()) {
            world.seed = cleanName(msg.seed, world.seed, 20);
          }
          break;
        }

        case "signal:join": {
          const code = cleanCode(msg.code);
          const world = sharedWorlds.get(code);
          if (!world) {
            safeSend(ws, { t: "error", message: `Invite code "${code || "?"}" was not found or has ended.` });
            return;
          }
          if (world.peers.size >= world.maxPeers) {
            safeSend(ws, { t: "error", message: "That shared world is full." });
            return;
          }
          leaveCurrentSession(ws);

          const peerName = cleanName(msg.name, `Peer-${meta.id.slice(0, 4)}`);
          const color = cleanColor(msg.color);
          const existing = Array.from(world.peers.values()).map((p) => ({
            id: p.id,
            name: p.name,
            color: p.color,
            isHost: p.isHost,
          }));

          world.peers.set(meta.id, { id: meta.id, name: peerName, color, ws, isHost: false });
          meta.kind = "signal";
          meta.worldCode = code;

          safeSend(ws, {
            t: "signal:joined",
            code,
            peerId: meta.id,
            hostId: world.hostId,
            world: {
              hostName: world.hostName,
              seed: world.seed,
              levelIndex: world.levelIndex,
              levelsCleared: world.levelsCleared,
              levelName: world.levelName,
            },
            peers: existing,
          });

          for (const other of world.peers.values()) {
            if (other.id === meta.id) continue;
            safeSend(other.ws, {
              t: "signal:peer-want",
              peerId: meta.id,
              name: peerName,
              color,
            });
          }
          break;
        }

        case "signal:offer":
        case "signal:answer":
        case "signal:ice": {
          if (meta.kind !== "signal" || !meta.worldCode) return;
          const world = sharedWorlds.get(meta.worldCode);
          if (!world || !world.peers.has(meta.id)) return;
          if (msg.payload !== undefined && msg.payload !== null && (typeof msg.payload !== "object" || Array.isArray(msg.payload))) return;
          const toId = typeof msg.to === "string" ? msg.to : "";
          const target = world.peers.get(toId);
          if (!target || target.id === meta.id) return;
          safeSend(target.ws, {
            t,
            from: meta.id,
            payload: msg.payload ?? null,
          });
          break;
        }

        case "signal:relay": {
          // Lightweight relay fallback when a peer's firewall blocks direct WebRTC P2P ICE
          if (meta.kind !== "signal" || !meta.worldCode) return;
          const world = sharedWorlds.get(meta.worldCode);
          if (!world || !world.peers.has(meta.id)) return;
          const packet = msg.packet as Record<string, unknown> | undefined;
          if (!packet || typeof packet !== "object" || Array.isArray(packet)) return;
          const pktType = typeof packet.t === "string" ? packet.t : "";
          if (!["hello", "state", "fire", "level", "chat"].includes(pktType)) return;
          const toId = typeof msg.to === "string" ? msg.to : "";
          if (toId) {
            const target = world.peers.get(toId);
            if (target && target.id !== meta.id) {
              safeSend(target.ws, { t: "signal:relay", from: meta.id, packet });
            }
          } else {
            for (const other of world.peers.values()) {
              if (other.id === meta.id) continue;
              safeSend(other.ws, { t: "signal:relay", from: meta.id, packet });
            }
          }
          break;
        }

        case "signal:relay-bin": {
          if (meta.kind !== "signal" || !meta.worldCode) return;
          const world = sharedWorlds.get(meta.worldCode);
          if (!world || !world.peers.has(meta.id)) return;
          const toId = typeof msg.to === "string" ? msg.to : "";
          const out = {
            t: "signal:relay-bin",
            from: meta.id,
            kind: msg.kind === "json" ? "json" : "bin",
            data: msg.data,
          };
          if (toId) {
            const target = world.peers.get(toId);
            if (target && target.id !== meta.id) {
              safeSend(target.ws, out);
            }
          } else {
            for (const other of world.peers.values()) {
              if (other.id === meta.id) continue;
              safeSend(other.ws, out);
            }
          }
          break;
        }

        case "signal:leave": {
          leaveCurrentSession(ws);
          safeSend(ws, { t: "signal:left" });
          break;
        }

        // ------------------------------------------------------------------
        // Mode 4: Same-origin P2P Presence Lobby & Relay Fallback (PeerJS bridge)
        // ------------------------------------------------------------------
        case "p2p:register": {
          const peerId = cleanP2PId(msg.peerId);
          if (!peerId) break;
          if (meta.p2pPeerId && meta.p2pPeerId !== peerId) {
            const old = p2pLobbyPeers.get(meta.p2pPeerId);
            if (old && old.ws === ws) p2pLobbyPeers.delete(meta.p2pPeerId);
          }
          meta.p2pPeerId = peerId;
          p2pLobbyPeers.set(peerId, {
            peerId,
            name: cleanName(msg.name, "unnamed player", 24),
            clientId: Math.round(num(msg.clientId, 0, 0, 255)),
            ws,
            lastSeen: now,
          });
          broadcastP2PLobby();
          break;
        }

        case "p2p:invite": {
          const toPeerId = cleanP2PId(msg.toPeerId);
          const fromPeerId = meta.p2pPeerId || cleanP2PId(msg.fromPeerId);
          if (!toPeerId || !fromPeerId) break;
          const target = p2pLobbyPeers.get(toPeerId);
          if (target && target.ws.readyState === WebSocket.OPEN) {
            safeSend(target.ws, {
              t: "p2p:invite",
              fromPeerId,
              name: cleanName(msg.name, "Player", 24),
            });
          }
          break;
        }

        case "p2p:open": {
          const toPeerId = cleanP2PId(msg.toPeerId);
          const fromPeerId = meta.p2pPeerId || cleanP2PId(msg.fromPeerId);
          if (!toPeerId || !fromPeerId || toPeerId === fromPeerId) break;
          const target = p2pLobbyPeers.get(toPeerId);
          if (!target || target.ws.readyState !== WebSocket.OPEN) {
            safeSend(ws, { t: "p2p:unavailable", peerId: toPeerId });
            break;
          }
          safeSend(target.ws, { t: "p2p:incoming", fromPeerId });
          safeSend(ws, { t: "p2p:opened", peerId: toPeerId });
          break;
        }

        case "p2p:relay": {
          const toPeerId = cleanP2PId(msg.toPeerId);
          const fromPeerId = meta.p2pPeerId;
          if (!toPeerId || !fromPeerId) break;
          const target = p2pLobbyPeers.get(toPeerId);
          if (!target || target.ws.readyState !== WebSocket.OPEN) {
            safeSend(ws, { t: "p2p:closed", peerId: toPeerId });
            break;
          }
          safeSend(target.ws, {
            t: "p2p:relay",
            fromPeerId,
            kind: msg.kind === "json" ? "json" : "bin",
            data: msg.data,
          });
          break;
        }

        case "p2p:close": {
          const toPeerId = cleanP2PId(msg.toPeerId);
          const fromPeerId = meta.p2pPeerId;
          if (!toPeerId || !fromPeerId) break;
          const target = p2pLobbyPeers.get(toPeerId);
          if (target && target.ws.readyState === WebSocket.OPEN) {
            safeSend(target.ws, { t: "p2p:closed", peerId: fromPeerId });
          }
          break;
        }

        default:
          break;
      }
    });
  });

  server.on("upgrade", (request: IncomingMessage, socket, head) => {
    try {
      const parsed = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
      if (parsed.pathname !== "/ws") {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const meta = metas.get(client);
      if (!meta) continue;
      if (!meta.isAlive) {
        leaveCurrentSession(client);
        leaveP2PLobby(client);
        client.terminate();
        continue;
      }
      meta.isAlive = false;
      client.ping();
    }
  }, 25000);

  server.on("close", () => clearInterval(heartbeat));

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`\nn-gon server running (${IS_PROD ? "production" : "development"}):`);
    console.log(`  Local:   http://localhost:${PORT}`);
    const nets = os.networkInterfaces();
    for (const iface of Object.values(nets)) {
      if (!iface) continue;
      for (const addr of iface) {
        if (addr.family === "IPv4" && !addr.internal) {
          console.log(`  Network: http://${addr.address}:${PORT}`);
        }
      }
    }
    console.log("");
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
