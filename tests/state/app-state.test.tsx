import { act, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultAppState, SCHEMA_VERSION } from "../../src/data/schema";
import { STORAGE_KEY, saveAppState } from "../../src/data/storage";
import { getPeriodDays } from "../../src/domain/flow";
import {
  AppStateProvider,
  useAppState,
  useAppStateActions,
  useForecast,
  useStorageError,
} from "../../src/state/provider";
import { createAppState, createLearnedCycleState, renderWithAppState } from "../support/app";

function Probe({ label = "probe" }: { label?: string }) {
  const state = useAppState();
  const actions = useAppStateActions();
  const storageError = useStorageError();

  return (
    <>
      <output aria-label={`storage-error-${label}`}>{String(storageError)}</output>
      <output aria-label={`period-days-${label}`}>{getPeriodDays(state.intensityByDay).join(",")}</output>
      <output aria-label={`dismissed-for-${label}`}>{state.settings.dismissedOn ?? ""}</output>
      <button type="button" onClick={() => actions.logPeriodRange("2026-04-05", "2026-04-05", "2026-04-18")}>
        toggle {label}
      </button>
      <button type="button" onClick={() => actions.dismissReminder("2026-04-18")}>
        dismiss {label}
      </button>
      <button type="button" onClick={() => actions.importState(() => createAppState({ periodDays: ["2026-05-01"] }))}>
        import {label}
      </button>
    </>
  );
}

