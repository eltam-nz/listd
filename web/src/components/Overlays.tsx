import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, CheckSquare, Folder, ListChecks, Search as SearchIcon, Trash2, X } from 'lucide-react';
import { CaptureBar } from './CaptureBar';
import { groupRefs, useData } from '../store';
import { toastDeleted } from '../feedback';
import { go, useUI } from '../ui';
import { plusDays, relDay } from '../lib/dates';
import { nextMonday } from 'date-fns';
import { iso } from '../lib/dates';
import type { ID } from '@listd/shared/types';

/* ------------------------------------------------------------------ capture sheet (FAB / mobile) */

export function CaptureSheet() {
  const { open, contextGroupId } = useUI((s) => s.capture);
  const close = useUI((s) => s.closeCapture);
  if (!open) return null;
  return (
    <div className="overlay overlay--sheet" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet capture-sheet" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <CaptureBar variant="sheet" contextGroupId={contextGroupId} autoFocus onSubmitted={close} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ detail panel */

function GroupSelect({ value, onChange }: { value: ID | null; onChange: (v: ID | null) => void }) {
  const groups = useData((s) => s.groups);
  const refs = useMemo(() => groupRefs(groups).sort((a, b) => a.path.join('/').localeCompare(b.path.join('/'))), [groups]);
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Inbox (no group)</option>
      {refs.map((r) => (
        <option key={r.id} value={r.id}>
          {'  '.repeat(r.path.length - 1)}
          {r.path.at(-1)}
        </option>
      ))}
    </select>
  );
}

export function DetailPanel() {
  const detail = useUI((s) => s.detail);
  const openDetail = useUI((s) => s.openDetail);
  const close = () => openDetail(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!detail) return null;
  return (
    <div className="overlay overlay--side" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <aside className="sheet detail">
        <button className="icon-btn detail__close" onClick={close} aria-label="Close">
          <X size={18} />
        </button>
        {detail.kind === 'task' ? <TaskDetail id={detail.id} close={close} /> : <EventDetail id={detail.id} close={close} />}
      </aside>
    </div>
  );
}

function TaskDetail({ id, close }: { id: ID; close: () => void }) {
  const task = useData((s) => s.tasks.find((t) => t.id === id));
  const { updateTask, toggleTask, deleteTask } = useData();
  if (!task) return null;
  const up = (p: Parameters<typeof updateTask>[1]) => updateTask(id, p);
  const now = new Date();
  return (
    <div className="form">
      <div className="detail__kind">
        <CheckSquare size={14} /> Task
      </div>
      <div className="detail__title-row">
        <button className={`check lg p${task.priority} ${task.done ? 'on' : ''}`} onClick={() => toggleTask(id)} aria-label="Toggle done">
          ✓
        </button>
        <input className="detail__title" value={task.title} onChange={(e) => up({ title: e.target.value })} />
      </div>

      <label>Due</label>
      <div className="quick-dates">
        <button onClick={() => up({ due: iso(now) })}>Today</button>
        <button onClick={() => up({ due: plusDays(now, 1) })}>Tomorrow</button>
        <button onClick={() => up({ due: iso(nextMonday(now)) })}>Next week</button>
        {task.due && <button onClick={() => up({ due: undefined, dueTime: undefined })}>Clear</button>}
      </div>
      <div className="field-row">
        <input type="date" value={task.due ?? ''} onChange={(e) => up({ due: e.target.value || undefined })} />
        <input type="time" value={task.dueTime ?? ''} onChange={(e) => up({ dueTime: e.target.value || undefined })} />
      </div>
      {task.due && <div className="muted small">{relDay(task.due)}</div>}

      <label>Group</label>
      <GroupSelect value={task.groupId} onChange={(groupId) => up({ groupId })} />

      <label>Priority</label>
      <div className="seg">
        {([0, 1, 2, 3] as const).map((p) => (
          <button key={p} className={`p${p} ${task.priority === p ? 'active' : ''}`} onClick={() => up({ priority: p })}>
            {p ? `P${p}` : 'None'}
          </button>
        ))}
      </div>

      <label>Notes</label>
      <textarea rows={4} value={task.notes ?? ''} placeholder="Add details…" onChange={(e) => up({ notes: e.target.value })} />

      <button
        className="btn danger"
        onClick={() => {
          deleteTask(id);
          close();
          toastDeleted('Task deleted', 'tasks', id);
        }}
      >
        <Trash2 size={15} /> Delete task
      </button>
    </div>
  );
}

function EventDetail({ id, close }: { id: ID; close: () => void }) {
  const ev = useData((s) => s.events.find((e) => e.id === id));
  const { updateEvent, deleteEvent } = useData();
  if (!ev) return null;
  const up = (p: Parameters<typeof updateEvent>[1]) => updateEvent(id, p);
  return (
    <div className="form">
      <div className="detail__kind">
        <CalendarDays size={14} /> Event
      </div>
      <input className="detail__title" value={ev.title} onChange={(e) => up({ title: e.target.value })} />
      <label>Date</label>
      <input type="date" value={ev.date} onChange={(e) => e.target.value && up({ date: e.target.value })} />
      <label>Time</label>
      <div className="field-row">
        <input type="time" value={ev.start ?? ''} onChange={(e) => up({ start: e.target.value || undefined })} />
        <span className="muted">to</span>
        <input type="time" value={ev.end ?? ''} disabled={!ev.start} title={ev.start ? undefined : 'Set a start time first'} onChange={(e) => up({ end: e.target.value || undefined })} />
      </div>
      <div className="muted small">{ev.start ? '' : 'All-day event'}</div>
      <label>Group</label>
      <GroupSelect value={ev.groupId} onChange={(groupId) => up({ groupId })} />
      <label>Location</label>
      <input value={ev.location ?? ''} placeholder="Optional" onChange={(e) => up({ location: e.target.value || undefined })} />
      <label>Notes</label>
      <textarea rows={4} value={ev.notes ?? ''} placeholder="Add details…" onChange={(e) => up({ notes: e.target.value })} />
      <button
        className="btn danger"
        onClick={() => {
          deleteEvent(id);
          close();
          toastDeleted('Event deleted', 'events', id);
        }}
      >
        <Trash2 size={15} /> Delete event
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ search */

export function SearchOverlay() {
  const open = useUI((s) => s.search);
  const setSearch = useUI((s) => s.setSearch);
  const openDetail = useUI((s) => s.openDetail);
  const { tasks, lists, events, groups } = useData();
  const [q, setQ] = useState('');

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
    return [
      ...groups.filter((g) => hit(g.name)).map((g) => ({ key: g.id, icon: Folder, label: g.name, sub: 'Group', act: () => go({ name: 'group', id: g.id }) })),
      ...lists
        .filter((l) => hit(l.title) || l.items.some((i) => hit(i.text)))
        .map((l) => ({ key: l.id, icon: ListChecks, label: l.title, sub: 'List', act: () => go({ name: 'list', id: l.id }) })),
      ...tasks
        .filter((t) => hit(t.title))
        .map((t) => ({ key: t.id, icon: CheckSquare, label: t.title, sub: t.done ? 'Task · done' : t.due ? `Task · ${relDay(t.due)}` : 'Task', act: () => openDetail({ kind: 'task', id: t.id }) })),
      ...events
        .filter((e) => hit(e.title))
        .map((e) => ({ key: e.id, icon: CalendarDays, label: e.title, sub: `Event · ${relDay(e.date)}`, act: () => openDetail({ kind: 'event', id: e.id }) })),
    ].slice(0, 30);
  }, [q, tasks, lists, events, groups, openDetail]);

  if (!open) return null;
  const close = () => (setSearch(false), setQ(''));
  return (
    <div className="overlay overlay--top" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet search">
        <div className="search__bar">
          <SearchIcon size={18} />
          <input
            autoFocus
            placeholder="Search tasks, lists, events, groups"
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
              <span>{r.label}</span>
              <span className="muted small">{r.sub}</span>
            </button>
          ))}
          {q && !results.length && <div className="empty">Nothing matches “{q}”.</div>}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ toast */

