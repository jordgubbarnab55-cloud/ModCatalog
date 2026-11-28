# The web page (`site/`)

`site/index.html` is one self-contained page plus local ES modules: no build
step, no framework, no CDN, no external JS. At load it does
`fetch('catalog.json', {cache: 'no-store'})` same-origin, reads it with
`parseCatalog` and renders cards dynamically. There is **zero mod data in the
HTML**. The upload flow is in `docs/upload-flow.md`.

| File | Contents |
|---|---|
| `index.html` | Page, styles, icon sprite, boot code |
| `catalog-lib.js` | Pure helpers for cards and filters |
| `text.js` | Every user-visible string of the page (`TEXT`) |
| `text-lib.js` | `t`, `fmt`, `plural`, `applyText`: reading `text.js` |
| `modal.js` | Modal helper and motion |
| `upload-*.js`, `zip-lib.js`, `trailer.js` (read-only) | Upload flow (`docs/upload-flow.md`) |
| `config.json` | `{"title", "uploadUrl", ...}`, the deployer's settings |
| `catalog.json` | Generated; never edit |
| `tags.json` | Copied from `mod-contract/tags.json` at deploy time |
| `downloads.json` | Generated at deploy time (gitignored, optional); per-mod download counts |
| `upload.html` | Redirect to `index.html#upload` |
| `icons/*.svg` | Vendored `lucide-static` files |

## Wording (`text.js`)

All user-visible wording lives in `site/text.js`, one `export const TEXT`
grouped by area (`page`, `catalog`, `meta`, `details`, `modal`, `common`,
`notConfigured`, `login`, `check`, `token`, `choice`, `picker`, `package`,
`selection`, `zip`, `editor`, `send`, `errors`). A value is one string;
`
` starts a new line; `{name}` marks a value the code fills in; text that
differs by a count has one key per variant (`countOne`, `countOther`).
Not in it: the catalog title and description (`config.json`), mod data
(`catalog.json`), console output, the `✕` close glyphs, the byte and count
unit symbols (`KB`, `k`) and the `trailer.js` error details.

- **Scripts** call `t("group.key", { name: value })` (`text-lib.js`). `fmt`
  throws when a placeholder has no value, and `t` throws on an unknown key,
  so a typo fails loudly instead of rendering blank. `plural(count, base)`
  picks `base + "One"` for 1, else `base + "Other"`.
- **Static HTML** has no English in it. An element carries `data-text="key"`
  for its text, or `data-text-<attribute>="key"` for an attribute
  (`data-text-placeholder`, `data-text-aria-label`, `data-text-title`).
  `applyText(document)` fills them, including the `<title>`, as the first
  statement of the page's module script, then adds `text-ready` to `<html>`.
  Until then `html:not(.text-ready) body` is `visibility: hidden`, so the
  page never shows empty labels. Static elements take texts without
  placeholders.
- **Worker replies** are never shown verbatim. `statusMessage(status)` and
  the redeem and `/whoami` checks pick text by HTTP status
  (`errors.upload.<status>`, `errors.whoami.<status>`, `errors.redeem.<status>`
  and, for a 410, `errors.redeem.410.<reason>`), else `errors.serverError`
  (5xx) or `errors.unexpected`, both with the status code; a lost connection
  is `errors.network`.
- `worker/test/text.test.js` checks that every key used by `index.html` and
  the scripts exists, that each call passes the values its text needs, and
  that `index.html` holds no hard-coded visible text.

## Download and cover rules

- **The page never fetches package bytes at render time.** The download button
  is a plain `download` link, so the zip is fetched only on click. This is a
  hard requirement.
- Covers are plain `<img loading="lazy">` with **no** `crossorigin` attribute
  and no `fetch()` of release URLs (browser `fetch()` of release assets fails
  CORS; `<img src>` and `<a href>` work). A cover that fails to load is
  removed so the letter placeholder shows.
- `file` and `cover` are absolute release URLs; `new URL(url, base)` handles
  them.
- The per-mod download count comes from `downloads.json` (a same-origin
  file, generated at deploy time; `docs/build-pipeline.md`), fetched in
  parallel with `catalog.json` with `{cache: 'no-store'}`. The page never
  blocks card rendering on it, and a missing, failed or malformed file is
  silent: the map stays empty, the grid cards' chips hide, and the list
  cards' count text shows `0` (as does a count of 0). The counts are
  GitHub's raw asset
  counters, so the pipeline's own `rebuild` reads add one or two per mod
  and deleting an asset can lower a total.
- The `download` attribute is ignored cross-origin, but GitHub serves release
  assets as attachments, so downloads still start.

## Icons

Vendored `lucide-static` files in `site/icons/*.svg`, kept byte-identical to
the pack so a re-download re-syncs them. `<use>` of an external SVG file does
not render in Safari, so `scripts/sync-icons.py` generates a hidden inline
`<svg>` sprite in `index.html` (between the `icons:sprite:start` and
`icons:sprite:end` markers). Stroke attributes live on each `<symbol>`,
because the `display:none` sprite root is not in the `<use>` inheritance
chain. All icons reference the sprite as `<use href="#i-<n>">`. After changing
an icon file, rerun the script and commit both.

## Visual reference: ModManager's Browse tab

The page mirrors the app.

### Cards (`BrowseModCard`)

- Adonis dark palette: window `#2A2B34`, card `#32323F` / hover `#3D3D4C`,
  foreground `#F0F0F0` (75% secondary), accent `#206BD4` / hover `#3C81E2`.
