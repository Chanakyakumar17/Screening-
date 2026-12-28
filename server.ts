import 'dotenv/config';
import express from 'express';
import http from 'http';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { Server } from 'socket.io';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  MAX_PARTICIPANTS,
  extractYouTubeVideoId,
  type ApprovalStatus,
  type ChatMessageDTO,
  type LocalMediaMeta,
  type ParticipantRole,
  type PlaybackState,
  type PublicRoomInfo,
  type RoomParticipantDTO,
  type RoomStatus,
  type RoomVisibility,
  type SourceType,
} from './src/shared/types.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const HOST_GRACE_MS = Math.max(15, Number(process.env.HOST_GRACE_PERIOD_SECONDS || 120)) * 1000;
const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

// ---------------------------------------------------------------------------
// Cryptographic Helpers (Tokens, Passwords, Firebase JWT verification)
// ---------------------------------------------------------------------------

interface SessionPayload {
  roomId: string;
  participantId: string;
  role: ParticipantRole;
  exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

function signSessionToken(payload: Omit<SessionPayload, 'exp'>, ttlHours = 12): string {
  const full: SessionPayload = {
    ...payload,
    exp: Date.now() + ttlHours * 60 * 60 * 1000,
  };
  const encoded = base64UrlEncode(JSON.stringify(full));
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest();
  return `${encoded}.${base64UrlEncode(sig)}`;
}

function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sigPart] = parts;
  if (!encoded || !sigPart) return null;
  try {
    const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest();
    const providedSig = base64UrlDecode(sigPart);
    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;
    const parsed = JSON.parse(base64UrlDecode(encoded).toString('utf8')) as SessionPayload;
    if (!parsed || typeof parsed.roomId !== 'string' || typeof parsed.participantId !== 'string') {
      return null;
    }
    if (parsed.role !== 'HOST' && parsed.role !== 'PARTICIPANT') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored) return true;
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function generateSecureId(bytes = 9): string {
  return crypto.randomBytes(bytes).toString('base64url').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
}