describe("app state", () => {
  it("hydrates from local storage when no explicit initial state is provided", () => {
    const storedState = createLearnedCycleState();
    saveAppState(storedState);

    renderWithAppState(<Probe />);

    expect(screen.getByLabelText("period-days-probe")).toHaveTextContent("2026-03-05,2026-03-06,2026-04-02,2026-04-03");
  });

  it("shares one live provider state across multiple mounted screens", async () => {
    const user = userEvent.setup();
    renderWithAppState(
      <>
        <Probe label="a" />
        <Probe label="b" />
      </>,
      { state: createAppState() },
    );

    await user.click(screen.getByRole("button", { name: /toggle a/i }));

    expect(screen.getByLabelText("period-days-b")).toHaveTextContent("2026-04-05");
  });

  it("persists provider updates to local storage", async () => {
    const user = userEvent.setup();
    renderWithAppState(<Probe />, {
      state: createAppState({ periodDays: ["2026-04-02"] }),
    });

    await user.click(screen.getByRole("button", { name: /dismiss probe/i }));

    expect(screen.getByLabelText("dismissed-for-probe")).toHaveTextContent("2026-04-18");
    expect(window.localStorage.getItem(STORAGE_KEY)).toContain('"dismissedOn":"2026-04-18"');
  });

  it("adopts another tab's save without writing a different value back", () => {
    renderWithAppState(<Probe />, {
      state: createAppState({ periodDays: ["2026-04-02"] }),
    });
    saveAppState(createAppState({ periodDays: ["2026-04-09"] }));
    const otherTabValue = window.localStorage.getItem(STORAGE_KEY);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY }));
    });
    setItem.mockRestore();

    expect(screen.getByLabelText("period-days-probe")).toHaveTextContent(/^2026-04-09$/);
    // Writing a different value would fire this event in the other tab and
    // start a ping-pong; an identical rewrite is harmless.
    for (const [, value] of setItem.mock.calls.filter(([key]) => key === STORAGE_KEY)) {
      expect(value).toBe(otherTabValue);
    }
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(otherTabValue);
  });

  it.each(["visibilitychange", "pageshow"])(
    "re-reads storage on %s, for a tab that missed the storage event",
    (type) => {
      renderWithAppState(<Probe />, {
        state: createAppState({ periodDays: ["2026-04-02"] }),
      });
      saveAppState(createAppState({ periodDays: ["2026-04-09"] }));
      act(() => {
        (type === "pageshow" ? window : document).dispatchEvent(new Event(type));
      });

      expect(screen.getByLabelText("period-days-probe")).toHaveTextContent(/^2026-04-09$/);
    },
  );

  const storageFailures = {
    "storage full": () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    },
    "storage blocked": () => {
      const blocked = () => {
        throw new DOMException("blocked", "SecurityError");
      };
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    },
  };
  const resumeEvents = {
    visibilitychange: () => document.dispatchEvent(new Event("visibilitychange")),
    pageshow: () => window.dispatchEvent(new Event("pageshow")),
    storage: () => window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY })),
  };
  const failureCases = Object.keys(storageFailures).flatMap((failure) =>
    Object.keys(resumeEvents).map((event) => [failure, event] as const),
  );

  it.each(failureCases)("keeps an unsaved change when %s and a %s event arrives", async (failure, event) => {
    const user = userEvent.setup();
    renderWithAppState(<Probe />, { state: createAppState({ periodDays: ["2026-04-02"] }) });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    storageFailures[failure as keyof typeof storageFailures]();
    try {
      await user.click(screen.getByRole("button", { name: /toggle probe/i }));
      expect(screen.getByLabelText("storage-error-probe")).toHaveTextContent("true");

      act(() => {
        resumeEvents[event as keyof typeof resumeEvents]();
      });

      expect(screen.getByLabelText("period-days-probe")).toHaveTextContent(/^2026-04-02,2026-04-05$/);
      expect(screen.getByLabelText("storage-error-probe")).toHaveTextContent("true");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keeps an unsaved change in a tab loaded from storage whose saves all fail", async () => {
    saveAppState(createAppState({ periodDays: ["2026-04-02"] }));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      renderWithAppState(<Probe />);
      await userEvent.setup().click(screen.getByRole("button", { name: /toggle probe/i }));

      act(() => {
        resumeEvents.visibilitychange();
      });

      expect(screen.getByLabelText("period-days-probe")).toHaveTextContent(/^2026-04-02,2026-04-05$/);
      expect(screen.getByLabelText("storage-error-probe")).toHaveTextContent("true");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keeps the storage warning when another tab's save replaces a change this tab couldn't save", async () => {
    const user = userEvent.setup();
    renderWithAppState(<Probe />, { state: createAppState({ periodDays: ["2026-04-02"] }) });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      await user.click(screen.getByRole("button", { name: /toggle probe/i }));
      setItem.mockRestore();
      saveAppState(createAppState({ periodDays: ["2026-03-01"] }));

      act(() => {
        resumeEvents.storage();
      });

      expect(screen.getByLabelText("period-days-probe")).toHaveTextContent(/^2026-03-01$/);
      expect(screen.getByLabelText("storage-error-probe")).toHaveTextContent("true");

      await user.click(screen.getByRole("button", { name: /dismiss probe/i }));
      expect(screen.getByLabelText("storage-error-probe")).toHaveTextContent("false");
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each(["visibilitychange", "pageshow"] as const)("does no work on %s when storage is unchanged", (event) => {
    const { result } = renderHook(() => useAppState(), {
      wrapper: ({ children }) => (
        <AppStateProvider initialState={createAppState({ periodDays: ["2026-04-02"] })}>{children}</AppStateProvider>
      ),
    });
    const before = result.current;
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    act(() => {
      resumeEvents[event]();
    });
    setItem.mockRestore();

    expect(result.current).toBe(before);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("applies a change onto another tab's save that has no storage event yet", async () => {
    const user = userEvent.setup();
    renderWithAppState(<Probe />, { state: createAppState({ periodDays: ["2026-04-02"] }) });
    saveAppState(createAppState({ periodDays: ["2026-03-01", "2026-04-02"] }));

    await user.click(screen.getByRole("button", { name: /toggle probe/i }));

    const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(getPeriodDays(stored.intensityByDay)).toEqual(["2026-03-01", "2026-04-02", "2026-04-05"]);
    expect(screen.getByLabelText("period-days-probe")).toHaveTextContent(/^2026-03-01,2026-04-02,2026-04-05$/);
  });

  it("ignores storage events for other keys", () => {
    renderWithAppState(<Probe />, {
      state: createAppState({ periodDays: ["2026-04-02"] }),
    });
    saveAppState(createAppState({ periodDays: ["2026-04-09"] }));

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "other" }));
    });

    expect(screen.getByLabelText("period-days-probe")).toHaveTextContent(/^2026-04-02$/);
  });

  it("never saves over data written by a newer build", async () => {
    const raw = JSON.stringify({
      schemaVersion: SCHEMA_VERSION + 1,
      intensityByDay: { "2026-04-02": "heavy" },
      symptomsByDay: { "2026-04-02": ["cramps"] },
    });
    window.localStorage.setItem(STORAGE_KEY, raw);
    const user = userEvent.setup();

    renderWithAppState(<Probe />);
    expect(screen.getByLabelText("period-days-probe")).toHaveTextContent("2026-04-02");
    await user.click(screen.getByRole("button", { name: /toggle probe/i }));

    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
  });

  it("stops saving once another tab writes data from a newer build", async () => {
    renderWithAppState(<Probe />, { state: createAppState() });
    const raw = JSON.stringify({
      schemaVersion: SCHEMA_VERSION + 1,
      intensityByDay: { "2026-04-09": "light" },
    });
    window.localStorage.setItem(STORAGE_KEY, raw);

    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY }));
    });
    await userEvent.setup().click(screen.getByRole("button", { name: /dismiss probe/i }));

    expect(screen.getByLabelText("period-days-probe")).toHaveTextContent("2026-04-09");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
  });

  it("replaces provider state from an imported backup", async () => {
    const user = userEvent.setup();
    renderWithAppState(<Probe />, {
      state: createAppState({ periodDays: ["2026-04-02"] }),
    });

    await user.click(screen.getByRole("button", { name: /import probe/i }));

    expect(screen.getByLabelText("period-days-probe")).toHaveTextContent("2026-05-01");
  });

  it("asks for persistent storage once a day is logged, not before", async () => {
    const persist = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, "storage", {
      value: { persist },
      configurable: true,
    });
    const user = userEvent.setup();
    try {
      renderWithAppState(<Probe />, { state: createAppState() });
      expect(persist).not.toHaveBeenCalled();

      await user.click(screen.getByRole("button", { name: "toggle probe" }));

      expect(persist).toHaveBeenCalledOnce();
    } finally {
      Reflect.deleteProperty(navigator, "storage");
    }
  });

  it("refuses to expose state or actions outside a provider", () => {
    expect(() => renderHook(() => useAppState())).toThrow(/must be used inside AppStateProvider/);
    expect(() => renderHook(() => useAppStateActions())).toThrow(/must be used inside AppStateProvider/);
  });

  it("resets history, local backup metadata, and dismissed onboarding guidance", () => {
    const initial = createAppState({
      periodDays: ["2026-01-01", "2026-01-29"],
      incompleteCycleStarts: ["2026-01-01"],
      detailsByDay: { "2026-04-02": { symptoms: ["fatigue"], mood: "good", note: "A note" } },
      settings: { lastBackupOn: "2026-04-01", backupReminderDismissedOn: "2026-04-20" },
    });
    const { result } = renderHook(() => ({ state: useAppState(), actions: useAppStateActions() }), {
      wrapper: ({ children }) => <AppStateProvider initialState={initial}>{children}</AppStateProvider>,
    });
    act(() => result.current.actions.resetState());
    expect(result.current.state).toEqual(defaultAppState);
  });

  it("shares local guidance dismissal across tabs and persists both flags", () => {
    const { result } = renderHook(() => useAppState(), {
      wrapper: ({ children }) => <AppStateProvider initialState={defaultAppState}>{children}</AppStateProvider>,
    });
    const other = createAppState();
    saveAppState(other);
    act(() => window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY })));
    expect(result.current.settings).toEqual(other.settings);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "").settings).toEqual(other.settings);
  });

  it("persists diary-only history, requests durable storage, and shares it across tabs", () => {
    const persist = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, "storage", { value: { persist }, configurable: true });
    try {
      const { result } = renderHook(() => ({ state: useAppState(), actions: useAppStateActions() }), {
        wrapper: ({ children }) => <AppStateProvider initialState={createAppState()}>{children}</AppStateProvider>,
      });
      expect(persist).not.toHaveBeenCalled();
      const details = { symptoms: ["fatigue" as const], mood: "good" as const, note: "A note" };
      act(() => result.current.actions.setDayDetails("2026-04-02", details, "2026-04-02"));
      expect(result.current.state.detailsByDay).toEqual({ "2026-04-02": details });
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "").detailsByDay).toEqual({ "2026-04-02": details });
      expect(persist).toHaveBeenCalledOnce();
      saveAppState(createAppState({ detailsByDay: { "2026-04-03": details } }));
      act(() => window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY })));
      expect(result.current.state.detailsByDay).toEqual({ "2026-04-03": details });
      expect(persist).toHaveBeenCalledOnce();
    } finally {
      Reflect.deleteProperty(navigator, "storage");
    }
  });

  it.each([true, false])("never deletes newer data, even before its storage event (notified: %s)", (notified) => {
    const { result } = renderHook(() => ({ state: useAppState(), actions: useAppStateActions() }), {
      wrapper: ({ children }) => <AppStateProvider>{children}</AppStateProvider>,
    });
    const raw = JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, intensityByDay: { "2026-04-09": "light" } });
    window.localStorage.setItem(STORAGE_KEY, raw);
    if (notified) act(() => window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY })));

    act(() => result.current.actions.resetState());

    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
    expect(result.current.state.intensityByDay).toEqual(notified ? { "2026-04-09": "light" } : {});
  });

  it("forecasts for the day the caller passes", () => {
    const { result } = renderHook(() => useForecast("2026-04-18"), {
      wrapper: ({ children }) => (
        <AppStateProvider initialState={createLearnedCycleState()}>{children}</AppStateProvider>
      ),
    });

    expect(result.current.cycleDay).toBe(17);
  });

  it("keeps the forecast stable across diary edits and rebuilds after bleeding changes", () => {
    const { result } = renderHook(() => ({ forecast: useForecast("2026-04-18"), actions: useAppStateActions() }), {
      wrapper: ({ children }) => (
        <AppStateProvider initialState={createLearnedCycleState()}>{children}</AppStateProvider>
      ),
    });
    const initial = result.current.forecast;
    act(() =>
      result.current.actions.setDayDetails(
        "2026-04-18",
        { symptoms: ["fatigue"], mood: "good", note: "Rested" },
        "2026-04-18",
      ),
    );
    expect(result.current.forecast).toBe(initial);
    act(() => result.current.actions.logPeriodRange("2026-04-18", "2026-04-18", "2026-04-18"));
    expect(result.current.forecast).not.toBe(initial);
    expect(result.current.forecast.cycleDay).toBe(1);
  });
});

