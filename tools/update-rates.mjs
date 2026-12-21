#!/usr/bin/env node
/**
 * update-rates.mjs — Dubai Gold Rate Today website auto-updater ("the robot").
 *
 * What it does (about 4x a day from GitHub Actions, see tools/README.md):
 *   1. GOLD SNAPSHOT — fetches the live international spot price of gold and
 *      silver (api.gold-api.com; backup: the fawazahmed0 currency dataset),
 *      converts at the fixed USD/AED peg 3.6725, and recomputes the Dubai
 *      retail snapshot embedded in index.html (the `var SNAP={...}` block,
 *      the page title / meta / visible dates) using the SAME premium and
 *      karat ratios the page itself uses (derived from the original
 *      20 Dec 2026 Dubai Jewellery Group snapshot). The page's own browser
 *      code still fetches a live price for every visitor; this snapshot is
 *      the fallback for anyone whose browser cannot fetch, and it is what
 *      search engines see.
 *   2. TRANSFER RATES — refreshes the `XRATES` block used by the
 *      "Send Money Home — Compare Today's Rates" section:
 *        - mid-market AED rates for INR/PKR/PHP/LKR from open.er-api.com
 *        - Aspora's published rates from aspora.com's public live-rates
 *          pages (INR and PHP — the only corridors Aspora publishes)
 *        - Wise's published rates from wise.com's public converter pages
 *      Botim and Remitly publish no public web rate (app-only), so the page
 *      shows no number for them — nothing is ever invented here: if a
 *      provider fetch fails, the previous checked value is kept.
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

  /* ---- 1) spot gold & silver ---- */
  const xau = await spot('XAU');
  const xag = await spot('XAG');
  if (!xau) fail('could not fetch a gold spot price from any source — leaving index.html untouched.');
  if (xau < 1000 || xau > 10000) fail('gold spot out of sane range: ' + xau);

  const spotAED = xau / TROY * PEG;
  const k24 = q25(spotAED * PREM);
  if (Math.abs(k24 - curK24) / curK24 > 0.25) {
    fail(`computed 24K ${k24} differs from current ${curK24} by >25% — refusing to publish (possible bad feed).`);
  }
  const k22 = q25(k24 * R22), k21 = q25(k24 * R21), k18 = q25(k24 * R18);
  let sv = null, sv925 = null;
  if (xag && xag > 5 && xag < 150) { sv = r2(xag / TROY * PEG); sv925 = r2(sv * 0.925); }
  const oldSv = snapM[1].match(/sv:([\d.]+)/), oldSv925 = snapM[1].match(/sv925:([\d.]+)/);
  if (sv === null) { sv = parseFloat(oldSv[1]); sv925 = parseFloat(oldSv925[1]); }

  const D = dubaiDates();
  const newSnap = `var SNAP={k24:${f2(k24)},k22:${f2(k22)},k21:${f2(k21)},k18:${f2(k18)},sv:${f2(sv)},sv925:${f2(sv925)},spot24:${f2(r2(spotAED))},spot22:${f2(r2(spotAED * RS22))}};`;

  let out = html;
  const rep = (re, to, what) => {
    if (!re.test(out)) fail('pattern not found for ' + what + ' — page structure changed, refusing to guess.');
    out = out.replace(re, to);
  };
  rep(/var SNAP=\{[^}]*\};/, newSnap, 'SNAP block');
  rep(/window\.GR_LABEL='today, \d{1,2} [A-Z][a-z]{2} \d{4}';/, `window.GR_LABEL='today, ${D.short}';`, 'GR_LABEL');
  rep(/<title>[\s\S]*?<\/title>/, `<title>Dubai Gold Rate Today \u2014 22K AED ${f2(k22)}, 24K AED ${f2(k24)} per Gram (${D.short})</title>`, 'title');
  rep(/<meta name="description" content="[^"]*">/,
    `<meta name="description" content="Dubai gold rate today, ${D.long}: 24K AED ${f2(k24)}/g, 22K AED ${f2(k22)}/g, 21K AED ${f2(k21)}/g, 18K AED ${f2(k18)}/g. Silver AED ${f2(sv)}/g. Compare the gold rate in 158 countries with Dubai, plus a making-charge calculator and currency converter.">`, 'meta description');
  rep(/<meta property="og:title" content="[^"]*">/,
    `<meta property="og:title" content="Dubai Gold Rate Today \u2014 22K AED ${f2(k22)}/g">`, 'og:title');
  rep(/snapshot of \d{1,2} \w+ \d{4}/, 'snapshot of ' + D.long, 'rateNote date');
  rep(/(<span id="pillDate">)[^<]*<\/span>/, '$1' + D.full + '</span>', 'pillDate');
  rep(/(<span id="lpUpdated">)Updated:[^<]*<\/span>/, '$1Updated: ' + D.short + ' \u00B7 Snapshot rate, Dubai</span>', 'lpUpdated');
  rep(/On \d{1,2} \w+ \d{4}, the Dubai gold rate is AED [\d.]+ per gram for 24K, AED [\d.]+ for 22K, AED [\d.]+ for 21K and AED [\d.]+ for 18K/,
    `On ${D.long}, the Dubai gold rate is AED ${f2(k24)} per gram for 24K, AED ${f2(k22)} for 22K, AED ${f2(k21)} for 21K and AED ${f2(k18)} for 18K`, 'JSON-LD FAQ 1');
  rep(/22K gold in Dubai is AED [\d.]+ per gram on \d{1,2} \w+ \d{4}\./,
    `22K gold in Dubai is AED ${f2(k22)} per gram on ${D.long}.`, 'JSON-LD FAQ 2');

  /* ---- 2) transfer rates ---- */
  const xrM = out.match(/\/\*XRATES-BEGIN\*\/([\s\S]*?)\/\*XRATES-END\*\//);
  if (!xrM) fail('XRATES block not found in index.html — refusing to guess.');
  let xr;
  try { xr = JSON.parse(xrM[1]); } catch (e) { fail('existing XRATES block is not valid JSON.'); }
  xr.mid = xr.mid || {}; xr.aspora = xr.aspora || {}; xr.wise = xr.wise || {};
  let xrChanged = false;

  try {
    const j = await fetchJSON('https://open.er-api.com/v6/latest/USD');
    if (j && j.result === 'success' && j.rates && j.rates.AED) {
      for (const c of ['INR', 'PKR', 'PHP', 'LKR']) {
        if (j.rates[c]) { xr.mid[c] = Math.round(j.rates[c] / j.rates.AED * 10000) / 10000; xrChanged = true; }
      }
    }
  } catch (e) { console.error('WARN: mid-market fetch failed, keeping previous values.'); }

  for (const c of ['INR', 'PHP']) {
    try {
      const page = await fetchText('https://www.aspora.com/live-currency-rates/aed-to-' + c.toLowerCase());
      const m = page.match(new RegExp('1 AED</span>[\\s\\S]{0,800}?(\\d+\\.\\d{2})\\s*' + c));
      if (m) { const v = parseFloat(m[1]); if (v > 0) { xr.aspora[c] = v; xrChanged = true; } }
      else console.error('WARN: Aspora ' + c + ' rate not found on page, keeping previous value.');
    } catch (e) { console.error('WARN: Aspora ' + c + ' fetch failed, keeping previous value.'); }
  }

  for (const c of ['INR', 'PKR', 'PHP', 'LKR']) {
    try {
      const page = await fetchText('https://wise.com/gb/currency-converter/aed-to-' + c.toLowerCase() + '-rate');
      const m = page.match(new RegExp('1 AED = ([\\d.]+) ' + c));
      if (m) { const v = parseFloat(m[1]); if (v > 0) { xr.wise[c] = v; xrChanged = true; } }
      else console.error('WARN: Wise ' + c + ' rate not found on page, keeping previous value.');
    } catch (e) { console.error('WARN: Wise ' + c + ' fetch failed, keeping previous value.'); }
  }

  if (xrChanged) xr.date = D.short;
  const newXr = '/*XRATES-BEGIN*/' + JSON.stringify(xr) + '/*XRATES-END*/';
  out = out.replace(/\/\*XRATES-BEGIN\*\/[\s\S]*?\/\*XRATES-END\*\//, newXr);

  /* ---- 3) write only if changed ---- */
  if (out === html) { console.log('No changes — index.html already up to date.'); return; }
  await writeFile(INDEX, out, 'utf8');
  console.log(`Updated index.html: 24K AED ${f2(k24)}/g (spot $${xau}), silver AED ${f2(sv)}/g, snapshot date ${D.long}; transfer rates ${xrChanged ? 'refreshed (' + xr.date + ')' : 'unchanged'}.`);
}

main().catch((e) => fail(e && e.message ? e.message : String(e)));
