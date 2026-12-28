import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, CheckSquare, Clock, CornerDownLeft, Flag, Folder, FolderKanban, HelpCircle, ListChecks, Timer, X } from 'lucide-react';
import { formatDistanceToNowStrict } from 'date-fns';
import { groupKeyword, kindOf, listColon, parseQuick, type ParsedToken, type ParseResult } from '@listd/shared/parser';
import { groupPath, groupRefs, groupTree, useData } from '../store';
import { toastCreated } from '../feedback';
import { go, useUI } from '../ui';
import { relDay, fmtTimeShort } from '../lib/dates';
import type { GroupKind, List, Mode } from '@listd/shared/types';
import { words } from '../lib/kinds';

export const MODES: { mode: Mode; label: string; icon: typeof CheckSquare; placeholder: string }[] = [
  { mode: 'task', label: 'Task', icon: CheckSquare, placeholder: 'gr Lamp complete wiring fri' },
  { mode: 'list', label: 'List', icon: ListChecks, placeholder: 'Groceries gr Home: milk, eggs, bread' },
  { mode: 'event', label: 'Event', icon: CalendarDays, placeholder: 'Dentist fri 3-4pm gr Health' },
];

const TOKEN_ICON = { group: Folder, date: CalendarDays, time: Clock, duration: Timer, priority: Flag };
/** Icon for a group or a project (chips, suggestions). */
export const kindIcon = (kind: GroupKind | undefined) => (kind === 'project' ? FolderKanban : Folder);

interface Props {
  variant: 'inline' | 'sheet';
  contextGroupId?: string | null;
  autoFocus?: boolean;
  onSubmitted?: () => void;
}

