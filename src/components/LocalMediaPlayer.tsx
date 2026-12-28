import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { HardDrive, Loader2, Radio, WifiOff } from 'lucide-react';
import type { Socket } from 'socket.io-client';
import { fetchRtcConfig } from '../lib/api';
import { formatBytes, type LocalMediaMeta, type PlaybackState } from '../shared/types';

export interface LocalPlayerHandle {
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (vol: number) => void;
  setMuted: (muted: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
}

export interface LocalStreamTelemetry {
  activePeers: number;
  uploadMbps: number;
  connectionState: string;
  hasTurn: boolean;
  sfuConfigured: boolean;
  captureSupported: boolean;
}

interface LocalMediaPlayerProps {
  isHost: boolean;
  socket: Socket | null;
  localObjectUrl: string | null;
  localMeta: LocalMediaMeta | null;
  playback: PlaybackState;
  volume: number;
  muted: boolean;
  streamActiveFromHost: boolean;
  hostConnected: boolean;
  onHostAction?: (isPlaying: boolean, currentTimestamp: number, duration: number) => void;
  onTimeUpdate?: (current: number, duration: number) => void;
  onTelemetry?: (stats: LocalStreamTelemetry) => void;
  onReplaceLocalFile?: (file: File, objectUrl: string, meta: LocalMediaMeta) => void;
}

export const LocalMediaPlayer = forwardRef<LocalPlayerHandle, LocalMediaPlayerProps>(
  function LocalMediaPlayer(
    {
      isHost,
      socket,
      localObjectUrl,
      localMeta,
      playback,
      volume,
      muted,
      streamActiveFromHost,
      hostConnected,
      onHostAction,
      onTimeUpdate,
      onTelemetry,
      onReplaceLocalFile,
    },
    ref,
  ) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const hostPeersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
    const viewerPeerRef = useRef<RTCPeerConnection | null>(null);
    const localStreamRef = useRef<MediaStream | null>(null);
    const rtcConfigRef = useRef<{
      iceServers: RTCIceServer[];
      hasTurn: boolean;
      sfuConfigured: boolean;
    }>({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      hasTurn: false,
      sfuConfigured: false,
    });
    const lastBytesSentRef = useRef<{ bytes: number; ts: number }>({ bytes: 0, ts: Date.now() });

    const [buffering, setBuffering] = useState(false);
    const [viewerConnected, setViewerConnected] = useState(false);
    const [captureSupported, setCaptureSupported] = useState(true);
    const [streamError, setStreamError] = useState('');

    useImperativeHandle(ref, () => ({
      play: () => {
        void videoRef.current?.play().catch(() => {
          setStreamError('Click play in the video area if your browser blocked autoplay.');
        });
      },
      pause: () => videoRef.current?.pause(),
      seekTo: (seconds: number) => {
        if (videoRef.current && Number.isFinite(seconds)) {
          videoRef.current.currentTime = Math.max(0, seconds);
        }
      },
      setVolume: (vol: number) => {
        if (videoRef.current) videoRef.current.volume = Math.max(0, Math.min(1, vol));
      },
      setMuted: (m: boolean) => {
        if (videoRef.current) videoRef.current.muted = m;
      },
      getCurrentTime: () => videoRef.current?.currentTime || 0,
      getDuration: () => (Number.isFinite(videoRef.current?.duration) ? videoRef.current!.duration : 0),
    }));

    // Load STUN/TURN configuration from backend
    useEffect(() => {
      fetchRtcConfig()
        .then((cfg) => {
          rtcConfigRef.current = cfg;
        })
        .catch(() => {
          // Keep default STUN server fallback
        });
    }, []);

    // Apply volume / muted changes
    useEffect(() => {
      const el = videoRef.current;
      if (!el) return;
      el.volume = Math.max(0, Math.min(1, volume));
      el.muted = muted;
    }, [volume, muted]);

    // Pause viewer rendering cleanly if host disconnects
    useEffect(() => {
      if (!isHost && !hostConnected && videoRef.current) {
        videoRef.current.pause();
      }
    }, [isHost, hostConnected]);

    // Host: broadcast local MediaStream via WebRTC to each approved viewer requesting it
    useEffect(() => {
      if (!isHost || !socket || !localObjectUrl) return;
      const videoEl = videoRef.current;
      if (!videoEl) return;

      const ensureCaptureStream = (): MediaStream | null => {
        if (localStreamRef.current) return localStreamRef.current;
        const capEl = videoEl as HTMLVideoElement & {
          captureStream?: () => MediaStream;
          mozCaptureStream?: () => MediaStream;
        };
        const captureFn = capEl.captureStream || capEl.mozCaptureStream;
        if (!captureFn) {
          setCaptureSupported(false);
          setStreamError(
            'This browser does not support video captureStream(). Use Chromium/Chrome, Edge, or Firefox for local WebRTC streaming.',
          );
          return null;
        }
        try {
          const stream = captureFn.call(videoEl);
          localStreamRef.current = stream;
          setCaptureSupported(true);
          return stream;
        } catch {
          setCaptureSupported(false);
          setStreamError(
            'Unable to capture live stream from this local file codec. Convert to MP4 (H.264/AAC) or WebM (VP9/Opus).',
          );
          return null;
        }
      };

      const notifyReady = () => {
        socket.emit('host:local-media-ready', { meta: localMeta || undefined });
      };

      videoEl.addEventListener('loadedmetadata', notifyReady);
      if (videoEl.readyState >= 1) {
        notifyReady();
      }

      const handleViewerReady = async ({ viewerParticipantId }: { viewerParticipantId: string }) => {
        const stream = ensureCaptureStream();
        if (!stream) return;

        // Close stale peer for same participant if reconnecting
        hostPeersRef.current.get(viewerParticipantId)?.close();

        const pc = new RTCPeerConnection({ iceServers: rtcConfigRef.current.iceServers });
        hostPeersRef.current.set(viewerParticipantId, pc);

        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            socket.emit('webrtc:ice-candidate', {
              targetParticipantId: viewerParticipantId,
              candidate: event.candidate.toJSON(),
            });
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            hostPeersRef.current.delete(viewerParticipantId);
          }
        };

        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          socket.emit('webrtc:offer', {
            targetParticipantId: viewerParticipantId,
            sdp: pc.localDescription,
          });
        } catch {
          pc.close();
          hostPeersRef.current.delete(viewerParticipantId);
        }
      };

