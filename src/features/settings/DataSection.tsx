import { Download, ShieldCheck, Trash2, Upload } from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import type { OtherAppImport } from "../../data/otherApps";
import { loadRawAppState } from "../../data/storage";
import {
  exportAppState,
  exportRawState,
  keepDeviceSettings,
  mergeImportedDays,
  readImportFile,
  type SaveOutcome,
} from "../../data/transfer";
import { hasHistory } from "../../domain/flow";
import type { AppState, IsoDate } from "../../domain/types";
import { useAppState, useAppStateActions, useIsReadOnly, useLocale, useT } from "../../state/provider";
import { AppIcon } from "../../ui/icons";
import { formatMonthDay } from "../../utils/date";
import { CalendarExport } from "./CalendarExport";
import { ConfirmDialog } from "./ConfirmDialog";
import { ErrorNote } from "./ErrorNote";

const IMPORT_ERRORS = {
  tooBig: "settings.importTooBig",
  unreadable: "settings.importError",
  unknown: "settings.importError",
  unavailable: "settings.importUnavailable",
} as const;

// Skipped kinds named in the import dialog; the rest are counted, so a file
// with hundreds of kinds still gives one short line.
const SKIPPED_SHOWN = 5;
// Kinds named in Flo's code; Clue's plain words ("pain", "mood") show as they are.
// A Map, so a kind such as "constructor" from the file finds nothing.
const KIND_LABELS = new Map([["point_events_manual_v2", "settings.importKindSymptoms"]]);

/** What the last export, import or delete did, so none happens in silence. */
type DataStatus =
  | { kind: "imported"; days: number }
  | { kind: "exported"; shared: boolean }
  | { kind: "calendar"; periods: number; fertile: boolean; shared: boolean }
  | { kind: "reset" };

/** The Data card's jobs; feedback shows under the one that caused it. */
type DataGroup = "history" | "calendar";

interface DataSectionProps {
  /** Another app's days after this one are dropped on import. */
  today: IsoDate;
}

