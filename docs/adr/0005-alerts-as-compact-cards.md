# 0005: Alerts as compact cards with the family's logo

- **Status:** accepted
- **Date:** 2026-11-29

## Context

Alerts were one line of text with a colored dot (`🟠 *Codex weekly*: 92% used …`). In a busy space they read like any
other message, and the ones that matter (95%, the limit) didn't stand out. The wish was a Claude or OpenAI logo and
more visible formatting. What a Chat incoming webhook can do was tested in a test space on 2026-11-29:

- **No logo emoji.** Unicode has none, and Chat custom emoji "aren't supported in messages created as a webhook".
- **Plain text can't be colored**; card text can (`<font color>`, `<b>`).
- **No time in the reader's own zone.** Card `<time>` printed what it was given (ISO, epoch, with or without a zone)
  as is. A `dateTimePicker` showed the value in UTC, as an editable form field.
- **About 1 post a second.** Four posts back to back: the third got HTTP 429 `RESOURCE_EXHAUSTED`.

## Decision

- **One compact card per alert, with no text above it:** a single `decoratedText` row with the family's logo
  (`startIcon`), the window (`topLabel`), the status in bold (`text`) and the reset time (`bottomLabelText`):
  `Resets` **`Mon, Jan 7 · 11:00 PM EST`** `· in 16h 0m`. A bigger card with a header and a progress bar was tried and
  judged too big.
- **Color only what matters:** 80–90% orange, 95% and the limit red, a reset green. 10–70% and "now watching" keep
  Chat's text color.
- **The plain line goes in `fallbackText`**, which Chat shows where the card can't be, such as notifications. It's
  also what `DRY_RUN` prints.
- **Logos are the sites' own app icons**, `claude.ai/apple-touch-icon.png` and `openai.com/apple-icon.png`, loaded by
  Chat from there.
- **Times are in `TIME_ZONE`** with its short zone name (EST, or EDT in summer), plus how long until the reset, which
  is right in any zone.
- **Posts are 1.1 s apart, and a 429 is retried once** after 2 s.

## Alternatives considered

- **Custom emoji of the logos.** Not allowed for webhooks; would need a Chat app with user authentication.
- **A text line above the card.** Says everything twice.
- **Logo files in this repo.** Ours to control, but the repo is public and they're other companies' logos. Google's
  favicon service (`google.com/s2/favicons`) was the other option; the sites' icons are sharper.
- **A generic zone name (`ET`).** Chosen against: EST was asked for.

## Consequences

- If a site moves its icon, the card shows no logo but still posts.
- Alert text lives in three places: the card's parts, the `fallbackText` line, and the tests that pin both.
- A run with many alerts takes about a second per alert.
