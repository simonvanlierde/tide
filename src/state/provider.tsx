import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { defaultAppState } from "../data/schema";
import {
  clearAppState,
  loadStoredSnapshot,
  loadStoredState,
  readIfChanged,
  STORAGE_KEY,
  type StoredSnapshot,
  type StoredState,
  saveAppStateSnapshot,
} from "../data/storage";
import { serializeBackup } from "../data/transfer";
import type { DailyDetails } from "../domain/diary";
import { hasHistory } from "../domain/flow";
import type { AppSettings, AppState, FlowIntensity, IsoDate, LoggedFlow, ThemePreference } from "../domain/types";
import { isCatalogLoaded, loadCatalog, resolveLanguage, type SupportedLanguage, translators } from "../i18n";
import { type AppStateAction, appStateReducer, selectForecast } from "./core";

const AppStateContext = createContext<AppState | null>(null);
type PrepareImport = (state: AppState) => AppState | null;
interface AppStateAccess {
  dispatch: (action: AppStateAction) => StoredState;
  syncState: () => StoredSnapshot;
  importState: (prepare: PrepareImport) => boolean;
}
const AppStateAccessContext = createContext<AppStateAccess | null>(null);
const ReadOnlyContext = createContext(false);
const StorageErrorContext = createContext(false);
// The language whose catalog is loaded: the old one until a newly chosen catalog arrives.
const ShownLanguageContext = createContext<SupportedLanguage | null>(null);

interface AppStateProviderProps {
  children: ReactNode;
  initialState?: AppState;
}

