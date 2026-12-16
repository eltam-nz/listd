import { describe, expect, it } from 'vitest';
import { parseQuick, type ParseContext } from './parser';

// Tuesday 15 December 2026, 10:00
const now = new Date(2026, 11, 15, 10, 0);
const ctx: ParseContext = {
  now,
  groups: [
    { id: 'lamp', path: ['Lamp'] },
    { id: 'wiring', path: ['Lamp', 'Wiring'] },
    { id: 'home', path: ['Home Reno'] },
    { id: 'kitchen', path: ['Home Reno', 'Kitchen'] },
  ],
  lists: [{ id: 'groc', title: 'Groceries' }],
};
const task = (s: string, extra: Partial<ParseContext> = {}) => parseQuick(s, 'task', { ...ctx, ...extra });
const event = (s: string) => parseQuick(s, 'event', ctx);
const list = (s: string) => parseQuick(s, 'list', ctx);

describe('the headline example', () => {
  it('gr Lamp complete wiring fri', () => {
    const r = task('gr Lamp complete wiring fri');
    expect(r.title).toBe('complete wiring');
    expect(r.group).toMatchObject({ id: 'lamp', isNew: false });
    expect(r.date).toBe('2026-12-18');
  });
  it('order does not matter', () => {
    const r = task('complete wiring fri gr Lamp');
    expect(r.title).toBe('complete wiring');
    expect(r.group?.id).toBe('lamp');
    expect(r.date).toBe('2026-12-18');
  });
});

describe('groups', () => {
  it('matches multi-word existing groups greedily', () => {
    const r = task('gr home reno paint ceiling');
    expect(r.group?.id).toBe('home');
    expect(r.title).toBe('paint ceiling');
  });
  it('matches full subgroup paths', () => {
    expect(task('gr Home Reno/Kitchen tile splashback').group?.id).toBe('kitchen');
  });
  it('matches bare subgroup names', () => {
    expect(task('gr wiring buy solder').group?.path).toEqual(['Lamp', 'Wiring']);
  });
  it('creates new groups from one word', () => {
    const r = task('gr Garden prune roses');
    expect(r.group).toEqual({ kind: 'group', path: ['Garden'], isNew: true });
    expect(r.title).toBe('prune roses');
  });
  it('creates a new subgroup under an existing parent', () => {
    expect(task('gr lamp/shade order fabric').group).toEqual({ kind: 'group', path: ['Lamp', 'shade'], isNew: true });
  });
  it('supports quoted new names with spaces', () => {
    const r = task('gr "Car Stuff" rego');
    expect(r.group).toEqual({ kind: 'group', path: ['Car Stuff'], isNew: true });
    expect(r.title).toBe('rego');
  });
  it('falls back to the context group', () => {
    expect(task('sand base', { contextGroupId: 'lamp' }).group).toMatchObject({ id: 'lamp', fromContext: true });
  });
});

describe('projects', () => {
  const withProjects: Partial<ParseContext> = {
    groups: [
      ...ctx.groups,
      { id: 'p-lamp', path: ['Lamp'], kind: 'project' },
      { id: 'p-site', path: ['Website'], kind: 'project' },
      { id: 'p-copy', path: ['Website', 'Copy'], kind: 'project' },
    ],
  };
  it('pr targets projects, gr targets groups, even with the same name', () => {
    expect(task('pr Lamp complete wiring fri', withProjects).group).toMatchObject({ id: 'p-lamp', kind: 'project', isNew: false });
    expect(task('gr Lamp complete wiring fri', withProjects).group).toMatchObject({ id: 'lamp', kind: 'group', isNew: false });
  });
  it('a bare subproject name and a path both work', () => {
    expect(task('pr Copy write intro', withProjects).group).toMatchObject({ id: 'p-copy', path: ['Website', 'Copy'] });
    expect(task('pr website/copy write intro', withProjects).group?.id).toBe('p-copy');
  });
  it('gr does not find a project, and pr does not find a group', () => {
    const r = task('gr Website fix footer', withProjects);
    expect(r.group).toMatchObject({ kind: 'group', path: ['Website'], isNew: true });
    expect(r.title).toBe('fix footer');
    expect(task('pr Wiring buy wire', withProjects).group).toMatchObject({ kind: 'project', path: ['Wiring'], isNew: true });
  });
  it('a new project, a new subproject under an existing one, and quotes', () => {
    expect(task('pr Garden dig beds').group).toMatchObject({ kind: 'project', path: ['Garden'], isNew: true });
    expect(task('pr Website/Launch book venue', withProjects).group).toMatchObject({ kind: 'project', path: ['Website', 'Launch'], isNew: true });
    expect(task('pr "Spare Room" paint').group).toMatchObject({ kind: 'project', path: ['Spare Room'] });
  });
  it('"PR" in capitals stays in the title', () => {
    const r = task('review PR tomorrow', withProjects);
    expect(r.group).toBeNull();
    expect(r.title).toBe('review PR');
  });
  it('only one of gr and pr is used', () => {
    const r = task('pr Lamp buy bulbs gr Home Reno', withProjects);
    expect(r.group?.id).toBe('p-lamp');
    expect(r.title).toBe('buy bulbs gr Home Reno');
  });
  it('the page you are on gives its kind', () => {
    expect(task('buy bulbs', { ...withProjects, contextGroupId: 'p-lamp' }).group).toMatchObject({ id: 'p-lamp', kind: 'project', fromContext: true });
  });
  it('words that are properties of plain objects are just words', () => {
    expect(task('constructor toString valueOf').title).toBe('constructor toString valueOf');
  });
});

