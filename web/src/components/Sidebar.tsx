import { useEffect, useState } from 'react';
import { getHealth, type Health } from '../api';
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  Home,
  Inbox,
  ListChecks,
  Menu,
  Pin,
  Plus,
  Search,
  Star,
} from 'lucide-react';
import { bySortKey, useData } from '../store';
import { useCounts, useGroupCount } from '../selectors';
import { useLegacy } from '../legacy';
import { signOut, useSession } from '../session';
import { go, href, useRoute, useUI, type Route } from '../ui';
import { words } from '../lib/kinds';
import type { Group, GroupKind } from '@listd/shared/types';

const TILES: { route: Route; label: string; icon: typeof Inbox; tone: string; count: keyof ReturnType<typeof useCounts> }[] = [
  { route: { name: 'inbox' }, label: 'Inbox', icon: Inbox, tone: 'sky', count: 'inbox' },
  { route: { name: 'lists' }, label: 'Lists', icon: ListChecks, tone: 'peach', count: 'lists' },
  { route: { name: 'today' }, label: 'Today', icon: Star, tone: 'mint', count: 'today' },
  { route: { name: 'upcoming' }, label: 'Upcoming', icon: CalendarClock, tone: 'lilac', count: 'upcoming' },
  { route: { name: 'events' }, label: 'Events', icon: CalendarDays, tone: 'butter', count: 'events' },
  { route: { name: 'completed' }, label: 'Completed', icon: CheckCircle2, tone: 'rose', count: 'completed' },
];

