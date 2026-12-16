/**
 * Search (Ctrl K). Results appear at once from what's loaded (title contains the text),
 * then the server's full-text search adds what isn't on screen: notes, list items,
 * event locations, older completed tasks and past events.
 */
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { CalendarDays, CheckSquare, ListChecks, Search as SearchIcon } from 'lucide-react';
import { MARK_END, MARK_START, type SearchDto } from '@listd/shared/api';
import type { CalEvent, Task } from '@listd/shared/types';
import { api } from '../api';
import { fromEvent, fromTask } from '../convert';
import { relDay } from '../lib/dates';
import { useData } from '../store';
import { go, useUI } from '../ui';
import { kindIcon } from './CaptureBar';
import { words } from '../lib/kinds';

interface Hit {
  key: string;
  icon: ComponentType<{ size?: number }>;
  label: string;
  sub: string;
  /** Where it matched, when not in the title: an excerpt with marked words. */
  match?: string | null;
  act: () => void;
}

const MAX_HITS = 40;

/** The server's results for `q`, or null until they arrive (or when offline). */
function useServerSearch(q: string): SearchDto | null {
  const [result, setResult] = useState<SearchDto | null>(null);
  const text = q.trim();
  useEffect(() => {
    if (!text) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      api
        .get<SearchDto>(`/api/search?q=${encodeURIComponent(text)}`, ctl.signal)
        .then(setResult)
        .catch(() => {}); // offline or signed out: the local results stand
    }, 150);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [text]);
  return result && result.q === text ? result : null;
}

const taskSub = (t: Task) => (t.done ? 'Task · done' : t.due ? `Task · ${relDay(t.due)}` : 'Task');
const eventSub = (e: CalEvent) => `Event · ${relDay(e.date)}`;

/** Renders an excerpt, marking the matched words. */
export function Marked({ text }: { text: string }) {
  const parts = text.split(new RegExp(`${MARK_START}|${MARK_END}`));
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>;
}

export function SearchOverlay() {
  const open = useUI((s) => s.search);
  const setSearch = useUI((s) => s.setSearch);
  const openDetail = useUI((s) => s.openDetail);
  const { tasks, lists, events, groups, remember } = useData();
  const [q, setQ] = useState('');
  const server = useServerSearch(open ? q : '');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearch(true);
      }
      if (e.key === 'Escape') setSearch(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setSearch]);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const hit = (x: string) => x.toLowerCase().includes(s);
    const openTask = (t: Task) => () => openDetail({ kind: 'task', id: t.id });
    const openEvent = (e: CalEvent) => () => openDetail({ kind: 'event', id: e.id });

    // local: everything loaded whose title contains the text
    const local = {
      groups: groups.filter((g) => hit(g.name)).map((g): Hit => ({ key: `g:${g.id}`, icon: kindIcon(g.kind), label: g.name, sub: words(g.kind).One, act: () => go({ name: 'group', id: g.id }) })),
      lists: lists
        .filter((l) => hit(l.title) || l.items.some((i) => hit(i.text)))
        .map((l): Hit => ({ key: `l:${l.id}`, icon: ListChecks, label: l.title, sub: 'List', act: () => go({ name: 'list', id: l.id }) })),
      tasks: [...tasks.filter((t) => !t.done && hit(t.title)), ...tasks.filter((t) => t.done && hit(t.title))].map(
        (t): Hit => ({ key: `t:${t.id}`, icon: CheckSquare, label: t.title, sub: taskSub(t), act: openTask(t) }),
      ),
      events: events.filter((e) => hit(e.title)).map((e): Hit => ({ key: `e:${e.id}`, icon: CalendarDays, label: e.title, sub: eventSub(e), act: openEvent(e) })),
    };
    if (!server) return [...local.groups, ...local.lists, ...local.tasks, ...local.events].slice(0, MAX_HITS);

    // server first (best matches, and things not loaded), then local ones it didn't have
    const fromServer = {
      groups: server.groups.map((g): Hit => ({ key: `g:${g.id}`, icon: kindIcon(g.kind), label: g.name, sub: words(g.kind).One, act: () => go({ name: 'group', id: g.id }) })),
      lists: server.lists.map((l): Hit => ({ key: `l:${l.id}`, icon: ListChecks, label: l.title, sub: 'List', match: l.match, act: () => go({ name: 'list', id: l.id }) })),
      tasks: server.tasks.map(({ task, match }): Hit => {
        const t = tasks.find((x) => x.id === task.id) ?? fromTask(task);
        return { key: `t:${t.id}`, icon: CheckSquare, label: t.title, sub: taskSub(t), match, act: () => (remember({ tasks: [task] }), openTask(t)()) };
      }),
      events: server.events.map(({ event, match }): Hit => {
        const e = events.find((x) => x.id === event.id) ?? fromEvent(event);
        return { key: `e:${e.id}`, icon: CalendarDays, label: e.title, sub: eventSub(e), match, act: () => (remember({ events: [event] }), openEvent(e)()) };
      }),
    };
    const merged = (a: Hit[], b: Hit[]) => [...a, ...b.filter((h) => !a.some((x) => x.key === h.key))];
    return [
      ...merged(fromServer.groups, local.groups),
      ...merged(fromServer.lists, local.lists),
      ...merged(fromServer.tasks, local.tasks),
      ...merged(fromServer.events, local.events),
    ].slice(0, MAX_HITS);
  }, [q, server, tasks, lists, events, groups, openDetail, remember]);

  if (!open) return null;
  const close = () => (setSearch(false), setQ(''));
  return (
    <div className="overlay overlay--top" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet search">
        <div className="search__bar">
          <SearchIcon size={18} />
          <input
            autoFocus
            placeholder="Search tasks, lists, events, groups, projects, notes"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results[0]) (results[0].act(), close());
            }}
          />
        </div>
        <div className="search__results">
          {results.map((r) => (
            <button key={r.key} className="search__hit" onClick={() => (r.act(), close())}>
              <r.icon size={16} />
              <span className="search__text">
                <span className="search__label">{r.label}</span>
                {r.match && (
                  <span className="search__match">
                    <Marked text={r.match} />
                  </span>
                )}
              </span>
              <span className="muted small">{r.sub}</span>
            </button>
          ))}
          {q.trim() && !results.length && <div className="empty">Nothing matches “{q.trim()}”.</div>}
        </div>
      </div>
    </div>
  );
}
