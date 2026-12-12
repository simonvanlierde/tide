import { getCycleStarts } from "../domain/cycle";
import { normalizeDailyDetails } from "../domain/diary";
import { getPredictionDays } from "../domain/flow";
import type { AppState, IsoDate, LoggedFlow } from "../domain/types";
import { getTodayIsoDate } from "../utils/date";
import type { OtherAppImport } from "./otherApps";
import {
  isIsoDate,
  isLoggedFlow,
  keepsCycleNumbers,
  normalizeAppState,
  SCHEMA_VERSION,
  updateLoggedDays,
} from "./schema";

// Dated so repeated backups don't overwrite each other in Downloads.
// Local day, not UTC, so a backup made just after midnight carries today's date.
const exportFilename = () => `tide-backup-${getTodayIsoDate()}.json`;

interface BackupFile {
  // Read on import like the stored blob's: an older backup's showFertility was
  // never chosen (see normalizeAppState).
  schemaVersion: number;
  incompleteCycleStarts: IsoDate[];
  // The logged days and their flow — its keys are the period days, so they
  // aren't listed a second time. This is the app's own state shape.
  days: Record<IsoDate, LoggedFlow>;
  detailsByDay: AppState["detailsByDay"];
  settings: Pick<AppState["settings"], "showFertility" | "showCycleDayNumbers" | "theme" | "language" | "calendarId">;
}

// Compact backup shape: the date -> flow map plus the durable settings. The
// reminder-dismissal is transient UI state and is intentionally omitted.
function toBackupFile(state: AppState): BackupFile {
  return {
    schemaVersion: SCHEMA_VERSION,
    days: state.intensityByDay,
    detailsByDay: state.detailsByDay,
    incompleteCycleStarts: state.incompleteCycleStarts,
    settings: {
      showFertility: state.settings.showFertility,
      showCycleDayNumbers: state.settings.showCycleDayNumbers,
      theme: state.settings.theme,
      language: state.settings.language,
      calendarId: state.settings.calendarId,
    },
  };
}

function downloadText(text: string, filename: string, type = "application/json") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  // Safari can cancel the download if the URL is revoked before it starts.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Where a saved file went. "cancelled": the share sheet was closed, so nothing was saved. */
export type SaveOutcome = "shared" | "downloaded" | "cancelled";