      const handleAnswer = async ({
        fromParticipantId,
        sdp,
      }: {
        fromParticipantId: string;
        sdp: RTCSessionDescriptionInit;
      }) => {
        const pc = hostPeersRef.current.get(fromParticipantId);
        if (!pc) return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        } catch {
          // ignore race
        }
      };

      const handleIce = async ({
        fromParticipantId,
        candidate,
      }: {
        fromParticipantId: string;
        candidate: RTCIceCandidateInit;
      }) => {
        const pc = hostPeersRef.current.get(fromParticipantId);
        if (!pc) return;
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // ignore invalid candidate
        }
      };

      const handlePeerLeft = ({ participantId }: { participantId: string }) => {
        const pc = hostPeersRef.current.get(participantId);
        if (pc) {
          pc.close();
          hostPeersRef.current.delete(participantId);
        }
      };

      socket.on('webrtc:viewer-ready', handleViewerReady);
      socket.on('webrtc:answer', handleAnswer);
      socket.on('webrtc:ice-candidate', handleIce);
      socket.on('webrtc:peer-left', handlePeerLeft);

      // Live WebRTC upload bandwidth telemetry (real getStats, zero fabricated metrics)
      const statsInterval = window.setInterval(async () => {
        let totalBytes = 0;
        let connectedCount = 0;
        for (const pc of hostPeersRef.current.values()) {
          if (pc.connectionState === 'connected') connectedCount += 1;
          try {
            const stats = await pc.getStats();
            stats.forEach((report) => {
              if (report.type === 'outbound-rtp' && typeof report.bytesSent === 'number') {
                totalBytes += report.bytesSent;
              }
            });
          } catch {
            // ignore closed peer
          }
        }
        const now = Date.now();
        const elapsedSec = Math.max(0.5, (now - lastBytesSentRef.current.ts) / 1000);
        const deltaBytes = Math.max(0, totalBytes - lastBytesSentRef.current.bytes);
        const uploadMbps = Number(((deltaBytes * 8) / elapsedSec / 1_000_000).toFixed(2));
        lastBytesSentRef.current = { bytes: totalBytes, ts: now };
        onTelemetry?.({
          activePeers: connectedCount,
          uploadMbps,
          connectionState: connectedCount > 0 ? 'Streaming' : hostPeersRef.current.size > 0 ? 'Connecting' : 'Ready',
          hasTurn: rtcConfigRef.current.hasTurn,
          sfuConfigured: rtcConfigRef.current.sfuConfigured,
          captureSupported,
        });
      }, 2000);

      const peersMap = hostPeersRef.current;

      return () => {
        videoEl.removeEventListener('loadedmetadata', notifyReady);
        socket.off('webrtc:viewer-ready', handleViewerReady);
        socket.off('webrtc:answer', handleAnswer);
        socket.off('webrtc:ice-candidate', handleIce);
        socket.off('webrtc:peer-left', handlePeerLeft);
        window.clearInterval(statsInterval);
        for (const pc of peersMap.values()) {
          pc.close();
        }
        peersMap.clear();
        localStreamRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isHost, socket, localObjectUrl, localMeta]);

    // Viewer: establish WebRTC receive connection to Host
    useEffect(() => {
      if (isHost || !socket || !streamActiveFromHost) return;
      let cancelled = false;

      const requestStream = () => {
        if (!cancelled) {
          socket.emit('webrtc:viewer-ready');
        }
      };

      const handleOffer = async ({ sdp }: { fromParticipantId: string; sdp: RTCSessionDescriptionInit }) => {
        viewerPeerRef.current?.close();
        const pc = new RTCPeerConnection({ iceServers: rtcConfigRef.current.iceServers });
        viewerPeerRef.current = pc;

        pc.ontrack = (event) => {
          const [remoteStream] = event.streams;
          if (videoRef.current && remoteStream) {
            videoRef.current.srcObject = remoteStream;
            setViewerConnected(true);
            setStreamError('');
            void videoRef.current.play().catch(() => {
              setStreamError('Click play to enable audio/video playback in your browser.');
            });
          }
        };

        pc.onicecandidate = (event) => {
          if (event.candidate) {
            socket.emit('webrtc:ice-candidate', { candidate: event.candidate.toJSON() });
          }
        };

        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') {
            setViewerConnected(true);
            setBuffering(false);
          } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
            setViewerConnected(false);
            setBuffering(true);
          }
        };

        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('webrtc:answer', { sdp: pc.localDescription });
        } catch {
          setStreamError('Could not establish live video stream. Retrying...');
        }
      };

      const handleIce = async ({ candidate }: { candidate: RTCIceCandidateInit }) => {
        if (!viewerPeerRef.current) return;
        try {
          await viewerPeerRef.current.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          // ignore
        }
      };

      socket.on('webrtc:offer', handleOffer);
      socket.on('webrtc:ice-candidate', handleIce);
      requestStream();

      return () => {
        cancelled = true;
        socket.off('webrtc:offer', handleOffer);
        socket.off('webrtc:ice-candidate', handleIce);
        viewerPeerRef.current?.close();
        viewerPeerRef.current = null;
        setViewerConnected(false);
      };
    }, [isHost, socket, streamActiveFromHost]);

    const handleReselectFile = (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file || !onReplaceLocalFile) return;
      const objUrl = URL.createObjectURL(file);
      const ext = file.name.split('.').pop()?.toLowerCase() || 'VIDEO';
      onReplaceLocalFile(file, objUrl, {
        fileName: file.name,
        sizeBytes: file.size,
        sizeLabel: formatBytes(file.size),
        mimeType: file.type || 'video/mp4',
        extension: ext.toUpperCase(),
        codecSupported: true,
        compatibilityNote: 'Local file selected in host booth.',
      });
    };

    return (
      <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden">
        {isHost && !localObjectUrl ? (
          <div className="text-center px-6 space-y-4">
            <HardDrive className="w-8 h-8 text-[#D4AF37] mx-auto" />
            <p className="font-display text-2xl text-white">Re-link your local film file</p>
            <p className="text-xs text-[#A0A0A0] max-w-sm mx-auto leading-relaxed">
              Your local video stays exclusively on your computer and is never uploaded. Re-select
              the file to resume streaming to approved guests.
            </p>
            <label className="inline-flex items-center px-5 py-2.5 text-xs font-semibold bg-[#E50914] hover:bg-[#f40612] text-white rounded-md cursor-pointer transition-colors">
              Select Video File
              <input
                type="file"
                accept="video/*,.mkv,.mov,.mp4,.webm"
                onChange={handleReselectFile}
                className="hidden"
              />
            </label>
          </div>
        ) : (
          <video
            ref={videoRef}
            src={isHost ? localObjectUrl || undefined : undefined}
            playsInline
            preload="metadata"
            onPlay={() => {
              if (isHost && videoRef.current) {
                onHostAction?.(true, videoRef.current.currentTime, videoRef.current.duration || 0);
              }
            }}
            onPause={() => {
              if (isHost && videoRef.current) {
                onHostAction?.(false, videoRef.current.currentTime, videoRef.current.duration || 0);
              }
            }}
            onSeeked={() => {
              if (isHost && videoRef.current) {
                onHostAction?.(
                  !videoRef.current.paused,
                  videoRef.current.currentTime,
                  videoRef.current.duration || 0,
                );
              }
            }}
            onTimeUpdate={() => {
              if (videoRef.current) {
                onTimeUpdate?.(videoRef.current.currentTime, videoRef.current.duration || playback.duration || 0);
              }
            }}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            className="w-full h-full object-contain bg-black"
          />
        )}

        {/* Local Media subtle indicator */}
        <div className="absolute top-3 left-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-black/75 border border-white/10 text-[11px] font-medium text-[#E5E5E5] tracking-wider uppercase pointer-events-none">
          <Radio className="w-3 h-3 text-[#D4AF37]" />
          <span>Local Media</span>
        </div>

        {/* Viewer waiting for host stream */}
        {!isHost && (!streamActiveFromHost || !viewerConnected) && hostConnected && (
          <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center text-center px-6 z-10">
            <Loader2 className="w-6 h-6 text-[#D4AF37] animate-spin mb-3" />
            <p className="font-display text-xl text-white mb-1">
              {streamActiveFromHost ? 'Connecting to host stream...' : 'Waiting for host to begin screening'}
            </p>
            <p className="text-xs text-[#A0A0A0] max-w-sm">
              {localMeta
                ? `Preparing live WebRTC delivery for ${localMeta.fileName} (${localMeta.sizeLabel}).`
                : 'Live playback will appear automatically once the host starts streaming.'}
            </p>
          </div>
        )}

        {/* Host disconnect overlay */}
        {!isHost && !hostConnected && (
          <div className="absolute inset-0 bg-black/85 flex flex-col items-center justify-center text-center px-6 z-20">
            <WifiOff className="w-7 h-7 text-[#E50914] mb-3" />
            <p className="font-display text-2xl text-white mb-1">Host Disconnected</p>
            <p className="text-xs text-[#A0A0A0] max-w-sm">
              Playback is paused while waiting for the host to reconnect. Your seat remains reserved.
            </p>
          </div>
        )}

        {/* Buffering indicator */}
        {buffering && hostConnected && (isHost || viewerConnected) && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
            <div className="bg-black/75 border border-white/10 px-4 py-2 rounded-md inline-flex items-center gap-2 text-xs text-white">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />
              Buffering...
            </div>
          </div>
        )}

        {/* Playback / Autoplay error prompt */}
        {streamError && (
          <div className="absolute bottom-4 left-4 right-4 z-20 bg-[#191919]/95 border border-[#E50914]/50 rounded-md px-4 py-2.5 flex items-center justify-between gap-4 text-xs text-white">
            <span>{streamError}</span>
            <button
              type="button"
              onClick={() => {
                setStreamError('');
                void videoRef.current?.play().catch(() => {});
              }}
              className="px-3 py-1 bg-[#E50914] rounded text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              Resume
            </button>
          </div>
        )}
      </div>
    );
  },
);
