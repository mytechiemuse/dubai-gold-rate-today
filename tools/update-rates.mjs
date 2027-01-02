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
 *   5. COUNTRY PAGES + SITEMAP — regenerates the static country pages
 *      (/india/, /saudi-arabia/, /pakistan/, /uk/, /usa/, /philippines/,
 *      /qatar/, /kuwait/, /oman/, /sri-lanka/, /nepal/, /bangladesh/,
 *      /singapore/, /malaysia/, /canada/, /australia/) from
 *      tools/country-template.html using THIS run's snapshot, so they can
 *      never disagree with the homepage: India from the same Kochi board
 *      values (in24/in22), the others spot-derived from SNAP.spot24 at
 *      fresh mid-market FX and labelled approximate on the page. Each
 *      page carries a wg-data JSON block with today's displayed 24K
 *      value and the previous recorded day's, rolled forward on the
 *      Dubai date change exactly like pk* — that powers each page's
 *      day-change chip (hidden until a previous day exists; nothing is
 *      invented). The wg-data snapshot stores the FULL per-karat
 *      per-gram values (k24/k22/k21/k18/sv), and every page — homepage
 *      included (section 1e) — renders the "Today vs Yesterday"
 *      tabbed card (one table per karat, inside its tab panel) from
 *      the rolled snapshot: a karat's table
 *      appears only when a real previous-day value exists for it, and
 *      until then a "starts tomorrow" note shows instead. Nothing is
 *      ever fabricated. The sitemap's <lastmod> is refreshed to today. On
 *      GitHub Actions the robot also commits + pushes the country pages
 *      and sitemap itself (the workflow's commit step only adds
 *      index.html); locally it just writes the files. Fail-soft: any
 *      country-page problem logs a warning and never fails the run.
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

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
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
  /* New Year window (Dubai 29 Dec - 3 Jan): the meta description leads
     with a New Year line for the seasonal searches ("gold rate today
     1 January", "gold price new year"). Outside the window the plain
     wording returns on its own - nothing seasonal to clean up later. */
  const nyP = {};
  for (const p of new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'numeric', year: 'numeric' }).formatToParts(new Date())) nyP[p.type] = p.value;
  const nyIn = (nyP.month === '12' && +nyP.day >= 29) || (nyP.month === '1' && +nyP.day <= 3);
  const nyLead = nyIn ? `Start ${nyP.month === '12' ? +nyP.year + 1 : nyP.year} with today's live Dubai gold rate` : 'Dubai gold rate today';
  rep(/<meta name="description" content="[^"]*">/,
    `<meta name="description" content="${nyLead} (${D.short}): 24K AED ${f2(k24)}/g, 22K AED ${f2(k22)}/g, silver AED ${f2(sv)}/g. Compare in 158 countries, making-charge calculator & converter.">`, 'meta description');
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

  /* ---- 1c) "Today's move" strip: one quiet line under the board,
     baked from the same board-vs-previous-board deltas (pk*) that the
     ticker and the hero day-change chip use — real board deltas only.
     When every delta is zero (or no previous board exists) the strip
     is written hidden. Optional pattern: if a future redesign removes
     the strip, note it and move on rather than failing the update. ---- */
  {
    const mvParts = [];
    const mv = (lab, cur, prev) => {
      if (!(prev > 0)) return;
      const dv = Math.round((cur - prev) * 100) / 100;
      if (!dv) return;
      mvParts.push(lab + ' <span class="' + (dv > 0 ? 'tk-up' : 'tk-dn') + '">' + (dv > 0 ? '\u25B2 +' : '\u25BC \u2212') + Math.abs(dv).toFixed(2) + '</span>');
    };
    mv('24K', k24, pk.k24); mv('22K', k22, pk.k22); mv('21K', k21, pk.k21); mv('18K', k18, pk.k18); mv('Silver', sv, pk.sv);
    const tmHtml = mvParts.length
      ? '<div class="todaymove" id="todayMove"><span class="tm-lab">Today\u2019s move \u00B7 vs yesterday\u2019s board</span><span class="tm-items">' + mvParts.join(' \u00B7 ') + '</span></div>'
      : '<div class="todaymove" id="todayMove" hidden></div>';
    if (/<div class="todaymove" id="todayMove"[^>]*>[\s\S]*?<\/div>/.test(out)) {
      out = out.replace(/<div class="todaymove" id="todayMove"[^>]*>[\s\S]*?<\/div>/, tmHtml);
    } else console.error('NOTE: optional pattern skipped (todayMove strip).');
  }

  /* ---- 1e) "Today vs Yesterday" (homepage): ONE tabbed card —
     tabs 24K/22K/21K/18K/Silver in a single row, one simple table
     per karat inside its own tab panel (rows 1 g / 8 g / 10 g), baked
     from the same board (k*) and previous-day board (pk*) as the strip
     above \u2014 real recorded values only, change computed from the
     rounded displayed values so the maths adds up on the page. The
     block lives between YT markers directly below the hero gold +
     silver board (inside the hero). The replace is marker-based,
     so the block’s position in the file does not matter.
     Optional pattern, like the strip. ---- */
  {
    const aedFmt = (v) => 'AED ' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const ytW = [[1, '1 gram'], [8, '8 grams'], [10, '10 grams']];
    const ytEntries = [];
    for (const [lab, cur, prev] of [['24K', k24, pk.k24], ['22K', k22, pk.k22], ['21K', k21, pk.k21], ['18K', k18, pk.k18]]) {
      ytEntries.push({ key: lab.toLowerCase(), label: lab, table: wgYtTable(ytW, cur, prev, aedFmt, r2) });
    }
    ytEntries.push({ key: 'silver', label: 'Silver', table: wgYtTable(ytW, sv, pk.sv, aedFmt, r2) });
    const ytHtml = '<!--YT-BEGIN-->' + wgYtSection(ytEntries, 'Dubai Jewellery Group board rates: today side by side with yesterday\u2019s closing board, so anyone can see at a glance whether gold went up or down \u2014 and by how much.') + '<!--YT-END-->';
    if (/<!--YT-BEGIN-->[\s\S]*?<!--YT-END-->/.test(out)) {
      out = out.replace(/<!--YT-BEGIN-->[\s\S]*?<!--YT-END-->/, ytHtml);
    } else console.error('NOTE: optional pattern skipped (YT tables).');
  }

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

  /* ---- 4b) Gold Graph "Today" point on the homepage: refresh from the
     same spot snapshot (fail-soft; the annual series is static history). */
  try {
    const ggYr = parseInt(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', year: 'numeric' }).format(new Date()), 10);
    const ggOut = ggRefreshToday(out, Math.round(spot24 * TROY / PEG * 100) / 100, D.short, ggYr);
    if (ggOut) out = ggOut;
  } catch (e) { console.error('WARN: Gold Graph today refresh failed: ' + (e && e.message ? e.message : e)); }

  /* ---- 5) write only if changed ---- */
  if (out === html) { console.log('No changes — index.html already up to date.'); }
  else {
    await writeFile(INDEX, out, 'utf8');
    console.log(`Updated index.html: 24K AED ${f2(k24)}/g [source: ${src}], silver AED ${f2(sv)}/g, snapshot date ${D.long}; mid-market FX ${xrChanged ? 'refreshed (' + xr.date + ')' : 'unchanged'}; India compare ${indiaNote}; price history ${histNote}.`);
  }

  /* ---- 6) country pages + sitemap from the same snapshot (fail-soft) ---- */
  try {
    await updateCountryPages({ spot24, sv, in24, in22, midInr: xr.mid && xr.mid.INR, midPkr: xr.mid && xr.mid.PKR, D });
  } catch (e) { console.error('WARN: country pages step failed: ' + (e && e.message ? e.message : e)); }
}

/* ================= GOLD GRAPH "TODAY" POINT =================
   The Gold Graph (homepage pane + /gold-price-history/) bakes a GGDATA
   block: annual average prices 1800-2025 (static historical data, never
   touched here) plus a "today" point. Only the today point is refreshed,
   from the live spot snapshot, with a sanity guard against the previous
   value. Returns the updated text, the same text when already current,
   or null when the block is absent or malformed. */
