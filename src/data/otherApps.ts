import { FLOW_INTENSITIES } from "../domain/flow";
import type { IsoDate, LoggedFlow } from "../domain/types";
import { addDays } from "../utils/date";
import { isIsoDate, normalizeIntensityByDay } from "./schema";
import { assertImportDayCount } from "./transfer";

// History exported by another tracker. Loaded on demand from the import path,
// so the main bundle never carries it.
//
// Most shapes below come from published format notes and other converters;
// Clue's measurements.json has been checked against a few real exports, which
// held only bare dates and {option} period values. So every reader is lenient:
// unknown fields and types are skipped, invalid dates are dropped, and odd
// input yields nothing rather than throwing.

type OtherAppSource = "Clue" | "Flo" | "drip" | "Mensinator";

export interface OtherAppImport {
  source: OtherAppSource;
  days: Record<IsoDate, LoggedFlow>;
  /** Records of other kinds (pain, mood, notes...), named as the file names them. Most first. */
  skipped: { kind: string; rows: number }[];
  /** Records left out or shortened: no usable date, a future date, a Flo period over the cap, a drip row whose cells do not match its header, or a Mensinator period row that is not an object. */
  ambiguous: number;
}

// What a reader has found so far. The confirm dialog shows all of it, so the
// user sees what the import leaves out before anything is written.
interface Reading {
  today: IsoDate;
  days: Record<string, LoggedFlow>;
  skipped: Map<string, number>;
  ambiguous: number;
}

function skip(reading: Reading, kind: string, rows = 1) {
  reading.skipped.set(kind, (reading.skipped.get(kind) ?? 0) + rows);
}

// The longest Flo period read. Without a cap, a runaway end date (a typo, a
// missing log) would paint weeks of bleeding.
const MAX_FLO_PERIOD_DAYS = 15;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);

// Clue's flow words onto Tide's levels. "very_heavy" has no Tide level above
// heavy. An unknown word still marks a bleeding day, with no level claimed,
// but "none" (said by other converters to mean "not bleeding") marks nothing.
function clueFlow(option: unknown): LoggedFlow | undefined {
  if (option === "none") {
    return undefined;
  }
  if (option === "very_heavy") {
    return "heavy";
  }
  return FLOW_INTENSITIES.includes(option as never) ? (option as LoggedFlow) : null;
}

// Several entries can name one day (a period and a spotting record, or a
// duplicate): keep the heaviest, with spotting below a plain log.
const rank = (flow: LoggedFlow) => (flow === null ? 0.5 : FLOW_INTENSITIES.indexOf(flow));

// A bleeding record whose date is unreadable, impossible ("2026-02-30") or after
// today is counted as ambiguous, not placed: Tide never logs a future day.
function addDay(reading: Reading, day: unknown, flow: LoggedFlow | undefined) {
  if (flow === undefined) {
    return;
  }
  const key = typeof day === "string" ? day.slice(0, 10) : null;
  if (!isIsoDate(key) || key > reading.today) {
    reading.ambiguous++;
    return;
  }
  const { days } = reading;
  if (!(key in days) || rank(flow) > rank(days[key] ?? null)) {
    days[key] = flow;
  }
}

// Current Clue export: measurements.json, a flat array of dated measurements.
function readClueMeasurements(entries: unknown[], reading: Reading) {
  for (const entry of entries) {
    if (!isObject(entry)) {
      continue;
    }
    if (entry.type === "period") {
      const value = entry.value;
      addDay(reading, entry.date, clueFlow(isObject(value) ? value.option : value));
    } else if (entry.type === "spotting") {
      addDay(reading, entry.date, "spotting");
    } else if (typeof entry.type === "string") {
      skip(reading, entry.type);
    }
  }
}

// Legacy Clue backup (.cluedata): { data: [{ day, period, ... }] }.
// Every other field of a day with something in it (pain, mood...) is a skipped
// record of that kind. Empty fields and a zero (a bbt of 0 is no reading) hold nothing.
const hasContent = (value: unknown) =>
  Array.isArray(value) ? value.length > 0 : isObject(value) ? Object.keys(value).length > 0 : !!value;
function readClueLegacy(entries: unknown[], reading: Reading) {
  for (const entry of entries) {
    if (!isObject(entry)) {
      continue;
    }
    if (typeof entry.period === "string") {
      addDay(reading, entry.day, clueFlow(entry.period));
    }
    for (const [kind, value] of Object.entries(entry)) {
      if (kind !== "day" && kind !== "period" && hasContent(value)) skip(reading, kind);
    }
  }
}

// Flo's flow scale in period_intensity: 1 light, 2 medium, 3 heavy.
const FLO_FLOW: Record<string, LoggedFlow> = {
  1: "light",
  2: "medium",
  3: "heavy",
};

