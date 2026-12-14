import { useEffect, useState, type FormEvent } from 'react';
import { Compass, Headphones, Loader2, Sparkles } from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { BriefingTrack, ResearchRunRecord, VoiceId } from '../types';
import { countWords } from '../utils/briefingMath';
import { useFirebase } from './FirebaseProvider';

interface DeepResearchPanelProps {
  defaultVoice: VoiceId;
  onBriefingCreated: (track: BriefingTrack, autoPlay: boolean) => void;
}

export function DeepResearchPanel({
  defaultVoice,
  onBriefingCreated,
}: DeepResearchPanelProps) {
  const { user, authReady } = useFirebase();
  const [topic, setTopic] = useState('');
  const [focus, setFocus] = useState('');
  const [activeRun, setActiveRun] = useState<ResearchRunRecord | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [history, setHistory] = useState<ResearchRunRecord[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authReady || !user) {
      setHistory([]);
      return;
    }
    let cancelled = false;
    authFetch('/api/sql/history')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { researchRuns?: ResearchRunRecord[] } | null) => {
        if (!cancelled && data && Array.isArray(data.researchRuns)) {
          setHistory(data.researchRuns);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authReady, user, activeRun?.status]);

  // Poll background Deep Research interaction while in progress
  useEffect(() => {
    if (!activeRun || activeRun.status === 'completed' || activeRun.status === 'failed') {
      return;
    }
    const timer = window.setInterval(async () => {
      try {
        const headers: Record<string, string> = {};
        if (user) {
          const token = await user.getIdToken();
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetch(`/api/research/${encodeURIComponent(activeRun.interactionId)}`, {
          headers,
        });
        const data = (await res.json().catch(() => ({}))) as ResearchRunRecord & { error?: string };
        if (!res.ok) {
          setError(data.error || 'Failed to poll deep research run.');
          return;
        }
        setActiveRun((prev) =>
          prev
            ? {
                ...prev,
                status: data.status,
                thoughts: data.thoughts ?? prev.thoughts,
                reportMarkdown: data.reportMarkdown ?? prev.reportMarkdown,
              }
            : null
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Polling research failed.');
      }
    }, 4500);

    return () => window.clearInterval(timer);
  }, [activeRun, user]);

  const handleStartResearch = async (e: FormEvent) => {
    e.preventDefault();
    if (topic.trim().length < 8) {
      setError('Enter a research question or topic of at least 8 characters.');
      return;
    }
    setError(null);
    setIsStarting(true);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (user) {
        const token = await user.getIdToken();
        headers.Authorization = `Bearer ${token}`;
      }

      const res = await fetch('/api/research', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          topic: topic.trim(),
          focus: focus.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        interactionId?: string;
        status?: string;
        error?: string;
      };
      if (!res.ok || !data.interactionId) {
        throw new Error(data.error || 'Could not start Deep Research.');
      }

      setActiveRun({
        interactionId: data.interactionId,
        topic: topic.trim(),
        status: data.status ?? 'in_progress',
        thoughts: [],
        reportMarkdown: null,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deep Research request failed.');
    } finally {
      setIsStarting(false);
    }
  };

  const handleConvertReportToBriefing = async () => {
    if (!activeRun?.reportMarkdown) return;
    setError(null);
    setIsConverting(true);
    try {
      const res = await fetch('/api/briefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: activeRun.reportMarkdown,
          title: activeRun.topic.slice(0, 100),
          format: 'digest',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        title?: string;
        summary?: string;
        sourceCategory?: string;
        sourceWordCount?: number;
        chapters?: BriefingTrack['chapters'];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.chapters)) {
        throw new Error(data.error || 'Could not convert report to audio briefing.');
      }

      const newTrack: BriefingTrack = {
        id: `research-${Date.now()}`,
        title: data.title || activeRun.topic,
        summary: data.summary || 'Autonomous Deep Research commute briefing.',
        sourceCategory: data.sourceCategory || 'Deep Research',
        sourceWordCount: data.sourceWordCount ?? countWords(activeRun.reportMarkdown),
        format: 'digest',
        voice: defaultVoice,
        createdAt: new Date().toISOString(),
        chapters: data.chapters,
        played: false,
      };
      onBriefingCreated(newTrack, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to convert report to audio.');
    } finally {
      setIsConverting(false);
    }
  };

  return (
    <section
      aria-labelledby="research-heading"
      className="bg-white border border-slate-200 rounded-xl p-5 md:p-7 space-y-6"
    >
      <div className="border-b border-slate-200 pb-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
          <Compass className="w-4 h-4" aria-hidden="true" />
          <span>Autonomous Web Synthesis</span>
        </div>
        <h1 id="research-heading" className="mt-1 font-display text-2xl font-bold text-slate-900">
          Deep Research Briefing Desk
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
          Commission a multi-step web research report and convert the cited synthesis directly into a narrated commute episode.
        </p>
      </div>

      <form onSubmit={handleStartResearch} noValidate className="space-y-4">
        <div>
          <label htmlFor="research-topic" className="block text-sm font-medium text-slate-800 mb-1.5">
            Research Topic or Question
          </label>
          <input
            id="research-topic"
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="e.g., Compare sodium-ion and LFP battery supply chains for municipal transit in 2026"
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div>
          <label htmlFor="research-focus" className="block text-sm font-medium text-slate-800 mb-1.5">
            Focus & Deliverable Angles <span className="text-slate-400 font-normal">(optional)</span>
          </label>
          <input
            id="research-focus"
            type="text"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder="e.g., Emphasize unit economics, cold-weather reliability, and policy incentives"
            className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        {error && (
          <div role="alert" className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
            {error}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isStarting || activeRun?.status === 'in_progress'}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            {isStarting || activeRun?.status === 'in_progress' ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>{isStarting ? 'Launching Research…' : 'Researching Web Sources…'}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                <span>Run Deep Research</span>
              </>
            )}
          </button>
        </div>
      </form>

      {activeRun && (
        <div className="border border-slate-200 rounded-xl p-5 bg-slate-50/70 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">{activeRun.topic}</h2>
              <p className="text-xs font-mono text-slate-500 mt-0.5 capitalize">
                Run status: {activeRun.status.replace('_', ' ')}
              </p>
            </div>

            {activeRun.reportMarkdown && (
              <button
                type="button"
                disabled={isConverting}
                onClick={() => void handleConvertReportToBriefing()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {isConverting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Headphones className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Turn Report into Audio Briefing</span>
              </button>
            )}
          </div>

          {activeRun.thoughts && activeRun.thoughts.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Research Steps
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                {activeRun.thoughts.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </div>
          )}

          {activeRun.reportMarkdown && (
            <div className="bg-white border border-slate-200 rounded-lg p-4 max-h-96 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
              {activeRun.reportMarkdown}
            </div>
          )}
        </div>
      )}

      {history.length > 0 && (
        <div className="pt-4 border-t border-slate-200 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Saved Research History
          </h2>
          <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
            {history.map((item) => (
              <div
                key={item.interactionId}
                className="p-3 bg-white flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 truncate">{item.topic}</p>
                  <p className="text-xs text-slate-500 font-mono">{item.status}</p>
                </div>
                {item.reportMarkdown && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveRun({
                        interactionId: item.interactionId,
                        topic: item.topic,
                        status: item.status,
                        reportMarkdown: item.reportMarkdown,
                      })
                    }
                    className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md whitespace-nowrap"
                  >
                    Open Report
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
