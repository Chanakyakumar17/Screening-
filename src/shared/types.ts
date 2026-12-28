export type SourceType = 'youtube' | 'local';
export type RoomVisibility = 'private' | 'invite_only';
export type RoomStatus = 'CREATED' | 'WAITING' | 'LIVE' | 'LOCKED' | 'ENDED';
export type ParticipantRole = 'HOST' | 'PARTICIPANT';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REMOVED';

export const MAX_PARTICIPANTS = 30;

export interface LocalMediaMeta {
  fileName: string;
  sizeBytes: number;
  sizeLabel: string;
  mimeType: string;
  extension: string;
  durationSec?: number;
  width?: number;
  height?: number;
  estimatedBitrateMbps?: number;
  codecSupported: boolean;
  compatibilityNote: string;
}

export interface PlaybackState {
  isPlaying: boolean;
  currentTimestamp: number;
  playbackUpdatedAt: number;
  updatedBy: string;
  duration?: number;
}

export interface PublicRoomInfo {
  roomId: string;
  title: string;
  description: string;
  hostName: string;
  sourceType: SourceType;
  visibility: RoomVisibility;
  status: RoomStatus;
  hasPassword: boolean;
  maxParticipants: number;
  approvedCount: number;
  activeCount: number;
  isFull: boolean;
  isLocked: boolean;
  chatEnabled: boolean;
  localMediaMeta?: LocalMediaMeta | null;
  createdAt: string;
  hostConnected: boolean;
  hostGraceEndsAt?: number | null;
}

export interface AuthorizedRoomState extends PublicRoomInfo {
  youtubeUrl?: string;
  youtubeVideoId?: string;
  playback: PlaybackState;
  invitePath: string;
  role: ParticipantRole;
  selfParticipantId: string;
  selfUsername: string;
  approvalStatus: ApprovalStatus;
}

export interface RoomParticipantDTO {
  id: string;
  roomId: string;
  username: string;
  role: ParticipantRole;
  approvalStatus: ApprovalStatus;
  connected: boolean;
  joinedAt: string;
  lastActiveAt: string;
}

export interface ChatMessageDTO {
  id: string;
  roomId: string;
  participantId: string;
  senderName: string;
  senderRole: ParticipantRole;
  text: string;
  isAnnouncement: boolean;
  createdAt: string;
}

export interface HostScreeningSummary {
  roomId: string;
  hostId: string;
  hostName: string;
  title: string;
  description: string;
  sourceType: SourceType;
  youtubeUrl?: string;
  youtubeVideoId?: string;
  localFileName?: string;
  localFileSizeLabel?: string;
  localMimeType?: string;
  visibility: RoomVisibility;
  status: RoomStatus;
  hasPassword: boolean;
  chatEnabled: boolean;
  maxParticipants: number;
  approvedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface RtcIceConfig {
  iceServers: RTCIceServer[];
  hasTurn: boolean;
  sfuConfigured: boolean;
}

export function extractYouTubeVideoId(url: string): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
      if (parsed.pathname === '/watch') {
        const id = parsed.searchParams.get('v');
        return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
      }
      const match = parsed.pathname.match(/^\/(embed|shorts|live|v)\/([a-zA-Z0-9_-]{11})/);
      if (match) {
        return match[2];
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}