// period_intensity is a JSON object stored as a string, mapping a day's
// zero-based position in the period to its flow. Unreadable gives no levels.
function floIntensity(value: unknown): Record<string, unknown> {
  try {
    const parsed: unknown = typeof value === "string" ? JSON.parse(value) : {};
    return isObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// Flo: operationalData.cycles[] with a start and end date per period. The
// date part of Flo's timestamps is the user's own calendar day. A day with no
// flow in period_intensity is a plain log. Days after today are not read: an
// ongoing period's end date can lie ahead.
function readFloCycles(cycles: unknown[], reading: Reading) {
  const { today } = reading;
  const date = (value: unknown) => {
    const day = typeof value === "string" ? value.slice(0, 10) : null;
    return isIsoDate(day) ? day : null;
  };
  for (const cycle of cycles) {
    if (!isObject(cycle)) {
      continue;
    }
    const start = date(cycle.period_start_date);
    // A future start adds no day Tide keeps, and one in 9999 would step past
    // the last date an IsoDate can hold.
    if (!start || start > today) {
      reading.ambiguous++;
      continue;
    }
    const cap = addDays(start, MAX_FLO_PERIOD_DAYS - 1);
    let end = date(cycle.period_end_date) ?? start;
    // Clip to today first: an ongoing period's end date can lie weeks ahead.
    end = end < start ? start : end > today ? today : end;
    if (end > cap) {
      reading.ambiguous++;
      end = cap;
    }
    const intensity = floIntensity(cycle.period_intensity);
    for (let day = start, i = 0; day <= end; day = addDays(day, 1), i++) {
      addDay(reading, day, FLO_FLOW[String(intensity[i])] ?? null);
    }
  }
}

// Every non-empty list but the ones read (Flo's notes, Mensinator's ovulations...) is a skipped kind.
function skipLists(data: Json, read: string[], reading: Reading) {
  for (const [kind, value] of Object.entries(data)) {
    if (!read.includes(kind) && Array.isArray(value) && value.length > 0) skip(reading, kind, value.length);
  }
}

// Mensinator's JSON export: one array of row objects per database table
// (periods, symptoms, symptom_date, ovulations, app_settings), every value a
// string and a null column left out. A periods row's date (YYYY-MM-DD) is a
// bleeding day. Its flow is a symptom (a symptoms row) logged on a date (a
// symptom_date row naming its symptom_id). Mensinator seeds three flow symptoms
// and finds them by name, as here; a renamed one keeps its id but no longer
// says its level, so it reads as a plain log. Flow on a day outside a period,
// and every other symptom, is skipped. Format read from MensinatorExportImport.kt,
// DatabaseUtils.kt and PeriodDatabaseHelper.kt at github.com/EmmaTellblom/Mensinator
// commit f79504fb. The file carries no version: it is told apart by its tables.
// A Map, so a symptom named "constructor" finds nothing.
const MENSINATOR_FLOW = new Map<unknown, LoggedFlow>([
  ["Heavy_Flow", "heavy"],
  ["Medium_Flow", "medium"],
  ["Light_Flow", "light"],
]);
function readMensinator(data: Json, reading: Reading) {
  const list = (key: string): unknown[] => (Array.isArray(data[key]) ? data[key] : []);
  const rows = (key: string) => list(key).filter(isObject);
  const flowById = new Map<string, LoggedFlow>();
  let flowSymptoms = 0;
  for (const symptom of rows("symptoms")) {
    const flow = MENSINATOR_FLOW.get(symptom.symptom_name);
    if (!flow) continue;
    flowById.set(String(symptom.id), flow);
    flowSymptoms++;
  }
  const periodDays = new Set(rows("periods").map((row) => row.date));
  const flows = new Map<unknown, LoggedFlow>();
  let flowDays = 0;
  for (const { symptom_date: day, symptom_id: id } of rows("symptom_date")) {
    const flow = flowById.get(String(id));
    if (!flow || !periodDays.has(day)) continue;
    flowDays++;
    const known = flows.get(day);
    if (known === undefined || rank(flow) > rank(known)) flows.set(day, flow);
  }
  for (const row of list("periods")) {
    if (isObject(row)) addDay(reading, row.date, flows.get(row.date) ?? null);
    else reading.ambiguous++;
  }
  // The flow symptoms read are not left out; every other row of their tables is.
  skipLists(data, ["periods", "symptoms", "symptom_date"], reading);
  const left = {
    symptoms: list("symptoms").length - flowSymptoms,
    symptom_date: list("symptom_date").length - flowDays,
  };
  for (const [kind, count] of Object.entries(left)) if (count > 0) skip(reading, kind, count);
}

// Read a JSON export by its shape; null when it is no export Tide knows.
function readJson(parsed: unknown, reading: Reading): OtherAppSource | null {
  if (Array.isArray(parsed)) {
    readClueMeasurements(parsed, reading);
    return "Clue";
  }
  if (isObject(parsed) && Array.isArray(parsed.data)) {
    readClueLegacy(parsed.data, reading);
    return "Clue";
  }
  if (isObject(parsed) && isObject(parsed.operationalData) && Array.isArray(parsed.operationalData.cycles)) {
    // Each cycle can fill up to MAX_FLO_PERIOD_DAYS: refuse before stepping through them.
    assertImportDayCount(parsed.operationalData.cycles.length * MAX_FLO_PERIOD_DAYS);
    readFloCycles(parsed.operationalData.cycles, reading);
    skipLists(parsed.operationalData, ["cycles"], reading);
    return "Flo";
  }
  if (isObject(parsed) && Array.isArray(parsed.periods) && Array.isArray(parsed.symptom_date)) {
    readMensinator(parsed, reading);
    return "Mensinator";
  }
  return null;
}

// RFC 4180 rows: quoted fields may hold commas, line breaks and doubled quotes.
// Rows end at a newline outside quotes, less one \r before it: drip leaves a
// bare \r in a cell unquoted. Null when a quote is still open at the end, as a
// cut-off file would read its remaining rows as one cell.
function csvRows(text: string): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      rows.push([...row, field.endsWith("\r") ? field.slice(0, -1) : field]);
      row = [];
      field = "";
    } else field += c;
  }
  if (quoted) return null;
  if (field || row.length > 0) rows.push([...row, field.endsWith("\r") ? field.slice(0, -1) : field]);
  return rows;
}

