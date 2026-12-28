import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  Maximize2,
  Megaphone,
  MessageSquare,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Send,
  Settings,
  Trash2,
  Unlock,
  UserMinus,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { io, type Socket } from 'socket.io-client';
import { BrandLogo } from './BrandLogo';
import { YouTubeSyncPlayer, type YouTubePlayerHandle } from './YouTubeSyncPlayer';
import {
  LocalMediaPlayer,
  type LocalPlayerHandle,
  type LocalStreamTelemetry,
} from './LocalMediaPlayer';
import {
  formatTimecode,
  type AuthorizedRoomState,
  type ChatMessageDTO,
  type LocalMediaMeta,
  type PlaybackState,
  type PublicRoomInfo,
  type RoomParticipantDTO,
  type RoomStatus,
} from '../shared/types';
import {
  archiveMessageToFirestore,
  archiveParticipantToFirestore,
  updateRoomInFirestore,
} from '../lib/firebase';
import { fetchRoomStateApi } from '../lib/api';

interface ScreeningRoomProps {
  initialRoom: AuthorizedRoomState;
  sessionToken: string;
  initialMessages?: ChatMessageDTO[];
  initialLocalStreamActive?: boolean;
  localFile?: File | null;
  localObjectUrl?: string | null;
  hostSignedIn: boolean;
  onLeave: () => void;
  onEnded: (reason: string, title: string) => void;
}

type SidebarTab = 'chat' | 'audience' | 'control';

