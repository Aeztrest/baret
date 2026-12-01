import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "api",
    environment: "node",
    include: ["src/**/*.test.ts"],
    // The store tests start a PGlite (Postgres in WebAssembly), about 3 s cold; the default
    // 5 s left too little room on a loaded machine.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
