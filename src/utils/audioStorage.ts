import { SEED_BRIEFINGS } from '../data/seedBriefings';
import type { BriefingFormat, BriefingTrack, VoiceId } from '../types';
import { clampPlaybackRate } from './briefingMath';

const PLAYLIST_STORAGE_KEY = 'wayline_playlist_v1';
const PREFS_STORAGE_KEY = 'wayline_prefs_v1';
const DB_NAME = 'wayline_audio_cache_db';
const DB_STORE = 'audio_blobs';
const DB_VERSION = 1;

export interface UserPreferences {
  playbackRate: number;
  commuteMinutes: number;
  preferredVoice: VoiceId;
  preferredFormat: BriefingFormat;
  activeTrackId: string | null;
  activeChapterIndex: number;
  stopAfterTrack: boolean;
}

export const DEFAULT_PREFERENCES: UserPreferences = {
  playbackRate: 1.0,
  commuteMinutes: 15,
  preferredVoice: 'Kore',
  preferredFormat: 'digest',
  activeTrackId: SEED_BRIEFINGS[0].id,
  activeChapterIndex: 0,
  stopAfterTrack: false,
};

export function loadPlaylist(): BriefingTrack[] {
  try {
    const raw = localStorage.getItem(PLAYLIST_STORAGE_KEY);
    if (!raw) {
      localStorage.setItem(PLAYLIST_STORAGE_KEY, JSON.stringify(SEED_BRIEFINGS));
      return SEED_BRIEFINGS;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
    return [];
  } catch {
    return SEED_BRIEFINGS;
  }
}

export function savePlaylist(tracks: BriefingTrack[]): void {
  try {
    localStorage.setItem(PLAYLIST_STORAGE_KEY, JSON.stringify(tracks));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      playbackRate: clampPlaybackRate(parsed.playbackRate ?? DEFAULT_PREFERENCES.playbackRate),
      commuteMinutes:
        typeof parsed.commuteMinutes === 'number' && parsed.commuteMinutes >= 5
          ? Math.min(120, parsed.commuteMinutes)
          : DEFAULT_PREFERENCES.commuteMinutes,
      preferredVoice: parsed.preferredVoice ?? DEFAULT_PREFERENCES.preferredVoice,
      preferredFormat: parsed.preferredFormat ?? DEFAULT_PREFERENCES.preferredFormat,
      activeTrackId:
        parsed.activeTrackId !== undefined ? parsed.activeTrackId : DEFAULT_PREFERENCES.activeTrackId,
      activeChapterIndex:
        typeof parsed.activeChapterIndex === 'number' && parsed.activeChapterIndex >= 0
          ? parsed.activeChapterIndex
          : 0,
      stopAfterTrack: Boolean(parsed.stopAfterTrack),
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

export function getAudioCacheKey(trackId: string, chapterId: string, voice: VoiceId): string {
  return `${trackId}:${chapterId}:${voice}`;
}

export function base64WavToBlob(base64: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open audio cache'));
  });
}

export async function getCachedChapterAudio(key: string): Promise<Blob | null> {
  try {
    const db = await openAudioDb();
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const store = tx.objectStore(DB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result instanceof Blob ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function setCachedChapterAudio(key: string, blob: Blob): Promise<void> {
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      store.put(blob, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Cache write failures should not block playback
  }
}

export async function listCachedAudioKeys(): Promise<string[]> {
  try {
    const db = await openAudioDb();
    return await new Promise<string[]>((resolve) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const store = tx.objectStore(DB_STORE);
      const req = store.getAllKeys();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result.map(String) : []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function deleteTrackCachedAudio(trackId: string): Promise<void> {
  try {
    const keys = await listCachedAudioKeys();
    const prefix = `${trackId}:`;
    const matching = keys.filter((k) => k.startsWith(prefix));
    if (matching.length === 0) return;
    const db = await openAudioDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      for (const key of matching) {
        store.delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore cleanup errors
  }
}
