import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "demo-stellar",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
