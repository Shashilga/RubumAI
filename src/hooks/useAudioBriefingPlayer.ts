import { useCallback, useEffect, useRef, useState } from 'react';
import type { BriefingTrack } from '../types';
import {
  base64WavToBlob,
  getAudioCacheKey,
  getCachedChapterAudio,
  listCachedAudioKeys,
  setCachedChapterAudio,
} from '../utils/audioStorage';
import { clampPlaybackRate } from '../utils/briefingMath';

interface UseAudioBriefingPlayerOptions {
  tracks: BriefingTrack[];
  activeTrackId: string | null;
  activeChapterIndex: number;
  playbackRate: number;
  stopAfterTrack: boolean;
  onSelectPosition: (trackId: string, chapterIndex: number) => void;
  onMarkTrackPlayed: (trackId: string, played: boolean) => void;
  onUpdateChapterDuration: (trackId: string, chapterId: string, durationSeconds: number) => void;
}

export interface AudioPlayerState {
  isPlaying: boolean;
  isSynthesizing: boolean;
  synthesizingLabel: string | null;
  currentTime: number;
  duration: number;
  error: string | null;
  cachedKeys: Set<string>;
  clearError: () => void;
  playChapter: (track: BriefingTrack, chapterIndex: number) => Promise<void>;
  togglePlayPause: () => Promise<void>;
  seekTo: (seconds: number) => void;
  skipBy: (deltaSeconds: number) => void;
  nextChapterOrTrack: () => Promise<void>;
  previousChapterOrTrack: () => Promise<void>;
  precacheTrack: (track: BriefingTrack) => Promise<void>;
}

function applyPitchPreservingRate(audio: HTMLAudioElement, rate: number) {
  const safeRate = clampPlaybackRate(rate);
  audio.playbackRate = safeRate;
  audio.defaultPlaybackRate = safeRate;
  const extended = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  extended.preservesPitch = true;
  extended.mozPreservesPitch = true;
  extended.webkitPreservesPitch = true;
}

