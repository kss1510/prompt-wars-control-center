import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGroup, motion } from 'framer-motion';
import {
  ArrowLineLeft,
  ArrowLineRight,
  CaretDown,
  CornersIn,
  CornersOut,
  List,
  MagnifyingGlass,
  SignOut,
  X
} from '@phosphor-icons/react';

const GROUPS = ['Live', 'Setup', 'Tools'];
const LIQUID_SPRING = { type: 'spring', stiffness: 420, damping: 32 };
const SHELL_SPRING = { type: 'spring', stiffness: 360, damping: 32 };

function getInitials(name, fallback = 'PW') {
  const clean = String(name || '').trim();
  if (!clean) return fallback;
  const words = clean.split(/[\s._-]+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function formatRoleLabel(role) {
  const s = String(role || 'student').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Student';
}

function buildGroupedNav(nav, query) {
  const q = query.trim().toLowerCase();
  return GROUPS.map((group) => ({
    group,
    items: nav.filter((item) => {
      if ((item.group || 'Tools') !== group) return false;
      return !q || item.label.toLowerCase().includes(q);
    })
  })).filter((section) => section.items.length > 0);
}

export function Sidebar({
  nav,
  currentPage,
  navigatePage,
  collapsed,
  onToggleCollapse,
  isFullscreen,
  onToggleImmersive,
  mobileOpen,
  setMobileOpen,
  roleLabel,
  userDisplay,
  signOut
}) {
  const [query, setQuery] = useState('');
  const [openGroups, setOpenGroups] = useState({ Live: true, Setup: true, Tools: true });

  const sections = useMemo(() => buildGroupedNav(nav, collapsed ? '' : query), [nav, query, collapsed]);
  const mobileSections = useMemo(() => buildGroupedNav(nav, query), [nav, query]);
  const initials = useMemo(() => getInitials(userDisplay || roleLabel), [userDisplay, roleLabel]);
  const roleText = useMemo(() => formatRoleLabel(roleLabel), [roleLabel]);
  const searching = query.trim().length > 0;

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, setMobileOpen]);

  const toggleGroup = (group) => {
    setOpenGroups((prev) => ({ ...prev, [group]: !prev[group] }));
  };

  const pickPage = (id) => {
    navigatePage(id);
    setMobileOpen(false);
  };

  return (
    <>
      <motion.aside
        className={`sidebar liquid-sidebar ${collapsed ? 'collapsed' : ''}`}
        initial={false}
        animate={{ width: collapsed ? 72 : 264 }}
        transition={SHELL_SPRING}
        aria-label="Primary navigation"
      >
        <div className="liquid-head">
          <a
            className="liquid-brand"
            href="#"
            onClick={(e) => {
              e.preventDefault();
              navigatePage('overview');
            }}
            title={collapsed ? 'Prompt Wars' : undefined}
          >
            <span className="liquid-logo">PW</span>
            {!collapsed && <span className="liquid-brand-title">Prompt Wars</span>}
          </a>

          <button
            type="button"
            className="liquid-collapse-btn"
            onClick={onToggleCollapse}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <ArrowLineRight size={16} weight="regular" aria-hidden="true" />
            ) : (
              <ArrowLineLeft size={16} weight="regular" aria-hidden="true" />
            )}
          </button>
        </div>

        {!collapsed && (
          <div className="liquid-search">
            <MagnifyingGlass size={15} weight="regular" className="liquid-search-icon" aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setQuery('');
              }}
              placeholder="Find a page"
              aria-label="Find a page"
            />
            {searching && (
              <button
                type="button"
                className="liquid-search-clear"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                title="Clear search"
              >
                <X size={13} weight="bold" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <LayoutGroup id="liquid-sidebar-nav">
          <nav className="liquid-nav" aria-label="Workspace sections">
            {sections.map(({ group, items }) => {
              const isOpen = collapsed || searching || openGroups[group] !== false;
              return (
                <div className="liquid-group" key={group}>
                  {!collapsed && (
                    <button
                      type="button"
                      className="liquid-group-toggle"
                      onClick={() => toggleGroup(group)}
                      aria-expanded={isOpen}
                    >
                      <span>{group}</span>
                      <CaretDown
                        size={12}
                        weight="bold"
                        className={`liquid-caret ${isOpen ? 'open' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  )}
                  {isOpen && (
                    <div className="liquid-group-items">
                      {items.map(({ id, label, icon: Icon }) => {
                        const isActive = currentPage === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            className={`liquid-item ${isActive ? 'active' : ''}`}
                            onClick={() => navigatePage(id)}
                            title={collapsed ? label : undefined}
                            aria-current={isActive ? 'page' : undefined}
                          >
                            {isActive && (
                              <motion.span
                                layoutId="liquid-sidebar-active"
                                className="liquid-active-pill"
                                aria-hidden="true"
                                transition={LIQUID_SPRING}
                              />
                            )}
                            <span className="liquid-item-content">
                              <Icon
                                size={17}
                                weight={isActive ? 'duotone' : 'regular'}
                                className="liquid-icon"
                                aria-hidden="true"
                              />
                              {!collapsed && <span className="liquid-label">{label}</span>}
                              {!collapsed && isActive && <span className="liquid-active-dot" aria-hidden="true" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {!collapsed && sections.length === 0 && (
              <p className="liquid-empty">No pages match &ldquo;{query.trim()}&rdquo;.</p>
            )}
          </nav>
        </LayoutGroup>

        <div className="liquid-footer">
          {onToggleImmersive && (
            <button
              type="button"
              className={`liquid-immersive-btn ${isFullscreen ? 'is-active' : ''}`}
              onClick={onToggleImmersive}
              title={isFullscreen ? 'Exit Immersive Mode (Esc)' : 'Enter Immersive Mode'}
              aria-label={isFullscreen ? 'Exit Immersive Mode' : 'Enter Immersive Mode'}
              aria-pressed={Boolean(isFullscreen)}
            >
              {isFullscreen ? (
                <CornersIn size={16} weight="regular" className="liquid-icon" aria-hidden="true" />
              ) : (
                <CornersOut size={16} weight="regular" className="liquid-icon" aria-hidden="true" />
              )}
              {!collapsed && (
                <span className="liquid-immersive-label">
                  {isFullscreen ? 'Exit Immersive Mode' : 'Enter Immersive Mode'}
                </span>
              )}
            </button>
          )}

          <div className="liquid-profile-card" title={`${userDisplay} · ${roleText}`}>
            <span className="liquid-avatar" aria-hidden="true">
              {initials}
            </span>
            {!collapsed && (
              <div className="liquid-profile-meta">
                <b>{userDisplay}</b>
                <small className="role-pill">{roleLabel || 'student'}</small>
              </div>
            )}
            <button
              type="button"
              className="liquid-signout-btn"
              onClick={signOut}
              title="Sign out"
              aria-label="Sign out"
            >
              <SignOut size={16} weight="regular" aria-hidden="true" />
            </button>
          </div>
        </div>
      </motion.aside>

      {mobileOpen && (
        <div
          className="mobile-drawer-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
        >
          <aside className="mobile-drawer" aria-label="Mobile navigation drawer">
            <div className="mobile-drawer-head">
              <div className="brand">
                <span className="liquid-logo">PW</span>
                <span>
                  <b>Prompt Wars</b>
                  <small>Control Center</small>
                </span>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation menu"
              >
                <X size={18} weight="regular" />
              </button>
            </div>

            <div className="liquid-search">
              <MagnifyingGlass size={15} weight="regular" className="liquid-search-icon" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setQuery('');
                }}
                placeholder="Find a page"
                aria-label="Find a page"
              />
            </div>

            <nav className="mobile-drawer-nav liquid-nav">
              {mobileSections.map(({ group, items }) => {
                const isOpen = searching || openGroups[group] !== false;
                return (
                  <div className="liquid-group" key={group}>
                    <button
                      type="button"
                      className="liquid-group-toggle"
                      onClick={() => toggleGroup(group)}
                      aria-expanded={isOpen}
                    >
                      <span>{group}</span>
                      <CaretDown
                        size={12}
                        weight="bold"
                        className={`liquid-caret ${isOpen ? 'open' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen && (
                      <div className="liquid-group-items">
                        {items.map(({ id, label, icon: Icon }) => {
                          const isActive = currentPage === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              className={`liquid-item ${isActive ? 'active' : ''}`}
                              onClick={() => pickPage(id)}
                              aria-current={isActive ? 'page' : undefined}
                            >
                              {isActive && <span className="liquid-active-pill" aria-hidden="true" />}
                              <span className="liquid-item-content">
                                <Icon
                                  size={17}
                                  weight={isActive ? 'duotone' : 'regular'}
                                  className="liquid-icon"
                                  aria-hidden="true"
                                />
                                <span className="liquid-label">{label}</span>
                                {isActive && <span className="liquid-active-dot" aria-hidden="true" />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>

            {onToggleImmersive && (
              <button
                type="button"
                className={`liquid-immersive-btn ${isFullscreen ? 'is-active' : ''}`}
                onClick={() => {
                  setMobileOpen(false);
                  onToggleImmersive();
                }}
                title={isFullscreen ? 'Exit Immersive Mode (Esc)' : 'Enter Immersive Mode'}
                aria-label={isFullscreen ? 'Exit Immersive Mode' : 'Enter Immersive Mode'}
                aria-pressed={Boolean(isFullscreen)}
              >
                {isFullscreen ? (
                  <CornersIn size={16} weight="regular" className="liquid-icon" aria-hidden="true" />
                ) : (
                  <CornersOut size={16} weight="regular" className="liquid-icon" aria-hidden="true" />
                )}
                <span className="liquid-immersive-label">
                  {isFullscreen ? 'Exit Immersive Mode' : 'Enter Immersive Mode'}
                </span>
              </button>
            )}

            <div className="liquid-profile-card">
              <span className="liquid-avatar" aria-hidden="true">
                {initials}
              </span>
              <div className="liquid-profile-meta">
                <b>{userDisplay}</b>
                <small>{roleText}</small>
              </div>
              <button
                type="button"
                className="liquid-signout-btn"
                onClick={signOut}
                title="Sign out"
                aria-label="Sign out"
              >
                <SignOut size={16} weight="regular" aria-hidden="true" />
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

export function MobileTopBar({ nav, currentPage, navigatePage, onOpenDrawer, roleLabel, isHost, signOut }) {
  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="icon-button"
            onClick={onOpenDrawer}
            aria-label="Open navigation menu"
          >
            <List size={18} weight="regular" />
          </button>
          <a
            className="brand"
            href="#"
            onClick={(e) => {
              e.preventDefault();
              navigatePage('overview');
            }}
          >
            <span className="logo">PW</span>
            <span>
              <b>Prompt Wars</b>
              <small>Control Center</small>
            </span>
          </a>
        </div>
        <div className="top-actions">
          <span className={`mobile-role-badge ${isHost ? 'host' : ''}`}>{roleLabel}</span>
          <button type="button" className="icon-button" onClick={signOut} title="Sign out" aria-label="Sign out">
            <SignOut size={17} weight="regular" />
          </button>
        </div>
      </header>

      <div className="mobile-tabs">
        {nav.map((n) => (
          <button
            key={n.id}
            type="button"
            className={currentPage === n.id ? 'active' : ''}
            onClick={() => navigatePage(n.id)}
          >
            {n.label}
          </button>
        ))}
      </div>
    </>
  );
}