describe('dates', () => {
  const d = (s: string) => task(`thing ${s}`).date;
  it.each([
    ['today', '2026-12-15'],
    ['tod', '2026-12-15'],
    ['tom', '2026-12-16'],
    ['tomorrow', '2026-12-16'],
    ['wed', '2026-12-16'],
    ['tue', '2026-12-22'], // same weekday = next week
    ['next fri', '2026-12-25'],
    ['next week', '2026-12-21'],
    ['next month', '2027-01-01'],
    ['weekend', '2026-12-19'],
    ['in 3 days', '2026-12-18'],
    ['in 2w', '2026-12-29'],
    ['+3d', '2026-12-18'],
    ['24/12', '2026-12-24'],
    ['3/1', '2027-01-03'], // past this year -> next year
    ['24 dec', '2026-12-24'],
    ['24th december', '2026-12-24'],
    ['jan 5', '2027-01-05'],
    ['5jan', '2027-01-05'],
    ['2027-02-01', '2027-02-01'],
    ['on fri', '2026-12-18'],
    ['by 20/12', '2026-12-20'],
  ])('%s -> %s', (s, expected) => expect(d(s)).toBe(expected));

  it('strips the date words from the title', () => {
    expect(task('pay rent by next fri').title).toBe('pay rent');
  });
  it('leaves non-dates alone', () => {
    expect(task('read may newsletter').date).toBeUndefined();
    expect(task('read may newsletter').title).toBe('read may newsletter');
  });
});

describe('times', () => {
  it('parses times and defaults the date to today for tasks', () => {
    const r = task('call mum 6pm');
    expect(r).toMatchObject({ title: 'call mum', time: '18:00', date: '2026-12-15', dateDefaulted: true });
  });
  it('parses "at 3" as 3pm', () => {
    expect(task('pickup at 3 fri')).toMatchObject({ title: 'pickup', time: '15:00', date: '2026-12-18' });
  });
  it('parses 24h and dotted times', () => {
    expect(task('x 14:30').time).toBe('14:30');
    expect(task('x 9.15am').time).toBe('09:15');
  });
});

describe('events', () => {
  it('parses ranges', () => {
    const r = event('Dentist fri 3-4pm');
    expect(r).toMatchObject({ title: 'Dentist', date: '2026-12-18', time: '15:00', endTime: '16:00' });
  });
  it('parses "11-1pm" without inverting', () => {
    expect(event('Lunch 11-1pm')).toMatchObject({ time: '11:00', endTime: '13:00' });
  });
  it('parses durations', () => {
    expect(event('Gym tom 7am 1h30m')).toMatchObject({ title: 'Gym', time: '07:00', endTime: '08:30' });
    expect(event('Call 2pm for 45 min')).toMatchObject({ title: 'Call', endTime: '14:45' });
  });
  it('defaults to today', () => {
    expect(event('Standup 9:45')).toMatchObject({ date: '2026-12-15', dateDefaulted: true });
  });
});

describe('lists', () => {
  it('creates a list with items after a colon', () => {
    const r = list('Packing gr Lamp: tent, stove , matches');
    expect(r.title).toBe('Packing');
    expect(r.group?.id).toBe('lamp');
    expect(r.items).toEqual(['tent', 'stove', 'matches']);
  });
  it('detects an existing list', () => {
    expect(list('groceries: milk').existingListId).toBe('groc');
  });
  it('does not parse dates in list names', () => {
    expect(list('Friday ideas').title).toBe('Friday ideas');
  });
});

describe('priority and dismissed tokens', () => {
  it('parses priority', () => {
    expect(task('fix leak !!!').priority).toBe(1);
    expect(task('fix leak !2').priority).toBe(2);
  });
  it('treats dismissed tokens as title text', () => {
    const first = task('sat exam prep');
    expect(first.date).toBe('2026-12-19');
    const r = task('sat exam prep', { ignored: new Set([first.tokens[0].key]) });
    expect(r.date).toBeUndefined();
    expect(r.title).toBe('sat exam prep');
  });
});
