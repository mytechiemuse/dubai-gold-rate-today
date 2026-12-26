#!/usr/bin/env node
/**
 * update-rates.mjs — Dubai Gold Rate Today website auto-updater ("the robot").
 *
 * What it does (about 4x a day from GitHub Actions, see tools/README.md):
 *   1. GOLD SNAPSHOT — PRIMARY SOURCE: the official Dubai Jewellery Group
 *      board published on dubaicityofgold.com (its homepage server-renders
 *      the board rates 24K/22K/21K/18K/14K in plain HTML). Those exact board
 *      values are baked into the snapshot in index.html (the `var SNAP={...}`
 *      block, the page title / meta / visible dates). The page shows ONLY
 *      this snapshot for gold and silver — the visitor's browser does not
 *      re-price metals from the live spot market, because spot-derived
 *      estimates drift away from the board jewellers actually charge.
 *      SNAP.spot24/spot22 (the current spot-derived raw values) are kept
 *      solely as the compare section's world-spot reference values.
 *      The same board values are ALSO rewritten into every seeded rate
 *      printed in the static HTML — the hero strip and big price cards
 *      (data-live elements), the Jewellery Calculator karat <option>s,
 *      the ticker lines, the calculator's RATES table and the location
 *      mode's DUBAI22/DUBAI24/DUBAIK fallbacks — because search engines
 *      and no-JS views read those literals before any script runs
 *      (they were found stale on 2026-12-26, still showing the previous
 *      day's board while SNAP was current). This robot owns every rate
 *      in the page; no printed Dubai rate may come from anywhere else.
 *      FALLBACK: if the DJG page cannot be fetched or parsed sanely, the
 *      previous method is used — live international spot
 *      (api.gold-api.com; backup: the fawazahmed0 currency dataset) at the
 *      fixed USD/AED peg 3.6725 with the original premium/karat ratios.
 *      Silver always comes from spot (the DJG board does not list silver).
 *   2. INDIA COMPARE RATE — the compare section's India entry is baked
 *      from the published Kochi jeweller board rate on goldpricesindia.com
 *      (per-gram 24K/22K in INR, duty & GST included — India's retail rate
 *      is NOT a spot conversion). Malabar's own site is not readable by
 *      plain fetch (JS app / 404), and IBJA's published karat ladder fails
 *      the purity-ratio sanity check, so neither is used. Any fetch or
 *      sanity failure keeps the previous baked India values — nothing is
 *      ever invented. The two ticker mentions of the India 22K rate are
 *      kept in step with the same value. The same published values are
 *      also carried in the SNAP block as in24/in22, which the page's
 *      location mode reads for its India view (refreshed and carried
 *      forward under the same sanity rules).
 *   3. MID-MARKET FX — refreshes the `XRATES.mid` rates (FloatRates AED
 *      daily file first — it refreshes intraday; open.er-api.com fallback)
 *      used by the hero currency strip (AED 1 in INR/PKR/PHP/LKR).
 *      (The "Send Money Home" comparison section was removed by the owner
 *      on 21 Dec 2026: Botim publishes no rates and the provider figures
 *      were not trusted. This robot no longer fetches Wise pages or bakes
 *      provider rates; any legacy `wise`/`aspora` keys in the XRATES block
 *      are deleted. The currency converter in the visitor's browser fetches
 *      the same mid-market source live.)
 *   4. PRICE HISTORY — bakes the `HIST` block behind the Price Chart tab:
 *      gold (XAU) and silver (XAG) spot prices in AED per gram for a set of
 *      past dates (today, 1w, 2w, 3w, 1M, 2M, 3M, 4.5M, 6M, 9M, 1Y ago),
 *      read from the DATED snapshots of the same fawazahmed0 currency
 *      dataset this robot already uses as a spot fallback
 *      (cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@<date>/.../xau.json,
 *      whose `aed` field is AED per troy ounce). Fail-soft: any problem
 *      keeps the previously baked series — nothing is ever invented.
 *
 * Safety:
 *   - On ANY hard error (no spot price at all, unparsable page, computed
 *     rate wildly different from the current one) it prints a clear
 *     message and exits non-zero WITHOUT modifying index.html.
 *   - The file is written only when something actually changed.
 *
 * Environment:
 *   INDEX_HTML_PATH   Override the index.html location (tests only).
 *                     Default: ../index.html relative to this script.
 *
 * No external dependencies — Node 18+ built-in fetch only.
 */

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = process.env.INDEX_HTML_PATH || path.join(REPO_ROOT, 'index.html');

