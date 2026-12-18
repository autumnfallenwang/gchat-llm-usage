// What to post, given the last run's state and llmgw's windows now. Pure: no I/O (ADR 0003).

import type { Family, Window } from "./limits.js";

/**
 * Alert when a window's use crosses one of these, upward. A reset is the "0%" alert. 95% is the
 * last warning with time left to act; 100% is the limit reached (ADR 0003).
 */
export const THRESHOLDS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100];

/** A drop this large in percent used is a reset, even if the reset time didn't move. */
const RESET_DROP = 10;
/**
 * The reset time moving forward by more than this is a reset. llmgw's reset times jitter by
 * fractions of a second between fetches (Claude's `…10:00:00.075Z`, then `…10:00:00.993Z`), so
 * they're never compared exactly.
 */
const RESET_MOVE_MS = 60 * 60 * 1000;

export interface WindowState {
  /** The highest threshold already alerted on in this window's current period (0: none). */
  bucket: number;
  used: number;
  resets_at: string | null;
}

export interface State {
  version: 1;
  /** By `Window.key`. */
  windows: Record<string, WindowState>;
}

/** How loud an alert is: picks the colors of the bar and the status on its card (ADR 0005). */
export type Tone = "info" | "warn" | "alert" | "ok";

/** When a window resets: `Resets` **`Tue, Jan 8 · 11:00 PM EST`** `· in 16h 0m`. */
export interface ResetLine {
  /** `Resets`, or `Next reset` after a reset. */
  lead: string;
  /** `Tue, Jan 8 · 11:00 PM EST`, in the configured zone; null when llmgw doesn't know. */
  at: string | null;
  /** `in 16h 0m`, or `now`; null when `at` is. */
  in: string | null;
}

/**
 * One alert, posted as a compact card: the logo, the window above, a bar of the share used and the
 * status in bold, the reset time below (ADR 0005). Each is a new message, never a reply (ADR 0003).
 */
export interface Message {
  /** The whole alert on one plain line, for notifications and anywhere the card can't show. */
  text: string;
  /** The window: `Codex weekly`, `Claude Fable weekly`. */
  title: string;
  /** `92% used`, `Limit reached · 100% used`. Only what's used: "left" too read as a second figure. */
  status: string;
  /** Share of the allowance used, 0–100, for the card's bar. */
  used: number;
  tone: Tone;
  reset: ResetLine;
  /** The window's logo (its model's, else its family's), if there is one. */
  logo: { url: string; alt: string } | null;
}

export interface Format {
  now: Date;
  timeZone: string;
  /** Display names by provider (`anthropic` → `Claude`). */
  names: Record<string, string>;
  /** Logo image URLs by `provider|scope` for one model's windows, else by provider. */
  logos: Record<string, string>;
}

export function bucketOf(used: number): number {
  let bucket = 0;
  for (const t of THRESHOLDS) if (used >= t) bucket = t;
  return bucket;
}

export function isReset(before: WindowState, now: Window): boolean {
  if (now.used + RESET_DROP <= before.used) return true;
  const a = before.resets_at ? Date.parse(before.resets_at) : Number.NaN;
  const b = now.resetsAt ? Date.parse(now.resetsAt) : Number.NaN;
  return Number.isFinite(a) && Number.isFinite(b) && b - a > RESET_MOVE_MS;
}

/**
 * The messages to post and the state to save. A first run posts nothing: it only records where
 * each window is, so thresholds already passed aren't alerted on. `next` is null when there's
 * nothing to save yet (a first run that found no data), so the next run still counts as the first.
 */