export function CaptureBar({ variant, contextGroupId = null, autoFocus, onSubmitted }: Props) {
  const mode = useUI((s) => s.capture.mode);
  const setMode = useUI((s) => s.setMode);
  const setCheatsheet = useUI((s) => s.setCheatsheet);
  const groups = useData((s) => s.groups);
  const lists = useData((s) => s.lists);
  const capture = useData((s) => s.capture);

  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [ignored, setIgnored] = useState<Set<string>>(new Set());
  const [useContext, setUseContext] = useState(true);
  const [shake, setShake] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hi, setHi] = useState(-1); // highlighted row in the list dropdown
  const inputRef = useRef<HTMLInputElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);

  const refs = useMemo(() => groupRefs(groups), [groups]);
  // most recently edited first: a name shared by two lists means the latest one (the server agrees)
  const listRefs = useMemo(
    () => [...lists].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((l) => ({ id: l.id, title: l.title })),
    [lists],
  );
  const parsed = useMemo(
    () =>
      parseQuick(text, mode, {
        now: new Date(),
        groups: refs,
        lists: listRefs,
        contextGroupId: useContext ? contextGroupId : null,
        ignored,
      }),
    [text, mode, refs, listRefs, contextGroupId, useContext, ignored],
  );

  // global shortcut: "/" or "n" focuses the inline capture bar
  useEffect(() => {
    if (variant !== 'inline') return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/' || e.key === 'n') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [variant]);

  useEffect(() => {
    if (autoFocus) setTimeout(() => inputRef.current?.focus(), 30);
  }, [autoFocus]);

  // group autocomplete: active while the caret sits in the word after "gr" (or "pr" for projects)
  const suggest = useMemo(() => {
    const before = text.slice(0, caret);
    const m = /(?:^|\s)(gr|pr)\s+([^\s"]*)$/i.exec(before);
    const kind = m && groupKeyword(m[1]);
    if (!m || !kind) return null;
    const partial = m[2].toLowerCase();
    const items = refs
      .filter((r) => kindOf(r) === kind)
      .map((r) => ({ ...r, label: r.path.join('/') }))
      .filter((r) => r.label.toLowerCase().includes(partial) || r.path[r.path.length - 1].toLowerCase().startsWith(partial))
      .sort((a, b) => a.path.length - b.path.length || a.label.localeCompare(b.label))
      .slice(0, 6);
    const exact = (r: (typeof items)[number]) =>
      r.label.toLowerCase() === partial || r.path[r.path.length - 1].toLowerCase() === partial;
    if (items.length === 1 && exact(items[0])) return null;
    return { from: caret - m[2].length, kind, items };
  }, [text, caret, refs]);

  // list dropdown: while typing a list name (before the colon), most recently edited first,
  // narrowed to the targeted group (typed with gr, or the page you're on)
  const listSuggest = useMemo(() => {
    if (mode !== 'list' || suggest) return null;
    const colon = listColon(text);
    if (colon >= 0 && caret > colon) return null;
    let pool = lists;
    if (parsed.group) {
      if (!parsed.group.id) return null; // a brand-new group has no lists yet
      const tree = groupTree(groups, parsed.group.id);
      pool = lists.filter((l) => l.groupId && tree.has(l.groupId));
    }
    const q = parsed.title.toLowerCase();
    const items = pool
      .filter((l) => !q || l.title.toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 6);
    if (items.length === 1 && items[0].title.toLowerCase() === q) return null;
    return { items, q, groupLabel: parsed.group?.path.join(' › ') };
  }, [mode, suggest, text, caret, lists, groups, parsed]);
  const showLists = focused && !!listSuggest?.items.length;

  const applyList = (l: List) => {
    const colon = listColon(text);
    const rest = colon >= 0 ? text.slice(colon + 1).trimStart() : '';
    const next = `${l.title}: ${rest}`;
    setText(next);
    setHi(-1);
    setCaret(next.length);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(next.length, next.length);
    });
  };

  const applySuggestion = (label: string) => {
    if (!suggest) return;
    const after = text.slice(caret).replace(/^\S*/, '');
    const next = text.slice(0, suggest.from) + label + (after.startsWith(' ') ? after : ' ' + after);
    setText(next);
    const pos = suggest.from + label.length + 1;
    setCaret(pos);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(pos, pos);
    });
  };

  const reset = () => {
    setText('');
    setIgnored(new Set());
    setUseContext(true);
    setCaret(0);
  };

  const submit = () => {
    const input = { text, ignored: [...ignored], contextGroupId: useContext ? contextGroupId : null };
    // a list with no items opens that list (existing or new) for editing
    if (parsed.mode === 'list' && parsed.title && !parsed.items.length) {
      let id = parsed.existingListId;
      if (!id) {
        const created = capture(parsed, input);
        if (!created) return;
        id = created.id;
        toastCreated(created);
      }
      reset();
      onSubmitted?.();
      useUI.setState({ focusListId: id });
      go({ name: 'list', id });
      return;
    }
    const created = capture(parsed, input);
    if (!created) {
      setShake(true);
      setTimeout(() => setShake(false), 400);
      return;
    }
    toastCreated(created);
    reset();
    onSubmitted?.();
  };

  const cycleMode = (dir: 1 | -1) => {
    const i = MODES.findIndex((m) => m.mode === mode);
    setMode(MODES[(i + dir + MODES.length) % MODES.length].mode);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const listItems = showLists ? listSuggest!.items : [];
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && listItems.length) {
      e.preventDefault();
      const n = listItems.length;
      setHi((h) => (e.key === 'ArrowDown' ? Math.min(h + 1, n - 1) : Math.max(h - 1, -1)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (hi >= 0 && listItems[hi]) applyList(listItems[hi]);
      else submit();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (suggest?.items.length && !e.shiftKey) applySuggestion(suggest.items[0].label);
      else if (listItems.length && listSuggest!.q && !e.shiftKey) applyList(listItems[Math.max(hi, 0)]);
      else cycleMode(e.shiftKey ? -1 : 1);
    } else if (e.altKey && ['1', '2', '3'].includes(e.key)) {
      e.preventDefault();
      setMode(MODES[+e.key - 1].mode);
    } else if (e.key === 'Escape' && text) {
      e.stopPropagation();
      reset();
    }
  };

  const syncScroll = () => {
    if (mirrorRef.current && inputRef.current) mirrorRef.current.scrollLeft = inputRef.current.scrollLeft;
  };

  const current = MODES.find((m) => m.mode === mode)!;

  return (
    <div className={`capture capture--${variant} mode-${mode} ${shake ? 'shake' : ''}`}>
      <div className="capture__modes">
        <div className="segmented" role="tablist" aria-label="What are you adding?">
        {MODES.map(({ mode: m, label, icon: Icon }) => (
          <button
            key={m}
            role="tab"
            aria-selected={m === mode}
            className={`mode-btn mode-btn--${m} ${m === mode ? 'active' : ''}`}
            // keep the focus in the input: a blur would close the list dropdown and, in the
            // bottom sheet, move these buttons before the tap lands
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setMode(m);
              inputRef.current?.focus();
            }}
          >
            <Icon size={16} />
            <span>{label}</span>
          </button>
        ))}
        </div>
        <button className="icon-btn capture__help" title="Shorthand guide" onClick={() => setCheatsheet(true)}>
          <HelpCircle size={18} />
        </button>
      </div>

      <div className="capture__line">
        <span className="capture__prompt" aria-hidden>
          ›
        </span>
        <div className="capture__field">
          <div className="capture__mirror" ref={mirrorRef} aria-hidden>
            <Highlighted text={text} tokens={parsed.tokens} listColon={mode === 'list' && parsed.items.length > 0} />
          </div>
          <input
            ref={inputRef}
            className="capture__input"
            value={text}
            placeholder={current.placeholder}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            enterKeyHint="done"
            aria-label={`Add ${mode}`}
            onChange={(e) => {
              setText(e.target.value);
              setHi(-1);
              setCaret(e.target.selectionStart ?? e.target.value.length);
              if (!e.target.value) setIgnored(new Set());
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={onKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => (setFocused(false), setHi(-1))}
            onScroll={syncScroll}
            onKeyUp={syncScroll}
          />
        </div>
        <button className="capture__submit" onClick={submit} disabled={!parsed.title} title="Add (Enter)">
          <CornerDownLeft size={18} />
        </button>
      </div>

      {showLists && (
        <div className="dropdown-anchor">
          <div className="capture__dropdown" role="listbox" aria-label="Existing lists">
            <div className="dropdown__head">
              {listSuggest!.groupLabel ? `Lists in ${listSuggest!.groupLabel}` : 'Recently edited lists'}
              <span className="spacer" />
              <span className="muted">↑↓ Enter{listSuggest!.q ? ' · Tab' : ''}</span>
            </div>
            {listSuggest!.items.map((l, i) => {
              const leaf = groupPath(groups, l.groupId).at(-1);
              const open = l.items.filter((x) => !x.done).length;
              return (
                <button
                  key={l.id}
                  role="option"
                  aria-selected={i === hi}
                  className={`dropdown__item ${i === hi ? 'active' : ''}`}
                  onMouseDown={(e) => (e.preventDefault(), applyList(l))}
                  onMouseEnter={() => setHi(i)}
                >
                  <ListChecks size={15} className="dropdown__icon" />
                  <span className="dropdown__title">{l.title}</span>
                  {leaf && (
                    <span className="group-tag" style={{ '--c': leaf.color } as React.CSSProperties}>
                      <span className="dot" />
                      {leaf.name}
                    </span>
                  )}
                  <span className="dropdown__meta">
                    {open} open · {formatDistanceToNowStrict(new Date(l.updatedAt))} ago
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {suggest && suggest.items.length > 0 && (
        <div className="capture__suggest">
          {suggest.items.map((s, i) => (
            <button key={s.id} className="suggest" onMouseDown={(e) => (e.preventDefault(), applySuggestion(s.label))}>
              {s.kind === 'project' ? <FolderKanban size={13} /> : <Folder size={13} />} {s.path.join(' › ')}
              {i === 0 && <kbd>Tab</kbd>}
            </button>
          ))}
        </div>
      )}

      <Preview
        parsed={parsed}
        onDismiss={(tok) => setIgnored(new Set([...ignored, tok.key]))}
        onDropContext={() => setUseContext(false)}
      />
    </div>
  );
}

function Highlighted({ text, tokens, listColon }: { text: string; tokens: ParsedToken[]; listColon: boolean }) {
  const out: React.ReactNode[] = [];
  let pos = 0;
  tokens.forEach((t, i) => {
    if (t.start > pos) out.push(text.slice(pos, t.start));
    out.push(
      <mark key={i} className={`hl hl--${t.kind}`}>
        {text.slice(t.start, t.end)}
      </mark>,
    );
    pos = t.end;
  });
  const rest = text.slice(pos);
  if (listColon) {
    const c = rest.search(/:(?!\d)/);
    if (c >= 0) {
      out.push(rest.slice(0, c + 1));
      out.push(
        <mark key="items" className="hl hl--items">
          {rest.slice(c + 1)}
        </mark>,
      );
      return <>{out}</>;
    }
  }
  out.push(rest);
  return <>{out}</>;
}

function Preview({
  parsed,
  onDismiss,
  onDropContext,
}: {
  parsed: ParseResult;
  onDismiss: (t: ParsedToken) => void;
  onDropContext: () => void;
}) {
  if (!parsed.title && !parsed.tokens.length) return <div className="capture__preview capture__preview--empty">Type, then press Enter. Tab switches between Task, List and Event.</div>;

  const what =
    parsed.mode === 'list'
      ? parsed.existingListId
        ? parsed.items.length
          ? `Add ${parsed.items.length} item${parsed.items.length === 1 ? '' : 's'} to list`
          : 'Open list'
        : parsed.items.length
          ? `New list with ${parsed.items.length} item${parsed.items.length === 1 ? '' : 's'}`
          : 'New list, opens for editing'
      : parsed.mode === 'event'
        ? 'New event'
        : 'New task';

  return (
    <div className="capture__preview">
      <span className="preview__what">{what}</span>
      <span className={`preview__title ${parsed.title ? '' : 'missing'}`}>
        {parsed.title || 'needs a title'}
        {parsed.existingListId && (
          <button className="link" onClick={() => go({ name: 'list', id: parsed.existingListId! })}>
            open
          </button>
        )}
      </span>
      <span className="preview__chips">
        {parsed.tokens.map((t) => {
          const Icon = t.kind === 'group' ? kindIcon(parsed.group?.kind) : TOKEN_ICON[t.kind];
          const isNewGroup = t.kind === 'group' && parsed.group?.isNew;
          return (
            <span key={t.key} className={`chip chip--${t.kind}`} title={`Parsed from “${t.text}”`}>
              <Icon size={13} />
              {t.kind === 'date' && parsed.date ? relDay(parsed.date) : t.label}
              {isNewGroup && <em>new</em>}
              <button aria-label={`Treat “${t.text}” as text`} onClick={() => onDismiss(t)}>
                <X size={12} />
              </button>
            </span>
          );
        })}
        {parsed.group?.fromContext && (
          <span className="chip chip--group chip--soft">
            {parsed.group.kind === 'project' ? <FolderKanban size={13} /> : <Folder size={13} />}
            {parsed.group.path.join(' › ')}
            <button aria-label={`Don't put it in this ${words(parsed.group.kind).one}`} onClick={onDropContext}>
              <X size={12} />
            </button>
          </span>
        )}
        {parsed.dateDefaulted && parsed.date && (
          <span className="chip chip--date chip--soft">
            <CalendarDays size={13} />
            {relDay(parsed.date)}
          </span>
        )}
        {parsed.mode === 'event' && parsed.time && parsed.endTime && !parsed.tokens.some((t) => t.label.includes('–')) && (
          <span className="chip chip--duration chip--soft">
            <Timer size={13} /> until {fmtTimeShort(parsed.endTime)}
          </span>
        )}
        {parsed.mode === 'event' && !parsed.time && <span className="chip chip--soft">All day</span>}
        {parsed.mode === 'list' && parsed.items.length > 0 && (
          <span className="preview__items">
            {parsed.items.slice(0, 4).join(' · ')}
            {parsed.items.length > 4 ? ` +${parsed.items.length - 4}` : ''}
          </span>
        )}
        {parsed.mode === 'list' && !parsed.items.length && (
          <span className="preview__hint">or add “: item, item”</span>
        )}
      </span>
    </div>
  );
}