const TROY = 31.1034768, PEG = 3.6725;
/* Premium / karat ratios of the original 20 Dec 2026 DJG snapshot — constants. */
const PREM = 440.75 / 431.88;
const R22 = 408.25 / 440.75, R21 = 391.50 / 440.75, R18 = 335.50 / 440.75;
const RS22 = 395.61 / 431.88;
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; DubaiGoldRateRobot/1.0; +https://mytechiemuse.github.io/dubai-gold-rate-today/)' };

function fail(msg) { console.error('ERROR: ' + msg); process.exit(1); }
function q25(v) { return Math.round(v * 4) / 4; }
function r2(v) { return Math.round(v * 100) / 100; }
function f2(v) { return v.toFixed(2); }

async function fetchText(url, ms = 25000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: UA, signal: ctl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
async function fetchJSON(url, ms = 25000) { return JSON.parse(await fetchText(url, ms)); }

async function spot(sym) {
  try {
    const j = await fetchJSON('https://api.gold-api.com/price/' + sym);
    const v = parseFloat(j && j.price);
    if (v > 0) return v;
    throw new Error('bad price');
  } catch (e) {
    const key = sym.toLowerCase();
    for (const u of [
      'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/' + key + '.json',
      'https://latest.currency-api.pages.dev/v1/currencies/' + key + '.json']) {
      try {
        const j = await fetchJSON(u);
        const v = parseFloat(j && j[key] && j[key].usd);
        if (v > 0) return v;
      } catch (_) { /* try next mirror */ }
    }
    return null;
  }
}

/* DJG board: dubaicityofgold.com server-renders the official Dubai
   Jewellery Group retail board in plain HTML, e.g.
   <span class="djg-ratecard__karat">22K</span> ... <strong data-rate="409.50">
   Returns {k24,k22,k21,k18,k14,updated} or null on any problem. */
async function fetchDJG() {
  try {
    const h = await fetchText('https://dubaicityofgold.com/');
    const rates = {};
    const re = /djg-ratecard__karat">(\d+K)<\/span>[\s\S]{0,700}?<strong data-rate="([\d.]+)">/g;
    let m;
    while ((m = re.exec(h)) !== null) { if (!(m[1] in rates)) rates[m[1]] = parseFloat(m[2]); }
    for (const k of ['24K', '22K', '21K', '18K', '14K']) {
      if (!(rates[k] > 100 && rates[k] < 1000)) return null;
    }
    if (!(rates['24K'] > rates['22K'] && rates['22K'] > rates['21K'] &&
          rates['21K'] > rates['18K'] && rates['18K'] > rates['14K'])) return null;
    const ratio = (a, b) => rates[a] / rates[b];
    if (ratio('22K', '24K') < 0.90 || ratio('22K', '24K') > 0.93) return null;
    if (ratio('21K', '24K') < 0.87 || ratio('21K', '24K') > 0.90) return null;
    if (ratio('18K', '24K') < 0.74 || ratio('18K', '24K') > 0.77) return null;
    if (ratio('14K', '24K') < 0.57 || ratio('14K', '24K') > 0.61) return null;
    const um = h.match(/djg-ratecard__updated"><i><\/i>([^<]+)</);
    return { k24: rates['24K'], k22: rates['22K'], k21: rates['21K'], k18: rates['18K'], k14: rates['14K'], updated: um ? um[1].trim() : '' };
  } catch (e) { return null; }
}

/* India compare rate: goldpricesindia.com's Kochi page server-renders the
   Kerala jeweller board rate in its meta description, e.g.
   "Gold price in Kochi today (21 Dec 2026): 24K is ₹1,26,310 &amp; 22K is
   ₹1,15,790 per 10g (₹12,631/g); ..." — per-gram values, duty & GST incl.
   Returns {r24, r22, date} (INR per gram) or null on any problem. The
   10 g / per-gram cross-check and the 22K/24K purity-ratio check keep a
   garbled or stale page from ever being baked. */
async function fetchIndia() {
  try {
    const h = await fetchText('https://www.goldpricesindia.com/cities/kochi/');
    const m = h.match(/24K is \u20B9([\d,]+) &amp; 22K is \u20B9([\d,]+) per 10g \(\u20B9([\d,]+)\/g\)/);
    if (!m) return null;
    const num = (s) => parseFloat(s.replace(/,/g, ''));
    const per10_24 = num(m[1]), per10_22 = num(m[2]), g24 = num(m[3]);
    const g22 = per10_22 / 10;
    if (!(g24 > 5000 && g24 < 30000)) return null;
    if (Math.abs(g24 * 10 - per10_24) > 20) return null;
    const ratio = g22 / g24;
    if (ratio < 0.90 || ratio > 0.93) return null;
    const dm = h.match(/Gold price in Kochi today \((\d{1,2} [A-Z][a-z]{2} \d{4})\)/);
    if (!dm) return null;
    /* freshness: the page's stated date must be within 3 days of today (IST) */
    const istToday = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date());
    const dayMs = 86400000;
    const pd = (s) => { const d = new Date(s + ' UTC'); return isNaN(d) ? null : Math.floor(d.getTime() / dayMs); };
    const a = pd(dm[1]), b = pd(istToday);
    if (a === null || b === null || Math.abs(b - a) > 3) return null;
    return { r24: g24, r22: g22, date: dm[1] };
  } catch (e) { return null; }
}

function dubaiDates() {
  const now = new Date();
  const fmt = (opts) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', ...opts }).format(now);
  return {
    long: fmt({ day: 'numeric', month: 'long', year: 'numeric' }),          // 21 December 2026
    short: fmt({ day: 'numeric', month: 'short', year: 'numeric' }),        // 21 Dec 2026
    full: fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) // Sunday, 21 December 2026
  };
}

