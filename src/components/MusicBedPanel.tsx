import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Music2, Sparkles } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { MusicClipRecord } from '../types';
import { useFirebase } from './FirebaseProvider';

const SOUND_PRESETS = [
  {
    label: 'Morning Espresso Lo-Fi',
    prompt: 'Warm Rhodes electric piano, subtle brush drums, mellow bassline at 84 BPM for a calm morning train commute',
  },
  {
    label: 'Broadcast News Intro',
    prompt: 'Clean minimal marimba pulse and soft analog synth arpeggio, crisp editorial newsroom intro energy at 105 BPM',
  },
  {
    label: 'Rainy City Ambient',
    prompt: 'Gentle acoustic fingerpicked guitar with warm ambient cello pads, peaceful evening transit atmosphere',
  },
];

export function MusicBedPanel() {
  const { user, authReady } = useFirebase();
  const [prompt, setPrompt] = useState(SOUND_PRESETS[0].prompt);
  const [mode, setMode] = useState<'clip' | 'pro'>('clip');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedClip, setGeneratedClip] = useState<MusicClipRecord | null>(null);
  const [history, setHistory] = useState<MusicClipRecord[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authReady || !user) {
      setHistory([]);
      return;
    }
    let cancelled = false;
    authFetch('/api/sql/history')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { musicClips?: MusicClipRecord[] } | null) => {
        if (!cancelled && data && Array.isArray(data.musicClips)) {
          setHistory(data.musicClips);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authReady, user, generatedClip?.audioDataUrl]);

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (prompt.trim().length < 6) {
      setError('Describe the instrumentation, mood, or tempo (at least 6 characters).');
      return;
    }
    setError(null);
    setIsGenerating(true);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (user) {
        const token = await user.getIdToken();
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/music', {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt: prompt.trim(), mode }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        audioDataUrl?: string;
        lyrics?: string | null;
        model?: 'lyria-3-clip-preview' | 'lyria-3-pro-preview';
        error?: string;
      };
      if (!res.ok || !data.audioDataUrl) {
        throw new Error(data.error || 'Could not generate commute soundbed.');
      }

      setGeneratedClip({
        prompt: prompt.trim(),
        model: data.model ?? (mode === 'pro' ? 'lyria-3-pro-preview' : 'lyria-3-clip-preview'),
        lyrics: data.lyrics ?? null,
        audioDataUrl: data.audioDataUrl,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Music generation failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <section
      aria-labelledby="music-heading"
      className="bg-white border border-slate-200 rounded-xl p-5 md:p-7 space-y-6"
    >
      <div className="border-b border-slate-200 pb-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
          <Music2 className="w-4 h-4" aria-hidden="true" />
          <span>Commute Soundbed Studio</span>
        </div>
        <h1 id="music-heading" className="mt-1 font-display text-2xl font-bold text-slate-900">
          Generate Intro & Focus Soundbeds
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
          Create custom 30-second briefing intro cues or full-length instrumental focus tracks to accompany your daily commute.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {SOUND_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            onClick={() => setPrompt(preset.prompt)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            {preset.label}
          </button>
        ))}
      </div>

      <form onSubmit={handleGenerate} noValidate className="space-y-4">
        <div>
          <label htmlFor="music-prompt" className="block text-sm font-medium text-slate-800 mb-1.5">
            Mood, Genre, Tempo & Instruments
          </label>
          <textarea
            id="music-prompt"
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe instruments, BPM, mood, or vocal style…"
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg" role="group" aria-label="Track length">
            <button
              type="button"
              onClick={() => setMode('clip')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                mode === 'clip'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              30s Clip
            </button>
            <button
              type="button"
              onClick={() => setMode('pro')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                mode === 'pro'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Full Track
            </button>
          </div>

          <button
            type="submit"
            disabled={isGenerating}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Composing Soundbed…</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                <span>Generate Music</span>
              </>
            )}
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}
      </form>

      {generatedClip?.audioDataUrl && (
        <div className="border border-slate-200 rounded-xl p-5 bg-slate-50 space-y-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-base font-bold text-slate-900">Generated Soundbed</h2>
            <span className="font-mono text-xs text-slate-500">{generatedClip.model}</span>
          </div>
          <audio controls src={generatedClip.audioDataUrl} className="w-full" />
          {generatedClip.lyrics && (
            <div className="p-3.5 bg-white border border-slate-200 rounded-lg text-xs leading-relaxed text-slate-700 whitespace-pre-wrap">
              {generatedClip.lyrics}
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="pt-4 border-t border-slate-200 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Recent Soundbed Prompts
          </h2>
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
            {history.map((clip, idx) => (
              <div key={clip.id ?? idx} className="p-3 bg-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-slate-800 truncate">{clip.prompt}</p>
                  <p className="text-xs font-mono text-slate-500">{clip.model}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPrompt(clip.prompt)}
                  className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap"
                >
                  Reuse
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
