import { fileURLToPath } from 'node:url';

// This file sits one level below api/ both as source (src/) and when bundled (dist/),
// so ../drizzle resolves to api/drizzle in both.
export const MIGRATIONS_DIR = fileURLToPath(new URL('../drizzle', import.meta.url));
