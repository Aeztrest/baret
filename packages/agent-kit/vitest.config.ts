import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "agent-kit",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
