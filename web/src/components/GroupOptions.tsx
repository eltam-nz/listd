import { useMemo } from 'react';
import { groupRefs, useData } from '../store';
import { words } from '../lib/kinds';
import type { GroupKind } from '@listd/shared/types';

/** <option>s for every group and project, in two labelled sections, for a <select>. */
export function GroupOptions({ indent }: { indent?: boolean }) {
  const groups = useData((s) => s.groups);
  const refs = useMemo(() => groupRefs(groups).sort((a, b) => a.path.join('/').localeCompare(b.path.join('/'))), [groups]);
  return (
    <>
      {(['group', 'project'] as GroupKind[]).map((kind) => {
        const mine = refs.filter((r) => (r.kind ?? 'group') === kind);
        if (!mine.length) return null;
        return (
          <optgroup key={kind} label={words(kind).many}>
            {mine.map((r) => (
              <option key={r.id} value={r.id}>
                {indent ? `${'  '.repeat(r.path.length - 1)}${r.path.at(-1)}` : r.path.join(' › ')}
              </option>
            ))}
          </optgroup>
        );
      })}
    </>
  );
}
