import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Film, HardDrive, Lock, Users } from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import { BrandLogo } from './BrandLogo';
import { fetchPublicRoomApi, requestJoinRoomApi } from '../lib/api';
import type {
  AuthorizedRoomState,
  ChatMessageDTO,
  PublicRoomInfo,
} from '../shared/types';

interface JoinScreeningPageProps {
  initialRoomId?: string;
  onBackHome: () => void;
  onApproved: (
    room: AuthorizedRoomState,
    sessionToken: string,
    initialMessages: ChatMessageDTO[],
    localStreamActive: boolean,
  ) => void;
  onNavigateRoom: (roomId: string) => void;
}

function parseRoomIdInput(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    const match = url.pathname.match(/\/room\/([a-zA-Z0-9_-]+)/);
    if (match) return match[1];
  } catch {
    const match = trimmed.match(/\/room\/([a-zA-Z0-9_-]+)/);
    if (match) return match[1];
  }
  return trimmed.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function JoinScreeningPage({
  initialRoomId,
  onBackHome,
  onApproved,
  onNavigateRoom,
}: JoinScreeningPageProps) {
  const [roomCodeInput, setRoomCodeInput] = useState(initialRoomId || '');
  const [roomId, setRoomId] = useState(initialRoomId || '');
  const [publicRoom, setPublicRoom] = useState<PublicRoomInfo | null>(null);
  const [loadingRoom, setLoadingRoom] = useState(Boolean(initialRoomId));
  const [roomError, setRoomError] = useState('');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [joinError, setJoinError] = useState('');

  const [waitingState, setWaitingState] = useState<'IDLE' | 'PENDING' | 'REJECTED' | 'ENDED'>('IDLE');
  const [statusMessage, setStatusMessage] = useState('');
  const socketRef = useRef<Socket | null>(null);
  const sessionTokenRef = useRef<string>('');

  useEffect(() => {
    if (!initialRoomId) return;
    setRoomId(initialRoomId);
    setRoomCodeInput(initialRoomId);
  }, [initialRoomId]);

  useEffect(() => {
    if (!roomId) {
      setPublicRoom(null);
      setLoadingRoom(false);
      return;
    }
    let cancelled = false;
    setLoadingRoom(true);
    setRoomError('');
    fetchPublicRoomApi(roomId)
      .then((res) => {
        if (cancelled) return;
        setPublicRoom(res.room);
      })
      .catch((err) => {
        if (cancelled) return;
        setPublicRoom(null);
        setRoomError(err instanceof Error ? err.message : 'Screening room not found.');
      })
      .finally(() => {
        if (!cancelled) setLoadingRoom(false);
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  useEffect(() => {
    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    };
  }, []);

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseRoomIdInput(roomCodeInput);
    if (!parsed) {
      setRoomError('Please paste a valid screening invitation link or room ID.');
      return;
    }
    setRoomId(parsed);
    onNavigateRoom(parsed);
  };

  const handleJoinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!roomId || !publicRoom) return;
    setJoinError('');

    const cleanName = username.trim();
    if (!cleanName) {
      setJoinError('Please enter your display name.');
      return;
    }
    if (publicRoom.hasPassword && !password.trim()) {
      setJoinError('This room requires a password to request entry.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await requestJoinRoomApi(roomId, {
        username: cleanName,
        password: password.trim() || undefined,
      });
      sessionTokenRef.current = res.sessionToken;
      setPublicRoom(res.room);
      setWaitingState('PENDING');

      // Open isolated pending WebSocket channel to listen strictly for approval/rejection
      const socket = io({
        auth: { token: res.sessionToken },
        transports: ['websocket', 'polling'],
      });
      socketRef.current = socket;

      socket.on(
        'join:approved',
        (payload: {
          room: AuthorizedRoomState;
          messages: ChatMessageDTO[];
          localStreamActive: boolean;
        }) => {
          socket.disconnect();
          socketRef.current = null;
          onApproved(
            payload.room,
            sessionTokenRef.current,
            payload.messages || [],
            Boolean(payload.localStreamActive),
          );
        },
      );

      socket.on('join:rejected', (payload: { message?: string }) => {
        setWaitingState('REJECTED');
        setStatusMessage(
          payload?.message || 'Your request to join this screening was declined by the host.',
        );
        socket.disconnect();
        socketRef.current = null;
      });

      socket.on('room:ended', (payload: { reason?: string }) => {
        setWaitingState('ENDED');
        setStatusMessage(payload?.reason || 'This screening has ended.');
        socket.disconnect();
        socketRef.current = null;
      });

      socket.on('room:status-sync', (payload: { room?: PublicRoomInfo }) => {
        if (payload?.room) setPublicRoom(payload.room);
      });
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to send join request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#080808] text-white flex flex-col">
      <header className="border-b border-white/[0.07] bg-[#080808]/95">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-sm text-[#A0A0A0] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4" />
            Home
          </button>
          <BrandLogo compact onClick={onBackHome} />
          <div className="w-16" aria-hidden="true" />
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-14">
        <div className="w-full max-w-lg">
          {!roomId ? (
            <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-8 space-y-6">
              <div>
                <p className="text-xs tracking-[0.16em] text-[#D4AF37] uppercase mb-2">
                  Guest Entry
                </p>
                <h1 className="font-display text-3xl sm:text-4xl font-semibold text-white mb-2">
                  Join a Screening
                </h1>
                <p className="text-sm text-[#A0A0A0] leading-relaxed">
                  Paste your private invitation link or room code to enter the waiting foyer.
                </p>
              </div>
              <form onSubmit={handleLookupSubmit} className="space-y-4">
                <div>
                  <label htmlFor="invite-code" className="block text-xs text-[#A0A0A0] mb-1.5">
                    Invitation Link or Room ID
                  </label>
                  <input
                    id="invite-code"
                    type="text"
                    value={roomCodeInput}
                    onChange={(e) => setRoomCodeInput(e.target.value)}
                    placeholder="e.g., cs-abc123xyz or full invite URL"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none font-mono-tabular"
                  />
                </div>
                {roomError && <p className="text-xs text-[#E50914]">{roomError}</p>}
                <button
                  type="submit"
                  className="w-full py-3 text-sm font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer"
                >
                  Continue to Screening Room
                </button>
              </form>
            </div>
          ) : loadingRoom ? (
            <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-10 text-center space-y-4">
              <div className="flex items-center justify-center gap-1.5 h-8">
                <span className="w-1 h-5 bg-[#E50914] rounded-full waiting-bar" />
                <span
                  className="w-1 h-7 bg-[#D4AF37] rounded-full waiting-bar"
                  style={{ animationDelay: '0.2s' }}
                />
                <span
                  className="w-1 h-5 bg-[#E50914] rounded-full waiting-bar"
                  style={{ animationDelay: '0.4s' }}
                />
              </div>
              <p className="text-sm text-[#A0A0A0]">Checking screening room...</p>
            </div>
          ) : roomError || !publicRoom ? (
            <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-8 text-center space-y-5">
              <h1 className="font-display text-3xl font-semibold text-white">Room Unavailable</h1>
              <p className="text-sm text-[#A0A0A0]">
                {roomError || 'This screening invitation link is invalid or has expired.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setRoomId('');
                  setRoomCodeInput('');
                  setRoomError('');
                }}
                className="px-6 py-2.5 text-sm font-medium bg-white/[0.08] hover:bg-white/[0.14] text-white rounded-md transition-colors cursor-pointer"
              >
                Try Another Room Code
              </button>
            </div>
          ) : waitingState === 'PENDING' ? (
            <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-9 text-center space-y-6">
              <div className="flex items-center justify-center gap-2 h-10">
                <span className="w-1.5 h-5 bg-[#E50914] rounded-full waiting-bar" />
                <span
                  className="w-1.5 h-8 bg-[#D4AF37] rounded-full waiting-bar"
                  style={{ animationDelay: '0.25s' }}
                />
                <span
                  className="w-1.5 h-10 bg-[#E50914] rounded-full waiting-bar"
                  style={{ animationDelay: '0.5s' }}
                />
                <span
                  className="w-1.5 h-8 bg-[#D4AF37] rounded-full waiting-bar"
                  style={{ animationDelay: '0.75s' }}
                />
                <span
                  className="w-1.5 h-5 bg-[#E50914] rounded-full waiting-bar"
                  style={{ animationDelay: '1s' }}
                />
              </div>
              <div>
                <p className="text-xs tracking-[0.16em] text-[#D4AF37] uppercase mb-2">
                  Waiting Room · {publicRoom.title}
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white mb-3">
                  Your request has been sent. Please wait for the host&apos;s approval.
                </h1>
                <p className="text-sm text-[#A0A0A0]">
                  Requested as <span className="text-white font-medium">{username}</span>. You will
                  enter automatically the moment <span className="text-white">{publicRoom.hostName}</span>{' '}
                  admits you.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  socketRef.current?.disconnect();
                  socketRef.current = null;
                  setWaitingState('IDLE');
                }}
                className="text-xs text-[#A0A0A0] hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Cancel request
              </button>
            </div>
          ) : waitingState === 'REJECTED' || waitingState === 'ENDED' ? (
            <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-9 text-center space-y-5">
              <h1 className="font-display text-3xl font-semibold text-white">
                {waitingState === 'ENDED' ? 'Screening Ended' : 'Entry Declined'}
              </h1>
              <p className="text-sm text-[#A0A0A0]">{statusMessage}</p>
              <button
                type="button"
                onClick={onBackHome}
                className="px-6 py-2.5 text-sm font-medium bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer"
              >
                Return Home
              </button>
            </div>
          ) : (
            <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-8 space-y-6">
              <div className="pb-5 border-b border-white/[0.08]">
                <p className="text-xs text-[#D4AF37] mb-2 flex items-center gap-1.5">
                  {publicRoom.sourceType === 'local' ? (
                    <HardDrive className="w-3.5 h-3.5" />
                  ) : (
                    <Film className="w-3.5 h-3.5" />
                  )}
                  {publicRoom.sourceType === 'local' ? 'Local Media Screening' : 'YouTube Screening'}
                  <span aria-hidden="true">·</span>
                  <span className="text-[#A0A0A0]">Hosted by {publicRoom.hostName}</span>
                </p>
                <h1 className="font-display text-3xl font-semibold text-white leading-tight">
                  {publicRoom.title}
                </h1>
                {publicRoom.description && (
                  <p className="text-sm text-[#A0A0A0] mt-2 leading-relaxed">
                    {publicRoom.description}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#A0A0A0] mt-4">
                  <span className="inline-flex items-center gap-1.5 font-mono-tabular">
                    <Users className="w-3.5 h-3.5" />
                    {publicRoom.approvedCount}/{publicRoom.maxParticipants} seats filled
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{publicRoom.status}</span>
                  {publicRoom.hasPassword && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Lock className="w-3 h-3" /> Password required
                      </span>
                    </>
                  )}
                </div>
              </div>

              {publicRoom.status === 'ENDED' ? (
                <p className="text-sm text-[#E50914]">This screening has already ended.</p>
              ) : publicRoom.isFull ? (
                <div className="text-sm text-[#ffb4b8] bg-[#E50914]/15 border border-[#E50914]/40 rounded-md p-4">
                  This screening room has reached its maximum capacity.
                </div>
              ) : publicRoom.isLocked ? (
                <div className="text-sm text-[#D4AF37] bg-[#D4AF37]/10 border border-[#D4AF37]/30 rounded-md p-4">
                  This screening room is currently locked by the host and not accepting new join
                  requests.
                </div>
              ) : (
                <form onSubmit={handleJoinSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="guest-name" className="block text-xs text-[#A0A0A0] mb-1.5">
                      Display Name / Username *
                    </label>
                    <input
                      id="guest-name"
                      type="text"
                      maxLength={50}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="How should you appear in the room?"
                      className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>

                  {publicRoom.hasPassword && (
                    <div>
                      <label htmlFor="guest-password" className="block text-xs text-[#A0A0A0] mb-1.5">
                        Room Password *
                      </label>
                      <input
                        id="guest-password"
                        type="password"
                        maxLength={100}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter password provided by host"
                        className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                  )}

                  {joinError && <p className="text-xs text-[#E50914]">{joinError}</p>}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-3 text-sm font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {submitting ? 'Sending Request...' : 'Request to Join Screening'}
                  </button>
                  <p className="text-[11px] text-[#777] text-center">
                    Approval required before entering playback or group chat.
                  </p>
                </form>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
