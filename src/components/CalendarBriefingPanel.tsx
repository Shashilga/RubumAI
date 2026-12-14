import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  ExternalLink,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { useFirebase } from './FirebaseProvider';
import { GoogleSignInButton } from './GoogleSignInButton';
import type { BriefingTrack, CalendarEventItem, VoiceId } from '../types';
import { calculateAdjustedDuration, getTrackTotalSeconds } from '../utils/briefingMath';

interface CalendarBriefingPanelProps {
  tracks: BriefingTrack[];
  defaultVoice: VoiceId;
  playbackRate: number;
  onBriefingCreated: (track: BriefingTrack, autoPlay: boolean) => void;
}

function formatEventTimeRange(ev: CalendarEventItem): string {
  const startRaw = ev.start?.dateTime || ev.start?.date;
  const endRaw = ev.end?.dateTime || ev.end?.date;
  if (!startRaw) return 'Scheduled';

  if (!ev.start?.dateTime && ev.start?.date) {
    const d = new Date(`${ev.start.date}T00:00:00`);
    return `${d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · All day`;
  }

  const startDate = new Date(startRaw);
  const dateLabel = startDate.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const startTime = startDate.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  if (!endRaw) return `${dateLabel} · ${startTime}`;
  const endTime = new Date(endRaw).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${dateLabel} · ${startTime} – ${endTime}`;
}

function getDefaultScheduleDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function CalendarBriefingPanel({
  tracks,
  defaultVoice,
  playbackRate,
  onBriefingCreated,
}: CalendarBriefingPanelProps) {
  const { user, driveAccessToken, connectGoogleDrive } = useFirebase();

  const [daysRange, setDaysRange] = useState<1 | 3 | 7>(7);
  const [searchQuery, setSearchQuery] = useState('');
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isLoadingEvents, setIsLoadingEvents] = useState(false);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [focusNote, setFocusNote] = useState('');
  const [isGeneratingBriefing, setIsGeneratingBriefing] = useState<string | null>(null);

  // Schedule listening block state
  const [selectedTrackId, setSelectedTrackId] = useState<string>(() => tracks[0]?.id ?? '');
  const [scheduleDate, setScheduleDate] = useState<string>(() => getDefaultScheduleDate());
  const [scheduleTime, setScheduleTime] = useState('08:30');
  const [durationMinutes, setDurationMinutes] = useState(25);
  const [createdEventLink, setCreatedEventLink] = useState<{ summary: string; htmlLink?: string } | null>(null);

  // Confirmation modal states (mandatory before any Calendar write/delete)
  const [pendingDeleteEvent, setPendingDeleteEvent] = useState<CalendarEventItem | null>(null);
  const [isDeletingEvent, setIsDeletingEvent] = useState(false);
  const [pendingScheduleConfirm, setPendingScheduleConfirm] = useState<{
    summary: string;
    description: string;
    startIso: string;
    endIso: string;
    readableWindow: string;
  } | null>(null);
  const [isSchedulingEvent, setIsSchedulingEvent] = useState(false);

  const selectedTrack = useMemo(
    () => tracks.find((t) => t.id === selectedTrackId) ?? tracks[0] ?? null,
    [tracks, selectedTrackId]
  );

  useEffect(() => {
    if (!selectedTrack) return;
    const adjustedSec = calculateAdjustedDuration(getTrackTotalSeconds(selectedTrack), playbackRate);
    const mins = Math.max(10, Math.min(90, Math.ceil(adjustedSec / 60 / 5) * 5));
    setDurationMinutes(mins);
  }, [selectedTrack, playbackRate]);

  const loadEvents = useCallback(
    async (queryText = searchQuery, range = daysRange) => {
      if (!driveAccessToken) return;
      setIsLoadingEvents(true);
      setError(null);
      try {
        const params = new URLSearchParams({ days: String(range) });
        if (queryText.trim()) params.set('q', queryText.trim());
        const res = await fetch(`/api/calendar/events?${params.toString()}`, {
          headers: { Authorization: `Bearer ${driveAccessToken}` },
        });
        const data = (await res.json().catch(() => ({}))) as {
          events?: CalendarEventItem[];
          error?: string;
        };
        if (res.status === 401) {
          setNeedsReconnect(true);
          throw new Error(data.error || 'Reconnect Google Calendar to continue.');
        }
        if (!res.ok) {
          throw new Error(data.error || 'Could not fetch Google Calendar events.');
        }
        setNeedsReconnect(false);
        setEvents(data.events ?? []);
        setSelectedIds(new Set());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load Calendar events.');
      } finally {
        setIsLoadingEvents(false);
      }
    },
    [driveAccessToken, searchQuery, daysRange]
  );

  useEffect(() => {
    if (driveAccessToken) {
      void loadEvents('', daysRange);
    }
  }, [driveAccessToken, daysRange]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleToggleSelect = (eventId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(eventId)) next.delete(eventId);
      else next.add(eventId);
      return next;
    });
  };

  const handleBuildBriefing = async (targetEvents: CalendarEventItem[], keyLabel: string) => {
    if (!driveAccessToken) {
      setNeedsReconnect(true);
      return;
    }
    if (targetEvents.length === 0) {
      setError('No upcoming events selected to turn into a commute briefing.');
      return;
    }

    setError(null);
    setIsGeneratingBriefing(keyLabel);

    try {
      const res = await fetch('/api/calendar/briefing', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${driveAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          events: targetEvents,
          title:
            targetEvents.length === 1
              ? `Prep: ${targetEvents[0].summary}`
              : `Commute Agenda (${targetEvents.length} events)`,
          focus: focusNote.trim() || undefined,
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

      if (res.status === 401) {
        setNeedsReconnect(true);
        throw new Error(data.error || 'Google Calendar authorization expired.');
      }
      if (!res.ok || !Array.isArray(data.chapters) || data.chapters.length === 0) {
        throw new Error(data.error || 'Could not generate spoken prep briefing.');
      }

      const newTrack: BriefingTrack = {
        id: `cal-briefing-${Date.now()}`,
        title: data.title || 'Commute Agenda Briefing',
        summary: data.summary || 'Spoken preparation briefing from Google Calendar.',
        sourceCategory: data.sourceCategory || 'Calendar Prep',
        sourceWordCount: data.sourceWordCount ?? 250,
        format: 'digest',
        voice: defaultVoice,
        createdAt: new Date().toISOString(),
        chapters: data.chapters,
        played: false,
      };

      onBriefingCreated(newTrack, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to build agenda briefing.');
    } finally {
      setIsGeneratingBriefing(null);
    }
  };

  const handleRequestSchedule = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreatedEventLink(null);

    const startLocal = new Date(`${scheduleDate}T${scheduleTime}:00`);
    if (Number.isNaN(startLocal.getTime())) {
      setError('Choose a valid date and start time.');
      return;
    }

    const endLocal = new Date(startLocal.getTime() + durationMinutes * 60 * 1000);
    const summaryTitle = selectedTrack
      ? `Commute Listen: ${selectedTrack.title}`
      : 'Rubum AI Commute Briefing';
    const description = selectedTrack
      ? `Audio briefing in Rubum AI (${selectedTrack.chapters.length} chapters).\n\n${selectedTrack.summary}`
      : 'Dedicated commute audio briefing listening session.';

    const readableWindow = `${startLocal.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    })} from ${startLocal.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    })} to ${endLocal.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    })}`;

    setPendingScheduleConfirm({
      summary: summaryTitle,
      description,
      startIso: startLocal.toISOString(),
      endIso: endLocal.toISOString(),
      readableWindow,
    });
  };

  const handleConfirmSchedule = async () => {
    if (!pendingScheduleConfirm || !driveAccessToken) return;
    setIsSchedulingEvent(true);
    setError(null);

    try {
      const res = await fetch('/api/calendar/events', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${driveAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          summary: pendingScheduleConfirm.summary,
          description: pendingScheduleConfirm.description,
          startIso: pendingScheduleConfirm.startIso,
          endIso: pendingScheduleConfirm.endIso,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        event?: { summary?: string; htmlLink?: string };
        error?: string;
      };
      if (res.status === 401) {
        setNeedsReconnect(true);
        throw new Error(data.error || 'Reconnect Google Calendar to schedule events.');
      }
      if (!res.ok || !data.event) {
        throw new Error(data.error || 'Could not create calendar event.');
      }

      setCreatedEventLink({
        summary: data.event.summary || pendingScheduleConfirm.summary,
        htmlLink: data.event.htmlLink,
      });
      setPendingScheduleConfirm(null);
      void loadEvents();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to schedule listening block.');
      setPendingScheduleConfirm(null);
    } finally {
      setIsSchedulingEvent(false);
    }
  };

  const handleConfirmDeleteEvent = async () => {
    if (!pendingDeleteEvent || !driveAccessToken) return;
    setIsDeletingEvent(true);
    setError(null);

    try {
      const res = await fetch(`/api/calendar/events/${encodeURIComponent(pendingDeleteEvent.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${driveAccessToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status === 401) {
        setNeedsReconnect(true);
        throw new Error(data.error || 'Reconnect Google Calendar to manage events.');
      }
      if (!res.ok) {
        throw new Error(data.error || 'Could not delete calendar event.');
      }

      setEvents((prev) => prev.filter((ev) => ev.id !== pendingDeleteEvent.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(pendingDeleteEvent.id);
        return next;
      });
      setPendingDeleteEvent(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete calendar event.');
      setPendingDeleteEvent(null);
    } finally {
      setIsDeletingEvent(false);
    }
  };

  const checkedEvents = events.filter((ev) => selectedIds.has(ev.id));
  const eventsForAgendaBrief = checkedEvents.length > 0 ? checkedEvents : events.slice(0, 6);

  return (
    <section
      aria-labelledby="calendar-heading"
      className="bg-white border border-slate-200 rounded-xl p-5 md:p-7 space-y-6"
    >
      <div className="border-b border-slate-200 pb-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
          <CalendarDays className="w-4 h-4" aria-hidden="true" />
          <span>Google Calendar Integration</span>
        </div>
        <h1 id="calendar-heading" className="mt-1.5 font-display text-2xl font-bold text-slate-900">
          Schedule &amp; Meeting Prep Briefings
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 max-w-2xl">
          Turn upcoming meetings into spoken commute prep briefings, or reserve dedicated listening blocks on your primary Google Calendar.
        </p>
      </div>

      {!driveAccessToken || needsReconnect ? (
        <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/70 space-y-4">
          <div className="space-y-1.5">
            <h2 className="font-display text-base font-bold text-slate-900">
              {user ? 'Connect Google Calendar access' : 'Sign in to connect Google Calendar'}
            </h2>
            <p className="text-sm text-slate-600 max-w-xl">
              {user
                ? 'Your account session is active, and Google Calendar requires a fresh in-memory authorization for this browser session.'
                : 'Sign in with Google to browse your upcoming meetings, build spoken meeting-prep briefings, and schedule commute listening blocks.'}
            </p>
          </div>
          <GoogleSignInButton
            onClick={() => {
              setNeedsReconnect(false);
              void connectGoogleDrive();
            }}
            label={user ? 'Connect Google Calendar' : 'Sign in with Google'}
          />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Agenda Filter & Generate Controls */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
                role="group"
                aria-label="Calendar lookahead range"
              >
                {([
                  { days: 1 as const, label: 'Next 24h' },
                  { days: 3 as const, label: '3 Days' },
                  { days: 7 as const, label: '7 Days' },
                ]).map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    onClick={() => setDaysRange(opt.days)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                      daysRange === opt.days
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-1 sm:flex-initial">
                <div className="relative flex-1 sm:w-56">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void loadEvents(searchQuery, daysRange);
                      }
                    }}
                    placeholder="Filter events…"
                    aria-label="Filter calendar events"
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={isLoadingEvents}
                  onClick={() => void loadEvents(searchQuery, daysRange)}
                  aria-label="Refresh Google Calendar events"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoadingEvents ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <input
                type="text"
                value={focusNote}
                onChange={(e) => setFocusNote(e.target.value)}
                placeholder="Optional briefing focus (e.g., highlight risks, deadlines, and client context)"
                aria-label="Agenda briefing focus"
                className="flex-1 px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                disabled={isGeneratingBriefing !== null || events.length === 0}
                onClick={() => void handleBuildBriefing(eventsForAgendaBrief, 'agenda')}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {isGeneratingBriefing === 'agenda' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Building Brief…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {checkedEvents.length > 0
                        ? `Brief ${checkedEvents.length} Selected`
                        : 'Brief Upcoming Agenda'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {error}
            </div>
          )}

          {/* Upcoming Events List */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Upcoming Primary Calendar Events ({events.length})</span>
              {checkedEvents.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-blue-700 hover:underline font-medium"
                >
                  Clear selection ({checkedEvents.length})
                </button>
              )}
            </div>

            {isLoadingEvents && events.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
                <span>Loading Google Calendar events…</span>
              </div>
            ) : events.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-600">
                No upcoming events found in this time window. Schedule a commute listening block below or adjust your filter.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 max-h-80 overflow-y-auto" data-testid="calendar-events-list">
                {events.map((ev) => {
                  const checked = selectedIds.has(ev.id);
                  const attendeeCount = ev.attendees?.length ?? 0;

                  return (
                    <div
                      key={ev.id}
                      className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        checked ? 'bg-blue-50/50' : 'bg-white hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleSelect(ev.id)}
                          aria-label={`Select "${ev.summary}"`}
                          className="mt-1 w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600 shrink-0"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-slate-900 truncate">{ev.summary}</p>
                            {ev.htmlLink && (
                              <a
                                href={ev.htmlLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Open "${ev.summary}" in Google Calendar`}
                                className="text-slate-400 hover:text-blue-700"
                              >
                                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                              </a>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                              <CalendarClock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                              {formatEventTimeRange(ev)}
                            </span>
                            {ev.location && (
                              <span className="inline-flex items-center gap-1 truncate max-w-xs">
                                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                                <span className="truncate">{ev.location}</span>
                              </span>
                            )}
                            {attendeeCount > 0 && (
                              <span className="inline-flex items-center gap-1">
                                <Users className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                                {attendeeCount} {attendeeCount === 1 ? 'attendee' : 'attendees'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 pl-7 sm:pl-0">
                        <button
                          type="button"
                          disabled={isGeneratingBriefing !== null}
                          onClick={() => void handleBuildBriefing([ev], ev.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {isGeneratingBriefing === ev.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>Prep Audio</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteEvent(ev)}
                          aria-label={`Delete "${ev.summary}" from Google Calendar`}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Schedule Commute Listening Block */}
          <form
            onSubmit={handleRequestSchedule}
            className="border border-slate-200 rounded-xl p-5 bg-slate-50/70 space-y-4"
          >
            <div className="flex items-center gap-2">
              <CalendarPlus className="w-4 h-4 text-blue-700" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-slate-900">
                Schedule a Commute Listening Block
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="sm:col-span-2 lg:col-span-1">
                <label htmlFor="cal-briefing-select" className="block text-xs font-medium text-slate-700 mb-1">
                  Briefing to listen to
                </label>
                <select
                  id="cal-briefing-select"
                  value={selectedTrack?.id ?? ''}
                  onChange={(e) => setSelectedTrackId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {tracks.length === 0 ? (
                    <option value="">General Commute Session</option>
                  ) : (
                    tracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div>
                <label htmlFor="cal-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Date
                </label>
                <input
                  id="cal-date"
                  type="date"
                  value={scheduleDate}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label htmlFor="cal-time" className="block text-xs font-medium text-slate-700 mb-1">
                  Start time
                </label>
                <input
                  id="cal-time"
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label htmlFor="cal-duration" className="block text-xs font-medium text-slate-700 mb-1">
                  Duration
                </label>
                <select
                  id="cal-duration"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {[10, 15, 20, 25, 30, 45, 60].map((m) => (
                    <option key={m} value={m}>
                      {m} minutes
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {createdEventLink ? (
                <div className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg flex items-center gap-2">
                  <span>Scheduled &ldquo;{createdEventLink.summary}&rdquo;.</span>
                  {createdEventLink.htmlLink && (
                    <a
                      href={createdEventLink.htmlLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 underline font-semibold"
                    >
                      <span>Open in Calendar</span>
                      <ExternalLink className="w-3 h-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              ) : (
                <span className="text-xs text-slate-500">
                  Confirmation is requested before adding or deleting any calendar event.
                </span>
              )}

              <button
                type="submit"
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <CalendarPlus className="w-4 h-4" aria-hidden="true" />
                <span>Schedule on Calendar</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mandatory confirmation modal for creating a calendar event */}
      <ConfirmDialog
        open={Boolean(pendingScheduleConfirm)}
        title="Schedule Event on Google Calendar?"
        description={
          pendingScheduleConfirm
            ? `Add "${pendingScheduleConfirm.summary}" to your primary Google Calendar on ${pendingScheduleConfirm.readableWindow} (${durationMinutes} minutes)?`
            : ''
        }
        confirmLabel="Add to Calendar"
        isBusy={isSchedulingEvent}
        onConfirm={() => void handleConfirmSchedule()}
        onCancel={() => setPendingScheduleConfirm(null)}
      />

      {/* Mandatory confirmation modal for deleting a calendar event */}
      <ConfirmDialog
        open={Boolean(pendingDeleteEvent)}
        title="Delete Google Calendar Event?"
        description={
          pendingDeleteEvent
            ? `Are you sure you want to permanently remove "${pendingDeleteEvent.summary}" (${formatEventTimeRange(pendingDeleteEvent)}) from your Google Calendar?`
            : ''
        }
        confirmLabel="Delete Event"
        destructive
        isBusy={isDeletingEvent}
        onConfirm={() => void handleConfirmDeleteEvent()}
        onCancel={() => setPendingDeleteEvent(null)}
      />
    </section>
  );
}
