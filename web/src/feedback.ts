/** Toasts that come with actions: View / Undo after quick-add, Undo after a delete. */
import type { ID } from '@listd/shared/types';
import { useData, type Created, type Restorable } from './store';
import { go, useUI } from './ui';

export function toastCreated(c: Created) {
  const { showToast, hideToast, openDetail } = useUI.getState();
  showToast(c.message, [
    {
      label: 'View',
      run: () => {
        hideToast();
        if (c.kind === 'list') go({ name: 'list', id: c.id });
        else openDetail({ kind: c.kind, id: c.id });
      },
    },
    {
      label: 'Undo',
      run: () => {
        useData.getState().undoCapture(c);
        hideToast();
      },
    },
  ]);
}

/** "Deleted …" with an Undo that restores it on the server (kept there for 30 days). */
export function toastDeleted(message: string, type: Restorable, id: ID) {
  const { showToast, hideToast } = useUI.getState();
  showToast(message, [
    {
      label: 'Undo',
      run: () => {
        useData.getState().restore(type, id);
        hideToast();
      },
    },
  ]);
}
