import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "store",
    environment: "node",
    include: ["src/**/*.test.ts"],
    // Each test starts a PGlite (Postgres in WebAssembly), about 3 s cold; the default 5 s
    // left too little room on a loaded machine and failed once.
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
