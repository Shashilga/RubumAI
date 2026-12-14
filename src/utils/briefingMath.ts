import type { BriefingChapter, BriefingFormat, BriefingTrack } from '../types';

export const DEFAULT_SPEECH_WPM = 155;
export const MIN_ARTICLE_CHARS = 40;
export const MAX_ARTICLE_CHARS = 80000;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function estimateSpeechSeconds(text: string, wpm = DEFAULT_SPEECH_WPM): number {
  const words = countWords(text);
  if (words === 0) return 0;
  const safeWpm = Math.max(60, wpm);
  return Math.max(5, Math.round((words / safeWpm) * 60));
}

export function formatDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '0:00';
  }
  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatHumanMinutes(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return '0 min';
  }
  const mins = Math.max(1, Math.round(totalSeconds / 60));
  return `${mins} min`;
}

export function clampPlaybackRate(rate: number): number {
  if (!Number.isFinite(rate)) return 1.0;
  const clamped = Math.min(2.5, Math.max(0.5, rate));
  return Math.round(clamped * 20) / 20;
}

export function calculateAdjustedDuration(seconds: number, playbackRate: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  const safeRate = clampPlaybackRate(playbackRate);
  return Math.max(1, Math.round(seconds / safeRate));
}

export function getChapterDurationSeconds(chapter: BriefingChapter): number {
  return chapter.actualDurationSeconds && chapter.actualDurationSeconds > 0
    ? chapter.actualDurationSeconds
    : chapter.estimatedSeconds;
}

export function getTrackTotalSeconds(track: BriefingTrack): number {
  return track.chapters.reduce((sum, ch) => sum + getChapterDurationSeconds(ch), 0);
}

export function calculateTotalPlaylistSeconds(
  tracks: BriefingTrack[],
  playbackRate = 1.0,
  onlyUnplayed = false
): number {
  const filtered = onlyUnplayed ? tracks.filter((t) => !t.played) : tracks;
  const baseSeconds = filtered.reduce((sum, track) => sum + getTrackTotalSeconds(track), 0);
  return calculateAdjustedDuration(baseSeconds, playbackRate);
}

export interface CommuteFitSummary {
  commuteTargetSeconds: number;
  fittedTrackIds: string[];
  fittedSeconds: number;
  remainingQueueSeconds: number;
}

export function computeCommuteFit(
  tracks: BriefingTrack[],
  commuteMinutes: number,
  playbackRate = 1.0
): CommuteFitSummary {
  const targetSeconds = Math.max(60, Math.round(commuteMinutes * 60));
  const unplayed = tracks.filter((t) => !t.played);
  const fittedTrackIds: string[] = [];
  let fittedSeconds = 0;
  let totalUnplayedSeconds = 0;

  for (const track of unplayed) {
    const adjusted = calculateAdjustedDuration(getTrackTotalSeconds(track), playbackRate);
    totalUnplayedSeconds += adjusted;
    if (fittedSeconds + adjusted <= targetSeconds || fittedTrackIds.length === 0) {
      fittedTrackIds.push(track.id);
      fittedSeconds += adjusted;
    }
  }

  return {
    commuteTargetSeconds: targetSeconds,
    fittedTrackIds,
    fittedSeconds,
    remainingQueueSeconds: Math.max(0, totalUnplayedSeconds - fittedSeconds),
  };
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export function validateArticleInput(rawText: string): ValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { valid: false, error: 'Paste an article, memo, or research notes before generating a briefing.' };
  }
  if (trimmed.length < MIN_ARTICLE_CHARS) {
    return {
      valid: false,
      error: `Please enter at least ${MIN_ARTICLE_CHARS} characters so Rubum AI has enough context to narrate.`,
    };
  }
  if (trimmed.length > MAX_ARTICLE_CHARS) {
    return {
      valid: false,
      error: `Text exceeds the ${MAX_ARTICLE_CHARS.toLocaleString()} character limit. Try splitting it into two briefings.`,
    };
  }
  return { valid: true };
}

export function cleanTextForNarration(rawText: string): string {
  return rawText
    .replace(/https?:\/\/\S+/g, '') // strip raw URLs
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // markdown links -> label
    .replace(/^#{1,6}\s+/gm, '') // markdown headings
    .replace(/[*_`~>]/g, '') // markdown formatting symbols
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function deriveTitleFromText(rawText: string, explicitTitle?: string): string {
  const custom = explicitTitle?.trim();
  if (custom) return custom;
  const firstLine = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => line.length >= 4);
  if (!firstLine) return 'Untitled Commute Briefing';
  return firstLine.length > 72 ? `${firstLine.slice(0, 69).trim()}…` : firstLine;
}

export function splitLongTextIntoChapters(
  rawText: string,
  title?: string,
  maxWordsPerChapter = 220
): { title: string; summary: string; chapters: BriefingChapter[] } {
  const cleaned = cleanTextForNarration(rawText);
  const derivedTitle = deriveTitleFromText(rawText, title);
  const paragraphs = cleaned
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let currentChunk = '';
  let currentWordCount = 0;

  for (const para of paragraphs) {
    const paraWords = countWords(para);
    if (currentWordCount > 0 && currentWordCount + paraWords > maxWordsPerChapter) {
      chunks.push(currentChunk.trim());
      currentChunk = para;
      currentWordCount = paraWords;
    } else {
      currentChunk = currentChunk ? `${currentChunk}\n\n${para}` : para;
      currentWordCount += paraWords;
    }
  }
  if (currentChunk.trim()) {
    chunks.push(currentChunk.trim());
  }

  const finalChunks = chunks.length > 0 ? chunks : [cleaned];
  const chapters: BriefingChapter[] = finalChunks.map((text, index) => ({
    id: `ch-${index + 1}`,
    title: finalChunks.length === 1 ? 'Full Briefing' : `Section ${index + 1}`,
    narrationText: text,
    estimatedSeconds: estimateSpeechSeconds(text),
  }));

  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0] || cleaned.slice(0, 140);
  const summary = firstSentence.length > 180 ? `${firstSentence.slice(0, 177).trim()}…` : firstSentence;

  return {
    title: derivedTitle,
    summary,
    chapters,
  };
}

export function reorderTrackList(
  tracks: BriefingTrack[],
  trackId: string,
  direction: 'up' | 'down'
): BriefingTrack[] {
  const index = tracks.findIndex((t) => t.id === trackId);
  if (index === -1) return tracks;
  const targetIndex = direction === 'up' ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= tracks.length) return tracks;
  const next = [...tracks];
  const [moved] = next.splice(index, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

export function formatFormatLabel(format: BriefingFormat): string {
  switch (format) {
    case 'digest':
      return 'Briefing Digest';
    case 'verbatim':
      return 'Verbatim Read';
    case 'podcast':
      return 'Two-Host Dialogue';
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

export function sortTracksByPriority(tracks: BriefingTrack[]): BriefingTrack[] {
  return [...tracks].sort((a, b) => {
    const urgentA = a.isUrgent ? 1 : 0;
    const urgentB = b.isUrgent ? 1 : 0;
    if (urgentA !== urgentB) return urgentB - urgentA;
    const scoreA = typeof a.priorityScore === 'number' ? a.priorityScore : -1;
    const scoreB = typeof b.priorityScore === 'number' ? b.priorityScore : -1;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return 0;
  });
}

export function sanitizeDocumentId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned || `doc-${Date.now()}`;
}

