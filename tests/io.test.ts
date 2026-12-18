import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bar, body, errorReason, post } from "../src/gchat.js";
import type { Message } from "../src/rules.js";
import { loadState, saveState } from "../src/state.js";

const alert: Message = {
  text: "🔴 Codex weekly: 95.4% used. Resets Mon, Jan 7 · 11:00 PM EST (in 16h 0m).",
  title: "Codex weekly",
  status: "95.4% used",
  used: 95.4,
  tone: "alert",
  reset: { lead: "Resets", at: "Mon, Jan 7 · 11:00 PM EST", in: "in 16h 0m" },
  logo: { url: "https://example.com/codex.png", alt: "Codex" },
};

describe("alert card", () => {
  it("is one compact card: logo, window, bar and status in color, reset time; the plain line as fallback", () => {
    expect(body(alert)).toEqual({
      fallbackText: alert.text,
      cardsV2: [
        {
          cardId: "alert",
          card: {
            sections: [
              {
                widgets: [
                  {
                    decoratedText: {
                      startIcon: { iconUrl: "https://example.com/codex.png", altText: "Codex" },
                      topLabel: "Codex weekly",
                      text:
                        '<font color="#d93025">█████████</font><font color="#80868b">░</font> ' +
                        '<font color="#d93025"><b>95.4% used</b></font>',
                      bottomLabelText: {
                        text: "Resets <b>Mon, Jan 7 · 11:00 PM EST</b> · in 16h 0m",
                      },
                      wrapText: true,
                    },
                  },
                ],
              },
            ],
          },
        },
      ],
    });
  });

  const decorated = (m: Message) =>
    (body(m) as { cardsV2: { card: { sections: { widgets: { decoratedText: unknown }[] }[] } }[] })
      .cardsV2[0]?.card.sections[0]?.widgets[0]?.decoratedText;

  it("leaves an info alert's status in Chat's own text color, and drops a missing logo", () => {
    const info: Message = { ...alert, status: "72% used", used: 72, tone: "info", logo: null };
    expect(decorated(info)).not.toHaveProperty("startIcon");
    expect(decorated(info)).toMatchObject({
      text: '<font color="#f9ab00">███████</font><font color="#80868b">░░░</font> <b>72% used</b>',
    });
  });

  it("draws a bar of ten cells, rounded down, full only at the limit", () => {
    const cells = (used: number) => bar(used, "info").replace(/<[^>]+>/g, "");
    expect(cells(0)).toBe("░░░░░░░░░░");
    expect(cells(9.9)).toBe("░░░░░░░░░░");
    expect(cells(10)).toBe("█░░░░░░░░░");
    expect(cells(95)).toBe("█████████░");
    expect(cells(99.9)).toBe("█████████░");
    expect(cells(100)).toBe("██████████");
    expect(cells(104)).toBe("██████████");
    expect(bar(100, "alert")).toBe('<font color="#d93025">██████████</font>');
    expect(bar(0, "ok")).toBe('<font color="#80868b">░░░░░░░░░░</font>');
  });

  it("escapes HTML and says when the reset time is unknown", () => {
    const odd: Message = {
      ...alert,
      status: "a <b> & c",
      reset: { lead: "Resets", at: null, in: null },
    };
    expect(decorated(odd)).toMatchObject({
      text: expect.stringMatching(/ <font color="#d93025"><b>a &lt;b&gt; &amp; c<\/b><\/font>$/),
      bottomLabelText: { text: "Reset time unknown" },
    });
  });
});

describe("Google Chat webhook", () => {
  const webhook = "https://chat.googleapis.com/v1/spaces/SPACE/messages?key=KEY&token=TOKEN";

  function stubFetch(...responses: Response[]) {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return responses.shift() ?? new Response("{}");
    });
    return calls;
  }

  const busy = () =>
    new Response(
      JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "slow down" } }),
      {
        status: 429,
      },
    );

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  // Replies in a window's thread hid the 80% alert under a day-old message (2026-11-25).
  it("posts a new message to the webhook as it is, never a reply in a thread", async () => {
    const calls = stubFetch(new Response("{}"));
    await post(webhook, alert, 1000);
    expect(calls).toEqual([{ url: webhook, body: body(alert) }]);
    expect(Object.keys(calls[0]?.body as object)).toEqual(["fallbackText", "cardsV2"]);
  });

  it("fails on a refused post, once, without retrying", async () => {
    const calls = stubFetch(
      new Response(JSON.stringify({ error: { status: "INVALID_ARGUMENT", message: "no" } }), {
        status: 400,
      }),
    );
    await expect(post(webhook, alert, 1000)).rejects.toThrow(
      "Google Chat webhook: HTTP 400 (INVALID_ARGUMENT: no)",
    );
    expect(calls).toHaveLength(1);
  });

  // Three posts a second apart or less got a 429 on the third (2026-11-29).
  it("retries a rate-limited post once, after a pause", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const calls = stubFetch(busy(), new Response("{}"));
    const sent = post(webhook, alert, 1000);
    await vi.advanceTimersByTimeAsync(2000);
    await sent;
    expect(calls).toHaveLength(2);
  });

  it("fails when the retry is rate-limited too", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const calls = stubFetch(busy(), busy());
    const sent = post(webhook, alert, 1000);
    const failed = expect(sent).rejects.toThrow("HTTP 429 (RESOURCE_EXHAUSTED: slow down)");
    await vi.advanceTimersByTimeAsync(2000);
    await failed;
    expect(calls).toHaveLength(2);
  });

  it("reports Google's reason for a failure, with any key or token blanked", async () => {
    const res = new Response(
      JSON.stringify({
        error: {
          code: 400,
          status: "INVALID_ARGUMENT",
          message: "Bad thing at ?key=KEY&token=TOKEN",
        },
      }),
      { status: 400 },
    );
    expect(await errorReason(res)).toBe("INVALID_ARGUMENT: Bad thing at ?key=…&token=…");
    expect(await errorReason(new Response("<html>", { status: 502 }))).toBe("");
  });
});

describe("state file", () => {
  it("round-trips, and is null before the first run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gchat-llm-usage-"));
    const path = join(dir, "sub", "state.json");
    expect(await loadState(path)).toBeNull();
    const state = {
      version: 1 as const,
      windows: { "anthropic|all models|weekly": { bucket: 40, used: 45, resets_at: null } },
    };
    await saveState(path, state);
    expect(await loadState(path)).toEqual(state);
    expect(JSON.parse(await readFile(path, "utf-8"))).toEqual(state);
  });

  it("refuses a file that isn't version 1 state, rather than starting over", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gchat-llm-usage-"));
    const path = join(dir, "state.json");
    await writeFile(path, '{"windows": {}}');
    await expect(loadState(path)).rejects.toThrow(/version 1/);
  });
});
