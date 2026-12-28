import { describe, expect, it } from 'vitest';
import type { BootstrapDto, GroupDto, ListDto, TaskDto } from '@listd/shared/api';
import { DAY, MIN, newId, twoUsers } from '../test/helpers';

describe('groups', () => {
  it('creates groups and subgroups with colours and order', async () => {
    const { alice } = await twoUsers();
    const lamp = (await alice.post('/api/groups', { name: 'Lamp' })).json() as GroupDto;
    const home = (await alice.post('/api/groups', { name: 'Home', icon: '🏠' })).json() as GroupDto;
    const kitchen = await alice.post('/api/groups', { name: 'Kitchen', parentId: home.id });
    expect(kitchen.statusCode).toBe(201);
    expect(kitchen.json()).toMatchObject({ parentId: home.id, color: home.color });
    expect(lamp.color).not.toBe(home.color);
    expect(lamp.sortKey < home.sortKey).toBe(true);
    const all = (await alice.get('/api/groups')).json() as GroupDto[];
    expect(all.map((g) => g.name)).toEqual(['Lamp', 'Home', 'Kitchen']);
  });

  it('keeps to Group › Subgroup and unique names among siblings', async () => {
    const { alice } = await twoUsers();
    const home = (await alice.post('/api/groups', { name: 'Home' })).json();
    const kitchen = (await alice.post('/api/groups', { name: 'Kitchen', parentId: home.id })).json();
    expect((await alice.post('/api/groups', { name: 'Pantry', parentId: kitchen.id })).statusCode).toBe(400);
    expect((await alice.post('/api/groups', { name: 'home' })).statusCode).toBe(409);
    expect((await alice.post('/api/groups', { name: 'Kitchen' })).statusCode).toBe(201); // different parent
    expect((await alice.post('/api/groups', { name: 'A/B' })).json().detail).toMatch(/“\/”/);
    expect((await alice.patch(`/api/groups/${home.id}`, { parentId: kitchen.id })).statusCode).toBe(400);
    expect((await alice.patch(`/api/groups/${home.id}`, { parentId: home.id })).statusCode).toBe(400);
  });

  it('delete moves contents to the Inbox; restore puts everything back', async () => {
    const { alice } = await twoUsers();
    const home = (await alice.post('/api/groups', { name: 'Home' })).json();
    const kitchen = (await alice.post('/api/groups', { name: 'Kitchen', parentId: home.id })).json();
    const t1 = (await alice.post('/api/tasks', { title: 'fix tap', groupId: kitchen.id })).json();
    const t2 = (await alice.post('/api/tasks', { title: 'paint', groupId: home.id })).json();
    const l = (await alice.post('/api/lists', { title: 'Shopping', groupId: home.id })).json();
    const e = (await alice.post('/api/events', { title: 'Plumber', date: '2026-12-20', groupId: kitchen.id })).json();
    const listUpdated = l.updatedAt;

    expect((await alice.del(`/api/groups/${home.id}`)).statusCode).toBe(204);
    expect((await alice.get('/api/groups')).json()).toEqual([]);
    expect((await alice.get(`/api/tasks/${t1.id}`)).json().groupId).toBeNull();
    expect((await alice.get(`/api/tasks/${t2.id}`)).json().groupId).toBeNull();
    expect((await alice.get(`/api/lists/${l.id}`)).json()).toMatchObject({ groupId: null, updatedAt: listUpdated });
    expect((await alice.get(`/api/events/${e.id}`)).json().groupId).toBeNull();

    // a task moved by hand in the meantime stays where it was put
    await alice.patch(`/api/tasks/${t2.id}`, { groupId: null, title: 'paint fence' });

    const restored = await alice.post(`/api/groups/${home.id}/restore`);
    expect(restored.statusCode).toBe(200);
    expect((await alice.get('/api/groups')).json().map((g: GroupDto) => g.name)).toEqual(['Home', 'Kitchen']);
    expect((await alice.get(`/api/tasks/${t1.id}`)).json().groupId).toBe(kitchen.id);
    expect((await alice.get(`/api/lists/${l.id}`)).json().groupId).toBe(home.id);
    expect((await alice.get(`/api/events/${e.id}`)).json().groupId).toBe(kitchen.id);
    // t2 was moved explicitly after the delete, so it isn't pulled back
    expect((await alice.get(`/api/tasks/${t2.id}`)).json().groupId).toBeNull();
  });

  it('restore refuses a name clash and a deleted parent', async () => {
    const { alice } = await twoUsers();
    const home = (await alice.post('/api/groups', { name: 'Home' })).json();
    const kitchen = (await alice.post('/api/groups', { name: 'Kitchen', parentId: home.id })).json();
    await alice.del(`/api/groups/${kitchen.id}`);
    await alice.del(`/api/groups/${home.id}`);
    expect((await alice.post(`/api/groups/${kitchen.id}/restore`)).statusCode).toBe(409); // parent deleted
    await alice.post('/api/groups', { name: 'Home' });
    expect((await alice.post(`/api/groups/${home.id}/restore`)).statusCode).toBe(409);
  });
});

