# 0005: Alerts as compact cards with the family's logo

- **Status:** accepted
- **Date:** 2026-11-29 (usage bar and the Claude Fable icon added 2026-12-17)

## Context

Alerts were one line of text with a colored dot (`🟠 *Codex weekly*: 92% used …`). In a busy space they read like any
other message, and the ones that matter (95%, the limit) didn't stand out. The wish was a Claude or OpenAI logo and
more visible formatting. What a Chat incoming webhook can do was tested in a test space on 2026-11-29:

- **No logo emoji.** Unicode has none, and Chat custom emoji "aren't supported in messages created as a webhook".
- **Plain text can't be colored**; card text can (`<font color>`, `<b>`).
- **No time in the reader's own zone.** Card `<time>` printed what it was given (ISO, epoch, with or without a zone)
  as is. A `dateTimePicker` showed the value in UTC, as an editable form field.
- **About 1 post a second.** Four posts back to back: the third got HTTP 429 `RESOURCE_EXHAUSTED`.

After two weeks of real alerts, two things were hard to read. `🟡 72% used · 28% left` put two percentages side by
side, and people mixed them up. `Claude weekly` and `Claude weekly (Fable)` had the same logo and differed only in a
small gray word at the end. Fixes for both were compared in the test space on 2026-12-17.

## Decision

- **One compact card per alert, with no text above it:** a single `decoratedText` row with the logo (`startIcon`), the
  window (`topLabel`), a usage bar and the status in bold (`text`) and the reset time (`bottomLabelText`):
  `Resets` **`Mon, Jan 7 · 11:00 PM EST`** `· in 16h 0m`. A bigger card with a header and a progress-bar widget was
  tried and judged too big.
- **A text bar of the share used, and only "used":** `███████░░░` **`72% used`**, no "left". Ten cells, one a tenth,
  rounded down, so 95% shows nine and only the limit is full. The used part is `█` in the alert's color; the rest is
  `░` (light shade) in gray, so it reads as an empty track in light and dark mode alike. Both are block characters of
  one width, so every bar is the same length.
- **Color shows how close the limit is:** the bar is yellow below 80%, orange at 80–90%, red at 95% and the limit, and
  green on a reset. The status text is colored from 80% up and on a reset; below that it keeps Chat's text color.
- **A window that covers one model names it next to the family:** `Claude Fable weekly`, not `Claude weekly (Fable)`.
- **The plain line goes in `fallbackText`**, which Chat shows where the card can't be, such as notifications. It keeps
  the colored dot (`🟡 Claude weekly: 72% used. Resets …`) and is also what `DRY_RUN` prints.
- **Logos are the sites' own app icons**, `claude.ai/apple-touch-icon.png` and `openai.com/apple-icon.png`, loaded by
  Chat from there. **Claude Fable has its own:** the Claude icon with a round F badge in the corner, in this repo's
  `assets/claude-fable.png` and loaded from `raw.githubusercontent.com`. `LOGOS` takes `provider|scope` before
  `provider`.
- **Times are in `TIME_ZONE`** with its short zone name (EST, or EDT in summer), plus how long until the reset, which
  is right in any zone.
- **Posts are 1.1 s apart, and a 429 is retried once** after 2 s.

## Alternatives considered

- **Custom emoji of the logos.** Not allowed for webhooks; would need a Chat app with user authentication.
- **A text line above the card.** Says everything twice.
- **Logo files in this repo.** Ours to control, but the repo is public and they're other companies' logos. Google's
  favicon service (`google.com/s2/favicons`) was the other option; the sites' icons are sharper. The one exception is
  the Fable icon: no site has one, so it has to live here.
- **`72% used · 28% left`.** The original line. Two percentages side by side were read as each other.
- **A solid gray track** (`███████` + gray `███`). Too strong: at 20% the gray part was most of the bar and looked
  filled. A `▱`-style bar, a thin `▁` track and no track at all were also tried; the `░` track was picked.
- **Telling Fable apart by text alone:** `Fable` in orange in the title, or an orange `FABLE` tag before the bar.
  Both work, but the logo is what's seen first.
- **A plain orange "F" tile as Fable's logo,** or one at the right end of the row (`endIcon`). It lost the Claude logo,
  or sat too far from it.
- **A generic zone name (`ET`).** Chosen against: EST was asked for.

## Consequences

- If a site moves its icon, the card shows no logo but still posts. The same goes for the Fable icon if the repo is
  made private or the file is moved; `assets/` isn't in the image, so it's only needed on GitHub's main branch.
- A new one-model window (another model, or a Codex one) gets the family's logo until it's given its own.
- Alert text lives in three places: the card's parts, the `fallbackText` line, and the tests that pin both.
- A run with many alerts takes about a second per alert.
