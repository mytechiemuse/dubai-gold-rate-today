# Rates robot — Dubai Gold Rate Today

`update-rates.mjs` keeps this site's numbers fresh **without anyone opening
the site or asking Muse**. It runs on GitHub's own servers (GitHub Actions),
so it works even when Muse is at its limit.

## What it updates (about 4× a day)

1. **Gold & silver snapshot** in `index.html` — PRIMARY source: the official
   Dubai Jewellery Group board published on dubaicityofgold.com (24K/22K/
   21K/18K/14K, server-rendered in that page's HTML). The exact board values
   are baked in, and they are the ONLY gold/silver rates the page ever
   shows: the visitor's browser deliberately does not re-price metals from
   the live spot market, because spot-derived estimates drift away from
   the board jewellers actually charge. If the board can't be fetched or
   parsed sanely, the robot falls back to the live spot price
   (api.gold-api.com, backup: fawazahmed0 dataset) converted at the USD/AED
   peg 3.6725 with the original premium/karat ratios. Silver always comes
   from spot. (Only the currency converter and the send-money section fetch
   live FX in the visitor's browser.)
2. **India compare rate** — the compare section's India entry is baked from
   the published Kochi jeweller board rate on goldpricesindia.com (per-gram
   24K/22K in INR, import duty & GST included — India's retail rate is not
   a spot conversion). It is cross-checked (10 g vs per-gram, 22K/24K
   purity ratio, page date) before baking; any failure keeps the previous
   values. The ticker's India 22K mentions are updated to match.
3. **Send-money comparison rates** (the `XRATES` block in `index.html`) —
   mid-market AED→INR/PKR/PHP/LKR from open.er-api.com, Aspora's published
   rates from aspora.com (INR & PHP pages), Wise's published rates from
   wise.com converter pages. If a source fails, the previous value is kept.
   Botim and Remitly publish no web rate (app-only), so the site shows no
   number for them — rates are never invented.

Safety: if the gold feed returns nonsense (or nothing), the script exits
with an error and leaves `index.html` completely untouched. It only commits
when something actually changed.

## Country pages + sitemap (added 2026-12-31)

The same run also regenerates the static country pages — `india/`,
`saudi-arabia/`, `pakistan/`, `uk/`, `usa/` — from
`tools/country-template.html`, using the same snapshot: India from the
Kochi board values, the others spot-derived at fresh mid-market FX and
labelled approximate on the page. Each page embeds a `wg-data` JSON block
(today's displayed 24K value + the previous recorded day's) that powers
its day-change chip. `sitemap.xml` is rewritten with today's `<lastmod>`.

**How the country pages get committed:** the installed workflow's commit
step only adds `index.html`, so when the robot runs on GitHub Actions it
commits and pushes the country pages + sitemap itself (guarded by
`GITHUB_ACTIONS`, fail-soft — a failure only logs a warning). Locally the
files are simply written and travel with the normal snapshot push. The
install file above now uses `git add -A` as a belt-and-braces fallback if
it is ever re-pasted; the currently installed workflow does not need
changing for the country pages to stay fresh.

## Gold Graph + price-history page (added 2026-12-31)

The homepage's **Gold Graph** section and the static page
`/gold-price-history/` share one baked data block (`GGDATA`): annual
average gold prices **1800–2025** (1800–1832 U.S. official price via
MeasuringWorth; 1833–1959 Timothy Green; 1960–2025 World Bank Pink Sheet,
via the DataHub gold-prices dataset) plus a **"Today"** point. The annual
series is history and never changes; the robot refreshes only the Today
point from the same spot snapshot (sanity-guarded), in both files, and the
history page is part of the robot's self-commit set on GitHub Actions.
The history page is hand-maintained — the robot does not regenerate it.

## The one manual step (owner only, once)

The Muse GitHub App is not allowed to create files under
`.github/workflows/`, so the workflow file must be pasted in by hand once —
it takes about a minute:

1. Open the repo on github.com: **mytechiemuse/dubai-gold-rate-today**
2. Click **Add file → Create new file**
3. File name: `.github/workflows/update-rates.yml`
4. Paste the contents of **`tools/workflow-to-install.yml`** (everything
   below its comment header) into the editor
5. Click **Commit changes**

After that the robot runs by itself about 4 times a day. To run it by hand:
repo → **Actions** tab → **Update gold and transfer rates** → **Run workflow**.
Each run that changes something appears as a commit named
"Auto-update: gold snapshot + transfer rates".