function sanitizeText(value: string, maxLen: number): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedCerts && cachedCerts.expiresAt > Date.now()) {
    return cachedCerts.certs;
  }
  const resp = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!resp.ok) {
    throw new Error('Failed to retrieve signing certificates');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const ttlSec = maxAgeMatch ? Math.min(3600, Number(maxAgeMatch[1])) : 300;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = { certs, expiresAt: Date.now() + ttlSec * 1000 };
  return certs;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email?: string; name?: string } | null> {
  try {
    const segments = idToken.split('.');
    if (segments.length !== 3) return null;
    const [headerB64, payloadB64, signatureB64] = segments;
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as { alg?: string; kid?: string };
    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      name?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) return null;

    const certs = await getGoogleSecureTokenCerts();
    const pem = certs[header.kid];
    if (!pem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const valid = verifier.verify(pem, base64UrlDecode(signatureB64));
    if (!valid) return null;

    return { uid: payload.sub, email: payload.email, name: payload.name };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Authoritative Server-Side Room Store
// ---------------------------------------------------------------------------

interface InternalParticipant {
  id: string;
  roomId: string;
  username: string;
  role: ParticipantRole;
  approvalStatus: ApprovalStatus;
  socketIds: Set<string>;
  joinedAt: string;
  lastActiveAt: string;
  msgTimestamps: number[];
}

interface InternalRoom {
  roomId: string;
  hostUid: string | null;
  hostParticipantId: string;
  hostName: string;
  title: string;
  description: string;
  sourceType: SourceType;
  youtubeUrl?: string;
  youtubeVideoId?: string;
  localMediaMeta: LocalMediaMeta | null;
  passwordHash: string | null;
  visibility: RoomVisibility;
  status: RoomStatus;
  chatEnabled: boolean;
  maxParticipants: number;
  createdAt: string;
  expiresAt: number;
  playback: PlaybackState;
  participants: Map<string, InternalParticipant>;
  messages: ChatMessageDTO[];
  hostGraceTimer: NodeJS.Timeout | null;
  hostGraceEndsAt: number | null;
  localStreamActive: boolean;
}

const rooms = new Map<string, InternalRoom>();

function countApprovedParticipants(room: InternalRoom): number {
  let count = 0;
  for (const p of room.participants.values()) {
    if (p.role === 'PARTICIPANT' && p.approvalStatus === 'APPROVED') {
      count += 1;
    }
  }
  return count;
}

function countActiveApprovedParticipants(room: InternalRoom): number {
  let count = 0;
  for (const p of room.participants.values()) {
    if (p.role === 'PARTICIPANT' && p.approvalStatus === 'APPROVED' && p.socketIds.size > 0) {
      count += 1;
    }
  }
  return count;
}

function isHostConnected(room: InternalRoom): boolean {
  const host = room.participants.get(room.hostParticipantId);
  return Boolean(host && host.socketIds.size > 0);
}

function toParticipantDTO(p: InternalParticipant): RoomParticipantDTO {
  return {
    id: p.id,
    roomId: p.roomId,
    username: p.username,
    role: p.role,
    approvalStatus: p.approvalStatus,
    connected: p.socketIds.size > 0,
    joinedAt: p.joinedAt,
    lastActiveAt: p.lastActiveAt,
  };
}

function toPublicRoomInfo(room: InternalRoom): PublicRoomInfo {
  const approvedCount = countApprovedParticipants(room);
  const activeCount = countActiveApprovedParticipants(room);
  return {
    roomId: room.roomId,
    title: room.title,
    description: room.description,
    hostName: room.hostName,
    sourceType: room.sourceType,
    visibility: room.visibility,
    status: room.status,
    hasPassword: Boolean(room.passwordHash),
    maxParticipants: room.maxParticipants,
    approvedCount,
    activeCount,
    isFull: approvedCount >= room.maxParticipants,
    isLocked: room.status === 'LOCKED',
    chatEnabled: room.chatEnabled,
    localMediaMeta: room.localMediaMeta,
    createdAt: room.createdAt,
    hostConnected: isHostConnected(room),
    hostGraceEndsAt: room.hostGraceEndsAt,
  };
}

function getEffectivePlayback(room: InternalRoom): PlaybackState {
  if (!room.playback.isPlaying) return room.playback;
  const elapsedSec = Math.max(0, (Date.now() - room.playback.playbackUpdatedAt) / 1000);
  const maxDuration = room.playback.duration && room.playback.duration > 0 ? room.playback.duration : Infinity;
  return {
    ...room.playback,
    currentTimestamp: Math.min(maxDuration, room.playback.currentTimestamp + elapsedSec),
  };
}

function emitRoomRoster(io: Server, room: InternalRoom): void {
  const approved: RoomParticipantDTO[] = [];
  const pending: RoomParticipantDTO[] = [];
  for (const p of room.participants.values()) {
    if (p.role === 'HOST' || p.approvalStatus === 'APPROVED') {
      approved.push(toParticipantDTO(p));
    } else if (p.approvalStatus === 'PENDING') {
      pending.push(toParticipantDTO(p));
    }
  }
  const publicInfo = toPublicRoomInfo(room);
  io.to(`room:${room.roomId}:approved`).emit('room:roster', {
    participants: approved,
    room: publicInfo,
  });
  io.to(`room:${room.roomId}:host`).emit('room:pending', {
    pending,
    room: publicInfo,
  });
}

function endRoomInternal(io: Server, room: InternalRoom, reason: string): void {
  if (room.status === 'ENDED') return;
  room.status = 'ENDED';
  room.playback = {
    ...getEffectivePlayback(room),
    isPlaying: false,
    playbackUpdatedAt: Date.now(),
  };
  room.localStreamActive = false;
  if (room.hostGraceTimer) {
    clearTimeout(room.hostGraceTimer);
    room.hostGraceTimer = null;
  }
  room.hostGraceEndsAt = null;
  io.to(`room:${room.roomId}:approved`).emit('room:ended', { roomId: room.roomId, reason });
  io.to(`room:${room.roomId}:host`).emit('room:ended', { roomId: room.roomId, reason });
  for (const p of room.participants.values()) {
    if (p.approvalStatus === 'PENDING') {
      io.to(`room:${room.roomId}:pending:${p.id}`).emit('room:ended', { roomId: room.roomId, reason });
    }
  }
  // Disconnect all sockets in the room after delivering the closing notice
  setTimeout(() => {
    io.in(`room:${room.roomId}:approved`).disconnectSockets(true);
    io.in(`room:${room.roomId}:host`).disconnectSockets(true);
  }, 500);
}

// Cleanup expired rooms hourly
setInterval(() => {
  const now = Date.now();
  for (const [id, room] of rooms.entries()) {
    if (room.expiresAt < now || (room.status === 'ENDED' && now - Date.parse(room.createdAt) > 6 * 3600 * 1000)) {
      if (room.hostGraceTimer) clearTimeout(room.hostGraceTimer);
      rooms.delete(id);
    }
  }
}, 60 * 60 * 1000).unref();

// ---------------------------------------------------------------------------
// Input Schemas (Zod)
// ---------------------------------------------------------------------------

const localMediaMetaSchema = z.object({
  fileName: z.string().min(1).max(240),
  sizeBytes: z.number().nonnegative().max(10 * 1024 * 1024 * 1024 * 1024), // supports multi-TB
  sizeLabel: z.string().min(1).max(40),
  mimeType: z.string().max(100),
  extension: z.string().max(20),
  durationSec: z.number().nonnegative().max(86400 * 3).optional(),
  width: z.number().nonnegative().max(16384).optional(),
  height: z.number().nonnegative().max(16384).optional(),
  estimatedBitrateMbps: z.number().nonnegative().max(5000).optional(),
  codecSupported: z.boolean(),
  compatibilityNote: z.string().max(300),
});

const createRoomSchema = z.object({
  hostName: z.string().min(1).max(80),
  title: z.string().min(1).max(120),
  description: z.string().max(600).optional().default(''),
  sourceType: z.enum(['youtube', 'local']),
  youtubeUrl: z.string().max(300).optional(),
  localMediaMeta: localMediaMetaSchema.optional(),
  password: z.string().max(100).optional(),
  visibility: z.enum(['private', 'invite_only']).default('invite_only'),
  roomId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{8,32}$/)
    .optional(),
});

const joinRoomSchema = z.object({
  username: z.string().min(1).max(50),
  password: z.string().max(100).optional(),
  resumeToken: z.string().max(600).optional(),
});

// ---------------------------------------------------------------------------
// Express App & Security Middleware
// ---------------------------------------------------------------------------

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '128kb' }));

