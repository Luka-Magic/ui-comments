import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/e2e",
  timeout: 60_000,
  workers: 2,
  use: { channel: "chrome", viewport: { width: 1280, height: 800 }, timezoneId: "Asia/Tokyo", locale: "ja-JP" },
});
