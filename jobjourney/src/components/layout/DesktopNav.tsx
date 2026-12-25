import React from 'react';
import { Sun, Moon, LogOut } from 'lucide-react';
import { AuthUser, ViewType } from '../../types';
import { getAvatarUrl } from '../../utils/avatar';
import { DESKTOP_NAV } from './navItems';
import Brand from './Brand';

interface Props {
  user: AuthUser;
  currentView: ViewType;
  unreadCount: number;
  darkMode: boolean;
  onNavigate: (view: ViewType) => void;
  onToggleTheme: () => void;
  onSignOut: () => void;
}

export default function DesktopNav({
  user, currentView, unreadCount, darkMode, onNavigate, onToggleTheme, onSignOut,
}: Props) {
  const initials = (user.name || user.email).split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  const appearance = darkMode ? 'Switch to light theme' : 'Switch to dark theme';
  return (
    <aside className="topbar hidden lg:block">
      <div className="topbar-inner">
        <button className="brand-home" onClick={() => onNavigate('dashboard')} aria-label="JobJourney home">
          <Brand />
        </button>
        <nav aria-label="Desktop navigation">
          {DESKTOP_NAV.map(({ view, icon: Icon, label, showsUnreadBadge }) => (
            <button key={view} className={'nav-link nav-' + view} onClick={() => onNavigate(view)}
              title={label} aria-current={currentView === view ? 'page' : undefined}>
              <Icon size={17} />
              <span className={view === 'settings' ? 'sr-only' : ''}>{label}</span>
              {showsUnreadBadge && unreadCount > 0 && <span className="unread-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}
            </button>
          ))}
        </nav>
        <button className="nav-icon" onClick={onToggleTheme} title={appearance} aria-label={appearance}>
          {darkMode ? <Sun size={19} /> : <Moon size={19} />}
        </button>
        <div className="profile-tools">
          <button className="profile-link" onClick={() => onNavigate('settings')} aria-label="Open profile" title={user.name || user.email}>
            {user.avatarUrl ? <img src={getAvatarUrl(user)} alt="" /> : initials}
          </button>
          <button className="nav-icon" onClick={onSignOut} aria-label="Sign Out" title="Sign Out"><LogOut size={18} /></button>
        </div>
      </div>
    </aside>
  );
}