app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' },
});

const createRoomLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many screening rooms created. Please try again later.' },
});

const joinLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many join attempts. Please wait before trying again.' },
});

app.use('/api', apiLimiter);

function extractBearer(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim();
}

// ---------------------------------------------------------------------------
// REST API Endpoints
// ---------------------------------------------------------------------------

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', activeRooms: rooms.size });
});

app.get('/api/rtc-config', (_req, res) => {
  const iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  const turnUrl = process.env.TURN_URL?.trim();
  const turnUsername = process.env.TURN_USERNAME?.trim();
  const turnCredential = process.env.TURN_CREDENTIAL?.trim();
  let hasTurn = false;
  if (turnUrl) {
    iceServers.push({
      urls: turnUrl,
      ...(turnUsername ? { username: turnUsername } : {}),
      ...(turnCredential ? { credential: turnCredential } : {}),
    });
    hasTurn = true;
  }
  const sfuConfigured = Boolean(process.env.SFU_URL?.trim());
  res.json({ iceServers, hasTurn, sfuConfigured });
});

app.post('/api/rooms', createRoomLimiter, async (req, res) => {
  const parsed = createRoomSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid screening configuration. Please review your inputs.' });
    return;
  }
  const data = parsed.data;
  const hostName = sanitizeText(data.hostName, 80);
  const title = sanitizeText(data.title, 120);
  const description = sanitizeText(data.description, 600);
  if (!hostName || !title) {
    res.status(400).json({ error: 'Host display name and screening title are required.' });
    return;
  }

  let youtubeUrl: string | undefined;
  let youtubeVideoId: string | undefined;
  if (data.sourceType === 'youtube') {
    const vid = extractYouTubeVideoId(data.youtubeUrl || '');
    if (!vid) {
      res.status(400).json({ error: 'Please provide a valid YouTube video URL.' });
      return;
    }
    youtubeVideoId = vid;
    youtubeUrl = `https://www.youtube.com/watch?v=${vid}`;
  }

  let localMediaMeta: LocalMediaMeta | null = null;
  if (data.sourceType === 'local' && data.localMediaMeta) {
    localMediaMeta = {
      ...data.localMediaMeta,
      fileName: sanitizeText(data.localMediaMeta.fileName, 240),
      compatibilityNote: sanitizeText(data.localMediaMeta.compatibilityNote, 300),
    };
  }

  // Verify optional Firebase ID token to bind persistent host ownership
  let hostUid: string | null = null;
  const bearer = extractBearer(req);
  if (bearer) {
    const verified = await verifyFirebaseIdToken(bearer);
    if (verified) {
      hostUid = verified.uid;
    }
  }

  const roomId = data.roomId && !rooms.has(data.roomId) ? data.roomId : `cs-${generateSecureId(9)}`;
  const hostParticipantId = `host-${generateSecureId(8)}`;
  const nowIso = new Date().toISOString();
  const cleanPassword = data.password ? data.password.trim() : '';

  const room: InternalRoom = {
    roomId,
    hostUid,
    hostParticipantId,
    hostName,
    title,
    description,
    sourceType: data.sourceType,
    youtubeUrl,
    youtubeVideoId,
    localMediaMeta,
    passwordHash: cleanPassword ? hashPassword(cleanPassword) : null,
    visibility: data.visibility,
    status: 'WAITING',
    chatEnabled: true,
    maxParticipants: MAX_PARTICIPANTS,
    createdAt: nowIso,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    playback: {
      isPlaying: false,
      currentTimestamp: 0,
      playbackUpdatedAt: Date.now(),
      updatedBy: hostParticipantId,
      duration: localMediaMeta?.durationSec ?? 0,
    },
    participants: new Map(),
    messages: [],
    hostGraceTimer: null,
    hostGraceEndsAt: null,
    localStreamActive: false,
  };

  room.participants.set(hostParticipantId, {
    id: hostParticipantId,
    roomId,
    username: hostName,
    role: 'HOST',
    approvalStatus: 'APPROVED',
    socketIds: new Set(),
    joinedAt: nowIso,
    lastActiveAt: nowIso,
    msgTimestamps: [],
  });

  rooms.set(roomId, room);

  const hostToken = signSessionToken({
    roomId,
    participantId: hostParticipantId,
    role: 'HOST',
  });

  res.status(201).json({
    room: {
      ...toPublicRoomInfo(room),
      youtubeUrl: room.youtubeUrl,
      youtubeVideoId: room.youtubeVideoId,
      playback: room.playback,
      invitePath: `/room/${room.roomId}`,
      role: 'HOST' as ParticipantRole,
      selfParticipantId: hostParticipantId,
      selfUsername: hostName,
      approvalStatus: 'APPROVED' as ApprovalStatus,
    },
    hostToken,
    hostBound: Boolean(hostUid),
  });
});

