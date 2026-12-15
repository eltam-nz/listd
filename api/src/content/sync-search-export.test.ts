import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { BootstrapDto, ExportFile, ImportResult, SearchDto, SyncDto } from '@listd/shared/api';
import { MARK_END, MARK_START } from '@listd/shared/api';
import { meta } from '../db/schema';
import { newId, twoUsers } from '../test/helpers';
import { ftsQuery } from './search';
import { SYNC_MAX_ROWS } from './sync';

type Client = Awaited<ReturnType<typeof twoUsers>>['alice'];
const cursorOf = async (c: Client) => ((await c.get('/api/bootstrap')).json() as BootstrapDto).cursor;
const sync = async (c: Client, since: string) => {
  const res = await c.get(`/api/sync?since=${encodeURIComponent(since)}`);
  expect(res.statusCode).toBe(200);
  return res.json() as SyncDto;
};

describe('GET /api/sync', () => {
  it('returns nothing when nothing changed', async () => {
    const { alice } = await twoUsers();
    const c = await cursorOf(alice);
    expect(await sync(alice, c)).toMatchObject({ cursor: c, reset: false, tasks: [], lists: [], deleted: { tasks: [] } });
  });

  it('returns changed rows and deleted ids since the cursor, and only those', async () => {
    const { alice } = await twoUsers();
    const before = (await alice.post('/api/tasks', { title: 'before' })).json();
    const gone = (await alice.post('/api/tasks', { title: 'to delete' })).json();
    const c1 = await cursorOf(alice);

    await alice.patch(`/api/tasks/${before.id}`, { title: 'edited' });
    await alice.del(`/api/tasks/${gone.id}`);
    const g = (await alice.post('/api/groups', { name: 'Lamp' })).json();
    const ev = (await alice.post('/api/events', { title: 'Dentist', date: '2026-12-17' })).json();

    const s = await sync(alice, c1);
    expect(s.reset).toBe(false);
    expect(s.tasks.map((t) => t.title)).toEqual(['edited']);
    expect(s.deleted.tasks).toEqual([gone.id]);
    expect(s.groups.map((x) => x.id)).toEqual([g.id]);
    expect(s.events.map((x) => x.id)).toEqual([ev.id]);
    expect(s.cursor).toBe(await cursorOf(alice));
    // and from the new cursor, nothing
    expect((await sync(alice, s.cursor)).tasks).toEqual([]);
  });

  it('sends a list whole, with all its live items, when one item changes', async () => {
    const { alice } = await twoUsers();
    const l = (await alice.post('/api/lists', { title: 'Groceries', items: [{ text: 'milk' }, { text: 'eggs' }, { text: 'tea' }] })).json();
    const c = await cursorOf(alice);
    await alice.patch(`/api/lists/${l.id}/items/${l.items[0].id}`, { done: true });
    await alice.del(`/api/lists/${l.id}/items/${l.items[2].id}`);
    const s = await sync(alice, c);
    expect(s.lists).toHaveLength(1);
    expect(s.lists[0].items.map((i) => [i.text, i.done])).toEqual([
      ['milk', true],
      ['eggs', false],
    ]);
  });

  it('brings a restored list back with its items', async () => {
    const { alice } = await twoUsers();
    const l = (await alice.post('/api/lists', { title: 'Packing', items: [{ text: 'socks' }] })).json();
    await alice.del(`/api/lists/${l.id}`);
    const c = await cursorOf(alice);
    expect((await sync(alice, c)).lists).toEqual([]);
    await alice.post(`/api/lists/${l.id}/restore`);
    const s = await sync(alice, c);
    expect(s.lists[0].items.map((i) => i.text)).toEqual(['socks']);
  });

  it('includes tasks moved to the Inbox when their group is deleted', async () => {
    const { alice } = await twoUsers();
    const g = (await alice.post('/api/groups', { name: 'Lamp' })).json();
    const t = (await alice.post('/api/tasks', { title: 'wire', groupId: g.id })).json();
    const c = await cursorOf(alice);
    await alice.del(`/api/groups/${g.id}`);
    const s = await sync(alice, c);
    expect(s.deleted.groups).toEqual([g.id]);
    expect(s.tasks).toMatchObject([{ id: t.id, groupId: null }]);
  });

  it('asks for a reload when the cursor is from another copy of the data, ahead, or malformed', async () => {
    const { alice, db } = await twoUsers();
    await alice.post('/api/tasks', { title: 'a' });
    const c = await cursorOf(alice);
    const [epoch, seq] = c.split('.');
    expect((await sync(alice, `${epoch}.${Number(seq) + 5}`)).reset).toBe(true);
    expect((await sync(alice, 'nonsense')).reset).toBe(true);
    // a restore gives the database a new epoch
    db.update(meta).set({ value: 'feedbeef' }).where(eq(meta.key, 'sync_epoch')).run();
    const s = await sync(alice, c);
    expect(s).toMatchObject({ reset: true, tasks: [] });
    expect(s.cursor.startsWith('feedbeef.')).toBe(true);
  });

  it('asks for a reload when too much has changed', async () => {
    const { alice } = await twoUsers();
    const c = await cursorOf(alice);
    const items = Array.from({ length: 10 }, (_, i) => ({ text: `i${i}` }));
    for (let i = 0; i <= SYNC_MAX_ROWS / 200; i++) {
      for (let j = 0; j < 200; j++) await alice.post('/api/tasks', { title: `t${i}.${j}` });
    }
    await alice.post('/api/lists', { title: 'x', items });
    expect((await sync(alice, c)).reset).toBe(true);
  }, 60_000);

  it('only sees its own workspace', async () => {
    const { alice, bob } = await twoUsers();
    const c = await cursorOf(bob);
    await alice.post('/api/tasks', { title: 'alice only' });
    const s = await sync(bob, c);
    expect(s.tasks).toEqual([]);
  });
});

