import { useState } from 'react';
import { Check, Download, ExternalLink, FolderUp, Loader2, Pause, Play, Volume2 } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { useFirebase } from './FirebaseProvider';
import { VOICE_OPTIONS, type BriefingTrack, type VoiceId } from '../types';
import { getAudioCacheKey } from '../utils/audioStorage';
import {
  calculateAdjustedDuration,
  formatDuration,
  formatFormatLabel,
  getChapterDurationSeconds,
  getTrackTotalSeconds,
} from '../utils/briefingMath';

interface BriefingReaderProps {
  track: BriefingTrack | null;
  activeChapterIndex: number;
  isPlaying: boolean;
  isSynthesizing: boolean;
  synthesizingLabel: string | null;
  playbackRate: number;
  cachedKeys: Set<string>;
  onPlayChapter: (track: BriefingTrack, chapterIndex: number) => void;
  onTogglePlayPause: () => void;
  onPrecacheTrack: (track: BriefingTrack) => void;
  onTogglePlayed: (trackId: string) => void;
  onChangeTrackVoice: (trackId: string, voice: VoiceId) => void;
  onCreateNew: () => void;
}

export function BriefingReader({
  track,
  activeChapterIndex,
  isPlaying,
  isSynthesizing,
  synthesizingLabel,
  playbackRate,
  cachedKeys,
  onPlayChapter,
  onTogglePlayPause,
  onPrecacheTrack,
  onTogglePlayed,
  onChangeTrackVoice,
  onCreateNew,
}: BriefingReaderProps) {
  const { driveAccessToken, connectGoogleDrive } = useFirebase();
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);
  const [isSavingDrive, setIsSavingDrive] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [savedDriveDoc, setSavedDriveDoc] = useState<{
    trackId: string;
    name: string;
    webViewLink?: string;
  } | null>(null);

  if (!track) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
        <h1 className="font-display text-2xl font-bold text-slate-900">No briefing selected</h1>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Select a briefing from your commute queue or paste an article or research notes to generate a new audio episode.
        </p>
        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex items-center justify-center px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
        >
          Add New Article
        </button>
      </section>
    );
  }

  const baseSeconds = getTrackTotalSeconds(track);
  const adjustedTotalSeconds = calculateAdjustedDuration(baseSeconds, playbackRate);
  const cachedChapterCount = track.chapters.filter((ch) =>
    cachedKeys.has(getAudioCacheKey(track.id, ch.id, track.voice))
  ).length;
  const allChaptersCached = cachedChapterCount === track.chapters.length && track.chapters.length > 0;

  const handleRequestSaveToDrive = async () => {
    setDriveError(null);
    if (!driveAccessToken) {
      const token = await connectGoogleDrive();
      if (!token) return;
    }
    setConfirmSaveOpen(true);
  };

  const handleConfirmSaveToDrive = async () => {
    const token = driveAccessToken;
    if (!token) {
      setConfirmSaveOpen(false);
      setDriveError('Connect Google Drive first to save this briefing script.');
      return;
    }

    setIsSavingDrive(true);
    setDriveError(null);
    try {
      const res = await fetch('/api/drive/save-briefing', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: track.title,
          summary: track.summary,
          chapters: track.chapters,
          format: formatFormatLabel(track.format),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        file?: { id?: string; name?: string; webViewLink?: string };
        error?: string;
      };
      if (!res.ok || !data.file) {
        throw new Error(data.error || 'Could not save briefing to Google Drive.');
      }
      setSavedDriveDoc({
        trackId: track.id,
        name: data.file.name || `${track.title} — Rubum AI Briefing`,
        webViewLink: data.file.webViewLink,
      });
      setConfirmSaveOpen(false);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Failed to save to Google Drive.');
      setConfirmSaveOpen(false);
    } finally {
      setIsSavingDrive(false);
    }
  };

  return (
    <section
      aria-labelledby="active-briefing-title"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Briefing Editorial Header */}
      <div className="p-5 md:p-7 border-b border-slate-200 space-y-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-slate-500">
          <span className="text-slate-700">{track.sourceCategory}</span>
          <span aria-hidden="true">·</span>
          <span>{formatFormatLabel(track.format)}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{track.sourceWordCount.toLocaleString()} source words</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-slate-800">
            {formatDuration(adjustedTotalSeconds)} at {playbackRate}×
          </span>
          {allChaptersCached && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-blue-700 font-semibold">Saved offline</span>
            </>
          )}
        </div>

        <h1
          id="active-briefing-title"
          className="font-display text-2xl md:text-3xl font-bold text-slate-900 leading-tight [text-wrap:balance]"
        >
          {track.title}
        </h1>

        <p className="text-sm md:text-base text-slate-600 leading-relaxed max-w-3xl">
          {track.summary}
        </p>

        {/* Action Toolbar */}
        <div className="pt-2 flex flex-wrap xl:flex-nowrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (isPlaying) {
                onTogglePlayPause();
              } else {
                onPlayChapter(track, activeChapterIndex);
              }
            }}
            disabled={isSynthesizing}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isPlaying ? (
              <>
                <Pause className="w-4 h-4" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 ml-0.5" aria-hidden="true" />
                <span>{isSynthesizing ? 'Narrating…' : 'Play Briefing'}</span>
              </>
            )}
          </button>

          {!allChaptersCached && (
            <button
              type="button"
              onClick={() => onPrecacheTrack(track)}
              disabled={isSynthesizing}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Prepare Audio ({cachedChapterCount}/{track.chapters.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleRequestSaveToDrive()}
            disabled={isSavingDrive}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isSavingDrive ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <FolderUp className="w-4 h-4 text-slate-600" aria-hidden="true" />
            )}
            <span>Save to Drive</span>
          </button>

          <button
            type="button"
            onClick={() => onTogglePlayed(track.id)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              track.played
                ? 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Check className="w-4 h-4" aria-hidden="true" />
            <span>{track.played ? 'Played' : 'Mark Played'}</span>
          </button>

          <div className="flex items-center gap-2 xl:ml-auto shrink-0">
            <label htmlFor="reader-voice-select" className="text-xs font-medium text-slate-500 whitespace-nowrap">
              Voice
            </label>
            <select
              id="reader-voice-select"
              value={track.voice}
              onChange={(e) => onChangeTrackVoice(track.id, e.target.value as VoiceId)}
              className="w-36 px-2.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 truncate"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({v.tone})
                </option>
              ))}
            </select>
          </div>
        </div>

        {driveError && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {driveError}
          </p>
        )}

        {savedDriveDoc && savedDriveDoc.trackId === track.id && (
          <div className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <span>Saved &ldquo;{savedDriveDoc.name}&rdquo; to your Google Drive.</span>
            {savedDriveDoc.webViewLink && (
              <a
                href={savedDriveDoc.webViewLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 underline font-semibold"
              >
                <span>Open in Google Drive</span>
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            )}
          </div>
        )}

        {isSynthesizing && synthesizingLabel && (
          <p className="text-xs font-medium text-blue-700" role="status">
            {synthesizingLabel}
          </p>
        )}
      </div>

      <ConfirmDialog
        open={confirmSaveOpen}
        title="Save Briefing Script to Google Drive?"
        description={`Create a new Google Doc titled "${track.title} — Rubum AI Briefing" containing all ${track.chapters.length} chapters in your Google Drive?`}
        confirmLabel="Save to Drive"
        isBusy={isSavingDrive}
        onConfirm={() => void handleConfirmSaveToDrive()}
        onCancel={() => setConfirmSaveOpen(false)}
      />

      {/* Chapters & Read-Along Transcript */}
      <div className="divide-y divide-slate-200" data-testid="chapter-list">
        {track.chapters.map((chapter, index) => {
          const isCurrentChapter = index === activeChapterIndex;
          const isChapterPlaying = isCurrentChapter && isPlaying;
          const isCached = cachedKeys.has(getAudioCacheKey(track.id, chapter.id, track.voice));
          const chSeconds = calculateAdjustedDuration(getChapterDurationSeconds(chapter), playbackRate);

          return (
            <article
              key={chapter.id}
              data-testid={`chapter-item-${index}`}
              className={`p-5 md:px-7 md:py-6 transition-colors ${
                isCurrentChapter ? 'bg-blue-50/40' : 'bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-700">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatDuration(chSeconds)}</span>
                    <span aria-hidden="true">·</span>
                    <span className={isCached ? 'text-blue-700 font-medium' : 'text-slate-500'}>
                      {isCached ? 'Audio ready' : 'Generates on play'}
                    </span>
                  </div>
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    {chapter.title}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (isChapterPlaying) {
                      onTogglePlayPause();
                    } else {
                      onPlayChapter(track, index);
                    }
                  }}
                  aria-label={`${isChapterPlaying ? 'Pause' : 'Play'} chapter ${index + 1}: ${chapter.title}`}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    isChapterPlaying
                      ? 'bg-blue-700 text-white'
                      : isCurrentChapter
                        ? 'bg-blue-100 text-blue-800 hover:bg-blue-200'
                        : 'bg-slate-100 text-slate-800 hover:bg-slate-200'
                  }`}
                >
                  {isChapterPlaying ? (
                    <>
                      <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Playing</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5 ml-0.5" aria-hidden="true" />
                      <span>Play Chapter</span>
                    </>
                  )}
                </button>
              </div>

              {/* Read-along narration prose */}
              {chapter.dialogue && chapter.dialogue.length > 0 ? (
                <div className="mt-3.5 space-y-2.5 text-sm leading-relaxed text-slate-700 max-w-3xl">
                  {chapter.dialogue.map((line, lIdx) => (
                    <p key={lIdx}>
                      <span className="font-semibold text-slate-900">{line.speaker}: </span>
                      <span>{line.text.replace(/\|([^|]+)\|/g, '$1')}</span>
                    </p>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-sm leading-relaxed text-slate-700 max-w-3xl whitespace-pre-line">
                  {chapter.narrationText}
                </p>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
