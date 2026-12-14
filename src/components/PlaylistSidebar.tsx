import { useState, type ChangeEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ImagePlus,
  Loader2,
  Play,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { BriefingTrack, QueueFilter, SemanticMatchResult, TriageScoreResult } from '../types';
import {
  calculateAdjustedDuration,
  calculateTotalPlaylistSeconds,
  computeCommuteFit,
  formatDuration,
  formatHumanMinutes,
  getTrackTotalSeconds,
} from '../utils/briefingMath';

interface PlaylistSidebarProps {
  tracks: BriefingTrack[];
  activeTrackId: string | null;
  isPlaying: boolean;
  playbackRate: number;
  commuteMinutes: number;
  filter: QueueFilter;
  searchQuery: string;
  onChangeFilter: (filter: QueueFilter) => void;
  onChangeSearch: (query: string) => void;
  onChangeCommuteMinutes: (minutes: number) => void;
  onSelectTrack: (trackId: string) => void;
  onPlayTrack: (track: BriefingTrack) => void;
  onReorderTrack: (trackId: string, direction: 'up' | 'down') => void;
  onTogglePlayed: (trackId: string) => void;
  onDeleteTrack: (trackId: string) => void;
  onClearPlayed: () => void;
  onCreateNew: () => void;
  onApplyTriageResults: (results: TriageScoreResult[]) => void;
  onSortByPriority: () => void;
}

const COMMUTE_TARGETS = [15, 30, 45, 60] as const;

const BUCKET_LABELS: Record<string, string> = {
  markets_macro: 'Markets',
  engineering_ai: 'Engineering & AI',
  policy_strategy: 'Strategy',
  general_brief: 'Briefing',
};

export function PlaylistSidebar({
  tracks,
  activeTrackId,
  isPlaying,
  playbackRate,
  commuteMinutes,
  filter,
  searchQuery,
  onChangeFilter,
  onChangeSearch,
  onChangeCommuteMinutes,
  onSelectTrack,
  onPlayTrack,
  onReorderTrack,
  onTogglePlayed,
  onDeleteTrack,
  onClearPlayed,
  onCreateNew,
  onApplyTriageResults,
  onSortByPriority,
}: PlaylistSidebarProps) {
  const [semanticMode, setSemanticMode] = useState(false);
  const [semanticScores, setSemanticScores] = useState<Record<string, number> | null>(null);
  const [semanticMedia, setSemanticMedia] = useState<File | null>(null);
  const [isSearchingSemantic, setIsSearchingSemantic] = useState(false);
  const [isTriaging, setIsTriaging] = useState(false);
  const [sidebarError, setSidebarError] = useState<string | null>(null);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  let filteredTracks = tracks.filter((track) => {
    if (filter === 'unplayed' && track.played) return false;
    if (filter === 'completed' && !track.played) return false;
    if (!semanticMode && normalizedQuery) {
      const matchTitle = track.title.toLowerCase().includes(normalizedQuery);
      const matchSummary = track.summary.toLowerCase().includes(normalizedQuery);
      const matchCategory = track.sourceCategory.toLowerCase().includes(normalizedQuery);
      if (!matchTitle && !matchSummary && !matchCategory) return false;
    }
    return true;
  });

  if (semanticMode && semanticScores) {
    filteredTracks = [...filteredTracks].sort(
      (a, b) => (semanticScores[b.id] ?? 0) - (semanticScores[a.id] ?? 0)
    );
  }

  const handleRunSemanticMatch = async () => {
    if (!searchQuery.trim() && !semanticMedia) {
      setSidebarError('Enter a search concept or attach an audio/image reference to run Smart Match.');
      return;
    }
    setSidebarError(null);
    setIsSearchingSemantic(true);

    try {
      const candidates = tracks.slice(0, 25).map((t) => ({
        id: t.id,
        text: `${t.title}. ${t.sourceCategory}. ${t.summary}`,
      }));

      let response: Response;
      if (semanticMedia) {
        const formData = new FormData();
        formData.append('query', searchQuery.trim());
        formData.append('candidates', JSON.stringify(candidates));
        formData.append('media', semanticMedia);
        response = await fetch('/api/search-match', { method: 'POST', body: formData });
      } else {
        response = await fetch('/api/search-match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: searchQuery.trim(), candidates }),
        });
      }

      const data = (await response.json().catch(() => ({}))) as {
        matches?: SemanticMatchResult[];
        error?: string;
      };
      if (!response.ok || !Array.isArray(data.matches)) {
        throw new Error(data.error || 'Could not compute semantic matches.');
      }

      const map: Record<string, number> = {};
      data.matches.forEach((m) => {
        map[m.id] = m.similarity;
      });
      setSemanticScores(map);
      setSemanticMode(true);
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : 'Smart Match search failed.');
    } finally {
      setIsSearchingSemantic(false);
    }
  };

  const handleRunTriage = async () => {
    if (tracks.length === 0) return;
    setSidebarError(null);
    setIsTriaging(true);
    try {
      const items = tracks.slice(0, 20).map((t) => ({
        id: t.id,
        title: t.title,
        summary: t.summary,
        sourceCategory: t.sourceCategory,
        sourceWordCount: t.sourceWordCount,
      }));
      const response = await fetch('/api/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        results?: TriageScoreResult[];
        error?: string;
      };
      if (!response.ok || !Array.isArray(data.results)) {
        throw new Error(data.error || 'Could not score and categorize playlist.');
      }
      onApplyTriageResults(data.results);
    } catch (err) {
      setSidebarError(err instanceof Error ? err.message : 'Playlist triage failed.');
    } finally {
      setIsTriaging(false);
    }
  };

  const handleMediaPick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setSemanticMedia(file);
    if (file) setSemanticMode(true);
  };

  const unplayedTotalSeconds = calculateTotalPlaylistSeconds(tracks, playbackRate, true);
  const commuteFit = computeCommuteFit(tracks, commuteMinutes, playbackRate);
  const playedCount = tracks.filter((t) => t.played).length;
  const hasTriageScores = tracks.some((t) => typeof t.priorityScore === 'number');

  return (
    <aside
      aria-label="Audio briefing playlist"
      className="flex flex-col bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Commute Target & Queue Summary */}
      <div className="p-4 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-slate-900">Commute Queue</h2>
          <span className="font-mono text-xs text-slate-600 tabular-nums">
            {formatDuration(unplayedTotalSeconds)} left at {playbackRate}×
          </span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600 whitespace-nowrap">Trip target</span>
          <div className="flex items-center gap-1 bg-slate-200/70 p-0.5 rounded-lg" role="group" aria-label="Commute duration target">
            {COMMUTE_TARGETS.map((mins) => (
              <button
                key={mins}
                type="button"
                onClick={() => onChangeCommuteMinutes(mins)}
                className={`px-2 py-1 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap ${
                  commuteMinutes === mins
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mins}m
              </button>
            ))}
          </div>
        </div>

        <p className="mt-2 text-xs text-slate-600">
          {commuteFit.fittedTrackIds.length === 0
            ? 'All queued briefings have been played.'
            : `${commuteFit.fittedTrackIds.length} ${
                commuteFit.fittedTrackIds.length === 1 ? 'briefing fits' : 'briefings fit'
              } (${formatHumanMinutes(commuteFit.fittedSeconds)}) in your ${commuteMinutes}-minute trip.`}
        </p>
      </div>

      {/* Search, Smart Match & Triage Controls */}
      <div className="p-3 border-b border-slate-200 space-y-2.5">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <label htmlFor="playlist-search" className="sr-only">
              Search briefings
            </label>
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="playlist-search"
              type="search"
              value={searchQuery}
              onChange={(e) => {
                onChangeSearch(e.target.value);
                if (!e.target.value && !semanticMedia) {
                  setSemanticScores(null);
                  setSemanticMode(false);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && semanticMode) {
                  e.preventDefault();
                  void handleRunSemanticMatch();
                }
              }}
              placeholder={semanticMode ? 'Describe topic or mood…' : 'Search playlist…'}
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
            />
          </div>

          <label
            title="Attach reference image or audio clip for multimodal Smart Match"
            className="p-2 text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer transition-colors shrink-0"
          >
            <ImagePlus className="w-4 h-4" aria-hidden="true" />
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,audio/mpeg,audio/wav,audio/mp4"
              onChange={handleMediaPick}
              className="sr-only"
            />
          </label>

          <button
            type="button"
            disabled={isSearchingSemantic || tracks.length === 0}
            onClick={() => void handleRunSemanticMatch()}
            title="Rank playlist using Gemini semantic embeddings"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isSearchingSemantic ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Match</span>
          </button>
        </div>

        {(semanticMedia || semanticScores) && (
          <div className="flex items-center justify-between text-xs text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200">
            <span className="truncate">
              {semanticMedia ? `Ref: ${semanticMedia.name}` : 'Ranked by semantic similarity'}
            </span>
            <button
              type="button"
              onClick={() => {
                setSemanticMedia(null);
                setSemanticScores(null);
                setSemanticMode(false);
              }}
              className="text-slate-500 hover:text-slate-900 ml-2 shrink-0"
              aria-label="Clear semantic match"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg" role="group" aria-label="Filter playlist">
            {(['all', 'unplayed', 'completed'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => onChangeFilter(tab)}
                className={`px-2 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  filter === tab
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isTriaging || tracks.length === 0}
              onClick={() => void handleRunTriage()}
              title="Score depth and urgency using Gemini Decisions"
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md whitespace-nowrap"
            >
              {isTriaging ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : (
                <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
              )}
              <span>Triage</span>
            </button>

            {hasTriageScores && (
              <button
                type="button"
                onClick={onSortByPriority}
                title="Sort playlist by urgency and rubric score"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap"
              >
                <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                <span>Priority</span>
              </button>
            )}

            {playedCount > 0 && (
              <button
                type="button"
                onClick={onClearPlayed}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap px-1.5 py-1 rounded"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {sidebarError && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-2.5 py-1.5">
            {sidebarError}
          </p>
        )}
      </div>

      {/* Queue List */}
      <div className="divide-y divide-slate-200 max-h-[540px] overflow-y-auto" data-testid="playlist-list">
        {filteredTracks.length === 0 ? (
          <div className="p-6 text-center space-y-3">
            <p className="text-sm text-slate-600">
              {tracks.length === 0
                ? 'Your commute playlist is empty. Paste an article or upload a document to create your first briefing.'
                : 'No briefings match your current filter.'}
            </p>
            <button
              type="button"
              onClick={tracks.length === 0 ? onCreateNew : () => { onChangeFilter('all'); onChangeSearch(''); }}
              className="inline-flex items-center justify-center px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
            >
              {tracks.length === 0 ? 'Add First Briefing' : 'Reset Filters'}
            </button>
          </div>
        ) : (
          filteredTracks.map((track) => {
            const globalIndex = tracks.findIndex((t) => t.id === track.id);
            const isSelected = track.id === activeTrackId;
            const adjustedSec = calculateAdjustedDuration(getTrackTotalSeconds(track), playbackRate);
            const fitsCommute = !track.played && commuteFit.fittedTrackIds.includes(track.id);
            const matchPct =
              semanticMode && semanticScores && typeof semanticScores[track.id] === 'number'
                ? Math.round(semanticScores[track.id] * 100)
                : null;
            const bucketLabel = track.priorityCategory
              ? BUCKET_LABELS[track.priorityCategory] ?? track.priorityCategory
              : null;

            return (
              <div
                key={track.id}
                data-testid={`playlist-item-${track.id}`}
                className={`p-3.5 transition-colors ${
                  isSelected ? 'bg-blue-50/70' : 'bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => onPlayTrack(track)}
                    aria-label={`Play ${track.title}`}
                    className={`mt-0.5 w-9 h-9 min-w-[36px] rounded-lg flex items-center justify-center transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 ${
                      isSelected && isPlaying
                        ? 'bg-blue-700 text-white'
                        : isSelected
                          ? 'bg-blue-100 text-blue-800 hover:bg-blue-200'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {isSelected && isPlaying ? (
                      <Volume2 className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Play className="w-4 h-4 ml-0.5" aria-hidden="true" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onSelectTrack(track.id)}
                      className="text-left w-full focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
                    >
                      <p
                        className={`text-sm font-semibold leading-snug line-clamp-2 ${
                          track.played ? 'text-slate-500' : 'text-slate-900'
                        }`}
                      >
                        {track.title}
                      </p>
                    </button>

                    <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500">
                      <span className="font-mono tabular-nums text-slate-700 font-medium">
                        {formatDuration(adjustedSec)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {track.chapters.length} {track.chapters.length === 1 ? 'ch' : 'chs'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{track.voice}</span>
                      {fitsCommute && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 font-medium">In commute</span>
                        </>
                      )}
                      {matchPct !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-blue-700 font-semibold">
                            {matchPct}% match
                          </span>
                        </>
                      )}
                      {typeof track.priorityScore === 'number' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-slate-700">
                            {track.isUrgent ? 'Urgent' : 'Standard'}
                            {bucketLabel ? ` · ${bucketLabel}` : ''} · {Math.round(track.priorityScore * 100)}/100
                          </span>
                        </>
                      )}
                      {track.played && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-500 font-medium">Played</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Queue item actions */}
                <div className="mt-2.5 pl-12 flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onReorderTrack(track.id, 'up')}
                      disabled={globalIndex === 0}
                      aria-label={`Move "${track.title}" up`}
                      className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-30 disabled:pointer-events-none"
                    >
                      <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onReorderTrack(track.id, 'down')}
                      disabled={globalIndex === tracks.length - 1}
                      aria-label={`Move "${track.title}" down`}
                      className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded disabled:opacity-30 disabled:pointer-events-none"
                    >
                      <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onTogglePlayed(track.id)}
                      aria-label={
                        track.played
                          ? `Mark "${track.title}" as unplayed`
                          : `Mark "${track.title}" as played`
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 text-xs rounded transition-colors ${
                        track.played
                          ? 'text-blue-700 bg-blue-50 hover:bg-blue-100'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      <span>{track.played ? 'Unplay' : 'Done'}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteTrack(track.id)}
                    aria-label={`Remove "${track.title}"`}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