app.get('/api/rooms/:roomId/public', (req, res) => {
  const room = rooms.get(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Screening room not found or has expired.' });
    return;
  }
  res.json({ room: toPublicRoomInfo(room) });
});

app.post('/api/rooms/:roomId/host-resume', async (req, res) => {
  const room = rooms.get(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Screening room is no longer active on this server.' });
    return;
  }
  const bearer = extractBearer(req);
  if (!bearer) {
    res.status(401).json({ error: 'Authentication required to resume host session.' });
    return;
  }
  const verified = await verifyFirebaseIdToken(bearer);
  if (!verified || !room.hostUid || verified.uid !== room.hostUid) {
    res.status(403).json({ error: 'Only the verified room host can resume administrative control.' });
    return;
  }
  const hostToken = signSessionToken({
    roomId: room.roomId,
    participantId: room.hostParticipantId,
    role: 'HOST',
  });
  res.json({ hostToken });
});

app.post('/api/rooms/:roomId/join', joinLimiter, (req, res) => {
  const room = rooms.get(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Screening room not found or has expired.' });
    return;
  }
  if (room.status === 'ENDED') {
    res.status(410).json({ error: 'This screening has already ended.' });
    return;
  }

  const parsed = joinRoomSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid display name.' });
    return;
  }

  // Allow approved participant reconnection with existing valid session token
  if (parsed.data.resumeToken) {
    const existingPayload = verifySessionToken(parsed.data.resumeToken);
    if (existingPayload && existingPayload.roomId === room.roomId && existingPayload.role === 'PARTICIPANT') {
      const existingPart = room.participants.get(existingPayload.participantId);
      if (existingPart && existingPart.approvalStatus === 'APPROVED') {
        existingPart.lastActiveAt = new Date().toISOString();
        res.json({
          participantId: existingPart.id,
          approvalStatus: existingPart.approvalStatus,
          sessionToken: parsed.data.resumeToken,
          room: toPublicRoomInfo(room),
        });
        return;
      }
      if (existingPart && existingPart.approvalStatus === 'PENDING') {
        res.json({
          participantId: existingPart.id,
          approvalStatus: existingPart.approvalStatus,
          sessionToken: parsed.data.resumeToken,
          room: toPublicRoomInfo(room),
        });
        return;
      }
    }
  }

  if (room.status === 'LOCKED') {
    res.status(423).json({ error: 'This screening room is currently locked and not accepting new requests.' });
    return;
  }

  if (countApprovedParticipants(room) >= room.maxParticipants) {
    res.status(409).json({ error: 'This screening room has reached its maximum capacity.' });
    return;
  }

  if (room.passwordHash) {
    const supplied = parsed.data.password ?? '';
    if (!verifyPassword(supplied, room.passwordHash)) {
      res.status(401).json({ error: 'Incorrect room password. Please check with the host.' });
      return;
    }
  }

  const username = sanitizeText(parsed.data.username, 50);
  if (!username) {
    res.status(400).json({ error: 'Please enter a display name to request entry.' });
    return;
  }

  const participantId = `p-${generateSecureId(8)}`;
  const nowIso = new Date().toISOString();
  const participant: InternalParticipant = {
    id: participantId,
    roomId: room.roomId,
    username,
    role: 'PARTICIPANT',
    approvalStatus: 'PENDING',
    socketIds: new Set(),
    joinedAt: nowIso,
    lastActiveAt: nowIso,
    msgTimestamps: [],
  };

  room.participants.set(participantId, participant);
  const sessionToken = signSessionToken({
    roomId: room.roomId,
    participantId,
    role: 'PARTICIPANT',
  });

  emitRoomRoster(io, room);

  res.status(201).json({
    participantId,
    approvalStatus: 'PENDING' as ApprovalStatus,
    sessionToken,
    room: toPublicRoomInfo(room),
  });
});

