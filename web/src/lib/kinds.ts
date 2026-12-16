import type { GroupKind } from '@listd/shared/types';

/** Words for a group or a project, so both read naturally in the UI. */
export const KIND_WORDS = {
  group: { one: 'group', One: 'Group', many: 'Groups', sub: 'subgroup', Sub: 'Subgroup', key: 'gr' },
  project: { one: 'project', One: 'Project', many: 'Projects', sub: 'subproject', Sub: 'Subproject', key: 'pr' },
} as const satisfies Record<GroupKind, unknown>;

export const words = (kind: GroupKind | undefined) => KIND_WORDS[kind ?? 'group'];