- A 3:2 cover filling the card's height (120x80 in the 80 px card) over a
  letter placeholder (initial plus the catalog `accent`, else a colour
  hashed from the mod id).
- Three rows spread over the card's height: title (14 semibold) at the top;
  `author [• vVersion] [• [gameVersion]]` between (each segment only when
  non-empty, the app's `VersionMetaConverter`; same in the details view;
  lifted 3 px so it looks evenly spaced against the tag chips); a
  single-line tag row at the bottom (chips plus a `+N` overflow chip, re-fit
  on resize with the grid cards' `fitTagCutoff`), whose bottom edge lines up
  with the download button's. A mod without tags keeps the row's height with
  an invisible `.tag-spacer` chip, so cards do not jump. There is no
  description line on the card.
- A 68 px right column with a 44x56 solid-accent button (Lucide download,
  20 px) with the download count in short form beneath the icon (white at
  85%; `0` until `downloads.json` provides a count). On hover or focus the
  icon and count cross-fade to the file size: the value ceiled into binary
  units (e.g. 10 MB, 732 B), the number line above the unit line, with the
  grid cards' 160 ms opacity fade and no darkened panel. The card is at
  least 80 px high.
- Hovering or focusing a card (or its download link) fades the info column
  out under a dark blurred panel (`.lov`) that slides up 10 px over the cover
  and info column, not the button, and shows the description clamped to 3
  lines. The panel is `aria-hidden` and is not built for the upload editor's
  preview card. `OVERLAY_WITHOUT_DESCRIPTION` in `index.html` decides
  whether a mod without a description still gets the (empty) panel, on list
  and grid cards alike: `true` (the default) builds it, `false` leaves it
  out, so the list card's info column stays visible and the grid card's
  photo stays clear; the grid caption still turns into the Download button.
- 2 cards per row, 1 on narrow screens, catalog order.

### Details lightbox (`ModDetailsDialog`)

A card click (not the download button) opens a 240 px high panel (about
839 px wide): a cover at the cards' 3:2 ratio (about 357 px wide), wrapped
description, then a row of Tags chips with Downloads right-aligned (the
count, plus the latest version's when it differs; shown only once
`downloads.json` has an entry), and a row of File with Size right-aligned.
The title and author line are
vertically centred in the header. The ratio lives in the `--cover-ratio` and
`--cover-ratio-num` custom properties, which the cards and the panel share.
Esc, scrim click or ✕ closes it and returns focus to the card. Below 760 px
it stacks, with the cover at 3:2. It is a `modal.js` modal (`panelClass: "lbx"`), so it
opens and closes with the same animation as the upload modals.

### Modal motion (`modal.js` `MOTION`)

DialogHost.Avalonia 0.12.3's dialog animation, as the app's dialogs use:

- open: panel scale 0.8 to 1 and opacity 0 to 1, 300 ms SineEaseInOut;
- close: hold to 60% of the eased progress, then scale to 0.5 and opacity to 0;
- the scrim's background fades linearly over 300 ms.

A closing scrim becomes `scrim-out` (inert, no pointer events) until removed,
so `.scrim` only ever matches live modals. A step that replaces the previous
one (open the next, then close the old) swaps without replaying the
animation. No motion under `prefers-reduced-motion: reduce`.

### Header

The centred title is `site/config.json` `title`, else the catalog's `name`,
else `page.defaultTitle` (`catalogTitle`); it also sets the tab `<title>`. Below it:
the count line and the "Upload a mod" button. The catalog `description` is not
shown.

### Filter panel (`FilterBar` + `SearchBox`)

- Floating, bottom-centred, 50% of the window.
- Chips: `All` plus one per tag of `site/tags.json` (OR-combined; hidden when
  `tags.json` is missing).
- A search box matching name, author, description and tags. The query splits
  on whitespace and **every word** must appear in one of those
  (case-insensitive), so `uncool galaxy` finds `Galaxy Lockers` by
  `uncool_1234`.
- The header count reads `N of M shown` while a filter is active.
- Catalog tags are cleaned with `sanitizeTags` against the same vocabulary
  (unknown tags dropped, as the app does).

## `catalog-lib.js`

Holds every pure helper: `parseCatalog` (the lenient reader of
`mod-contract/catalog.md`, tested against the shared `catalog-cases.json`),
`sanitizeTags`, `formatBytes`, `singleLine`, `metaParts`,
`placeholder`/`accentFor` and `matches`, plus `parseDownloads` (the lenient
reader of `downloads.json`: never throws, keeps `total`/`latest` only as
non-negative integers) and `formatCount` (short count form: truncated, at
most one decimal, `k`/`M` units). The first set are ports of the app's
`CatalogParser`, `TagCatalog.Sanitize`, `ByteFormat`, `SingleLineConverter`,
`PlaceholderAccent` and `FilterViewModel.Matches`. `placeholder` takes the
name's first code point (not UTF-16 code unit) as the initial, so emoji and
other astral characters show whole. The placeholder colour
vectors in `worker/test/catalog-lib.test.js` are the ones recorded in the
app's `PlaceholderAccentTests`.

## Not mirrored (a static page cannot)

- The download state widget (spinner, check, Retry) and auto-install: the
  browser owns the download.
- `sha256` verification: release assets cannot be `fetch()`ed (CORS).
- The catalog source picker and Refresh: the page serves exactly one catalog.
- The per-mod download count: ModManager's Browse tab does not show one
  (nothing to mirror); the page shows its own, from `downloads.json`.
- The light theme: the app is dark-only.
