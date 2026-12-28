import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import type { PlaybackState } from '../shared/types';

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
          };
        },
      ) => YTPlayerInstance;
      PlayerState: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
        CUED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setVolume: (vol: number) => void;
  mute: () => void;
  unMute: () => void;
  destroy: () => void;
}

export interface YouTubePlayerHandle {
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number) => void;
  setVolume: (vol: number) => void;
  setMuted: (muted: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
}

interface YouTubeSyncPlayerProps {
  videoId: string;
  isHost: boolean;
  playback: PlaybackState;
  volume: number;
  muted: boolean;
  onHostAction?: (isPlaying: boolean, currentTimestamp: number, duration: number) => void;
  onTimeUpdate?: (current: number, duration: number) => void;
}

let ytScriptPromise: Promise<void> | null = null;

function loadYouTubeIframeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (ytScriptPromise) return ytScriptPromise;

  ytScriptPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.async = true;
    document.head.appendChild(tag);
  });
  return ytScriptPromise;
}

export const YouTubeSyncPlayer = forwardRef<YouTubePlayerHandle, YouTubeSyncPlayerProps>(
  function YouTubeSyncPlayer(
    { videoId, isHost, playback, volume, muted, onHostAction, onTimeUpdate },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const readyRef = useRef(false);
    const isRemoteUpdateRef = useRef(false);
    const latestPlaybackRef = useRef(playback);
    latestPlaybackRef.current = playback;

    useImperativeHandle(ref, () => ({
      play: () => playerRef.current?.playVideo(),
      pause: () => playerRef.current?.pauseVideo(),
      seekTo: (seconds: number) => playerRef.current?.seekTo(seconds, true),
      setVolume: (vol: number) => playerRef.current?.setVolume(Math.round(vol * 100)),
      setMuted: (m: boolean) => (m ? playerRef.current?.mute() : playerRef.current?.unMute()),
      getCurrentTime: () => (readyRef.current ? playerRef.current?.getCurrentTime() || 0 : 0),
      getDuration: () => (readyRef.current ? playerRef.current?.getDuration() || 0 : 0),
    }));

    const applyPlaybackState = (state: PlaybackState) => {
      const p = playerRef.current;
      if (!p || !readyRef.current || isHost) return;

      const elapsed = state.isPlaying
        ? Math.max(0, (Date.now() - state.playbackUpdatedAt) / 1000)
        : 0;
      const targetTime = state.currentTimestamp + elapsed;
      const localTime = p.getCurrentTime() || 0;

      isRemoteUpdateRef.current = true;
      if (Math.abs(localTime - targetTime) > 1.5) {
        p.seekTo(targetTime, true);
      }
      const ytState = p.getPlayerState();
      if (state.isPlaying && ytState !== window.YT?.PlayerState.PLAYING) {
        p.playVideo();
      } else if (!state.isPlaying && ytState === window.YT?.PlayerState.PLAYING) {
        p.pauseVideo();
      }
      setTimeout(() => {
        isRemoteUpdateRef.current = false;
      }, 300);
    };

    useEffect(() => {
      let mounted = true;
      readyRef.current = false;

      loadYouTubeIframeApi().then(() => {
        if (!mounted || !containerRef.current || !window.YT?.Player) return;
        const mountNode = document.createElement('div');
        mountNode.style.width = '100%';
        mountNode.style.height = '100%';
        containerRef.current.innerHTML = '';
        containerRef.current.appendChild(mountNode);

        playerRef.current = new window.YT.Player(mountNode, {
          videoId,
          playerVars: {
            autoplay: 0,
            controls: isHost ? 1 : 0,
            disablekb: isHost ? 0 : 1,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              if (!mounted) return;
              readyRef.current = true;
              e.target.setVolume(Math.round(volume * 100));
              if (muted) e.target.mute();
              else e.target.unMute();
              if (!isHost) {
                applyPlaybackState(latestPlaybackRef.current);
              }
            },
            onStateChange: (e) => {
              if (!mounted || !isHost || isRemoteUpdateRef.current || !onHostAction) return;
              const YTState = window.YT?.PlayerState;
              if (!YTState) return;
              const t = e.target.getCurrentTime() || 0;
              const d = e.target.getDuration() || 0;
              if (e.data === YTState.PLAYING) {
                onHostAction(true, t, d);
              } else if (e.data === YTState.PAUSED || e.data === YTState.ENDED) {
                onHostAction(false, t, d);
              }
            },
          },
        });
      });

      return () => {
        mounted = false;
        readyRef.current = false;
        try {
          playerRef.current?.destroy();
        } catch {
          // ignore destroy errors
        }
        playerRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [videoId, isHost]);

    // Sync incoming server playback updates for viewers
    useEffect(() => {
      if (!isHost) {
        applyPlaybackState(playback);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [playback.isPlaying, playback.currentTimestamp, playback.playbackUpdatedAt, isHost]);

    useEffect(() => {
      if (!readyRef.current || !playerRef.current) return;
      playerRef.current.setVolume(Math.round(volume * 100));
      if (muted) playerRef.current.mute();
      else playerRef.current.unMute();
    }, [volume, muted]);

    // Smooth UI clock update
    useEffect(() => {
      const id = window.setInterval(() => {
        if (!readyRef.current || !playerRef.current || !onTimeUpdate) return;
        const curr = playerRef.current.getCurrentTime() || 0;
        const dur = playerRef.current.getDuration() || 0;
        onTimeUpdate(curr, dur);
      }, 500);
      return () => window.clearInterval(id);
    }, [onTimeUpdate]);

    return (
      <div className="relative w-full h-full bg-black overflow-hidden">
        <div ref={containerRef} className="w-full h-full" />
        {/* Transparent interaction guard for viewers so participants stay locked to host playback */}
        {!isHost && (
          <div
            className="absolute inset-0 z-10 cursor-default"
            aria-label="Playback synchronized by host"
          />
        )}
      </div>
    );
  },
);
