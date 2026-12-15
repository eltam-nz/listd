/**
 * Workspace isolation: everything another workspace owns behaves as if it didn't exist.
 * Alice and Bob each have a personal workspace; Bob tries every route on Alice's rows.
 */
import { describe, expect, it } from 'vitest';
import { memberships } from '../db/schema';
import { newId, twoUsers } from '../test/helpers';

async function aliceHasEverything() {
  const ctx = await twoUsers();
  const { alice } = ctx;
  const group = (await alice.post('/api/groups', { name: 'Private' })).json();
  const task = (await alice.post('/api/tasks', { title: 'secret task', groupId: group.id })).json();
  const list = (await alice.post('/api/lists', { title: 'Secret list', items: [{ text: 'secret item' }] })).json();
  const event = (await alice.post('/api/events', { title: 'Secret event', date: '2026-12-20' })).json();
  return { ...ctx, group, task, list, item: list.items[0], event };
}

describe('workspace isolation', () => {
  it('Bob sees none of Alice’s data', async () => {
    const { bob } = await aliceHasEverything();
    const b = (await bob.get('/api/bootstrap')).json();
    expect(b).toMatchObject({ groups: [], tasks: [], lists: [], events: [], timezone: 'Europe/London' });
    expect(b.cursor).toMatch(/\.0$/);
    const s = (await bob.get(`/api/sync?since=${b.cursor}`)).json();
    expect(s).toMatchObject({ reset: false, groups: [], tasks: [], lists: [], events: [] });
    const found = (await bob.get('/api/search?q=secret')).json();
    expect(found).toMatchObject({ groups: [], tasks: [], lists: [], events: [] });
    expect((await bob.get('/api/export')).json()).toMatchObject({ groups: [], tasks: [], lists: [], events: [] });
    for (const url of ['/api/groups', '/api/lists', '/api/events?from=2000-01-01']) expect((await bob.get(url)).json()).toEqual([]);
    expect((await bob.get('/api/tasks')).json().tasks).toEqual([]);
    expect((await bob.get('/api/tasks?done=true')).json().tasks).toEqual([]);
  });

  it('every route on Alice’s rows answers 404 to Bob, and changes nothing', async () => {
    const s = await aliceHasEverything();
    const { bob } = s;
    const rows = { groups: s.group, tasks: s.task, lists: s.list, events: s.event };
    for (const [type, row] of Object.entries(rows)) {
      expect((await bob.get(`/api/${type}/${row.id}`)).statusCode, `GET ${type}`).toBe(404);
      expect((await bob.patch(`/api/${type}/${row.id}`, type === 'groups' ? { name: 'mine' } : { title: 'mine' })).statusCode, `PATCH ${type}`).toBe(404);
      expect((await bob.del(`/api/${type}/${row.id}`)).statusCode, `DELETE ${type}`).toBe(404);
      expect((await bob.post(`/api/${type}/${row.id}/restore`)).statusCode, `restore ${type}`).toBe(404);
    }
    expect((await bob.post(`/api/lists/${s.list.id}/items`, { items: [{ text: 'mine' }] })).statusCode).toBe(404);
    expect((await bob.patch(`/api/lists/${s.list.id}/items/${s.item.id}`, { done: true })).statusCode).toBe(404);
    expect((await bob.del(`/api/lists/${s.list.id}/items/${s.item.id}`)).statusCode).toBe(404);
    expect((await bob.post(`/api/lists/${s.list.id}/clear-done`)).statusCode).toBe(404);
    expect((await bob.post(`/api/items/${s.item.id}/restore`)).statusCode).toBe(404);

    // Alice's data is untouched
    const a = (await s.alice.get('/api/bootstrap')).json();
    expect(a.groups.map((g: { name: string }) => g.name)).toEqual(['Private']);
    expect(a.tasks.map((t: { title: string; groupId: string }) => [t.title, t.groupId])).toEqual([['secret task', s.group.id]]);
    expect(a.lists[0].items.map((i: { text: string; done: boolean }) => [i.text, i.done])).toEqual([['secret item', false]]);
    expect(a.events.map((e: { title: string }) => e.title)).toEqual(['Secret event']);
  });

  it('Bob can’t file things under Alice’s groups or lists', async () => {
    const s = await aliceHasEverything();
    const { bob } = s;
    expect((await bob.post('/api/tasks', { title: 'x', groupId: s.group.id })).statusCode).toBe(400);
    expect((await bob.post('/api/lists', { title: 'x', groupId: s.group.id })).statusCode).toBe(400);
    expect((await bob.post('/api/events', { title: 'x', date: '2026-12-20', groupId: s.group.id })).statusCode).toBe(400);
    expect((await bob.post('/api/groups', { name: 'x', parentId: s.group.id })).statusCode).toBe(400);
    const mine = (await bob.post('/api/tasks', { title: 'mine' })).json();
    expect((await bob.patch(`/api/tasks/${mine.id}`, { groupId: s.group.id })).statusCode).toBe(400);
    // an item of Alice's can't be addressed through Bob's own list either
    const bobsList = (await bob.post('/api/lists', { title: 'Bob’s' })).json();
    expect((await bob.patch(`/api/lists/${bobsList.id}/items/${s.item.id}`, { done: true })).statusCode).toBe(404);
  });

  it('quick-add only sees the caller’s own groups and lists', async () => {
    const s = await aliceHasEverything();
    const { bob } = s;
    // Alice's "Private" group and "Secret list" are invisible: Bob gets his own new ones
    const t = (await bob.post('/api/capture', { mode: 'task', text: 'gr Private do it' })).json();
    expect(t.groups.map((g: { id: string; name: string }) => g.name)).toEqual(['Private']);
    expect(t.groups[0].id).not.toBe(s.group.id);
    const l = (await bob.post('/api/capture', { mode: 'list', text: 'Secret list: mine' })).json();
    expect(l.created).toMatchObject({ appended: false });
    expect(l.created.list.id).not.toBe(s.list.id);
    const c = (await bob.post('/api/capture', { mode: 'task', text: 'contextless', contextGroupId: s.group.id })).json();
    expect(c.created.task.groupId).toBeNull();
    expect((await s.alice.get(`/api/lists/${s.list.id}`)).json().items).toHaveLength(1);
  });

  it('reusing one of Alice’s ids is a conflict, not a takeover', async () => {
    const s = await aliceHasEverything();
    const { bob } = s;
    expect((await bob.post('/api/tasks', { id: s.task.id, title: 'mine' })).statusCode).toBe(409);
    expect((await bob.post('/api/groups', { id: s.group.id, name: 'mine' })).statusCode).toBe(409);
    expect((await bob.post('/api/events', { id: s.event.id, title: 'mine', date: '2026-12-20' })).statusCode).toBe(409);
    const bobsList = (await bob.post('/api/lists', { title: 'Bob’s' })).json();
    expect((await bob.post(`/api/lists/${bobsList.id}/items`, { items: [{ id: s.item.id, text: 'mine' }] })).statusCode).toBe(409);
    expect((await bob.post('/api/lists', { id: s.list.id, title: 'mine' })).statusCode).toBe(409);
    expect((await s.alice.get(`/api/tasks/${s.task.id}`)).json().title).toBe('secret task');
  });

  it('change numbers are per workspace', async () => {
    const s = await aliceHasEverything();
    const first = (await s.bob.post('/api/tasks', { title: 'first' })).json();
    expect(first.seq).toBe(1);
  });

  it('a viewer can read but not write', async () => {
    const s = await aliceHasEverything();
    s.db.update(memberships).set({ role: 'viewer' }).run(); // (no API for roles yet)
    expect((await s.alice.get('/api/bootstrap')).statusCode).toBe(200);
    expect((await s.alice.post('/api/tasks', { title: 'x' })).statusCode).toBe(403);
    expect((await s.alice.patch(`/api/tasks/${s.task.id}`, { title: 'x' })).statusCode).toBe(403);
    expect((await s.alice.post('/api/capture', { mode: 'task', text: 'x' })).statusCode).toBe(403);
    expect((await s.alice.del(`/api/lists/${s.list.id}`)).statusCode).toBe(403);
    expect((await s.alice.post(`/api/tasks/${newId()}/restore`)).statusCode).toBe(403);
  });
});
