import type { AppState } from "../domain/types";
import { defaultAppState, LEGACY_STORAGE_KEY, normalizeAppState, SCHEMA_VERSION, STORAGE_KEY } from "./schema";

// biome-ignore lint/performance/noBarrelFile: intentional re-export of the public storage key
export { STORAGE_KEY } from "./schema";

export const BACKUP_KEY = `${STORAGE_KEY}.backup`;

export interface StoredState {
  state: AppState;
  /** Written by a newer build: show it, but never save over it. */
  readOnly: boolean;
  /** The original could not be backed up: stop before any normalized save. */
  recoveryRequired?: boolean;
}

export type StoredSnapshot = StoredState & { raw: string | null };

type StoredBlob = { raw: string | null; legacy: boolean };

function readStoredBlob(): StoredBlob | "blocked" {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === null
      ? { raw: window.localStorage.getItem(LEGACY_STORAGE_KEY), legacy: true }
      : { raw, legacy: false };
  } catch {
    return "blocked";
  }
}

function normalizeStoredBlob({ raw, legacy }: StoredBlob): StoredState {
  // Copy before normalization so newer schemas survive untouched. Keep the
  // legacy copy until Delete since older tabs still write only that key.
  if (legacy && raw !== null && !setItemSafely(STORAGE_KEY, raw)) {
    return { state: defaultAppState, readOnly: false, recoveryRequired: true };
  }

  if (!raw) {
    return { state: defaultAppState, readOnly: false };
  }

  let parsed: { schemaVersion?: unknown } | null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Keep the unreadable blob so the next save can't permanently destroy it.
    if (!setItemSafely(BACKUP_KEY, raw)) {
      return { state: defaultAppState, readOnly: false, recoveryRequired: true };
    }
    return { state: defaultAppState, readOnly: false };
  }

  const state = normalizeAppState(parsed);
  const version = parsed?.schemaVersion;
  if (typeof version === "number" && version > SCHEMA_VERSION) {
    return { state, readOnly: true };
  }
  // The next save writes the normalized state, so keep the original whenever
  // that would differ from it: a dropped day, an unknown field, a bad value.
  // Our own saves round-trip unchanged, so this only fires on blobs written
  // elsewhere or by an older build.
  if (serialize(state) !== raw) {
    if (!setItemSafely(BACKUP_KEY, raw)) {
      return { state, readOnly: false, recoveryRequired: true };
    }
  }
  return { state, readOnly: false };
}

export function loadStoredSnapshot(): StoredSnapshot {
  const blob = readStoredBlob();
  if (blob === "blocked") return { raw: null, state: defaultAppState, readOnly: false };
  return { ...normalizeStoredBlob(blob), raw: blob.raw };
}

export function loadStoredState(): StoredState {
  const { raw: _, ...stored } = loadStoredSnapshot();
  return stored;
}

// Re-read for a document that already holds a state: "unchanged" when storage
// still holds `lastSeen` (the blob it last read or wrote), "blocked" when
// storage can't be read. Either way the caller's memory is the newest copy.
export function readIfChanged(lastSeen: string | null | undefined): StoredSnapshot | "unchanged" | "blocked" {
  const blob = readStoredBlob();
  if (blob === "blocked") return blob;
  return blob.raw === lastSeen ? "unchanged" : { ...normalizeStoredBlob(blob), raw: blob.raw };
}

// The stored blob exactly as saved, or null when there is none or storage is
// blocked. For the crash screen, which must not depend on parsing it.
export function loadRawAppState(): string | null {
  const blob = readStoredBlob();
  return blob === "blocked" ? null : blob.raw;
}

export function saveAppState(state: AppState) {
  return saveAppStateSnapshot(state) !== null;
}

export function saveAppStateSnapshot(state: AppState): string | null {
  const raw = serialize(state);
  return setItemSafely(STORAGE_KEY, raw) ? raw : null;
}

function serialize(state: AppState) {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...state });
}

// Remove every copy of the user's data, including the pre-normalization backup,
// which nothing else ever surfaces.
export function clearAppState() {
  try {
    // Keep a current record so an older tab cannot resurrect deleted history.
    window.localStorage.setItem(STORAGE_KEY, serialize(defaultAppState));
    window.localStorage.removeItem(BACKUP_KEY);
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    window.localStorage.removeItem(`${LEGACY_STORAGE_KEY}.backup`);
    return true;
  } catch {
    return false;
  }
}

// Storage can be full or blocked (e.g. private browsing); losing persistence
// must not crash the app.
function setItemSafely(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    // Don't crash, but surface it: a swallowed failure here is silent data loss.
    // biome-ignore lint/suspicious/noConsole: last-resort diagnostic for lost persistence
    console.warn(`tide: could not persist "${key}" to localStorage`, error);
    return false;
  }
}
