import { describe, expect, it } from "vitest";
import type { Family, Window } from "../src/limits.js";
import { bucketOf, decide, type Format, resetLine, type State } from "../src/rules.js";

const fmt: Format = {
  now: new Date("2030-01-07T12:00:00Z"),
  timeZone: "America/New_York",
  names: { anthropic: "Claude", "openai-codex": "Codex" },
  logos: {
    anthropic: "https://example.com/claude.png",
    "anthropic|Fable": "https://example.com/claude-fable.png",
    "openai-codex": "https://example.com/codex.png",
  },
};

const CLAUDE_RESET = "2030-01-10T10:00:00.075Z";
const CODEX_RESET = "2030-01-08T04:00:00.000Z";

function win(
  provider: string,
  scope: string,
  period: string,
  used: number,
  resetsAt: string | null,
): Window {
  return { key: `${provider}|${scope}|${period}`, provider, scope, period, used, resetsAt };
}

function families(
  claude: number,
  fable: number,
  codex: number,
  codexReset = CODEX_RESET,
): Family[] {
  return [
    {
      provider: "anthropic",
      known: true,
      windows: [
        win("anthropic", "all models", "weekly", claude, CLAUDE_RESET),
        win("anthropic", "Fable", "weekly", fable, CLAUDE_RESET),
      ],
    },
    {
      provider: "openai-codex",
      known: true,
      windows: [win("openai-codex", "all models", "weekly", codex, codexReset)],
    },
  ];
}

/** Each message's plain line. */
const texts = (r: { messages: { text: string }[] }) => r.messages.map((m) => m.text);

function stateAfter(...runs: Family[][]): State {
  let state: State | null = null;
  for (const run of runs) state = decide(state, run, fmt).next;
  if (!state) throw new Error("no state");
  return state;
}

describe("bucketOf", () => {
  it("is the highest threshold reached", () => {
    expect([0, 9.9, 10, 45, 94.9, 96, 99.9, 100].map(bucketOf)).toEqual([
      0, 0, 10, 40, 90, 95, 95, 100,
    ]);
  });
});