describe('GET /api/search', () => {
  const find = async (c: Client, q: string) => (await c.get(`/api/search?q=${encodeURIComponent(q)}`)).json() as SearchDto;
  const plain = (s: string | null) => s?.replaceAll(MARK_START, '[').replaceAll(MARK_END, ']') ?? null;

  it('turns typed words into prefix terms', () => {
    expect(ftsQuery('oat mil')).toBe('"oat"* "mil"*');
    expect(ftsQuery('"; DROP TABLE x --')).toBe('"DROP"* "TABLE"* "x"*');
    expect(ftsQuery('  !!  ')).toBeNull();
  });

  it('finds tasks by title and notes, lists by item, events by location, and groups', async () => {
    const { alice } = await twoUsers();
    await alice.post('/api/groups', { name: 'Kitchen' });
    const t = (await alice.post('/api/tasks', { title: 'Call plumber', notes: 'ask about the kitchen sink' })).json();
    await alice.post('/api/lists', { title: 'Groceries', items: [{ text: 'oat milk' }, { text: 'apples' }] });
    await alice.post('/api/events', { title: 'Dentist', date: '2026-12-17', location: 'Kitchener Street clinic' });

    const s = await find(alice, 'kitch');
    expect(s.groups.map((g) => g.name)).toEqual(['Kitchen']);
    expect(s.tasks.map((x) => [x.task.id, plain(x.match)])).toEqual([[t.id, 'ask about the [kitchen] sink']]);
    expect(s.events.map((x) => [x.event.title, plain(x.match)])).toEqual([['Dentist', '[Kitchener] Street clinic']]);

    const m = await find(alice, 'milk');
    expect(m.lists).toEqual([{ id: expect.any(String), title: 'Groceries', match: `oat ${MARK_START}milk${MARK_END}` }]);
    // a title match has no excerpt
    expect((await find(alice, 'plumb')).tasks[0].match).toBeNull();
  });

  it('needs every word, in any order, and ignores accents and case', async () => {
    const { alice } = await twoUsers();
    await alice.post('/api/tasks', { title: 'Book café for Friday' });
    await alice.post('/api/tasks', { title: 'Book flights' });
    expect((await find(alice, 'CAFE book')).tasks.map((x) => x.task.title)).toEqual(['Book café for Friday']);
    expect((await find(alice, 'book')).tasks).toHaveLength(2);
  });

  it('follows edits and deletes, and finds done tasks too (open ones first)', async () => {
    const { alice } = await twoUsers();
    const t = (await alice.post('/api/tasks', { title: 'renew passport' })).json();
    const done = (await alice.post('/api/tasks', { title: 'passport photos', done: true })).json();
    await alice.post('/api/tasks', { title: 'passport form' });
    await alice.patch(`/api/tasks/${t.id}`, { title: 'renew licence' });
    expect((await find(alice, 'passport')).tasks.map((x) => x.task.title)).toEqual(['passport form', 'passport photos']);
    await alice.del(`/api/tasks/${done.id}`);
    expect((await find(alice, 'passport')).tasks.map((x) => x.task.title)).toEqual(['passport form']);
    await alice.post(`/api/tasks/${done.id}/restore`);
    expect((await find(alice, 'photos')).tasks).toHaveLength(1);
  });

  it('hides items of a deleted list', async () => {
    const { alice } = await twoUsers();
    const l = (await alice.post('/api/lists', { title: 'Packing', items: [{ text: 'sunscreen' }] })).json();
    await alice.del(`/api/lists/${l.id}`);
    expect((await find(alice, 'sunscreen')).lists).toEqual([]);
  });

  it('never returns another workspace’s rows', async () => {
    const { alice, bob } = await twoUsers();
    await alice.post('/api/tasks', { title: 'secret plans' });
    expect((await find(bob, 'secret')).tasks).toEqual([]);
  });
});

