// biome-ignore lint/correctness/noNodejsModules: reads the card source from disk.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// DESIGN.md's Outline Rule: no line is dashed, on the social card either.
it("draws no dashed line on the social card", () => {
  const card = readFileSync("docs/og-card.html", "utf8");
  expect(card).not.toMatch(/stroke-dasharray|dashed/);
});