describe('tasks', () => {
  it('creates, completes, reopens and edits', async () => {
    const { alice, clock } = await twoUsers();
    const id = newId();
    const res = await alice.post('/api/tasks', { id, title: '  call plumber ', due: '2026-12-16', dueTime: '09:00', priority: 2 });
    expect(res.statusCode).toBe(201);
    const t = res.json() as TaskDto;
    expect(t).toMatchObject({ id, title: 'call plumber', due: '2026-12-16', dueTime: '09:00', priority: 2, done: false, doneAt: null, groupId: null, notes: null });

    clock.advance(MIN);
    const done = (await alice.patch(`/api/tasks/${id}`, { done: true })).json();
    expect(done).toMatchObject({ done: true, doneAt: clock.t.toISOString() });
    expect(done.seq).toBeGreaterThan(t.seq);
    // ticking again keeps the original completion time
    clock.advance(MIN);
    expect((await alice.patch(`/api/tasks/${id}`, { done: true })).json().doneAt).toBe(done.doneAt);
    expect((await alice.patch(`/api/tasks/${id}`, { done: false })).json()).toMatchObject({ done: false, doneAt: null });

    // clearing the date clears the time too; a time alone is refused
    expect((await alice.patch(`/api/tasks/${id}`, { due: null })).json()).toMatchObject({ due: null, dueTime: null });
    expect((await alice.patch(`/api/tasks/${id}`, { dueTime: '10:00' })).statusCode).toBe(400);
    expect((await alice.patch(`/api/tasks/${id}`, { notes: 'ask about the tap' })).json().notes).toBe('ask about the tap');
  });

  it('validates input', async () => {
    const { alice } = await twoUsers();
    const bad = async (body: object) => (await alice.post('/api/tasks', body)).statusCode;
    expect(await bad({ title: '' })).toBe(400);
    expect(await bad({ title: 'two\nlines' })).toBe(400);
    expect(await bad({ title: 'x', due: '2026-02-30' })).toBe(400);
    expect(await bad({ title: 'x', due: '2026-12-01', dueTime: '25:00' })).toBe(400);
    expect(await bad({ title: 'x', priority: 4 })).toBe(400);
    expect(await bad({ title: 'x', id: 'not-a-uuid' })).toBe(400);
    expect(await bad({ title: 'x', groupId: newId() })).toBe(400);
    expect(await bad({ title: 'x', owner: 'bob' })).toBe(400);
    expect(await bad({ title: 'x', sortKey: '!!' })).toBe(400);
  });

  it('creates are idempotent by id', async () => {
    const { alice } = await twoUsers();
    const id = newId();
    expect((await alice.post('/api/tasks', { id, title: 'once' })).statusCode).toBe(201);
    const again = await alice.post('/api/tasks', { id, title: 'once (retry)' });
    expect(again.statusCode).toBe(200);
    expect(again.json().title).toBe('once');
    expect((await alice.get('/api/tasks')).json().tasks).toHaveLength(1);
    await alice.del(`/api/tasks/${id}`);
    expect((await alice.post('/api/tasks', { id, title: 'once' })).statusCode).toBe(409);
  });

  it('lists open tasks in order and pages through completed ones', async () => {
    const { alice, clock } = await twoUsers();
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      ids.push((await alice.post('/api/tasks', { title: `t${i}` })).json().id);
      clock.advance(MIN);
    }
    for (const id of ids.slice(0, 3)) {
      await alice.patch(`/api/tasks/${id}`, { done: true });
      clock.advance(MIN);
    }
    expect((await alice.get('/api/tasks')).json().tasks.map((t: TaskDto) => t.title)).toEqual(['t3', 't4']);
    const p1 = (await alice.get('/api/tasks?done=true&limit=2')).json();
    expect(p1.tasks.map((t: TaskDto) => t.title)).toEqual(['t2', 't1']);
    const p2 = (await alice.get(`/api/tasks?done=true&limit=2&before=${p1.next}`)).json();
    expect(p2).toEqual({ tasks: [expect.objectContaining({ title: 't0' })], next: null });
    expect((await alice.get('/api/tasks?done=true&before=garbage')).statusCode).toBe(400);
  });

  it('reorders with sort keys', async () => {
    const { alice } = await twoUsers();
    const a = (await alice.post('/api/tasks', { title: 'a' })).json();
    const b = (await alice.post('/api/tasks', { title: 'b' })).json();
    // put b first: any key below a's
    await alice.patch(`/api/tasks/${b.id}`, { sortKey: 'Zz' < a.sortKey ? 'Zz' : 'a0' });
    expect((await alice.get('/api/tasks')).json().tasks.map((t: TaskDto) => t.title)).toEqual(['b', 'a']);
  });

  it('delete and restore (within 30 days)', async () => {
    const { alice, clock } = await twoUsers();
    const t = (await alice.post('/api/tasks', { title: 'oops' })).json();
    expect((await alice.del(`/api/tasks/${t.id}`)).statusCode).toBe(204);
    expect((await alice.get(`/api/tasks/${t.id}`)).statusCode).toBe(404);
    expect((await alice.patch(`/api/tasks/${t.id}`, { title: 'x' })).statusCode).toBe(404);
    expect((await alice.del(`/api/tasks/${t.id}`)).statusCode).toBe(404);
    const back = await alice.post(`/api/tasks/${t.id}/restore`);
    expect(back.statusCode).toBe(200);
    expect(back.json().title).toBe('oops');
    expect((await alice.post(`/api/tasks/${t.id}/restore`)).statusCode).toBe(200); // already back: no-op
    await alice.del(`/api/tasks/${t.id}`);
    clock.advance(31 * DAY);
    expect((await alice.post(`/api/tasks/${t.id}/restore`)).statusCode).toBe(410);
  });

  it('a restored task whose group is gone lands in the Inbox, and follows the group back', async () => {
    const { alice } = await twoUsers();
    const g = (await alice.post('/api/groups', { name: 'Lamp' })).json();
    const t = (await alice.post('/api/tasks', { title: 'wire it', groupId: g.id })).json();
    await alice.del(`/api/tasks/${t.id}`);
    await alice.del(`/api/groups/${g.id}`);
    expect((await alice.post(`/api/tasks/${t.id}/restore`)).json().groupId).toBeNull();
    await alice.post(`/api/groups/${g.id}/restore`);
    expect((await alice.get(`/api/tasks/${t.id}`)).json().groupId).toBe(g.id);
  });
});

