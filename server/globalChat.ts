import crypto from 'crypto';
import fs from 'fs';
import type http from 'http';
import path from 'path';
import type { Express, NextFunction, Request, Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  getUserFromRequest,
  isOriginAllowedForCookieWrite,
  listRegisteredUsersPublic,
  type StoredUserRecord,
} from './authAndVault.ts';
import {
  buildGroupRoomConversationName,
  buildPrivateCallConversationName,
  evaluatePrivateCallPermission,
  moderateChatMessage,
  normalizeSafetySettings,
  type ConnectionStatus,
  type SafetyProfileSettings,
} from '../src/utils/globalChatSafety.ts';
import { sanitizeApiRtcKey } from '../src/utils/apirtcHelpers.ts';

export interface GlobalChatRoom {
  id: string;
  name: string;
  topic: string;
  languageLabel: string;
  safetyNote: string;
  conversationName: string;
}

export interface GlobalChatMessage {
  id: string;
  channelType: 'room' | 'dm';
  channelId: string;
  senderId: string;
  senderName: string;
  text: string;
  createdAt: string;
}

interface StoredConnectionRecord {
  id: string;
  requesterId: string;
  recipientId: string;
  status: 'pending' | 'accepted';
  createdAt: string;
  updatedAt: string;
}

interface StoredBlockRecord {
  blockerId: string;
  blockedId: string;
  createdAt: string;
}

interface StoredReportRecord {
  id: string;
  reporterId: string;
  reportedUserId: string;
  reason: string;
  createdAt: string;
}

interface PersistedGlobalChatDb {
  version: 1;
  safetyByUserId: Record<string, SafetyProfileSettings>;
  connections: StoredConnectionRecord[];
  blocks: StoredBlockRecord[];
  reports: StoredReportRecord[];
  messages: GlobalChatMessage[];
}

export interface ActiveCallSession {
  callId: string;
  callerId: string;
  callerName: string;
  recipientId: string;
  recipientName: string;
  mode: 'video' | 'audio';
  conversationName: string;
  status: 'ringing' | 'accepted';
  createdAt: string;
  acceptedAt?: string;
}

