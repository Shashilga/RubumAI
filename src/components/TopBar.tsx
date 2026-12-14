import { LogOut, Plus } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { AppView } from '../types';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PWAInstallButton } from './PWAInstallButton';

interface TopBarProps {
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  unplayedCount: number;
  user: User | null;
  authReady: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function TopBar({
  activeView,
  onChangeView,
  unplayedCount,
  user,
  authReady,
  onSignIn,
  onSignOut,
}: TopBarProps) {
  const firstName = user?.displayName?.split(' ')[0] || user?.email?.split('@')[0] || 'Account';

  return (
    <header className="sticky top-0 z-30 h-12 md:h-14 bg-white border-b border-slate-200 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-3 md:gap-6">
      {/* Zone 1: Single-element Brand wordmark */}
      <button
        type="button"
        onClick={() => onChangeView('studio')}
        className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 rounded"
      >
        Rubum AI
      </button>

      {/* Zone 2: Concise single-line navigation links */}
      <nav aria-label="Primary" className="hidden md:flex items-center gap-4 lg:gap-5 text-sm font-medium">
        <button
          type="button"
          onClick={() => onChangeView('studio')}
          className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
            activeView === 'studio'
              ? 'border-blue-700 text-slate-900 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Playlist ({unplayedCount})
        </button>
        <button
          type="button"
          onClick={() => onChangeView('create')}
          className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
            activeView === 'create'
              ? 'border-blue-700 text-slate-900 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          New Briefing
        </button>
        <button
          type="button"
          onClick={() => onChangeView('research')}
          className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
            activeView === 'research'
              ? 'border-blue-700 text-slate-900 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Deep Research
        </button>
        <button
          type="button"
          onClick={() => onChangeView('calendar')}
          className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
            activeView === 'calendar'
              ? 'border-blue-700 text-slate-900 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Calendar
        </button>
        <button
          type="button"
          onClick={() => onChangeView('music')}
          className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
            activeView === 'music'
              ? 'border-blue-700 text-slate-900 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Soundbed
        </button>
        <button
          type="button"
          onClick={() => onChangeView('commute')}
          className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 ${
            activeView === 'commute'
              ? 'border-blue-700 text-slate-900 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          Commute Mode
        </button>
      </nav>

      {/* Zone 3: Auth & Primary CTA */}
      <div className="flex items-center gap-2 shrink-0">
        <PWAInstallButton />
        {authReady && (
          user ? (
            <button
              type="button"
              onClick={onSignOut}
              title={`Signed in as ${user.email ?? firstName} — click to sign out`}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>{firstName}</span>
              <LogOut className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            </button>
          ) : (
            <>
              <div className="hidden sm:block">
                <GoogleSignInButton compact onClick={onSignIn} label="Sign in with Google" />
              </div>
              <div className="sm:hidden">
                <GoogleSignInButton compact onClick={onSignIn} label="Sign in" />
              </div>
            </>
          )
        )}

        <button
          type="button"
          onClick={() => onChangeView('create')}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs md:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>Add Article</span>
        </button>
      </div>
    </header>
  );
}