function ggRefreshToday(text, usdOz, dateShort, year) {
  const m = text.match(/\/\*GGDATA-BEGIN\*\/([\s\S]*?)\/\*GGDATA-END\*\//);
  if (!m) return null;
  let data;
  try { data = JSON.parse(m[1]); } catch (e) { return null; }
  if (!data || !data.today || !(data.today.usd > 0) || !Array.isArray(data.hist)) return null;
  if (!(usdOz > 0) || Math.abs(usdOz - data.today.usd) / data.today.usd > 0.35) return null;
  if (data.today.usd === usdOz && data.today.d === dateShort && data.today.y === year) return text;
  data.today = { d: dateShort, usd: usdOz, y: year };
  return text.replace(/\/\*GGDATA-BEGIN\*\/[\s\S]*?\/\*GGDATA-END\*\//,
    '/*GGDATA-BEGIN*/' + JSON.stringify(data) + '/*GGDATA-END*/');
}

/* ================= COUNTRY PAGES (section 6) =================
   Static per-country pages generated from the same snapshot as the
   homepage. India uses the Kochi board values (in24/in22); every
   other country is spot-derived from SNAP.spot24 at fresh mid-market
   FX and labelled approximate on the page itself. Each generated
   page embeds a wg-data JSON block {d, v, p, pd}: today's displayed
   24K/silver values, plus the previous recorded day's (rolled on the
   Dubai date change, exactly like SNAP's pk*) — the day-change chip
   renders only when a real previous day exists. */

const WG_TOLA = 11.6638;
const wgFmtIN0 = (v) => Math.round(v).toLocaleString('en-IN');
const wgFmtIN2 = (v) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const wgFmt0 = (v) => Math.round(v).toLocaleString('en-US');
const wgFmt2 = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function wgChip(cur, prev, fmtD) {
  if (!(prev > 0)) return '';
  const dv = Math.round((cur - prev) * 100) / 100;
  if (!dv) return '';
  return ' <span class="chip ' + (dv > 0 ? 'up' : 'dn') + '" title="Change since the previous day, per gram">' + (dv > 0 ? '\u25B2 +' : '\u25BC \u2212') + fmtD(Math.abs(dv)) + '</span>';
}
/* ---- "Today vs Yesterday" (v28 tables; v30: ONE tabbed card) ----
   One card with a tab strip in a single row — 24K · 22K · 21K · 18K ·
   Silver — and one panel per karat holding its simple table:
   Weight | Today | Yesterday | Change, in plain words and big type,
   so anyone can read it at a glance. Clicking a tab shows ONLY that
   karat's table; each table exists exactly once, inside its panel.
   A karat's tab renders ONLY when a real previous-day per-gram value
   exists for it — otherwise the section falls back to a "starts
   tomorrow" note. Change is computed from the ROUNDED displayed
   values, so the visible maths always adds up exactly. The tab
   behaviour ships as a small inline script inside the block, so the
   block stays self-contained wherever the robot writes it. */
function wgYtTable(weights, curPer, prevPer, fmt, rnd) {
  if (!(prevPer > 0) || !(curPer > 0)) return '';
  let rows = '';
  for (const [w, lab] of weights) {
    const t = rnd(curPer * w), y = rnd(prevPer * w), dv = rnd(t - y);
    const chg = dv > 0 ? '<span class="yt-up">\u25B2 +' + fmt(dv) + '</span>'
      : dv < 0 ? '<span class="yt-dn">\u25BC \u2212' + fmt(-dv) + '</span>'
      : '<span class="yt-flat">\u2014</span>';
    rows += '<tr><td>' + lab + '</td><td>' + fmt(t) + '</td><td>' + fmt(y) + '</td><td>' + chg + '</td></tr>';
  }
  return '<table class="yt"><thead><tr><th>Weight</th><th>Today</th><th>Yesterday</th><th>Change</th></tr></thead><tbody>' + rows + '</tbody></table>';
}
const WG_YT_SCRIPT = '<script>(function(){var s=document.currentScript;var sec=s&&s.closest?s.closest(".ytwrap"):null;if(!sec||sec.getAttribute("data-wgyt-wired"))return;sec.setAttribute("data-wgyt-wired","1");var tabs=Array.prototype.slice.call(sec.querySelectorAll("[data-wgyt-tab]"));var panels={};Array.prototype.forEach.call(sec.querySelectorAll("[data-wgyt-panel]"),function(p){panels[p.getAttribute("data-wgyt-panel")]=p;});function show(btn,focus){tabs.forEach(function(t){var on=t===btn;t.classList.toggle("is-on",on);t.setAttribute("aria-selected",on?"true":"false");t.tabIndex=on?0:-1;var p=panels[t.getAttribute("data-wgyt-tab")];if(p)p.hidden=!on;});if(focus)btn.focus();}tabs.forEach(function(t,i){t.addEventListener("click",function(){show(t,false);});t.addEventListener("keydown",function(e){var n=null;if(e.key==="ArrowRight"||e.key==="ArrowDown")n=tabs[(i+1)%tabs.length];else if(e.key==="ArrowLeft"||e.key==="ArrowUp")n=tabs[(i-1+tabs.length)%tabs.length];else if(e.key==="Home")n=tabs[0];else if(e.key==="End")n=tabs[tabs.length-1];if(n){e.preventDefault();show(n,true);}});});})();</script>';
function wgYtSection(entries, note) {
  const live = entries.filter((e) => e.table);
  if (!live.length) return '<section class="ytwrap" aria-label="Rates today versus yesterday"><h2 class="yt-h">Today vs Yesterday</h2><p class="yt-note">We record each day\u2019s rates as they happen \u2014 the Today vs Yesterday tables start here tomorrow, with real recorded rates only.</p></section>';
  const tabs = live.map((e, i) => '<button type="button" class="yt-tab' + (i === 0 ? ' is-on' : '') + '" role="tab" id="wgyt-t-' + e.key + '" aria-selected="' + (i === 0 ? 'true' : 'false') + '" aria-controls="wgyt-p-' + e.key + '"' + (i === 0 ? '' : ' tabindex="-1"') + ' data-wgyt-tab="' + e.key + '">' + e.label + '</button>').join('');
  const panels = live.map((e, i) => '<div class="yt-panel" role="tabpanel" id="wgyt-p-' + e.key + '" aria-labelledby="wgyt-t-' + e.key + '" data-wgyt-panel="' + e.key + '"' + (i === 0 ? '' : ' hidden') + '>' + e.table + '</div>').join('');
  return '<section class="ytwrap" aria-label="Rates today versus yesterday"><h2 class="yt-h">Today vs Yesterday</h2>' + (note ? '<p class="yt-note">' + note + '</p>' : '') + '<div class="yt-card yt-tabcard"><div class="yt-tabs" role="tablist" aria-label="Pick a karat">' + tabs + '</div>' + panels + '</div>' + WG_YT_SCRIPT + '</section>';
}
const WG_KKEY = { '24K': 'k24', '22K': 'k22', '21K': 'k21', '18K': 'k18' };
const WG_YT_R2 = (v) => Math.round(v * 100) / 100;
const WG_YTCFG = {
  'india':        { w: [[1, '1 gram'], [8, '8 grams'], [10, '10 grams']], fmt: (v) => '\u20B9' + wgFmtIN0(v), rnd: (v) => Math.round(v), svFmt: (v) => '\u20B9' + wgFmtIN2(v), svRnd: WG_YT_R2 },
  'saudi-arabia': { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => 'SAR ' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => 'SAR ' + wgFmt2(v), svRnd: WG_YT_R2 },
  'pakistan':     { w: [[1, '1 gram'], [WG_TOLA, '1 tola']], fmt: (v) => 'Rs ' + wgFmt0(v), rnd: (v) => Math.round(v), svFmt: (v) => 'Rs ' + wgFmt0(v), svRnd: (v) => Math.round(v) },
  'uk':           { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => '\u00A3' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => '\u00A3' + wgFmt2(v), svRnd: WG_YT_R2 },
  'usa':          { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => '$' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => '$' + wgFmt2(v), svRnd: WG_YT_R2 },
  'philippines':  { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => '\u20B1' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => '\u20B1' + wgFmt2(v), svRnd: WG_YT_R2 },
  'qatar':        { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => 'QAR ' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => 'QAR ' + wgFmt2(v), svRnd: WG_YT_R2 },
  'kuwait':       { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => 'KWD ' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => 'KWD ' + wgFmt2(v), svRnd: WG_YT_R2 },
  'oman':         { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => 'OMR ' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => 'OMR ' + wgFmt2(v), svRnd: WG_YT_R2 },
  'sri-lanka':    { w: [[1, '1 gram'], [8, '1 sovereign (8 g)'], [10, '10 grams']], fmt: (v) => 'Rs ' + wgFmt0(v), rnd: (v) => Math.round(v), svFmt: (v) => 'Rs ' + wgFmt2(v), svRnd: WG_YT_R2 },
  'nepal':        { w: [[1, '1 gram'], [WG_TOLA, '1 tola'], [10, '10 grams']], fmt: (v) => 'Rs ' + wgFmt0(v), rnd: (v) => Math.round(v), svFmt: (v) => 'Rs ' + wgFmt2(v), svRnd: WG_YT_R2 },
  'bangladesh':   { w: [[1, '1 gram'], [WG_TOLA, '1 bhori'], [10, '10 grams']], fmt: (v) => 'Tk ' + wgFmt0(v), rnd: (v) => Math.round(v), svFmt: (v) => 'Tk ' + wgFmt2(v), svRnd: WG_YT_R2 },
  'singapore':    { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => 'S$' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => 'S$' + wgFmt2(v), svRnd: WG_YT_R2 },
  'malaysia':     { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => 'RM ' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => 'RM ' + wgFmt2(v), svRnd: WG_YT_R2 },
  'canada':       { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => 'C$' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => 'C$' + wgFmt2(v), svRnd: WG_YT_R2 },
  'australia':    { w: [[1, '1 gram'], [TROY, '1 troy oz']], fmt: (v) => 'A$' + wgFmt2(v), rnd: WG_YT_R2, svFmt: (v) => 'A$' + wgFmt2(v), svRnd: WG_YT_R2 }
};

function wgTable(headers, rows) {
  let h = '<table class="rates"><thead><tr>' + headers.map((x) => '<th>' + x + '</th>').join('') + '</tr></thead><tbody>';
  rows.forEach((r, i) => {
    h += '<tr' + (i === 0 ? ' class="hl"' : '') + '>' + r.map((c, j) => (j === 0 ? '<td>' + c + '</td>' : '<td>' + c + '</td>')).join('') + '</tr>';
  });
  return h + '</tbody></table>';
}
function wgFaqHtml(faqs) {
  return faqs.map((f) => '<div class="qa"><h3>' + f[0] + '</h3><p>' + f[1] + '</p></div>').join('\n');
}
function wgFaqJson(faqs) {
  return JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f[0], acceptedAnswer: { '@type': 'Answer', text: f[1] } })) });
}
function wgCrumbJson(name, canon) {
  return JSON.stringify({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'World Gold Rate Today', item: 'https://worldgoldratetoday.com/' },
    { '@type': 'ListItem', position: 2, name: 'Gold Rate Today in ' + name, item: canon }] });
}
async function wgRollPrev(file, todayShort) {
  try {
    const h = await readFile(file, 'utf8');
    const m = h.match(/<script type="application\/json" id="wg-data">([\s\S]*?)<\/script>/);
    if (!m) return null;
    const s = JSON.parse(m[1]);
    if (!s || !s.v) return null;
    if (s.d !== todayShort) return { p: s.v, pd: s.d };
    return { p: s.p || null, pd: s.pd || null };
  } catch (e) { return null; }
}
async function wgCountryFx(midInr, midPkr) {
  const fx = {};
  try {
    const fr = await fetchJSON('https://www.floatrates.com/daily/aed.json');
    for (const c of ['USD', 'SAR', 'GBP', 'PKR', 'INR', 'PHP', 'QAR', 'KWD', 'OMR', 'LKR', 'NPR', 'BDT', 'SGD', 'MYR', 'CAD', 'AUD']) {
      const e = fr && fr[c.toLowerCase()];
      if (e && parseFloat(e.rate) > 0) fx[c] = parseFloat(e.rate);
    }
  } catch (e) { /* fall through to the er-api cross */ }
  if (!fx.USD || !fx.GBP || !fx.PKR) {
    try {
      const j = await fetchJSON('https://open.er-api.com/v6/latest/USD');
      if (j && j.result === 'success' && j.rates && j.rates.AED > 0) {
        for (const c of ['USD', 'SAR', 'GBP', 'PKR', 'INR', 'PHP', 'QAR', 'KWD', 'OMR', 'LKR', 'NPR', 'BDT', 'SGD', 'MYR', 'CAD', 'AUD']) {
          if (!fx[c] && j.rates[c] > 0) fx[c] = Math.round(j.rates[c] / j.rates.AED * 100000) / 100000;
        }
      }
    } catch (e) { /* fall through to constants */ }
  }
  if (!fx.USD) fx.USD = 1 / PEG;          /* the dirham is pegged to the dollar */
  if (!fx.SAR) fx.SAR = 3.75 / PEG;       /* the riyal is pegged too */
  if (!fx.QAR) fx.QAR = 3.64 / PEG;       /* the Qatari riyal is pegged too */
  if (!fx.OMR) fx.OMR = 0.3845 / PEG;     /* the Omani rial is pegged too */
  if (!fx.KWD) fx.KWD = 0.308 / PEG;      /* the Kuwaiti dinar moves in a narrow band */
  if (!fx.PKR && midPkr > 0) fx.PKR = midPkr;
  if (!fx.INR && midInr > 0) fx.INR = midInr;
  return fx;
}