interface AuthenticatedRequest extends Request {
  user?: StoredUserRecord;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const GLOBAL_CHAT_DB_FILE = path.join(DATA_DIR, 'global-chat.json');
const MAX_STORED_MESSAGES = 600;

export const GLOBAL_CHAT_ROOMS: GlobalChatRoom[] = [
  {
    id: 'global-lounge',
    name: 'Global Language Lounge',
    topic: 'Open multilingual introductions, daily speaking tips, and friendly group practice',
    languageLabel: 'All Languages',
    safetyNote: 'Safe Mode moderated room · open group video calling',
    conversationName: buildGroupRoomConversationName('global-lounge', 'v1'),
  },
  {
    id: 'english-exchange',
    name: 'English Fluency Circle',
    topic: 'Practice everyday English conversation, pronunciation, and job interviews',
    languageLabel: 'English',
    safetyNote: 'Respectful peer practice · mute when listening',
    conversationName: buildGroupRoomConversationName('english-exchange', 'v1'),
  },
  {
    id: 'spanish-circle',
    name: 'Spanish Conversation Room',
    topic: 'Conversación práctica en español para principiantes e intermedios',
    languageLabel: 'Español',
    safetyNote: 'Friendly learner pace · all accents welcome',
    conversationName: buildGroupRoomConversationName('spanish-circle', 'v1'),
  },
  {
    id: 'safe-teen-club',
    name: 'Youth & Safe Study Club',
    topic: 'Moderated safe study room for younger learners and beginners',
    languageLabel: 'Safe Study',
    safetyNote: 'Strict Safe Mode active · stranger 1:1 calls blocked',
    conversationName: buildGroupRoomConversationName('safe-teen-club', 'v1'),
  },
];

let dbCache: PersistedGlobalChatDb | null = null;
const wsByUserId = new Map<string, Set<WebSocket>>();
const activeCalls = new Map<string, ActiveCallSession>();
const roomVideoUsers = new Map<string, Set<string>>();

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function loadGlobalChatDb(): PersistedGlobalChatDb {
  if (dbCache) return dbCache;
  ensureDataDir();
  if (fs.existsSync(GLOBAL_CHAT_DB_FILE)) {
    try {
      const raw = fs.readFileSync(GLOBAL_CHAT_DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedGlobalChatDb>;
      if (parsed && typeof parsed === 'object') {
        dbCache = {
          version: 1,
          safetyByUserId: parsed.safetyByUserId && typeof parsed.safetyByUserId === 'object'
            ? parsed.safetyByUserId
            : {},
          connections: Array.isArray(parsed.connections) ? parsed.connections : [],
          blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
          reports: Array.isArray(parsed.reports) ? parsed.reports : [],
          messages: Array.isArray(parsed.messages) ? parsed.messages.slice(-MAX_STORED_MESSAGES) : [],
        };
        return dbCache;
      }
    } catch {
      // Recover cleanly if corrupted
    }
  }
  dbCache = {
    version: 1,
    safetyByUserId: {},
    connections: [],
    blocks: [],
    reports: [],
    messages: [],
  };
  persistGlobalChatDb(dbCache);
  return dbCache;
}

function persistGlobalChatDb(db: PersistedGlobalChatDb): void {
  ensureDataDir();
  db.messages = db.messages.slice(-MAX_STORED_MESSAGES);
  const tmpFile = `${GLOBAL_CHAT_DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, GLOBAL_CHAT_DB_FILE);
  try {
    fs.chmodSync(GLOBAL_CHAT_DB_FILE, 0o600);
  } catch {
    // Best effort on restricted FS
  }
}

export function buildDmChannelId(userA: string, userB: string): string {
  const [first, second] = [userA, userB].sort();
  return `dm:${first}:${second}`;
}

function getUserSafety(db: PersistedGlobalChatDb, userId: string): SafetyProfileSettings {
  return normalizeSafetySettings(db.safetyByUserId[userId]);
}

function isBlockedEitherWay(
  db: PersistedGlobalChatDb,
  userA: string,
  userB: string
): { blockedEitherWay: boolean; blockedByMe: boolean } {
  const blockedByMe = db.blocks.some(
    (b) => b.blockerId === userA && b.blockedId === userB
  );
  const blockedMe = db.blocks.some(
    (b) => b.blockerId === userB && b.blockedId === userA
  );
  return { blockedEitherWay: blockedByMe || blockedMe, blockedByMe };
}

function getConnectionRelation(
  db: PersistedGlobalChatDb,
  viewerId: string,
  peerId: string
): ConnectionStatus {
  const rec = db.connections.find(
    (c) =>
      (c.requesterId === viewerId && c.recipientId === peerId) ||
      (c.requesterId === peerId && c.recipientId === viewerId)
  );
  if (!rec) return 'none';
  if (rec.status === 'accepted') return 'connected';
  return rec.requesterId === viewerId ? 'pending_outgoing' : 'pending_incoming';
}

function getOnlineUserIds(): string[] {
  const online: string[] = [];
  for (const [uid, sockets] of wsByUserId.entries()) {
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        online.push(uid);
        break;
      }
    }
  }
  return online;
}

function getGroupParticipantsSnapshot(): Record<string, Array<{ id: string; name: string }>> {
  const usersById = new Map(listRegisteredUsersPublic().map((u) => [u.id, u]));
  const out: Record<string, Array<{ id: string; name: string }>> = {};
  for (const room of GLOBAL_CHAT_ROOMS) {
    const uids = roomVideoUsers.get(room.id);
    if (!uids || uids.size === 0) {
      out[room.id] = [];
      continue;
    }
    out[room.id] = Array.from(uids)
      .map((uid) => usersById.get(uid))
      .filter((u): u is NonNullable<typeof u> => Boolean(u))
      .map((u) => ({ id: u.id, name: u.name }));
  }
  return out;
}

function sendWsToUser(userId: string, event: string, payload: unknown): void {
  const sockets = wsByUserId.get(userId);
  if (!sockets || sockets.size === 0) return;
  const serialized = JSON.stringify({ event, payload, ts: Date.now() });
  for (const sock of sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(serialized);
    }
  }
}

function broadcastWsAll(event: string, payload: unknown): void {
  const serialized = JSON.stringify({ event, payload, ts: Date.now() });
  for (const sockets of wsByUserId.values()) {
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(serialized);
      }
    }
  }
}

function buildDirectoryForUser(db: PersistedGlobalChatDb, viewerId: string) {
  const viewerSafety = getUserSafety(db, viewerId);
  const onlineSet = new Set(getOnlineUserIds());
  return listRegisteredUsersPublic()
    .filter((u) => u.id !== viewerId)
    .map((u) => {
      const peerSafety = getUserSafety(db, u.id);
      const connectionStatus = getConnectionRelation(db, viewerId, u.id);
      const { blockedEitherWay, blockedByMe } = isBlockedEitherWay(db, viewerId, u.id);
      const perm = evaluatePrivateCallPermission({
        callerId: viewerId,
        recipientId: u.id,
        callerAgeGroup: viewerSafety.ageGroup,
        recipientAgeGroup: peerSafety.ageGroup,
        recipientPolicy: peerSafety.privateCallPolicy,
        isMutualConnection: connectionStatus === 'connected',
        isBlockedEitherWay: blockedEitherWay,
      });
      return {
        id: u.id,
        name: u.name,
        nativeLangCode: u.nativeLangCode,
        targetLangCode: u.targetLangCode,
        level: u.level,
        online: onlineSet.has(u.id),
        ageGroup: peerSafety.ageGroup,
        privateCallPolicy: peerSafety.privateCallPolicy,
        connectionStatus,
        blockedByMe,
        blockedEitherWay,
        canPrivateCall: perm.allowed,
        callBlockReason: perm.allowed ? null : perm.reasonMessage,
      };
    });
}

function getActiveCallsForUser(userId: string): ActiveCallSession[] {
  const list: ActiveCallSession[] = [];
  for (const call of activeCalls.values()) {
    if (call.callerId === userId || call.recipientId === userId) {
      list.push(call);
    }
  }
  return list;
}

function terminateCallsForUser(userId: string, reason: string): void {
  for (const [callId, call] of activeCalls.entries()) {
    if (call.callerId === userId || call.recipientId === userId) {
      activeCalls.delete(callId);
      const peerId = call.callerId === userId ? call.recipientId : call.callerId;
      sendWsToUser(peerId, 'call:ended', {
        callId,
        endedBy: userId,
        reason,
      });
    }
  }
}

function removeUserFromAllVideoRooms(userId: string): void {
  let changed = false;
  for (const [roomId, set] of roomVideoUsers.entries()) {
    if (set.delete(userId)) {
      changed = true;
      if (set.size === 0) roomVideoUsers.delete(roomId);
    }
  }
  if (changed) {
    broadcastWsAll('room:video-participants', getGroupParticipantsSnapshot());
  }
}

export function attachGlobalChatWebSocket(httpServer: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname !== '/ws/global-chat') {
      return;
    }

    const fakeExpressReq = {
      headers: req.headers,
      header: (name: string) => {
        const val = req.headers[name.toLowerCase()];
        return Array.isArray(val) ? val[0] : val;
      },
    } as unknown as Request;

    if (!isOriginAllowedForCookieWrite(fakeExpressReq)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const user = getUserFromRequest(fakeExpressReq);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, user);
    });
  });

  const pingInterval = setInterval(() => {
    for (const sockets of wsByUserId.values()) {
      for (const sock of sockets) {
        if ((sock as WebSocket & { isAlive?: boolean }).isAlive === false) {
          sock.terminate();
          continue;
        }
        (sock as WebSocket & { isAlive?: boolean }).isAlive = false;
        sock.ping();
      }
    }
  }, 25_000);

  wss.on('close', () => {
    clearInterval(pingInterval);
  });

  wss.on(
    'connection',
    (ws: WebSocket & { isAlive?: boolean }, _req: http.IncomingMessage, user: StoredUserRecord) => {
      ws.isAlive = true;
      let userSet = wsByUserId.get(user.id);
      if (!userSet) {
        userSet = new Set();
        wsByUserId.set(user.id, userSet);
      }
      userSet.add(ws);

      ws.on('pong', () => {
        ws.isAlive = true;
      });

      ws.on('message', (raw) => {
        try {
          const parsed = JSON.parse(String(raw)) as { type?: string };
          if (parsed?.type === 'ping') {
            ws.send(JSON.stringify({ event: 'pong', payload: { ts: Date.now() } }));
          }
        } catch {
          // Ignore malformed keepalive frames
        }
      });

      // Notify connected clients of online presence & sync any active ringing calls to this newly connected tab
      broadcastWsAll('presence:update', { onlineUserIds: getOnlineUserIds() });
      const activeForUser = getActiveCallsForUser(user.id);
      if (activeForUser.length > 0) {
        ws.send(
          JSON.stringify({
            event: 'call:sync',
            payload: { activeCalls: activeForUser },
            ts: Date.now(),
          })
        );
      }

      ws.on('close', () => {
        const set = wsByUserId.get(user.id);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            wsByUserId.delete(user.id);
            removeUserFromAllVideoRooms(user.id);
            terminateCallsForUser(user.id, 'peer_disconnected');
          }
        }
        broadcastWsAll('presence:update', { onlineUserIds: getOnlineUserIds() });
      });
    }
  );

  return wss;
}

export function registerGlobalChatRoutes(
  app: Express,
  deps: {
    requireCsrfSafeOrigin: (req: Request, res: Response, next: NextFunction) => void;
    requireUserSession: (req: AuthenticatedRequest, res: Response, next: NextFunction) => void;
    writeLimiter: (req: Request, res: Response, next: NextFunction) => void;
  }
): void {
  const { requireCsrfSafeOrigin, requireUserSession, writeLimiter } = deps;

  app.get('/api/global-chat/rtc-config', requireUserSession, (_req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const key =
      sanitizeApiRtcKey(process.env.VITE_APIRTC_API_KEY) ||
      sanitizeApiRtcKey(process.env.APIRTC_API_KEY);
    res.json({
      ok: true,
      configured: Boolean(key),
      sdkKey: key || null,
    });
  });

  app.get('/api/global-chat/bootstrap', requireUserSession, (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const db = loadGlobalChatDb();
    const userId = req.user!.id;
    const safety = getUserSafety(db, userId);
    const blockedPeers = new Set(
      db.blocks
        .filter((b) => b.blockerId === userId || b.blockedId === userId)
        .map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId))
    );

    const visibleRoomMessages: Record<string, GlobalChatMessage[]> = {};
    for (const room of GLOBAL_CHAT_ROOMS) {
      visibleRoomMessages[room.id] = db.messages
        .filter(
          (m) =>
            m.channelType === 'room' &&
            m.channelId === room.id &&
            !blockedPeers.has(m.senderId)
        )
        .slice(-60);
    }

    res.json({
      ok: true,
      rooms: GLOBAL_CHAT_ROOMS,
      safety,
      onlineUserIds: getOnlineUserIds(),
      learners: buildDirectoryForUser(db, userId),
      roomMessages: visibleRoomMessages,
      groupVideoParticipants: getGroupParticipantsSnapshot(),
      activeCalls: getActiveCallsForUser(userId),
    });
  });

  app.get('/api/global-chat/messages', requireUserSession, (req: AuthenticatedRequest, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const db = loadGlobalChatDb();
    const userId = req.user!.id;
    const channelType = req.query.channelType === 'dm' ? 'dm' : 'room';
    const rawTarget = typeof req.query.targetId === 'string' ? req.query.targetId.trim() : '';
    if (!rawTarget) {
      res.status(400).json({ error: 'targetId query parameter is required.' });
      return;
    }

    if (channelType === 'room') {
      if (!GLOBAL_CHAT_ROOMS.some((r) => r.id === rawTarget)) {
        res.status(404).json({ error: 'Chat room not found.' });
        return;
      }
      const blockedPeers = new Set(
        db.blocks
          .filter((b) => b.blockerId === userId || b.blockedId === userId)
          .map((b) => (b.blockerId === userId ? b.blockedId : b.blockerId))
      );
      const messages = db.messages
        .filter(
          (m) =>
            m.channelType === 'room' &&
            m.channelId === rawTarget &&
            !blockedPeers.has(m.senderId)
        )
        .slice(-80);
      res.json({ ok: true, channelType: 'room', channelId: rawTarget, messages });
      return;
    }

    const dmChannelId = buildDmChannelId(userId, rawTarget);
    const messages = db.messages
      .filter((m) => m.channelType === 'dm' && m.channelId === dmChannelId)
      .slice(-80);
    res.json({ ok: true, channelType: 'dm', channelId: dmChannelId, messages });
  });

  app.post(
    '/api/global-chat/messages',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const db = loadGlobalChatDb();
      const user = req.user!;
      const channelType = req.body?.channelType === 'dm' ? 'dm' : 'room';
      const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId.trim() : '';
      const rawText = typeof req.body?.text === 'string' ? req.body.text : '';

      if (!targetId) {
        res.status(400).json({ error: 'targetId is required.' });
        return;
      }

      const senderSafety = getUserSafety(db, user.id);
      let effectiveSafeMode = senderSafety.safeMode || senderSafety.ageGroup === 'under_18';

      if (channelType === 'room') {
        const room = GLOBAL_CHAT_ROOMS.find((r) => r.id === targetId);
        if (!room) {
          res.status(404).json({ error: 'Chat room not found.' });
          return;
        }
        if (room.id === 'safe-teen-club') {
          effectiveSafeMode = true;
        }
      } else {
        if (targetId === user.id) {
          res.status(400).json({ error: 'Cannot send a direct message to yourself.' });
          return;
        }
        const peer = listRegisteredUsersPublic().find((u) => u.id === targetId);
        if (!peer) {
          res.status(404).json({ error: 'Recipient account not found.' });
          return;
        }
        const { blockedEitherWay } = isBlockedEitherWay(db, user.id, targetId);
        if (blockedEitherWay) {
          res.status(403).json({ error: 'Messaging is blocked between these accounts.' });
          return;
        }
        const peerSafety = getUserSafety(db, targetId);
        if (peerSafety.ageGroup === 'under_18' || peerSafety.safeMode) {
          effectiveSafeMode = true;
        }
      }

      const moderation = moderateChatMessage(rawText, effectiveSafeMode);
      if (!moderation.allowed) {
        res.status(400).json({ error: moderation.flaggedReason || 'Message blocked by safety filter.' });
        return;
      }

      const channelId =
        channelType === 'room' ? targetId : buildDmChannelId(user.id, targetId);

      const message: GlobalChatMessage = {
        id: `msg_${crypto.randomUUID()}`,
        channelType,
        channelId,
        senderId: user.id,
        senderName: user.name,
        text: moderation.cleanedText,
        createdAt: new Date().toISOString(),
      };

      db.messages.push(message);
      persistGlobalChatDb(db);

      if (channelType === 'room') {
        broadcastWsAll('chat:message', { message, targetId });
      } else {
        sendWsToUser(user.id, 'chat:message', { message, targetId });
        sendWsToUser(targetId, 'chat:message', { message, targetId: user.id });
      }

      res.status(201).json({ ok: true, message });
    }
  );

  app.put(
    '/api/global-chat/safety',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const db = loadGlobalChatDb();
      const userId = req.user!.id;
      const next = normalizeSafetySettings({
        ageGroup: req.body?.ageGroup,
        privateCallPolicy: req.body?.privateCallPolicy,
        safeMode: req.body?.safeMode,
      });
      db.safetyByUserId[userId] = next;
      persistGlobalChatDb(db);
      broadcastWsAll('directory:refresh', { userId });
      res.json({ ok: true, safety: next });
    }
  );

  app.post(
    '/api/global-chat/connections',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const db = loadGlobalChatDb();
      const userId = req.user!.id;
      const targetUserId =
        typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
      const action = req.body?.action;

      if (!targetUserId || targetUserId === userId) {
        res.status(400).json({ error: 'Valid targetUserId is required.' });
        return;
      }

      const peer = listRegisteredUsersPublic().find((u) => u.id === targetUserId);
      if (!peer) {
        res.status(404).json({ error: 'Learner account not found.' });
        return;
      }

      const { blockedEitherWay } = isBlockedEitherWay(db, userId, targetUserId);
      if (blockedEitherWay && action !== 'remove') {
        res.status(403).json({ error: 'Cannot connect while a block is active.' });
        return;
      }

      const idx = db.connections.findIndex(
        (c) =>
          (c.requesterId === userId && c.recipientId === targetUserId) ||
          (c.requesterId === targetUserId && c.recipientId === userId)
      );
      const nowIso = new Date().toISOString();

      if (action === 'request') {
        if (idx === -1) {
          db.connections.push({
            id: `conn_${crypto.randomUUID()}`,
            requesterId: userId,
            recipientId: targetUserId,
            status: 'pending',
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        } else if (
          db.connections[idx].status === 'pending' &&
          db.connections[idx].requesterId === targetUserId
        ) {
          // Mutual request auto-accepts
          db.connections[idx].status = 'accepted';
          db.connections[idx].updatedAt = nowIso;
        }
      } else if (action === 'accept') {
        if (
          idx === -1 ||
          db.connections[idx].status !== 'pending' ||
          db.connections[idx].recipientId !== userId
        ) {
          res.status(400).json({ error: 'No incoming connection request found to accept.' });
          return;
        }
        db.connections[idx].status = 'accepted';
        db.connections[idx].updatedAt = nowIso;
      } else if (action === 'decline' || action === 'remove') {
        if (idx !== -1) {
          db.connections.splice(idx, 1);
        }
      } else {
        res.status(400).json({ error: 'Unsupported connection action.' });
        return;
      }

      persistGlobalChatDb(db);
      sendWsToUser(userId, 'directory:refresh', { peerId: targetUserId });
      sendWsToUser(targetUserId, 'directory:refresh', { peerId: userId });

      res.json({
        ok: true,
        learners: buildDirectoryForUser(db, userId),
      });
    }
  );

  app.post(
    '/api/global-chat/block',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const db = loadGlobalChatDb();
      const userId = req.user!.id;
      const targetUserId =
        typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
      const blocked = Boolean(req.body?.blocked);

      if (!targetUserId || targetUserId === userId) {
        res.status(400).json({ error: 'Valid targetUserId is required.' });
        return;
      }

      if (blocked) {
        if (!db.blocks.some((b) => b.blockerId === userId && b.blockedId === targetUserId)) {
          db.blocks.push({
            blockerId: userId,
            blockedId: targetUserId,
            createdAt: new Date().toISOString(),
          });
        }
        // Drop any pending/accepted connection & active call between users
        db.connections = db.connections.filter(
          (c) =>
            !(
              (c.requesterId === userId && c.recipientId === targetUserId) ||
              (c.requesterId === targetUserId && c.recipientId === userId)
            )
        );
        for (const [callId, call] of activeCalls.entries()) {
          if (
            (call.callerId === userId && call.recipientId === targetUserId) ||
            (call.callerId === targetUserId && call.recipientId === userId)
          ) {
            activeCalls.delete(callId);
            sendWsToUser(targetUserId, 'call:ended', {
              callId,
              endedBy: userId,
              reason: 'blocked',
            });
          }
        }
      } else {
        db.blocks = db.blocks.filter(
          (b) => !(b.blockerId === userId && b.blockedId === targetUserId)
        );
      }

      persistGlobalChatDb(db);
      sendWsToUser(userId, 'directory:refresh', { peerId: targetUserId });
      sendWsToUser(targetUserId, 'directory:refresh', { peerId: userId });

      res.json({
        ok: true,
        learners: buildDirectoryForUser(db, userId),
      });
    }
  );

  app.post(
    '/api/global-chat/report',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const db = loadGlobalChatDb();
      const userId = req.user!.id;
      const reportedUserId =
        typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
      const reason =
        typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 400) : '';

      if (!reportedUserId || reportedUserId === userId || reason.length < 3) {
        res.status(400).json({ error: 'Target user and a short reason are required.' });
        return;
      }

      db.reports.push({
        id: `rep_${crypto.randomUUID()}`,
        reporterId: userId,
        reportedUserId,
        reason,
        createdAt: new Date().toISOString(),
      });
      persistGlobalChatDb(db);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/global-chat/calls/invite',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const db = loadGlobalChatDb();
      const caller = req.user!;
      const recipientId =
        typeof req.body?.recipientId === 'string' ? req.body.recipientId.trim() : '';
      const mode = req.body?.mode === 'audio' ? 'audio' : 'video';

      if (!recipientId) {
        res.status(400).json({ error: 'recipientId is required.' });
        return;
      }

      const recipient = listRegisteredUsersPublic().find((u) => u.id === recipientId);
      if (!recipient) {
        res.status(404).json({ error: 'Recipient learner account not found.' });
        return;
      }

      const callerSafety = getUserSafety(db, caller.id);
      const recipientSafety = getUserSafety(db, recipientId);
      const relation = getConnectionRelation(db, caller.id, recipientId);
      const { blockedEitherWay } = isBlockedEitherWay(db, caller.id, recipientId);

      const permission = evaluatePrivateCallPermission({
        callerId: caller.id,
        recipientId,
        callerAgeGroup: callerSafety.ageGroup,
        recipientAgeGroup: recipientSafety.ageGroup,
        recipientPolicy: recipientSafety.privateCallPolicy,
        isMutualConnection: relation === 'connected',
        isBlockedEitherWay: blockedEitherWay,
      });

      if (!permission.allowed) {
        res.status(403).json({
          error: permission.reasonMessage,
          code: permission.reasonCode,
        });
        return;
      }

      const recipientSockets = wsByUserId.get(recipientId);
      const hasOpenRecipientWs = Boolean(
        recipientSockets &&
          Array.from(recipientSockets).some((s) => s.readyState === WebSocket.OPEN)
      );
      if (!hasOpenRecipientWs) {
        res.status(409).json({
          error: `${recipient.name} is not currently online in Global Live Chat.`,
          code: 'RECIPIENT_OFFLINE',
        });
        return;
      }

      // Check if recipient is already in another call
      const recipientBusy = Array.from(activeCalls.values()).some(
        (c) => c.callerId === recipientId || c.recipientId === recipientId
      );
      if (recipientBusy) {
        res.status(409).json({
          error: `${recipient.name} is currently in another call.`,
          code: 'RECIPIENT_BUSY',
        });
        return;
      }

      // Cancel any stale ringing call already opened by caller
      for (const [existingId, existing] of activeCalls.entries()) {
        if (existing.callerId === caller.id) {
          activeCalls.delete(existingId);
          sendWsToUser(existing.recipientId, 'call:ended', {
            callId: existingId,
            endedBy: caller.id,
            reason: 'replaced',
          });
        }
      }

      const callId = `call_${crypto.randomUUID().slice(0, 12)}`;
      const conversationName = buildPrivateCallConversationName(caller.id, recipient.id, callId);
      const call: ActiveCallSession = {
        callId,
        callerId: caller.id,
        callerName: caller.name,
        recipientId: recipient.id,
        recipientName: recipient.name,
        mode,
        conversationName,
        status: 'ringing',
        createdAt: new Date().toISOString(),
      };

      activeCalls.set(callId, call);
      sendWsToUser(recipient.id, 'call:incoming', { call });
      sendWsToUser(caller.id, 'call:outgoing', { call });

      res.status(201).json({ ok: true, call });
    }
  );

  app.post(
    '/api/global-chat/calls/:callId/respond',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const callId = String(req.params.callId || '');
      const decision = req.body?.decision === 'accept' ? 'accept' : 'decline';
      const call = activeCalls.get(callId);

      if (!call) {
        res.status(404).json({ error: 'Call invitation is no longer active.' });
        return;
      }
      if (call.recipientId !== req.user!.id) {
        res.status(403).json({ error: 'Only the call recipient can accept or decline.' });
        return;
      }

      if (decision === 'decline') {
        activeCalls.delete(callId);
        sendWsToUser(call.callerId, 'call:declined', {
          callId,
          declinedBy: req.user!.id,
          declinedByName: req.user!.name,
        });
        sendWsToUser(call.recipientId, 'call:ended', {
          callId,
          endedBy: req.user!.id,
          reason: 'declined',
        });
        res.json({ ok: true, status: 'declined' });
        return;
      }

      call.status = 'accepted';
      call.acceptedAt = new Date().toISOString();
      sendWsToUser(call.callerId, 'call:accepted', { call });
      sendWsToUser(call.recipientId, 'call:accepted', { call });

      res.json({ ok: true, status: 'accepted', call });
    }
  );

  app.post(
    '/api/global-chat/calls/:callId/end',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const callId = String(req.params.callId || '');
      const call = activeCalls.get(callId);
      if (!call) {
        res.json({ ok: true, alreadyEnded: true });
        return;
      }
      if (call.callerId !== req.user!.id && call.recipientId !== req.user!.id) {
        res.status(403).json({ error: 'Not a participant of this call.' });
        return;
      }
      activeCalls.delete(callId);
      const payload = {
        callId,
        endedBy: req.user!.id,
        endedByName: req.user!.name,
        reason: 'ended',
      };
      sendWsToUser(call.callerId, 'call:ended', payload);
      sendWsToUser(call.recipientId, 'call:ended', payload);
      res.json({ ok: true });
    }
  );

  app.post(
    '/api/global-chat/rooms/:roomId/join-video',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const roomId = String(req.params.roomId || '');
      const room = GLOBAL_CHAT_ROOMS.find((r) => r.id === roomId);
      if (!room) {
        res.status(404).json({ error: 'Video room not found.' });
        return;
      }

      const userId = req.user!.id;
      removeUserFromAllVideoRooms(userId);
      let participants = roomVideoUsers.get(roomId);
      if (!participants) {
        participants = new Set();
        roomVideoUsers.set(roomId, participants);
      }
      participants.add(userId);

      const snapshot = getGroupParticipantsSnapshot();
      broadcastWsAll('room:video-participants', snapshot);
      res.json({
        ok: true,
        room,
        conversationName: room.conversationName,
        groupVideoParticipants: snapshot,
      });
    }
  );

  app.post(
    '/api/global-chat/rooms/:roomId/leave-video',
    requireCsrfSafeOrigin,
    requireUserSession,
    writeLimiter,
    (req: AuthenticatedRequest, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const roomId = String(req.params.roomId || '');
      const set = roomVideoUsers.get(roomId);
      if (set) {
        set.delete(req.user!.id);
        if (set.size === 0) roomVideoUsers.delete(roomId);
      }
      const snapshot = getGroupParticipantsSnapshot();
      broadcastWsAll('room:video-participants', snapshot);
      res.json({ ok: true, groupVideoParticipants: snapshot });
    }
  );
}
