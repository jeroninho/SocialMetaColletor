import { defineConfig } from "vitest/config";

const sharedResolve = { conditions: ["workspace"] };

export default defineConfig({
  resolve: sharedResolve,
  test: {
    pool: "forks",
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      reportsDirectory: "./coverage",
      include: ["src/**/*.ts"],
      exclude: [
        "src/**/*.test.ts",
        "src/test/**",
        "src/**/*.d.ts",
      ],
      all: true,
      clean: true,
    },
    projects: [
      {
        resolve: sharedResolve,
        test: {
          name: "unit",
          environment: "node",
          globals: false,
          setupFiles: ["./src/test/setup.ts"],
          include: [
            "src/**/*.test.ts",
            "tests/unit/**/*.test.ts",
          ],
        },
      },
      {
        resolve: sharedResolve,
        test: {
          name: "integration",
          environment: "node",
          globals: false,
          setupFiles: [
            "./src/test/setup.ts",
            "./tests/setup/integration-setup.ts",
          ],
          include: ["tests/integration/**/*.test.ts"],
          testTimeout: 15000,
          hookTimeout: 30000,
        },
      },
      {
        resolve: sharedResolve,
        test: {
          name: "e2e",
          environment: "node",
          globals: false,
          setupFiles: [
            "./src/test/setup.ts",
            "./tests/setup/integration-setup.ts",
          ],
          include: ["tests/e2e/**/*.test.ts"],
          testTimeout: 30000,
          hookTimeout: 30000,
        },
      },
    ],
  },
});
