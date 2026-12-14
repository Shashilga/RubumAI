import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateAdjustedDuration,
  calculateTotalPlaylistSeconds,
  clampPlaybackRate,
  cleanTextForNarration,
  computeCommuteFit,
  cosineSimilarity,
  countWords,
  deriveTitleFromText,
  estimateSpeechSeconds,
  formatDuration,
  reorderTrackList,
  sanitizeDocumentId,
  sortTracksByPriority,
  splitLongTextIntoChapters,
  validateArticleInput,
} from './briefingMath';
import type { BriefingTrack } from '../types';

const makeTrack = (id: string, seconds: number, played = false): BriefingTrack => ({
  id,
  title: `Track ${id}`,
  summary: 'Summary',
  sourceCategory: 'Research',
  sourceWordCount: 300,
  format: 'digest',
  voice: 'Kore',
  createdAt: '2026-12-12T08:00:00Z',
  played,
  chapters: [
    {
      id: `${id}-ch-1`,
      title: 'Part 1',
      narrationText: 'Sample narration text.',
      estimatedSeconds: seconds,
    },
  ],
});

test('countWords and estimateSpeechSeconds compute realistic durations', () => {
  assert.equal(countWords('   hello   world  '), 2);
  assert.equal(countWords(''), 0);
  // 155 words at 155 wpm = 60 seconds
  const words155 = Array.from({ length: 155 }, () => 'word').join(' ');
  assert.equal(estimateSpeechSeconds(words155, 155), 60);
});

test('formatDuration handles minutes, hours, and zero cleanly', () => {
  assert.equal(formatDuration(0), '0:00');
  assert.equal(formatDuration(-5), '0:00');
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(3661), '1:01:01');
});

test('clampPlaybackRate and calculateAdjustedDuration scale time accurately', () => {
  assert.equal(clampPlaybackRate(0.2), 0.5);
  assert.equal(clampPlaybackRate(3.0), 2.5);
  assert.equal(clampPlaybackRate(1.52), 1.5);
  assert.equal(calculateAdjustedDuration(180, 1.5), 120);
  assert.equal(calculateAdjustedDuration(180, 2.0), 90);
});

test('calculateTotalPlaylistSeconds and computeCommuteFit work across unplayed tracks', () => {
  const tracks = [
    makeTrack('a', 600, false), // 10m at 1.0x -> 5m at 2.0x
    makeTrack('b', 600, false), // 10m at 1.0x -> 5m at 2.0x
    makeTrack('c', 600, true),  // already played
  ];

  assert.equal(calculateTotalPlaylistSeconds(tracks, 1.0, false), 1800);
  assert.equal(calculateTotalPlaylistSeconds(tracks, 1.0, true), 1200);
  assert.equal(calculateTotalPlaylistSeconds(tracks, 2.0, true), 600);

  const fit = computeCommuteFit(tracks, 12, 1.0);
  assert.deepEqual(fit.fittedTrackIds, ['a']);
  assert.equal(fit.fittedSeconds, 600);
  assert.equal(fit.remainingQueueSeconds, 600);
});

test('validateArticleInput enforces required non-empty minimum length', () => {
  assert.equal(validateArticleInput('').valid, false);
  assert.equal(validateArticleInput('   ').valid, false);
  assert.equal(validateArticleInput('Too short').valid, false);
  const validText = 'This is a comprehensive research note about urban transit batteries and grid storage.';
  assert.equal(validateArticleInput(validText).valid, true);
});

test('cleanTextForNarration strips markdown syntax and raw URLs', () => {
  const raw = '# Heading\nRead more at https://example.com/paper and check [this study](https://foo.bar).';
  const cleaned = cleanTextForNarration(raw);
  assert.equal(cleaned.includes('https://'), false);
  assert.equal(cleaned.includes('#'), false);
  assert.equal(cleaned.includes('this study'), true);
});

test('deriveTitleFromText and splitLongTextIntoChapters segment long text cleanly', () => {
  const raw = [
    '# Solid-State Batteries in Urban Buses',
    Array.from({ length: 120 }, () => 'alpha').join(' '),
    Array.from({ length: 120 }, () => 'beta').join(' '),
  ].join('\n\n');

  assert.equal(deriveTitleFromText(raw), 'Solid-State Batteries in Urban Buses');
  const split = splitLongTextIntoChapters(raw, undefined, 140);
  assert.equal(split.chapters.length, 2);
  assert.equal(split.chapters[0].title, 'Section 1');
});

test('reorderTrackList moves tracks up and down within bounds', () => {
  const tracks = [makeTrack('1', 60), makeTrack('2', 60), makeTrack('3', 60)];
  const movedUp = reorderTrackList(tracks, '2', 'up');
  assert.deepEqual(movedUp.map((t) => t.id), ['2', '1', '3']);
  const movedDown = reorderTrackList(movedUp, '2', 'down');
  assert.deepEqual(movedDown.map((t) => t.id), ['1', '2', '3']);
  // Boundary no-op
  assert.deepEqual(reorderTrackList(tracks, '1', 'up').map((t) => t.id), ['1', '2', '3']);
});

test('cosineSimilarity computes normalized similarity accurately', () => {
  assert.equal(Math.round(cosineSimilarity([1, 0], [1, 0]) * 1000) / 1000, 1);
  assert.equal(Math.round(cosineSimilarity([1, 0], [0, 1]) * 1000) / 1000, 0);
  assert.equal(cosineSimilarity([1, 2], [1]), 0);
  assert.equal(cosineSimilarity([], []), 0);
});

test('sortTracksByPriority ranks urgent and higher-scored tracks first', () => {
  const low: BriefingTrack = { ...makeTrack('low', 60), priorityScore: 0.25, isUrgent: false };
  const high: BriefingTrack = { ...makeTrack('high', 60), priorityScore: 0.9, isUrgent: false };
  const urgent: BriefingTrack = { ...makeTrack('urgent', 60), priorityScore: 0.5, isUrgent: true };
  const sorted = sortTracksByPriority([low, high, urgent]);
  assert.deepEqual(sorted.map((t) => t.id), ['urgent', 'high', 'low']);
});

test('sanitizeDocumentId constrains IDs to Firestore-safe characters', () => {
  assert.match(sanitizeDocumentId('doc/123?foo=bar'), /^[a-zA-Z0-9_-]+$/);
});