// A byte-order mark that a spreadsheet app may add on saving.
const BOM = /^\uFEFF/;

// drip's bleeding.value: 0 spotting, 1 light, 2 medium, 3 heavy.
const DRIP_FLOW: Record<string, LoggedFlow> = { 0: "spotting", 1: "light", 2: "medium", 3: "heavy" };

// drip's contraception answers (every sex.* column but solo and partner) are never read.
const isDripContraception = (column: string) =>
  column.startsWith("sex.") && column !== "sex.solo" && column !== "sex.partner";

// drip CSV export: one row per day, a column per dotted field of drip's day
// record (temperature.value, bleeding.exclude, mood.happy...), null as an empty
// cell. Format read from drip's export-to-csv.js and schemas/4.js at
// gitlab.com/bloodyhealth/drip commit 47f16569 (release 1.2611.27a).
// Excluded bleeding (bleeding.exclude true) is bleeding drip keeps out of its
// cycle maths: spotting is its Tide counterpart. Every other field group with
// something in it (false is drip's unticked box) is a skipped record of that kind.
function readDripCsv(text: string, reading: Reading): OtherAppSource | null {
  const [header = [], ...rows] = csvRows(text.replace(BOM, "")) ?? [];
  const date = header.indexOf("date");
  const value = header.indexOf("bleeding.value");
  if (date < 0 || value < 0) {
    return null;
  }
  const exclude = header.indexOf("bleeding.exclude");
  const others = header.flatMap((column, i) =>
    column.startsWith("bleeding.") || i === date || isDripContraception(column)
      ? []
      : [{ kind: column.split(".")[0] ?? column, i }],
  );
  for (const row of rows) {
    // A blank line holds nothing; a row whose cells do not line up with the header is unreadable.
    if (row.length === 1 && row[0] === "") continue;
    if (row.length !== header.length) {
      reading.ambiguous++;
      continue;
    }
    const flow = row[value] ?? "";
    if (flow) {
      addDay(reading, row[date], row[exclude]?.toLowerCase() === "true" ? "spotting" : (DRIP_FLOW[flow] ?? null));
    }
    for (const kind of new Set(
      others.filter(({ i }) => row[i] && row[i].toLowerCase() !== "false").map((other) => other.kind),
    )) {
      skip(reading, kind);
    }
  }
  return "drip";
}

// Readers for exports that are not JSON (CSV). Each returns its source, having
// filled the reading, or null for a file it does not recognise.
const TEXT_READERS: ((text: string, reading: Reading) => OtherAppSource | null)[] = [readDripCsv];

// Recognise the file by its shape and read its bleeding days. Returns null for
// anything that is not an export Tide reads, or one with no days in it, and
// throws (see assertImportDayCount) for one with more days than an import takes.
export function parseOtherAppExport(text: string, today: IsoDate): OtherAppImport | null {
  const reading: Reading = { today, days: {}, skipped: new Map(), ambiguous: 0 };
  let parsed: unknown;
  let source: OtherAppSource | null = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    for (const read of TEXT_READERS) {
      source = read(text, reading);
      if (source) break;
    }
  }
  source ??= parsed === undefined ? null : readJson(parsed, reading);
  if (!source) {
    return null;
  }

  assertImportDayCount(Object.keys(reading.days).length);
  const days = normalizeIntensityByDay(reading.days);
  const skipped = [...reading.skipped]
    .map(([kind, rows]) => ({ kind, rows }))
    .sort((a, b) => b.rows - a.rows || a.kind.localeCompare(b.kind));
  return Object.keys(days).length > 0 ? { source, days, skipped, ambiguous: reading.ambiguous } : null;
}
