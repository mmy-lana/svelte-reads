import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

const srcDir = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig({
  plugins: [svelte()],
  resolve: {
    alias: {
      $lib: `${srcDir}/lib`
    }
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Emulator-dependent suites opt in through `pnpm run test:emulator`.
    exclude: ['node_modules/**', 'src/**/*.integration.test.ts'],
    /**
     * Pinned rather than inherited. Vitest loads `.env`, and `VITE_DEMO_MODE` is
     * a build-time switch that decides which gateways the store singletons
     * construct — a developer with a demo deployment configured locally would
     * otherwise exercise a different application than CI does.
     */
    env: {
      VITE_DEMO_MODE: 'false'
    },
    reporters: ['default']
  }
});
