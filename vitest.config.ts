import { defineConfig } from "vitest/config";
import { markdown } from "./vite.config";

const NODE_TESTS = [
  "tests/{domain,features,scripts,styles,utils}/**/*.test.ts",
  "tests/state/{app-state-core,calendar-identity,diary,incomplete-cycles,onboarding,range-update}.test.ts",
  "tests/data/{other-apps,schema}.test.ts",
  "tests/app/version.test.ts",
];

export default defineConfig({
  // The app imports docs/*.md as HTML.
  plugins: [markdown()],
  test: {
    // Pure logic runs without a DOM: building jsdom for each file costs about 2 s of CPU.
    projects: [
      { extends: true, test: { name: "node", environment: "node", include: NODE_TESTS } },
      {
        extends: true,
        test: {
          name: "dom",
          environment: "jsdom",
          include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
          exclude: ["tests/e2e/**", ...NODE_TESTS],
          setupFiles: ["./tests/setup.ts"],
        },
      },
    ],
    // Node 25+ ships its own localStorage, which shadows the one the test DOM provides.
    execArgv: ["--no-experimental-webstorage"],
    // userEvent-driven UI tests occasionally cross the 5s default when the
    // whole suite runs in parallel; a genuinely hung test still fails.
    testTimeout: 15_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["src/**"],
      exclude: ["src/main.tsx", "src/**/*.css", "src/**/types.ts", "src/ui/icons.tsx", "src/**/locales/**"],
      thresholds: {
        lines: 85,
        statements: 85,
        functions: 80,
        branches: 85,
      },
    },
  },
});