describe('export and import', () => {
  async function fill(c: Client) {
    const home = (await c.post('/api/groups', { name: 'Home' })).json();
    const kitchen = (await c.post('/api/groups', { name: 'Kitchen', parentId: home.id })).json();
    await c.post('/api/tasks', { title: 'call plumber', groupId: kitchen.id, due: '2026-12-17', dueTime: '09:00', priority: 2, notes: 'sink' });
    await c.post('/api/tasks', { title: 'done thing', done: true });
    await c.post('/api/lists', { title: 'Groceries', pinned: true, items: [{ text: 'milk', done: true }, { text: 'eggs' }] });
    await c.post('/api/events', { title: 'Dentist', date: '2026-12-17', start: '15:00', end: '16:00', groupId: home.id });
    const gone = (await c.post('/api/tasks', { title: 'deleted' })).json();
    await c.del(`/api/tasks/${gone.id}`);
  }
  const exportOf = async (c: Client) => {
    const res = await c.get('/api/export');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="listd-export-\d{4}-\d{2}-\d{2}\.json"/);
    return res.json() as ExportFile;
  };

  it('exports everything that isn’t deleted', async () => {
    const { alice } = await twoUsers();
    await fill(alice);
    const f = await exportOf(alice);
    expect(f).toMatchObject({ format: 'listd-export', version: 1 });
    expect(f.groups.map((g) => g.name)).toEqual(['Home', 'Kitchen']);
    expect(f.tasks.map((t) => t.title).sort()).toEqual(['call plumber', 'done thing']);
    expect(f.tasks.find((t) => t.title === 'done thing')!.doneAt).toBeTruthy();
    expect(f.lists[0].items.map((i) => i.text)).toEqual(['milk', 'eggs']);
    expect(f.events[0]).toMatchObject({ title: 'Dentist', start: '15:00', end: '16:00' });
  });

  it('imports into an empty workspace as it was, keeping ids', async () => {
    const { alice, bob } = await twoUsers();
    await fill(alice);
    const f = await exportOf(alice);
    // Bob can't reuse Alice's ids (they're taken), so his copy gets stand-ins, with links intact
    const r = (await bob.post('/api/import', f)).json() as ImportResult;
    expect(r).toEqual({ added: { groups: 2, tasks: 2, lists: 1, items: 2, events: 1 }, existing: 0 });
    const b = (await bob.get('/api/bootstrap')).json() as BootstrapDto;
    const kitchen = b.groups.find((g) => g.name === 'Kitchen')!;
    expect(b.groups.find((g) => g.id === kitchen.parentId)?.name).toBe('Home');
    expect(b.tasks.find((t) => t.title === 'call plumber')).toMatchObject({ groupId: kitchen.id, due: '2026-12-17', dueTime: '09:00', priority: 2, notes: 'sink' });
    expect(b.lists[0]).toMatchObject({ title: 'Groceries', pinned: true });
    expect(b.lists[0].items.map((i) => [i.text, i.done])).toEqual([
      ['milk', true],
      ['eggs', false],
    ]);
    expect(b.tasks.find((t) => t.title === 'done thing')!.doneAt).toBe(f.tasks.find((t) => t.title === 'done thing')!.doneAt);
    // Alice's data is untouched
    expect((await exportOf(alice)).tasks).toHaveLength(2);
  });

  it('is idempotent: importing your own export changes nothing', async () => {
    const { alice } = await twoUsers();
    await fill(alice);
    const f = await exportOf(alice);
    const r = (await alice.post('/api/import', f)).json() as ImportResult;
    expect(r).toEqual({ added: { groups: 0, tasks: 0, lists: 0, items: 0, events: 0 }, existing: 6 });
    expect(await exportOf(alice)).toEqual({ ...f, exportedAt: expect.any(String) });
  });

  it('brings deleted rows back with their ids, once', async () => {
    const { alice } = await twoUsers();
    await fill(alice);
    const f = await exportOf(alice);
    const list = f.lists[0];
    await alice.del(`/api/lists/${list.id}`);
    const t = f.tasks[0];
    await alice.del(`/api/tasks/${t.id}`);
    const first = (await alice.post('/api/import', f)).json() as ImportResult;
    expect(first.added).toEqual({ groups: 0, tasks: 1, lists: 1, items: 2, events: 0 });
    const again = (await alice.post('/api/import', f)).json() as ImportResult;
    expect(again.added).toEqual({ groups: 0, tasks: 0, lists: 0, items: 0, events: 0 });
    const now = await exportOf(alice);
    expect(now.lists.map((l) => [l.id, l.items.length])).toEqual([[list.id, 2]]);
    expect(now.tasks.map((x) => x.id).sort()).toEqual(f.tasks.map((x) => x.id).sort());
    // it is live again: a late Undo of the old delete changes nothing
    expect((await alice.post(`/api/tasks/${t.id}/restore`)).statusCode).toBe(200);
    expect((await exportOf(alice)).tasks).toHaveLength(2);
  });

  it('is idempotent for another workspace’s file too', async () => {
    const { alice, bob } = await twoUsers();
    await fill(alice);
    const f = await exportOf(alice);
    await bob.post('/api/import', f);
    const again = (await bob.post('/api/import', f)).json() as ImportResult;
    expect(again).toEqual({ added: { groups: 0, tasks: 0, lists: 0, items: 0, events: 0 }, existing: 6 });
    expect((await exportOf(bob)).tasks).toHaveLength(2);
  });

  it('keeps ids on a fresh server, reuses groups by name and folds deep groups', async () => {
    const { alice } = await twoUsers();
    const home = (await alice.post('/api/groups', { name: 'home' })).json(); // same name, different case
    const ids = { top: newId(), sub: newId(), deep: newId(), task: newId() };
    const file: ExportFile = {
      format: 'listd-export',
      version: 1,
      exportedAt: '2026-12-01T00:00:00.000Z',
      groups: [
        { id: ids.deep, parentId: ids.sub, name: 'Deep', color: '#3b82f6', sortKey: 'a0' },
        { id: ids.sub, parentId: ids.top, name: 'Garden', color: '#3b82f6', sortKey: 'a0' },
        { id: ids.top, parentId: null, name: 'Home', color: '#3b82f6', sortKey: 'a0' },
      ],
      tasks: [{ id: ids.task, groupId: ids.deep, title: 'prune', due: null, dueTime: null, priority: 0, doneAt: null, notes: null, sortKey: 'a0' }],
      lists: [],
      events: [],
    };
    const r = (await alice.post('/api/import', file)).json() as ImportResult;
    expect(r).toEqual({ added: { groups: 1, tasks: 1, lists: 0, items: 0, events: 0 }, existing: 1 });
    const b = (await alice.get('/api/bootstrap')).json() as BootstrapDto;
    const garden = b.groups.find((g) => g.name === 'Garden')!;
    expect(garden).toMatchObject({ id: ids.sub, parentId: home.id });
    expect(b.tasks[0]).toMatchObject({ id: ids.task, groupId: ids.sub });
  });

  it('refuses a file that isn’t an export, and imports nothing when one row is bad', async () => {
    const { alice } = await twoUsers();
    expect((await alice.post('/api/import', { hello: 1 })).statusCode).toBe(400);
    const bad: ExportFile = {
      format: 'listd-export',
      version: 1,
      exportedAt: '2026-12-01T00:00:00.000Z',
      groups: [],
      tasks: [
        { id: newId(), groupId: null, title: 'fine', due: null, dueTime: null, priority: 0, doneAt: null, notes: null, sortKey: 'a0' },
        { id: newId(), groupId: null, title: 'time but no date', due: null, dueTime: '09:00', priority: 0, doneAt: null, notes: null, sortKey: 'a1' },
      ],
      lists: [],
      events: [],
    };
    const res = await alice.post('/api/import', bad);
    expect(res.statusCode).toBe(400);
    expect((await exportOf(alice)).tasks).toEqual([]);
    const newer = await alice.post('/api/import', { ...bad, version: 2 });
    expect(newer.json().detail).toMatch(/newer listd/);
  });

  it('makes imported rows searchable and visible to sync', async () => {
    const { alice, bob } = await twoUsers();
    await fill(alice);
    const f = await exportOf(alice);
    const c = await cursorOf(bob);
    await bob.post('/api/import', f);
    const s = await sync(bob, c);
    expect(s.tasks).toHaveLength(2);
    expect(((await bob.get('/api/search?q=plumber')).json() as SearchDto).tasks).toHaveLength(1);
  });
});
