// Bundles the API into dist/main.js and the admin CLI into dist/cli.js. @listd/shared is TypeScript source, so it is bundled in;
// the API's own runtime dependencies stay external and are installed in the image.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));

await build({
  entryPoints: ['src/main.ts', 'src/cli.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  external: Object.keys(pkg.dependencies ?? {}),
  define: { __LISTD_VERSION__: JSON.stringify(pkg.version) },
  // some CommonJS dependencies call require(); give the ESM bundle one
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: 'info',
});
