import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Film,
  HardDrive,
  Lock,
  LogOut,
  Play,
  Trash2,
  Upload,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { BrandLogo } from './BrandLogo';
import {
  extractYouTubeVideoId,
  formatBytes,
  formatTimecode,
  type AuthorizedRoomState,
  type HostScreeningSummary,
  type LocalMediaMeta,
  type RoomVisibility,
  type SourceType,
} from '../shared/types';
import { createRoomApi } from '../lib/api';
import {
  deleteRoomFromFirestore,
  fetchHostRoomsFromFirestore,
  persistRoomToFirestore,
  signInHostWithGoogle,
  signOutHost,
} from '../lib/firebase';

interface HostSetupPageProps {
  user: User | null;
  authReady: boolean;
  onBackHome: () => void;
  onRoomCreated: (
    room: AuthorizedRoomState,
    hostToken: string,
    localFile: File | null,
    localObjectUrl: string | null,
  ) => void;
}

const MIME_MAP: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  ogg: 'video/ogg',
  ogv: 'video/ogg',
  avi: 'video/x-msvideo',
};

export function HostSetupPage({ user, authReady, onBackHome, onRoomCreated }: HostSetupPageProps) {
  const [hostName, setHostName] = useState(user?.displayName || '');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [sourceType, setSourceType] = useState<SourceType>('youtube');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [password, setPassword] = useState('');
  const [visibility, setVisibility] = useState<RoomVisibility>('invite_only');

  const [localFile, setLocalFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [localMeta, setLocalMeta] = useState<LocalMediaMeta | null>(null);
  const [localWarningAccepted, setLocalWarningAccepted] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [mediaInspecting, setMediaInspecting] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [submitting, setSubmitting] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState('');

  const [history, setHistory] = useState<HostScreeningSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  const youtubeVideoId = extractYouTubeVideoId(youtubeUrl);

  useEffect(() => {
    if (user?.displayName && !hostName) {
      setHostName(user.displayName);
    }
  }, [user, hostName]);

  const loadHistory = useCallback(async () => {
    if (!user) {
      setHistory([]);
      return;
    }
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const items = await fetchHostRoomsFromFirestore();
      setHistory(items);
    } catch {
      setHistoryError('Could not load saved screening history right now.');
    } finally {
      setHistoryLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (authReady && user) {
      void loadHistory();
    }
  }, [authReady, user, loadHistory]);

  // Revoke preview URL if user swaps files or unmounts without launching screening
  const handedOffRef = useRef(false);
  useEffect(() => {
    return () => {
      if (localPreviewUrl && !handedOffRef.current) {
        URL.revokeObjectURL(localPreviewUrl);
      }
    };
  }, [localPreviewUrl]);

  const inspectLocalFile = (file: File) => {
    setMediaError('');
    setLocalWarningAccepted(false);
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const inferredMime = file.type || MIME_MAP[ext] || '';
    const probeVideo = document.createElement('video');
    const canPlayBasic = inferredMime ? probeVideo.canPlayType(inferredMime) : '';

    // Progressive object URL — never reads entire 20 GB+ file into RAM
    const objectUrl = URL.createObjectURL(file);
    setLocalFile(file);
    setLocalPreviewUrl(objectUrl);
    setMediaInspecting(true);

    const baseMeta: LocalMediaMeta = {
      fileName: file.name,
      sizeBytes: file.size,
      sizeLabel: formatBytes(file.size),
      mimeType: inferredMime || 'video/unknown',
      extension: ext ? ext.toUpperCase() : 'VIDEO',
      codecSupported: canPlayBasic === 'probably' || canPlayBasic === 'maybe',
      compatibilityNote:
        canPlayBasic === 'probably'
          ? 'Format is natively supported by this browser.'
          : canPlayBasic === 'maybe'
            ? 'Container may play if encoded with H.264/AAC or VP8/VP9/Opus. Verifying metadata...'
            : ext === 'mkv'
              ? 'MKV playback depends on your browser codecs (H.264/VP9). Transcode to MP4 (H.264 + AAC) if preview fails.'
              : 'This format may require browser-compatible codecs (MP4 H.264/AAC or WebM VP9/Opus).',
    };
    setLocalMeta(baseMeta);

    const tester = document.createElement('video');
    tester.preload = 'metadata';
    tester.muted = true;
    const cleanup = () => {
      tester.removeAttribute('src');
      tester.load();
      setMediaInspecting(false);
    };

    tester.onloadedmetadata = () => {
      const durationSec = Number.isFinite(tester.duration) ? tester.duration : undefined;
      const estimatedBitrateMbps =
        durationSec && durationSec > 0
          ? Number(((file.size * 8) / durationSec / 1_000_000).toFixed(2))
          : undefined;
      setLocalMeta({
        ...baseMeta,
        durationSec,
        width: tester.videoWidth || undefined,
        height: tester.videoHeight || undefined,
        estimatedBitrateMbps,
        codecSupported: true,
        compatibilityNote:
          tester.videoWidth > 0
            ? `Verified playable in this browser (${tester.videoWidth}×${tester.videoHeight}). Progressive streaming ready.`
            : 'Audio stream detected without video track. Verify your file contains a supported video codec.',
      });
      cleanup();
    };

    tester.onerror = () => {
      setMediaError(
        `Your browser could not decode "${file.name}". For universal screening compatibility, convert to MP4 (H.264 video + AAC audio) or WebM (VP9/Opus), or route through a media transcoding workflow.`,
      );
      setLocalMeta({
        ...baseMeta,
        codecSupported: false,
        compatibilityNote:
          'Direct browser decode failed. Optional transcoding to MP4 (H.264/AAC) or WebM is recommended.',
      });
      cleanup();
    };

    tester.src = objectUrl;
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      inspectLocalFile(file);
    }
  };

  const handleSignIn = async () => {
    setAuthBusy(true);
    setError('');
    try {
      const signedIn = await signInHostWithGoogle();
      if (signedIn.displayName) setHostName(signedIn.displayName);
    } catch {
      setError('Sign-in was canceled or blocked. Please try again.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (!hostName.trim()) {
      setError('Please enter your host display name.');
      return;
    }
    if (!title.trim()) {
      setError('Please enter a title for your screening room.');
      return;
    }
    if (sourceType === 'youtube' && !youtubeVideoId) {
      setError('Please enter a valid YouTube video URL (youtube.com/watch?v=... or youtu.be/...).');
      return;
    }
    if (sourceType === 'local') {
      if (!localFile || !localMeta || !localPreviewUrl) {
        setError('Please select a local video file from your computer.');
        return;
      }
      if (!localMeta.codecSupported) {
        setError('The selected file could not be decoded by this browser. Choose a compatible MP4 or WebM video.');
        return;
      }
      if (!localWarningAccepted) {
        setError('Please confirm the host connection notice before starting local media screening.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const idToken = user ? await user.getIdToken() : null;
      const result = await createRoomApi(
        {
          hostName: hostName.trim(),
          title: title.trim(),
          description: description.trim(),
          sourceType,
          youtubeUrl: sourceType === 'youtube' ? youtubeUrl.trim() : undefined,
          localMediaMeta: sourceType === 'local' && localMeta ? localMeta : undefined,
          password: password.trim() || undefined,
          visibility,
        },
        idToken,
      );

      // Persist screening record to Firestore for signed-in hosts
      if (user) {
        try {
          await persistRoomToFirestore({
            roomId: result.room.roomId,
            hostName: result.room.hostName,
            title: result.room.title,
            description: result.room.description,
            sourceType: result.room.sourceType,
            youtubeUrl: result.room.youtubeUrl,
            youtubeVideoId: result.room.youtubeVideoId,
            localFileName: result.room.localMediaMeta?.fileName,
            localFileSizeLabel: result.room.localMediaMeta?.sizeLabel,
            localMimeType: result.room.localMediaMeta?.mimeType,
            visibility: result.room.visibility,
            status: result.room.status,
            hasPassword: result.room.hasPassword,
            chatEnabled: result.room.chatEnabled,
            approvedCount: result.room.approvedCount,
          });
        } catch (fsErr) {
          console.warn('Firestore save warning:', fsErr);
        }
      }

      handedOffRef.current = true;
      onRoomCreated(
        result.room,
        result.hostToken,
        sourceType === 'local' ? localFile : null,
        sourceType === 'local' ? localPreviewUrl : null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create screening room.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteHistoryItem = async (roomId: string) => {
    try {
      await deleteRoomFromFirestore(roomId);
      setHistory((prev) => prev.filter((item) => item.roomId !== roomId));
    } catch {
      setHistoryError('Unable to delete this screening record.');
    }
  };

  const estimated30ViewerMbps = localMeta?.estimatedBitrateMbps
    ? Math.max(15, Math.min(450, Math.round(localMeta.estimatedBitrateMbps * 30)))
    : 75;

  return (
    <div className="min-h-screen bg-[#080808] text-white">
      <header className="border-b border-white/[0.07] bg-[#080808]/95 sticky top-0 z-30 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 text-sm text-[#A0A0A0] hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
            <span className="h-4 w-px bg-white/10 hidden sm:block" aria-hidden="true" />
            <div className="hidden sm:block">
              <BrandLogo compact onClick={onBackHome} />
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <>
                <span className="text-xs text-[#A0A0A0] hidden sm:inline truncate max-w-[180px]">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void signOutHost()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#A0A0A0] hover:text-white border border-white/10 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                disabled={authBusy || !authReady}
                className="px-4 py-2 text-xs font-semibold bg-white text-[#080808] hover:bg-[#e8e8e8] rounded-md transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                {authBusy ? 'Signing in...' : 'Sign in with Google'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-12 lg:py-16">
        <div className="mb-10 max-w-2xl">
          <p className="text-xs tracking-[0.16em] text-[#D4AF37] uppercase mb-2.5">
            Host Projection Booth
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-semibold text-white mb-3">
            Set Up a Private Screening
          </h1>
          <p className="text-sm text-[#A0A0A0] leading-relaxed">
            Configure your screening room, choose a YouTube video or local file, and admit up to 30
            approved participants with full playback control.
          </p>
        </div>

        {!user && authReady && (
          <div className="mb-8 bg-[#121212] border border-[#D4AF37]/30 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm">
              <p className="font-medium text-white">Sign in to save your screening history</p>
              <p className="text-xs text-[#A0A0A0] mt-0.5">
                Host authentication binds your room ownership securely and archives past screenings
                to your personal dashboard.
              </p>
            </div>
            <button
              type="button"
              onClick={handleSignIn}
              disabled={authBusy}
              className="px-4 py-2 text-xs font-semibold bg-[#D4AF37] text-[#080808] hover:bg-[#e5c24f] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {authBusy ? 'Connecting...' : 'Sign in with Google'}
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          {/* Creation Form */}
          <form onSubmit={handleCreate} className="lg:col-span-8 space-y-8" noValidate>
            {/* Source Selection Cards */}
            <div>
              <p className="text-xs uppercase tracking-[0.14em] text-[#A0A0A0] mb-3">
                1. Video Source
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  type="button"
                  onClick={() => setSourceType('youtube')}
                  className={`text-left p-5 rounded-lg border transition-colors cursor-pointer ${
                    sourceType === 'youtube'
                      ? 'bg-[#191919] border-[#E50914] text-white'
                      : 'bg-[#121212] border-white/[0.08] text-[#A0A0A0] hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <Film
                      className={`w-5 h-5 ${
                        sourceType === 'youtube' ? 'text-[#E50914]' : 'text-[#A0A0A0]'
                      }`}
                    />
                    {sourceType === 'youtube' && (
                      <span className="text-[11px] font-medium text-[#D4AF37]">Selected</span>
                    )}
                  </div>
                  <h2 className="text-base font-semibold text-white mb-1">YouTube Screening</h2>
                  <p className="text-xs text-[#A0A0A0] leading-relaxed">
                    Synchronized YouTube IFrame playback with instant seeking and zero upload
                    bandwidth required.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setSourceType('local')}
                  className={`text-left p-5 rounded-lg border transition-colors cursor-pointer ${
                    sourceType === 'local'
                      ? 'bg-[#191919] border-[#E50914] text-white'
                      : 'bg-[#121212] border-white/[0.08] text-[#A0A0A0] hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <HardDrive
                      className={`w-5 h-5 ${
                        sourceType === 'local' ? 'text-[#E50914]' : 'text-[#A0A0A0]'
                      }`}
                    />
                    {sourceType === 'local' && (
                      <span className="text-[11px] font-medium text-[#D4AF37]">Selected</span>
                    )}
                  </div>
                  <h2 className="text-base font-semibold text-white mb-1">
                    Local Media Screening
                  </h2>
                  <p className="text-xs text-[#A0A0A0] leading-relaxed">
                    Select MP4, WebM, MOV, or MKV files directly from your computer — including 20
                    GB+ masters.
                  </p>
                </button>
              </div>
            </div>

            {/* Source-Specific Panel */}
            {sourceType === 'youtube' ? (
              <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-6 space-y-4">
                <div>
                  <label htmlFor="yt-url" className="block text-xs text-[#A0A0A0] mb-1.5">
                    YouTube Video URL *
                  </label>
                  <input
                    id="yt-url"
                    type="url"
                    value={youtubeUrl}
                    onChange={(e) => setYoutubeUrl(e.target.value)}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                  />
                  {youtubeUrl.trim() && !youtubeVideoId && (
                    <p className="text-xs text-[#E50914] mt-1.5">
                      Enter a valid YouTube link (watch, youtu.be, shorts, live, or embed URL).
                    </p>
                  )}
                </div>

                {youtubeVideoId && (
                  <div className="space-y-2">
                    <p className="text-xs text-[#D4AF37] flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5" />
                      Valid YouTube video detected · ID {youtubeVideoId}
                    </p>
                    <div className="aspect-video w-full bg-black rounded-md overflow-hidden border border-white/10">
                      <iframe
                        src={`https://www.youtube-nocookie.com/embed/${youtubeVideoId}?rel=0&modestbranding=1`}
                        title="YouTube screening preview"
                        className="w-full h-full"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-6 space-y-5">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                  }}
                  className={`border border-dashed rounded-lg p-8 text-center transition-colors cursor-pointer ${
                    isDragging
                      ? 'border-[#E50914] bg-[#E50914]/10'
                      : 'border-white/20 bg-[#191919]/60 hover:border-[#D4AF37]'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/*,.mkv,.mov,.mp4,.webm,.m4v,.ogv,.avi"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) inspectLocalFile(f);
                    }}
                    className="hidden"
                  />
                  <Upload className="w-6 h-6 text-[#D4AF37] mx-auto mb-3" />
                  <p className="text-sm font-medium text-white mb-1">
                    {localFile ? localFile.name : 'Select or drop a video file from your computer'}
                  </p>
                  <p className="text-xs text-[#A0A0A0]">
                    MP4, MKV, MOV, WebM · Progressive File API (no 20 GB limit, never uploaded to
                    our server)
                  </p>
                </div>

                {mediaInspecting && (
                  <p className="text-xs text-[#A0A0A0]">Inspecting format and codec compatibility...</p>
                )}

                {localMeta && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-white/[0.08] text-xs">
                      <div>
                        <p className="text-[#A0A0A0] mb-0.5">File size</p>
                        <p className="text-white font-mono-tabular font-medium">
                          {localMeta.sizeLabel}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#A0A0A0] mb-0.5">Format</p>
                        <p className="text-white font-medium">{localMeta.extension}</p>
                      </div>
                      <div>
                        <p className="text-[#A0A0A0] mb-0.5">Duration</p>
                        <p className="text-white font-mono-tabular font-medium">
                          {localMeta.durationSec ? formatTimecode(localMeta.durationSec) : 'Checking'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#A0A0A0] mb-0.5">Est. bitrate</p>
                        <p className="text-white font-mono-tabular font-medium">
                          {localMeta.estimatedBitrateMbps
                            ? `${localMeta.estimatedBitrateMbps} Mbps`
                            : 'Variable'}
                        </p>
                      </div>
                    </div>

                    <p
                      className={`text-xs ${
                        localMeta.codecSupported ? 'text-[#D4AF37]' : 'text-[#E50914]'
                      }`}
                    >
                      {localMeta.compatibilityNote}
                    </p>

                    {mediaError && (
                      <div className="text-xs text-[#ffb4b8] bg-[#E50914]/15 border border-[#E50914]/40 rounded-md p-3.5 leading-relaxed">
                        {mediaError}
                      </div>
                    )}

                    {localPreviewUrl && localMeta.codecSupported && (
                      <div className="aspect-video w-full bg-black rounded-md overflow-hidden border border-white/10">
                        <video
                          src={localPreviewUrl}
                          controls
                          preload="metadata"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}

                    <div className="bg-[#191919] border border-[#D4AF37]/30 rounded-md p-4 space-y-3">
                      <div className="flex items-start gap-2.5 text-xs text-[#E5E5E5] leading-relaxed">
                        <AlertTriangle className="w-4 h-4 text-[#D4AF37] shrink-0 mt-0.5" />
                        <div className="space-y-1.5">
                          <p>
                            Your computer must remain powered on and connected to the internet
                            throughout the screening. Closing the browser or disconnecting may
                            interrupt playback.
                          </p>
                          <p className="text-[#A0A0A0]">
                            Streaming high-bitrate files directly to 30 viewers without a dedicated
                            SFU requires substantial host upload bandwidth (~
                            {estimated30ViewerMbps} Mbps estimated peak for direct peer delivery).
                            Configure optional TURN/SFU settings in production for smooth 30-guest
                            scaling.
                          </p>
                        </div>
                      </div>
                      <label className="flex items-center gap-2.5 text-xs text-white cursor-pointer pt-1">
                        <input
                          type="checkbox"
                          checked={localWarningAccepted}
                          onChange={(e) => setLocalWarningAccepted(e.target.checked)}
                          className="accent-[#E50914] w-4 h-4"
                        />
                        <span>I understand and will keep this browser tab open during the screening.</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Room Details */}
            <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-6 space-y-5">
              <p className="text-xs uppercase tracking-[0.14em] text-[#A0A0A0]">
                2. Screening Details
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="host-name" className="block text-xs text-[#A0A0A0] mb-1.5">
                    Host Display Name *
                  </label>
                  <input
                    id="host-name"
                    type="text"
                    maxLength={80}
                    value={hostName}
                    onChange={(e) => setHostName(e.target.value)}
                    placeholder="e.g., Maya Patel"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="room-title" className="block text-xs text-[#A0A0A0] mb-1.5">
                    Screening Room Title *
                  </label>
                  <input
                    id="room-title"
                    type="text"
                    maxLength={120}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Director's Cut Premiere"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="room-desc" className="block text-xs text-[#A0A0A0] mb-1.5">
                  Optional Screening Description
                </label>
                <textarea
                  id="room-desc"
                  rows={3}
                  maxLength={600}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Share runtime notes, Q&A timing, or screening etiquette..."
                  className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="room-password" className="block text-xs text-[#A0A0A0] mb-1.5">
                    Optional Room Password
                  </label>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-[#666] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="room-password"
                      type="password"
                      maxLength={100}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Leave blank for approval-only"
                      className="w-full pl-9 pr-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white placeholder-[#666] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="room-visibility" className="block text-xs text-[#A0A0A0] mb-1.5">
                    Screening Visibility
                  </label>
                  <select
                    id="room-visibility"
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as RoomVisibility)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#191919] border border-white/10 rounded-md text-white focus:border-[#D4AF37] focus:outline-none"
                  >
                    <option value="invite_only">Invite-only (unlisted link)</option>
                    <option value="private">Private (approval + password recommended)</option>
                  </select>
                </div>
              </div>
            </div>

            {error && (
              <div className="text-sm text-[#ffb4b8] bg-[#E50914]/15 border border-[#E50914]/40 rounded-md px-4 py-3">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="text-xs text-[#A0A0A0]">
                Capacity: 30 approved participants · Waiting room enabled by default
              </p>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-7 py-3.5 text-sm font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap cinema-glow"
              >
                <Play className="w-4 h-4 fill-current" />
                {submitting
                  ? 'Creating Room...'
                  : sourceType === 'local'
                    ? 'Start Local Screening'
                    : 'Create Screening'}
              </button>
            </div>
          </form>

          {/* Host Screening History Sidebar */}
          <aside className="lg:col-span-4 space-y-4">
            <div className="bg-[#121212] border border-white/[0.08] rounded-lg p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-white">Previous Screenings</h2>
                <span className="text-xs font-mono-tabular text-[#A0A0A0]">
                  {history.length} saved
                </span>
              </div>

              {!user ? (
                <p className="text-xs text-[#A0A0A0] leading-relaxed">
                  Sign in with Google above to view your past screenings and room history.
                </p>
              ) : historyLoading ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-14 rounded-md bg-[#191919] animate-pulse" />
                  ))}
                </div>
              ) : historyError ? (
                <p className="text-xs text-[#E50914]">{historyError}</p>
              ) : history.length === 0 ? (
                <p className="text-xs text-[#A0A0A0] leading-relaxed">
                  No saved screenings yet. Your created rooms will appear here automatically.
                </p>
              ) : (
                <ul className="divide-y divide-white/[0.07]">
                  {history.map((item) => (
                    <li key={item.roomId} className="py-3.5 first:pt-0 last:pb-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{item.title}</p>
                          <p className="text-xs text-[#A0A0A0] mt-0.5 flex flex-wrap items-center gap-x-1.5">
                            <span>{item.sourceType === 'local' ? 'Local media' : 'YouTube'}</span>
                            <span aria-hidden="true">·</span>
                            <span>{item.status}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-tabular">{item.approvedCount}/30</span>
                          </p>
                          <p className="text-[11px] font-mono-tabular text-[#777] mt-1">
                            {item.roomId}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteHistoryItem(item.roomId)}
                          aria-label={`Delete ${item.title}`}
                          className="text-[#666] hover:text-[#E50914] p-1 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
