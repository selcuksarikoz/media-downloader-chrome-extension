import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/vitest/**/*.test.js"],
    environment: "node",
    environmentOptions: {
      jsdom: {
        url: "https://page.test/",
      },
    },
    clearMocks: true,
    restoreMocks: true,
    unstubGlobals: true,
  },
});