export function Sidebar() {
  const route = useRoute();
  const counts = useCounts();
  const lists = useData((s) => s.lists);
  const setSearch = useUI((s) => s.setSearch);
  const [menu, setMenu] = useState(false);

  const pinned = lists.filter((l) => l.pinned);

  return (
    <nav className="sidebar">
      <div className="sidebar__top">
        <a className="brand" href="#/" onClick={() => useUI.getState().setDrawer(false)}>
          <ListChecks size={26} aria-hidden />
          listd
        </a>
        <span className="spacer" />
        <button className="icon-btn" title="Search (Ctrl K)" onClick={() => setSearch(true)}>
          <Search size={20} />
        </button>
        <div className="menu-wrap">
          <button className="icon-btn" title="Menu" onClick={() => setMenu(!menu)}>
            <Menu size={20} />
          </button>
          {menu && <MainMenu close={() => setMenu(false)} />}
        </div>
      </div>

      <div className="sidebar__scroll">
        <a className={`home-link ${route.name === 'home' ? 'active' : ''}`} aria-current={route.name === 'home' ? 'page' : undefined} href="#/" onClick={() => useUI.getState().setDrawer(false)}>
          <Home size={17} /> Home
        </a>

        <div className="tiles">
          {TILES.map((t) => {
            const active = route.name === t.route.name;
            const n = counts[t.count] as number;
            return (
              <a
                key={t.label}
                href={href(t.route)}
                onClick={(e) => (e.preventDefault(), go(t.route))}
                className={`tile tone-${t.tone} ${active ? 'active' : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                <span className="tile__icon">
                  <t.icon size={18} />
                </span>
                <span className="tile__count">{n || ''}</span>
                <span className="tile__label">{t.label}</span>
                {t.count === 'today' && counts.overdue && <span className="tile__dot" title="Overdue tasks" />}
              </a>
            );
          })}
        </div>

        {pinned.length > 0 && (
          <div className="nav-section">
            <div className="nav-section__head">Pinned</div>
            {pinned.map((l) => (
              <a
                key={l.id}
                className={`nav-item ${route.name === 'list' && route.id === l.id ? 'active' : ''}`}
                aria-current={route.name === 'list' && route.id === l.id ? 'page' : undefined}
                href={href({ name: 'list', id: l.id })}
                onClick={(e) => (e.preventDefault(), go({ name: 'list', id: l.id }))}
              >
                <Pin size={16} className="nav-item__icon muted" />
                <span className="nav-item__name">{l.title}</span>
                <span className="nav-item__count">{l.items.filter((i) => !i.done).length || ''}</span>
              </a>
            ))}
          </div>
        )}

        <GroupSection kind="group" />
        <GroupSection kind="project" />
      </div>
    </nav>
  );
}

/** The Groups or the Projects section: same tree, same behaviour. */
function GroupSection({ kind }: { kind: GroupKind }) {
  const groups = useData((s) => s.groups);
  const [adding, setAdding] = useState(false);
  const top = groups.filter((g) => !g.parentId && g.kind === kind).sort(bySortKey);
  const w = words(kind);
  return (
    <div className="nav-section">
      <div className="nav-section__head">
        {w.many}
        <span className="spacer" />
        <button className="icon-btn sm" title={`New ${w.one}`} onClick={() => setAdding(true)}>
          <Plus size={18} />
        </button>
      </div>
      {top.map((g) => (
        <GroupNode key={g.id} group={g} all={groups} depth={0} />
      ))}
      {adding && <NewGroupInput parentId={null} kind={kind} done={() => setAdding(false)} />}
      {!top.length && !adding && <div className="muted small pad">No {w.many.toLowerCase()} yet. Type “{w.key} Name …” when adding.</div>}
    </div>
  );
}

function GroupNode({ group, all, depth }: { group: Group; all: Group[]; depth: number }) {
  const route = useRoute();
  const counts = useGroupCount();
  const children = all.filter((g) => g.parentId === group.id).sort(bySortKey);
  const [open, setOpen] = useState(true);
  const active = route.name === 'group' && route.id === group.id;
  return (
    <>
      <a
        className={`nav-item depth-${depth} ${active ? 'active' : ''}`}
        aria-current={active ? 'page' : undefined}
        href={href({ name: 'group', id: group.id })}
        onClick={(e) => (e.preventDefault(), go({ name: 'group', id: group.id }))}
      >
        {children.length ? (
          <button
            className={`twisty ${open ? 'open' : ''}`}
            aria-label={open ? 'Collapse' : 'Expand'}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setOpen(!open);
            }}
          >
            <ChevronRight size={14} />
          </button>
        ) : (
          <span className="twisty" />
        )}
        {group.icon ? (
          <span className="nav-item__icon emoji">{group.icon}</span>
        ) : (
          <span className="nav-item__icon ring" style={{ '--c': group.color } as React.CSSProperties} />
        )}
        <span className="nav-item__name">{group.name}</span>
        <span className="nav-item__count">{counts.get(group.id) || ''}</span>
      </a>
      {open && children.map((c) => <GroupNode key={c.id} group={c} all={all} depth={depth + 1} />)}
    </>
  );
}

export function NewGroupInput({ parentId, kind = 'group', done }: { parentId: string | null; kind?: GroupKind; done: () => void }) {
  const addGroup = useData((s) => s.addGroup);
  const w = words(kind);
  const [v, setV] = useState('');
  const commit = () => {
    const name = v.trim();
    if (name) {
      // allow a leading emoji: "🚗 Car"
      const m = /^(\p{Extended_Pictographic}️?)\s*(.+)$/u.exec(name);
      const id = m ? addGroup(m[2], parentId, m[1], kind) : addGroup(name, parentId, undefined, kind);
      go({ name: 'group', id });
    }
    done();
  };
  return (
    <input
      className="inline-input"
      autoFocus
      placeholder={parentId ? `${w.Sub} name` : `${w.One} name (emoji optional)`}
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') done();
      }}
    />
  );
}

function serverText(health: Health | null | undefined) {
  if (health === undefined) return 'Checking server…';
  if (health === null) return 'Server not reachable';
  const state =
    health.status === 'needs-config'
      ? 'LISTD_SECRET not set'
      : health.status === 'degraded'
        ? 'degraded'
        : health.setupNeeded
          ? 'waiting for first-run setup'
          : 'connected';
  return `Server ${health.version} · ${state}`;
}

function MainMenu({ close }: { close: () => void }) {
  const setCheatsheet = useUI((s) => s.setCheatsheet);
  const setSettings = useUI((s) => s.setSettings);
  const me = useSession((s) => s.me);
  const legacy = useLegacy((s) => s.data);
  const [health, setHealth] = useState<Health | null | undefined>(undefined);
  useEffect(() => {
    const ac = new AbortController();
    getHealth(ac.signal).then(setHealth);
    return () => ac.abort();
  }, []);
  return (
    <>
      <div className="menu-backdrop" onClick={close} />
      {/* right-aligned: the sidebar clips anything past its edge */}
      <div className="menu right">
        <button onClick={() => (setSettings(true), close())}>Settings</button>
        <button onClick={() => (setCheatsheet(true), close())}>Shorthand guide</button>
        {legacy && <button onClick={() => (useLegacy.setState({ offer: true }), go({ name: 'home' }), close())}>Import from this browser…</button>}
        <button onClick={() => (close(), void signOut())}>Sign out</button>
        <div className="menu__note">
          {me && (
            <>
              Signed in as <b>{me.user.username}</b>
              <br />
            </>
          )}
          <span className={`server-dot ${health?.status ?? (health === null ? 'down' : '')}`} />
          {serverText(health)}
        </div>
      </div>
    </>
  );
}