async function updateCountryPages(ctx) {
  const D = ctx.D, spot = ctx.spot24, svAed = ctx.sv;
  let template;
  try { template = await readFile(path.join(REPO_ROOT, 'tools', 'country-template.html'), 'utf8'); }
  catch (e) { console.error('WARN: country template missing — skipping country pages.'); return; }
  const fx = await wgCountryFx(ctx.midInr, ctx.midPkr);
  const K = (base, karat) => base * karat / 24;
  const APPROX_SRC = '<b>Approximate rate.</b> Based on the international spot price, converted at the mid-market exchange rate. This is the metal value only: local jewellers add making charges, taxes and premiums, so shop prices will be higher.';

  const configs = [
    { slug: 'india', name: 'India', make() {
      const board = ctx.in24 > 0 && ctx.in22 > 0 && fx.INR > 0;
      if (!board && !(fx.INR > 0)) return null;
      let k24, k22, k21, k18, src;
      if (board) {
        k24 = ctx.in24; k22 = ctx.in22; k21 = Math.round(ctx.in24 * 21 / 24); k18 = Math.round(ctx.in24 * 18 / 24);
        src = '<b>Source:</b> Kochi jeweller board rate, published via GoldPricesIndia — India\u2019s retail rate including customs duty and 3% GST. 21K and 18K are calculated from the board 24K rate by purity (21/24 and 18/24). Silver follows the international spot price. Making charges are extra.';
      } else {
        const b = spot * fx.INR;
        k24 = Math.round(b); k22 = Math.round(K(b, 22)); k21 = Math.round(K(b, 21)); k18 = Math.round(K(b, 18));
        src = APPROX_SRC;
      }
      const sv = svAed * fx.INR;
      return {
        title: 'Gold Rate Today in India \u2014 24K \u20B9' + wgFmtIN0(k24) + '/g, 22K \u20B9' + wgFmtIN0(k22) + '/g (' + D.short + ')',
        desc: 'Gold rate today in India (' + D.short + '): 24K \u20B9' + wgFmtIN0(k24) + ' per gram, 22K \u20B9' + wgFmtIN0(k22) + ' per gram, per 10 g and per pavan (8 g). Kochi jeweller board rate including duty and GST.',
        h1: 'Gold Rate Today in <span class="g">India</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 India',
        headline: '\u20B9' + wgFmtIN0(k24),
        subline: 'Per 10 grams: \u20B9' + wgFmtIN0(k24 * 10) + ' \u00B7 Per pavan (8 g): \u20B9' + wgFmtIN0(k24 * 8) + ' \u00B7 22K: \u20B9' + wgFmtIN0(k22) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per 10 g', 'Per pavan (8 g)'], [
          ['24K', '\u20B9' + wgFmtIN0(k24), '\u20B9' + wgFmtIN0(k24 * 10), '\u20B9' + wgFmtIN0(k24 * 8)],
          ['22K', '\u20B9' + wgFmtIN0(k22), '\u20B9' + wgFmtIN0(k22 * 10), '\u20B9' + wgFmtIN0(k22 * 8)],
          ['21K', '\u20B9' + wgFmtIN0(k21), '\u20B9' + wgFmtIN0(k21 * 10), '\u20B9' + wgFmtIN0(k21 * 8)],
          ['18K', '\u20B9' + wgFmtIN0(k18), '\u20B9' + wgFmtIN0(k18 * 10), '\u20B9' + wgFmtIN0(k18 * 8)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>\u20B9' + wgFmtIN2(sv) + '</b> per gram</p>',
        source: src,
        intro: '<p>India is the world\u2019s biggest gold-buying nation, and its price is not a simple conversion of the international rate. Gold imported into India carries customs duty, and jewellery is sold with 3% GST on top \u2014 both are already included in the Kochi jeweller board rate shown above, which is why India\u2019s retail rate sits higher than the pure international price of the same gold.</p><p>Rates are given per gram, per 10 grams and per pavan \u2014 one pavan (a sovereign) is 8 grams, still the everyday unit for coins and jewellery across South India. The board rate is the day\u2019s gold value; your jeweller adds making charges, typically 5\u201325% for jewellery, at the time of purchase.</p>',
        faq: [
          ['Why is the India rate higher than the international price?', 'India\u2019s retail rate includes import customs duty and 3% GST, which the international spot price does not carry. Most of that gap is taxes, not jeweller profit.'],
          ['What is a pavan of gold?', 'One pavan, also called a sovereign, is 8 grams of gold. It is the traditional unit for gold coins and much jewellery in Kerala and Tamil Nadu.'],
          ['Does the Kochi board rate include making charges?', 'No. The board rate is the value of the gold itself for the day. Jewellers add making charges on top \u2014 commonly 5\u201325% depending on the design \u2014 plus GST on those charges.'],
          ['How often is this page updated?', 'Several times a day, whenever the underlying board and market data is refreshed, so the rates here are never more than a few hours old.']],
        karats: [['24K', k24], ['22K', k22], ['21K', k21], ['18K', k18]],
        dispK24: k24, dispSv: Math.round(sv * 100) / 100, fmtD: wgFmtIN0 };
    } },
    { slug: 'saudi-arabia', name: 'Saudi Arabia', make() {
      if (!(fx.SAR > 0)) return null;
      const b = spot * fx.SAR;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.SAR;
      return {
        title: 'Gold Rate Today in Saudi Arabia \u2014 24K SAR ' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Saudi Arabia (' + D.short + '): 24K SAR ' + wgFmt2(g(24)) + ' per gram, 22K SAR ' + wgFmt2(g(22)) + ', 21K SAR ' + wgFmt2(g(21)) + ' \u2014 spot-derived estimates in riyals, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Saudi Arabia</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Saudi Arabia',
        headline: 'SAR ' + wgFmt2(g(24)),
        subline: 'Per troy ounce: SAR ' + wgFmt2(g(24) * TROY) + ' \u00B7 21K: SAR ' + wgFmt2(g(21)) + ' per gram \u00B7 22K: SAR ' + wgFmt2(g(22)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', 'SAR ' + wgFmt2(g(24)), 'SAR ' + wgFmt2(g(24) * TROY)],
          ['22K', 'SAR ' + wgFmt2(g(22)), 'SAR ' + wgFmt2(g(22) * TROY)],
          ['21K', 'SAR ' + wgFmt2(g(21)), 'SAR ' + wgFmt2(g(21) * TROY)],
          ['18K', 'SAR ' + wgFmt2(g(18)), 'SAR ' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>SAR ' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Saudi Arabia is the Gulf\u2019s largest gold market, and 21K is its signature jewellery karat \u2014 most Saudi jewellery is made in 21K, with 24K traded mainly as bars and coins and 22K also common. Prices in the Kingdom track the international spot market closely, converted into riyals.</p><p>The values above are spot-derived estimates of the metal value, before the making charges Saudi jewellers add per gram.</p>',
        faq: [
          ['Which karat is most popular in Saudi Arabia?', '21K. Most jewellery sold in the Kingdom is 21K; 24K is bought mainly as bars and coins, and 22K is also widely available.'],
          ['Are these the exact prices in Riyadh or Jeddah shops?', 'No \u2014 they are spot-derived estimates of the metal value. Shops add making charges per gram, so the price you pay will be higher.'],
          ['How are making charges applied in Saudi Arabia?', 'Jewellers add a making charge per gram on top of the day\u2019s gold value. It varies with the design \u2014 plain pieces cost less per gram, detailed work costs more \u2014 so ask for the per-gram charge before you buy.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'pakistan', name: 'Pakistan', make() {
      if (!(fx.PKR > 0)) return null;
      const b = spot * fx.PKR;
      const g = (k) => Math.round(K(b, k));
      const sv = svAed * fx.PKR;
      return {
        title: 'Gold Rate Today in Pakistan \u2014 24K Rs ' + wgFmt0(g(24) * WG_TOLA) + '/tola, Rs ' + wgFmt0(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Pakistan (' + D.short + '): 24K Rs ' + wgFmt0(g(24) * WG_TOLA) + ' per tola and Rs ' + wgFmt0(g(24)) + ' per gram \u2014 spot-derived estimates in rupees, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Pakistan</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Pakistan',
        headline: 'Rs ' + wgFmt0(g(24)),
        subline: 'Per tola (11.664 g): Rs ' + wgFmt0(g(24) * WG_TOLA) + ' \u00B7 22K: Rs ' + wgFmt0(g(22)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per tola'], [
          ['24K', 'Rs ' + wgFmt0(g(24)), 'Rs ' + wgFmt0(g(24) * WG_TOLA)],
          ['22K', 'Rs ' + wgFmt0(g(22)), 'Rs ' + wgFmt0(g(22) * WG_TOLA)],
          ['21K', 'Rs ' + wgFmt0(g(21)), 'Rs ' + wgFmt0(g(21) * WG_TOLA)],
          ['18K', 'Rs ' + wgFmt0(g(18)), 'Rs ' + wgFmt0(g(18) * WG_TOLA)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>Rs ' + wgFmt0(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>In Pakistan, gold is still quoted the way it has been for generations: per tola. One tola is 11.664 grams, and every sarafa market from Karachi to Lahore prices bars, coins and jewellery in tolas first \u2014 so this page gives both per-tola and per-gram rates.</p><p>Local sarafa prices follow the international market converted into rupees, plus a local premium that moves during the day. The figures here are spot-derived estimates; the Karachi board usually sits somewhat higher. 24K is traded as bars and coins, while most jewellery is 22K or 21K.</p>',
        faq: [
          ['How many grams are in one tola?', 'One tola is 11.664 grams (exactly 11.6638 g). Pakistan\u2019s sarafa markets quote gold per tola first, and per gram second.'],
          ['Why is the Karachi rate higher than this page?', 'Sarafa markets add a local premium over the international conversion, and the rupee rate moves during the day. This page shows the pure spot-derived value, so the Karachi board normally sits above it.'],
          ['Which karats are sold in Pakistan?', '24K for bars and coins, and 22K or 21K for most jewellery.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv), fmtD: wgFmt0 };
    } },
    { slug: 'uk', name: 'UK', crumb: 'United Kingdom', make() {
      if (!(fx.GBP > 0)) return null;
      const b = spot * fx.GBP;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.GBP;
      return {
        title: 'Gold Price Today in the UK \u2014 24K \u00A3' + wgFmt2(g(24)) + '/g, \u00A3' + wgFmt2(g(24) * TROY) + '/oz (' + D.short + ')',
        desc: 'Gold price today in the UK (' + D.short + '): 24K \u00A3' + wgFmt2(g(24)) + ' per gram and \u00A3' + wgFmt2(g(24) * TROY) + ' per troy ounce \u2014 spot-derived values in pounds, updated several times a day.',
        h1: 'Gold Price Today in the <span class="g">UK</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 United Kingdom',
        headline: '\u00A3' + wgFmt2(g(24)),
        subline: 'Per troy ounce: \u00A3' + wgFmt2(g(24) * TROY) + ' \u00B7 22K: \u00A3' + wgFmt2(g(22)) + ' per gram \u00B7 18K: \u00A3' + wgFmt2(g(18)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', '\u00A3' + wgFmt2(g(24)), '\u00A3' + wgFmt2(g(24) * TROY)],
          ['22K', '\u00A3' + wgFmt2(g(22)), '\u00A3' + wgFmt2(g(22) * TROY)],
          ['21K', '\u00A3' + wgFmt2(g(21)), '\u00A3' + wgFmt2(g(21) * TROY)],
          ['18K', '\u00A3' + wgFmt2(g(18)), '\u00A3' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>\u00A3' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>London is the home of the world gold market \u2014 the LBMA benchmark priced here still anchors global trading. UK retail prices are quoted per gram for jewellery and per troy ounce (31.1035 g) for bars and coins, as in the table above.</p><p>Investment-grade gold bars and coins are free of VAT in the UK, and British legal-tender coins such as Britannias and Sovereigns are also exempt from Capital Gains Tax for UK residents. Jewellery carries VAT and retailer margins on top of the metal values shown, and dealers buy back below spot.</p>',
        faq: [
          ['Is there VAT on gold in the UK?', 'Investment-grade gold bars and coins are VAT-free in the UK. Gold jewellery is charged VAT at the standard rate, on top of the metal value.'],
          ['What is a troy ounce?', 'The bullion market\u2019s weight unit: 1 troy ounce = 31.1035 grams. Bars and coins are priced per troy ounce; jewellery is usually priced per gram.'],
          ['Are these dealer prices?', 'No. They are spot-derived metal values. Dealers sell above spot and buy back below it \u2014 the difference is their spread.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'usa', name: 'USA', crumb: 'United States', make() {
      if (!(fx.USD > 0)) return null;
      const b = spot * fx.USD;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.USD;
      return {
        title: 'Gold Price Today in the USA \u2014 24K $' + wgFmt2(g(24)) + '/g, $' + wgFmt2(g(24) * TROY) + '/oz (' + D.short + ')',
        desc: 'Gold price today in the USA (' + D.short + '): 24K $' + wgFmt2(g(24)) + ' per gram and $' + wgFmt2(g(24) * TROY) + ' per troy ounce \u2014 spot-derived values in dollars, updated several times a day.',
        h1: 'Gold Price Today in the <span class="g">USA</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 United States',
        headline: '$' + wgFmt2(g(24)),
        subline: 'Per troy ounce: $' + wgFmt2(g(24) * TROY) + ' \u00B7 22K: $' + wgFmt2(g(22)) + ' per gram \u00B7 18K: $' + wgFmt2(g(18)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', '$' + wgFmt2(g(24)), '$' + wgFmt2(g(24) * TROY)],
          ['22K', '$' + wgFmt2(g(22)), '$' + wgFmt2(g(22) * TROY)],
          ['21K', '$' + wgFmt2(g(21)), '$' + wgFmt2(g(21) * TROY)],
          ['18K', '$' + wgFmt2(g(18)), '$' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>$' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>The United States prices gold off the New York spot market in dollars per troy ounce; the table converts that benchmark into per-gram prices for the karats American buyers meet most \u2014 24K for bars and coins, and 22K, 21K and 18K for jewellery. Most US jewellery is 14K, chosen because the harder alloy wears better day to day.</p><p>The values shown are metal values from the spot price. Coin dealers add a premium over spot, jewellers add their margin, and sales tax on gold depends on your state \u2014 many states exempt bullion, others tax it.</p>',
        faq: [
          ['Why is most US jewellery 14K?', '14K gold is 58.5% pure gold alloyed with harder metals, so it resists scratches and wear better than 18K or 24K. It became the standard for everyday American jewellery.'],
          ['How much over spot do gold coins sell for?', 'Popular bullion coins like the American Eagle usually sell a few percent above the spot price; rarer or collectible coins can carry much larger premiums.'],
          ['Is there sales tax on gold in the US?', 'It depends on the state. Many states exempt investment bullion from sales tax, others tax it fully or above a threshold \u2014 check your state\u2019s rule before a large purchase.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'philippines', name: 'Philippines', make() {
      if (!(fx.PHP > 0)) return null;
      const b = spot * fx.PHP;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.PHP;
      return {
        title: 'Gold Rate Today in the Philippines \u2014 24K \u20B1' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in the Philippines (' + D.short + '): 24K \u20B1' + wgFmt2(g(24)) + ' per gram, 22K \u20B1' + wgFmt2(g(22)) + ', 18K \u20B1' + wgFmt2(g(18)) + ' \u2014 spot-derived estimates in pesos, updated several times a day.',
        h1: 'Gold Rate Today in the <span class="g">Philippines</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Philippines',
        headline: '\u20B1' + wgFmt2(g(24)),
        subline: 'Per troy ounce: \u20B1' + wgFmt2(g(24) * TROY) + ' \u00B7 22K: \u20B1' + wgFmt2(g(22)) + ' per gram \u00B7 18K: \u20B1' + wgFmt2(g(18)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', '\u20B1' + wgFmt2(g(24)), '\u20B1' + wgFmt2(g(24) * TROY)],
          ['22K', '\u20B1' + wgFmt2(g(22)), '\u20B1' + wgFmt2(g(22) * TROY)],
          ['21K', '\u20B1' + wgFmt2(g(21)), '\u20B1' + wgFmt2(g(21) * TROY)],
          ['18K', '\u20B1' + wgFmt2(g(18)), '\u20B1' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>\u20B1' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Gold is woven into Filipino life \u2014 as alahas, the jewellery worn and gifted at weddings and christenings, and as a savings habit that the pawnshop in every town makes easy to turn back into cash when money is needed. Prices across the Philippines follow the international market converted into pesos, and are quoted per gram.</p><p>Most Filipino jewellery is 18K, chosen because the harder alloy stands up to daily wear; the softer high-karat pieces sold as \u201CSaudi gold\u201D \u2014 much of it carried home by OFWs from the Gulf \u2014 are usually 21K or 22K. The values above are spot-derived metal values: jewellers add making charges when you buy, and pawnshops lend below the metal value when you pawn.</p>',
        faq: [
          ['Which karat is most common in the Philippines?', '18K for everyday jewellery, because it is harder and more durable. Higher-karat pieces sold as Saudi gold are usually 21K or 22K, and 24K is traded as bars and coins.'],
          ['How do pawnshops value gold?', 'The pawnshop weighs the piece, checks its karat, and lends a portion of the day\u2019s per-gram metal value. Appraisal and loan values sit below the selling price \u2014 the gap covers their risk and costs.'],
          ['Are these the prices in Manila jewellery shops?', 'No \u2014 they are spot-derived estimates of the metal value in pesos. Shops add making charges (labour) on top, so the tag price will be higher.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'qatar', name: 'Qatar', make() {
      if (!(fx.QAR > 0)) return null;
      const b = spot * fx.QAR;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.QAR;
      return {
        title: 'Gold Rate Today in Qatar \u2014 24K QAR ' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Qatar (' + D.short + '): 24K QAR ' + wgFmt2(g(24)) + ' per gram, 22K QAR ' + wgFmt2(g(22)) + ', 21K QAR ' + wgFmt2(g(21)) + ' \u2014 spot-derived estimates in riyals, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Qatar</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Qatar',
        headline: 'QAR ' + wgFmt2(g(24)),
        subline: 'Per troy ounce: QAR ' + wgFmt2(g(24) * TROY) + ' \u00B7 22K: QAR ' + wgFmt2(g(22)) + ' per gram \u00B7 21K: QAR ' + wgFmt2(g(21)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', 'QAR ' + wgFmt2(g(24)), 'QAR ' + wgFmt2(g(24) * TROY)],
          ['22K', 'QAR ' + wgFmt2(g(22)), 'QAR ' + wgFmt2(g(22) * TROY)],
          ['21K', 'QAR ' + wgFmt2(g(21)), 'QAR ' + wgFmt2(g(21) * TROY)],
          ['18K', 'QAR ' + wgFmt2(g(18)), 'QAR ' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>QAR ' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Doha\u2019s Gold Souq, a short walk from Souq Waqif, is the heart of Qatar\u2019s gold trade \u2014 rows of shops selling the heavy bridal sets and bangles the region is known for, with more gold counters in every major mall. Prices follow the international spot market converted into Qatari riyals, and Qatar charges no VAT on gold.</p><p>Jewellery here is most often 22K or 21K, while 24K is traded as bars and coins. The values above are spot-derived estimates of the metal value; each shop adds a making charge per gram on top.</p>',
        faq: [
          ['Which karat is most popular in Qatar?', '22K and 21K for jewellery \u2014 21K is the classic Gulf choice for bridal sets, while 24K is bought mainly as bars and coins.'],
          ['Is there VAT on gold in Qatar?', 'No. Qatar has not introduced VAT, so you pay the metal value plus the jeweller\u2019s making charge, with no value-added tax on top.'],
          ['Are these the exact Gold Souq prices?', 'No \u2014 they are spot-derived estimates of the metal value. Each shop adds its own making charge per gram, so it is worth comparing that charge between shops.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'kuwait', name: 'Kuwait', make() {
      if (!(fx.KWD > 0)) return null;
      const b = spot * fx.KWD;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.KWD;
      return {
        title: 'Gold Rate Today in Kuwait \u2014 24K KWD ' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Kuwait (' + D.short + '): 24K KWD ' + wgFmt2(g(24)) + ' per gram, 22K KWD ' + wgFmt2(g(22)) + ', 21K KWD ' + wgFmt2(g(21)) + ' \u2014 spot-derived estimates in dinars, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Kuwait</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Kuwait',
        headline: 'KWD ' + wgFmt2(g(24)),
        subline: 'Per troy ounce: KWD ' + wgFmt2(g(24) * TROY) + ' \u00B7 22K: KWD ' + wgFmt2(g(22)) + ' per gram \u00B7 21K: KWD ' + wgFmt2(g(21)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', 'KWD ' + wgFmt2(g(24)), 'KWD ' + wgFmt2(g(24) * TROY)],
          ['22K', 'KWD ' + wgFmt2(g(22)), 'KWD ' + wgFmt2(g(22) * TROY)],
          ['21K', 'KWD ' + wgFmt2(g(21)), 'KWD ' + wgFmt2(g(21) * TROY)],
          ['18K', 'KWD ' + wgFmt2(g(18)), 'KWD ' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>KWD ' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Kuwait\u2019s gold trade centres on the old gold market in Kuwait City, around the Mubarakiya souq, where Kuwaiti, Indian and Gulf designs are sold side by side. Because the Kuwaiti dinar is the world\u2019s highest-valued currency unit, per-gram prices look small in dinars \u2014 the gold underneath is the same international price, converted.</p><p>Most jewellery in Kuwait is 21K, with 22K also common and 24K traded as bars and coins. The values above are spot-derived estimates of the metal value; jewellers add making charges per gram on top.</p>',
        faq: [
          ['Why do Kuwait gold prices look so low?', 'They only look low \u2014 one Kuwaiti dinar is worth more than three US dollars, so the same gram of gold needs far fewer dinars. The metal value is the international price, just in a very strong currency.'],
          ['Which karat is most popular in Kuwait?', '21K for most jewellery, as across the Gulf; 22K is also widely sold, and 24K is bought mainly as bars and coins.'],
          ['Are these the exact souq prices?', 'No \u2014 they are spot-derived estimates of the metal value. Shops add making charges per gram, which vary with the design.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'oman', name: 'Oman', make() {
      if (!(fx.OMR > 0)) return null;
      const b = spot * fx.OMR;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.OMR;
      return {
        title: 'Gold Rate Today in Oman \u2014 24K OMR ' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Oman (' + D.short + '): 24K OMR ' + wgFmt2(g(24)) + ' per gram, 22K OMR ' + wgFmt2(g(22)) + ', 21K OMR ' + wgFmt2(g(21)) + ' \u2014 spot-derived estimates in rials, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Oman</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Oman',
        headline: 'OMR ' + wgFmt2(g(24)),
        subline: 'Per troy ounce: OMR ' + wgFmt2(g(24) * TROY) + ' \u00B7 22K: OMR ' + wgFmt2(g(22)) + ' per gram \u00B7 21K: OMR ' + wgFmt2(g(21)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', 'OMR ' + wgFmt2(g(24)), 'OMR ' + wgFmt2(g(24) * TROY)],
          ['22K', 'OMR ' + wgFmt2(g(22)), 'OMR ' + wgFmt2(g(22) * TROY)],
          ['21K', 'OMR ' + wgFmt2(g(21)), 'OMR ' + wgFmt2(g(21) * TROY)],
          ['18K', 'OMR ' + wgFmt2(g(18)), 'OMR ' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>OMR ' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>The Muttrah Gold Souq in Muscat, under its carved wooden ceilings near the corniche, is one of the oldest markets in the Arab world \u2014 and still where many Omanis buy bridal gold, alongside the jewellers of Salalah, Sohar and Nizwa. Prices follow the international spot market converted into Omani rials, another of the world\u2019s strong currencies, so per-gram figures look small.</p><p>Jewellery in Oman is most often 22K or 21K; 24K is traded as bars and coins. The values above are spot-derived estimates of the metal value \u2014 shops add making charges, and jewellery carries 5% VAT in Oman.</p>',
        faq: [
          ['Is VAT charged on gold in Oman?', 'Jewellery carries Oman\u2019s 5% VAT. Investment-grade gold bars and coins that meet the official purity conditions are exempt \u2014 ask the jeweller which applies to your purchase.'],
          ['Which karat is most popular in Oman?', '22K and 21K for jewellery and bridal sets; 24K is bought mainly as bars and coins.'],
          ['Are these the exact Muttrah souq prices?', 'No \u2014 they are spot-derived estimates of the metal value. Shops add making charges per gram, and jewellery prices also include VAT.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'sri-lanka', name: 'Sri Lanka', make() {
      if (!(fx.LKR > 0)) return null;
      const b = spot * fx.LKR;
      const g = (k) => Math.round(K(b, k));
      const sv = svAed * fx.LKR;
      return {
        title: 'Gold Rate Today in Sri Lanka \u2014 24K Rs ' + wgFmt0(g(24)) + '/g, Rs ' + wgFmt0(g(24) * 8) + '/sovereign (' + D.short + ')',
        desc: 'Gold rate today in Sri Lanka (' + D.short + '): 24K Rs ' + wgFmt0(g(24)) + ' per gram and Rs ' + wgFmt0(g(24) * 8) + ' per sovereign (8 g), 22K Rs ' + wgFmt0(g(22)) + ' per gram \u2014 spot-derived estimates in rupees, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Sri Lanka</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Sri Lanka',
        headline: 'Rs ' + wgFmt0(g(24)),
        subline: 'Per sovereign (8 g): Rs ' + wgFmt0(g(24) * 8) + ' \u00B7 22K: Rs ' + wgFmt0(g(22)) + ' per gram \u00B7 Per 10 grams: Rs ' + wgFmt0(g(24) * 10),
        table: wgTable(['Karat', 'Per gram', 'Per sovereign (8 g)'], [
          ['24K', 'Rs ' + wgFmt0(g(24)), 'Rs ' + wgFmt0(g(24) * 8)],
          ['22K', 'Rs ' + wgFmt0(g(22)), 'Rs ' + wgFmt0(g(22) * 8)],
          ['21K', 'Rs ' + wgFmt0(g(21)), 'Rs ' + wgFmt0(g(21) * 8)],
          ['18K', 'Rs ' + wgFmt0(g(18)), 'Rs ' + wgFmt0(g(18) * 8)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>Rs ' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>In Sri Lanka, gold is still measured the traditional way: in sovereigns. One sovereign is 8 grams, and it is the unit of dowries, gifts and the gold pawned and redeemed in every town. Colombo\u2019s Sea Street in Pettah is the island\u2019s gold-trading heart, where the day\u2019s rate spreads to jewellers across the country.</p><p>Most Sri Lankan jewellery is 22K. The values above are spot-derived estimates of the metal value in rupees \u2014 actual Colombo retail prices sit higher, because import taxes and duties are added on top of the international price, before the jeweller\u2019s making charge.</p>',
        faq: [
          ['What is a sovereign of gold in Sri Lanka?', 'One sovereign is 8 grams of gold. It is the traditional unit for coins, gifts and dowry gold in Sri Lanka \u2014 the same weight as one pavan in South India.'],
          ['Why are Colombo shop prices higher than this page?', 'Sri Lanka adds import taxes and duties to the international gold price, and jewellers then add making charges. This page shows the spot-derived metal value, so shop prices will be above it.'],
          ['Which karat is standard in Sri Lanka?', '22K is the standard for jewellery and bridal gold; 24K is traded as bars and coins.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt0 };
    } },
    { slug: 'nepal', name: 'Nepal', make() {
      if (!(fx.NPR > 0)) return null;
      const b = spot * fx.NPR;
      const g = (k) => Math.round(K(b, k));
      const sv = svAed * fx.NPR;
      return {
        title: 'Gold Rate Today in Nepal \u2014 24K Rs ' + wgFmt0(g(24) * WG_TOLA) + '/tola, Rs ' + wgFmt0(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Nepal (' + D.short + '): 24K Rs ' + wgFmt0(g(24) * WG_TOLA) + ' per tola and Rs ' + wgFmt0(g(24)) + ' per gram \u2014 spot-derived estimates in rupees, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Nepal</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Nepal',
        headline: 'Rs ' + wgFmt0(g(24)),
        subline: 'Per tola (11.66 g): Rs ' + wgFmt0(g(24) * WG_TOLA) + ' \u00B7 Per 10 grams: Rs ' + wgFmt0(g(24) * 10) + ' \u00B7 22K: Rs ' + wgFmt0(g(22)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per tola', 'Per 10 g'], [
          ['24K', 'Rs ' + wgFmt0(g(24)), 'Rs ' + wgFmt0(g(24) * WG_TOLA), 'Rs ' + wgFmt0(g(24) * 10)],
          ['22K', 'Rs ' + wgFmt0(g(22)), 'Rs ' + wgFmt0(g(22) * WG_TOLA), 'Rs ' + wgFmt0(g(22) * 10)],
          ['21K', 'Rs ' + wgFmt0(g(21)), 'Rs ' + wgFmt0(g(21) * WG_TOLA), 'Rs ' + wgFmt0(g(21) * 10)],
          ['18K', 'Rs ' + wgFmt0(g(18)), 'Rs ' + wgFmt0(g(18) * WG_TOLA), 'Rs ' + wgFmt0(g(18) * 10)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>Rs ' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Nepal prices gold per tola \u2014 11.66 grams \u2014 the unit jewellers from Kathmandu\u2019s New Road to Pokhara quote first, with per-gram and per-10-gram rates alongside. Each morning the Federation of Nepal Gold and Silver Dealers\u2019 Association announces the local market rate, built from the international price, the exchange rate and import duty.</p><p>Buyers in Nepal look for the hallmark stamp on fine (\u201Cchhapawal\u201D) gold, which certifies purity; traditional tejabi gold is tested rather than hallmarked. The values above are spot-derived estimates of the metal value in rupees, so the federation\u2019s announced rate and shop prices \u2014 which add duty and making charges (jarti) \u2014 will sit above them.</p>',
        faq: [
          ['How many grams are in one tola in Nepal?', 'One tola is 11.66 grams (exactly 11.6638 g). Nepal\u2019s jewellers quote gold per tola first, then per gram and per 10 grams.'],
          ['What is hallmark (chhapawal) gold?', 'Chhapawal gold carries an official hallmark certifying its purity, and it trades at the full fine-gold rate. Tejabi gold is older, acid-tested gold without a hallmark, and usually sells at a small discount.'],
          ['Why does the shop rate differ from this page?', 'The local rate announced by the gold dealers\u2019 federation includes import duty and charges on top of the international conversion, and jewellers add making charges (jarti). This page shows the spot-derived metal value only.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt0 };
    } },
    { slug: 'bangladesh', name: 'Bangladesh', make() {
      if (!(fx.BDT > 0)) return null;
      const b = spot * fx.BDT;
      const g = (k) => Math.round(K(b, k));
      const sv = svAed * fx.BDT;
      return {
        title: 'Gold Rate Today in Bangladesh \u2014 24K Tk ' + wgFmt0(g(24) * WG_TOLA) + '/bhori, Tk ' + wgFmt0(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Bangladesh (' + D.short + '): 24K Tk ' + wgFmt0(g(24) * WG_TOLA) + ' per bhori and Tk ' + wgFmt0(g(24)) + ' per gram, 22K Tk ' + wgFmt0(g(22)) + ' per gram \u2014 spot-derived estimates in taka, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Bangladesh</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Bangladesh',
        headline: 'Tk ' + wgFmt0(g(24)),
        subline: 'Per bhori (11.66 g): Tk ' + wgFmt0(g(24) * WG_TOLA) + ' \u00B7 Per 10 grams: Tk ' + wgFmt0(g(24) * 10) + ' \u00B7 22K: Tk ' + wgFmt0(g(22)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per bhori', 'Per 10 g'], [
          ['24K', 'Tk ' + wgFmt0(g(24)), 'Tk ' + wgFmt0(g(24) * WG_TOLA), 'Tk ' + wgFmt0(g(24) * 10)],
          ['22K', 'Tk ' + wgFmt0(g(22)), 'Tk ' + wgFmt0(g(22) * WG_TOLA), 'Tk ' + wgFmt0(g(22) * 10)],
          ['21K', 'Tk ' + wgFmt0(g(21)), 'Tk ' + wgFmt0(g(21) * WG_TOLA), 'Tk ' + wgFmt0(g(21) * 10)],
          ['18K', 'Tk ' + wgFmt0(g(18)), 'Tk ' + wgFmt0(g(18) * WG_TOLA), 'Tk ' + wgFmt0(g(18) * 10)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>Tk ' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Bangladesh still weighs its gold the traditional way \u2014 in bhori (also spelled vori), the unit behind almost every wedding purchase and family gift of gold in the country. One bhori is 11.66 grams, and it is the first figure jewellers from Dhaka\u2019s Baitul Mukarram and New Market to Chattogram and Sylhet quote, with per-gram rates alongside.</p><p>The Bangladesh Jewellers Association (BAJUS) announces the local market price, built from the international rate plus import costs, taxes and trade margins \u2014 so its per-bhori price sits above the spot conversion shown here. Most Bangladeshi jewellery is 22K, with 21K and 18K also widely sold. The values above are spot-derived estimates of the metal value in taka only.</p>',
        faq: [
          ['How many grams are in one bhori?', 'One bhori (vori) is 11.664 grams \u2014 traditionally 16 ana. Bangladeshi jewellers quote gold per bhori first, then per gram and per 10 grams.'],
          ['Why is the BAJUS price higher than this page?', 'The price announced by the Bangladesh Jewellers Association includes import duty, VAT and trade margins on top of the international conversion. This page shows the spot-derived metal value only, so the BAJUS rate and shop prices will be above it.'],
          ['Which karat is standard in Bangladesh?', '22K is the most common karat for jewellery in Bangladesh; 21K and 18K are also widely sold, and 24K is traded as bars and coins.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt0 };
    } },
    { slug: 'singapore', name: 'Singapore', make() {
      if (!(fx.SGD > 0)) return null;
      const b = spot * fx.SGD;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.SGD;
      return {
        title: 'Gold Rate Today in Singapore \u2014 24K S$' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Singapore (' + D.short + '): 24K S$' + wgFmt2(g(24)) + ' per gram, 22K (916) S$' + wgFmt2(g(22)) + ', 18K S$' + wgFmt2(g(18)) + ' \u2014 spot-derived estimates in Singapore dollars, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Singapore</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Singapore',
        headline: 'S$' + wgFmt2(g(24)),
        subline: 'Per troy ounce: S$' + wgFmt2(g(24) * TROY) + ' \u00B7 22K (916): S$' + wgFmt2(g(22)) + ' per gram \u00B7 18K: S$' + wgFmt2(g(18)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', 'S$' + wgFmt2(g(24)), 'S$' + wgFmt2(g(24) * TROY)],
          ['22K', 'S$' + wgFmt2(g(22)), 'S$' + wgFmt2(g(22) * TROY)],
          ['21K', 'S$' + wgFmt2(g(21)), 'S$' + wgFmt2(g(21) * TROY)],
          ['18K', 'S$' + wgFmt2(g(18)), 'S$' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>S$' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Singapore is one of Asia\u2019s gold-trading hubs, and its gold shops \u2014 along Serangoon Road in Little India, in Chinatown and in malls across the island \u2014 quote prices per gram in Singapore dollars, straight off the international market. Look at any piece of local jewellery and you will likely see the stamp \u201C916\u201D: that is 22K, the standard purity for jewellery in Singapore.</p><p>Singapore also keeps investment gold attractive: bars and coins that meet the investment precious metal conditions are exempt from GST, while jewellery carries GST plus the shop\u2019s workmanship charge. The values above are spot-derived estimates of the metal value only.</p>',
        faq: [
          ['What does 916 mean on Singapore gold?', '916 means 91.6% pure gold \u2014 that is 22K. It is the standard stamp and purity for jewellery sold in Singapore.'],
          ['Is there GST on gold in Singapore?', 'Investment-grade gold bars and coins that meet the official purity and form conditions are exempt from GST. Jewellery is not exempt \u2014 GST applies, on top of the metal value and workmanship charge.'],
          ['Are these the exact prices in Little India shops?', 'No \u2014 they are spot-derived estimates of the metal value in Singapore dollars. Shops add a workmanship charge per piece or per gram, and GST on jewellery, so the price you pay will be higher.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'malaysia', name: 'Malaysia', make() {
      if (!(fx.MYR > 0)) return null;
      const b = spot * fx.MYR;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.MYR;
      return {
        title: 'Gold Rate Today in Malaysia \u2014 24K RM ' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Malaysia (' + D.short + '): 24K RM ' + wgFmt2(g(24)) + ' per gram, 22K (916) RM ' + wgFmt2(g(22)) + ', 18K RM ' + wgFmt2(g(18)) + ' \u2014 spot-derived estimates in ringgit, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Malaysia</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Malaysia',
        headline: 'RM ' + wgFmt2(g(24)),
        subline: 'Per troy ounce: RM ' + wgFmt2(g(24) * TROY) + ' \u00B7 22K (916): RM ' + wgFmt2(g(22)) + ' per gram \u00B7 18K: RM ' + wgFmt2(g(18)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', 'RM ' + wgFmt2(g(24)), 'RM ' + wgFmt2(g(24) * TROY)],
          ['22K', 'RM ' + wgFmt2(g(22)), 'RM ' + wgFmt2(g(22) * TROY)],
          ['21K', 'RM ' + wgFmt2(g(21)), 'RM ' + wgFmt2(g(21) * TROY)],
          ['18K', 'RM ' + wgFmt2(g(18)), 'RM ' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>RM ' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Malaysia quotes gold the simple way: per gram, in ringgit. Walk into a kedai emas in Kuala Lumpur\u2019s Jalan Masjid India, in Penang or in any town in between, and the board shows the day\u2019s per-gram price for each purity \u2014 above all \u201Cemas 916\u201D, the 22K gold that is Malaysia\u2019s standard for jewellery, wedding gifts and saving.</p><p>On top of the gold value, Malaysian jewellers charge a workmanship fee called upah, which varies with the design and is sometimes negotiable; 24K is traded as bars, wafers and dinar coins. The values above are spot-derived estimates of the metal value in ringgit only.</p>',
        faq: [
          ['What is emas 916 in Malaysia?', 'Emas 916 is gold of 91.6% purity \u2014 22K. It is the standard jewellery gold in Malaysia, and the purity most kedai emas quote first.'],
          ['What is upah on Malaysian gold?', 'Upah is the workmanship charge the jeweller adds per gram or per piece on top of the gold\u2019s value. It depends on the design\u2019s complexity and differs between shops, so it is worth asking before you buy.'],
          ['Are these the exact kedai emas prices?', 'No \u2014 they are spot-derived estimates of the metal value in ringgit. Shops add the upah workmanship charge, so the price you pay will be higher.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'canada', name: 'Canada', make() {
      if (!(fx.CAD > 0)) return null;
      const b = spot * fx.CAD;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.CAD;
      return {
        title: 'Gold Rate Today in Canada \u2014 24K C$' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Canada (' + D.short + '): 24K C$' + wgFmt2(g(24)) + ' per gram, 22K C$' + wgFmt2(g(22)) + ', 18K C$' + wgFmt2(g(18)) + ' \u2014 spot-derived estimates in Canadian dollars, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Canada</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Canada',
        headline: 'C$' + wgFmt2(g(24)),
        subline: 'Per troy ounce: C$' + wgFmt2(g(24) * TROY) + ' \u00B7 22K: C$' + wgFmt2(g(22)) + ' per gram \u00B7 18K: C$' + wgFmt2(g(18)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', 'C$' + wgFmt2(g(24)), 'C$' + wgFmt2(g(24) * TROY)],
          ['22K', 'C$' + wgFmt2(g(22)), 'C$' + wgFmt2(g(22) * TROY)],
          ['21K', 'C$' + wgFmt2(g(21)), 'C$' + wgFmt2(g(21) * TROY)],
          ['18K', 'C$' + wgFmt2(g(18)), 'C$' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>C$' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Canada prices gold off the international spot market in Canadian dollars per troy ounce; the table above converts that benchmark into per-gram prices. Canada is also a gold country in its own right \u2014 a top mining producer, and home of the Royal Canadian Mint, whose Maple Leaf coins are struck in 99.99% pure (24K) gold.</p><p>Most Canadian jewellery is 14K or 18K, the harder alloys suiting everyday wear. The values shown are spot-derived metal values: bullion dealers add a premium over spot, and jewellers add their margin on top.</p>',
        faq: [
          ['Is there tax on gold bullion in Canada?', 'Pure gold bullion (99.5% pure or better, in bar, ingot, wafer or qualifying coin form) is treated as a financial instrument and is exempt from GST/HST. Jewellery is taxed at your province\u2019s rate.'],
          ['What is a Canadian Maple Leaf gold coin?', 'It is the Royal Canadian Mint\u2019s flagship bullion coin, struck in 99.99% pure gold (24K) since 1979 and recognised by dealers worldwide.'],
          ['Which karat is most jewellery in Canada?', '14K and 18K for everyday jewellery, because the alloys are harder and wear better; 24K is bought as bars and bullion coins.']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } },
    { slug: 'australia', name: 'Australia', make() {
      if (!(fx.AUD > 0)) return null;
      const b = spot * fx.AUD;
      const g = (k) => Math.round(K(b, k) * 100) / 100;
      const sv = svAed * fx.AUD;
      return {
        title: 'Gold Rate Today in Australia \u2014 24K A$' + wgFmt2(g(24)) + '/g (' + D.short + ')',
        desc: 'Gold rate today in Australia (' + D.short + '): 24K A$' + wgFmt2(g(24)) + ' per gram, 22K A$' + wgFmt2(g(22)) + ', 18K A$' + wgFmt2(g(18)) + ' \u2014 spot-derived estimates in Australian dollars, updated several times a day.',
        h1: 'Gold Rate Today in <span class="g">Australia</span>',
        headlabel: '24K Gold \u00B7 Per Gram \u00B7 Australia',
        headline: 'A$' + wgFmt2(g(24)),
        subline: 'Per troy ounce: A$' + wgFmt2(g(24) * TROY) + ' \u00B7 22K: A$' + wgFmt2(g(22)) + ' per gram \u00B7 18K: A$' + wgFmt2(g(18)) + ' per gram',
        table: wgTable(['Karat', 'Per gram', 'Per troy ounce'], [
          ['24K', 'A$' + wgFmt2(g(24)), 'A$' + wgFmt2(g(24) * TROY)],
          ['22K', 'A$' + wgFmt2(g(22)), 'A$' + wgFmt2(g(22) * TROY)],
          ['21K', 'A$' + wgFmt2(g(21)), 'A$' + wgFmt2(g(21) * TROY)],
          ['18K', 'A$' + wgFmt2(g(18)), 'A$' + wgFmt2(g(18) * TROY)]]),
        silver: '<p class="silver-line">Silver (international spot): <b>A$' + wgFmt2(sv) + '</b> per gram</p>',
        source: APPROX_SRC,
        intro: '<p>Australia is one of the world\u2019s largest gold producers, and the Perth Mint refines much of what its mines dig up \u2014 so Australians follow the gold price in their own dollars per troy ounce. The table converts that price into per-gram rates for the karats sold here, from 24K investment bars down to jewellery gold.</p><p>Australian jewellery has its own tradition: alongside 18K you will find plenty of 9K, a hard-wearing everyday standard in Australia. Investment gold of 99.99% purity is GST-free; jewellery is not. The values above are spot-derived estimates of the metal value only.</p>',
        faq: [
          ['Is gold GST-free in Australia?', 'Investment-grade gold \u2014 99.99% pure and in an investment form, such as bars and qualifying coins \u2014 is GST-free in Australia. Jewellery does not qualify, so the 10% GST applies to it.'],
          ['Why is so much Australian jewellery 9K?', '9K gold (37.5% pure) is hard, durable and more affordable, and it has been an everyday jewellery standard in Australia for generations. 18K remains the premium jewellery choice.'],
          ['Are these the exact prices at Perth Mint or Sydney dealers?', 'No \u2014 they are spot-derived estimates of the metal value in Australian dollars. Dealers add a premium over spot on bars and coins, and jewellers add making charges (plus GST on jewellery).']],
        karats: [['24K', g(24)], ['22K', g(22)], ['21K', g(21)], ['18K', g(18)]],
        dispK24: g(24), dispSv: Math.round(sv * 100) / 100, fmtD: wgFmt2 };
    } }
  ];

  const NAVITEMS = [['/', 'Home'], ['/india/', 'India'], ['/saudi-arabia/', 'Saudi Arabia'], ['/pakistan/', 'Pakistan'], ['/uk/', 'UK'], ['/usa/', 'USA'], ['/philippines/', 'Philippines'], ['/qatar/', 'Qatar'], ['/kuwait/', 'Kuwait'], ['/oman/', 'Oman'], ['/sri-lanka/', 'Sri Lanka'], ['/nepal/', 'Nepal'], ['/bangladesh/', 'Bangladesh'], ['/singapore/', 'Singapore'], ['/malaysia/', 'Malaysia'], ['/canada/', 'Canada'], ['/australia/', 'Australia']];
  const LONGNAMES = { india: 'India', 'saudi-arabia': 'Saudi Arabia', pakistan: 'Pakistan', uk: 'the UK', usa: 'the USA', philippines: 'the Philippines', qatar: 'Qatar', kuwait: 'Kuwait', oman: 'Oman', 'sri-lanka': 'Sri Lanka', nepal: 'Nepal', bangladesh: 'Bangladesh', singapore: 'Singapore', malaysia: 'Malaysia', canada: 'Canada', australia: 'Australia' };
  /* Occasion-banner rate line per country page (v27): the page's own
     baked 24K rate in its own unit — Pakistan quotes per tola. */
  function occRateLine(slug, data) {
    const v = data.fmtD(data.dispK24);
    switch (slug) {
      case 'india': return 'Starting 2027 at 24K \u20B9' + v + '/g in India';
      case 'saudi-arabia': return 'Starting 2027 at 24K SAR ' + v + '/g in Saudi Arabia';
      case 'pakistan': return 'Starting 2027 at 24K Rs ' + data.fmtD(data.dispK24 * WG_TOLA) + '/tola in Pakistan';
      case 'uk': return 'Starting 2027 at 24K \u00A3' + v + '/g in the UK';
      case 'usa': return 'Starting 2027 at 24K $' + v + '/g in the USA';
      case 'philippines': return 'Starting 2027 at 24K \u20B1' + v + '/g in the Philippines';
      case 'qatar': return 'Starting 2027 at 24K QAR ' + v + '/g in Qatar';
      case 'kuwait': return 'Starting 2027 at 24K KWD ' + v + '/g in Kuwait';
      case 'oman': return 'Starting 2027 at 24K OMR ' + v + '/g in Oman';
      case 'sri-lanka': return 'Starting 2027 at 24K Rs ' + v + '/g in Sri Lanka';
      case 'nepal': return 'Starting 2027 at 24K Rs ' + data.fmtD(data.dispK24 * WG_TOLA) + '/tola in Nepal';
      case 'bangladesh': return 'Starting 2027 at 24K Tk ' + data.fmtD(data.dispK24 * WG_TOLA) + '/bhori in Bangladesh';
      case 'singapore': return 'Starting 2027 at 24K S$' + v + '/g in Singapore';
      case 'malaysia': return 'Starting 2027 at 24K RM ' + v + '/g in Malaysia';
      case 'canada': return 'Starting 2027 at 24K C$' + v + '/g in Canada';
      case 'australia': return 'Starting 2027 at 24K A$' + v + '/g in Australia';
      default: return '';
    }
  }
  let changed = false;
  for (const cfg of configs) {
    let data = null;
    try { data = cfg.make(); } catch (e) { console.error('WARN: country build failed for ' + cfg.slug + ': ' + e.message); }
    if (!data) { console.error('WARN: no data for country page /' + cfg.slug + '/ — skipping (nothing invented).'); continue; }
    const dir = path.join(REPO_ROOT, cfg.slug);
    const file = path.join(dir, 'index.html');
    const rolled = await wgRollPrev(file, D.short);
    const chip = wgChip(data.dispK24, rolled && rolled.p ? rolled.p.k24 : null, data.fmtD);
    const prevSnap = rolled ? rolled.p : null;
    const vFull = {};
    for (const [lab, val] of data.karats) vFull[WG_KKEY[lab]] = val;
    const wg = { d: D.short, v: { k24: vFull.k24, k22: vFull.k22, k21: vFull.k21, k18: vFull.k18, sv: data.dispSv }, p: prevSnap, pd: rolled ? rolled.pd : null };
    /* Today vs Yesterday for this page: the same ONE tabbed card as
       the homepage — a karat's tab renders only when the rolled
       snapshot holds a real previous-day value
       for it (older snapshots carry k24/sv only \u2014 the rest join
       from tomorrow). Silver gets a single per-gram row. */
    const ytEntries = [];
    const ytCfg = WG_YTCFG[cfg.slug];
    if (ytCfg) {
      for (const [lab, val] of data.karats) ytEntries.push({ key: lab.toLowerCase(), label: lab, table: wgYtTable(ytCfg.w, val, prevSnap ? prevSnap[WG_KKEY[lab]] : null, ytCfg.fmt, ytCfg.rnd) });
      ytEntries.push({ key: 'silver', label: 'Silver', table: wgYtTable([[1, '1 gram']], data.dispSv, prevSnap ? prevSnap.sv : null, ytCfg.svFmt, ytCfg.svRnd) });
    }
    const ytHtml = wgYtSection(ytEntries, 'Yesterday\u2019s rates are the last rates recorded on the previous day. The change is shown for each weight, in this country\u2019s own currency.');
    const canon = 'https://worldgoldratetoday.com/' + cfg.slug + '/';
    const nav = NAVITEMS.map(([href, lab]) => '<a href="' + href + '"' + (href === '/' + cfg.slug + '/' ? ' class="on"' : '') + '>' + lab + '</a>').join('');
    const others = configs.filter((c) => c.slug !== cfg.slug);
    const subs = {
      TITLE: data.title, DESC: data.desc, CANON: canon,
      CRUMBJSON: wgCrumbJson(LONGNAMES[cfg.slug] || cfg.name, canon), FAQJSON: wgFaqJson(data.faq),
      NAV: nav, CRUMBNAME: cfg.crumb || cfg.name, H1: data.h1,
      DATELINE: 'Rates for ' + D.full + ' \u00B7 refreshed several times a day',
      HEADLABEL: data.headlabel, HEADLINE: data.headline, CHIP: chip, SUBLINE: data.subline,
      TABLE: data.table, SILVER: data.silver,
      SOURCE: '<div class="srcbox">' + data.source + '</div>',
      INTRO: data.intro, FAQ: wgFaqHtml(data.faq),
      ALSOLINKS: others.map((c) => '<a href="/' + c.slug + '/">' + c.name + ' gold rate</a>').join(' \u00B7 ') + ' \u00B7 <a href="/">Home</a>',
      FOOTLINKS: others.map((c) => '<a href="/' + c.slug + '/">' + c.name + ' gold rate</a>').join(''),
      WGDATA: JSON.stringify(wg),
      YTABLES: ytHtml,
      OCCSCENE: cfg.slug === 'india' ? 'india' : 'world',
      OCCRATE: occRateLine(cfg.slug, data)
    };
    let page = template;
    for (const [k, v] of Object.entries(subs)) page = page.split('{{' + k + '}}').join(String(v));
    if (page.includes('{{')) { console.error('WARN: unresolved token in /' + cfg.slug + '/ — skipping write.'); continue; }
    await mkdir(dir, { recursive: true });
    let old = null;
    try { old = await readFile(file, 'utf8'); } catch (e) { /* first build */ }
    if (old !== page) { await writeFile(file, page, 'utf8'); changed = true; console.log('Country page updated: /' + cfg.slug + '/ (24K ' + data.dispK24 + '/g)'); }
  }

  /* sitemap: homepage + country pages, lastmod = today (Dubai) */
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const smUrls = [['https://worldgoldratetoday.com/', '1.0']].concat(configs.map((c) => ['https://worldgoldratetoday.com/' + c.slug + '/', '0.9'])).concat([['https://worldgoldratetoday.com/gold-price-history/', '0.8']]);
  const sm = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    smUrls.map(([loc, pr]) => '  <url>\n    <loc>' + loc + '</loc>\n    <lastmod>' + iso + '</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>' + pr + '</priority>\n  </url>').join('\n') + '\n</urlset>\n';
  const smFile = path.join(REPO_ROOT, 'sitemap.xml');
  let oldSm = null;
  try { oldSm = await readFile(smFile, 'utf8'); } catch (e) { /* create it */ }
  if (oldSm !== sm) { await writeFile(smFile, sm, 'utf8'); changed = true; console.log('Sitemap updated (' + smUrls.length + ' URLs, lastmod ' + iso + ').'); }

  /* Gold Graph page (/gold-price-history/): a static page whose baked
     GGDATA block carries the annual series 1800-2025 plus a "Today" point.
     Refresh only the Today point from the same snapshot. Fail-soft. */
  try {
    const ggFile = path.join(REPO_ROOT, 'gold-price-history', 'index.html');
    const ggOld = await readFile(ggFile, 'utf8');
    const ggNew = ggRefreshToday(ggOld, Math.round(spot * TROY / PEG * 100) / 100, D.short, parseInt(iso.slice(0, 4), 10));
    if (ggNew && ggNew !== ggOld) { await writeFile(ggFile, ggNew, 'utf8'); changed = true; console.log('Gold Graph page: Today point refreshed to $' + Math.round(spot * TROY / PEG) + '/oz.'); }
  } catch (e) { console.error('WARN: Gold Graph page refresh failed: ' + (e && e.message ? e.message : e)); }

  /* On GitHub Actions, commit + push the country pages and sitemap
     from inside the robot: the workflow's own commit step only adds
     index.html, so without this the generated pages would die with
     the runner. Locally (and in QC runs) the files are just written
     and the normal snapshot push carries them. Fail-soft. */
  if (changed && process.env.GITHUB_ACTIONS === 'true') {
    try {
      const paths = configs.map((c) => c.slug).concat(['sitemap.xml', 'gold-price-history']);
      const status = execFileSync('git', ['status', '--porcelain', '--'].concat(paths), { cwd: REPO_ROOT, encoding: 'utf8' });
      if (status.trim()) {
        execFileSync('git', ['add', '--'].concat(paths), { cwd: REPO_ROOT });
        execFileSync('git', ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=github-actions[bot]@users.noreply.github.com', 'commit', '-m', 'Auto-update: country pages + sitemap'], { cwd: REPO_ROOT });
        execFileSync('git', ['push'], { cwd: REPO_ROOT });
        console.log('Country pages + sitemap committed and pushed by the robot.');
      }
    } catch (e) { console.error('WARN: country-page self-commit failed (files remain written locally): ' + e.message); }
  }
}

main().catch((e) => fail(e && e.message ? e.message : String(e)));