app.get('/api/rooms/:roomId/state', (req, res) => {
  const token = extractBearer(req);
  const session = verifySessionToken(token);
  if (!session || session.roomId !== req.params.roomId) {
    res.status(401).json({ error: 'Unauthorized session for this screening room.' });
    return;
  }
  const room = rooms.get(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Screening room not found.' });
    return;
  }
  const self = room.participants.get(session.participantId);
  if (!self) {
    res.status(401).json({ error: 'Session participant record not found.' });
    return;
  }

  if (self.role !== 'HOST' && self.approvalStatus !== 'APPROVED') {
    res.json({
      approvalStatus: self.approvalStatus,
      publicRoom: toPublicRoomInfo(room),
    });
    return;
  }

  const approved: RoomParticipantDTO[] = [];
  const pending: RoomParticipantDTO[] = [];
  for (const p of room.participants.values()) {
    if (p.role === 'HOST' || p.approvalStatus === 'APPROVED') {
      approved.push(toParticipantDTO(p));
    } else if (p.approvalStatus === 'PENDING') {
      pending.push(toParticipantDTO(p));
    }
  }

  res.json({
    approvalStatus: self.approvalStatus,
    room: {
      ...toPublicRoomInfo(room),
      youtubeUrl: room.youtubeUrl,
      youtubeVideoId: room.youtubeVideoId,
      playback: getEffectivePlayback(room),
      invitePath: `/room/${room.roomId}`,
      role: self.role,
      selfParticipantId: self.id,
      selfUsername: self.username,
      approvalStatus: self.approvalStatus,
    },
    participants: approved,
    pending: self.role === 'HOST' ? pending : [],
    messages: room.messages.slice(-150),
    localStreamActive: room.localStreamActive,
  });
});

app.delete('/api/rooms/:roomId', (req, res) => {
  const token = extractBearer(req);
  const session = verifySessionToken(token);
  if (!session || session.roomId !== req.params.roomId || session.role !== 'HOST') {
    res.status(403).json({ error: 'Only the host can close this screening room.' });
    return;
  }
  const room = rooms.get(req.params.roomId);
  if (!room) {
    res.status(404).json({ error: 'Screening room not found.' });
    return;
  }
  endRoomInternal(io, room, 'The host has ended the screening.');
  res.json({ status: 'ENDED' });
});

// ---------------------------------------------------------------------------
// Socket.IO Server (Authoritative Real-Time Sync, Chat & WebRTC Signaling)
// ---------------------------------------------------------------------------

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: true,
    credentials: true,
  },
  maxHttpBufferSize: 1e6,
});

io.use((socket, next) => {
  const token = typeof socket.handshake.auth?.token === 'string' ? socket.handshake.auth.token : null;
  const session = verifySessionToken(token);
  if (!session) {
    next(new Error('UNAUTHORIZED'));
    return;
  }
  const room = rooms.get(session.roomId);
  if (!room) {
    next(new Error('ROOM_NOT_FOUND'));
    return;
  }
  const participant = room.participants.get(session.participantId);
  if (!participant) {
    next(new Error('PARTICIPANT_NOT_FOUND'));
    return;
  }
  socket.data.roomId = session.roomId;
  socket.data.participantId = session.participantId;
  socket.data.role = participant.role;
  next();
});