export function Toast() {
  const toast = useUI((s) => s.toast);
  const hide = useUI((s) => s.hideToast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(hide, toast.tone === 'error' ? 8000 : 5000);
    return () => clearTimeout(t);
  }, [toast, hide]);
  if (!toast) return null;
  return (
    <div className={`toast ${toast.tone === 'error' ? 'toast--error' : ''}`} key={toast.key} role={toast.tone === 'error' ? 'alert' : 'status'}>
      <span>{toast.message}</span>
      {toast.actions.map((a) => (
        <button key={a.label} onClick={a.run}>
          {a.label}
        </button>
      ))}
      {toast.tone === 'error' && (
        <button onClick={hide} aria-label="Dismiss">
          <X size={14} />
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ shorthand guide */

const GUIDE: [string, string, string][] = [
  ['Group', 'gr Lamp', 'Put it in a group. Matches existing groups and subgroups, including multi-word names.'],
  ['Subgroup', 'gr Lamp/Wiring', 'Slash for a path. Unknown names are created when you press Enter.'],
  ['New multi-word group', 'gr "Car Stuff"', 'Quotes for a new name with spaces.'],
  ['Day', 'today · tom · fri · next fri', 'A weekday always means the next one (never today).'],
  ['Relative', 'in 3 days · in 2w · +5d · next week', ''],
  ['Date', '24/12 · 24 dec · dec 24 · 2027-01-10', 'Day first. Past dates roll to next year.'],
  ['Connector', 'on fri · by 24/12 · due tom · at 3pm', 'Optional; swallowed with the date.'],
  ['Time', '9am · 14:30 · at 3 · noon', '“at 3” means 3 pm. A time with no date means today.'],
  ['Time range', '3-4pm · 9:00-10:30 · 2pm to 4pm', 'Events only keep the end time.'],
  ['Duration', '1h · 45m · 1h30m · for 2 hours', 'Events only.'],
  ['Priority', '!!! · !! · !  or  !1 · !2 · !3', '!!! / !1 is the highest.'],
  ['List items', 'Groceries: milk, eggs, bread', 'List mode. Adds to the list if it already exists.'],
];

export function Cheatsheet() {
  const open = useUI((s) => s.cheatsheet);
  const set = useUI((s) => s.setCheatsheet);
  if (!open) return null;
  return (
    <div className="overlay overlay--center" onMouseDown={(e) => e.target === e.currentTarget && set(false)}>
      <div className="sheet guide" onKeyDown={(e) => e.key === 'Escape' && set(false)}>
        <div className="guide__head">
          <h2>Shorthand</h2>
          <button className="icon-btn" onClick={() => set(false)} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <p className="muted">
          Words that aren’t shorthand become the title. Recognised parts light up as you type; tap a chip’s × to keep that
          word as plain text.
        </p>
        <table>
          <tbody>
            {GUIDE.map(([what, ex, note]) => (
              <tr key={what}>
                <th>{what}</th>
                <td>
                  <code>{ex}</code>
                  {note && <div className="muted small">{note}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3>Keys</h3>
        <ul className="keys">
          <li>
            <kbd>Tab</kbd> next mode (or accept the group suggestion) · <kbd>Shift Tab</kbd> previous mode
          </li>
          <li>
            <kbd>Alt 1</kbd> <kbd>Alt 2</kbd> <kbd>Alt 3</kbd> Task, List, Event
          </li>
          <li>
            <kbd>/</kbd> or <kbd>N</kbd> focus quick add · <kbd>Ctrl K</kbd> search · <kbd>Esc</kbd> clear or close
          </li>
        </ul>
      </div>
    </div>
  );
}