// On a phone a download lands in a folder people rarely open; the share sheet
// reaches Files, a cloud drive or a chat. Mouse-first browsers keep the download.
// Any share failure but a closed sheet falls back to the download.
export async function saveFile(text: string, filename: string, type = "application/json"): Promise<SaveOutcome> {
  const file = new File([text], filename, { type });
  if (window.matchMedia?.("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    }
  }
  downloadText(text, filename, type);
  return "downloaded";
}

// Save the current state as a JSON file the user can keep as a backup.
export function exportAppState(state: AppState) {
  return saveFile(serializeBackup(state, 2), exportFilename());
}

export function serializeBackup(state: AppState, indent?: number) {
  return JSON.stringify(toBackupFile(state), null, indent);
}

const rawFilename = () => `tide-raw-${getTodayIsoDate()}.json`;

// Save the stored blob untouched, so a newer build's fields survive: nothing
// here parses or normalizes it.
export function exportRawState(raw: string) {
  return saveFile(raw, rawFilename());
}

// The crash screen's copy: whatever broke the app may be in the data, so it is
// not parsed either, and a broken app gets a plain download, never a share sheet.
export function downloadRawState(raw: string) {
  downloadText(raw, rawFilename());
}

// A real backup is a few KB; anything bigger is the wrong file, and reading it
// whole would hang the tab.
const MAX_IMPORT_BYTES = 5_000_000;
// More logged days than a lifetime of periods, even with every day logged for
// 50 years. Checked before normalizing, which takes seconds on tens of
// thousands of days.
const MAX_IMPORT_DAYS = 20_000;

class ImportTooLargeError extends Error {}

export function assertImportDayCount(days: number) {
  if (days > MAX_IMPORT_DAYS) throw new ImportTooLargeError("Too many days to import");
}

// Parse an exported backup back into a valid AppState. Throws on unparseable
// JSON and on JSON with no logged-days map at all (some other app's file),
// which would otherwise import as an empty history and replace the real one.
// A backup from a newer build is refused too: importing it would drop the
// fields this build does not know and save the rest as the current version.
// normalizeAppState then drops anything malformed inside a real backup, and
// days after `today` go too: Tide never logs one.
export function parseImportedState(text: string, today: IsoDate = getTodayIsoDate()): AppState {
  const parsed: unknown = JSON.parse(text);
  const candidate = parsed && typeof parsed === "object" && "state" in parsed ? parsed.state : parsed;
  if (!candidate || typeof candidate !== "object" || !("days" in candidate || "intensityByDay" in candidate)) {
    throw new Error("Not a Tide backup");
  }
  // A logged-days key that is not a map of known flow values would import as an
  // empty history and replace the real one.
  for (const key of ["days", "intensityByDay"] as const) {
    if (!(key in candidate)) continue;
    const days = (candidate as Record<string, unknown>)[key];
    if (
      !days ||
      typeof days !== "object" ||
      Array.isArray(days) ||
      Object.values(days).some((flow) => !isLoggedFlow(flow))
    )
      throw new Error("Not a Tide backup");
    assertImportDayCount(Object.keys(days).length);
  }
  const version = (parsed as { schemaVersion?: unknown }).schemaVersion;
  if (typeof version === "number" && version > SCHEMA_VERSION) {
    throw new Error("Backup is from a newer Tide");
  }
  // Refuse malformed diary data instead of importing a backup with missing notes.
  if ("detailsByDay" in candidate) {
    const details = candidate.detailsByDay;
    if (
      !details ||
      typeof details !== "object" ||
      Array.isArray(details) ||
      Object.entries(details).some(([day, value]) => !isIsoDate(day) || !normalizeDailyDetails(value))
    )
      throw new Error("Invalid daily details in backup");
  }
  const state = normalizeAppState(parsed);
  // Filter before updateLoggedDays: it compares the old and new cycle starts, and a
  // dropped future day must not count as a renumbering that resets the calendar id.
  const intensityByDay = Object.fromEntries(Object.entries(state.intensityByDay).filter(([day]) => day <= today));
  return updateLoggedDays(
    {
      ...state,
      intensityByDay,
      detailsByDay: Object.fromEntries(Object.entries(state.detailsByDay).filter(([day]) => day <= today)),
    },
    intensityByDay,
  );
}

export type ImportResult =
  | { kind: "backup"; next: AppState }
  | ({ kind: "merge" } & OtherAppImport)
  | { kind: "error"; reason: "tooBig" | "unreadable" | "unknown" | "unavailable" };

// Read a file the user picked for import: a Tide backup, or else another app's
// export, whose reader loads only now so the main bundle never carries it.
export async function readImportFile(file: File, today: IsoDate): Promise<ImportResult> {
  if (file.size > MAX_IMPORT_BYTES) return { kind: "error", reason: "tooBig" };
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { kind: "error", reason: "unreadable" };
  }
  try {
    return { kind: "backup", next: parseImportedState(text, today) };
  } catch (error) {
    if (error instanceof ImportTooLargeError) return { kind: "error", reason: "tooBig" };
  }
  let parseOtherAppExport: typeof import("./otherApps").parseOtherAppExport;
  try {
    ({ parseOtherAppExport } = await import("./otherApps"));
  } catch {
    return { kind: "error", reason: "unavailable" };
  }
  try {
    const other = parseOtherAppExport(text, today);
    return other ? { kind: "merge", ...other } : { kind: "error", reason: "unknown" };
  } catch (error) {
    if (error instanceof ImportTooLargeError) return { kind: "error", reason: "tooBig" };
    throw error;
  }
}

// An import replaces the history but not what describes this device: its backup
// dates and Calendar guidance stay. A file's own calendar id wins; without one,
// this device's id stays only while the new history keeps the cycle numbers
// (see keepsCycleNumbers), so the next export updates the events already in the
// user's calendar instead of renaming them. A successful import completes the
// first-run introduction.
export function keepDeviceSettings(current: AppState, next: AppState): AppState {
  const { lastBackupOn, backupReminderDismissedOn, calendarHelpDismissed, calendarId } = current.settings;
  const starts = (state: AppState) => getCycleStarts(getPredictionDays(state.intensityByDay));
  return {
    ...next,
    settings: {
      ...next.settings,
      calendarId: next.settings.calendarId ?? (keepsCycleNumbers(starts(current), starts(next)) ? calendarId : null),
      lastBackupOn,
      backupReminderDismissedOn,
      calendarHelpDismissed,
      onboardingDismissed: true,
    },
  };
}

// Days from another app's export (see otherApps.ts). Kept here, not in the
// lazy chunk, so the merge runs on the state current when the user confirms.
// Imported days fill only the days not logged here: what the user already
// logged in Tide wins over another app's record of the same day.
export function mergeImportedDays(state: AppState, days: Record<IsoDate, LoggedFlow>): AppState {
  return updateLoggedDays(state, { ...days, ...state.intensityByDay });
}