io.on('connection', (socket) => {
  const roomId: string = socket.data.roomId;
  const participantId: string = socket.data.participantId;
  const room = rooms.get(roomId);
  if (!room) {
    socket.disconnect(true);
    return;
  }
  const participant = room.participants.get(participantId);
  if (!participant) {
    socket.disconnect(true);
    return;
  }

  participant.socketIds.add(socket.id);
  participant.lastActiveAt = new Date().toISOString();

  const isHost = participant.role === 'HOST';

  const joinAuthorizedChannels = () => {
    socket.join(`room:${roomId}:approved`);
    if (isHost) {
      socket.join(`room:${roomId}:host`);
    }
  };

  if (isHost) {
    joinAuthorizedChannels();
    // Cancel disconnect grace timer on host reconnection
    if (room.hostGraceTimer) {
      clearTimeout(room.hostGraceTimer);
      room.hostGraceTimer = null;
      room.hostGraceEndsAt = null;
      io.to(`room:${roomId}:approved`).emit('host:reconnected', { roomId });
    }
    emitRoomRoster(io, room);
  } else if (participant.approvalStatus === 'APPROVED') {
    joinAuthorizedChannels();
    emitRoomRoster(io, room);
    socket.emit('playback:sync', { playback: getEffectivePlayback(room) });
    if (room.localStreamActive) {
      socket.emit('local-media:status', { active: true, meta: room.localMediaMeta });
    }
  } else if (participant.approvalStatus === 'PENDING') {
    socket.join(`room:${roomId}:pending:${participantId}`);
    emitRoomRoster(io, room);
  } else {
    socket.emit('join:status', { approvalStatus: participant.approvalStatus });
    socket.disconnect(true);
    return;
  }

  // Send immediate room status on connect
  socket.emit('room:status-sync', {
    room: toPublicRoomInfo(room),
    approvalStatus: participant.approvalStatus,
    localStreamActive: room.localStreamActive,
  });

  // ---- HOST CONTROLS (Strict RBAC) ----
  const requireHost = (): boolean => {
    const currentRoom = rooms.get(roomId);
    return Boolean(currentRoom && isHost && currentRoom.status !== 'ENDED');
  };

  socket.on('host:approve', (payload: { participantId?: string }) => {
    if (!requireHost() || !payload?.participantId) return;
    const target = room.participants.get(payload.participantId);
    if (!target || target.role !== 'PARTICIPANT' || target.approvalStatus !== 'PENDING') return;

    // Atomic capacity enforcement on single-threaded server event loop
    if (countApprovedParticipants(room) >= room.maxParticipants) {
      socket.emit('room:error', { message: 'This screening room has reached its maximum capacity.' });
      return;
    }

    target.approvalStatus = 'APPROVED';
    target.lastActiveAt = new Date().toISOString();

    // Upgrade target sockets from pending channel to approved channel
    const pendingChannel = `room:${roomId}:pending:${target.id}`;
    io.to(pendingChannel).emit('join:approved', {
      room: {
        ...toPublicRoomInfo(room),
        youtubeUrl: room.youtubeUrl,
        youtubeVideoId: room.youtubeVideoId,
        playback: getEffectivePlayback(room),
        invitePath: `/room/${room.roomId}`,
        role: 'PARTICIPANT',
        selfParticipantId: target.id,
        selfUsername: target.username,
        approvalStatus: 'APPROVED',
      },
      messages: room.messages.slice(-150),
      localStreamActive: room.localStreamActive,
    });

    for (const sid of target.socketIds) {
      const targetSocket = io.sockets.sockets.get(sid);
      if (targetSocket) {
        targetSocket.leave(pendingChannel);
        targetSocket.join(`room:${roomId}:approved`);
      }
    }

    const joinNote: ChatMessageDTO = {
      id: `sys-${generateSecureId(8)}`,
      roomId,
      participantId: 'system',
      senderName: 'Screening Room',
      senderRole: 'HOST',
      text: `${target.username} joined the screening.`,
      isAnnouncement: true,
      createdAt: new Date().toISOString(),
    };
    room.messages.push(joinNote);
    if (room.messages.length > 300) room.messages.shift();
    io.to(`room:${roomId}:approved`).emit('chat:message', joinNote);

    emitRoomRoster(io, room);
  });

  socket.on('host:reject', (payload: { participantId?: string }) => {
    if (!requireHost() || !payload?.participantId) return;
    const target = room.participants.get(payload.participantId);
    if (!target || target.role !== 'PARTICIPANT' || target.approvalStatus !== 'PENDING') return;
    target.approvalStatus = 'REJECTED';
    const pendingChannel = `room:${roomId}:pending:${target.id}`;
    io.to(pendingChannel).emit('join:rejected', {
      message: 'Your request to join this screening was declined by the host.',
    });
    for (const sid of target.socketIds) {
      io.sockets.sockets.get(sid)?.disconnect(true);
    }
    emitRoomRoster(io, room);
  });

  socket.on('host:remove', (payload: { participantId?: string }) => {
    if (!requireHost() || !payload?.participantId) return;
    const target = room.participants.get(payload.participantId);
    if (!target || target.role !== 'PARTICIPANT') return;
    target.approvalStatus = 'REMOVED';
    for (const sid of target.socketIds) {
      const targetSocket = io.sockets.sockets.get(sid);
      if (targetSocket) {
        targetSocket.emit('join:removed', { message: 'You have been removed from the screening by the host.' });
        targetSocket.leave(`room:${roomId}:approved`);
        targetSocket.disconnect(true);
      }
    }
    io.to(`room:${roomId}:host`).emit('webrtc:peer-left', { participantId: target.id });
    emitRoomRoster(io, room);
  });

  socket.on('host:set-status', (payload: { status?: RoomStatus }) => {
    if (!requireHost() || !payload?.status) return;
    const allowed: RoomStatus[] = ['WAITING', 'LIVE', 'LOCKED'];
    if (!allowed.includes(payload.status)) return;
    room.status = payload.status;
    io.to(`room:${roomId}:approved`).emit('room:updated', { room: toPublicRoomInfo(room) });
    emitRoomRoster(io, room);
  });

  socket.on('host:toggle-chat', (payload: { enabled?: boolean }) => {
    if (!requireHost() || typeof payload?.enabled !== 'boolean') return;
    room.chatEnabled = payload.enabled;
    io.to(`room:${roomId}:approved`).emit('room:updated', { room: toPublicRoomInfo(room) });
  });

  socket.on('host:change-password', (payload: { password?: string | null }) => {
    if (!requireHost()) return;
    const raw = typeof payload?.password === 'string' ? payload.password.trim().slice(0, 100) : '';
    room.passwordHash = raw ? hashPassword(raw) : null;
    io.to(`room:${roomId}:approved`).emit('room:updated', { room: toPublicRoomInfo(room) });
    socket.emit('room:notice', {
      message: raw ? 'Room password updated.' : 'Room password removed.',
    });
  });

  socket.on('host:end-room', () => {
    if (!requireHost()) return;
    endRoomInternal(io, room, 'The host has ended the screening.');
  });

  socket.on('host:delete-message', (payload: { messageId?: string }) => {
    if (!requireHost() || !payload?.messageId) return;
    const idx = room.messages.findIndex((m) => m.id === payload.messageId);
    if (idx !== -1) {
      room.messages.splice(idx, 1);
      io.to(`room:${roomId}:approved`).emit('chat:deleted', { messageId: payload.messageId });
    }
  });

  // ---- PLAYBACK SYNCHRONIZATION (Host is single source of truth) ----
  socket.on(
    'host:playback-control',
    (payload: { isPlaying?: boolean; currentTimestamp?: number; duration?: number }) => {
      if (!requireHost()) return;
      const isPlaying = typeof payload?.isPlaying === 'boolean' ? payload.isPlaying : room.playback.isPlaying;
      const currentTimestamp =
        typeof payload?.currentTimestamp === 'number' && Number.isFinite(payload.currentTimestamp)
          ? Math.max(0, payload.currentTimestamp)
          : getEffectivePlayback(room).currentTimestamp;
      const duration =
        typeof payload?.duration === 'number' && Number.isFinite(payload.duration) && payload.duration > 0
          ? payload.duration
          : room.playback.duration;

      room.playback = {
        isPlaying,
        currentTimestamp,
        playbackUpdatedAt: Date.now(),
        updatedBy: participantId,
        duration,
      };
      if (isPlaying && room.status === 'WAITING') {
        room.status = 'LIVE';
        io.to(`room:${roomId}:approved`).emit('room:updated', { room: toPublicRoomInfo(room) });
      }
      io.to(`room:${roomId}:approved`).emit('playback:state', { playback: room.playback });
    },
  );

  socket.on(
    'host:playback-heartbeat',
    (payload: { isPlaying?: boolean; currentTimestamp?: number; duration?: number }) => {
      if (!requireHost()) return;
      if (typeof payload?.currentTimestamp !== 'number' || !Number.isFinite(payload.currentTimestamp)) return;
      room.playback = {
        isPlaying: Boolean(payload.isPlaying),
        currentTimestamp: Math.max(0, payload.currentTimestamp),
        playbackUpdatedAt: Date.now(),
        updatedBy: participantId,
        duration:
          typeof payload.duration === 'number' && Number.isFinite(payload.duration) && payload.duration > 0
            ? payload.duration
            : room.playback.duration,
      };
      socket.to(`room:${roomId}:approved`).emit('playback:sync', { playback: room.playback });
    },
  );

  socket.on('host:local-media-ready', (payload: { meta?: LocalMediaMeta }) => {
    if (!requireHost()) return;
    const parsedMeta = localMediaMetaSchema.safeParse(payload?.meta);
    if (parsedMeta.success) {
      room.localMediaMeta = {
        ...parsedMeta.data,
        fileName: sanitizeText(parsedMeta.data.fileName, 240),
        compatibilityNote: sanitizeText(parsedMeta.data.compatibilityNote, 300),
      };
    }
    room.localStreamActive = true;
    io.to(`room:${roomId}:approved`).emit('local-media:status', {
      active: true,
      meta: room.localMediaMeta,
    });
    io.to(`room:${roomId}:approved`).emit('room:updated', { room: toPublicRoomInfo(room) });
  });

  socket.on('host:local-media-stopped', () => {
    if (!requireHost()) return;
    room.localStreamActive = false;
    room.playback = {
      ...getEffectivePlayback(room),
      isPlaying: false,
      playbackUpdatedAt: Date.now(),
    };
    io.to(`room:${roomId}:approved`).emit('local-media:status', {
      active: false,
      meta: room.localMediaMeta,
    });
    io.to(`room:${roomId}:approved`).emit('playback:state', { playback: room.playback });
  });

  // ---- CHAT (Approved participants & Host, rate-limited) ----
  socket.on('chat:send', (payload: { text?: string; isAnnouncement?: boolean }) => {
    if (room.status === 'ENDED') return;
    if (!isHost && participant.approvalStatus !== 'APPROVED') return;

    const wantsAnnouncement = isHost && Boolean(payload?.isAnnouncement);
    if (!room.chatEnabled && !isHost) {
      socket.emit('room:error', { message: 'Chat is currently disabled by the host.' });
      return;
    }

    const now = Date.now();
    participant.msgTimestamps = participant.msgTimestamps.filter((ts) => now - ts < 5000);
    if (!isHost && participant.msgTimestamps.length >= 5) {
      socket.emit('room:error', { message: 'Please slow down before sending another message.' });
      return;
    }

    const text = typeof payload?.text === 'string' ? sanitizeText(payload.text, 500) : '';
    if (!text) return;

    participant.msgTimestamps.push(now);
    participant.lastActiveAt = new Date().toISOString();

    const message: ChatMessageDTO = {
      id: `m-${generateSecureId(8)}`,
      roomId,
      participantId,
      senderName: participant.username,
      senderRole: participant.role,
      text,
      isAnnouncement: wantsAnnouncement,
      createdAt: new Date().toISOString(),
    };

    room.messages.push(message);
    if (room.messages.length > 300) room.messages.shift();
    io.to(`room:${roomId}:approved`).emit('chat:message', message);
  });

  // ---- WEBRTC SIGNALING (Host <-> Approved Participants Only) ----
  socket.on('webrtc:viewer-ready', () => {
    if (isHost || participant.approvalStatus !== 'APPROVED' || room.sourceType !== 'local') return;
    io.to(`room:${roomId}:host`).emit('webrtc:viewer-ready', {
      viewerParticipantId: participantId,
      username: participant.username,
    });
  });

  socket.on(
    'webrtc:offer',
    (payload: { targetParticipantId?: string; sdp?: RTCSessionDescriptionInit }) => {
      if (!isHost || !payload?.targetParticipantId || !payload?.sdp) return;
      const target = room.participants.get(payload.targetParticipantId);
      if (!target || target.approvalStatus !== 'APPROVED') return;
      for (const sid of target.socketIds) {
        io.to(sid).emit('webrtc:offer', {
          fromParticipantId: participantId,
          sdp: payload.sdp,
        });
      }
    },
  );

  socket.on(
    'webrtc:answer',
    (payload: { sdp?: RTCSessionDescriptionInit }) => {
      if (isHost || participant.approvalStatus !== 'APPROVED' || !payload?.sdp) return;
      io.to(`room:${roomId}:host`).emit('webrtc:answer', {
        fromParticipantId: participantId,
        sdp: payload.sdp,
      });
    },
  );

  socket.on(
    'webrtc:ice-candidate',
    (payload: { targetParticipantId?: string; candidate?: RTCIceCandidateInit }) => {
      if (!payload?.candidate) return;
      if (isHost) {
        if (!payload.targetParticipantId) return;
        const target = room.participants.get(payload.targetParticipantId);
        if (!target || target.approvalStatus !== 'APPROVED') return;
        for (const sid of target.socketIds) {
          io.to(sid).emit('webrtc:ice-candidate', {
            fromParticipantId: participantId,
            candidate: payload.candidate,
          });
        }
      } else if (participant.approvalStatus === 'APPROVED') {
        io.to(`room:${roomId}:host`).emit('webrtc:ice-candidate', {
          fromParticipantId: participantId,
          candidate: payload.candidate,
        });
      }
    },
  );

  // ---- DISCONNECT & RECONNECTION GRACE ----
  socket.on('disconnect', () => {
    participant.socketIds.delete(socket.id);
    participant.lastActiveAt = new Date().toISOString();

    if (isHost && participant.socketIds.size === 0 && room.status !== 'ENDED') {
      // Pause playback when host drops to keep everyone in sync
      room.playback = {
        ...getEffectivePlayback(room),
        isPlaying: false,
        playbackUpdatedAt: Date.now(),
      };
      room.hostGraceEndsAt = Date.now() + HOST_GRACE_MS;
      io.to(`room:${roomId}:approved`).emit('playback:state', { playback: room.playback });
      io.to(`room:${roomId}:approved`).emit('host:disconnected', {
        graceEndsAt: room.hostGraceEndsAt,
        message: 'Host disconnected. Playback paused while waiting for reconnection.',
      });
      if (room.hostGraceTimer) clearTimeout(room.hostGraceTimer);
      room.hostGraceTimer = setTimeout(() => {
        if (!isHostConnected(room) && room.status !== 'ENDED') {
          endRoomInternal(io, room, 'The host did not reconnect in time. This screening has ended.');
        }
      }, HOST_GRACE_MS);
    } else if (!isHost && participant.socketIds.size === 0) {
      io.to(`room:${roomId}:host`).emit('webrtc:peer-left', { participantId });
    }

    emitRoomRoster(io, room);
  });
});

// ---------------------------------------------------------------------------
// Vite Dev Middleware / Production Static Serving
// ---------------------------------------------------------------------------

async function startServer() {
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'API endpoint not found.' });
          return;
        }
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Craft Screening server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Craft Screening server:', err);
  process.exit(1);
});
