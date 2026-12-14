import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { BriefingComposer } from './components/BriefingComposer';
import { BriefingReader } from './components/BriefingReader';
import { CalendarBriefingPanel } from './components/CalendarBriefingPanel';
import { CommuteModeView } from './components/CommuteModeView';
import { CommutePlayerBar } from './components/CommutePlayerBar';
import { DeepResearchPanel } from './components/DeepResearchPanel';
import { useFirebase } from './components/FirebaseProvider';
import { MobileTabBar } from './components/MobileTabBar';
import { MusicBedPanel } from './components/MusicBedPanel';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PlaylistSidebar } from './components/PlaylistSidebar';
import { TopBar } from './components/TopBar';
import { useAudioBriefingPlayer } from './hooks/useAudioBriefingPlayer';
import type {
  AppView,
  BriefingTrack,
  MobileTab,
  QueueFilter,
  TriageScoreResult,
  VoiceId,
} from './types';
import {
  deleteTrackCachedAudio,
  loadPlaylist,
  loadPreferences,
  savePlaylist,
  savePreferences,
  type UserPreferences,
} from './utils/audioStorage';
import {
  clampPlaybackRate,
  reorderTrackList,
  sortTracksByPriority,
} from './utils/briefingMath';

export default function App() {
  const {
    user,
    authReady,
    authError,
    signIn,
    signOutUser,
    clearAuthError,
    syncBriefingToCloud,
    deleteBriefingFromCloud,
    loadCloudBriefings,
  } = useFirebase();

  const [tracks, setTracks] = useState<BriefingTrack[]>(() => loadPlaylist());
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPreferences());
  const [activeView, setActiveView] = useState<AppView>('studio');
  const [mobileTab, setMobileTab] = useState<MobileTab>('playlist');
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const syncedUidRef = useRef<string | null>(null);

  // Persist playlist and preferences locally
  useEffect(() => {
    savePlaylist(tracks);
  }, [tracks]);

  useEffect(() => {
    savePreferences(prefs);
  }, [prefs]);

  // Load user briefings once per signed-in session
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      syncedUidRef.current = null;
      return;
    }
    if (syncedUidRef.current === user.uid) return;
    syncedUidRef.current = user.uid;

    let cancelled = false;
    loadCloudBriefings()
      .then((cloudTracks) => {
        if (cancelled || cloudTracks.length === 0) return;
        setTracks((prev) => {
          const existingIds = new Set(prev.map((t) => t.id));
          const merged = [...cloudTracks.filter((c) => !existingIds.has(c.id)), ...prev];
          return merged;
        });
      })
      .catch((err) => {
        console.warn('Could not load cloud briefings:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, user, loadCloudBriefings]);

  const activeTrack = useMemo(() => {
    return tracks.find((t) => t.id === prefs.activeTrackId) ?? tracks[0] ?? null;
  }, [tracks, prefs.activeTrackId]);

  const safeChapterIndex = useMemo(() => {
    if (!activeTrack || activeTrack.chapters.length === 0) return 0;
    return Math.min(prefs.activeChapterIndex, activeTrack.chapters.length - 1);
  }, [activeTrack, prefs.activeChapterIndex]);

  const handleSelectPosition = useCallback((trackId: string, chapterIndex: number) => {
    setPrefs((prev) => ({
      ...prev,
      activeTrackId: trackId,
      activeChapterIndex: chapterIndex,
    }));
  }, []);

  const handleMarkTrackPlayed = useCallback(
    (trackId: string, played: boolean) => {
      setTracks((prev) => {
        const next = prev.map((t) => (t.id === trackId ? { ...t, played } : t));
        const updated = next.find((t) => t.id === trackId);
        if (updated && user) void syncBriefingToCloud(updated);
        return next;
      });
    },
    [user, syncBriefingToCloud]
  );

  const handleUpdateChapterDuration = useCallback(
    (trackId: string, chapterId: string, durationSeconds: number) => {
      setTracks((prev) =>
        prev.map((track) => {
          if (track.id !== trackId) return track;
          return {
            ...track,
            chapters: track.chapters.map((ch) =>
              ch.id === chapterId ? { ...ch, actualDurationSeconds: durationSeconds } : ch
            ),
          };
        })
      );
    },
    []
  );

  const player = useAudioBriefingPlayer({
    tracks,
    activeTrackId: activeTrack?.id ?? null,
    activeChapterIndex: safeChapterIndex,
    playbackRate: prefs.playbackRate,
    stopAfterTrack: prefs.stopAfterTrack,
    onSelectPosition: handleSelectPosition,
    onMarkTrackPlayed: handleMarkTrackPlayed,
    onUpdateChapterDuration: handleUpdateChapterDuration,
  });

  const handleChangeView = (view: AppView) => {
    setActiveView(view);
    if (view === 'create') setMobileTab('create');
    else if (view === 'research') setMobileTab('research');
    else if (view === 'calendar') setMobileTab('calendar');
    else if (view === 'music') setMobileTab('music');
    else if (view === 'commute') setMobileTab('player');
    else setMobileTab('playlist');
    window.scrollTo(0, 0);
  };

  const handleSelectMobileTab = (tab: MobileTab) => {
    setMobileTab(tab);
    if (tab === 'create') setActiveView('create');
    else if (tab === 'research') setActiveView('research');
    else if (tab === 'calendar') setActiveView('calendar');
    else if (tab === 'music') setActiveView('music');
    else if (tab === 'player') setActiveView('commute');
    else setActiveView('studio');
    window.scrollTo(0, 0);
  };

  const handleSelectTrack = (trackId: string) => {
    handleSelectPosition(trackId, 0);
    setActiveView('studio');
    setMobileTab('player');
  };

  const handlePlayTrack = (track: BriefingTrack) => {
    if (activeTrack?.id === track.id && player.isPlaying) {
      void player.togglePlayPause();
      return;
    }
    const startIdx = activeTrack?.id === track.id ? safeChapterIndex : 0;
    void player.playChapter(track, startIdx);
    if (window.innerWidth < 768) {
      setMobileTab('player');
    }
  };

  const handleBriefingCreated = (newTrack: BriefingTrack, autoPlay: boolean) => {
    setTracks((prev) => [newTrack, ...prev]);
    if (user) {
      void syncBriefingToCloud(newTrack);
    }
    setPrefs((prev) => ({
      ...prev,
      activeTrackId: newTrack.id,
      activeChapterIndex: 0,
      preferredVoice: newTrack.voice,
      preferredFormat: newTrack.format,
    }));
    setFilter('all');
    setActiveView('studio');
    setMobileTab('player');
    if (autoPlay) {
      void player.playChapter(newTrack, 0);
    }
  };

  const handleReorderTrack = (trackId: string, direction: 'up' | 'down') => {
    setTracks((prev) => reorderTrackList(prev, trackId, direction));
  };

  const handleTogglePlayed = (trackId: string) => {
    setTracks((prev) => {
      const next = prev.map((t) => (t.id === trackId ? { ...t, played: !t.played } : t));
      const updated = next.find((t) => t.id === trackId);
      if (updated && user) void syncBriefingToCloud(updated);
      return next;
    });
  };

  const handleDeleteTrack = (trackId: string) => {
    void deleteTrackCachedAudio(trackId);
    if (user) {
      void deleteBriefingFromCloud(trackId);
    }
    setTracks((prev) => {
      const remaining = prev.filter((t) => t.id !== trackId);
      if (prefs.activeTrackId === trackId) {
        setPrefs((p) => ({
          ...p,
          activeTrackId: remaining[0]?.id ?? null,
          activeChapterIndex: 0,
        }));
      }
      return remaining;
    });
  };

  const handleClearPlayed = () => {
    setTracks((prev) => {
      const playedIds = prev.filter((t) => t.played).map((t) => t.id);
      playedIds.forEach((id) => {
        void deleteTrackCachedAudio(id);
        if (user) void deleteBriefingFromCloud(id);
      });
      const remaining = prev.filter((t) => !t.played);
      if (prefs.activeTrackId && playedIds.includes(prefs.activeTrackId)) {
        setPrefs((p) => ({
          ...p,
          activeTrackId: remaining[0]?.id ?? null,
          activeChapterIndex: 0,
        }));
      }
      return remaining;
    });
  };

  const handleChangeTrackVoice = (trackId: string, voice: VoiceId) => {
    setTracks((prev) => {
      const next = prev.map((t) => (t.id === trackId ? { ...t, voice } : t));
      const updated = next.find((t) => t.id === trackId);
      if (updated && user) void syncBriefingToCloud(updated);
      return next;
    });
    setPrefs((prev) => ({ ...prev, preferredVoice: voice }));
  };

  const handleApplyTriageResults = (results: TriageScoreResult[]) => {
    const byId = new Map(results.map((r) => [r.id, r]));
    setTracks((prev) =>
      prev.map((track) => {
        const score = byId.get(track.id);
        if (!score) return track;
        const updated: BriefingTrack = {
          ...track,
          priorityScore: score.normalizedScore,
          priorityCategory: score.topicBucket,
          isUrgent: score.isUrgent,
        };
        if (user) void syncBriefingToCloud(updated);
        return updated;
      })
    );
  };

  const handleSortByPriority = () => {
    setTracks((prev) => sortTracksByPriority(prev));
  };

  const upNextTracks = useMemo(() => {
    if (!activeTrack) return tracks;
    const idx = tracks.findIndex((t) => t.id === activeTrack.id);
    if (idx === -1) return tracks;
    return tracks.slice(idx + 1).filter((t) => !t.played);
  }, [tracks, activeTrack]);

  const unplayedCount = useMemo(() => tracks.filter((t) => !t.played).length, [tracks]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <TopBar
        activeView={activeView}
        onChangeView={handleChangeView}
        unplayedCount={unplayedCount}
        user={user}
        authReady={authReady}
        onSignIn={() => void signIn()}
        onSignOut={() => void signOutUser()}
      />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 md:px-6 pt-5 md:pt-7 pb-24 md:pb-28">
        {(player.error || authError) && (
          <div
            role="alert"
            className="mb-5 p-3.5 bg-red-50 border border-red-200 rounded-xl flex items-start justify-between gap-3 text-sm text-red-900"
          >
            <span>{player.error || authError}</span>
            <button
              type="button"
              onClick={() => {
                player.clearError();
                clearAuthError();
              }}
              aria-label="Dismiss alert"
              className="p-1 text-red-700 hover:text-red-950 rounded"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Single-instance Responsive Layout */}
        <div
          className={
            activeView === 'commute'
              ? 'max-w-4xl mx-auto space-y-5'
              : 'grid grid-cols-1 md:grid-cols-12 gap-6 items-start'
          }
        >
          {/* Playlist Sidebar */}
          {activeView !== 'commute' && (
            <div
              className={`md:col-span-5 lg:col-span-4 ${
                mobileTab === 'playlist' ? 'block' : 'hidden md:block'
              }`}
            >
              <PlaylistSidebar
                tracks={tracks}
                activeTrackId={activeTrack?.id ?? null}
                isPlaying={player.isPlaying}
                playbackRate={prefs.playbackRate}
                commuteMinutes={prefs.commuteMinutes}
                filter={filter}
                searchQuery={searchQuery}
                onChangeFilter={setFilter}
                onChangeSearch={setSearchQuery}
                onChangeCommuteMinutes={(mins) =>
                  setPrefs((p) => ({ ...p, commuteMinutes: mins }))
                }
                onSelectTrack={handleSelectTrack}
                onPlayTrack={handlePlayTrack}
                onReorderTrack={handleReorderTrack}
                onTogglePlayed={handleTogglePlayed}
                onDeleteTrack={handleDeleteTrack}
                onClearPlayed={handleClearPlayed}
                onCreateNew={() => handleChangeView('create')}
                onApplyTriageResults={handleApplyTriageResults}
                onSortByPriority={handleSortByPriority}
              />
            </div>
          )}

          {/* Primary Content Area */}
          {activeView === 'commute' ? (
            <>
              <CommuteModeView
                track={activeTrack}
                upNextTracks={upNextTracks}
                activeChapterIndex={safeChapterIndex}
                isPlaying={player.isPlaying}
                isSynthesizing={player.isSynthesizing}
                synthesizingLabel={player.synthesizingLabel}
                currentTime={player.currentTime}
                duration={player.duration}
                playbackRate={prefs.playbackRate}
                stopAfterTrack={prefs.stopAfterTrack}
                onTogglePlayPause={() => void player.togglePlayPause()}
                onPlayChapter={(t, chIdx) => void player.playChapter(t, chIdx)}
                onSeek={player.seekTo}
                onSkipBy={player.skipBy}
                onPrevious={() => void player.previousChapterOrTrack()}
                onNext={() => void player.nextChapterOrTrack()}
                onChangeRate={(rate) =>
                  setPrefs((p) => ({ ...p, playbackRate: clampPlaybackRate(rate) }))
                }
                onToggleStopAfterTrack={() =>
                  setPrefs((p) => ({ ...p, stopAfterTrack: !p.stopAfterTrack }))
                }
                onExitCommuteMode={() => handleChangeView('studio')}
              />
              <div className="md:hidden">
                <BriefingReader
                  track={activeTrack}
                  activeChapterIndex={safeChapterIndex}
                  isPlaying={player.isPlaying}
                  isSynthesizing={player.isSynthesizing}
                  synthesizingLabel={player.synthesizingLabel}
                  playbackRate={prefs.playbackRate}
                  cachedKeys={player.cachedKeys}
                  onPlayChapter={(t, idx) => void player.playChapter(t, idx)}
                  onTogglePlayPause={() => void player.togglePlayPause()}
                  onPrecacheTrack={(t) => void player.precacheTrack(t)}
                  onTogglePlayed={handleTogglePlayed}
                  onChangeTrackVoice={handleChangeTrackVoice}
                  onCreateNew={() => handleChangeView('create')}
                />
              </div>
            </>
          ) : (
            <div
              className={`md:col-span-7 lg:col-span-8 ${
                mobileTab === 'playlist' ? 'hidden md:block' : 'block'
              }`}
            >
              {activeView === 'create' ? (
                <BriefingComposer
                  defaultVoice={prefs.preferredVoice}
                  defaultFormat={prefs.preferredFormat}
                  playbackRate={prefs.playbackRate}
                  onBriefingCreated={handleBriefingCreated}
                  onCancel={() => handleChangeView('studio')}
                />
              ) : activeView === 'research' ? (
                <DeepResearchPanel
                  defaultVoice={prefs.preferredVoice}
                  onBriefingCreated={handleBriefingCreated}
                />
              ) : activeView === 'calendar' ? (
                <CalendarBriefingPanel
                  tracks={tracks}
                  defaultVoice={prefs.preferredVoice}
                  playbackRate={prefs.playbackRate}
                  onBriefingCreated={handleBriefingCreated}
                />
              ) : activeView === 'music' ? (
                <MusicBedPanel />
              ) : (
                <BriefingReader
                  track={activeTrack}
                  activeChapterIndex={safeChapterIndex}
                  isPlaying={player.isPlaying}
                  isSynthesizing={player.isSynthesizing}
                  synthesizingLabel={player.synthesizingLabel}
                  playbackRate={prefs.playbackRate}
                  cachedKeys={player.cachedKeys}
                  onPlayChapter={(t, idx) => void player.playChapter(t, idx)}
                  onTogglePlayPause={() => void player.togglePlayPause()}
                  onPrecacheTrack={(t) => void player.precacheTrack(t)}
                  onTogglePlayed={handleTogglePlayed}
                  onChangeTrackVoice={handleChangeTrackVoice}
                  onCreateNew={() => handleChangeView('create')}
                />
              )}
            </div>
          )}
        </div>
      </main>

      {activeView !== 'commute' && (
        <CommutePlayerBar
          track={activeTrack}
          activeChapterIndex={safeChapterIndex}
          isPlaying={player.isPlaying}
          isSynthesizing={player.isSynthesizing}
          currentTime={player.currentTime}
          duration={player.duration}
          playbackRate={prefs.playbackRate}
          stopAfterTrack={prefs.stopAfterTrack}
          onTogglePlayPause={() => void player.togglePlayPause()}
          onSeek={player.seekTo}
          onSkipBy={player.skipBy}
          onPrevious={() => void player.previousChapterOrTrack()}
          onNext={() => void player.nextChapterOrTrack()}
          onChangeRate={(rate) =>
            setPrefs((p) => ({ ...p, playbackRate: clampPlaybackRate(rate) }))
          }
          onToggleStopAfterTrack={() =>
            setPrefs((p) => ({ ...p, stopAfterTrack: !p.stopAfterTrack }))
          }
          onOpenCommuteMode={() => handleChangeView('commute')}
        />
      )}

      <MobileTabBar
        activeTab={mobileTab}
        onSelectTab={handleSelectMobileTab}
        isPlaying={player.isPlaying}
      />

      <OfflineIndicator />
    </div>
  );
}