describe("system theme preference", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubMatchMedia(initialMatches: boolean) {
    let matches = initialMatches;
    const listeners = new Set<() => void>();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        get matches() {
          return matches;
        },
        addEventListener: (_: string, fn: () => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
      })),
    );
    return {
      emitChange(next: boolean) {
        matches = next;
        for (const fn of listeners) fn();
      },
      listenerCount: () => listeners.size,
    };
  }

  it("follows the OS preference and reacts to changes while theme is system", () => {
    const media = stubMatchMedia(true);

    const { unmount } = renderWithAppState(<output>probe</output>, {
      state: createAppState({ settings: { theme: "system" } }),
    });

    expect(document.documentElement.dataset.theme).toBe("dark");

    act(() => media.emitChange(false));
    expect(document.documentElement.dataset.theme).toBe("light");

    // The change listener is torn down on unmount.
    unmount();
    expect(media.listenerCount()).toBe(0);
  });

  it("keeps the theme-color meta tag in step with the resolved theme", () => {
    const meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
    // The provider reads the ground colour from the --bg-top token; jsdom
    // doesn't apply the stylesheet, so supply it inline.
    document.documentElement.style.setProperty("--bg-top", "#0e1a1e");

    try {
      renderWithAppState(<output>probe</output>, {
        state: createAppState({ settings: { theme: "dark" } }),
      });

      expect(meta.getAttribute("content")).toBe("#0e1a1e");
    } finally {
      meta.remove();
      document.documentElement.style.removeProperty("--bg-top");
    }
  });
});
