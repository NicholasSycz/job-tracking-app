import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './extension',
  workers: 1,
  expect: { timeout: 5000 },
});
