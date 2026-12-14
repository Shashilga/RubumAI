import {
  ArrowLeft,
  ListVideo,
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
  getChapterDurationSeconds,
} from '../utils/briefingMath';

interface CommuteModeViewProps {
  track: BriefingTrack | null;
  upNextTracks: BriefingTrack[];
  activeChapterIndex: number;
  isPlaying: boolean;
  isSynthesizing: boolean;
  synthesizingLabel: string | null;
  currentTime: number;
  duration: number;
  playbackRate: number;
  stopAfterTrack: boolean;
  onTogglePlayPause: () => void;
  onPlayChapter: (track: BriefingTrack, chapterIndex: number) => void;
  onSeek: (seconds: number) => void;
  onSkipBy: (delta: number) => void;
  onPrevious: () => void;
  onNext: () => void;
  onChangeRate: (rate: number) => void;
  onToggleStopAfterTrack: () => void;
  onExitCommuteMode?: () => void;
}

export function CommuteModeView({
  track,
  upNextTracks,
  activeChapterIndex,
  isPlaying,
  isSynthesizing,
  synthesizingLabel,
  currentTime,
  duration,
  playbackRate,
  stopAfterTrack,
  onTogglePlayPause,
  onPlayChapter,
  onSeek,
  onSkipBy,
  onPrevious,
  onNext,
  onChangeRate,
  onToggleStopAfterTrack,
  onExitCommuteMode,
}: CommuteModeViewProps) {
  if (!track) {
    return (
      <section className="bg-slate-900 text-white rounded-2xl p-8 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold">No Briefing Queued</h1>
        <p className="text-sm text-slate-300">
          Add an article or select a briefing from your playlist to start Commute Mode.
        </p>
      </section>
    );
  }

  const chapter = track.chapters[activeChapterIndex];
  const safeDuration = Math.max(1, duration || chapter?.estimatedSeconds || 1);
  const remainingAdjusted = calculateAdjustedDuration(Math.max(0, safeDuration - currentTime), playbackRate);
  const progressPercent = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));

  return (
    <section
      aria-label="Commute player cockpit"
      className="bg-slate-900 text-white rounded-2xl p-5 md:p-8 border border-slate-800 space-y-6"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-4">
        {onExitCommuteMode ? (
          <button
            type="button"
            onClick={onExitCommuteMode}
            className="inline-flex items-center gap-2 min-h-[44px] px-3 py-2 text-sm font-medium text-slate-200 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Studio</span>
          </button>
        ) : (
          <span className="text-xs font-medium text-slate-400">Commute Player</span>
        )}

        <button
          type="button"
          onClick={onToggleStopAfterTrack}
          aria-pressed={stopAfterTrack}
          className={`inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors ${
            stopAfterTrack
              ? 'border-blue-500 bg-blue-600/20 text-blue-200'
              : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
          }`}
        >
          {stopAfterTrack ? (
            <TimerOff className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ListVideo className="w-4 h-4" aria-hidden="true" />
          )}
          <span>{stopAfterTrack ? 'Stop After Track: On' : 'Auto-Advance Queue'}</span>
        </button>
      </div>

      {/* Title & Chapter Metadata */}
      <div className="space-y-2 max-w-2xl">
        <p className="text-xs font-medium text-slate-400">
          {track.sourceCategory} · Voice: {track.voice} · Chapter {activeChapterIndex + 1} of{' '}
          {track.chapters.length}
        </p>
        <h1 className="font-display text-2xl md:text-3xl font-bold leading-tight [text-wrap:balance]">
          {track.title}
        </h1>
        {chapter && <p className="text-sm md:text-base text-blue-300 font-medium">{chapter.title}</p>}
        {isSynthesizing && synthesizingLabel && (
          <p className="text-xs text-blue-300" role="status">
            {synthesizingLabel}
          </p>
        )}
      </div>

      {/* Scrubber */}
      <div className="space-y-2">
        <input
          type="range"
          aria-label="Commute playback scrubber"
          min={0}
          max={safeDuration}
          step={0.5}
          value={Math.min(currentTime, safeDuration)}
          onChange={(e) => onSeek(Number(e.target.value))}
          style={{
            background: `linear-gradient(to right, #3b82f6 ${progressPercent}%, #334155 ${progressPercent}%)`,
          }}
          className="audio-scrubber w-full h-1.5 rounded-full"
        />
        <div className="flex items-center justify-between text-xs font-mono text-slate-300 tabular-nums">
          <span>{formatDuration(currentTime)}</span>
          <span data-testid="commute-time-remaining">
            {formatDuration(remainingAdjusted)} remaining at {playbackRate}×
          </span>
          <span>{formatDuration(safeDuration)}</span>
        </div>
      </div>

      {/* Large Thumb-Friendly Transport Controls */}
      <div className="flex items-center justify-center gap-3 md:gap-6 py-2">
        <button
          type="button"
          onClick={onPrevious}
          aria-label="Previous chapter"
          className="min-w-[48px] min-h-[48px] rounded-xl bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-200 transition-colors"
        >
          <SkipBack className="w-5 h-5" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onSkipBy(-15)}
          aria-label="Rewind 15 seconds"
          className="min-w-[56px] min-h-[48px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 inline-flex items-center justify-center gap-1 font-mono text-sm font-semibold text-slate-200 transition-colors"
        >
          <RotateCcw className="w-4 h-4" aria-hidden="true" />
          <span>15</span>
        </button>

        <button
          type="button"
          onClick={onTogglePlayPause}
          disabled={isSynthesizing}
          aria-label={isPlaying ? 'Pause' : 'Play'}
          className="w-16 h-16 rounded-full bg-blue-600 hover:bg-blue-500 disabled:opacity-60 flex items-center justify-center text-white shadow-lg transition-colors"
        >
          {isSynthesizing ? (
            <Loader2 className="w-6 h-6 animate-spin" aria-hidden="true" />
          ) : isPlaying ? (
            <Pause className="w-7 h-7" aria-hidden="true" />
          ) : (
            <Play className="w-7 h-7 ml-0.5" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={() => onSkipBy(30)}
          aria-label="Forward 30 seconds"
          className="min-w-[56px] min-h-[48px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 inline-flex items-center justify-center gap-1 font-mono text-sm font-semibold text-slate-200 transition-colors"
        >
          <span>30</span>
          <RotateCw className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onNext}
          aria-label="Next chapter"
          className="min-w-[48px] min-h-[48px] rounded-xl bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-200 transition-colors"
        >
          <SkipForward className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {/* Full Speed Controls */}
      <div className="bg-slate-800/70 border border-slate-700/80 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-300">Playback Speed</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeRate(clampPlaybackRate(playbackRate - 0.05))}
              aria-label="Decrease speed by 0.05"
              className="min-w-[36px] min-h-[36px] rounded-lg bg-slate-700 hover:bg-slate-600 flex items-center justify-center text-white"
            >
              <Minus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <span className="font-mono text-sm font-semibold text-white tabular-nums min-w-[48px] text-center" data-testid="commute-speed-value">
              {playbackRate.toFixed(2).replace(/\.00$/, '.0')}×
            </span>
            <button
              type="button"
              onClick={() => onChangeRate(clampPlaybackRate(playbackRate + 0.05))}
              aria-label="Increase speed by 0.05"
              className="min-w-[36px] min-h-[36px] rounded-lg bg-slate-700 hover:bg-slate-600 flex items-center justify-center text-white"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2" role="group" aria-label="Speed presets">
          {SPEED_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => onChangeRate(preset)}
              className={`min-h-[44px] text-xs font-mono font-semibold rounded-lg transition-colors ${
                playbackRate === preset
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
              }`}
            >
              {preset}×
            </button>
          ))}
        </div>
      </div>

      {/* Chapters & Up Next */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-slate-800">
        <div>
          <h2 className="text-xs font-semibold text-slate-400 mb-2.5">Chapters in This Briefing</h2>
          <div className="space-y-1.5">
            {track.chapters.map((ch, idx) => {
              const active = idx === activeChapterIndex;
              const adj = calculateAdjustedDuration(getChapterDurationSeconds(ch), playbackRate);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onPlayChapter(track, idx)}
                  className={`w-full min-h-[44px] px-3 py-2 rounded-lg text-left flex items-center justify-between gap-3 transition-colors ${
                    active ? 'bg-blue-600/25 text-white border border-blue-500/40' : 'bg-slate-800/60 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <span className="text-sm truncate">
                    {idx + 1}. {ch.title}
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                    {formatDuration(adj)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <h2 className="text-xs font-semibold text-slate-400 mb-2.5">Up Next in Commute</h2>
          {upNextTracks.length === 0 ? (
            <p className="text-sm text-slate-400">This is the last briefing in your queue.</p>
          ) : (
            <div className="space-y-1.5">
              {upNextTracks.slice(0, 4).map((next) => (
                <button
                  key={next.id}
                  type="button"
                  onClick={() => onPlayChapter(next, 0)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-slate-800/60 hover:bg-slate-800 text-left flex items-center justify-between gap-3 transition-colors"
                >
                  <span className="text-sm text-slate-200 truncate">{next.title}</span>
                  <span className="font-mono text-xs text-slate-400 shrink-0">
                    {next.chapters.length} ch
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
