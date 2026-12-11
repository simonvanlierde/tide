// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Vite emits CSS in JS import order. If a feature stylesheet comes before global.css, its
// `@layer ui` declares that layer first and global.css's `@layer tokens, base, ...` order is lost.
it("imports global.css before any other module", () => {
  const entry = readFileSync("src/main.tsx", "utf8");
  const [first] = entry.match(/^import\s.*$/m) ?? [];
  expect(first).toBe('import "./styles/global.css";');
});

it("declares every layer in global.css's first statement", () => {
  const order = readFileSync("src/styles/global.css", "utf8").split("\n", 1)[0];
  expect(order).toBe("@layer tokens, base, shell, ui, screens, a11y;");
});
