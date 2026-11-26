import { defineConfig } from "@playwright/test";

const origin = "http://127.0.0.1:3087";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 45_000,
  workers: 1,
  use: {
    baseURL: origin,
    browserName: "chromium",
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    trace: "retain-on-failure",
  },
  globalSetup: "./tests/e2e/server.mjs",
});
