import type {
  ApprovalStatus,
  AuthorizedRoomState,
  ChatMessageDTO,
  LocalMediaMeta,
  PublicRoomInfo,
  RoomParticipantDTO,
  RoomVisibility,
  RtcIceConfig,
  SourceType,
} from '../shared/types';

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Request failed. Please try again.';
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchRtcConfig(): Promise<RtcIceConfig> {
  const res = await fetch('/api/rtc-config');
  return parseJson<RtcIceConfig>(res);
}

export async function createRoomApi(
  payload: {
    hostName: string;
    title: string;
    description: string;
    sourceType: SourceType;
    youtubeUrl?: string;
    localMediaMeta?: LocalMediaMeta;
    password?: string;
    visibility: RoomVisibility;
  },
  firebaseIdToken?: string | null,
): Promise<{ room: AuthorizedRoomState; hostToken: string; hostBound: boolean }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (firebaseIdToken) {
    headers.Authorization = `Bearer ${firebaseIdToken}`;
  }
  const res = await fetch('/api/rooms', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function fetchPublicRoomApi(roomId: string): Promise<{ room: PublicRoomInfo }> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/public`);
  return parseJson(res);
}

export async function resumeHostTokenApi(
  roomId: string,
  firebaseIdToken: string,
): Promise<{ hostToken: string }> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/host-resume`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${firebaseIdToken}` },
  });
  return parseJson(res);
}

export async function requestJoinRoomApi(
  roomId: string,
  payload: { username: string; password?: string; resumeToken?: string },
): Promise<{
  participantId: string;
  approvalStatus: ApprovalStatus;
  sessionToken: string;
  room: PublicRoomInfo;
}> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJson(res);
}

export async function fetchRoomStateApi(
  roomId: string,
  sessionToken: string,
): Promise<{
  approvalStatus: ApprovalStatus;
  room?: AuthorizedRoomState;
  publicRoom?: PublicRoomInfo;
  participants?: RoomParticipantDTO[];
  pending?: RoomParticipantDTO[];
  messages?: ChatMessageDTO[];
  localStreamActive?: boolean;
}> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/state`, {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  return parseJson(res);
}

export async function closeRoomApi(roomId: string, hostToken: string): Promise<void> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${hostToken}` },
  });
  await parseJson(res);
}
