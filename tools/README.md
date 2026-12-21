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