export function useAudioBriefingPlayer({
  tracks,
  activeTrackId,
  activeChapterIndex,
  playbackRate,
  stopAfterTrack,
  onSelectPosition,
  onMarkTrackPlayed,
  onUpdateChapterDuration,
}: UseAudioBriefingPlayerOptions): AudioPlayerState {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const loadedKeyRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [synthesizingLabel, setSynthesizingLabel] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [cachedKeys, setCachedKeys] = useState<Set<string>>(() => new Set());

  // Latest state refs so event listeners never read stale closures
  const latestRef = useRef({
    tracks,
    activeTrackId,
    activeChapterIndex,
    playbackRate,
    stopAfterTrack,
    onSelectPosition,
    onMarkTrackPlayed,
    onUpdateChapterDuration,
  });
  latestRef.current = {
    tracks,
    activeTrackId,
    activeChapterIndex,
    playbackRate,
    stopAfterTrack,
    onSelectPosition,
    onMarkTrackPlayed,
    onUpdateChapterDuration,
  };

  useEffect(() => {
    listCachedAudioKeys().then((keys) => {
      setCachedKeys(new Set(keys));
    });
  }, []);

  const fetchAndCacheChapterBlob = useCallback(
    async (track: BriefingTrack, chapterIndex: number): Promise<Blob> => {
      const chapter = track.chapters[chapterIndex];
      if (!chapter) {
        throw new Error('Chapter not found.');
      }
      const key = getAudioCacheKey(track.id, chapter.id, track.voice);
      const cached = await getCachedChapterAudio(key);
      if (cached) {
        return cached;
      }

      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: chapter.narrationText,
          voice: track.voice,
          format: track.format,
          dialogue: chapter.dialogue,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        audioBase64?: string;
        error?: string;
      };

      if (!response.ok || !data.audioBase64) {
        throw new Error(data.error || 'Could not synthesize narration audio.');
      }

      const blob = base64WavToBlob(data.audioBase64);
      await setCachedChapterAudio(key, blob);
      setCachedKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      return blob;
    },
    []
  );

  const playChapter = useCallback(
    async (track: BriefingTrack, chapterIndex: number) => {
      const chapter = track.chapters[chapterIndex];
      if (!chapter || !audioRef.current) return;

      const reqId = ++requestIdRef.current;
      setError(null);
      onSelectPosition(track.id, chapterIndex);

      const key = getAudioCacheKey(track.id, chapter.id, track.voice);
      const audio = audioRef.current;

      // Resume directly if already loaded
      if (loadedKeyRef.current === key && audio.src) {
        applyPitchPreservingRate(audio, latestRef.current.playbackRate);
        try {
          await audio.play();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Unable to start audio playback.');
        }
        return;
      }

      audio.pause();
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(chapter.actualDurationSeconds ?? chapter.estimatedSeconds);

      const alreadyCached = cachedKeys.has(key);
      if (!alreadyCached) {
        setIsSynthesizing(true);
        setSynthesizingLabel(`Narrating "${chapter.title}"…`);
      }

      try {
        const blob = await fetchAndCacheChapterBlob(track, chapterIndex);
        if (requestIdRef.current !== reqId) return; // superseded by newer user click

        if (objectUrlRef.current) {
          URL.revokeObjectURL(objectUrlRef.current);
        }
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        loadedKeyRef.current = key;

        audio.src = url;
        applyPitchPreservingRate(audio, latestRef.current.playbackRate);
        audio.load();
        await audio.play();
      } catch (err) {
        if (requestIdRef.current !== reqId) return;
        setError(err instanceof Error ? err.message : 'Audio generation failed.');
        setIsPlaying(false);
      } finally {
        if (requestIdRef.current === reqId) {
          setIsSynthesizing(false);
          setSynthesizingLabel(null);
        }
      }
    },
    [cachedKeys, fetchAndCacheChapterBlob, onSelectPosition]
  );

  // Keep a ref to playChapter for ended auto-advance
  const playChapterRef = useRef(playChapter);
  playChapterRef.current = playChapter;

  // Initialize single Audio element once
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audioRef.current = audio;

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime || 0);
    };

    const handleLoadedMetadata = () => {
      applyPitchPreservingRate(audio, latestRef.current.playbackRate);
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
        const { tracks: curTracks, activeTrackId: tId, activeChapterIndex: cIdx } = latestRef.current;
        const track = curTracks.find((t) => t.id === tId);
        const chapter = track?.chapters[cIdx];
        if (track && chapter) {
          latestRef.current.onUpdateChapterDuration(track.id, chapter.id, Math.round(audio.duration));
        }
      }
    };

    const handlePlay = () => {
      applyPitchPreservingRate(audio, latestRef.current.playbackRate);
      setIsPlaying(true);
    };

    const handlePause = () => {
      setIsPlaying(false);
    };

    const handleEnded = () => {
      setIsPlaying(false);
      const {
        tracks: curTracks,
        activeTrackId: tId,
        activeChapterIndex: cIdx,
        stopAfterTrack: shouldStop,
      } = latestRef.current;
      const trackIndex = curTracks.findIndex((t) => t.id === tId);
      if (trackIndex === -1) return;
      const currentTrack = curTracks[trackIndex];

      // Next chapter in the same briefing
      if (cIdx + 1 < currentTrack.chapters.length) {
        void playChapterRef.current(currentTrack, cIdx + 1);
        return;
      }

      // Briefing finished
      latestRef.current.onMarkTrackPlayed(currentTrack.id, true);
      if (shouldStop) return;

      // Advance to next unplayed track in queue
      const nextTrack =
        curTracks.slice(trackIndex + 1).find((t) => !t.played) ??
        curTracks.slice(trackIndex + 1)[0];
      if (nextTrack && nextTrack.chapters.length > 0) {
        void playChapterRef.current(nextTrack, 0);
      }
    };

    const handleError = () => {
      setIsPlaying(false);
      setError('Audio playback encountered an error.');
    };

    audio.addEventListener('timeupdate', handleTimeUpdate);
    audio.addEventListener('loadedmetadata', handleLoadedMetadata);
    audio.addEventListener('play', handlePlay);
    audio.addEventListener('pause', handlePause);
    audio.addEventListener('ended', handleEnded);
    audio.addEventListener('error', handleError);

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', handleTimeUpdate);
      audio.removeEventListener('loadedmetadata', handleLoadedMetadata);
      audio.removeEventListener('play', handlePlay);
      audio.removeEventListener('pause', handlePause);
      audio.removeEventListener('ended', handleEnded);
      audio.removeEventListener('error', handleError);
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  // Apply playbackRate updates immediately
  useEffect(() => {
    if (audioRef.current) {
      applyPitchPreservingRate(audioRef.current, playbackRate);
    }
  }, [playbackRate]);

  // Reset loaded audio if active track/chapter changes externally while paused
  useEffect(() => {
    const track = tracks.find((t) => t.id === activeTrackId);
    const chapter = track?.chapters[activeChapterIndex];
    if (!track || !chapter) return;
    const key = getAudioCacheKey(track.id, chapter.id, track.voice);
    if (loadedKeyRef.current !== key) {
      setCurrentTime(0);
      setDuration(chapter.actualDurationSeconds ?? chapter.estimatedSeconds);
    }
  }, [tracks, activeTrackId, activeChapterIndex]);

  const togglePlayPause = useCallback(async () => {
    const audio = audioRef.current;
    const track = tracks.find((t) => t.id === activeTrackId) ?? tracks[0];
    if (!audio || !track) return;
    const safeChapterIdx = track.chapters[activeChapterIndex] ? activeChapterIndex : 0;
    const chapter = track.chapters[safeChapterIdx];
    if (!chapter) return;

    const key = getAudioCacheKey(track.id, chapter.id, track.voice);
    if (loadedKeyRef.current === key && audio.src) {
      if (audio.paused) {
        applyPitchPreservingRate(audio, playbackRate);
        await audio.play();
      } else {
        audio.pause();
      }
      return;
    }

    await playChapter(track, safeChapterIdx);
  }, [tracks, activeTrackId, activeChapterIndex, playbackRate, playChapter]);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    const maxDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
    const clamped = Math.max(0, Math.min(maxDur, seconds));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  }, [duration]);

  const skipBy = useCallback(
    (deltaSeconds: number) => {
      const audio = audioRef.current;
      if (!audio || !audio.src) return;
      seekTo((audio.currentTime || 0) + deltaSeconds);
    },
    [seekTo]
  );

  const nextChapterOrTrack = useCallback(async () => {
    const trackIndex = tracks.findIndex((t) => t.id === activeTrackId);
    if (trackIndex === -1) return;
    const currentTrack = tracks[trackIndex];

    if (activeChapterIndex + 1 < currentTrack.chapters.length) {
      await playChapter(currentTrack, activeChapterIndex + 1);
      return;
    }

    const nextTrack = tracks[trackIndex + 1];
    if (nextTrack && nextTrack.chapters.length > 0) {
      await playChapter(nextTrack, 0);
    }
  }, [tracks, activeTrackId, activeChapterIndex, playChapter]);

  const previousChapterOrTrack = useCallback(async () => {
    const audio = audioRef.current;
    if (audio && audio.src && audio.currentTime > 4) {
      seekTo(0);
      return;
    }
    const trackIndex = tracks.findIndex((t) => t.id === activeTrackId);
    if (trackIndex === -1) return;
    const currentTrack = tracks[trackIndex];

    if (activeChapterIndex > 0) {
      await playChapter(currentTrack, activeChapterIndex - 1);
      return;
    }

    const prevTrack = tracks[trackIndex - 1];
    if (prevTrack && prevTrack.chapters.length > 0) {
      await playChapter(prevTrack, prevTrack.chapters.length - 1);
    }
  }, [tracks, activeTrackId, activeChapterIndex, playChapter, seekTo]);

  const precacheTrack = useCallback(
    async (track: BriefingTrack) => {
      setError(null);
      setIsSynthesizing(true);
      try {
        for (let i = 0; i < track.chapters.length; i += 1) {
          const ch = track.chapters[i];
          setSynthesizingLabel(`Preparing audio (${i + 1}/${track.chapters.length}): ${ch.title}`);
          await fetchAndCacheChapterBlob(track, i);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to prepare track audio.');
      } finally {
        setIsSynthesizing(false);
        setSynthesizingLabel(null);
      }
    },
    [fetchAndCacheChapterBlob]
  );

  return {
    isPlaying,
    isSynthesizing,
    synthesizingLabel,
    currentTime,
    duration,
    error,
    cachedKeys,
    clearError: () => setError(null),
    playChapter,
    togglePlayPause,
    seekTo,
    skipBy,
    nextChapterOrTrack,
    previousChapterOrTrack,
    precacheTrack,
  };
}
