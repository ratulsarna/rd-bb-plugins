import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { globalSetup: ["@get-bb/plugin-sdk/testing/vitest-global-setup"], include: ["test/**/*.test.{ts,tsx}"] },
});
