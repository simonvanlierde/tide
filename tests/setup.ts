import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { loadCatalog, SUPPORTED_LANGUAGES } from "../src/i18n";

// The app loads one catalog at a time; the tests render and compare every language.
await Promise.all(SUPPORTED_LANGUAGES.map(loadCatalog));

// A findBy* after a lazy chunk waits for that chunk to load, which takes over the default
// 1 s when the whole suite runs in parallel on a busy machine.
configure({ asyncUtilTimeout: 5_000 });

// jsdom defines <dialog> modal methods but makes them throw, so replace them
// with the open/close behavior the real elements provide for components under
// test. Assigned unconditionally since the jsdom stubs exist but don't work.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true;
};
HTMLDialogElement.prototype.close = function close() {
  this.open = false;
  this.dispatchEvent(new Event("close"));
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  window.localStorage.clear();
});
