import { describe, expect, it } from 'vitest';
import type { CaptureResponse, ExportFile, GroupDto, ImportResult } from '@listd/shared/api';
import { twoUsers } from '../test/helpers';

describe('projects', () => {
  it('are groups of kind "project"; subgroups take the parent’s kind', async () => {
    const { alice } = await twoUsers();
    const g = (await alice.post('/api/groups', { name: 'Lamp' })).json() as GroupDto;
    expect(g.kind).toBe('group');
    const p = await alice.post('/api/groups', { name: 'Website', kind: 'project' });
    expect(p.statusCode).toBe(201);
    expect(p.json().kind).toBe('project');
    const sub = (await alice.post('/api/groups', { name: 'Copy', parentId: p.json().id, kind: 'group' })).json() as GroupDto;
    expect(sub.kind).toBe('project');
    expect((await alice.post('/api/groups', { name: 'x', kind: 'folder' })).statusCode).toBe(400);
  });

  it('a group and a project can share a name; two projects can’t', async () => {
    const { alice } = await twoUsers();
    await alice.post('/api/groups', { name: 'Lamp' });
    expect((await alice.post('/api/groups', { name: 'lamp', kind: 'project' })).statusCode).toBe(201);
    const dup = await alice.post('/api/groups', { name: 'LAMP', kind: 'project' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().detail).toMatch(/project called/);
  });

  it('moves between Groups and Projects with its subgroups, including deleted ones', async () => {
    const { alice } = await twoUsers();
    const home = (await alice.post('/api/groups', { name: 'Home' })).json() as GroupDto;
    const kitchen = (await alice.post('/api/groups', { name: 'Kitchen', parentId: home.id })).json() as GroupDto;
    const bath = (await alice.post('/api/groups', { name: 'Bath', parentId: home.id })).json() as GroupDto;
    await alice.del(`/api/groups/${bath.id}`);

    const moved = await alice.patch(`/api/groups/${home.id}`, { kind: 'project' });
    expect(moved.json().kind).toBe('project');
    expect((await alice.get(`/api/groups/${kitchen.id}`)).json().kind).toBe('project');
    expect((await alice.post(`/api/groups/${bath.id}/restore`)).json().kind).toBe('project');

    // a subgroup can't change kind on its own
    expect((await alice.patch(`/api/groups/${kitchen.id}`, { kind: 'group' })).statusCode).toBe(400);
    // nor take a name a project already has
    await alice.post('/api/groups', { name: 'Garden' });
    await alice.post('/api/groups', { name: 'Garden', kind: 'project' });
    const garden = (await alice.get('/api/groups')).json().find((g: GroupDto) => g.name === 'Garden' && g.kind === 'group');
    expect((await alice.patch(`/api/groups/${garden.id}`, { kind: 'project' })).statusCode).toBe(409);
  });

  it('a subgroup moved under a project becomes part of it', async () => {
    const { alice } = await twoUsers();
    const g = (await alice.post('/api/groups', { name: 'Odds' })).json() as GroupDto;
    const p = (await alice.post('/api/groups', { name: 'Website', kind: 'project' })).json() as GroupDto;
    const moved = (await alice.patch(`/api/groups/${g.id}`, { parentId: p.id })).json() as GroupDto;
    expect(moved).toMatchObject({ parentId: p.id, kind: 'project' });
    const back = (await alice.patch(`/api/groups/${g.id}`, { parentId: null })).json() as GroupDto;
    expect(back).toMatchObject({ parentId: null, kind: 'project' });
  });

  it('quick-add: pr finds or creates projects, gr groups', async () => {
    const { alice } = await twoUsers();
    await alice.post('/api/groups', { name: 'Lamp' });
    const cap = async (text: string) => (await alice.post('/api/capture', { mode: 'task', text })).json() as CaptureResponse;

    const a = await cap('pr Lamp complete wiring fri');
    expect(a.groups).toHaveLength(1);
    expect(a.groups[0]).toMatchObject({ name: 'Lamp', kind: 'project' });
    const projectId = a.groups[0].id;
    expect(a.created.kind === 'task' && a.created.task.groupId).toBe(projectId);

    const b = await cap('pr Lamp/Shade order fabric');
    expect(b.groups[0]).toMatchObject({ name: 'Shade', kind: 'project', parentId: projectId });

    const c = await cap('gr Lamp buy bulbs');
    expect(c.groups).toEqual([]);
    expect(c.created.kind === 'task' && c.created.task.groupId).not.toBe(projectId);

    const d = await cap('review PR tomorrow');
    expect(d.created.kind === 'task' && d.created.task).toMatchObject({ title: 'review PR', groupId: null });
  });

  it('export carries the kind; import reuses by name and kind, and old files are groups', async () => {
    const { alice, bob } = await twoUsers();
    await alice.post('/api/groups', { name: 'Lamp' });
    await alice.post('/api/groups', { name: 'Lamp', kind: 'project' });
    const file = (await alice.get('/api/export')).json() as ExportFile;
    expect(file.groups.map((g) => g.kind).sort()).toEqual(['group', 'project']);

    const r = (await bob.post('/api/import', file)).json() as ImportResult;
    expect(r.added.groups).toBe(2);
    const bobs = (await bob.get('/api/groups')).json() as GroupDto[];
    expect(bobs.map((g) => `${g.kind}:${g.name}`).sort()).toEqual(['group:Lamp', 'project:Lamp']);
    expect(((await bob.post('/api/import', file)).json() as ImportResult).added.groups).toBe(0);

    // a file from before projects
    const old = { ...file, groups: file.groups.map(({ kind: _kind, ...g }) => ({ ...g, id: g.id.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')), name: 'Older' })) };
    const r2 = (await bob.post('/api/import', { ...old, groups: old.groups.slice(0, 1) })).json() as ImportResult;
    expect(r2.added.groups).toBe(1);
    expect(((await bob.get('/api/groups')).json() as GroupDto[]).find((g) => g.name === 'Older')?.kind).toBe('group');
  });
});