describe('lists and items', () => {
  it('creates a list with items; item edits bump the list', async () => {
    const { alice, clock } = await twoUsers();
    const res = await alice.post('/api/lists', { title: 'Groceries', items: [{ text: 'oat milk' }, { text: 'apples' }] });
    expect(res.statusCode).toBe(201);
    const l = res.json() as ListDto;
    expect(l.items.map((i) => i.text)).toEqual(['oat milk', 'apples']);
    expect(l.items[0].sortKey < l.items[1].sortKey).toBe(true);

    clock.advance(MIN);
    const tick = (await alice.patch(`/api/lists/${l.id}/items/${l.items[0].id}`, { done: true })).json();
    expect(tick.done).toBe(true);
    const after = (await alice.get(`/api/lists/${l.id}`)).json() as ListDto;
    expect(after.updatedAt).toBe(clock.t.toISOString());
    expect(after.seq).toBe(tick.seq);

    clock.advance(MIN);
    const added = await alice.post(`/api/lists/${l.id}/items`, { items: [{ text: 'bread' }] });
    expect(added.statusCode).toBe(201);
    expect((await alice.get(`/api/lists/${l.id}`)).json().items.map((i: { text: string }) => i.text)).toEqual(['oat milk', 'apples', 'bread']);
  });

  it('orders lists by most recently edited', async () => {
    const { alice, clock } = await twoUsers();
    const a = (await alice.post('/api/lists', { title: 'A' })).json();
    clock.advance(MIN);
    await alice.post('/api/lists', { title: 'B' });
    clock.advance(MIN);
    await alice.post(`/api/lists/${a.id}/items`, { items: [{ text: 'x' }] });
    expect((await alice.get('/api/lists')).json().map((l: ListDto) => l.title)).toEqual(['A', 'B']);
  });

  it('clear-done, item delete and restore', async () => {
    const { alice } = await twoUsers();
    const l = (await alice.post('/api/lists', { title: 'Packing', items: [{ text: 'tent', done: true }, { text: 'stove', done: true }, { text: 'map' }] })).json();
    const { cleared } = (await alice.post(`/api/lists/${l.id}/clear-done`)).json();
    expect(cleared).toHaveLength(2);
    expect((await alice.get(`/api/lists/${l.id}`)).json().items.map((i: { text: string }) => i.text)).toEqual(['map']);
    for (const id of cleared) expect((await alice.post(`/api/items/${id}/restore`)).statusCode).toBe(200);
    expect((await alice.get(`/api/lists/${l.id}`)).json().items).toHaveLength(3);

    const mapId = l.items[2].id;
    expect((await alice.del(`/api/lists/${l.id}/items/${mapId}`)).statusCode).toBe(204);
    expect((await alice.patch(`/api/lists/${l.id}/items/${mapId}`, { done: true })).statusCode).toBe(404);
  });

  it('item creates are idempotent and items stay in their list', async () => {
    const { alice } = await twoUsers();
    const a = (await alice.post('/api/lists', { title: 'A' })).json();
    const b = (await alice.post('/api/lists', { title: 'B' })).json();
    const id = newId();
    expect((await alice.post(`/api/lists/${a.id}/items`, { items: [{ id, text: 'x' }] })).statusCode).toBe(201);
    const again = await alice.post(`/api/lists/${a.id}/items`, { items: [{ id, text: 'x' }] });
    expect(again.statusCode).toBe(200);
    expect(again.json().added).toEqual([]);
    expect((await alice.post(`/api/lists/${b.id}/items`, { items: [{ id, text: 'x' }] })).statusCode).toBe(409);
    expect((await alice.patch(`/api/lists/${b.id}/items/${id}`, { done: true })).statusCode).toBe(404);
  });

  it('deleting a list takes its items with it, restoring brings them back', async () => {
    const { alice } = await twoUsers();
    const l = (await alice.post('/api/lists', { title: 'Ideas', pinned: true, items: [{ text: 'a' }, { text: 'b' }] })).json();
    await alice.del(`/api/lists/${l.id}`);
    expect((await alice.get('/api/lists')).json()).toEqual([]);
    expect((await alice.post(`/api/items/${l.items[0].id}/restore`)).statusCode).toBe(409); // list first
    const back = (await alice.post(`/api/lists/${l.id}/restore`)).json();
    expect(back).toMatchObject({ title: 'Ideas', pinned: true });
    expect(back.items).toHaveLength(2);
  });
});

