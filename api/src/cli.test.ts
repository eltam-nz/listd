import { afterEach, describe, expect, it, vi } from 'vitest';
import { run, UsageError } from './cli';
import { makeApp, oldAccount, setupAlice } from './test/helpers';

/** Runs a `listd …` command against the app's database, answering prompts from `answers`. */
async function listd(db: Parameters<typeof run>[1]['db'], argv: string[], answers: string[] = [], dataDir = process.env.TMPDIR ?? '/tmp') {
  const lines: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...a) => void lines.push(a.join(' ')));
  try {
    const code = await run(argv, {
      db,
      dataDir,
      defaultTimezone: 'Pacific/Auckland',
      ask: async () => {
        if (!answers.length) throw new Error('unexpected prompt');
        return answers.shift()!;
      },
    });
    return { code, out: lines.join('\n') };
  } finally {
    log.mockRestore();
  }
}

afterEach(() => vi.restoreAllMocks());

describe('listd CLI', () => {
  it('status lists the accounts and which are linked to Eltam', async () => {
    const { app, db } = await makeApp();
    oldAccount(db, 'matt', 'Matt');
    await setupAlice(app);
    const { out } = await listd(db, ['status']);
    expect(out).toMatch(/Accounts: 2/);
    expect(out).toMatch(/matt\s+Matt\s+from before Eltam, waiting for its person to sign in/);
    expect(out).toMatch(/alice\s+Alice\s+linked to Eltam user eltam-alice-0001/);
  });

  it('has no PIN, lock or session commands any more', async () => {
    const { db } = await makeApp();
    for (const old of ['unlock', 'reset-pin', 'sessions', 'create-user']) {
      await expect(listd(db, [old, 'alice'])).rejects.toThrow(/Unknown command/);
    }
    expect((await listd(db, ['help'])).out).toMatch(/managed in Eltam/);
  });

  it('explains mistakes', async () => {
    const { db } = await makeApp();
    await expect(listd(db, ['restore'])).rejects.toThrow(UsageError);
    await expect(listd(db, ['frobnicate'])).rejects.toThrow(/Unknown command/);
  });
});
