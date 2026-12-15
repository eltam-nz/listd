import { access, constants, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Make sure the data directory exists and is writable (the SQLite file lands here from B2). */
export async function ensureDataDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await checkWritable(dir);
}

export async function checkWritable(dir: string): Promise<boolean> {
  try {
    await access(dir, constants.W_OK);
    const probe = join(dir, `.write-test-${process.pid}`);
    await writeFile(probe, '');
    await rm(probe);
    return true;
  } catch {
    return false;
  }
}