export function decide(
  prev: State | null,
  families: Family[],
  fmt: Format,
): { messages: Message[]; next: State | null } {
  const first = prev === null;
  const next: State = { version: 1, windows: { ...prev?.windows } };
  const messages: Message[] = [];

  for (const family of families) {
    // No current data: leave its state alone, so the next good run compares with the last one.
    if (!family.known) continue;
    for (const key of Object.keys(next.windows)) {
      if (key.startsWith(`${family.provider}|`) && !family.windows.some((w) => w.key === key)) {
        delete next.windows[key];
      }
    }
    for (const w of family.windows) {
      const before = prev?.windows[w.key];
      const after: WindowState = { bucket: bucketOf(w.used), used: w.used, resets_at: w.resetsAt };
      if (!before) {
        // A window not seen before is announced, except on the first run, which only records.
        if (!first) messages.push(newWindow(w, fmt));
      } else if (isReset(before, w)) messages.push(reset(w, fmt));
      else if (after.bucket > before.bucket) messages.push(crossed(w, after.bucket, fmt));
      // Use can dip a little without a reset; don't alert on the same threshold twice.
      else after.bucket = Math.max(after.bucket, before.bucket);
      next.windows[w.key] = after;
    }
  }

  if (first && Object.keys(next.windows).length === 0) return { messages: [], next: null };
  return { messages, next };
}

// ── Message content ─────────────────────────────────────────────────────────────

function name(w: Window, fmt: Format): string {
  return fmt.names[w.provider] ?? w.provider;
}

/** `Claude weekly`, or `Claude Fable weekly` for a window that covers one model. */
function label(w: Window, fmt: Format): string {
  const period = w.period === "5h" ? "5-hour" : w.period;
  return `${model(w, fmt)} ${period}`;
}

/** `Claude`, or `Claude Fable`: the model goes next to the family, where it's read first. */
function model(w: Window, fmt: Format): string {
  return w.scope === "all models" ? name(w, fmt) : `${name(w, fmt)} ${w.scope}`;
}

/** An alert for `w`: `mark` is the emoji the plain line starts with; the card has the bar instead. */
function message(
  w: Window,
  fmt: Format,
  mark: string,
  tone: Tone,
  status: string,
  lead: string,
): Message {
  const title = label(w, fmt);
  const reset = resetLine(lead, w.resetsAt, fmt);
  const url = fmt.logos[`${w.provider}|${w.scope}`] ?? fmt.logos[w.provider];
  return {
    text: `${mark} ${title}: ${status}. ${reset.at ? `${lead} ${reset.at} (${reset.in})` : "Reset time unknown"}.`,
    title,
    status,
    used: w.used,
    tone,
    reset,
    logo: url ? { url, alt: model(w, fmt) } : null,
  };
}

function pct(n: number): string {
  const r = Math.round(n * 10) / 10;
  return `${Number.isInteger(r) ? r : r.toFixed(1)}%`;
}

function relative(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins <= 0) return "now";
  if (mins < 60) return `in ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `in ${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `in ${days}d ${hours % 24}h` : `in ${days}d`;
}

/** One part of a date in the configured zone, with Intl's narrow no-break spaces made plain. */
function datePart(t: number, fmt: Format, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: fmt.timeZone, ...opts })
    .format(new Date(t))
    .replace(/\s/g, " ");
}

/**
 * `Tue, Jan 8 · 11:00 PM EST`, in the configured zone: Chat can't show a time in each reader's own
 * zone (ADR 0005). The zone's short name follows daylight saving (`EDT` in summer).
 */
export function resetLine(lead: string, resetsAt: string | null, fmt: Format): ResetLine {
  const t = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  if (!Number.isFinite(t)) return { lead, at: null, in: null };
  const day = datePart(t, fmt, { weekday: "short", month: "short", day: "numeric" });
  const time = datePart(t, fmt, {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  return { lead, at: `${day} · ${time}`, in: relative(t - fmt.now.getTime()) };
}

function crossed(w: Window, bucket: number, fmt: Format): Message {
  if (w.used >= 100) {
    return message(w, fmt, "⛔", "alert", `Limit reached · ${pct(w.used)} used`, "Resets");
  }
  // Below 80% the bar is yellow and the status keeps the text color: the alerts that matter stand out.
  const [mark, tone]: [string, Tone] =
    bucket >= 95 ? ["🔴", "alert"] : bucket >= 80 ? ["🟠", "warn"] : ["🟡", "info"];
  return message(w, fmt, mark, tone, `${pct(w.used)} used`, "Resets");
}

function reset(w: Window, fmt: Format): Message {
  return message(w, fmt, "🟢", "ok", `Reset · ${pct(w.used)} used`, "Next reset");
}

function newWindow(w: Window, fmt: Format): Message {
  return message(w, fmt, "🆕", "info", `Now watching · ${pct(w.used)} used`, "Resets");
}
