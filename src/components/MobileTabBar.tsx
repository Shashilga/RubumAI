import { CalendarDays, Compass, Headphones, ListMusic, Music2, PlusCircle } from 'lucide-react';
import type { MobileTab } from '../types';

interface MobileTabBarProps {
  activeTab: MobileTab;
  onSelectTab: (tab: MobileTab) => void;
  isPlaying: boolean;
}

export function MobileTabBar({ activeTab, onSelectTab, isPlaying }: MobileTabBarProps) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-6 items-center"
    >
      <button
        type="button"
        onClick={() => onSelectTab('playlist')}
        className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
          activeTab === 'playlist' ? 'text-blue-700 font-semibold' : 'text-slate-600'
        }`}
      >
        <ListMusic className="w-4 h-4" aria-hidden="true" />
        <span>Queue</span>
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('create')}
        className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
          activeTab === 'create' ? 'text-blue-700 font-semibold' : 'text-slate-600'
        }`}
      >
        <PlusCircle className="w-4 h-4" aria-hidden="true" />
        <span>Create</span>
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('research')}
        className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
          activeTab === 'research' ? 'text-blue-700 font-semibold' : 'text-slate-600'
        }`}
      >
        <Compass className="w-4 h-4" aria-hidden="true" />
        <span>Research</span>
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('calendar')}
        className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
          activeTab === 'calendar' ? 'text-blue-700 font-semibold' : 'text-slate-600'
        }`}
      >
        <CalendarDays className="w-4 h-4" aria-hidden="true" />
        <span>Calendar</span>
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('music')}
        className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
          activeTab === 'music' ? 'text-blue-700 font-semibold' : 'text-slate-600'
        }`}
      >
        <Music2 className="w-4 h-4" aria-hidden="true" />
        <span>Sound</span>
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('player')}
        className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
          activeTab === 'player' ? 'text-blue-700 font-semibold' : 'text-slate-600'
        }`}
      >
        <Headphones className="w-4 h-4" aria-hidden="true" />
        <span>{isPlaying ? 'Playing' : 'Player'}</span>
      </button>
    </nav>
  );
}
