import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDays, format } from 'date-fns';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { CaptureBar } from '../components/CaptureBar';
import { ImportBanner } from '../components/ImportBanner';
import { Empty, EventRow, ListCard, Section, TaskRow } from '../components/Rows';
import { bySortKey, groupTree, useData } from '../store';
import { byDue, byStart } from '../selectors';
import { dayDiff, fromIso, iso, relDay, todayIso } from '../lib/dates';
import { useUI } from '../ui';
import type { CalEvent, ID, Task } from '@listd/shared/types';

/* ------------------------------------------------------------------ Home */

export function HomeView() {
  const { tasks, events, lists } = useData();
  const today = todayIso();
  const now = new Date();
  const h = now.getHours();
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';

  const overdue = tasks.filter((t) => !t.done && t.due && t.due < today).sort(byDue);
  const dueToday = tasks.filter((t) => !t.done && t.due === today).sort(byDue);
  const evToday = events.filter((e) => e.date === today).sort(byStart);
  const pinned = lists.filter((l) => l.pinned);
  const recent = [...tasks]
    .filter((t) => !t.done)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 4);
  const nextDays = [1, 2, 3].map((n) => iso(addDays(now, n)));

  return (
    <div className="view home">
      <header className="home__hello">
        <h1>{greet}</h1>
        <p className="muted">
          {format(now, 'EEEE d MMMM')} · {dueToday.length + overdue.length} task{dueToday.length + overdue.length === 1 ? '' : 's'} ·{' '}
          {evToday.length} event{evToday.length === 1 ? '' : 's'}
        </p>
      </header>

      <ImportBanner />

      <CaptureBar variant="inline" />

      {pinned.length > 0 && (
        <div className="home__pinned only-wide">
          <Section title="Pinned lists" action={<a href="#/lists" className="link">All lists</a>}>
            <div className="list-grid">
              {pinned.map((l) => (
                <ListCard key={l.id} list={l} />
              ))}
            </div>
          </Section>
        </div>
      )}

      <div className="home__grid">
        <div className="home__col">
          {overdue.length > 0 && (
            <Section title="Overdue" count={overdue.length} tone="red">
              <div className="card">
                {overdue.map((t) => (
                  <TaskRow key={t.id} task={t} />
                ))}
              </div>
            </Section>
          )}
          <Section title="Today" count={dueToday.length + evToday.length} action={<a href="#/today" className="link">Open</a>}>
            {evToday.length > 0 && (
              <div className="card">
                {evToday.map((e) => (
                  <EventRow key={e.id} ev={e} />
                ))}
              </div>
            )}
            {dueToday.length > 0 && (
              <div className="card">
                {dueToday.map((t) => (
                  <TaskRow key={t.id} task={t} showDate={false} />
                ))}
              </div>
            )}
            {!evToday.length && !dueToday.length && <Empty>Nothing due today.</Empty>}
          </Section>

          <Section title="Next few days" action={<a href="#/upcoming" className="link">Upcoming</a>}>
            {nextDays.map((d) => {
              const ev = events.filter((e) => e.date === d).sort(byStart);
              const ts = tasks.filter((t) => !t.done && t.due === d).sort(byDue);
              if (!ev.length && !ts.length) return null;
              return (
                <div key={d} className="day-block compact">
                  <DayHead date={d} />
                  <div className="card">
                    {ev.map((e) => (
                      <EventRow key={e.id} ev={e} />
                    ))}
                    {ts.map((t) => (
                      <TaskRow key={t.id} task={t} showDate={false} />
                    ))}
                  </div>
                </div>
              );
            })}
          </Section>
        </div>

        <div className="home__col">
          {pinned.length > 0 && (
            <div className="only-narrow">
            <Section title="Pinned lists" action={<a href="#/lists" className="link">All lists</a>}>
              <div className="list-grid">
                {pinned.map((l) => (
                  <ListCard key={l.id} list={l} />
                ))}
              </div>
            </Section>
            </div>
          )}
          <Section title="Recently added">
            <div className="card">
              {recent.map((t) => (
                <TaskRow key={t.id} task={t} />
              ))}
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

function DayHead({ date }: { date: string }) {
  const d = fromIso(date);
  const diff = dayDiff(date);
  return (
    <h3 className={`day-head ${diff === 0 ? 'is-today' : ''}`}>
      <b>{format(d, 'd')}</b> {format(d, 'EEE')}
      {diff <= 1 && diff >= 0 && <span className="muted"> · {relDay(date)}</span>}
      {diff > 1 && d.getMonth() !== new Date().getMonth() && <span className="muted"> · {format(d, 'MMM')}</span>}
    </h3>
  );
}

/* ------------------------------------------------------------------ Today */

export function TodayView() {
  const { tasks, events } = useData();
  const today = todayIso();
  const overdue = tasks.filter((t) => !t.done && t.due && t.due < today).sort(byDue);
  const due = tasks.filter((t) => !t.done && t.due === today).sort(byDue);
  const doneToday = tasks.filter((t) => t.done && t.doneAt?.slice(0, 10) === today);
  const ev = events.filter((e) => e.date === today).sort(byStart);
  return (
    <div className="view">
      {overdue.length > 0 && (
        <Section title="Overdue" count={overdue.length} tone="red">
          <div className="card">
            {overdue.map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </div>
        </Section>
      )}
      <Section title="Schedule" count={ev.length}>
        {ev.length ? (
          <div className="card">
            {ev.map((e) => (
              <EventRow key={e.id} ev={e} />
            ))}
          </div>
        ) : (
          <Empty>No events today.</Empty>
        )}
      </Section>
      <Section title="Tasks" count={due.length}>
        {due.length ? (
          <div className="card">
            {due.map((t) => (
              <TaskRow key={t.id} task={t} showDate={false} />
            ))}
          </div>
        ) : (
          <Empty>All clear for today 🎉</Empty>
        )}
      </Section>
      <DoneToggle tasks={doneToday} label="Done today" />
    </div>
  );
}

function DoneToggle({ tasks, label = 'Completed', hideGroup }: { tasks: Task[]; label?: string; hideGroup?: ID }) {
  const [open, setOpen] = useState(false);
  if (!tasks.length) return null;
  return (
    <div className="done-toggle">
      <button className="link" onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {label} ({tasks.length})
      </button>
      {open && (
        <div className="card">
          {tasks.map((t) => (
            <TaskRow key={t.id} task={t} hideGroup={hideGroup} />
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Upcoming (screenshot-style agenda) */

function Agenda({ tasks, events, days = 14 }: { tasks: Task[]; events: CalEvent[]; days?: number }) {
  const now = new Date();
  const dayList = Array.from({ length: days }, (_, i) => iso(addDays(now, i)));
  const horizon = iso(addDays(now, days));
  const later = useMemo(() => {
    const m = new Map<string, { tasks: Task[]; events: CalEvent[] }>();
    const key = (d: string) => d.slice(0, 7);
    for (const t of tasks) if (t.due && t.due >= horizon) (m.get(key(t.due)) ?? m.set(key(t.due), { tasks: [], events: [] }).get(key(t.due))!).tasks.push(t);
    for (const e of events) if (e.date >= horizon) (m.get(key(e.date)) ?? m.set(key(e.date), { tasks: [], events: [] }).get(key(e.date))!).events.push(e);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [tasks, events, horizon]);

  return (
    <>
      {dayList.map((d) => {
        const ev = events.filter((e) => e.date === d).sort(byStart);
        const ts = tasks.filter((t) => t.due === d).sort(byDue);
        return (
          <div key={d} className={`day-block ${!ev.length && !ts.length ? 'is-empty' : ''}`}>
            <DayHead date={d} />
            {(ev.length > 0 || ts.length > 0) && (
              <div className="card">
                {ev.map((e) => (
                  <EventRow key={e.id} ev={e} />
                ))}
                {ts.map((t) => (
                  <TaskRow key={t.id} task={t} showDate={false} />
                ))}
              </div>
            )}
          </div>
        );
      })}
      {later.map(([month, v]) => (
        <div key={month} className="day-block">
          <h3 className="day-head month">
            <MonthLabel month={month} from={horizon} />
          </h3>
          <div className="card">
            {v.events.sort(byStart).map((e) => (
              <EventRow key={e.id} ev={e} showDate />
            ))}
            {v.tasks.sort(byDue).map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

function MonthLabel({ month, from }: { month: string; from: string }) {
  const first = fromIso(month + '-01');
  const name = format(first, first.getFullYear() === new Date().getFullYear() ? 'MMMM' : 'MMMM yyyy');
  if (from.slice(0, 7) !== month) return <>{name}</>;
  // partial month after the day-by-day horizon, e.g. "December 29 – 31"
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return (
    <>
      {name} <span className="muted">{+from.slice(8)} – {last}</span>
    </>
  );
}

export function UpcomingView() {
  const { tasks, events } = useData();
  const today = todayIso();
  const open = tasks.filter((t) => !t.done && t.due && t.due >= today);
  const ev = events.filter((e) => e.date >= today);
  return (
    <div className="view">
      <Agenda tasks={open} events={ev} />
    </div>
  );
}

export function EventsView() {
  const events = useData((s) => s.events);
  const today = todayIso();
  const [past, setPast] = useState(false);
  const old = events.filter((e) => e.date < today).sort(byStart).reverse();
  return (
    <div className="view">
      <Agenda tasks={[]} events={events.filter((e) => e.date >= today)} />
      {old.length > 0 && (
        <div className="done-toggle">
          <button className="link" onClick={() => setPast(!past)}>
            {past ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Past events ({old.length})
          </button>
          {past && (
            <div className="card">
              {old.map((e) => (
                <EventRow key={e.id} ev={e} showDate />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Inbox */

export function InboxView() {
  const { tasks, lists, events } = useData();
  const t = tasks.filter((x) => !x.groupId && !x.done).sort(byDue);
  const l = lists.filter((x) => !x.groupId);
  const e = events.filter((x) => !x.groupId && x.date >= todayIso()).sort(byStart);
  return (
    <div className="view">
      <p className="muted intro">Anything added without a group lands here. Open an item to file it into a group.</p>
      <Section title="Tasks" count={t.length}>
        {t.length ? (
          <div className="card">
            {t.map((x) => (
              <TaskRow key={x.id} task={x} />
            ))}
          </div>
        ) : (
          <Empty>Inbox zero.</Empty>
        )}
      </Section>
      {e.length > 0 && (
        <Section title="Events" count={e.length}>
          <div className="card">
            {e.map((x) => (
              <EventRow key={x.id} ev={x} showDate />
            ))}
          </div>
        </Section>
      )}
      {l.length > 0 && (
        <Section title="Lists" count={l.length}>
          <div className="list-grid">
            {l.map((x) => (
              <ListCard key={x.id} list={x} />
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Completed */

export function CompletedView() {
  const tasks = useData((s) => s.tasks);
  const olderDone = useData((s) => s.olderDone);
  const loadOlderDone = useData((s) => s.loadOlderDone);
  const [loading, setLoading] = useState(false);
  const more = async () => {
    setLoading(true);
    await loadOlderDone().catch(() => useUI.getState().showToast('Can’t reach the server.', [], 'error'));
    setLoading(false);
  };
  const done = tasks.filter((t) => t.done).sort((a, b) => (b.doneAt ?? '').localeCompare(a.doneAt ?? ''));
  const byDay = new Map<string, Task[]>();
  for (const t of done) {
    const k = t.doneAt?.slice(0, 10) ?? 'unknown';
    byDay.set(k, [...(byDay.get(k) ?? []), t]);
  }
  return (
    <div className="view">
      {!done.length && olderDone === null && <Empty>Nothing completed yet.</Empty>}
      {!done.length && olderDone !== null && <Empty>Nothing completed in the last week.</Empty>}
      {[...byDay.entries()].map(([d, ts]) => (
        <Section key={d} title={d === 'unknown' ? 'Earlier' : relDay(d)} count={ts.length}>
          <div className="card">
            {ts.map((t) => (
              <TaskRow key={t.id} task={t} />
            ))}
          </div>
        </Section>
      ))}
      {olderDone !== null && (
        <button className="link load-more" onClick={more} disabled={loading}>
          {loading ? 'Loading…' : olderDone === undefined ? 'Show older' : 'Show more'}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Lists */

export function ListsView() {
  const lists = useData((s) => s.lists);
  const openCapture = useUI((s) => s.openCapture);
  const sorted = [...lists].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.title.localeCompare(b.title));
  return (
    <div className="view">
      <div className="list-grid">
        {sorted.map((l) => (
          <ListCard key={l.id} list={l} />
        ))}
        <button className="list-card list-card--new" onClick={() => openCapture('list')}>
          <Plus size={18} /> New list
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Group */

export function GroupView({ id }: { id: ID }) {
  const { groups, tasks, lists, events } = useData();
  const group = groups.find((g) => g.id === id);
  const subgroups = groups.filter((g) => g.parentId === id).sort(bySortKey);
  const tree = useMemo(() => groupTree(groups, id), [groups, id]);
  if (!group) return <Empty>This group or project no longer exists.</Empty>;

  const own = tasks.filter((t) => t.groupId === id && !t.done).sort(byDue);
  const ev = events.filter((e) => e.groupId && tree.has(e.groupId) && e.date >= todayIso()).sort(byStart);
  const ls = lists.filter((l) => l.groupId && tree.has(l.groupId));
  const done = tasks.filter((t) => t.groupId && tree.has(t.groupId) && t.done);

  return (
    <div className="view">
      <Section title="Tasks" count={own.length}>
        <div className="card">
          {own.map((t) => (
            <TaskRow key={t.id} task={t} hideGroup={id} />
          ))}
          <InlineAdd groupId={id} />
        </div>
      </Section>

      {subgroups.map((sg) => {
        const st = tasks.filter((t) => t.groupId === sg.id && !t.done).sort(byDue);
        return (
          <Section
            key={sg.id}
            title={
              <a href={`#/group/${sg.id}`} className="subgroup-title" style={{ '--c': sg.color } as React.CSSProperties}>
                <span className="ring" />
                {sg.name}
              </a>
            }
            count={st.length}
          >
            <div className="card">
              {st.map((t) => (
                <TaskRow key={t.id} task={t} hideGroup={sg.id} />
              ))}
              <InlineAdd groupId={sg.id} />
            </div>
          </Section>
        );
      })}

      {ev.length > 0 && (
        <Section title="Events" count={ev.length}>
          <div className="card">
            {ev.map((e) => (
              <EventRow key={e.id} ev={e} showDate hideGroup={id} />
            ))}
          </div>
        </Section>
      )}

      {ls.length > 0 && (
        <Section title="Lists" count={ls.length}>
          <div className="list-grid">
            {ls.map((l) => (
              <ListCard key={l.id} list={l} hideGroup={l.groupId === id} />
            ))}
          </div>
        </Section>
      )}

      <DoneToggle tasks={done} hideGroup={id} />
    </div>
  );
}

/** Lightweight "add a task here" row. Uses the same shorthand, with this group as context. */
function InlineAdd({ groupId }: { groupId: ID }) {
  const [on, setOn] = useState(false);
  const setMode = useUI((s) => s.setMode);
  if (!on)
    return (
      <button className="row add-row" onClick={() => (setMode('task'), setOn(true))}>
        <Plus size={15} /> Add task
      </button>
    );
  return (
    <div className="inline-capture" onKeyDown={(e) => e.key === 'Escape' && setOn(false)}>
      <CaptureBar variant="sheet" contextGroupId={groupId} autoFocus />
      <button className="link small" onClick={() => setOn(false)}>
        Done
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ List detail */

export function ListView({ id }: { id: ID }) {
  const list = useData((s) => s.lists.find((l) => l.id === id));
  const { addListItems, toggleListItem, updateListItem, deleteListItem, clearDoneListItems } = useData();
  const [v, setV] = useState('');
  const addRef = useRef<HTMLInputElement>(null);
  // Enter on an item opens the add row just below it (null: at the end of the list)
  const [insertAfter, setInsertAfter] = useState<ID | null>(null);
  const [focusAdd, setFocusAdd] = useState(0);
  useLayoutEffect(() => {
    if (focusAdd) addRef.current?.focus();
  }, [focusAdd, insertAfter]);
  const focusListId = useUI((s) => s.focusListId);
  useEffect(() => {
    // opened from quick-add with no items: go straight to adding items
    if (focusListId === id && addRef.current) {
      addRef.current.focus();
      useUI.setState({ focusListId: null });
    }
  }, [focusListId, id]);
  if (!list) return <Empty>This list no longer exists.</Empty>;
  const open = list.items.filter((i) => !i.done);
  const done = list.items.filter((i) => i.done);
  const after = insertAfter && open.some((i) => i.id === insertAfter) ? insertAfter : null;
  const add = () => {
    const items = v.split(',').map((s) => s.trim()).filter(Boolean);
    if (items.length) {
      const ids = addListItems(id, items, after);
      // keep typing below what was just added
      if (after) setInsertAfter(ids.at(-1)!);
    }
    setV('');
  };
  const newItemBelow = (itemId: ID) => {
    setInsertAfter(open.at(-1)?.id === itemId ? null : itemId);
    setFocusAdd((n) => n + 1);
  };
  const item = (i: (typeof list.items)[number]) => (
    <div key={i.id} className={`row list-item ${i.done ? 'done' : ''}`}>
      <button className={`check square ${i.done ? 'on' : ''}`} onClick={() => toggleListItem(id, i.id)} aria-label="Toggle">
        ✓
      </button>
      <input
        className="row__edit"
        value={i.text}
        enterKeyHint="next"
        onChange={(e) => updateListItem(id, i.id, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing && !i.done) {
            e.preventDefault();
            newItemBelow(i.id);
          }
        }}
      />
      <button className="icon-btn sm ghost" onClick={() => deleteListItem(id, i.id)} aria-label="Remove">
        ×
      </button>
    </div>
  );
  const addRow = (
    <div key="add" className="row add-item">
      <Plus size={15} className="muted" />
      <input
        ref={addRef}
        placeholder={after ? 'New item' : 'Add item — commas add several'}
        value={v}
        enterKeyHint="next"
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) add();
          if (e.key === 'Escape') (setInsertAfter(null), setV(''));
        }}
        onBlur={() =>
          // back to the end of the list once you've left it empty (it may just be moving)
          setTimeout(() => {
            if (document.activeElement !== addRef.current && !addRef.current?.value) setInsertAfter(null);
          }, 0)
        }
      />
    </div>
  );
  return (
    <div className="view list-view">
      <div className="card">
        {[...open.flatMap((i) => (i.id === after ? [item(i), addRow] : [item(i)])), ...(after ? [] : [addRow])]}
      </div>
      {done.length > 0 && (
        <Section
          title="Ticked"
          count={done.length}
          action={
            <button className="link small" onClick={() => clearDoneListItems(id)}>
              Clear ticked
            </button>
          }
        >
          <div className="card">
            {done.map(item)}
          </div>
        </Section>
      )}
    </div>
  );
}

