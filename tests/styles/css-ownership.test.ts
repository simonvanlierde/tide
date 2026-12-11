// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Classes deliberately styled from more than one stylesheet, each with its reason.
const SHARED: Record<string, string> = {
  "app-main": "the floating day editor reserves room below the shell's content",
  "app-shell": "the floating day editor reserves room below the shell's content",
  "fact-list__more": "Settings > About reuses the fact list's drill-in row for the legal pages",
  "fact-list__more-icon": "Settings > About reuses the fact list's drill-in row for the legal pages",
  "icon-close": "the onboarding card places the shared close button in its heading",
  "is-active": "a state class: tabs and segmented options each style their own active state",
  "text-action": "the day editor's undo line places the shared text button",
  "utility-card": "the onboarding and calendar screens adjust the shared card's padding",
};

/** Classes a stylesheet's selectors style; `:not()` and `:has()` arguments only qualify. */
function styledClasses(css: string): Set<string> {
  const classes = new Set<string>();
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [rule] of source.matchAll(/[^{};]+\{/g)) {
    const selector = rule.slice(0, -1).trim();
    if (selector.startsWith("@")) continue;
    const subject = selector.replace(/:(not|has)\((?:[^()]|\([^()]*\))*\)/g, "");
    for (const [name] of subject.matchAll(/(?<=\.)-?[_a-zA-Z][\w-]*/g)) classes.add(name);
  }
  return classes;
}

it("styles each class from one stylesheet", () => {
  const owners = new Map<string, string[]>();
  for (const file of globSync("src/**/*.css").sort()) {
    for (const name of styledClasses(readFileSync(file, "utf8"))) {
      owners.set(name, [...(owners.get(name) ?? []), file]);
    }
  }
  const split = [...owners].filter(([name, files]) => files.length > 1 && !(name in SHARED));
  expect(Object.fromEntries(split)).toEqual({});
});
