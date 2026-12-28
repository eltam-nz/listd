declare const __LISTD_VERSION__: string | undefined;

/** Injected at build time by build.mjs; "dev" under tsx and vitest. */
export const VERSION = typeof __LISTD_VERSION__ === 'string' ? __LISTD_VERSION__ : 'dev';