describe('events', () => {
  it('creates, edits and filters by date', async () => {
    const { alice } = await twoUsers();
    const e = (await alice.post('/api/events', { title: 'Dentist', date: '2026-12-18', start: '15:00', end: '16:00', location: 'Town' })).json();
    expect(e).toMatchObject({ title: 'Dentist', date: '2026-12-18', start: '15:00', end: '16:00', location: 'Town' });
    await alice.post('/api/events', { title: 'Party', date: '2026-12-31', start: '21:00', end: '01:00' }); // past midnight
    await alice.post('/api/events', { title: 'Long ago', date: '2026-10-01' });
    expect((await alice.post('/api/events', { title: 'x', date: '2026-12-01', end: '10:00' })).statusCode).toBe(400);
    expect((await alice.patch(`/api/events/${e.id}`, { start: null })).json()).toMatchObject({ start: null, end: null });
    // default window: from 30 days ago
    expect((await alice.get('/api/events')).json().map((x: { title: string }) => x.title)).toEqual(['Dentist', 'Party']);
    expect((await alice.get('/api/events?from=2026-12-19&to=2026-12-31')).json().map((x: { title: string }) => x.title)).toEqual(['Party']);
    expect((await alice.get('/api/events?to=2026-11-01')).json().map((x: { title: string }) => x.title)).toEqual(['Long ago']);
  });
});

