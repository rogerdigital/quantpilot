import path from 'node:path';
import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const appRoot = new URL('./', import.meta.url).pathname;
const sharedTypesRoot = new URL('../../packages/shared-types/src/', import.meta.url).pathname;
const veMock = path.resolve(
  new URL('./src/test-mocks/vanilla-extract-css.ts', import.meta.url).pathname
);

export default defineConfig({
  root: appRoot,
  plugins: [react(), vanillaExtractPlugin()],
  build: {
    target: 'es2022',
  },
  resolve: {
    alias: {
      '@shared-types': sharedTypesRoot,
    },
  },
  server: {
    proxy: {
      '/api/v1': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
    },
  },
  test: {
    alias: {
      '@vanilla-extract/css': veMock,
    },
    setupFiles: ['./src/test-setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.ts', 'src/**/*.tsx'],
      exclude: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'src/vite-env.d.ts'],
    },
  },
});
