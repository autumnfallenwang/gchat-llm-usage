// Posts to a Google Chat space through its incoming webhook.
// https://developers.google.com/workspace/chat/quickstart/webhooks

import type { Message, Tone } from "./rules.js";

/** Each tone's color: the used part of the bar, and the status text from 80% up (ADR 0005). */
const COLORS: Record<Tone, string> = {
  info: "#f9ab00",
  warn: "#e8710a",
  alert: "#d93025",
  ok: "#188038",
};
/** The unused part of the bar: a gray light shade, which reads as an empty track in light and dark mode. */
const TRACK_COLOR = "#80868b";
const BAR_CELLS = 10;

/** A webhook gets 429 if it posts again too soon after the last message (about 1 a second). */
const RATE_LIMIT_WAIT_MS = 2000;

/** Card text is a small subset of HTML, so our own text is escaped. */
function html(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * `███████░░░`: a cell a tenth, rounded down, so 95% isn't drawn full; only the limit is. Both parts
 * are block characters of one width, so the bar is always the same length.
 */
export function bar(used: number, tone: Tone): string {
  const full = used >= 100 ? BAR_CELLS : Math.max(0, Math.floor(used / (100 / BAR_CELLS)));
  const cells = (color: string, char: string, n: number) =>
    n > 0 ? `<font color="${color}">${char.repeat(n)}</font>` : "";
  return cells(COLORS[tone], "█", full) + cells(TRACK_COLOR, "░", BAR_CELLS - full);
}

/**
 * The webhook body: the alert as one compact card, with no text above it. `fallbackText` is the
 * plain line Chat shows where the card can't be, such as notifications (ADR 0005).
 */
export function body(message: Message): object {
  // Below 80% the status keeps Chat's own text color, so the alerts that matter stand out.
  const bold = `<b>${html(message.status)}</b>`;
  const status =
    message.tone === "info" ? bold : `<font color="${COLORS[message.tone]}">${bold}</font>`;
  const { lead, at, in: inTime } = message.reset;
  const reset = at
    ? `${html(lead)} <b>${html(at)}</b> · ${html(inTime ?? "")}`
    : "Reset time unknown";
  return {
    fallbackText: message.text,
    cardsV2: [
      {
        cardId: "alert",
        card: {
          sections: [
            {
              widgets: [
                {
                  decoratedText: {
                    ...(message.logo && {
                      startIcon: { iconUrl: message.logo.url, altText: message.logo.alt },
                    }),
                    topLabel: message.title,
                    text: `${bar(message.used, message.tone)} ${status}`,
                    bottomLabelText: { text: reset },
                    wrapText: true,
                  },
                },
              ],
            },
          ],
        },
      },
    ],
  };
}

/**
 * Posts a message as a new message in the space, never a reply in a thread (ADR 0003). The
 * webhook URL is used as it is, with its own `key` and `token`. A 429 is retried once, after a
 * pause; any other failure throws.
 */
export async function post(webhookUrl: string, message: Message, timeoutMs: number): Promise<void> {
  const send = () =>
    fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify(body(message)),
      signal: AbortSignal.timeout(timeoutMs),
    });
  let res = await send();
  if (res.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
    res = await send();
  }
  // The URL is a credential, so errors name the status and Google's reason, never the URL.
  if (!res.ok) {
    const reason = await errorReason(res);
    throw new Error(`Google Chat webhook: HTTP ${res.status}${reason ? ` (${reason})` : ""}`);
  }
}

/** `key=` and `token=` values blanked, in case an error message ever echoes the URL. */
export function redact(text: string): string {
  return text.replace(/\b(key|token)=[^&\s"']+/gi, "$1=…");
}

/** Google's `error.status` and `error.message` from a failed response, redacted and cut short. */
export async function errorReason(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { error?: { status?: unknown; message?: unknown } };
    const parts = [json.error?.status, json.error?.message].filter((p) => typeof p === "string");
    return redact(parts.join(": ")).slice(0, 300);
  } catch {
    return "";
  }
}