export function DataSection({ today }: DataSectionProps) {
  const state = useAppState();
  const actions = useAppStateActions();
  const t = useT();
  const locale = useLocale();
  // A newer build saved the data and this tab never saves, so an import would
  // vanish on reload and a delete would wipe data this build can't read.
  const readOnly = useIsReadOnly();
  // Another tab can save while a file or its import reader is loading.
  const latest = useRef({ state, readOnly });
  latest.current = { state, readOnly };
  const fileInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<{ group: DataGroup; text: string } | null>(null);
  const [status, setStatus] = useState<DataStatus | null>(null);
  // A parsed import waiting for the user to agree. A Tide backup replaces
  // what's here. Another app's days merge into the state at confirm time, so
  // a save from another tab while the dialog is open is kept.
  const [pendingImport, setPendingImport] = useState<
    ({ fileDays: number } & ({ next: AppState } | OtherAppImport)) | null
  >(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const loggedDayCount = Object.keys(state.intensityByDay).length;
  const hasData = hasHistory(state);

  function fail(group: DataGroup, text: string) {
    setStatus(null);
    setError({ group, text });
  }

  useEffect(() => {
    if (readOnly) {
      setPendingImport(null);
      setConfirmingReset(false);
    }
  }, [readOnly]);

  // The status counts the days the import added: all of a backup, or only the
  // new days of a merge. The backup dates describe this device, not the file,
  // so an import keeps them and Calendar guidance. A successful import
  // completes the first-run introduction.
  function applyImport(next: AppState, merged = false) {
    if (latest.current.readOnly) return;
    const current = latest.current.state;
    actions.importState(keepDeviceSettings(current, next));
    setError(null);
    setStatus({
      kind: "imported",
      days: Object.keys(next.intensityByDay).length - (merged ? Object.keys(current.intensityByDay).length : 0),
    });
  }

  async function handleImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Reset so picking the same file again still fires onChange.
    event.target.value = "";
    if (!file) {
      return;
    }

    const result = await readImportFile(file, today);
    if (latest.current.readOnly) return;
    switch (result.kind) {
      case "error":
        fail("history", t(IMPORT_ERRORS[result.reason]));
        return;
      case "merge": {
        // Always confirm: the file's format is a guess, so the user checks the
        // day count and what was left out before anything is written.
        const { kind: _, ...other } = result;
        setPendingImport({ ...other, fileDays: Object.keys(result.days).length });
        return;
      }
      case "backup":
        // Import replaces everything and there is no undo, so ask first, but
        // only when there is something to lose.
        if (hasHistory(latest.current.state)) {
          setPendingImport({ next: result.next, fileDays: Object.keys(result.next.intensityByDay).length });
          return;
        }
        applyImport(result.next);
    }
  }

  async function handleExport() {
    let outcome: SaveOutcome;
    try {
      if (readOnly) {
        // A newer build wrote the stored data: export it as saved, so the
        // fields this build doesn't know survive a restore into that build.
        const raw = loadRawAppState();
        if (raw === null) throw new Error("Stored data unreadable");
        outcome = await exportRawState(raw);
      } else {
        outcome = await exportAppState(state);
      }
    } catch {
      fail("history", t("backup.error"));
      return;
    }
    // A closed share sheet saved nothing, so it changes nothing.
    if (outcome === "cancelled") return;
    if (!readOnly) {
      actions.setSetting("lastBackupOn", today);
      actions.setSetting("backupReminderDismissedOn", null);
    }
    setError(null);
    setStatus({ kind: "exported", shared: outcome === "shared" });
  }

  function feedback(group: DataGroup) {
    const statusGroup: DataGroup | null = status ? (status.kind === "calendar" ? "calendar" : "history") : null;
    return (
      <>
        {error?.group === group ? <ErrorNote text={error.text} /> : null}
        {status && statusGroup === group ? (
          <p className="status-row" role="status">
            <span className="status-chip">{statusText(status)}</span>
          </p>
        ) : null}
      </>
    );
  }

  function statusText(done: DataStatus) {
    switch (done.kind) {
      case "imported":
        return t("settings.importSuccess", { n: done.days });
      case "exported":
        return t(done.shared ? "settings.exportShared" : "settings.exportSuccess");
      case "calendar":
        if (done.shared)
          return t(done.fertile ? "settings.calendarSharedFertile" : "settings.calendarShared", { n: done.periods });
        return t(done.fertile ? "settings.calendarSuccessFertile" : "settings.calendarSuccess", { n: done.periods });
      case "reset":
        return t("settings.resetSuccess");
    }
  }

  // Offered inside the dialogs that cannot be undone, so the safe path is
  // one tap away rather than a cancel and a scroll.
  const saved = status?.kind === "exported" ? status : null;
  const backupFirst = (
    <>
      {/* Button and chip share one grid cell, so the slot keeps the taller of the two and the
          dialog's buttons stay put. The button stays mounted but hidden once the chip shows. */}
      <div className="swap-slot">
        <button
          type="button"
          className={saved ? "secondary-action swap-slot__ghost" : "secondary-action"}
          onClick={handleExport}
        >
          <span className="button-label">
            <AppIcon icon={Download} className="button-icon" />
            <span>{t("settings.backupFirst")}</span>
          </span>
        </button>
        {saved ? (
          <p className="status-row" role="status">
            <span className="status-chip">{statusText(saved)}</span>
          </p>
        ) : null}
      </div>
      {error?.group === "history" ? <ErrorNote text={error.text} /> : null}
    </>
  );

  const { lastBackupOn } = state.settings;
  // When the last backup was, on the button that makes one. Nothing to back up
  // yet means nothing to remind about.
  const backupHint = !hasData
    ? t("settings.exportEmpty")
    : lastBackupOn
      ? t("settings.lastBackup", { date: formatMonthDay(lastBackupOn, locale) })
      : t("settings.noBackup");

  return (
    <article className="utility-card utility-card--slim">
      <header className="section-heading">
        <h2 className="section-title">{t("settings.data")}</h2>
        {/* Answers "where does my data go?" before the controls that move it.
            Prose, not a pill: a sentence the width of the card shaped like a
            control reads as a button that doesn't answer. */}
        <p className="supporting-note supporting-note--icon">
          <AppIcon icon={ShieldCheck} className="supporting-note__icon supporting-note__icon--assuring" />
          {/* Once there is data, the promise names what it covers. */}
          {loggedDayCount > 0 ? (
            <span className="data-summary">{t("settings.dataSummary", { n: loggedDayCount })}</span>
          ) : (
            <span>{t("settings.privacy")}</span>
          )}
        </p>
      </header>
      <div className="settings-group settings-group--compact">
        <div className="data-group">
          <div className="data-actions">
            <button
              type="button"
              className="secondary-action secondary-action--hinted"
              disabled={!hasData}
              aria-describedby="export-hint"
              onClick={handleExport}
            >
              <span className="button-label">
                <AppIcon icon={Download} className="button-icon" />
                <span>{t("settings.export")}</span>
              </span>
              {/* Hidden from the name, so it matches the visible label; read as the description. */}
              <span id="export-hint" className="button-hint" aria-hidden="true">
                {backupHint}
              </span>
            </button>
            <button
              id="import"
              type="button"
              className="secondary-action secondary-action--hinted"
              disabled={readOnly}
              aria-describedby={readOnly ? "newer-data-notice" : "import-sources"}
              onClick={() => {
                // A stale message from the last attempt shouldn't outlive a new pick.
                setError(null);
                setStatus(null);
                fileInput.current?.click();
              }}
            >
              <span className="button-label">
                <AppIcon icon={Upload} className="button-icon" />
                <span>{t("settings.import")}</span>
              </span>
              {/* Someone arriving from Clue, Flo, drip or Mensinator sees that Import is their way in. */}
              <span id="import-sources" className="button-hint" aria-hidden="true">
                {t("settings.importSources")}
              </span>
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json,.cluedata,text/csv,.csv"
            aria-label={t("settings.importFile")}
            className="visually-hidden"
            // The Import button opens it; a second, invisible tab stop only confuses.
            tabIndex={-1}
            onChange={handleImport}
          />
          {feedback("history")}
        </div>
        <CalendarExport
          today={today}
          onDone={(done) => {
            setError(null);
            setStatus(done);
          }}
          onError={(text) => fail("calendar", text)}
          feedback={feedback("calendar")}
        />
        <div className="data-group data-group--danger">
          <button
            type="button"
            className="text-action text-action--danger"
            disabled={readOnly}
            aria-describedby={readOnly ? "newer-data-notice" : undefined}
            onClick={() => setConfirmingReset(true)}
          >
            <AppIcon icon={Trash2} className="text-action__icon" />
            {t("settings.reset")}
          </button>
        </div>
      </div>

      {pendingImport && !readOnly ? (
        <ConfirmDialog
          title={
            "source" in pendingImport
              ? t("settings.importMergeTitle", { source: pendingImport.source })
              : t("settings.importConfirmTitle")
          }
          body={
            <>
              <p>
                {t("settings.importFileDays", {
                  n: pendingImport.fileDays,
                })}
              </p>
              {"source" in pendingImport && pendingImport.skipped.length > 0 ? (
                <p>
                  {t("settings.importSkipped", {
                    kinds: pendingImport.skipped
                      .slice(0, SKIPPED_SHOWN)
                      .map(({ kind, rows }) => {
                        const label = KIND_LABELS.get(kind);
                        return `${label ? t(label) : kind.slice(0, 40)} (${rows})`;
                      })
                      .join(", "),
                    more: Math.max(0, pendingImport.skipped.length - SKIPPED_SHOWN),
                  })}
                </p>
              ) : null}
              {"source" in pendingImport && pendingImport.ambiguous > 0 ? (
                <p>{t("settings.importAmbiguous", { n: pendingImport.ambiguous })}</p>
              ) : null}
              <p>
                {"source" in pendingImport
                  ? t("settings.importMerges")
                  : t("settings.importReplaces", {
                      n: loggedDayCount,
                    })}
              </p>
              {"next" in pendingImport ? <p>{t("settings.importIrreversible")}</p> : null}
              {"next" in pendingImport ? backupFirst : null}
            </>
          }
          confirmLabel={t("source" in pendingImport ? "settings.importMergeAction" : "settings.importConfirmAction")}
          destructive={"next" in pendingImport}
          onConfirm={() => {
            const merged = "source" in pendingImport;
            applyImport(merged ? mergeImportedDays(state, pendingImport.days) : pendingImport.next, merged);
            setPendingImport(null);
          }}
          onCancel={() => setPendingImport(null)}
        />
      ) : null}

      {confirmingReset && !readOnly ? (
        <ConfirmDialog
          title={t("settings.resetTitle")}
          body={
            <>
              <p>{t("settings.resetConfirm")}</p>
              {hasData ? backupFirst : null}
            </>
          }
          confirmLabel={t("settings.reset")}
          destructive
          onConfirm={() => {
            const reset = actions.resetState();
            setConfirmingReset(false);
            if (!reset) {
              fail("history", t("app.storageError"));
              return;
            }
            setError(null);
            setStatus({ kind: "reset" });
          }}
          onCancel={() => setConfirmingReset(false)}
        />
      ) : null}
    </article>
  );
}
