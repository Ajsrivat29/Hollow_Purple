/**
 * CSV in (the owner's door counter, register or review export) and CSV out.
 * Uploads are all-or-nothing: a bad line is reported by number and nothing is
 * saved. Customer ids are replaced with fingerprints before they are stored,
 * because they are often phone numbers or email addresses.
 */
import { createHmac } from "node:crypto";

import { HISTORY_DAYS, type UploadSource } from "../../analytics/types.ts";
import { cleanReviewText, type MetricRow } from "./rows.ts";
import { addDays, instantOf, isRealDay, todayIn } from "./time.ts";

export const MAX_IMPORT_ROWS = 20_000;

export class CsvError extends Error {}

/** Comma separated, with double quotes around fields that need them. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') field += input[++i];
      else quoted = false;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (quoted) throw new CsvError("A quote is opened and never closed.");
  if (field !== "" || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/** "2026-11-30 14:05", "2026-11-30", "11/30/2026 2:05 PM" (New Jersey time) or a full ISO time with a zone. */
export function parseTime(text: string): number | null {
  const value = text.trim();
  if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const at = Date.parse(value);
    return Number.isNaN(at) ? null : at;
  }
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(value);
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,? (\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?)?$/i.exec(value);
  const day = iso ? iso[1] : us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : null;
  if (!day || !isRealDay(day)) return null;
  const clock = iso ? [iso[2], iso[3]] : [us![4], us![5]];
  let hour = clock[0] === undefined ? 12 : Number(clock[0]);
  const minute = clock[1] === undefined ? 0 : Number(clock[1]);
  const half = us?.[6]?.toUpperCase();
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "PM" ? 12 : 0);
  }
  return hour > 23 || minute > 59 ? null : instantOf(day, hour, minute);
}

interface Columns {
  time: string[];
  value: string[];
  valueRequired: boolean;
}

const SHAPES: Record<UploadSource, Columns> = {
  foot_traffic: { time: ["timestamp", "time", "date"], value: ["visits", "count"], valueRequired: false },
  pos: { time: ["timestamp", "time", "date"], value: ["amount", "total"], valueRequired: true },
  reviews: { time: ["date", "timestamp", "time"], value: ["rating", "stars"], valueRequired: true },
};

export function importCsv(source: UploadSource, csv: string, opts: { businessId: string; secret: string; now: number }): { rows: MetricRow[]; skipped: number } {
  const [header, ...lines] = parseCsv(csv);
  if (!header) throw new CsvError("That file is empty.");
  const names = header.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const column = (wanted: string[]) => names.findIndex((n) => wanted.includes(n));
  const shape = SHAPES[source];
  const at = column(shape.time);
  const valueAt = column(shape.value);
  if (at < 0 || (shape.valueRequired && valueAt < 0)) {
    throw new CsvError(`The first line needs a column named ${shape.time[0]}${shape.valueRequired ? ` and one named ${shape.value[0]}` : ""}.`);
  }
  const customerAt = column(["customer_id", "customer"]);
  const textAt = column(["text", "review", "comment"]);
  if (lines.length > MAX_IMPORT_ROWS) throw new CsvError(`That file has more than ${MAX_IMPORT_ROWS.toLocaleString("en-US")} rows. Upload a shorter period.`);

  const oldest = instantOf(addDays(todayIn(opts.now), -(HISTORY_DAYS - 1)), 0);
  const rows: MetricRow[] = [];
  let skipped = 0;
  lines.forEach((fields, i) => {
    const fail = (problem: string): never => {
      throw new CsvError(`Line ${i + 2}: ${problem}`);
    };
    const ts = parseTime(fields[at] ?? "") ?? fail("the date or time can’t be read. Use 2026-11-30 14:05.");
    const raw = valueAt < 0 ? "" : (fields[valueAt] ?? "").trim().replace(/^\$/, "").replace(/,/g, "");
    const value = raw === "" && !shape.valueRequired ? 1 : /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
    if (source === "reviews" && !(Number.isInteger(value) && value >= 1 && value <= 5)) fail("the rating must be a whole number from 1 to 5.");
    if (source === "foot_traffic" && !(Number.isInteger(value) && value <= 10_000)) fail("visits must be a whole number up to 10,000.");
    if (source === "pos" && !(value <= 100_000)) fail("the amount must be a number up to 100,000.");
    if (ts < oldest || ts > opts.now) {
      skipped++;
      return;
    }
    const customer = customerAt < 0 ? "" : (fields[customerAt] ?? "").trim();
    const text = textAt < 0 ? "" : cleanReviewText(fields[textAt] ?? "");
    const base = { business_id: opts.businessId, ts, value, origin: "upload" as const };
    const who = customer ? createHmac("sha256", opts.secret).update(`customer|${opts.businessId}|${customer}`).digest("hex").slice(0, 16) : undefined;
    if (source === "reviews") rows.push({ ...base, source, metric: "review", ...(text ? { text } : {}) });
    else rows.push({ ...base, source, metric: source === "pos" ? "sale" : "visit", ...(who ? { who } : {}) });
  });
  if (rows.length === 0) throw new CsvError(`There are no rows from the last ${HISTORY_DAYS} days in that file.`);
  return { rows, skipped };
}

/** One spreadsheet cell. Text that a spreadsheet would run as a formula gets a leading apostrophe. */
export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const toCsv = (rows: (string | number | null)[][]) => `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
