import { readFileSync } from "node:fs";
import { join } from "node:path";

const env = process.env;

const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf-8")) as {
  version: string;
};

export const APP_NAME = "gchat-llm-usage";
export const APP_VERSION: string = pkg.version;
/** The commit the image was built from (CI passes it as a build arg); null in dev. */
export const APP_COMMIT: string | null = env.APP_COMMIT || null;

export const LOG_LEVEL = env.LOG_LEVEL ?? "info";

export const LLMGW_URL = (env.LLMGW_URL ?? "http://llmgw.llmgw.svc.cluster.local").replace(
  /\/$/,
  "",
);
/** The space's incoming webhook. A credential: anyone with it can post there (ADR 0004). */
export const GCHAT_WEBHOOK_URL = env.GCHAT_WEBHOOK_URL ?? "";
/** Print the messages instead of posting them. */
export const DRY_RUN = env.DRY_RUN === "1" || env.DRY_RUN === "true";
/** Which windows were last alerted on, so a run only posts what's new (ADR 0003). */
export const STATE_PATH = env.STATE_PATH ?? "/data/state.json";
/** Reset times in messages are shown in this zone. */
export const TIME_ZONE = env.TIME_ZONE ?? "America/New_York";
export const FETCH_TIMEOUT_MS = Number(env.FETCH_TIMEOUT_MS ?? 15000);

/** The llmgw families watched, by `provider` (llmgw's `owned_by`), with the name used in messages. */
export const PROVIDERS: Record<string, string> = {
  anthropic: "Claude",
  "openai-codex": "Codex",
};

/**
 * The logo on each alert card, a square PNG that Chat loads from its URL: by `provider|scope` for a
 * window that covers one model, else by provider. A family's is its site's own app icon. Claude
 * Fable's is that icon with an F badge, kept in this repo's `assets/` and loaded from GitHub. If
 * one moves, the card shows no logo but still posts (ADR 0005).
 */
export const LOGOS: Record<string, string> = {
  anthropic: "https://claude.ai/apple-touch-icon.png",
  "anthropic|Fable":
    "https://raw.githubusercontent.com/autumnfallenwang/gchat-llm-usage/main/assets/claude-fable.png",
  "openai-codex": "https://openai.com/apple-icon.png",
};

/** A pause between one run's posts, to keep under the webhook's rate limit (about 1 a second). */
export const POST_GAP_MS = 1100;
