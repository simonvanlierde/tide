// The backtest cohort and its participant split, shared by scripts/backtestPredictor.mjs and
// scripts/rangeBenchmark.mjs so both score the same predictions. Downloads the Utah Creighton
// Model dataset (CC BY-NC 3.0, not committed) and checks its hash.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const DATA_URL = "https://hive.utah.edu/records/3zhb1-48n69/files/CrMcyclelength_share.csv?download=1";
const DATA_SHA256 =
  // biome-ignore lint/security/noSecrets: a file checksum, not a secret
  "ad67a3eed731a038d6502a1eb42a9dcddf8f6c69a607a61b85f3798198043dac";
const BOM = /^\uFEFF/;
const LINE_BREAK = /\r?\n/;
const CACHE = new URL("../.cache/backtest/CrMcyclelength_share.csv", import.meta.url);

export function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function loadCsv() {
  let bytes;
  try {
    bytes = await readFile(CACHE);
  } catch {
    const response = await fetch(DATA_URL);
    if (!response.ok) {
      throw new Error(`download failed: HTTP ${response.status}`);
    }
    bytes = Buffer.from(await response.arrayBuffer());
    await mkdir(new URL(".", CACHE), { recursive: true });
    await writeFile(CACHE, bytes);
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  check(hash === DATA_SHA256, `dataset hash mismatch, delete ${CACHE.pathname}`);
  return bytes.toString("utf8").replace(BOM, "");
}

// Dates are m/d/yy; the cohorts span 1990-2013, so yy < 50 is 20yy.
function toIso(value) {
  const [month, day, year] = value.split("/").map(Number);
  const fullYear = year < 50 ? 2000 + year : 1900 + year;
  return `${fullYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// One array of cycles per unbroken stretch of a woman's record. The file skips
// cycle numbers in places (186 gaps); a gap would read as one very long cycle,
// so each stretch is backtested as its own history.
function parseStretches(csv) {
  const stretches = [];
  let previous;
  for (const line of csv.trim().split(LINE_BREAK).slice(1)) {
    const [id, , number, start, , length] = line.split(",");
    const cycle = {
      id,
      number: Number(number),
      start: toIso(start),
      length: length ? Number(length) : null,
    };
    if (previous?.id !== id || cycle.number !== previous.number + 1) {
      stretches.push([]);
    }
    stretches.at(-1).push(cycle);
    previous = cycle;
  }
  return stretches;
}

export async function loadStretches() {
  const stretches = parseStretches(await loadCsv());
  const women = new Set(stretches.map((s) => s[0].id)).size;
  check(women === 581 && stretches.flat().length === 3324, "unexpected row count");
  return stretches;
}

// A participant's separate stretches must never straddle the two groups.
export const isHoldout = (id) => createHash("sha256").update(id).digest()[0] < 51;

// Predictions per group, pinned so a change to the cohort or the split stops both scripts.
export const SPLIT_SIZES = { development: 2450, holdout: 694 };
