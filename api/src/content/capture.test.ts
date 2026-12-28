import { describe, expect, it } from 'vitest';
import type { CaptureResponse, GroupDto, ListDto } from '@listd/shared/api';
import type { Mode } from '@listd/shared/types';
import { parseQuick } from '@listd/shared/parser';
import { wallClock } from '@listd/shared/time';
import { FakeClock, newId, twoUsers } from '../test/helpers';
import { groupRefs } from './capture';

type Client = Awaited<ReturnType<typeof twoUsers>>['alice'];

/** Seeds Alice's workspace like the demo data: Lamp, Home › Kitchen, and a Groceries list. */
async function seeded(clock = new FakeClock()) {
  const ctx = await twoUsers(clock);
  const { alice } = ctx;
  const lamp = (await alice.post('/api/groups', { name: 'Lamp' })).json() as GroupDto;
  const home = (await alice.post('/api/groups', { name: 'Home' })).json() as GroupDto;
  const kitchen = (await alice.post('/api/groups', { name: 'Kitchen', parentId: home.id })).json() as GroupDto;
  const groceries = (await alice.post('/api/lists', { title: 'Groceries', items: [{ text: 'bread' }] })).json() as ListDto;
  return { ...ctx, lamp, home, kitchen, groceries };
}

/** What the web app's preview shows for the same input, built from what the API returns. */
async function clientParse(client: Client, clock: FakeClock, timezone: string, text: string, mode: Mode, extra: { contextGroupId?: string; ignored?: string[] } = {}) {
  const groups = (await client.get('/api/groups')).json() as GroupDto[];
  const lists = (await client.get('/api/lists')).json() as ListDto[];
  return parseQuick(text, mode, {
    now: wallClock(timezone, clock.t),
    groups: groupRefs(groups),
    lists,
    contextGroupId: extra.contextGroupId ?? null,
    ignored: new Set(extra.ignored ?? []),
  });
}

async function pathOf(client: Client, groupId: string | null) {
  if (!groupId) return null;
  const groups = (await client.get('/api/groups')).json() as GroupDto[];
  return groupRefs(groups).find((g) => g.id === groupId)!.path;
}

describe('POST /api/capture: parity with the client parser', () => {
  const cases: [Mode, string, { contextGroupId?: 'home'; ignored?: string[] }?][] = [
    ['task', 'gr Lamp complete wiring fri'],
    ['task', 'call plumber tom 9am gr kitchen !!'],
    ['task', 'gr Home/Kitchen descale kettle by 24/12 !1'],
    ['task', 'gr "Home Reno" order tiles next week'],
    ['task', 'gr Garage/Shelves build shelf'],
    ['task', 'water plants', { contextGroupId: 'home' }],
    ['task', 'buy fri bread', { ignored: ['4:fri'] }],
    ['task', 'tue standup notes'],
    ['task', 'renew rego 3/1'],
    ['task', 'call mum at 7pm'],
    ['event', 'Dentist next fri 3-4pm gr Health'],
    ['event', 'Standup 9:30 30m'],
    ['event', 'Party sat 9pm-1am'],
    ['event', 'Lunch with Sam'],
    ['list', 'Groceries: oat milk, apples'],
    ['list', 'Packing: tent, stove gr Garage'],
    ['list', 'Ideas'],
  ];

  for (const [mode, text, extra] of cases) {
    it(`${mode}: ${text}`, async () => {
      const s = await seeded();
      const opts = { contextGroupId: extra?.contextGroupId ? s.home.id : undefined, ignored: extra?.ignored };
      const expected = await clientParse(s.alice, s.clock, 'Pacific/Auckland', text, mode, opts);
      const res = await s.alice.post('/api/capture', { mode, text, ...opts });
      expect(res.statusCode, res.body).toBeLessThan(300);
      const { created, groups } = res.json() as CaptureResponse;

      expect(groups.map((g) => g.name)).toEqual(expected.group?.isNew ? expected.group.path.filter((_, i, p) => i >= p.length - groups.length) : []);
      if (created.kind === 'task') {
        expect(created.task).toMatchObject({ title: expected.title, due: expected.date ?? null, dueTime: expected.time ?? null, priority: expected.priority });
        expect(await pathOf(s.alice, created.task.groupId)).toEqual(expected.group?.path ?? null);
      } else if (created.kind === 'event') {
        expect(created.event).toMatchObject({ title: expected.title, date: expected.date, start: expected.time ?? null, end: expected.endTime ?? null });
        expect(await pathOf(s.alice, created.event.groupId)).toEqual(expected.group?.path ?? null);
      } else {
        expect(created.list.title).toBe(expected.existingListId ? 'Groceries' : expected.title);
        expect(created.appended).toBe(!!expected.existingListId);
        expect(created.added.map((i) => i.text)).toEqual(expected.items);
        expect(created.open).toBe(expected.items.length === 0);
        if (!expected.existingListId) expect(await pathOf(s.alice, created.list.groupId)).toEqual(expected.group?.path ?? null);
      }
    });
  }
});

