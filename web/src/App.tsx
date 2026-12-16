import { useEffect, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Folder,
  Inbox,
  ListChecks,
  Menu,
  MoreHorizontal,
  PanelLeft,
  Pin,
  PinOff,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import { Sidebar, NewGroupInput } from './components/Sidebar';
import { CaptureSheet, Cheatsheet, DetailPanel, Toast } from './components/Overlays';
import { SearchOverlay } from './components/Search';
import { SettingsSheet } from './components/Settings';
import { SyncBadge } from './components/SyncBadge';
import { toastDeleted } from './feedback';
import { CompletedView, EventsView, GroupView, HomeView, InboxView, ListsView, ListView, TodayView, UpcomingView } from './views/Views';
import { groupPath, useData } from './store';
import { go, useRoute, useUI, type Route } from './ui';
import { words } from './lib/kinds';
import { GroupOptions } from './components/GroupOptions';
import type { Mode } from '@listd/shared/types';

const TITLES: Partial<Record<Route['name'], [string, typeof Inbox]>> = {
  inbox: ['Inbox', Inbox],
  today: ['Today', Star],
  upcoming: ['Upcoming', CalendarClock],
  events: ['Events', CalendarDays],
  lists: ['Lists', ListChecks],
  completed: ['Completed', CheckCircle2],
};

export default function App() {
  const route = useRoute();
  const { drawer, setDrawer, sidebarHidden, toggleSidebar, openCapture } = useUI();

  // the FAB / "n" opens capture with sensible defaults for the current view
  const captureDefaults = (): [Mode | undefined, string | null] => {
    if (route.name === 'group') return ['task', route.id];
    if (route.name === 'events') return ['event', null];
    if (route.name === 'lists') return ['list', null];
    if (route.name === 'list') return ['list', null];
    return [undefined, null];
  };

  useEffect(() => {
    if (route.name === 'home') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/' || e.key === 'n') {
        e.preventDefault();
        openCapture(...captureDefaults());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    document.querySelector('.main__scroll')?.scrollTo(0, 0);
    setDrawer(false);
    useUI.getState().openDetail(null);
  }, [route, setDrawer]);

  return (
    <div className={`app ${sidebarHidden ? 'sidebar-hidden' : ''} ${drawer ? 'drawer-open' : ''}`}>
      <div className="drawer-backdrop" onClick={() => setDrawer(false)} />
      <Sidebar />
      <main className="main">
        <header className="main__head">
          <button className="icon-btn only-mobile" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Menu size={20} />
          </button>
          <button className="icon-btn only-desktop" onClick={toggleSidebar} aria-label="Toggle sidebar">
            <PanelLeft size={20} />
          </button>
          <HeadTitle route={route} />
          <SyncBadge />
        </header>
        <div className="main__scroll">
          <RouteView route={route} />
        </div>
        {route.name !== 'home' && route.name !== 'list' && (
          <button className="fab" aria-label="Quick add" onClick={() => openCapture(...captureDefaults())}>
            <Plus size={26} />
          </button>
        )}
        {route.name === 'home' && (
          <button className="fab only-mobile" aria-label="Quick add" onClick={() => openCapture()}>
            <Plus size={26} />
          </button>
        )}
      </main>
      <CaptureSheet />
      <DetailPanel />
      <SearchOverlay />
      <Cheatsheet />
      <SettingsSheet />
      <Toast />
    </div>
  );
}

function RouteView({ route }: { route: Route }) {
  switch (route.name) {
    case 'inbox':
      return <InboxView />;
    case 'today':
      return <TodayView />;
    case 'upcoming':
      return <UpcomingView />;
    case 'events':
      return <EventsView />;
    case 'lists':
      return <ListsView />;
    case 'completed':
      return <CompletedView />;
    case 'group':
      return <GroupView key={route.id} id={route.id} />;
    case 'list':
      return <ListView key={route.id} id={route.id} />;
    default:
      return <HomeView />;
  }
}

function HeadTitle({ route }: { route: Route }) {
  if (route.name === 'group') return <GroupHead id={route.id} />;
  if (route.name === 'list') return <ListHead id={route.id} />;
  if (route.name === 'home') return <h1 className="main__title">Home</h1>;
  const [title, Icon] = TITLES[route.name]!;
  return (
    <h1 className="main__title">
      <Icon size={18} className={`title-icon tone-${route.name}`} /> {title}
    </h1>
  );
}

function GroupHead({ id }: { id: string }) {
  const groups = useData((s) => s.groups);
  const { updateGroup, deleteGroup } = useData();
  const path = groupPath(groups, id);
  const g = path.at(-1);
  const [menu, setMenu] = useState(false);
  const [addingSub, setAddingSub] = useState(false);
  if (!g) return <h1 className="main__title">Group</h1>;
  const w = words(g.kind);
  const other = g.kind === 'project' ? 'group' : 'project';
  return (
    <>
      <div className="main__title group-head">
        {path.slice(0, -1).map((p) => (
          <a key={p.id} className="crumb" href={`#/group/${p.id}`}>
            {p.icon} {p.name} <span className="muted">›</span>
          </a>
        ))}
        {g.icon ? <span className="emoji">{g.icon}</span> : <span className="ring" style={{ '--c': g.color } as React.CSSProperties} />}
        <input className="title-edit" value={g.name} onChange={(e) => updateGroup(g.id, { name: e.target.value })} aria-label={`${w.One} name`} />
      </div>
      <span className="spacer" />
      {addingSub && (
        <div className="head-pop">
          <NewGroupInput parentId={g.id} kind={g.kind} done={() => setAddingSub(false)} />
        </div>
      )}
      <div className="menu-wrap">
        <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label={`${w.One} actions`}>
          <MoreHorizontal size={20} />
        </button>
        {menu && (
          <>
            <div className="menu-backdrop" onClick={() => setMenu(false)} />
            <div className="menu right">
              {!g.parentId && <button onClick={() => (setAddingSub(true), setMenu(false))}>Add {w.sub}</button>}
              {!g.parentId && (
                <button
                  onClick={() => {
                    const taken = groups.some((x) => !x.parentId && x.kind === other && x.name.toLowerCase() === g.name.toLowerCase());
                    if (taken) alert(`There is already a ${words(other).one} called “${g.name}”. Rename one of them first.`);
                    else updateGroup(g.id, { kind: other });
                    setMenu(false);
                  }}
                >
                  Move to {words(other).many}
                </button>
              )}
              <button
                onClick={() => {
                  const icon = prompt(`Emoji for this ${w.one} (blank for a coloured dot)`, g.icon ?? '');
                  if (icon !== null) updateGroup(g.id, { icon: icon.trim() || undefined });
                  setMenu(false);
                }}
              >
                Change icon
              </button>
              <button
                className="danger"
                onClick={() => {
                  if (confirm(`Delete “${g.name}”? Its tasks, lists and events move to the Inbox.`)) {
                    deleteGroup(g.id);
                    go({ name: 'home' });
                    toastDeleted(`Deleted “${g.name}”`, 'groups', g.id);
                  }
                  setMenu(false);
                }}
              >
                <Trash2 size={14} /> Delete {w.one}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}

function ListHead({ id }: { id: string }) {
  const list = useData((s) => s.lists.find((l) => l.id === id));
  const { updateList, deleteList } = useData();
  const [menu, setMenu] = useState(false);
  if (!list) return <h1 className="main__title">List</h1>;
  return (
    <>
      <div className="main__title">
        <ListChecks size={18} className="title-icon tone-lists" />
        <input className="title-edit" value={list.title} onChange={(e) => updateList(id, { title: e.target.value })} aria-label="List name" />
      </div>
      <span className="spacer" />
      <label className="head-select" title="Group">
        <Folder size={15} />
        <select value={list.groupId ?? ''} onChange={(e) => updateList(id, { groupId: e.target.value || null })}>
          <option value="">No group</option>
          <GroupOptions />
        </select>
      </label>
      <button className="icon-btn" title={list.pinned ? 'Unpin' : 'Pin to sidebar'} onClick={() => updateList(id, { pinned: !list.pinned })}>
        {list.pinned ? <PinOff size={18} /> : <Pin size={18} />}
      </button>
      <div className="menu-wrap">
        <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="List actions">
          <MoreHorizontal size={20} />
        </button>
        {menu && (
          <>
            <div className="menu-backdrop" onClick={() => setMenu(false)} />
            <div className="menu right">
              <button
                className="danger"
                onClick={() => {
                  if (confirm(`Delete list “${list.title}”?`)) {
                    deleteList(id);
                    go({ name: 'lists' });
                    toastDeleted(`Deleted “${list.title}”`, 'lists', id);
                  }
                  setMenu(false);
                }}
              >
                <Trash2 size={14} /> Delete list
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
