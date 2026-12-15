import { defineConfig } from 'drizzle-kit';

// `npm run db:generate -w api` writes a new SQL migration into api/drizzle after schema changes.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
