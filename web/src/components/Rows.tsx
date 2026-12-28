import { Check, Clock, ListChecks, MapPin, Pin } from 'lucide-react';
import { groupPath, useData } from '../store';
import { dayDiff, fmtTime, fmtTimeShort, relDay } from '../lib/dates';
import { go, useUI } from '../ui';
import type { CalEvent, ID, List, Task } from '@listd/shared/types';

/** The group a row is in; opens the group. `inLink`: it sits inside another link (a list card), so it can't be an <a> itself. */
export function GroupTag({ id, compact, inLink }: { id: ID | null; compact?: boolean; inLink?: boolean }) {
  const groups = useData((s) => s.groups);
  if (!id) return null;
  const path = groupPath(groups, id);
  if (!path.length) return null;
  const leaf = path[path.length - 1];
  const style = { '--c': leaf.color } as React.CSSProperties;
  const label = (
    <>
      <span className="dot" />
      <span className="group-tag__name">{compact ? leaf.name : path.map((g) => g.name).join(' › ')}</span>
    </>
  );
  if (inLink) {
    return (
      <span
        className="group-tag"
        role="link"
        style={style}
        onClick={(e) => (e.preventDefault(), e.stopPropagation(), go({ name: 'group', id: leaf.id }))}
      >
        {label}
      </span>
    );
  }
  return (
    <a className="group-tag" href={`#/group/${leaf.id}`} onClick={(e) => e.stopPropagation()} style={style}>
      {label}
    </a>
  );
}

export function DateTag({ due, time, done }: { due?: string; time?: string; done?: boolean }) {
  if (!due) return null;
  const diff = dayDiff(due);
  const cls = done ? '' : diff < 0 ? 'overdue' : diff === 0 ? 'today' : diff <= 6 ? 'soon' : '';
  return (
    <span className={`date-tag ${cls}`}>
      {relDay(due)}
      {time && ` ${fmtTimeShort(time)}`}
    </span>
  );
}

export function TaskRow({ task, hideGroup, showDate = true }: { task: Task; hideGroup?: ID | 'all'; showDate?: boolean }) {
  const toggle = useData((s) => s.toggleTask);
  const openDetail = useUI((s) => s.openDetail);
  const showGroup = hideGroup !== 'all' && task.groupId !== hideGroup;
  return (
    <div className={`row task ${task.done ? 'done' : ''}`} onClick={() => openDetail({ kind: 'task', id: task.id })}>
      <button
        className={`check p${task.priority}`}
        aria-label={task.done ? 'Mark not done' : 'Mark done'}
        onClick={(e) => {
          e.stopPropagation();
          toggle(task.id);
        }}
      >
        <Check size={13} strokeWidth={3} />
      </button>
      <span className="row__title">{task.title}</span>
      <span className="row__meta">
        {task.notes && <span className="note-dot" title="Has notes" />}
        {showDate && <DateTag due={task.due} time={task.dueTime} done={task.done} />}
        {!showDate && task.dueTime && <span className="date-tag"><Clock size={11} /> {fmtTimeShort(task.dueTime)}</span>}
        {showGroup && <GroupTag id={task.groupId} compact />}
      </span>
    </div>
  );
}

export function EventRow({ ev, showDate, hideGroup }: { ev: CalEvent; showDate?: boolean; hideGroup?: ID }) {
  const groups = useData((s) => s.groups);
  const openDetail = useUI((s) => s.openDetail);
  const color = groupPath(groups, ev.groupId).at(-1)?.color ?? '#8d8d96';
  return (
    <div className="row event" onClick={() => openDetail({ kind: 'event', id: ev.id })}>
      <span className="event__time">
        {showDate && <b>{relDay(ev.date)} </b>}
        {ev.start ? fmtTime(ev.start) : 'All day'}
      </span>
      <span className="event__bar" style={{ background: color }} />
      <span className="row__title">{ev.title}</span>
      <span className="row__meta">
        {ev.location && (
          <span className="muted">
            <MapPin size={11} /> {ev.location}
          </span>
        )}
        {ev.end && <span className="muted">until {fmtTimeShort(ev.end)}</span>}
        {ev.groupId !== hideGroup && <GroupTag id={ev.groupId} compact />}
      </span>
    </div>
  );
}

export function ListCard({ list, hideGroup }: { list: List; hideGroup?: boolean }) {
  const done = list.items.filter((i) => i.done).length;
  const total = list.items.length;
  const open = list.items.filter((i) => !i.done);
  return (
    <a className="list-card" href={`#/list/${list.id}`} onClick={(e) => (e.preventDefault(), go({ name: 'list', id: list.id }))}>
      <div className="list-card__head">
        <ListChecks size={16} />
        <span className="list-card__title">{list.title}</span>
        {list.pinned && <Pin size={13} className="muted" />}
        <span className="muted small">
          {done}/{total}
        </span>
      </div>
      <div className="progress">
        <span style={{ width: total ? `${(done / total) * 100}%` : 0 }} />
      </div>
      <ul className="list-card__items">
        {open.slice(0, 3).map((i) => (
          <li key={i.id}>{i.text}</li>
        ))}
        {open.length > 3 && <li className="muted">+{open.length - 3} more</li>}
        {!total && <li className="muted">Empty</li>}
      </ul>
      {!hideGroup && list.groupId && (
        <div className="list-card__foot">
          <GroupTag id={list.groupId} compact inLink />
        </div>
      )}
    </a>
  );
}

export function Section({
  title,
  count,
  children,
  action,
  tone,
}: {
  title: React.ReactNode;
  count?: number;
  children: React.ReactNode;
  action?: React.ReactNode;
  tone?: string;
}) {
  return (
    <section className={`section ${tone ? `tone-${tone}` : ''}`}>
      <h2 className="section__head">
        <span>{title}</span>
        {count !== undefined && <span className="section__count">{count}</span>}
        <span className="spacer" />
        {action}
      </h2>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}
