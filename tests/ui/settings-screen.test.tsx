import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/app/App";
import { ErrorBoundary } from "../../src/app/ErrorBoundary";
import { SCHEMA_VERSION } from "../../src/data/schema";
import { BACKUP_KEY, loadStoredState, STORAGE_KEY, saveAppState } from "../../src/data/storage";
import { getPeriodDays } from "../../src/domain/flow";
import { BackupReminder } from "../../src/features/reminders/BackupReminder";
import { SettingsScreen } from "../../src/features/settings/SettingsScreen";
import { AppStateProvider } from "../../src/state/provider";
import { createAppState, renderWithAppState } from "../support/app";

function renderSettings(state = createAppState()) {
  renderWithAppState(<SettingsScreen />, { state });
}

describe("SettingsScreen", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("makes the privacy promise where the data controls are", () => {
    renderSettings();
    expect(screen.getByRole("heading", { level: 2, name: /about/i })).toBeInTheDocument();

    // The promise belongs beside export, import and delete — not adrift in About.
    const dataCard = screen.getByRole("heading", { level: 2, name: /^data$/i }).closest("article");
    expect(dataCard).not.toBeNull();
    expect(within(dataCard as HTMLElement).getByText(/Tide does not upload your data/i)).toBeInTheDocument();
  });

  it("links to the source repository from the About card", () => {
    renderSettings();

    const link = screen.getByRole("link", { name: /source code/i });
    expect(link).toHaveAttribute("href", "https://github.com/simonvanlierde/tide");
  });

  it("no longer surfaces reminder or snooze controls", () => {
    renderSettings();

    expect(screen.queryByRole("heading", { name: /reminders/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /reminder window/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /snooze/i })).not.toBeInTheDocument();
  });

  it("keeps fertility guidance inside its information popover", async () => {
    const user = userEvent.setup();
    renderSettings();
    const warning = screen.getByText(/fertility estimates are for information only/i);
    expect(warning).not.toBeVisible();
    await user.click(screen.getByLabelText("About fertility estimates"));
    expect(warning).toBeVisible();
  });

  it("answers the fertility question from the switch and remembers it", async () => {
    const user = userEvent.setup();
    renderSettings();

    // Exact name: the info button beside the label is not part of it.
    const toggle = screen.getByRole("switch", {
      name: "Show fertility estimates",
    });
    // Not asked yet: estimates are hidden, so the switch reads off.
    expect(toggle).not.toBeChecked();

    await user.click(toggle);
    expect(loadStoredState().state.settings.showFertility).toBe(true);

    await user.click(toggle);
    expect(loadStoredState().state.settings.showFertility).toBe(false);
  });

  it("toggles cycle day numbers off and remembers the choice", async () => {
    const user = userEvent.setup();
    renderSettings();

    const toggle = screen.getByRole("switch", {
      name: /cycle day numbers/i,
    });
    expect(toggle).toBeChecked();

    await user.click(toggle);

    expect(loadStoredState().state.settings.showCycleDayNumbers).toBe(false);
  });

  it("switches the theme and remembers the choice", async () => {
    const user = userEvent.setup();
    renderSettings();

    await user.click(within(screen.getByRole("group", { name: /^theme$/i })).getByRole("button", { name: /^dark$/i }));

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(loadStoredState().state.settings.theme).toBe("dark");
  });

  it("exports the current state as a Tide backup", async () => {
    const user = userEvent.setup();
    const state = createAppState({ periodDays: ["2026-04-02"] });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    renderWithAppState(<SettingsScreen today="2026-04-15" />, { state });

    await user.click(screen.getByRole("button", { name: /^export$/i }));

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(JSON.parse(await blob.text())).toEqual({
      schemaVersion: SCHEMA_VERSION,
      days: { "2026-04-02": "medium" },
      detailsByDay: {},
      incompleteCycleStarts: [],
      settings: {
        showFertility: null,
        showCycleDayNumbers: true,
        theme: "system",
        language: "system",
        calendarId: null,
      },
    });
    expect(blob.type).toBe("application/json");
    expect(click).toHaveBeenCalledOnce();
    expect(click.mock.contexts[0]).toMatchObject({
      href: "blob:tide-backup",
      download: expect.stringMatching(/^tide-backup-\d{4}-\d{2}-\d{2}\.json$/),
    });
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:tide-backup");
    expect(loadStoredState().state.settings.lastBackupOn).toBe("2026-04-15");
  });

  it("keeps the backup date unchanged when exporting fails", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      throw new Error("download blocked");
    });
    renderSettings(createAppState({ periodDays: ["2026-04-02"] }));
    await user.click(screen.getByRole("button", { name: /^export$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent("The backup couldn't be downloaded. Try again.");
    expect(loadStoredState().state.settings.lastBackupOn).toBeNull();
  });

  describe("on a phone that can share files", () => {
    function stubShare(share: () => Promise<void>) {
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: query === "(pointer: coarse)",
        addEventListener() {},
        removeEventListener() {},
      }));
      Object.assign(navigator, { canShare: () => true, share: vi.fn(share) });
    }
    afterEach(() => {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(navigator, "canShare");
      Reflect.deleteProperty(navigator, "share");
    });

    it("records the backup once the share sheet takes it", async () => {
      const user = userEvent.setup();
      stubShare(async () => {});
      renderWithAppState(<SettingsScreen today="2026-04-15" />, {
        state: createAppState({ periodDays: ["2026-04-02"] }),
      });
      await user.click(screen.getByRole("button", { name: /^export$/i }));
      expect(await screen.findByRole("status")).toHaveTextContent("Backup ready to save or send.");
      expect(loadStoredState().state.settings.lastBackupOn).toBe("2026-04-15");
    });

    it("records nothing when the share sheet is closed", async () => {
      const user = userEvent.setup();
      stubShare(() => Promise.reject(new DOMException("closed", "AbortError")));
      renderSettings(createAppState({ periodDays: ["2026-04-02"] }));
      await user.click(screen.getByRole("button", { name: /^export$/i }));
      await waitFor(() => expect(navigator.share).toHaveBeenCalledOnce());
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(loadStoredState().state.settings.lastBackupOn).toBeNull();
    });

    it("keeps backup-first available when another tab adds history during sharing", async () => {
      let finishShare!: () => void;
      stubShare(
        () =>
          new Promise<void>((resolve) => {
            finishShare = resolve;
          }),
      );
      renderSettings(createAppState({ periodDays: ["2026-04-02"] }));
      fireEvent.click(screen.getByRole("button", { name: /delete all data/i }));
      const dialog = within(screen.getByRole("dialog"));
      fireEvent.click(dialog.getByRole("button", { name: "Download a backup first" }));
      const file = vi.mocked(navigator.share).mock.calls[0]?.[0]?.files?.[0] as File;
      expect(JSON.parse(await file.text()).days).toEqual({ "2026-04-02": "medium" });

      const changed = createAppState({ periodDays: ["2026-04-02", "2026-04-15"] });
      saveAppState(changed);
      await act(async () => finishShare());

      expect(loadStoredState().state).toEqual(changed);
      expect(dialog.queryByRole("status")).not.toBeInTheDocument();
      expect(dialog.getByRole("button", { name: "Download a backup first" })).toBeVisible();
    });

    it("checks the saved snapshot and records both backup settings with one stored-state read", async () => {
      let finishShare!: () => void;
      stubShare(
        () =>
          new Promise<void>((resolve) => {
            finishShare = resolve;
          }),
      );
      renderWithAppState(<SettingsScreen today="2026-04-15" />, {
        state: createAppState({
          periodDays: ["2026-04-02"],
          settings: { backupReminderDismissedOn: "2026-04-14" },
        }),
      });
      fireEvent.click(screen.getByRole("button", { name: /^export$/i }));

      const read = vi.spyOn(Storage.prototype, "getItem");
      await act(async () => finishShare());

      expect(read.mock.calls.filter(([key]) => key === STORAGE_KEY)).toHaveLength(1);
      expect(loadStoredState().state.settings).toMatchObject({
        lastBackupOn: "2026-04-15",
        backupReminderDismissedOn: null,
      });
    });

    it("says a shared calendar file is ready to save or send", async () => {
      const user = userEvent.setup();
      stubShare(async () => {});
      renderWithAppState(<SettingsScreen today="2026-04-18" />, {
        state: createAppState({ periodDays: ["2026-03-05", "2026-04-02"] }),
      });
      await user.click(screen.getByRole("button", { name: /add to calendar/i }));
      expect(await screen.findByRole("status")).toHaveTextContent(
        "Calendar file with 3 expected periods ready to save or send.",
      );
      const file = vi.mocked(navigator.share).mock.calls[0]?.[0]?.files?.[0] as File;
      expect(file.type).toBe("text/calendar");
    });
  });

  it("saves the next three expected periods as a calendar file", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-calendar");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    renderWithAppState(<SettingsScreen today="2026-04-18" />, {
      state: createAppState({ periodDays: ["2026-03-05", "2026-04-02"] }),
    });

    // Fertility estimates are off, so there is nothing to opt in to.
    expect(screen.queryByRole("switch", { name: /fertile windows/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /add to calendar/i }));
    // The file builder loads on first use.
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledOnce());

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    const ics = await blob.text();
    expect(blob.type).toBe("text/calendar");
    // Each event spans the range around its most likely day: 04-30 ± 5 with one cycle logged.
    expect(ics.match(/^DT(START|END);VALUE=DATE:\d+/gm)).toEqual([
      "DTSTART;VALUE=DATE:20260425",
      "DTEND;VALUE=DATE:20260506",
      "DTSTART;VALUE=DATE:20260523",
      "DTEND;VALUE=DATE:20260603",
      "DTSTART;VALUE=DATE:20260620",
      "DTEND;VALUE=DATE:20260701",
    ]);
    expect(ics).not.toMatch(/fertile/i);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Calendar file with 3 expected periods saved to your downloads.",
    );
  });

  it("lets you choose how many expected periods go into the calendar file", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-calendar");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    renderWithAppState(<SettingsScreen today="2026-04-18" />, {
      state: createAppState({ periodDays: ["2026-03-05", "2026-04-02"] }),
    });

    const periods = within(screen.getByRole("group", { name: "Expected periods" }));
    expect(periods.getByRole("button", { name: "3" })).toHaveAttribute("aria-pressed", "true");
    await user.click(periods.getByRole("button", { name: "12" }));
    await user.click(screen.getByRole("button", { name: /add to calendar/i }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledOnce());

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    const ics = await blob.text();
    expect(ics.match(/^DTSTART;VALUE=DATE:\d+/gm)).toHaveLength(12);
    expect(screen.getByRole("status")).toHaveTextContent("Calendar file with 12 expected periods saved");
  });

  it("adds fertile windows to the calendar file only when ticked", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-calendar");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    renderWithAppState(<SettingsScreen today="2026-04-18" />, {
      state: createAppState({
        periodDays: ["2026-03-05", "2026-04-02"],
        settings: { showFertility: true },
      }),
    });

    const fertile = screen.getByRole("switch", { name: "Fertile windows" });
    expect(fertile).not.toBeChecked();
    await user.click(fertile);
    await user.click(screen.getByRole("button", { name: /add to calendar/i }));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledOnce());

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    const ics = await blob.text();
    // The window before the 04-30 period ended on 04-17, before today.
    expect(ics.match(/^UID:fertile-\d+-/gm)).toEqual(["UID:fertile-4-", "UID:fertile-5-"]);
    expect(screen.getByRole("status")).toHaveTextContent(/expected periods and their fertile windows/);
  });

  it("uses the forecast, calendar id and fertility choice another tab just saved", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-calendar");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    renderWithAppState(<SettingsScreen today="2026-04-18" />, {
      state: createAppState({ periodDays: ["2026-03-05", "2026-04-02"], settings: { showFertility: true } }),
    });
    await user.click(screen.getByRole("switch", { name: "Fertile windows" }));
    const calendarId = "4978e467-2b89-424f-8794-d7d3fd8d0d83";
    saveAppState(
      createAppState({
        periodDays: ["2026-03-15", "2026-04-12"],
        settings: { calendarId, showFertility: false },
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /add to calendar/i }));

    await waitFor(() => expect(download).toHaveBeenCalledOnce());
    const blob = download.mock.calls[0]?.[0] as Blob;
    const calendar = await blob.text();
    expect(calendar).toContain(`UID:period-3-${calendarId}`);
    expect(calendar).toContain("DTSTART;VALUE=DATE:20260505");
    expect(calendar).not.toContain("UID:fertile-");
    expect(loadStoredState().state.settings.calendarId).toBe(calendarId);
  });

  it("downloads no calendar when another tab has removed the forecast", async () => {
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-calendar");
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    renderWithAppState(<SettingsScreen today="2026-04-18" />, {
      state: createAppState({ periodDays: ["2026-04-02"] }),
    });
    saveAppState(createAppState());

    fireEvent.click(screen.getByRole("button", { name: /add to calendar/i }));

    await waitFor(() => expect(screen.queryByRole("button", { name: /add to calendar/i })).not.toBeInTheDocument());
    expect(download).not.toHaveBeenCalled();
    expect(loadStoredState().state.settings.calendarId).toBeNull();
  });

  it.each([/^export$/i, /add to calendar/i])(
    "offers raw recovery before exporting from damaged storage (%s)",
    async (name) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      const state = createAppState({ periodDays: ["2026-04-02"] });
      render(
        <ErrorBoundary>
          <AppStateProvider initialState={state}>
            <SettingsScreen today="2026-04-18" />
          </AppStateProvider>
        </ErrorBoundary>,
      );
      const raw = "{ not JSON";
      window.localStorage.setItem(STORAGE_KEY, raw);
      const setItem = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
        if (key === BACKUP_KEY) throw new DOMException("Storage is full", "QuotaExceededError");
        setItem.call(this, key, value);
      });

      fireEvent.click(screen.getByRole("button", { name }));

      expect(await screen.findByRole("button", { name: /download raw data/i })).toBeInTheDocument();
      expect(download).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
    },
  );

  it("adds a reminder to the calendar file only when switched on", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-calendar");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    renderWithAppState(<SettingsScreen today="2026-04-18" />, {
      state: createAppState({ periodDays: ["2026-03-05", "2026-04-02"] }),
    });
    const exportIcs = async () => {
      const calls = createObjectURL.mock.calls.length;
      await user.click(screen.getByRole("button", { name: /add to calendar/i }));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(calls + 1));
      const blob = createObjectURL.mock.calls[calls]?.[0] as Blob;
      return blob.text();
    };

    const reminder = screen.getByRole("switch", { name: "Remind me 2 days before" });
    expect(reminder).not.toBeChecked();
    const plain = await exportIcs();
    expect(plain).not.toContain("VALARM");
    expect(plain.replaceAll("\r\n ", "")).toContain("DESCRIPTION:Estimate. Most likely April 30\\, 2026.");

    await user.click(reminder);
    expect((await exportIcs()).match(/^TRIGGER:-P1DT15H$/gm)).toHaveLength(3);
  });

  it("keeps one calendar id across exports, and makes a new one once cleared", async () => {
    const user = userEvent.setup();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-calendar");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const state = createAppState({ periodDays: ["2026-03-05", "2026-04-02"] });
    const exportUids = async () => {
      const calls = createObjectURL.mock.calls.length;
      await user.click(screen.getByRole("button", { name: /add to calendar/i }));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(calls + 1));
      const blob = createObjectURL.mock.calls[calls]?.[0] as Blob;
      return (await blob.text()).match(/^UID:.*$/gm);
    };

    const { unmount } = renderWithAppState(<SettingsScreen today="2026-04-18" />, { state });
    const first = await exportUids();
    // The cycle number, then the random id: no date from the history.
    expect(first?.[0]).toMatch(
      /^UID:period-3-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@tide\.duinlab\.nl$/,
    );
    expect(await exportUids()).toEqual(first);
    unmount();

    // A fresh state, as after deleting everything, has no id yet.
    renderWithAppState(<SettingsScreen today="2026-04-18" />, { state });
    const second = await exportUids();
    expect(second).toHaveLength(3);
    expect(second?.[0]).not.toBe(first?.[0]);
  });

  it("offers no calendar file before there is a forecast", () => {
    renderSettings();

    expect(screen.queryByRole("button", { name: /add to calendar/i })).not.toBeInTheDocument();
  });

  it("imports a valid Tide backup and clears any previous import error", async () => {
    const user = userEvent.setup();
    const imported = createAppState({
      periodDays: ["2026-04-02"],
      intensityByDay: { "2026-04-02": "heavy" },
    });
    renderSettings();

    await user.upload(
      screen.getByLabelText(/import data file/i),
      new File(["not json"], "broken.json", { type: "application/json" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /isn.t a tide backup or a clue, flo, drip or mensinator export/i,
    );

    await user.upload(
      screen.getByLabelText(/import data file/i),
      new File([JSON.stringify(imported)], "tide.json", {
        type: "application/json",
      }),
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-04-02"]);
    expect(loadStoredState().state.intensityByDay).toEqual({
      "2026-04-02": "heavy",
    });
    expect(screen.getByRole("status")).toHaveTextContent(/imported 1 logged day\./i);
  });

  it("asks before replacing diary-only history with an older backup", async () => {
    const user = userEvent.setup();
    renderSettings(
      createAppState({
        detailsByDay: {
          "2026-04-12": { symptoms: null, mood: "low", note: "Keep this until confirmed." },
        },
      }),
    );
    await user.upload(
      screen.getByLabelText(/import data file/i),
      new File([JSON.stringify({ days: {}, schemaVersion: 3 })], "old.json", { type: "application/json" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Importing replaces the daily details and notes on this device.");
    expect(loadStoredState().state.detailsByDay["2026-04-12"]?.note).toBe("Keep this until confirmed.");
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
    expect(loadStoredState().state.detailsByDay["2026-04-12"]?.note).toBe("Keep this until confirmed.");
  });

  it("keeps this device's backup dates when a backup is imported", async () => {
    const user = userEvent.setup();
    renderWithAppState(
      <>
        <BackupReminder today="2026-04-15" onDone={() => {}} />
        <SettingsScreen today="2026-04-15" />
      </>,
      {
        state: createAppState({
          periodDays: ["2026-03-01"],
          settings: { lastBackupOn: "2026-04-10", backupReminderDismissedOn: "2026-04-12" },
        }),
      },
    );
    await user.upload(
      screen.getByLabelText(/import data file/i),
      new File([JSON.stringify(createAppState({ periodDays: ["2026-02-01", "2026-03-01"] }))], "tide.json", {
        type: "application/json",
      }),
    );
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^replace$/i }));
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-02-01", "2026-03-01"]);
    expect(loadStoredState().state.settings).toMatchObject({
      lastBackupOn: "2026-04-10",
      backupReminderDismissedOn: "2026-04-12",
    });
    expect(screen.queryByRole("complementary", { name: "Keep a copy of your history" })).not.toBeInTheDocument();
  });

  it("asks before an import overwrites existing days, and says what it will cost", async () => {
    const user = userEvent.setup();
    const imported = createAppState({
      periodDays: ["2026-04-02", "2026-04-03"],
    });
    renderSettings(createAppState({ periodDays: ["2026-03-01"] }));

    const upload = () =>
      user.upload(
        screen.getByLabelText(/import data file/i),
        new File([JSON.stringify(imported)], "tide.json", {
          type: "application/json",
        }),
      );

    await upload();
    // Both sides of the trade are named before anything is replaced.
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/this file holds 2 logged days/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/replaces the 1 day logged on this device/i)).toBeInTheDocument();
    // The loss that cannot be undone is its own line, not a clause of another.
    expect(within(dialog).getByText(/^this cannot be undone\.$/i)).toBeInTheDocument();
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01"]);

    // Backing out keeps what's here.
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01"]);

    await upload();
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: /^replace$/i,
      }),
    );
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-04-02", "2026-04-03"]);
    expect(screen.getByRole("status")).toHaveTextContent(/imported 2 logged days\./i);
  });

  it("adds the days from a Clue export after confirming, keeping days already logged", async () => {
    const user = userEvent.setup();
    renderSettings(createAppState({ intensityByDay: { "2026-03-02": "light" } }));
    const clue = [
      { date: "2026-03-01", type: "period", value: { option: "heavy" } },
      { date: "2026-03-02", type: "period", value: { option: "very_heavy" } },
      { date: "2026-03-03", type: "spotting", value: {} },
      { date: "2026-03-03", type: "pain", value: { option: "cramps" } },
      { date: "2026-03-04", type: "pain", value: { option: "headache" } },
      { date: "2026-03-04", type: "mood", value: { option: "happy" } },
      { date: "2026-02-30", type: "period", value: { option: "light" } },
    ];
    const upload = () =>
      user.upload(
        screen.getByLabelText(/import data file/i),
        new File([JSON.stringify(clue)], "measurements.json", {
          type: "application/json",
        }),
      );
    await upload();

    // What was read, left out and could not be placed shows before anything is written.
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: /add days from clue/i })).toBeInTheDocument();
    expect(within(dialog).getByText(/this file holds 3 logged days/i)).toBeInTheDocument();
    expect(within(dialog).getByText("Not imported: pain (2), mood (1).")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Left out or shortened 1 period entry with an unclear date or length."),
    ).toBeInTheDocument();
    expect(loadStoredState().state.intensityByDay).toEqual({
      "2026-03-02": "light",
    });

    // Cancelling writes nothing.
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(loadStoredState().state.intensityByDay).toEqual({ "2026-03-02": "light" });

    await upload();
    dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: /^add$/i }));
    expect(loadStoredState().state.intensityByDay).toEqual({
      "2026-03-01": "heavy",
      "2026-03-02": "light",
      "2026-03-03": "spotting",
    });
    expect(screen.getByRole("status")).toHaveTextContent(/imported 2 logged days\./i);
  });

  it("names at most five skipped kinds, and Flo's symptom list in the app's language", async () => {
    const user = userEvent.setup();
    renderSettings(createAppState());
    const kinds = ["a", "b", "c", "d", "e", "f", "g"];
    const clue = [
      { date: "2026-03-01", type: "period", value: {} },
      ...kinds.map((type) => ({ date: "2026-03-01", type })),
    ];
    const pick = (data: unknown, name: string) =>
      user.upload(
        screen.getByLabelText(/import data file/i),
        new File([JSON.stringify(data)], name, { type: "application/json" }),
      );
    await pick(clue, "measurements.json");
    let dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText("Not imported: a (1), b (1), c (1), d (1), e (1) and 2 other kinds."),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: /cancel/i }));

    const flo = {
      operationalData: { cycles: [{ period_start_date: "2026-03-01" }], point_events_manual_v2: [{}, {}, {}] },
    };
    await pick(flo, "flo.json");
    dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Not imported: symptoms (3).")).toBeInTheDocument();
  });

  it("starts a new calendar id after a Clue merge renumbers the cycles", async () => {
    const user = userEvent.setup();
    renderSettings(
      createAppState({
        periodDays: ["2026-03-01", "2026-03-29"],
        settings: { calendarId: "3f2b8c1e-9a4d-4e7b-b6f0-2c5d8a1e7f93" },
      }),
    );
    const clue = [{ date: "2026-02-01", type: "period", value: { option: "medium" } }];
    await user.upload(
      screen.getByLabelText(/import data file/i),
      new File([JSON.stringify(clue)], "measurements.json", { type: "application/json" }),
    );

    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^add$/i }));
    expect(loadStoredState().state.intensityByDay).toHaveProperty("2026-02-01");
    expect(loadStoredState().state.settings.calendarId).toBeNull();
  });

  it("drops Clue days after the day the screen renders for", async () => {
    const user = userEvent.setup();
    renderWithAppState(<SettingsScreen today="2026-03-02" />, {
      state: createAppState(),
    });
    const clue = [
      { date: "2026-03-01", type: "period", value: { option: "heavy" } },
      { date: "2026-03-02", type: "period", value: {} },
      { date: "2026-03-03", type: "period", value: {} },
    ];
    await user.upload(
      screen.getByLabelText(/import data file/i),
      new File([JSON.stringify(clue)], "measurements.json", {
        type: "application/json",
      }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/this file holds 2 logged days/i)).toBeInTheDocument();
  });

  it.each([true, false])(
    "keeps a day another tab saved while the Clue dialog was open (notified: %s)",
    async (notified) => {
      const user = userEvent.setup();
      renderSettings(createAppState({ periodDays: ["2026-03-02"] }));
      const clue = [{ date: "2026-03-01", type: "period", value: {} }];
      await user.upload(
        screen.getByLabelText(/import data file/i),
        new File([JSON.stringify(clue)], "measurements.json", {
          type: "application/json",
        }),
      );
      const dialog = await screen.findByRole("dialog");

      saveAppState(createAppState({ periodDays: ["2026-03-02", "2026-03-10"] }));
      if (notified) act(() => window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY })));
      await user.click(within(dialog).getByRole("button", { name: /^add$/i }));

      expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01", "2026-03-02", "2026-03-10"]);
      expect(screen.getByRole("status")).toHaveTextContent(/imported 1 logged day\./i);
    },
  );

  it("asks again before replacing history that changed while the backup dialog was open", async () => {
    const user = userEvent.setup();
    renderSettings(createAppState({ periodDays: ["2026-03-01"] }));
    await user.upload(
      screen.getByLabelText(/import data file/i),
      new File([JSON.stringify({ days: { "2026-04-02": "light" } })], "backup.json", { type: "application/json" }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/replaces the 1 day logged on this device/i)).toBeInTheDocument();

    saveAppState(createAppState({ periodDays: ["2026-03-01", "2026-03-10"] }));
    await user.click(dialog.getByRole("button", { name: /^replace$/i }));

    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01", "2026-03-10"]);
    const updatedDialog = within(await screen.findByRole("dialog"));
    expect(updatedDialog.getByText(/replaces the 2 days logged on this device/i)).toBeInTheDocument();
    await user.click(updatedDialog.getByRole("button", { name: /^replace$/i }));
    expect(loadStoredState().state.intensityByDay).toEqual({ "2026-04-02": "light" });
  });

  it("says a file is too large instead of reading it", async () => {
    const user = userEvent.setup();
    renderSettings(createAppState({ periodDays: ["2026-03-01"] }));
    const file = new File(["{}"], "huge.json", { type: "application/json" });
    Object.defineProperty(file, "size", { get: () => 5_000_001 });
    const text = vi.spyOn(file, "text");
    await user.upload(screen.getByLabelText(/import data file/i), file);
    expect(await screen.findByRole("alert")).toHaveTextContent(/too large to import/i);
    expect(text).not.toHaveBeenCalled();
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01"]);
  });

  it("asks before deleting everything, and only then deletes", async () => {
    const user = userEvent.setup();
    renderSettings(createAppState({ periodDays: ["2026-03-01"] }));

    await user.click(screen.getByRole("button", { name: /delete all data/i }));
    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01"]);

    await user.click(screen.getByRole("button", { name: /delete all data/i }));
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: /^delete all data$/i,
      }),
    );
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual([]);
    expect(loadStoredState().state.settings.onboardingDismissed).toBe(false);
    expect(loadStoredState().state.settings.calendarHelpDismissed).toBe(false);
    // The empty screen says what happened rather than nothing.
    expect(screen.getByRole("status")).toHaveTextContent("All data deleted.");
  });

  it("does not report deletion when storage cannot save the reset", async () => {
    const user = userEvent.setup();
    renderSettings(createAppState({ periodDays: ["2026-03-01"] }));
    await user.click(screen.getByRole("button", { name: /delete all data/i }));
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is full", "QuotaExceededError");
    });
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^delete all data$/i }));
    expect(screen.getByRole("alert")).toHaveTextContent("Your latest changes couldn't be saved on this device.");
    expect(screen.queryByText("All data deleted.")).not.toBeInTheDocument();
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01"]);
  });

  it.each(["deleting data", "selecting another backup"])(
    "ignores an earlier file read after %s",
    async (interruption) => {
      const user = userEvent.setup();
      const deleting = interruption === "deleting data";
      renderSettings(createAppState({ periodDays: deleting ? ["2026-04-02"] : [] }));
      let finishReading!: (text: string) => void;
      const first = new File([], "first.json", { type: "application/json" });
      vi.spyOn(first, "text").mockReturnValue(
        new Promise((resolve) => {
          finishReading = resolve;
        }),
      );
      const input = screen.getByLabelText(/import data file/i);
      await user.upload(input, first);
      if (deleting) {
        await user.click(screen.getByRole("button", { name: /^delete all data$/i }));
        await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^delete all data$/i }));
      } else {
        await user.upload(
          input,
          new File([JSON.stringify({ days: { "2026-04-05": "light" } })], "second.json", { type: "application/json" }),
        );
        await screen.findByText("Imported 1 logged day.");
      }

      await act(async () => finishReading(JSON.stringify({ days: { "2026-04-03": "heavy" } })));

      expect(loadStoredState().state.intensityByDay).toEqual(deleting ? {} : { "2026-04-05": "light" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it("offers a backup inside the delete dialog, and marks its confirm as destructive", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderSettings(createAppState({ periodDays: ["2026-03-01"] }));

    await user.click(screen.getByRole("button", { name: /delete all data/i }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: /^delete all data$/i })).toHaveClass("commit-action--danger");
    await user.click(dialog.getByRole("button", { name: "Download a backup first" }));

    // The backup leaves the dialog open, so the delete is still one tap away.
    expect(dialog.getByRole("status")).toHaveTextContent(/backup saved/i);
    expect(loadStoredState().state.settings.lastBackupOn).not.toBeNull();
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01"]);
  });

  it.each(["delete", "replace"])("shows a failed backup inside the %s dialog and allows a retry", async (action) => {
    const user = userEvent.setup();
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      throw new Error("download blocked");
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderSettings(createAppState({ periodDays: ["2026-03-01"] }));

    if (action === "delete") {
      await user.click(screen.getByRole("button", { name: /delete all data/i }));
    } else {
      await user.upload(
        screen.getByLabelText(/import data file/i),
        new File([JSON.stringify({ days: {}, schemaVersion: 3 })], "backup.json", { type: "application/json" }),
      );
    }
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Download a backup first" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("The backup couldn't be downloaded. Try again.");
    expect(loadStoredState().state.settings.lastBackupOn).toBeNull();

    createObjectURL.mockReturnValue("blob:tide-backup");
    await user.click(dialog.getByRole("button", { name: "Download a backup first" }));
    expect(dialog.queryByRole("alert")).not.toBeInTheDocument();
    expect(dialog.getByRole("status")).toHaveTextContent(/backup saved/i);
    await user.click(dialog.getByRole("button", { name: /cancel/i }));
    expect(getPeriodDays(loadStoredState().state.intensityByDay)).toEqual(["2026-03-01"]);
  });

  it("offers a backup before deleting diary-only history", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const detailsByDay = { "2026-03-01": { symptoms: null, mood: null, note: "Keep my diary." } };
    renderSettings(createAppState({ detailsByDay }));

    expect(screen.getByRole("button", { name: /^export$/i })).toHaveAccessibleDescription("No backup yet");
    await user.click(screen.getByRole("button", { name: /delete all data/i }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Download a backup first" }));
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(JSON.parse(await blob.text()).detailsByDay).toEqual(detailsByDay);
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: /cancel/i }));
    expect(loadStoredState().state.detailsByDay).toEqual(detailsByDay);
  });

  it("shows what is stored and when it was last backed up", () => {
    renderSettings(createAppState({ periodDays: ["2026-03-01", "2026-03-02"] }));
    expect(screen.getByText("2 days, only on this device")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^export$/i })).toHaveAccessibleDescription("No backup yet");
  });

  it("shows nothing about stored days before anything is logged", () => {
    renderSettings(createAppState({ periodDays: [] }));
    expect(screen.queryByText(/No backup yet/)).not.toBeInTheDocument();
  });

  it("confirms an export instead of letting the download happen in silence", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    renderSettings(createAppState({ periodDays: ["2026-03-01"] }));

    await user.click(screen.getByRole("button", { name: /export/i }));

    expect(screen.getByRole("status")).toHaveTextContent(/backup saved/i);
  });

  it("opens the hidden file picker from the import action", async () => {
    const user = userEvent.setup();
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    renderSettings();

    await user.click(screen.getByRole("button", { name: /^import$/i }));

    expect(click).toHaveBeenCalledOnce();
  });

  it("ignores an import change without a selected file", () => {
    renderSettings();

    fireEvent.change(screen.getByLabelText(/import data file/i), {
      target: { files: [] },
    });

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("blocks import and delete while a newer build owns the stored data", () => {
    const raw = JSON.stringify({
      schemaVersion: SCHEMA_VERSION + 1,
      intensityByDay: { "2026-04-02": "heavy" },
    });
    window.localStorage.setItem(STORAGE_KEY, raw);
    window.history.replaceState(null, "", "/settings");
    renderWithAppState(<App />);

    // The app-level notice is the only one; the buttons point at it.
    expect(screen.getAllByText(/a newer version of tide saved your data/i)).toHaveLength(1);

    for (const name of [/^import$/i, /delete all data/i]) {
      const button = screen.getByRole("button", { name });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(/a newer version of tide saved your data/i);
    }
    // Export only reads, so it stays available.
    expect(screen.getByRole("button", { name: /^export$/i })).toBeEnabled();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
  });

  it.each(["known history", "new history format", "queued storage event"])(
    "exports newer stored data untouched with %s",
    async (scenario) => {
      const user = userEvent.setup();
      const raw = JSON.stringify({
        schemaVersion: SCHEMA_VERSION + 1,
        ...(scenario === "known history" ? { intensityByDay: { "2026-04-02": "heavy" } } : {}),
        fieldFromTheFuture: { kept: true },
      });
      const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      window.history.replaceState(null, "", "/settings");
      if (scenario === "queued storage event") {
        renderWithAppState(<App />, { state: createAppState({ periodDays: ["2026-04-02"] }) });
        window.localStorage.setItem(STORAGE_KEY, raw);
      } else {
        window.localStorage.setItem(STORAGE_KEY, raw);
        renderWithAppState(<App />);
      }

      const exportButton = screen.getByRole("button", { name: /^export$/i });
      expect(exportButton).toBeEnabled();
      await user.click(exportButton);

      const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
      expect(await blob.text()).toBe(raw);
      expect(screen.getByText(/backup saved to your downloads/i)).toBeInTheDocument();
      expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
    },
  );

  it("downloads nothing from a read-only tab once the stored data is gone", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, intensityByDay: { "2026-04-02": "heavy" } }),
    );
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    window.history.replaceState(null, "", "/settings");
    renderWithAppState(<App />);
    window.localStorage.removeItem(STORAGE_KEY);

    await user.click(screen.getByRole("button", { name: /^export$/i }));

    expect(screen.getByRole("alert")).toHaveTextContent("The backup couldn't be downloaded. Try again.");
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("exports the same raw snapshot that switched this tab to read-only", async () => {
    const raw = JSON.stringify({
      schemaVersion: SCHEMA_VERSION + 1,
      fieldFromTheFuture: { kept: true },
    });
    const latest = JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...createAppState() });
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderSettings(createAppState({ periodDays: ["2026-04-02"] }));
    localStorage.setItem(STORAGE_KEY, raw);

    const getItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      const value = getItem.call(this, key);
      if (key === STORAGE_KEY && value === raw) this.setItem(key, latest);
      return value;
    });
    fireEvent.click(screen.getByRole("button", { name: /^export$/i }));

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(await blob.text()).toBe(raw);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(latest);
  });

  it("closes a pending delete when another tab writes newer data", async () => {
    const user = userEvent.setup();
    renderSettings(createAppState({ periodDays: ["2026-04-02"] }));
    await user.click(screen.getByRole("button", { name: /delete all data/i }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const raw = JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, intensityByDay: { "2026-04-09": "light" } });
    window.localStorage.setItem(STORAGE_KEY, raw);

    act(() => window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY })));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
    expect(screen.getByRole("button", { name: /delete all data/i })).toBeDisabled();
  });

  it.each([
    { schemaVersion: SCHEMA_VERSION, diaryOnly: false, notified: true },
    { schemaVersion: SCHEMA_VERSION, diaryOnly: true, notified: false },
    { schemaVersion: SCHEMA_VERSION + 1, diaryOnly: false, notified: false },
    { schemaVersion: SCHEMA_VERSION + 1, diaryOnly: true, notified: true },
  ])(
    "checks current data after reading a backup (schema $schemaVersion, diary-only $diaryOnly, notified $notified)",
    async ({ schemaVersion, diaryOnly, notified }) => {
      const user = userEvent.setup();
      renderSettings();
      let finishReading!: (text: string) => void;
      const file = new File(["{}"], "tide.json", { type: "application/json" });
      vi.spyOn(file, "text").mockReturnValue(
        new Promise((resolve) => {
          finishReading = resolve;
        }),
      );
      await user.upload(screen.getByLabelText(/import data file/i), file);
      const history = diaryOnly
        ? createAppState({ detailsByDay: { "2026-03-01": { symptoms: ["fatigue"], mood: "good", note: "" } } })
        : createAppState({ periodDays: ["2026-03-01"] });
      const raw = JSON.stringify({ schemaVersion, ...history });
      window.localStorage.setItem(STORAGE_KEY, raw);
      if (notified) act(() => window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY })));

      await act(async () => finishReading(JSON.stringify(createAppState({ periodDays: ["2026-04-02"] }))));

      expect(window.localStorage.getItem(STORAGE_KEY)).toBe(raw);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.queryByRole("dialog")?.textContent ?? null).toEqual(
        schemaVersion === SCHEMA_VERSION
          ? expect.stringMatching(diaryOnly ? /replaces the daily details and notes/i : /replaces the 1 day/i)
          : null,
      );
    },
  );
});

it("finishes introduction after import while keeping Calendar help local to the device", async () => {
  const user = userEvent.setup();
  renderSettings(createAppState({ settings: { onboardingDismissed: false, calendarHelpDismissed: false } }));
  await user.upload(
    screen.getByLabelText(/import data file/i),
    new File([JSON.stringify(createAppState({ periodDays: ["2026-04-02"] }))], "tide.json", {
      type: "application/json",
    }),
  );
  expect(loadStoredState().state.settings.onboardingDismissed).toBe(true);
  expect(loadStoredState().state.settings.calendarHelpDismissed).toBe(false);
});
