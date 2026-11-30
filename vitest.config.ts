import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['packages/**/*.test.ts', 'apps/**/src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      /*
       * Every production TypeScript module, also those no unit test loads, so that their lack of coverage shows. Svelte
       * components stay outside: this configuration has no Svelte compiler, so V8 cannot parse them, and through the compiler
       * its counts would be the generated code's, not the components'. Only Playwright exercises them, uninstrumented.
       */
      include: ['packages/*/src/**/*.ts', 'apps/web/src/**/*.ts'],
      exclude: [
        '**/*.test.ts',
        '**/*.d.ts',
        // Imported by tests alone: a 3MF reader for assertions and analytical reference meshes.
        'packages/engine/src/export/three-mf.test-helper.ts',
        'packages/engine/src/test-fixtures.ts',
      ],
      reporter: ['text-summary', 'html', 'json-summary', 'json'],
      reportsDirectory: 'coverage',
    },
  },
});
