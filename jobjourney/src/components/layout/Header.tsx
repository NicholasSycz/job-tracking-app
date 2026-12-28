import React, { useEffect, useRef } from 'react';
import { Plus, Search, X, Sun, MoonStar, Sunset } from 'lucide-react';
import { ViewType } from '../../types';

interface Props {
  name?: string | null;
  currentView: ViewType;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  onAddApplication: () => void;
}

const Header: React.FC<Props> = ({ name, currentView, searchQuery, onSearchChange, onAddApplication }) => {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const search = (event: KeyboardEvent) => {
      if (!input.current || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || document.querySelector('[role="dialog"], dialog[open]')) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener('keydown', search);
    return () => window.removeEventListener('keydown', search);
  }, []);

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const TimeIcon = hour >= 18 ? MoonStar : hour < 16 ? Sun : Sunset;
  const firstName = name?.trim().split(/\s+/)[0];

  return (
    <header className="app-header">
      <div className="app-toolbar">
        <div className="view-title">
          {currentView === 'dashboard' ? (
            <>
              <h1>
                <span className="truncate">{greeting}{firstName && ', ' + firstName}</span>
                <TimeIcon className="time-icon" aria-hidden strokeWidth={2.1} />
              </h1>
              <p>{now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
            </>
          ) : <h1 className="capitalize">{currentView === 'inbox' ? 'Smart Inbox' : currentView}</h1>}
        </div>
        {currentView !== 'assistant' && currentView !== 'inbox' && <div className="job-search">
          <Search size={18} />
          <input ref={input} type="text"
            placeholder={currentView === 'messages' ? 'Search conversations…' : 'Search...'}
            aria-label={currentView === 'messages' ? 'Search conversations' : 'Search applications'}
            value={searchQuery} onChange={e => onSearchChange(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { onSearchChange(''); input.current?.blur(); } }} />
          {searchQuery
            ? <button aria-label="Clear search" onClick={() => { onSearchChange(''); input.current?.focus(); }}><X size={17} /></button>
            : <kbd className="hidden lg:block">{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>}
        </div>}
        <button className="new-job hidden lg:flex" onClick={onAddApplication}>
          <Plus size={18} />New Opportunity
        </button>
        <button className="new-job flex lg:hidden" aria-label="Add application" onClick={onAddApplication}>
          <Plus size={18} />Add
        </button>
      </div>
    </header>
  );
};

export default Header;