export function AppStateProvider({ children, initialState }: AppStateProviderProps) {
  const [loaded] = useState<StoredState & { raw?: string | null }>(() =>
    initialState ? { state: initialState, readOnly: false } : loadStoredSnapshot(),
  );
  const [state, dispatch] = useReducer(appStateReducer, loaded.state);
  // The stored blob this document last read or wrote. Storage holding anything
  // else means another tab saved since; holding this means memory is newest,
  // even when our latest save failed.
  const lastSeen = useRef(loaded.raw);
  // A newer build wrote the stored data: saving our normalized copy would
  // strip whatever fields it added, so this tab shows it and never saves.
  const [readOnly, setReadOnly] = useState(loaded.readOnly);
  const [recoveryRequired, setRecoveryRequired] = useState(loaded.recoveryRequired ?? false);
  const latest = useRef<StoredState>({ state, readOnly, recoveryRequired });
  latest.current = { state, readOnly, recoveryRequired };
  const [storageError, setStorageError] = useState(false);
  const saveFailed = useRef(false);
  // Another tab's copy replaced changes this tab couldn't save: keep the
  // warning up until a save of this tab's own next change succeeds.
  const unsavedReplaced = useRef(false);

  useEffect(() => {
    if (!readOnly && !recoveryRequired) {
      const raw = saveAppStateSnapshot(state);
      const saved = raw !== null;
      if (saved) lastSeen.current = raw;
      saveFailed.current = !saved;
      if (unsavedReplaced.current) {
        unsavedReplaced.current = false;
        if (saved) return;
      }
      setStorageError(!saved);
    }
  }, [state, readOnly, recoveryRequired]);

  // Ask the browser to keep this origin's storage through disk pressure (and,
  // in Safari, past a week without a visit): the logged days live nowhere
  // else. Asked once there is something to keep, never on a blank first run.
  const hasLoggedDays = hasHistory(state);
  useEffect(() => {
    if (hasLoggedDays) {
      navigator.storage?.persist?.().catch(() => undefined);
    }
  }, [hasLoggedDays]);

  // Another tab (or the installed PWA window) saved: adopt its state instead
  // of overwriting it with ours on our next change. The event only fires for
  // writes from other documents, so this can't loop on our own save above.
  // A frozen or bfcached tab gets no storage events, so it also re-reads when it
  // comes back; otherwise its next save would overwrite what the other tab logged.
  const syncState = useCallback(() => {
    const stored = readIfChanged(lastSeen.current);
    if (typeof stored === "string") {
      return { ...latest.current, raw: stored === "blocked" ? null : (lastSeen.current ?? null) };
    }
    lastSeen.current = stored.raw;
    if (saveFailed.current) unsavedReplaced.current = true;
    latest.current = stored;
    setReadOnly(stored.readOnly);
    setRecoveryRequired(stored.recoveryRequired ?? false);
    dispatch({ type: "importState", state: stored.state });
    return stored;
  }, []);
  // The storage event is a queued task, so another tab's save can land before
  // it: reduce each action onto that save instead of saving over it.
  const syncedDispatch = useCallback(
    (action: AppStateAction) => {
      const current = syncState();
      dispatch(action);
      return current;
    },
    [syncState],
  );
  const importState = useCallback(
    (prepare: PrepareImport) => {
      const current = syncState();
      if (current.readOnly || current.recoveryRequired) return false;
      const next = prepare(current.state);
      if (!next) return false;
      dispatch({ type: "importState", state: next });
      return true;
    },
    [syncState],
  );
  const stateAccess = useMemo(
    () => ({ dispatch: syncedDispatch, syncState, importState }),
    [syncedDispatch, syncState, importState],
  );
  useEffect(() => {
    function handleStorage(event: StorageEvent) {
      if (event.key === STORAGE_KEY) syncState();
    }
    function handleVisibility() {
      if (document.visibilityState === "visible") syncState();
    }
    window.addEventListener("storage", handleStorage);
    window.addEventListener("pageshow", syncState);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("pageshow", syncState);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [syncState]);

  useThemePreference(state.settings.theme);
  const shownLanguage = useShownLanguage(resolveLanguage(state.settings.language));
  useLanguagePreference(shownLanguage);

  // Throw during render so recovery also catches a failed cross-tab migration.
  if (recoveryRequired) throw new Error("Could not preserve stored data before normalization");

  // Render nothing until a catalog is there, so no screen shows raw message keys.
  if (!shownLanguage) return null;

  return (
    <AppStateContext.Provider value={state}>
      <AppStateAccessContext.Provider value={stateAccess}>
        <ReadOnlyContext.Provider value={readOnly}>
          <StorageErrorContext.Provider value={storageError}>
            <ShownLanguageContext.Provider value={shownLanguage}>{children}</ShownLanguageContext.Provider>
          </StorageErrorContext.Provider>
        </ReadOnlyContext.Provider>
      </AppStateAccessContext.Provider>
    </AppStateContext.Provider>
  );
}

const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

// Reflect the theme preference onto <html data-theme>, following the OS while
// set to "system". public/theme.js applies the same value before
// first paint so there is no flash on load.
function useThemePreference(theme: ThemePreference) {
  useEffect(() => {
    const root = document.documentElement;

    function apply() {
      const prefersDark = typeof window.matchMedia === "function" && window.matchMedia(DARK_MEDIA_QUERY).matches;
      const dark = theme === "dark" || (theme === "system" && prefersDark);
      root.dataset.theme = dark ? "dark" : "light";
      // Keep the browser chrome (address bar / PWA status bar) in step. Read
      // the ground colour from the tokens so the CSS stays the one source.
      const ground = getComputedStyle(root).getPropertyValue("--bg-top").trim();
      if (ground) {
        document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ground);
      }
    }

    apply();

    if (theme !== "system" || typeof window.matchMedia !== "function") {
      return;
    }

    const media = window.matchMedia(DARK_MEDIA_QUERY);
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
}

// Reflect the resolved language onto <html lang> so the browser, screen
// readers, and CSS :lang() selectors know what they're reading.
function useLanguagePreference(language: SupportedLanguage | null) {
  useEffect(() => {
    if (language) document.documentElement.lang = language;
  }, [language]);
}

// Loads the catalog for `wanted` and keeps showing the previous language until it is there.
// main.tsx loads the saved language before the first render, so the usual start has no wait.
function useShownLanguage(wanted: SupportedLanguage) {
  const [shown, setShown] = useState<SupportedLanguage | null>(isCatalogLoaded(wanted) ? wanted : null);
  useEffect(() => {
    let stale = false;
    loadCatalog(wanted).then(() => {
      if (!stale) setShown(wanted);
    });
    return () => {
      stale = true;
    };
  }, [wanted]);
  return shown;
}

// The bound translator returned by useT — pass it to module-level helpers that
// need to build localized strings.
export type Translate = (key: string, vars?: Record<string, string | number>) => string;

// The resolved BCP-47 locale for date/number formatting (Intl). Read from state
// during render so dates re-format the instant the language changes. Outside a
// provider (isolated component tests) the "system" preference resolves it, so
// leaf components stay self-sufficient.
export function useLocale() {
  const shown = useContext(ShownLanguageContext);
  const preference = useContext(AppStateContext)?.settings.language ?? "system";
  return shown ?? resolveLanguage(preference);
}

// Bound translator for the current language. Components call `const t = useT()`
// then `t("settings.theme")`.
export function useT(): Translate {
  const language = useLocale();
  const i18n = translators[language];
  return useMemo(() => (key: string, vars?: Record<string, string | number>) => i18n._(key, vars), [i18n]);
}

// True when a newer version of Tide saved the stored data, so this one must
// not write until the page reloads into that version.
export function useIsReadOnly() {
  return useContext(ReadOnlyContext);
}

export function useStorageError() {
  return useContext(StorageErrorContext);
}

export function useAppState() {
  const state = useContext(AppStateContext);

  if (!state) {
    throw new Error("useAppState must be used inside AppStateProvider");
  }

  return state;
}

export function useAppStateActions() {
  const access = useContext(AppStateAccessContext);
  const readOnly = useIsReadOnly();
  if (!access) {
    throw new Error("useAppStateActions must be used inside AppStateProvider");
  }
  const { dispatch, syncState, importState } = access;

  return useMemo(
    () => ({
      setDayDetails(day: IsoDate, details: DailyDetails, today: IsoDate) {
        dispatch({ type: "setDayDetails", day, details, today });
      },
      removePeriodDay(day: IsoDate) {
        const current = dispatch({ type: "removePeriodDays", days: [day] });
        if (!current.readOnly && !current.recoveryRequired) return current.state.intensityByDay[day];
      },
      restorePeriodDay(day: IsoDate, flow: LoggedFlow, today: IsoDate) {
        dispatch({ type: "logPeriodRange", from: day, to: day, today, flow });
      },
      setDayIntensity(day: IsoDate, intensity: FlowIntensity, today: IsoDate) {
        dispatch({ type: "setDayIntensity", day, intensity, today });
      },
      logPeriodRange(from: IsoDate, to: IsoDate, today: IsoDate) {
        return dispatch({ type: "logPeriodRange", from, to, today });
      },
      undoPeriodRange(days: IsoDate[]) {
        dispatch({ type: "removePeriodDays", days, onlyUnspecified: true });
      },
      setIncompleteCycle(start: IsoDate, end: IsoDate, incomplete: boolean, today: IsoDate) {
        dispatch({ type: "setIncompleteCycle", start, end, incomplete, today });
      },
      dismissReminder(today: IsoDate) {
        dispatch({ type: "dismissReminder", today });
      },
      setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
        dispatch({ type: "setSetting", key, value } as AppStateAction);
      },
      recordBackupSaved(snapshot: string, today: IsoDate) {
        return importState((current) => {
          if (serializeBackup(current) !== snapshot) return null;
          return {
            ...current,
            settings: { ...current.settings, lastBackupOn: today, backupReminderDismissedOn: null },
          };
        });
      },
      syncState,
      importState,
      // Wipe every logged day and the orphaned backup blob, so the
      // device holds no history afterwards. Settings reset too.
      resetState() {
        // Another tab's storage event may still be waiting when Delete is clicked.
        if (readOnly || loadStoredState().readOnly || !clearAppState()) return false;
        dispatch({ type: "importState", state: defaultAppState });
        return true;
      },
    }),
    [dispatch, syncState, importState, readOnly],
  );
}

// The forecast for `today`. Callers pass the day they render for (useToday, or
// a fixed day in tests), so the app has one clock.
export function useForecast(today: IsoDate) {
  const {
    intensityByDay,
    incompleteCycleStarts,
    settings: { showFertility },
  } = useAppState();
  return useMemo(
    () => selectForecast({ intensityByDay, incompleteCycleStarts, settings: { showFertility } }, today),
    [intensityByDay, incompleteCycleStarts, showFertility, today],
  );
}
