# Workflows

All workflows live in `.github/workflows/` and declare explicit
`permissions`. The catalog workflows share
`concurrency: {group: catalog, cancel-in-progress: false}`, so catalog
merges and deploys never race.

## `process-inbox.yml`

- Trigger: `workflow_dispatch` only. The Worker dispatches it after a
  manifest or zip-mode upload; the payload carries nothing, and every run
  drains the whole inbox.
- `permissions: contents: write, pages: write, id-token: write`.
- Steps:
  1. checkout, setup-python 3.12;
  2. the `install-image-encoder` composite action (ImageMagick, for the
     cover conversion);
  3. `python build.py process --from-inbox --results-file inbox-results.json`
     with `GH_TOKEN: ${{ github.token }}` and `ADMIN_DISCORD_IDS` from the
     repository variable;
  4. the `commit-and-deploy` composite action;
  5. after the deploy, `python build.py announce --results
     inbox-results.json` with `if: always()` and `continue-on-error: true`.
     It reads the secrets `DISCORD_BOT_TOKEN` and `UPLOAD_RESULTS_SECRET` and
     the repository variables `FORUM_CHANNEL_ID`, `FORUM_TAG_IDS`, `SITE_URL`
     and `WORKER_URL` (`docs/build-pipeline.md`). Missing settings or a
     missing results file are no-ops.

## `rebuild.yml`

`workflow_dispatch`. Runs `python build.py rebuild`, then
`commit-and-deploy`. It converts no covers, so it does not install the
encoder.

## `seed-legacy.yml`

A one-off `workflow_dispatch` with required inputs `uid` and `username` (a
Discord account). Runs `python build.py process --from-dir legacy-assets
--as-uid … --as-username …`, which seeds the packages as that account, then
`commit-and-deploy`. It installs the encoder first, like `process-inbox.yml`.

## `deploy-site.yml`

Triggers on a push to `main` touching `site/**` or `mod-contract/tags.json`.
Checkout, setup-python, then the `deploy-site` action. Bot pushes made with
`GITHUB_TOKEN` do not trigger it, so there are no loops.

## `mods-message.yml`

`workflow_dispatch` with a `mode` choice. Runs
`worker/scripts/post-mods-message.mjs` with the secret `DISCORD_BOT_TOKEN`
and the variable `MODS_CHANNEL_ID`: `edit` updates the bot's current button
message in #mods in place (`--edit-current`; posts one when none is found),
`repost` posts a new one at the bottom and deletes the earlier ones
(`--replace`). Only the newest 100 messages of the channel are searched.
Not in the `catalog` concurrency group; it touches no catalog files.

## `refresh-downloads.yml`

Hourly (`cron: "17 * * * *"`) plus `workflow_dispatch`: checkout,
setup-python, then the `deploy-site` action, which regenerates
`downloads.json`.

Scheduled workflows on public repositories are disabled after 60 days without
repository activity; any upload or deploy refreshes the counts too.

## `.github/actions/commit-and-deploy`

- Commits the given path (`site/catalog.json`) **only if changed**, using a
  scoped `git status --porcelain` and `git add`. The scope matters: the
  runner leaves `__pycache__/` behind.
- A no-change run checks `site/` out of the latest `origin/main` instead, so
  it never deploys a checkout older than a commit a concurrent run pushed.
- Then runs the `deploy-site` action. The deploy happens in the same run
  because a commit pushed with `GITHUB_TOKEN` does not trigger other
  workflows.

## `.github/actions/install-image-encoder`

Starts `sudo apt-get update` and `sudo apt-get install -y imagemagick`
(with its recommended packages, which carry the WebP coder) in the
background and returns at once; it sets `COVER_ENCODER_STATUS` to a file
under `$RUNNER_TEMP/cover-encoder/`. When the install is done it checks
that `magick` (or `convert`) lists WebP and writes `ok` or `fail` there
(the install output is in `log` beside it). `covers.py` waits for that
file only when a cover needs encoding, so a run whose covers are already
final WebPs (or that has no covers) never waits for the install. Used by
every workflow that runs `build.py process` (`process-inbox.yml`,
`seed-legacy.yml`; `docs/build-pipeline.md`).

## `.github/actions/deploy-site`

The only deploy path. Needs a checkout, Python and `GH_TOKEN`.

1. Copies `mod-contract/tags.json` to `site/tags.json`.
2. `python build.py retitle`: the deployed `catalog.json` carries
   `site/config.json`'s title and description (not committed).
3. `python build.py downloads`: fresh `site/downloads.json`. A failure is a
   warning, never a blocked deploy; the page then hides the counts.
4. `actions/upload-pages-artifact@v4` (path `site`) and
   `actions/deploy-pages@v4`. A failed deploy is retried once after 15 s
   with a warning, because GitHub can briefly report no artifact right
   after the upload; the run fails only if the retry fails too.

The inline icon sprite in `site/index.html` is committed, not generated at
deploy time; `tests/test_site_icons.py` fails when it is stale.

## Pages

Source is **GitHub Actions**, not a branch. Custom-Actions deploys are not
subject to the 10-builds-per-hour limit of branch deploys.