describe('bootstrap and change numbers', () => {
  it('returns the first screen in one request with a cursor', async () => {
    const { alice, clock } = await twoUsers();
    const g = (await alice.post('/api/groups', { name: 'Lamp' })).json();
    await alice.post('/api/tasks', { title: 'open', groupId: g.id });
    const old = (await alice.post('/api/tasks', { title: 'done long ago', done: true })).json();
    clock.advance(8 * DAY);
    const recent = (await alice.post('/api/tasks', { title: 'done recently', done: true })).json();
    await alice.post('/api/lists', { title: 'Groceries', items: [{ text: 'milk' }] });
    await alice.post('/api/events', { title: 'Old', date: '2026-11-01' });
    await alice.post('/api/events', { title: 'Soon', date: '2026-12-25' });

    const b = (await alice.get('/api/bootstrap')).json() as BootstrapDto;
    expect(b.groups.map((x) => x.name)).toEqual(['Lamp']);
    expect(b.tasks.map((t) => t.title)).toEqual(['open', 'done recently']);
    expect(b.tasks.find((t) => t.id === old.id)).toBeUndefined();
    expect(b.lists[0].items[0].text).toBe('milk');
    expect(b.events.map((e) => e.title)).toEqual(['Soon']);
    expect(b).toMatchObject({ today: '2026-12-23', timezone: 'Pacific/Auckland' }); // 15 Dec + 8 days; 09:00 UTC is 22:00 in Auckland
    const maxSeq = Math.max(...b.groups.map((x) => x.seq), ...b.tasks.map((x) => x.seq), ...b.lists.map((x) => x.seq), ...b.events.map((x) => x.seq));
    const cursorSeq = Number(b.cursor.split('.')[1]);
    expect(cursorSeq).toBe(maxSeq);
    expect(recent.seq).toBeLessThan(cursorSeq);
  });

  it('gives every write a new, increasing number; one write shares one', async () => {
    const { alice } = await twoUsers();
    const t = (await alice.post('/api/tasks', { title: 'a' })).json();
    const l = (await alice.post('/api/lists', { title: 'L', items: [{ text: 'x' }, { text: 'y' }] })).json();
    expect(l.seq).toBeGreaterThan(t.seq);
    expect(l.items.every((i: { seq: number }) => i.seq === l.seq)).toBe(true);
    const t2 = (await alice.patch(`/api/tasks/${t.id}`, { title: 'b' })).json();
    expect(t2.seq).toBeGreaterThan(l.seq);
  });
});