export function ScreeningRoom({
  initialRoom,
  sessionToken,
  initialMessages = [],
  initialLocalStreamActive = false,
  localFile: initialLocalFile = null,
  localObjectUrl: initialLocalObjectUrl = null,
  hostSignedIn,
  onLeave,
  onEnded,
}: ScreeningRoomProps) {
  const isHost = initialRoom.role === 'HOST';

  const [room, setRoom] = useState<AuthorizedRoomState>(initialRoom);
  const [participants, setParticipants] = useState<RoomParticipantDTO[]>([]);
  const [pending, setPending] = useState<RoomParticipantDTO[]>([]);
  const [messages, setMessages] = useState<ChatMessageDTO[]>(initialMessages);
  const [socketConnected, setSocketConnected] = useState(false);
  const [localStreamActive, setLocalStreamActive] = useState(initialLocalStreamActive);

  const [localObjectUrl, setLocalObjectUrl] = useState<string | null>(initialLocalObjectUrl);
  const [, setLocalFile] = useState<File | null>(initialLocalFile);

  const [playback, setPlayback] = useState<PlaybackState>(initialRoom.playback);
  const [currentTime, setCurrentTime] = useState(initialRoom.playback.currentTimestamp || 0);
  const [duration, setDuration] = useState(initialRoom.playback.duration || initialRoom.localMediaMeta?.durationSec || 0);
  const [volume, setVolume] = useState(0.85);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [activeTab, setActiveTab] = useState<SidebarTab>(isHost ? 'control' : 'chat');
  const [chatInput, setChatInput] = useState('');
  const [asAnnouncement, setAsAnnouncement] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [graceCountdownSec, setGraceCountdownSec] = useState<number | null>(null);

  const [telemetry, setTelemetry] = useState<LocalStreamTelemetry>({
    activePeers: 0,
    uploadMbps: 0,
    connectionState: 'Ready',
    hasTurn: false,
    sfuConfigured: false,
    captureSupported: true,
  });

  const stageRef = useRef<HTMLDivElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const ytRef = useRef<YouTubePlayerHandle>(null);
  const localRef = useRef<LocalPlayerHandle>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  // Revoke local object URL only on room exit
  useEffect(() => {
    return () => {
      if (localObjectUrl) {
        URL.revokeObjectURL(localObjectUrl);
      }
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Initial state hydration
  useEffect(() => {
    fetchRoomStateApi(initialRoom.roomId, sessionToken)
      .then((res) => {
        if (res.room) setRoom(res.room);
        if (res.participants) setParticipants(res.participants);
        if (res.pending) setPending(res.pending);
        if (res.messages) setMessages(res.messages);
        if (typeof res.localStreamActive === 'boolean') setLocalStreamActive(res.localStreamActive);
      })
      .catch(() => {
        // Live socket will populate state shortly
      });
  }, [initialRoom.roomId, sessionToken]);

  // Connect Socket.IO with authenticated session token
  useEffect(() => {
    const socket = io({
      auth: { token: sessionToken },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 12,
      reconnectionDelay: 1000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    socket.on(
      'room:roster',
      (payload: { participants: RoomParticipantDTO[]; room: PublicRoomInfo }) => {
        setParticipants(payload.participants);
        setRoom((prev) => ({ ...prev, ...payload.room }));
      },
    );

    socket.on(
      'room:pending',
      (payload: { pending: RoomParticipantDTO[]; room: PublicRoomInfo }) => {
        setPending((prev) => {
          if (payload.pending.length > prev.length) {
            const newest = payload.pending[payload.pending.length - 1];
            showToast(`${newest.username} requested to join the screening.`);
          }
          return payload.pending;
        });
        setRoom((prev) => ({ ...prev, ...payload.room }));
      },
    );

    socket.on('room:updated', (payload: { room: PublicRoomInfo }) => {
      setRoom((prev) => ({ ...prev, ...payload.room }));
    });

    socket.on('room:status-sync', (payload: { room: PublicRoomInfo; localStreamActive?: boolean }) => {
      setRoom((prev) => ({ ...prev, ...payload.room }));
      if (typeof payload.localStreamActive === 'boolean') {
        setLocalStreamActive(payload.localStreamActive);
      }
    });

    socket.on('playback:state', (payload: { playback: PlaybackState }) => {
      setPlayback(payload.playback);
      setCurrentTime(payload.playback.currentTimestamp);
      if (payload.playback.duration) setDuration(payload.playback.duration);
    });

    socket.on('playback:sync', (payload: { playback: PlaybackState }) => {
      setPlayback(payload.playback);
    });

    socket.on('chat:message', (msg: ChatMessageDTO) => {
      setMessages((prev) => {
        if (prev.some((existing) => existing.id === msg.id)) return prev;
        return [...prev, msg];
      });
      if (isHost && hostSignedIn && msg.participantId !== 'system') {
        void archiveMessageToFirestore(initialRoom.roomId, msg);
      }
    });

    socket.on('chat:deleted', ({ messageId }: { messageId: string }) => {
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
    });

    socket.on(
      'local-media:status',
      (payload: { active: boolean; meta?: LocalMediaMeta | null }) => {
        setLocalStreamActive(payload.active);
        if (payload.meta) {
          setRoom((prev) => ({ ...prev, localMediaMeta: payload.meta }));
        }
      },
    );

    socket.on('host:disconnected', (payload: { graceEndsAt: number; message: string }) => {
      setRoom((prev) => ({ ...prev, hostConnected: false, hostGraceEndsAt: payload.graceEndsAt }));
      showToast(payload.message);
    });

    socket.on('host:reconnected', () => {
      setRoom((prev) => ({ ...prev, hostConnected: true, hostGraceEndsAt: null }));
      setGraceCountdownSec(null);
      showToast('Host reconnected. Ready to resume screening.');
    });

    socket.on('room:notice', (payload: { message: string }) => {
      showToast(payload.message);
    });

    socket.on('room:error', (payload: { message: string }) => {
      showToast(payload.message);
    });

    socket.on('join:removed', (payload: { message: string }) => {
      socket.disconnect();
      onEnded(payload.message, room.title);
    });

    socket.on('room:ended', (payload: { reason: string }) => {
      socket.disconnect();
      onEnded(payload.reason, room.title);
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionToken, isHost, initialRoom.roomId, hostSignedIn]);

  // Host periodic playback drift-correction heartbeat (every 4s)
  useEffect(() => {
    if (!isHost) return;
    const id = window.setInterval(() => {
      const sock = socketRef.current;
      if (!sock || !sock.connected) return;
      const t =
        room.sourceType === 'youtube'
          ? ytRef.current?.getCurrentTime() || 0
          : localRef.current?.getCurrentTime() || 0;
      const d =
        room.sourceType === 'youtube'
          ? ytRef.current?.getDuration() || 0
          : localRef.current?.getDuration() || duration;
      sock.emit('host:playback-heartbeat', {
        isPlaying: playback.isPlaying,
        currentTimestamp: t,
        duration: d,
      });
    }, 4000);
    return () => window.clearInterval(id);
  }, [isHost, room.sourceType, playback.isPlaying, duration]);

  // Persist key room state transitions to Firestore when host is signed in
  useEffect(() => {
    if (!isHost || !hostSignedIn) return;
    const timer = window.setTimeout(() => {
      void updateRoomInFirestore(room.roomId, {
        status: room.status,
        approvedCount: room.approvedCount,
        chatEnabled: room.chatEnabled,
        hasPassword: room.hasPassword,
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isHost, hostSignedIn, room.roomId, room.status, room.approvedCount, room.chatEnabled, room.hasPassword]);

  // Host disconnect grace countdown timer
  useEffect(() => {
    if (room.hostConnected || !room.hostGraceEndsAt) {
      setGraceCountdownSec(null);
      return;
    }
    const update = () => {
      const remaining = Math.max(0, Math.ceil((room.hostGraceEndsAt! - Date.now()) / 1000));
      setGraceCountdownSec(remaining);
    };
    update();
    const id = window.setInterval(update, 1000);
    return () => window.clearInterval(id);
  }, [room.hostConnected, room.hostGraceEndsAt]);

  // Auto-scroll chat on new messages
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Track fullscreen changes
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Host playback actions
  const emitPlayback = useCallback(
    (isPlaying: boolean, targetTime?: number, dur?: number) => {
      if (!isHost || !socketRef.current) return;
      const t =
        typeof targetTime === 'number'
          ? targetTime
          : room.sourceType === 'youtube'
            ? ytRef.current?.getCurrentTime() || currentTime
            : localRef.current?.getCurrentTime() || currentTime;
      const d = dur ?? duration;
      socketRef.current.emit('host:playback-control', {
        isPlaying,
        currentTimestamp: Math.max(0, t),
        duration: d,
      });
    },
    [isHost, room.sourceType, currentTime, duration],
  );

  const handleTogglePlay = () => {
    if (!isHost) return;
    const nextPlaying = !playback.isPlaying;
    if (room.sourceType === 'youtube') {
      if (nextPlaying) ytRef.current?.play();
      else ytRef.current?.pause();
    } else {
      if (nextPlaying) localRef.current?.play();
      else localRef.current?.pause();
    }
    emitPlayback(nextPlaying);
  };

  const handleSeek = (seconds: number) => {
    if (!isHost) return;
    const clamped = Math.max(0, duration > 0 ? Math.min(duration, seconds) : seconds);
    if (room.sourceType === 'youtube') ytRef.current?.seekTo(clamped);
    else localRef.current?.seekTo(clamped);
    setCurrentTime(clamped);
    emitPlayback(playback.isPlaying, clamped);
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && stageRef.current) {
        await stageRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // ignore if blocked by iframe policy
    }
  };

  const handleCopyInvite = async () => {
    const inviteUrl = `${window.location.origin}/room/${room.roomId}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedInvite(true);
      showToast('Invitation link copied to clipboard.');
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      showToast(inviteUrl);
    }
  };

  const handleSendChat = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed || !socketRef.current) return;
    socketRef.current.emit('chat:send', {
      text: trimmed,
      isAnnouncement: isHost && asAnnouncement,
    });
    setChatInput('');
    setAsAnnouncement(false);
  };

  const handleApprove = (p: RoomParticipantDTO) => {
    socketRef.current?.emit('host:approve', { participantId: p.id });
    if (hostSignedIn) {
      void archiveParticipantToFirestore(room.roomId, {
        id: p.id,
        username: p.username,
        role: p.role,
        approvalStatus: 'APPROVED',
      });
    }
  };

  const handleReject = (p: RoomParticipantDTO) => {
    socketRef.current?.emit('host:reject', { participantId: p.id });
    if (hostSignedIn) {
      void archiveParticipantToFirestore(room.roomId, {
        id: p.id,
        username: p.username,
        role: p.role,
        approvalStatus: 'REJECTED',
      });
    }
  };

  const handleRemoveParticipant = (p: RoomParticipantDTO) => {
    socketRef.current?.emit('host:remove', { participantId: p.id });
    if (hostSignedIn) {
      void archiveParticipantToFirestore(room.roomId, {
        id: p.id,
        username: p.username,
        role: p.role,
        approvalStatus: 'REMOVED',
      });
    }
  };

  const handleSetStatus = (nextStatus: RoomStatus) => {
    socketRef.current?.emit('host:set-status', { status: nextStatus });
  };

  const handleToggleChat = () => {
    socketRef.current?.emit('host:toggle-chat', { enabled: !room.chatEnabled });
  };

  const handleUpdatePassword = (e: FormEvent) => {
    e.preventDefault();
    socketRef.current?.emit('host:change-password', { password: newPassword.trim() || null });
    setNewPassword('');
  };

  const handleEndRoom = () => {
    if (hostSignedIn) {
      void updateRoomInFirestore(room.roomId, { status: 'ENDED' });
    }
    socketRef.current?.emit('host:end-room');
  };

  const availableSeats = Math.max(0, room.maxParticipants - room.approvedCount);

  return (
    <div className="h-screen bg-[#080808] text-white flex flex-col overflow-hidden">
      {/* Screening Room Top Bar */}
      <header className="h-14 shrink-0 px-4 sm:px-6 border-b border-white/[0.08] bg-[#0B0B0B] flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <BrandLogo compact onClick={onLeave} />
          <span className="h-4 w-px bg-white/15 hidden sm:block shrink-0" aria-hidden="true" />
          <div className="min-w-0 hidden sm:block">
            <h1 className="text-sm font-semibold text-white truncate max-w-[260px] lg:max-w-[380px]">
              {room.title}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-3 sm:gap-5 text-xs shrink-0">
          {room.status === 'LIVE' && (
            <span className="inline-flex items-center gap-1.5 font-medium text-white tracking-wide whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-[#E50914] animate-pulse" aria-hidden="true" />
              <span className="hidden md:inline">LIVE SCREENING</span>
              <span className="md:hidden">LIVE</span>
            </span>
          )}
          {room.status === 'LOCKED' && (
            <span className="inline-flex items-center gap-1 text-[#D4AF37] whitespace-nowrap">
              <Lock className="w-3.5 h-3.5" />
              Locked
            </span>
          )}

          <span className="font-mono-tabular text-[#D0D0D0] inline-flex items-center gap-1.5 whitespace-nowrap">
            <Users className="w-3.5 h-3.5 text-[#A0A0A0]" />
            {room.approvedCount}/{room.maxParticipants}
          </span>

          <span
            className={`hidden sm:inline-flex items-center gap-1 text-[11px] whitespace-nowrap ${
              socketConnected ? 'text-[#A0A0A0]' : 'text-[#E50914]'
            }`}
            title={socketConnected ? 'Real-time sync connected' : 'Reconnecting'}
          >
            {socketConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {socketConnected ? 'Synced' : 'Reconnecting'}
          </span>

          {isHost && (
            <button
              type="button"
              onClick={() => setActiveTab('control')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'control'
                  ? 'border-[#D4AF37] text-[#D4AF37] bg-[#D4AF37]/10'
                  : 'border-white/10 text-[#A0A0A0] hover:text-white'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Controls</span>
              {pending.length > 0 && (
                <span className="font-mono-tabular text-[#E50914]">({pending.length})</span>
              )}
            </button>
          )}
        </div>
      </header>

      {/* Main Layout: Cinema Stage + Right Sidebar */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* LEFT / CENTER: Cinema Stage & Bottom Controls */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-black">
          <div
            ref={stageRef}
            className="flex-1 relative flex items-center justify-center p-2 sm:p-5 bg-black min-h-[240px] overflow-hidden"
          >
            <div className="w-full max-w-5xl aspect-video bg-black relative rounded-sm overflow-hidden border border-white/[0.06] cinema-screen-glow">
              {room.sourceType === 'youtube' && room.youtubeVideoId ? (
                <YouTubeSyncPlayer
                  ref={ytRef}
                  videoId={room.youtubeVideoId}
                  isHost={isHost}
                  playback={playback}
                  volume={volume}
                  muted={muted}
                  onHostAction={(isPlaying, t, d) => emitPlayback(isPlaying, t, d)}
                  onTimeUpdate={(t, d) => {
                    setCurrentTime(t);
                    if (d > 0) setDuration(d);
                  }}
                />
              ) : (
                <LocalMediaPlayer
                  ref={localRef}
                  isHost={isHost}
                  socket={socketRef.current}
                  localObjectUrl={localObjectUrl}
                  localMeta={room.localMediaMeta || null}
                  playback={playback}
                  volume={volume}
                  muted={muted}
                  streamActiveFromHost={localStreamActive}
                  hostConnected={room.hostConnected}
                  onHostAction={(isPlaying, t, d) => emitPlayback(isPlaying, t, d)}
                  onTimeUpdate={(t, d) => {
                    setCurrentTime(t);
                    if (d > 0) setDuration(d);
                  }}
                  onTelemetry={setTelemetry}
                  onReplaceLocalFile={(file, url, meta) => {
                    setLocalFile(file);
                    setLocalObjectUrl(url);
                    setRoom((prev) => ({ ...prev, localMediaMeta: meta }));
                  }}
                />
              )}
            </div>

            {/* Toast Notification */}
            {toast && (
              <div className="absolute top-4 right-4 z-30 bg-[#191919]/95 border border-[#D4AF37]/40 text-white text-xs px-4 py-2.5 rounded-md shadow-xl max-w-sm">
                {toast}
              </div>
            )}

            {/* Host Disconnect Grace Banner */}
            {!room.hostConnected && !isHost && (
              <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 bg-[#191919]/95 border border-[#E50914]/60 text-white text-xs px-4 py-2 rounded-md whitespace-nowrap">
                Host disconnected · Playback paused
                {graceCountdownSec !== null ? ` · Closing in ${graceCountdownSec}s` : ''}
              </div>
            )}
          </div>

          {/* Bottom Cinema Transport Controls */}
          <div className="shrink-0 bg-[#0B0B0B] border-t border-white/[0.08] px-4 sm:px-6 py-3 space-y-2.5">
            {/* Timeline Scrubber */}
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular text-[11px] text-[#A0A0A0] w-14 text-right shrink-0">
                {formatTimecode(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(1, duration)}
                step={0.5}
                value={Math.min(currentTime, Math.max(1, duration))}
                disabled={!isHost || duration <= 0}
                onChange={(e) => handleSeek(Number(e.target.value))}
                aria-label={isHost ? 'Seek screening playback' : 'Synchronized playback position'}
                className="cinema-range flex-1"
                style={{
                  background: `linear-gradient(to right, #E50914 ${
                    duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0
                  }%, #2a2a2a ${
                    duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0
                  }%)`,
                }}
              />
              <span className="font-mono-tabular text-[11px] text-[#A0A0A0] w-14 shrink-0">
                {formatTimecode(duration)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 sm:gap-3">
                {isHost ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleSeek(currentTime - 10)}
                      aria-label="Seek back 10 seconds"
                      className="p-2 text-[#A0A0A0] hover:text-white transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      aria-label={playback.isPlaying ? 'Pause for everyone' : 'Play for everyone'}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {playback.isPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5 fill-current" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Play
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSeek(currentTime + 10)}
                      aria-label="Seek forward 10 seconds"
                      className="p-2 text-[#A0A0A0] hover:text-white transition-colors cursor-pointer"
                    >
                      <RotateCw className="w-4 h-4" />
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-[#A0A0A0] whitespace-nowrap">
                    {playback.isPlaying ? 'Playing · Host controlled' : 'Paused by host'}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-3">
                <div className="hidden sm:flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    aria-label={muted ? 'Unmute' : 'Mute'}
                    className="p-1.5 text-[#A0A0A0] hover:text-white cursor-pointer"
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setVolume(v);
                      if (v > 0 && muted) setMuted(false);
                    }}
                    aria-label="Volume"
                    className="cinema-range w-20"
                    style={{
                      background: `linear-gradient(to right, #FFFFFF ${(muted ? 0 : volume) * 100}%, #2a2a2a ${(muted ? 0 : volume) * 100}%)`,
                    }}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  aria-label="Toggle fullscreen"
                  className="p-1.5 text-[#A0A0A0] hover:text-white cursor-pointer"
                >
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={isHost ? () => setConfirmEnd(true) : onLeave}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#A0A0A0] hover:text-white border border-white/10 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  {isHost ? 'End' : 'Leave'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT SIDEBAR: Chat, Audience & Host Control Dashboard */}
        <aside className="w-full lg:w-[360px] xl:w-[390px] h-[42vh] lg:h-auto shrink-0 border-t lg:border-t-0 lg:border-l border-white/[0.08] bg-[#121212] flex flex-col min-h-0">
          {/* Sidebar Segmented Tabs */}
          <div className="flex items-center border-b border-white/[0.08] shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`flex-1 py-3 text-xs font-medium inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'chat'
                  ? 'border-[#E50914] text-white'
                  : 'border-transparent text-[#A0A0A0] hover:text-white'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Chat
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('audience')}
              className={`flex-1 py-3 text-xs font-medium inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'audience'
                  ? 'border-[#E50914] text-white'
                  : 'border-transparent text-[#A0A0A0] hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Audience ({room.approvedCount})
            </button>
            {isHost && (
              <button
                type="button"
                onClick={() => setActiveTab('control')}
                className={`flex-1 py-3 text-xs font-medium inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'control'
                    ? 'border-[#D4AF37] text-[#D4AF37]'
                    : 'border-transparent text-[#A0A0A0] hover:text-white'
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
                Host{pending.length > 0 ? ` (${pending.length})` : ''}
              </button>
            )}
          </div>

          {/* CHAT TAB */}
          {activeTab === 'chat' && (
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
                {messages.length === 0 ? (
                  <p className="text-xs text-[#777] text-center py-8">
                    No messages yet. Say hello to the room.
                  </p>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`group text-xs leading-relaxed ${
                        msg.isAnnouncement
                          ? 'bg-[#D4AF37]/10 border border-[#D4AF37]/30 rounded-md p-3'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {msg.isAnnouncement && (
                            <Megaphone className="w-3 h-3 text-[#D4AF37] shrink-0" />
                          )}
                          <span
                            className={`font-semibold truncate ${
                              msg.senderRole === 'HOST' ? 'text-[#D4AF37]' : 'text-white'
                            }`}
                          >
                            {msg.senderName}
                          </span>
                          {msg.senderRole === 'HOST' && msg.participantId !== 'system' && (
                            <span className="text-[10px] text-[#A0A0A0]">Host</span>
                          )}
                          <span className="font-mono-tabular text-[10px] text-[#666]">
                            {new Date(msg.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        {isHost && (
                          <button
                            type="button"
                            onClick={() =>
                              socketRef.current?.emit('host:delete-message', { messageId: msg.id })
                            }
                            aria-label="Delete message"
                            className="opacity-0 group-hover:opacity-100 text-[#666] hover:text-[#E50914] transition-opacity cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <p className="text-[#E0E0E0] break-words">{msg.text}</p>
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>

              <form
                onSubmit={handleSendChat}
                className="shrink-0 p-3 border-t border-white/[0.08] bg-[#0F0F0F] space-y-2"
              >
                {!room.chatEnabled && !isHost ? (
                  <p className="text-xs text-[#A0A0A0] text-center py-2">
                    Chat is currently paused by the host.
                  </p>
                ) : (
                  <>
                    {isHost && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[#A0A0A0] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={asAnnouncement}
                          onChange={(e) => setAsAnnouncement(e.target.checked)}
                          className="accent-[#D4AF37]"
                        />
                        Post as host announcement
                      </label>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={500}
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        placeholder={
                          room.chatEnabled
                            ? 'Write a message...'
                            : 'Chat muted — post host announcement...'
                        }
                        className="flex-1 min-w-0 px-3 py-2 text-xs bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!chatInput.trim()}
                        aria-label="Send message"
                        className="p-2 bg-[#E50914] hover:bg-[#f40612] disabled:opacity-40 text-white rounded-md transition-colors cursor-pointer shrink-0"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                  </>
                )}
              </form>
            </div>
          )}

          {/* AUDIENCE TAB */}
          {activeTab === 'audience' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="flex items-center justify-between text-xs text-[#A0A0A0] pb-3 border-b border-white/[0.08]">
                <span className="font-mono-tabular">
                  {room.approvedCount} / {room.maxParticipants} guests approved
                </span>
                <span className="font-mono-tabular">{availableSeats} seats left</span>
              </div>

              <ul className="divide-y divide-white/[0.06]">
                {participants.map((p) => (
                  <li key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          p.connected ? 'bg-[#D4AF37]' : 'bg-[#555]'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-white truncate">{p.username}</p>
                        <p className="text-[11px] text-[#777]">
                          {p.role === 'HOST' ? 'Host' : p.connected ? 'Watching' : 'Reconnecting'}
                        </p>
                      </div>
                    </div>
                    {isHost && p.role === 'PARTICIPANT' && (
                      <button
                        type="button"
                        onClick={() => handleRemoveParticipant(p)}
                        title="Remove participant"
                        aria-label={`Remove ${p.username}`}
                        className="p-1.5 text-[#777] hover:text-[#E50914] transition-colors cursor-pointer"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* HOST CONTROL DASHBOARD TAB */}
          {activeTab === 'control' && isHost && (
            <div className="flex-1 overflow-y-auto p-4 space-y-6 text-xs">
              {/* Invite Link */}
              <div className="space-y-2">
                <p className="uppercase tracking-[0.14em] text-[#A0A0A0] text-[10px]">
                  Invitation Link
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 min-w-0 truncate px-2.5 py-2 bg-[#191919] border border-white/10 rounded text-[11px] text-[#D0D0D0] font-mono-tabular">
                    {window.location.origin}/room/{room.roomId}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite()}
                    className="inline-flex items-center gap-1 px-3 py-2 bg-[#E50914] hover:bg-[#f40612] text-white rounded text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedInvite ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>

              {/* Pending Approval Queue */}
              <div className="space-y-2.5 pt-4 border-t border-white/[0.08]">
                <div className="flex items-center justify-between">
                  <p className="uppercase tracking-[0.14em] text-[#A0A0A0] text-[10px]">
                    Pending Join Requests
                  </p>
                  <span className="font-mono-tabular text-[#D4AF37]">{pending.length}</span>
                </div>

                {pending.length === 0 ? (
                  <p className="text-[#777] py-2">No guests waiting for approval right now.</p>
                ) : (
                  <ul className="space-y-2">
                    {pending.map((p) => (
                      <li
                        key={p.id}
                        className="bg-[#191919] border border-white/10 rounded-md p-3 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-white truncate">{p.username}</p>
                          <p className="text-[10px] text-[#777]">Waiting in foyer</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleApprove(p)}
                            disabled={room.isFull}
                            className="px-2.5 py-1.5 bg-[#D4AF37] hover:bg-[#e5c24f] disabled:opacity-40 text-[#080808] font-semibold rounded text-[11px] cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReject(p)}
                            className="px-2.5 py-1.5 bg-white/[0.08] hover:bg-[#E50914]/30 text-white rounded text-[11px] cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Room Status & Chat Controls */}
              <div className="space-y-3 pt-4 border-t border-white/[0.08]">
                <p className="uppercase tracking-[0.14em] text-[#A0A0A0] text-[10px]">
                  Room Controls
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSetStatus(room.status === 'LOCKED' ? 'LIVE' : 'LOCKED')}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-[#191919] hover:bg-white/10 border border-white/10 rounded-md text-white cursor-pointer"
                  >
                    {room.status === 'LOCKED' ? (
                      <>
                        <Unlock className="w-3.5 h-3.5 text-[#D4AF37]" /> Unlock Room
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5 text-[#D4AF37]" /> Lock Room
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleChat}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-[#191919] hover:bg-white/10 border border-white/10 rounded-md text-white cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    {room.chatEnabled ? 'Disable Chat' : 'Enable Chat'}
                  </button>
                </div>

                <form onSubmit={handleUpdatePassword} className="space-y-2 pt-1">
                  <label htmlFor="change-pw" className="block text-[11px] text-[#A0A0A0]">
                    {room.hasPassword ? 'Change or clear room password' : 'Set a room password'}
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <KeyRound className="w-3.5 h-3.5 text-[#666] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="change-pw"
                        type="password"
                        maxLength={100}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={room.hasPassword ? 'Blank removes password' : 'New password'}
                        className="w-full pl-8 pr-2.5 py-1.5 bg-[#191919] border border-white/10 rounded text-xs text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white rounded text-xs font-medium cursor-pointer whitespace-nowrap"
                    >
                      Save
                    </button>
                  </div>
                </form>
              </div>

              {/* Local Media Real-Time WebRTC Telemetry */}
              {room.sourceType === 'local' && (
                <div className="space-y-2.5 pt-4 border-t border-white/[0.08]">
                  <p className="uppercase tracking-[0.14em] text-[#A0A0A0] text-[10px]">
                    Local Stream Health
                  </p>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <p className="text-[#777]">Connected peers</p>
                      <p className="font-mono-tabular text-white font-medium">
                        {telemetry.activePeers}
                      </p>
                    </div>
                    <div>
                      <p className="text-[#777]">Upload bitrate</p>
                      <p className="font-mono-tabular text-white font-medium">
                        {telemetry.uploadMbps.toFixed(2)} Mbps
                      </p>
                    </div>
                    <div>
                      <p className="text-[#777]">Stream status</p>
                      <p className="text-white font-medium">{telemetry.connectionState}</p>
                    </div>
                    <div>
                      <p className="text-[#777]">TURN / SFU</p>
                      <p className="text-white font-medium">
                        {telemetry.sfuConfigured
                          ? 'SFU Ready'
                          : telemetry.hasTurn
                            ? 'TURN Active'
                            : 'STUN Direct'}
                      </p>
                    </div>
                  </div>
                  {room.localMediaMeta && (
                    <p className="text-[11px] text-[#777] truncate">
                      {room.localMediaMeta.fileName} · {room.localMediaMeta.sizeLabel}
                    </p>
                  )}
                </div>
              )}

              {/* End Screening */}
              <div className="pt-4 border-t border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setConfirmEnd(true)}
                  className="w-full py-2.5 text-xs font-semibold bg-[#E50914]/15 hover:bg-[#E50914] border border-[#E50914]/40 text-white rounded-md transition-colors cursor-pointer"
                >
                  Close Screening Room
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Confirm Close Screening Modal */}
      {confirmEnd && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-[#121212] border border-white/10 rounded-lg max-w-md w-full p-6 relative space-y-5">
            <button
              type="button"
              onClick={() => setConfirmEnd(false)}
              aria-label="Cancel"
              className="absolute top-4 right-4 text-[#A0A0A0] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            <div>
              <h2 className="font-display text-2xl font-semibold text-white mb-2">
                End This Screening?
              </h2>
              <p className="text-sm text-[#A0A0A0] leading-relaxed">
                All connected guests will be disconnected immediately and the invitation link will
                be closed.
              </p>
            </div>
            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmEnd(false)}
                className="px-4 py-2 text-xs font-medium text-[#A0A0A0] hover:text-white cursor-pointer"
              >
                Keep Screening
              </button>
              <button
                type="button"
                onClick={handleEndRoom}
                className="px-5 py-2 text-xs font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md cursor-pointer"
              >
                End for Everyone
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
