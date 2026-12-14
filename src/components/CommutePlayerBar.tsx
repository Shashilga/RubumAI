import {
  Headphones,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  TimerOff,
} from 'lucide-react';
import { SPEED_PRESETS, type BriefingTrack } from '../types';
import {
  calculateAdjustedDuration,
  clampPlaybackRate,
  formatDuration,
} from '../utils/briefingMath';

interface CommutePlayerBarProps {
  track: BriefingTrack | null;
  activeChapterIndex: number;
  isPlaying: boolean;
  isSynthesizing: boolean;
  currentTime: number;
  duration: number;
  playbackRate: number;
  stopAfterTrack: boolean;
  onTogglePlayPause: () => void;
  onSeek: (seconds: number) => void;
  onSkipBy: (delta: number) => void;
  onPrevious: () => void;
  onNext: () => void;
  onChangeRate: (rate: number) => void;
  onToggleStopAfterTrack: () => void;
  onOpenCommuteMode: () => void;
}

export function CommutePlayerBar({
  track,
  activeChapterIndex,
  isPlaying,
  isSynthesizing,
  currentTime,
  duration,
  playbackRate,
  stopAfterTrack,
  onTogglePlayPause,
  onSeek,
  onSkipBy,
  onPrevious,
  onNext,
  onChangeRate,
  onToggleStopAfterTrack,
  onOpenCommuteMode,
}: CommutePlayerBarProps) {
  const chapter = track?.chapters[activeChapterIndex];
  const safeDuration = Math.max(1, duration || chapter?.estimatedSeconds || 1);
  const remainingBase = Math.max(0, safeDuration - currentTime);
  const adjustedRemaining = calculateAdjustedDuration(remainingBase, playbackRate);
  const progressPercent = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));

  return (
    <div
      role="region"
      aria-label="Audio playback controls"
      className="hidden md:block fixed bottom-0 left-0 right-0 z-40 bg-slate-900 text-white border-t border-slate-800 px-6 py-3"
    >
      <div className="max-w-7xl mx-auto grid grid-cols-12 items-center gap-4">
        {/* Left: Now Playing Info */}
        <div className="col-span-4 min-w-0">
          {track ? (
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-white truncate" data-testid="player-track-title">
                {track.title}
              </p>
              <p className="text-xs text-slate-300 truncate">
                {chapter
                  ? `Ch. ${activeChapterIndex + 1}/${track.chapters.length}: ${chapter.title}`
                  : 'Ready to play'}
                <span aria-hidden="true"> · </span>
                <span className="font-mono tabular-nums text-slate-200" data-testid="player-adjusted-remaining">
                  {formatDuration(adjustedRemaining)} left at {playbackRate}×
                </span>
              </p>
            </div>
          ) : (
            <p className="text-sm text-slate-400">Select a briefing to start listening</p>
          )}
        </div>

        {/* Center: Transport & Scrubber */}
        <div className="col-span-4 flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onPrevious}
              disabled={!track}
              aria-label="Previous chapter or briefing"
              className="p-2 text-slate-300 hover:text-white disabled:opacity-40 rounded-lg transition-colors"
            >
              <SkipBack className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onSkipBy(-15)}
              disabled={!track}
              aria-label="Rewind 15 seconds"
              className="inline-flex items-center gap-0.5 px-2 py-1.5 text-xs font-mono text-slate-300 hover:text-white disabled:opacity-40 rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>15</span>
            </button>
            <button
              type="button"
              onClick={onTogglePlayPause}
              disabled={!track || isSynthesizing}
              aria-label={isPlaying ? 'Pause playback' : 'Play briefing'}
              data-testid="player-play-pause"
              className="w-10 h-10 rounded-full bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400"
            >
              {isSynthesizing ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : isPlaying ? (
                <Pause className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Play className="w-4 h-4 ml-0.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onSkipBy(30)}
              disabled={!track}
              aria-label="Forward 30 seconds"
              className="inline-flex items-center gap-0.5 px-2 py-1.5 text-xs font-mono text-slate-300 hover:text-white disabled:opacity-40 rounded-lg transition-colors"
            >
              <span>30</span>
              <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!track}
              aria-label="Next chapter or briefing"
              className="p-2 text-slate-300 hover:text-white disabled:opacity-40 rounded-lg transition-colors"
            >
              <SkipForward className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="w-full flex items-center gap-2.5">
            <span className="font-mono text-[11px] text-slate-300 tabular-nums w-10 text-right">
              {formatDuration(currentTime)}
            </span>
            <input
              type="range"
              aria-label="Playback position"
              min={0}
              max={safeDuration}
              step={0.5}
              value={Math.min(currentTime, safeDuration)}
              onChange={(e) => onSeek(Number(e.target.value))}
              style={{
                background: `linear-gradient(to right, #3b82f6 ${progressPercent}%, #334155 ${progressPercent}%)`,
              }}
              className="audio-scrubber flex-1 h-1 rounded-full"
            />
            <span className="font-mono text-[11px] text-slate-300 tabular-nums w-10">
              {formatDuration(safeDuration)}
            </span>
          </div>
        </div>

        {/* Right: Speed Controls & Commute Mode */}
        <div className="col-span-4 flex items-center justify-end gap-2">
          <div className="flex items-center bg-slate-800 rounded-lg p-0.5" role="group" aria-label="Playback speed presets">
            <button
              type="button"
              onClick={() => onChangeRate(clampPlaybackRate(playbackRate - 0.05))}
              aria-label="Decrease playback speed"
              className="p-1.5 text-slate-300 hover:text-white rounded"
            >
              <Minus className="w-3 h-3" aria-hidden="true" />
            </button>
            {SPEED_PRESETS.filter((s) => s !== 0.75 && s !== 1.75).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onChangeRate(preset)}
                className={`px-2 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap ${
                  playbackRate === preset
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {preset}×
              </button>
            ))}
            <button
              type="button"
              onClick={() => onChangeRate(clampPlaybackRate(playbackRate + 0.05))}
              aria-label="Increase playback speed"
              className="p-1.5 text-slate-300 hover:text-white rounded"
            >
              <Plus className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleStopAfterTrack}
            aria-pressed={stopAfterTrack}
            title="Stop after current briefing finishes"
            aria-label={stopAfterTrack ? 'Stop after track enabled' : 'Auto-advance queue enabled'}
            className={`p-2 rounded-lg border transition-colors ${
              stopAfterTrack
                ? 'border-blue-500 bg-blue-600/20 text-blue-300'
                : 'border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <TimerOff className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenCommuteMode}
            aria-label="Open distraction-free commute player"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Commute</span>
          </button>
        </div>
      </div>
    </div>
  );
}