async function main() {
  let html;
  try { html = await readFile(INDEX, 'utf8'); }
  catch (e) { fail('cannot read index.html: ' + e.message); }

  const snapM = html.match(/var SNAP=\{([^}]*)\};/);
  if (!snapM) fail('SNAP block not found in index.html — page structure changed, refusing to guess.');
  const curK24 = parseFloat((snapM[1].match(/k24:([\d.]+)/) || [])[1]);
  if (!(curK24 > 0)) fail('cannot parse current SNAP.k24.');

  /* ---- 1) gold: DJG board first, spot-derived fallback ---- */
  const xau = await spot('XAU');
  const xag = await spot('XAG');
  const djg = await fetchDJG();
  const indEarly = await fetchIndia();
  const oldK14 = parseFloat((snapM[1].match(/k14:([\d.]+)/) || [])[1]) || null;
  const oldSpot24 = parseFloat((snapM[1].match(/spot24:([\d.]+)/) || [])[1]) || null;
  const saneVsCurrent = (v) => v > 0 && Math.abs(v - curK24) / curK24 <= 0.25;
  let k24, k22, k21, k18, k14, spot24, spot22, src;
  if (djg && saneVsCurrent(djg.k24)) {
    /* Board values are used exactly as published. spot24 stores the current
       spot-derived raw 24K, kept only as the compare section's world-spot
       reference (the page never re-prices gold in the browser). */
    k24 = djg.k24; k22 = djg.k22; k21 = djg.k21; k18 = djg.k18; k14 = djg.k14;
    if (xau && xau >= 1000 && xau <= 10000) spot24 = r2(xau / TROY * PEG);
    else if (oldSpot24) spot24 = oldSpot24;
    else spot24 = r2(k24 / PREM);
    spot22 = r2(spot24 * (k22 / k24));
    src = 'Dubai Jewellery Group board via dubaicityofgold.com' + (djg.updated ? ' ("' + djg.updated + '")' : '');
  } else {
    if (djg) console.error('WARN: DJG board parsed but failed the sanity check — falling back to spot-derived rates.');
    if (!xau) fail('could not fetch a gold spot price from any source and no usable DJG board — leaving index.html untouched.');
    if (xau < 1000 || xau > 10000) fail('gold spot out of sane range: ' + xau);
    const spotAED = xau / TROY * PEG;
    k24 = q25(spotAED * PREM);
    if (!saneVsCurrent(k24)) {
      fail(`computed 24K ${k24} differs from current ${curK24} by >25% — refusing to publish (possible bad feed).`);
    }
    k22 = q25(k24 * R22); k21 = q25(k24 * R21); k18 = q25(k24 * R18);
    k14 = oldK14 ? q25(k24 * (oldK14 / curK24)) : q25(k24 * (262.50 / 442.25));
    spot24 = r2(spotAED); spot22 = r2(spotAED * RS22);
    src = 'spot-derived fallback (DJG board unavailable)';
  }
  let sv = null, sv925 = null;
  if (xag && xag > 5 && xag < 150) { sv = r2(xag / TROY * PEG); sv925 = r2(sv * 0.925); }
  const oldSv = snapM[1].match(/sv:([\d.]+)/), oldSv925 = snapM[1].match(/sv925:([\d.]+)/);
  if (sv === null) { sv = parseFloat(oldSv[1]); sv925 = parseFloat(oldSv925[1]); }

  const D = dubaiDates();
  /* Previous-board carry for the day-change indicator: pk* holds the last
     board of the PREVIOUS Dubai day. It rolls forward only when the date
     changes (or on first ever run, seeded from the board currently in the
     file), so the indicator compares today's board against yesterday's
     closing board all day long. Nothing is invented: with no previous
     board on record the values equal today's and the page hides the
     indicator (zero change). */
  const fileBoard = { k24: curK24,
    k22: parseFloat((snapM[1].match(/k22:([\d.]+)/) || [])[1]),
    k21: parseFloat((snapM[1].match(/k21:([\d.]+)/) || [])[1]),
    k18: parseFloat((snapM[1].match(/k18:([\d.]+)/) || [])[1]),
    k14: parseFloat((snapM[1].match(/k14:([\d.]+)/) || [])[1]),
    sv: parseFloat(oldSv[1]) };
  let pk = null, pdate = (snapM[1].match(/pdate:'([^']*)'/) || [])[1] || null;
  const oldPk24 = parseFloat((snapM[1].match(/pk24:([\d.]+)/) || [])[1]);
  if (pdate && oldPk24 > 0) {
    pk = { k24: oldPk24,
      k22: parseFloat((snapM[1].match(/pk22:([\d.]+)/) || [])[1]),
      k21: parseFloat((snapM[1].match(/pk21:([\d.]+)/) || [])[1]),
      k18: parseFloat((snapM[1].match(/pk18:([\d.]+)/) || [])[1]),
      k14: parseFloat((snapM[1].match(/pk14:([\d.]+)/) || [])[1]),
      sv: parseFloat((snapM[1].match(/psv:([\d.]+)/) || [])[1]) };
  }
  if (!pk || pdate !== D.short) { pk = fileBoard; pdate = D.short; }
  /* India published rate (Kochi jeweller board) carried in SNAP as
     in24/in22 for the page's location mode: refreshed when the fetch is
     sane against the previously published value, otherwise the previous
     values are carried forward untouched — never invented. */
  let in24 = parseFloat((snapM[1].match(/in24:([\d.]+)/) || [])[1]) || 0;
  let in22 = parseFloat((snapM[1].match(/in22:([\d.]+)/) || [])[1]) || 0;
  if (indEarly && indEarly.r24 > 0 && indEarly.r22 > 0) {
    if (!in24 || Math.abs(indEarly.r24 - in24) / in24 <= 0.25) { in24 = indEarly.r24; in22 = indEarly.r22; }
    else console.error('WARN: India published rate moved >25% vs SNAP — keeping previous in24/in22.');
  }
  const inFields = (in24 > 0 && in22 > 0) ? `,in24:${in24},in22:${in22}` : '';
  const newSnap = `var SNAP={k24:${f2(k24)},k22:${f2(k22)},k21:${f2(k21)},k18:${f2(k18)},k14:${f2(k14)},sv:${f2(sv)},sv925:${f2(sv925)},spot24:${f2(spot24)},spot22:${f2(spot22)}${inFields},pk24:${f2(pk.k24)},pk22:${f2(pk.k22)},pk21:${f2(pk.k21)},pk18:${f2(pk.k18)},pk14:${f2(pk.k14)},psv:${f2(pk.sv)},pdate:'${pdate}'};`;

  let out = html;
  const rep = (re, to, what) => {
    if (!re.test(out)) fail('pattern not found for ' + what + ' — page structure changed, refusing to guess.');
    out = out.replace(re, to);
  };
  rep(/var SNAP=\{[^}]*\};/, newSnap, 'SNAP block');
  rep(/window\.GR_LABEL='today, \d{1,2} [A-Z][a-z]{2} \d{4}';(window\.GR_TS=\d+;)?/, `window.GR_LABEL='today, ${D.short}';window.GR_TS=${Date.now()};`, 'GR_LABEL + GR_TS');
  rep(/<title>[\s\S]*?<\/title>/, `<title>Dubai Gold Rate Today \u2014 24K AED ${f2(k24)}/g (${D.short})</title>`, 'title');
  rep(/<meta name="description" content="[^"]*">/,
    `<meta name="description" content="Dubai gold rate today (${D.short}): 24K AED ${f2(k24)}/g, 22K AED ${f2(k22)}/g, silver AED ${f2(sv)}/g. Compare in 158 countries, making-charge calculator & converter.">`, 'meta description');
  rep(/<meta property="og:title" content="[^"]*">/,
    `<meta property="og:title" content="Dubai Gold Rate Today \u2014 22K AED ${f2(k22)}/g">`, 'og:title');
  /* The hero rateNote paragraph was removed by the owner, so this
     replacement is OPTIONAL: applied only if the text ever returns. */
  if (/snapshot of \d{1,2} \w+ \d{4}/.test(out)) out = out.replace(/snapshot of \d{1,2} \w+ \d{4}/, 'snapshot of ' + D.long);
  rep(/(<span id="pillDate">)[^<]*<\/span>/, '$1' + D.full + '</span>', 'pillDate');
  /* The hero "Updated" line lived in the right-hand live panel, which the
     hero restructure removed, so this replacement is OPTIONAL. */
  if (/(<span id="lpUpdated">)Updated:[^<]*<[/]span>/.test(out)) {
    out = out.replace(/(<span id="lpUpdated">)Updated:[^<]*<[/]span>/, '$1Updated: ' + D.short + (src.startsWith('Dubai') ? ' · Dubai board rate (DJG)</span>' : ' · Snapshot rate, Dubai</span>'));
  } else console.error('NOTE: optional pattern skipped (lpUpdated).');
  /* The page's FAQ section (and its FAQPage JSON-LD) was removed by the
     owner, so these two replacements are OPTIONAL: applied only if the
     patterns are present again one day. */
  const repOpt = (re, to, what) => {
    if (re.test(out)) { out = out.replace(re, to); }
    else console.error('NOTE: optional pattern skipped (' + what + ').');
  };
  repOpt(/On \d{1,2} \w+ \d{4}, the Dubai gold rate is AED [\d.]+ per gram for 24K, AED [\d.]+ for 22K, AED [\d.]+ for 21K and AED [\d.]+ for 18K/,
    `On ${D.long}, the Dubai gold rate is AED ${f2(k24)} per gram for 24K, AED ${f2(k22)} for 22K, AED ${f2(k21)} for 21K and AED ${f2(k18)} for 18K`, 'JSON-LD FAQ 1');
  repOpt(/22K gold in Dubai is AED [\d.]+ per gram on \d{1,2} \w+ \d{4}\./,
    `22K gold in Dubai is AED ${f2(k22)} per gram on ${D.long}.`, 'JSON-LD FAQ 2');

  /* ---- 1b) seeded rate spots: this robot owns EVERY rate printed in
     the static HTML, not only the SNAP block. The hero strip, the big
     price cards, the Jewellery Calculator <option>s, the ticker, the
     calculator's RATES table and the location mode's Dubai fallbacks
     all carry literal seeded values — the first thing search engines
     and no-JS views read — so each run rewrites them from the same
     board fetch. (Found stale 2026-12-26: the seeds still showed the
     previous day's board while SNAP was already current.) ---- */
  const seedVal = { k24, k22, k21, k18, k14, sv, sv925 };
  const repAll = (re, to, what) => {
    if (!(out.match(re) || []).length) fail('seed pattern not found for ' + what + ' — page structure changed, refusing to guess.');
    out = out.replace(re, to);
  };
  for (const key of Object.keys(seedVal)) {
    repAll(new RegExp(`(data-live="${key}" data-fmt="aed">AED )[\\d.]+`, 'g'),
      (m, p1) => p1 + f2(seedVal[key]), 'data-live ' + key + ' (aed)');
    if (key !== 'sv925') { /* sv925 has no num-format element */
      repAll(new RegExp(`(data-live="${key}" data-fmt="num">)[\\d.]+`, 'g'),
        (m, p1) => p1 + f2(seedVal[key]), 'data-live ' + key + ' (num)');
    }
  }
  for (const [label, key] of [['24K', 'k24'], ['22K', 'k22'], ['21K', 'k21'], ['18K', 'k18'], ['14K', 'k14']]) {
    repAll(new RegExp(`(<option value=")[\\d.]+("(?: selected)?>${label} \u2014 AED )[\\d.]+`, 'g'),
      (m, p1, p2) => p1 + f2(seedVal[key]) + p2 + f2(seedVal[key]), 'calculator option ' + label);
  }
  repAll(/('24K GOLD <b>AED )[\d.]+(<\/b>)/g, (m, p1, p2) => p1 + f2(k24) + p2, 'ticker 24K');
  repAll(/('22K GOLD <b>AED )[\d.]+(<\/b>)/g, (m, p1, p2) => p1 + f2(k22) + p2, 'ticker 22K');
  repAll(/('SILVER 999 <b>AED )[\d.]+(<\/b>)/g, (m, p1, p2) => p1 + f2(sv) + p2, 'ticker silver');
  repAll(/(var RATES=\{w:\[[^\]]*\],k:\[)[\d.,]+(\]\};)/,
    (m, p1, p2) => p1 + [k24, k22, k21, k18].map(f2).join(',') + p2, 'calculator RATES table');
  repAll(/(function DUBAI22\(\)\{return window\.GR\?window\.GR\.k22:)[\d.]+(;\})/,
    (m, p1, p2) => p1 + f2(k22) + p2, 'DUBAI22 fallback');
  repAll(/(function DUBAI24\(\)\{return window\.GR\?window\.GR\.k24:)[\d.]+(;\})/,
    (m, p1, p2) => p1 + f2(k24) + p2, 'DUBAI24 fallback');
  repAll(/(function DUBAIK\(k\)\{return window\.GR\?window\.GR\[k\]:\(\{)k24:[\d.]+,k22:[\d.]+,k21:[\d.]+,k18:[\d.]+(\}\)\[k\];\})/,
    (m, p1, p2) => p1 + `k24:${f2(k24)},k22:${f2(k22)},k21:${f2(k21)},k18:${f2(k18)}` + p2, 'DUBAIK fallback');

  /* ---- 2) mid-market FX for the hero currency strip ---- */
  const xrM = out.match(/\/\*XRATES-BEGIN\*\/([\s\S]*?)\/\*XRATES-END\*\//);
  if (!xrM) fail('XRATES block not found in index.html — refusing to guess.');
  let xr;
  try { xr = JSON.parse(xrM[1]); } catch (e) { fail('existing XRATES block is not valid JSON.'); }
  xr.mid = xr.mid || {};
  delete xr.wise;   /* legacy key from the removed Send Money section — never re-bake it */
  delete xr.aspora; /* legacy key from the removed Aspora source — never re-bake it */
  let xrChanged = false;

  try {
    /* Primary: FloatRates AED daily file (refreshed intraday). Fallback:
       open.er-api.com (daily). Only mid-market rates are baked; the
       visitor's browser re-fetches live on the same chain. */
    let fxDone = false;
    try {
      const fr = await fetchJSON('https://www.floatrates.com/daily/aed.json');
      if (fr && fr.inr && parseFloat(fr.inr.rate) > 15 && parseFloat(fr.inr.rate) < 40) {
        for (const c of ['INR', 'PKR', 'PHP', 'LKR']) {
          const e = fr[c.toLowerCase()];
          if (e && parseFloat(e.rate) > 0) { xr.mid[c] = Math.round(parseFloat(e.rate) * 10000) / 10000; xrChanged = true; fxDone = true; }
        }
      }
    } catch (e) { /* fall through to the er-api fallback */ }
    if (!fxDone) {
      const j = await fetchJSON('https://open.er-api.com/v6/latest/USD');
      if (j && j.result === 'success' && j.rates && j.rates.AED) {
        for (const c of ['INR', 'PKR', 'PHP', 'LKR']) {
          if (j.rates[c]) { xr.mid[c] = Math.round(j.rates[c] / j.rates.AED * 10000) / 10000; xrChanged = true; }
        }
      }
    }
  } catch (e) { console.error('WARN: mid-market fetch failed, keeping previous values.'); }

  if (xrChanged) xr.date = D.short;
  const newXr = '/*XRATES-BEGIN*/' + JSON.stringify(xr) + '/*XRATES-END*/';
  out = out.replace(/\/\*XRATES-BEGIN\*\/[\s\S]*?\/\*XRATES-END\*\//, newXr);

  /* ---- 3) India compare rate (published Kochi jeweller board) ----
     Fail-soft by design: any problem keeps the previous baked values. */
  let indiaNote = 'unchanged';
  const ind = indEarly;
  const indM = out.match(/\{name:'India',sym:'[^']*',r24:([\d.]+),r22:([\d.]+),fx:([\d.]+),note:'[^']*'\}/);
  if (ind && indM) {
    const curI24 = parseFloat(indM[1]);
    if (Math.abs(ind.r24 - curI24) / curI24 <= 0.25) {
      const fxInr = (xr.mid && xr.mid.INR) ? xr.mid.INR : parseFloat(indM[3]);
      const note = 'Kochi jeweller board rate (GoldPricesIndia) \\u00B7 incl. duty & GST \\u00B7 ' + ind.date;
      out = out.replace(indM[0],
        "{name:'India',sym:'\\u20B9',r24:" + ind.r24 + ',r22:' + ind.r22 + ',fx:' + fxInr + ",note:'" + note + "'}");
      /* keep the two ticker mentions of the India 22K rate in step */
      out = out.replace(/Math\.round\(\d+\*f\)/, 'Math.round(' + ind.r22 + '*f)');
      out = out.replace(/INDIA 22K <b>\u20B9[\d,]+<\/b>/, 'INDIA 22K <b>\u20B9' + ind.r22.toLocaleString('en-IN') + '</b>');
      indiaNote = `refreshed (24K \u20B9${ind.r24}/g, 22K \u20B9${ind.r22}/g, ${ind.date})`;
    } else console.error('WARN: India rate differs from current by >25% — keeping previous compare values.');
  } else {
    if (!ind) console.error('WARN: India rate fetch/parse failed — keeping previous compare values.');
    if (ind && !indM) console.error('WARN: India compare entry not found in page — skipping India update.');
  }

  /* ---- 4) price history: gold & silver spot (dated fawazahmed0 snapshots) ----
     Fail-soft by design: any problem keeps the previously baked series. */
  let histNote = 'unchanged';
  const histM = out.match(/\/\*HIST-BEGIN\*\/([\s\S]*?)\/\*HIST-END\*\//);
  if (!histM) console.error('NOTE: optional pattern skipped (HIST block).');
  else {
    const OFFS = [0, 7, 14, 21, 30, 60, 90, 135, 180, 270, 365];
    const dayMs = 86400000;
    const isoOf = (t) => new Date(t).toISOString().slice(0, 10);
    async function fetchMetal(sym, off) {
      for (let back = 0; back < 4; back++) {
        const d = isoOf(Date.now() - (off + back) * dayMs);
        try {
          const j = await fetchJSON('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@' + d + '/v1/currencies/' + sym + '.json');
          const perOz = parseFloat(j && j[sym] && j[sym].aed);
          if (perOz > 0) return [d, Math.round(perOz / TROY * 100) / 100];
        } catch (e) { /* step back a day and retry */ }
      }
      return null;
    }
    const gPts = [], sPts = [];
    for (const off of OFFS) {
      const g = await fetchMetal('xau', off); if (g) gPts.push(g);
      const s = await fetchMetal('xag', off); if (s) sPts.push(s);
    }
    const tidy = (pts) => {
      const seen = new Set(), out2 = [];
      for (const p of pts) { if (!seen.has(p[0])) { seen.add(p[0]); out2.push(p); } }
      return out2.sort((a, b) => a[0] < b[0] ? -1 : 1);
    };
    const goldH = tidy(gPts), silverH = tidy(sPts);
    const newestG = goldH.length ? goldH[goldH.length - 1][1] : 0;
    const newestS = silverH.length ? silverH[silverH.length - 1][1] : 0;
    const saneG = newestG > 0 && Math.abs(newestG - spot24) / spot24 <= 0.30;
    const saneS = newestS > 0 && Math.abs(newestS - sv) / sv <= 0.45;
    if (goldH.length >= 2 && silverH.length >= 2 && saneG && saneS) {
      out = out.replace(/\/\*HIST-BEGIN\*\/[\s\S]*?\/\*HIST-END\*\//,
        '/*HIST-BEGIN*/' + JSON.stringify({ gold: goldH, silver: silverH }) + '/*HIST-END*/');
      histNote = `refreshed (${goldH.length} gold pts, ${silverH.length} silver pts)`;
    } else {
      console.error(`WARN: history fetch insufficient or insane (gold ${goldH.length} pts sane=${saneG}, silver ${silverH.length} pts sane=${saneS}) — keeping previous HIST.`);
    }
  }

  /* ---- 5) write only if changed ---- */
  if (out === html) { console.log('No changes — index.html already up to date.'); return; }
  await writeFile(INDEX, out, 'utf8');
  console.log(`Updated index.html: 24K AED ${f2(k24)}/g [source: ${src}], silver AED ${f2(sv)}/g, snapshot date ${D.long}; mid-market FX ${xrChanged ? 'refreshed (' + xr.date + ')' : 'unchanged'}; India compare ${indiaNote}; price history ${histNote}.`);
}

main().catch((e) => fail(e && e.message ? e.message : String(e)));
