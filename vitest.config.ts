import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    testTimeout: 30000,
    // Unit tests never touch the database; modules only need a well-formed environment to import.
    env: {
      DATABASE_URL: "postgresql://unit:unit@127.0.0.1:1/unit",
      BETTER_AUTH_SECRET: "unit-test-secret-unit-test-secret-0123",
      APP_URL: "http://localhost:3000",
    },
  },
});