describe("decide", () => {
  it("posts nothing on the first run, only records each window's threshold", () => {
    const r = decide(null, families(45, 12.5, 85), fmt);
    expect(r.messages).toEqual([]);
    expect(r.next?.windows["openai-codex|all models|weekly"]?.bucket).toBe(80);
    expect(r.next?.windows["anthropic|Fable|weekly"]?.bucket).toBe(10);
    // The thresholds already passed aren't alerted on later either.
    expect(decide(r.next, families(45, 12.5, 86), fmt).messages).toEqual([]);
  });

  it("saves nothing on a first run with no data, so the next run is still the first", () => {
    const r = decide(null, [{ provider: "anthropic", known: false, windows: [] }], fmt);
    expect(r).toEqual({ messages: [], next: null });
  });

  it("posts nothing when no window crossed a threshold", () => {
    const state = stateAfter(families(45, 12.5, 85));
    expect(decide(state, families(48, 13, 88), fmt).messages).toEqual([]);
  });

  it("posts once per threshold crossed", () => {
    const state = stateAfter(families(45, 12.5, 85));
    const r = decide(state, families(45, 12.5, 92), fmt);
    expect(texts(r)).toEqual([
      "🟠 Codex weekly: 92% used. Resets Mon, Jan 7 · 11:00 PM EST (in 16h 0m).",
    ]);
    expect(decide(r.next, families(45, 12.5, 93), fmt).messages).toEqual([]);
  });

  it("names only the highest threshold when several were crossed between runs", () => {
    const state = stateAfter(families(45, 12.5, 85));
    expect(texts(decide(state, families(72, 12.5, 85), fmt))).toEqual([
      "🟡 Claude weekly: 72% used. Resets Thu, Jan 10 · 5:00 AM EST (in 2d 22h).",
    ]);
  });

  it("marks 95% red and 100% as the limit reached", () => {
    const state = stateAfter(families(45, 12.5, 85));
    expect(texts(decide(state, families(45, 12.5, 95.4), fmt))[0]).toMatch(
      /^🔴 Codex weekly: 95\.4% used\./,
    );
    expect(texts(decide(state, families(45, 12.5, 100), fmt))).toEqual([
      "⛔ Codex weekly: Limit reached · 100% used. Resets Mon, Jan 7 · 11:00 PM EST (in 16h 0m).",
    ]);
  });

  // With 99% as the top threshold, 99 → 100 used to post nothing.
  it("posts the limit reached after the 95% alert, and nothing in between", () => {
    const at95 = decide(stateAfter(families(45, 12.5, 85)), families(45, 12.5, 96), fmt).next;
    expect(decide(at95, families(45, 12.5, 99), fmt).messages).toEqual([]);
    expect(texts(decide(at95, families(45, 12.5, 100), fmt))[0]).toMatch(/^⛔ .*Limit reached/);
  });

  it("doesn't alert again when use dips below a threshold and comes back", () => {
    const state = stateAfter(
      families(45, 12.5, 85),
      families(45, 12.5, 92),
      families(45, 12.5, 88),
    );
    expect(state.windows["openai-codex|all models|weekly"]?.bucket).toBe(90);
    expect(decide(state, families(45, 12.5, 91), fmt).messages).toEqual([]);
  });

  it("posts a reset when the reset time moves on", () => {
    const state = stateAfter(families(45, 12.5, 96));
    const r = decide(state, families(45, 12.5, 0, "2030-01-15T04:00:00.000Z"), fmt);
    expect(texts(r)).toEqual([
      "🟢 Codex weekly: Reset · 0% used. Next reset Mon, Jan 14 · 11:00 PM EST (in 7d 16h).",
    ]);
    expect(r.next?.windows["openai-codex|all models|weekly"]?.bucket).toBe(0);
    // The new period alerts from 10% again.
    expect(
      texts(decide(r.next, families(45, 12.5, 11, "2030-01-15T04:00:00.000Z"), fmt))[0],
    ).toMatch(/^🟡 Codex weekly: 11% used/);
  });

  it("posts a reset when use drops sharply, even if the reset time didn't move", () => {
    const state = stateAfter(families(45, 12.5, 85));
    expect(texts(decide(state, families(45, 12.5, 2), fmt))[0]).toMatch(
      /^🟢 Codex weekly: Reset · 2% used/,
    );
  });

  it("isn't fooled by the reset time's sub-second jitter", () => {
    const state = stateAfter(families(45, 12.5, 85));
    const jittered = families(45, 12.5, 85).map((f) => ({
      ...f,
      windows: f.windows.map((w) => ({
        ...w,
        resetsAt: w.resetsAt?.replace(".075Z", ".993Z") ?? null,
      })),
    }));
    expect(decide(state, jittered, fmt).messages).toEqual([]);
  });

  it("leaves a family's state alone while llmgw has no data for it", () => {
    const state = stateAfter(families(45, 12.5, 85));
    const r = decide(
      state,
      [families(45, 12.5, 85)[0]!, { provider: "openai-codex", known: false, windows: [] }],
      fmt,
    );
    expect(r.messages).toEqual([]);
    expect(r.next?.windows["openai-codex|all models|weekly"]).toEqual(
      state.windows["openai-codex|all models|weekly"],
    );
  });

  it("announces a window that appears, and forgets one that's gone", () => {
    const state = stateAfter(families(45, 12.5, 85));
    const withFiveHour = families(45, 12.5, 85);
    withFiveHour[1]!.windows.push(
      win("openai-codex", "all models", "5h", 30, "2030-01-07T15:00:00Z"),
    );
    const added = decide(state, withFiveHour, fmt);
    expect(texts(added)).toEqual([
      "🆕 Codex 5-hour: Now watching · 30% used. Resets Mon, Jan 7 · 10:00 AM EST (in 3h 0m).",
    ]);
    const removed = decide(added.next, families(45, 12.5, 85), fmt);
    expect(removed.messages).toEqual([]);
    expect(Object.keys(removed.next?.windows ?? {})).not.toContain("openai-codex|all models|5h");
  });

  it("gives each alert its card: window, status, tone, reset time and logo", () => {
    const state = stateAfter(families(45, 12.5, 85));
    expect(decide(state, families(45, 12.5, 95.4), fmt).messages[0]).toEqual({
      text: "🔴 Codex weekly: 95.4% used. Resets Mon, Jan 7 · 11:00 PM EST (in 16h 0m).",
      title: "Codex weekly",
      status: "95.4% used",
      used: 95.4,
      tone: "alert",
      reset: { lead: "Resets", at: "Mon, Jan 7 · 11:00 PM EST", in: "in 16h 0m" },
      logo: { url: "https://example.com/codex.png", alt: "Codex" },
    });
  });

  it("names a one-model window's model next to the family, with that model's logo", () => {
    const state = stateAfter(families(45, 12.5, 85));
    const [m] = decide(state, families(45, 21, 85), fmt).messages;
    expect(m).toMatchObject({
      text: "🟡 Claude Fable weekly: 21% used. Resets Thu, Jan 10 · 5:00 AM EST (in 2d 22h).",
      title: "Claude Fable weekly",
      logo: { url: "https://example.com/claude-fable.png", alt: "Claude Fable" },
    });
    const [all] = decide(state, families(52, 12.5, 85), fmt).messages;
    expect(all).toMatchObject({
      title: "Claude weekly",
      logo: { url: "https://example.com/claude.png", alt: "Claude" },
    });
  });

  it("colors only the alerts that matter: 80% and up, the limit and a reset", () => {
    const state = stateAfter(families(45, 12.5, 75));
    const tone = (claude: number, fable: number, codex: number, codexReset?: string) =>
      decide(state, families(claude, fable, codex, codexReset), fmt).messages.map((m) => m.tone);
    expect(tone(52, 12.5, 75)).toEqual(["info"]);
    expect(tone(45, 12.5, 81)).toEqual(["warn"]);
    expect(tone(45, 12.5, 96)).toEqual(["alert"]);
    expect(tone(45, 12.5, 100)).toEqual(["alert"]);
    expect(tone(45, 12.5, 1, "2030-01-15T04:00:00.000Z")).toEqual(["ok"]);
  });

  it("shows reset times in the configured zone, EST in winter and EDT in summer", () => {
    expect(resetLine("Resets", "2030-07-08T03:00:00Z", fmt)).toEqual({
      lead: "Resets",
      at: "Sun, Jul 7 · 11:00 PM EDT",
      in: "in 181d 15h",
    });
  });

  it("says so when the reset time is unknown, and has no logo for a family without one", () => {
    const noReset = (codex: number): Family[] => [
      {
        provider: "openai-codex",
        known: true,
        windows: [win("openai-codex", "all models", "weekly", codex, null)],
      },
    ];
    const noLogos = { ...fmt, logos: {} };
    const state = decide(null, noReset(85), noLogos).next;
    const [m] = decide(state, noReset(92), noLogos).messages;
    expect(m?.text).toBe("🟠 Codex weekly: 92% used. Reset time unknown.");
    expect(m?.reset).toEqual({ lead: "Resets", at: null, in: null });
    expect(m?.logo).toBeNull();
  });
});