describe('POST /api/capture: behaviour', () => {
  it('reads dates in the user’s timezone, not the server’s', async () => {
    // 12:00 UTC on Tue 15 Dec: already 01:00 Wed 16 Dec in Auckland, still Tuesday in London
    const s = await seeded(new FakeClock(new Date('2026-12-15T12:00:00Z')));
    const a = (await s.alice.post('/api/capture', { mode: 'task', text: 'pay rent tom' })).json();
    const b = (await s.bob.post('/api/capture', { mode: 'task', text: 'pay rent tom' })).json();
    expect(a.created.task.due).toBe('2026-12-17');
    expect(b.created.task.due).toBe('2026-12-16');
    // "fri" from a Tuesday and a Wednesday is the same Friday; "tue" on a Tuesday is next week
    expect((await s.bob.post('/api/capture', { mode: 'task', text: 'x tue' })).json().created.task.due).toBe('2026-12-22');
  });

  it('honours client ids and is safe to retry', async () => {
    const s = await seeded();
    const ids = { item: newId(), groups: [newId(), newId()] };
    const body = { mode: 'task', text: 'gr Garage/Shelves build shelf fri', ids };
    const first = await s.alice.post('/api/capture', body);
    expect(first.statusCode).toBe(201);
    const r = first.json() as CaptureResponse;
    expect(r.groups.map((g) => [g.id, g.name])).toEqual([
      [ids.groups[0], 'Garage'],
      [ids.groups[1], 'Shelves'],
    ]);
    expect(r.groups[1].parentId).toBe(ids.groups[0]);
    expect(r.created.kind === 'task' && r.created.task).toMatchObject({ id: ids.item, groupId: ids.groups[1] });

    const again = await s.alice.post('/api/capture', body);
    expect(again.statusCode).toBe(200);
    expect(again.json().groups).toEqual([]);
    expect((await s.alice.get('/api/tasks')).json().tasks).toHaveLength(1);
    expect((await s.alice.get('/api/groups')).json()).toHaveLength(5);
  });

  it('appends to an existing list, or just opens it', async () => {
    const s = await seeded();
    const itemIds = [newId(), newId()];
    const res = await s.alice.post('/api/capture', { mode: 'list', text: 'groceries: oat milk, apples', ids: { items: itemIds } });
    expect(res.statusCode).toBe(201);
    const { created } = res.json() as CaptureResponse;
    expect(created.kind === 'list' && created.added.map((i) => i.id)).toEqual(itemIds);
    expect(created.kind === 'list' && created.list.items.map((i) => i.text)).toEqual(['bread', 'oat milk', 'apples']);
    // retry adds nothing
    expect((await s.alice.post('/api/capture', { mode: 'list', text: 'groceries: oat milk, apples', ids: { items: itemIds } })).statusCode).toBe(200);

    const open = await s.alice.post('/api/capture', { mode: 'list', text: 'Groceries' });
    expect(open.statusCode).toBe(200);
    expect(open.json().created).toMatchObject({ kind: 'list', appended: true, open: true, added: [] });
    expect((await s.alice.get(`/api/lists/${s.groceries.id}`)).json().items).toHaveLength(3);
  });

  it('refuses what it can’t make', async () => {
    const s = await seeded();
    expect((await s.alice.post('/api/capture', { mode: 'task', text: 'gr Lamp' })).json().detail).toBe('Type a title.');
    expect((await s.alice.post('/api/capture', { mode: 'list', text: ': milk' })).json().detail).toMatch(/list’s name/);
    expect((await s.alice.post('/api/capture', { mode: 'task', text: 'gr a/b/c deep' })).statusCode).toBe(400);
    expect((await s.alice.post('/api/capture', { mode: 'note', text: 'x' })).statusCode).toBe(400);
    const bobs = (await s.bob.post('/api/tasks', { title: 'bob’s' })).json();
    expect((await s.alice.post('/api/capture', { mode: 'task', text: 'gr NewGroup x', ids: { item: bobs.id } })).statusCode).toBe(409);
    expect((await s.alice.get('/api/groups')).json()).toHaveLength(3); // nothing half-made
  });
});
