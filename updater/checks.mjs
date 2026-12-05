/* agilenox-figures: the checks that keep the public figures on agilenox.in up to date by themselves.
   Runs on GitHub (see updater/run.mjs and .github/workflows/update-figures.yml). No keys, no passwords, no outside libraries.

   - Every job fetches ONLY from the official addresses in SOURCES, checks the figures, and keeps them
     only if every check passes. If a check fails, the last good figures stay and live/status.json says what failed.
   - It never changes a value. It only copies the official figures, with their dates.
   - agilenox.in copies the finished files in live/ (a small free Cloudflare Worker) and its pages read them.

   Sources (all allow reuse with credit; see README.md):
     Federal Reserve Board (H.10, H.15), U.S. EIA, BIS central bank policy rates, World Bank WDI, USGS earthquakes, NASA FIRMS fires. */

const VERSION = 'agilenox-figures 2.1 (5 Dec 2026)';
const UA = 'agilenox-figures/2.1 (official public statistics for agilenox.in)';
const HOSTS = new Set(['www.federalreserve.gov', 'www.eia.gov', 'stats.bis.org', 'api.worldbank.org', 'earthquake.usgs.gov', 'firms.modaps.eosdis.nasa.gov']);

/* Terms watch. Each source's own terms page, and the sentences in it that allow this use. The job "terms" reads them once a day
   (every hour while an alarm is on). If a sentence is gone, or a page cannot be read for TERMS_GRACE days, that source's jobs stop
   (its last good figures stay) and status.json shows "terms_alarm"; the GitHub run then fails once, so GitHub emails the owner.
   USGS and NASA FIRMS block automatic reading of their terms pages, so people re-read those by TERMS_RECHECK_BY. */
const TERMS_HOSTS = new Set(['www.federalreserve.gov', 'www.eia.gov', 'data.bis.org', 'www.worldbank.org']);
const TERMS = {
  fed: { name: 'Federal Reserve Board', url: 'https://www.federalreserve.gov/disclaimer.htm', jobs: ['h10week', 'fx', 'idx', 'h15'],
    need: ['is in the public domain and may be copied and distributed without permission'] },
  eia: { name: 'U.S. EIA', url: 'https://www.eia.gov/about/copyrights_reuse.php', jobs: ['eiaCost', 'eiaStocks'],
    need: ['publications are in the public domain', 'you may use and/or distribute any of our data'] },
  bis: { name: 'BIS', url: 'https://data.bis.org/help/legal', jobs: ['bis'],
    need: ['the use of the statistics is unrestricted, provided that'] },
  worldbank: { name: 'World Bank', url: 'https://www.worldbank.org/ext/en/legal/terms-conditions/datasets', jobs: ['wbCheck', 'wbOne'],
    need: ['these dataset terms shall prevail', 'creative commons attribution 4.0', 'you may use our application programming interfaces ("apis") to facilitate access to the datasets'] },
};
const TERMS_GRACE = 7;
const FED = 'https://www.federalreserve.gov/', DDP = FED + 'datadownload/Output.aspx?';
const SOURCES = {
  h10week: FED + 'releases/h10/current/default.htm',
  h10table: c => FED + `releases/h10/hist/dat00_${c}.htm`,
  h10idx: DDP + 'rel=H10&series=122e3bcb627e8e53f1bf72a1a09cfb81&lastobs=300&from=&to=&filetype=csv&label=include&layout=seriescolumn&type=package',
  h15week: FED + 'releases/h15/',
  h15tcm: DDP + 'rel=H15&series=bf17364827e38702b42a58cf8eaa3f78&lastobs=300&from=&to=&filetype=csv&label=include&layout=seriescolumn&type=package',
  eiaCost: 'https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=R1300____3&f=M',
  eiaStocks: 'https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&s=WCESTUS1&f=W',
  bis: from => `https://stats.bis.org/api/v1/data/WS_CBPOL/D.${RATES.map(r => r[0]).join('+')}?startPeriod=${from}&detail=dataonly&format=csv`,
  bisWho: `https://stats.bis.org/api/v1/data/WS_CBPOL/D.IN+US+XM+GB+JP+CN+BR+ID+ZA+KR?lastNObservations=1&format=csv`,
  wbSource: 'https://api.worldbank.org/v2/sources/2?format=json',
  wbMeta: c => `https://api.worldbank.org/v2/indicator/${c}?format=json`,
  wbData: (c, from) => `https://api.worldbank.org/v2/country/${WB_COUNTRIES.join(';')}/indicator/${c}?format=json&per_page=2000&date=${from}:2100`,
  quakes: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson',
  quakesNear: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.geojson',
  fires: ['https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_South_Asia_7d.csv',
          'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_South_Asia_7d.csv'],
};

/* [code, name, table page, row label on the weekly page, US$ per unit?] */
const FX = [['INR', 'Indian rupee', 'in', 'INDIA'], ['EUR', 'Euro', 'eu', 'EMU MEMBERS', 1], ['GBP', 'British pound', 'uk', 'UNITED KINGDOM', 1], ['JPY', 'Japanese yen', 'ja', 'JAPAN'],
  ['CNY', 'Chinese yuan', 'ch', 'CHINA, P.R.'], ['CHF', 'Swiss franc', 'sz', 'SWITZERLAND'], ['CAD', 'Canadian dollar', 'ca', 'CANADA'], ['AUD', 'Australian dollar', 'al', 'AUSTRALIA', 1],
  ['SGD', 'Singapore dollar', 'si', 'SINGAPORE'], ['HKD', 'Hong Kong dollar', 'hk', 'HONG KONG'], ['KRW', 'South Korean won', 'ko', 'SOUTH KOREA'], ['TWD', 'Taiwan dollar', 'ta', 'TAIWAN'],
  ['THB', 'Thai baht', 'th', 'THAILAND'], ['MYR', 'Malaysian ringgit', 'ma', 'MALAYSIA'], ['LKR', 'Sri Lankan rupee', 'sl', 'SRI LANKA'], ['BRL', 'Brazilian real', 'bz', 'BRAZIL'],
  ['MXN', 'Mexican peso', 'mx', 'MEXICO'], ['ZAR', 'South African rand', 'sf', 'SOUTH AFRICA'], ['SEK', 'Swedish krona', 'sd', 'SWEDEN'], ['NOK', 'Norwegian krone', 'no', 'NORWAY'],
  ['DKK', 'Danish krone', 'dn', 'DENMARK'], ['NZD', 'New Zealand dollar', 'nz', 'NEW ZEALAND', 1]];
const IDX = [['Broad', 'JRXWTFB_N.B', '1) BROAD'], ['Advanced economies', 'JRXWTFN_N.B', '2) AFE'], ['Emerging economies', 'JRXWTFO_N.B', '3) EME']];
const MATS = [['1M', 'RIFLGFCM01_N.B', '1-month'], ['3M', 'RIFLGFCM03_N.B', '3-month'], ['6M', 'RIFLGFCM06_N.B', '6-month'], ['1Y', 'RIFLGFCY01_N.B', '1-year'], ['2Y', 'RIFLGFCY02_N.B', '2-year'],
  ['3Y', 'RIFLGFCY03_N.B', '3-year'], ['5Y', 'RIFLGFCY05_N.B', '5-year'], ['7Y', 'RIFLGFCY07_N.B', '7-year'], ['10Y', 'RIFLGFCY10_N.B', '10-year'], ['20Y', 'RIFLGFCY20_N.B', '20-year'], ['30Y', 'RIFLGFCY30_N.B', '30-year']];
/* [BIS area, central bank (as BIS names the source)] */
const RATES = [['IN', 'Reserve Bank of India'], ['US', 'US Federal Reserve System'], ['XM', 'European Central Bank'], ['GB', 'Bank of England'], ['JP', 'Bank of Japan'],
  ['CN', "People's Bank of China"], ['BR', 'Central Bank of Brazil'], ['ID', 'Bank Indonesia'], ['ZA', 'South African Reserve Bank'], ['KR', 'Bank of Korea']];
const WB_COUNTRIES = ['IND', 'CHN', 'USA', 'JPN', 'DEU', 'GBR', 'FRA', 'BRA', 'IDN', 'BGD', 'PAK', 'LKA', 'NPL', 'KOR', 'VNM', 'ZAF', 'RUS', 'MEX', 'WLD'];
/* [indicator, lowest possible, highest possible] — the same limits as the package's own build */
const WB = [['SP.POP.TOTL', 1e4, 2e10], ['NY.GDP.MKTP.CD', 1e7, 2e14], ['NY.GDP.PCAP.CD', 10, 3e5], ['NY.GDP.MKTP.KD.ZG', -60, 80], ['NY.GDP.DEFL.KD.ZG', -40, 30000],
  ['SP.DYN.LE00.IN', 15, 95], ['SP.DYN.TFRT.IN', .5, 10], ['SP.URB.TOTL.IN.ZS', 0, 100], ['EG.ELC.ACCS.ZS', 0, 100], ['SI.POV.DDAY', 0, 100], ['NV.AGR.TOTL.ZS', 0, 90],
  ['NV.IND.TOTL.ZS', 0, 90], ['NV.SRV.TOTL.ZS', 0, 95], ['NV.IND.MANF.ZS', 0, 60], ['NE.EXP.GNFS.ZS', 0, 250], ['NE.IMP.GNFS.ZS', 0, 250], ['NY.GNS.ICTR.ZS', -60, 80]];
const WB_NOT_ALLOWED = /International Monetary Fund|\(IMF\)|\bITU\b|UNESCO|UNICEF|World Health Organization/i;
const WB_FROM = 2010;
/* Sources keep their own terms; the fork agent re-reads them by this date (status.json shows a reminder after it). */
const TERMS_RECHECK_BY = '2027-06-01';

/* ---------------------------------------------------------------- small helpers */
const DAY = 864e5, dnum = s => Math.round(Date.parse(String(s).slice(0, 10) + 'T00:00:00Z') / DAY), today = () => Math.floor(Date.now() / DAY);
const iso = n => new Date(n * DAY).toISOString().slice(0, 10);
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unesc = s => s.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m);
const strip = t => t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ');
const vis = t => unesc(strip(t).replace(/<[^>]+>/g, ' | ')).replace(/\s+/g, ' ').replace(/(\s*\|\s*)+/g, ' | ');
const plain = t => unesc(strip(t).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
const cellsOf = tr => [...tr.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map(m => unesc(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
const rowsOf = t => [...t.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map(m => cellsOf(m[1])).filter(c => c.some(Boolean));
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NUM = /^-?\d+(\.\d+)?$/;

function csv(text) {                       // small CSV reader; lines without quotes take the quick path
  const out = [];
  if (!text.includes('"')) { for (const l of text.split(/\r?\n/)) if (l) out.push(l.split(',')); return out; }
  let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.length > 1 || row[0]) out.push(row); row = []; }
    else f += c;
  }
  if (f || row.length) { row.push(f); out.push(row); }
  return out;
}

async function get(url, as = 'text', allowed = HOSTS) {
  const h = new URL(url).hostname; if (!allowed.has(h)) throw new Error('address not on the allowed list: ' + h);
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: as === 'json' ? 'application/json' : '*/*' }, redirect: 'follow' });
  if (r.url && !allowed.has(new URL(r.url).hostname)) throw new Error('sent elsewhere: ' + new URL(r.url).hostname);
  if (!r.ok) throw new Error(`${h} answered ${r.status}`);
  return as === 'json' ? r.json() : r.text();
}

class Fail extends Error { }
function need(cond, msg) { if (!cond) throw new Fail(msg); }

/* dates in order, nothing in the future, every value possible, newest not too old, no odd jump between neighbours */
function checkSeries(name, rows, { lo, hi, age, jump, rel }) {
  need(rows.length > 0, `${name}: no values found`);
  for (let i = 0; i < rows.length; i++) {
    const [d, v] = rows[i];
    need(Number.isFinite(v) && v >= lo && v <= hi, `${name}: ${v} on ${iso(d)} is outside ${lo} to ${hi}`);
    if (i) {
      need(d > rows[i - 1][0], `${name}: dates out of order at ${iso(d)}`);
      const p = rows[i - 1][1], m = rel ? Math.abs(v - p) / Math.abs(p || 1) : Math.abs(v - p);
      need(m <= jump, `${name}: moved ${+m.toFixed(4)}${rel ? ' (share)' : ''} on ${iso(d)}, limit ${jump}`);
    }
  }
  need(rows[rows.length - 1][0] <= today() + 1, `${name}: a date in the future`);
  if (age) need(today() - rows[rows.length - 1][0] <= age, `${name}: newest value ${iso(rows[rows.length - 1][0])} is older than ${age} days`);
}
/* the same official value in two official places */
function agree(name, rows, other, minCommon = 1) {
  const m = new Map(rows); let n = 0;
  for (const [d, v] of other) if (m.has(d)) { n++; need(Math.abs(m.get(d) - v) < 1e-9, `${name}: ${iso(d)} is ${m.get(d)} in one official page and ${v} in the other`); }
  need(n >= minCommon, `${name}: the two official pages share no day to compare`);
  return n;
}
const pack = rows => ({ d: rows.map(r => r[0]), v: rows.map(r => r[1]) });
const unpack = s => s && s.d ? s.d.map((d, i) => [d, s.v[i]]) : [];
const keepLast = (rows, n) => rows.slice(-n);

/* ---------------------------------------------------------------- parsers (official page layouts) */
function parseH10Week(t) {
  const v = vis(t), rel = v.match(/Last Update: ([A-Z][a-z]+) (\d+), (\d{4})/);
  need(rel, 'H.10 weekly page: release date not found');
  const relD = Date.UTC(+rel[3], new Date(`${rel[1]} 1, 2000`).getMonth(), +rel[2]) / DAY;
  const head = v.match(/CURRENCY((?: \| [A-Z][a-z]{2}\.? \d{1,2}){3,6})/); need(head, 'H.10 weekly page: day headings not found');
  const days = [...head[1].matchAll(/([A-Z][a-z]{2})\.? (\d{1,2})/g)].map(m => { let x = Date.UTC(+rel[3], MON[m[1]], +m[2]) / DAY; if (x > relD) x = Date.UTC(+rel[3] - 1, MON[m[1]], +m[2]) / DAY; return x; });
  const row = lab => {
    const m = v.match(new RegExp(reEsc(lab) + ` \\| [A-Z/=0-9 ]+?((?: \\| (?:[\\d.]+|ND)){${days.length}})`));
    return m ? m[1].match(/[\d.]+|ND/g).map((x, i) => [days[i], x]).filter(r => r[1] !== 'ND').map(([d, x]) => [d, +x]) : [];
  };
  return { rel: relD, days, row };
}
function parseH10Table(t) {
  const v = vis(t), unit = (v.match(/\(Rates in ([^)]*)\)/) || [])[1] || '';
  const rows = [...v.matchAll(/(\d{1,2})-([A-Z]{3})-(\d{2})\s*\|?\s*([\d.]+)(?=\s)/g)].map(m => { const y = +m[3]; return [Date.UTC(y < 69 ? 2000 + y : 1900 + y, MON[m[2][0] + m[2].slice(1).toLowerCase()], +m[1]) / DAY, +m[4]]; });
  return { unit, rows };
}
function parseDDP(t) {
  const r = csv(t), hi = r.findIndex(x => x[0] === 'Time Period'); need(hi > 0, 'Fed data download: heading row not found');
  const cols = r[hi], out = {};
  cols.slice(1).forEach((k, j) => { out[k] = r.slice(hi + 1).filter(x => /^\d{4}-\d\d-\d\d$/.test(x[0]) && NUM.test(x[j + 1] || '')).map(x => [dnum(x[0]), +x[j + 1]]); });
  return out;
}
function parseH15Week(t) {
  const rows = rowsOf(t); need(rows.length > 5, 'H.15 weekly page: table not found');
  const days = rows[0].slice(1).map(x => { const m = x.replace(/\*$/, '').match(/^(\d{4}) ([A-Z][a-z]{2}) (\d{1,2})$/); need(m, 'H.15 weekly page: day heading "' + x + '"'); return Date.UTC(+m[1], MON[m[2]], +m[3]) / DAY; });
  let sec = ''; const out = {};
  for (const r of rows.slice(1)) {
    if (r[0].startsWith('Nominal')) sec = 'nom'; else if (r[0].startsWith('Inflation indexed')) sec = 'tips';
    else if (r[0].startsWith('Discount window primary credit')) out['disc'] = r.slice(1);
    else if (sec && /^\d+-(month|year)$/.test(r[0])) out[sec + ':' + r[0]] = r.slice(1);
    else if (r[0].startsWith('Inflation-indexed long-term')) sec = '';
  }
  const res = {}; for (const k in out) res[k] = out[k].map((x, i) => [days[i], x]).filter(r => NUM.test(r[1])).map(([d, x]) => [d, +x]);
  return res;
}
function parseEIA(t, kind) {
  const out = [];
  for (const c of rowsOf(t)) {
    if (kind === 'monthly' && c.length === 13 && /^\d{4}$/.test(c[0])) c.slice(1).forEach((v, m) => { if (NUM.test(v)) out.push([Date.UTC(+c[0], m, 15) / DAY, +v]); });
    if (kind === 'weekly' && /^\d{4}-[A-Z][a-z]{2}$/.test(c[0])) for (let i = 1; i + 1 < c.length; i += 2) if (/^\d\d\/\d\d$/.test(c[i]) && c[i + 1]) {
      let y = +c[0].slice(0, 4); const mo = +c[i].slice(0, 2), mon = MON[c[0].slice(5)]; if (mo - 1 < mon) y++;        // a week in early January listed under December
      const v = c[i + 1].replace(/,/g, ''); if (NUM.test(v)) out.push([Date.UTC(y, mo - 1, +c[i].slice(3)) / DAY, +v]);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  const rel = plain(t).match(/(?<!Next )Release Date: ?(\d+)\/(\d+)\/(\d{4})/); need(rel, 'EIA page: release date not found');
  return { rows: out, released: iso(Date.UTC(+rel[3], +rel[1] - 1, +rel[2]) / DAY) };
}

/* ---------------------------------------------------------------- jobs */
const JOBS = {
  /* Federal Reserve H.10 weekly page: kept as the second source for every currency and index */
  async h10week(S) {
    const w = parseH10Week(await get(SOURCES.h10week)); need(w.days.length >= 3, 'H.10 weekly page: fewer than 3 days');
    const keep = {}; for (const [c, , , lab] of FX) keep[c] = w.row(lab); for (const [n, , lab] of IDX) keep[n] = w.row(lab);
    need(keep.INR.length > 0, 'H.10 weekly page: rupee row not found');
    S.state.h10week = { rel: w.rel, rows: keep };
    return `release of ${iso(w.rel)}, ${w.days.length} days`;
  },
  /* one currency: the Fed's own table for that currency, checked against the weekly page */
  async fx(S, i) {
    const [code, name, page, , usdPer] = FX[i], wk = S.state.h10week; need(wk && today() - wk.rel <= 20, 'waiting for a fresh H.10 weekly page');
    const t = parseH10Table(await get(SOURCES.h10table(page)));
    need(usdPer ? t.unit.startsWith('U.S. dollars per') : t.unit.endsWith('per U.S. dollar'), `${code}: unit line is "${t.unit}"`);
    let rows = t.rows.filter(r => r[0] >= today() - 800);
    const wrows = wk.rows[code] || [], wlast = wrows.length ? wrows[wrows.length - 1][0] : -1;
    rows = rows.filter(r => r[0] <= Math.max(wlast, wk.rel - 7));            // nothing newer than what the weekly page can confirm
    checkSeries(code, rows, { lo: 1e-4, hi: 1e5, age: 21, jump: .12, rel: true });
    need(wrows.length, `${code}: not on the weekly page`); const n = agree(code, rows, wrows, Math.min(3, wrows.length));
    S.we.fx[code] = pack(rows);
    return `${name}: ${rows.length} days to ${iso(rows[rows.length - 1][0])}, ${n} days agree with the weekly page`;
  },
  async idx(S) {
    const wk = S.state.h10week; need(wk && today() - wk.rel <= 20, 'waiting for a fresh H.10 weekly page');
    const p = parseDDP(await get(SOURCES.h10idx)), msg = [];
    for (const [name, key] of IDX) {
      const rows = p[key] || []; checkSeries(name, rows, { lo: 50, hi: 200, age: 21, jump: 4 });
      agree(name, rows, wk.rows[name] || [], 2); S.we.idx[name] = pack(rows); msg.push(`${name} to ${iso(rows[rows.length - 1][0])}`);
    }
    return msg.join('; ');
  },
  /* Treasury yields (Fed data download) checked against the H.15 weekly page; TIPS 10-year and discount rate from the weekly page */
  async h15(S) {
    const wk = parseH15Week(await get(SOURCES.h15week)), p = parseDDP(await get(SOURCES.h15tcm));
    const byDay = new Map();
    for (const [lab, key, row] of MATS) {
      const rows = p[key] || []; checkSeries(`Treasury ${lab}`, rows, { lo: -1, hi: 25, age: 10, jump: .6 });
      agree(`Treasury ${lab}`, rows, wk['nom:' + row] || [], 2);
      rows.forEach(([d, v]) => { if (!byDay.has(d)) byDay.set(d, {}); byDay.get(d)[lab] = v; });
    }
    const ds = [...byDay.keys()].sort((a, b) => a - b);
    S.we.tcm = { mats: MATS.map(m => m[0]), d: ds, z: ds.map(d => MATS.map(([l]) => byDay.get(d)[l] ?? null)) };
    const merge = (old, add) => { const m = new Map(unpack(old)); add.forEach(([d, v]) => m.set(d, v)); return keepLast([...m].sort((a, b) => a[0] - b[0]), 3000); };
    const tips = merge(S.we.real, wk['tips:10-year'] || []); checkSeries('Inflation-indexed 10-year', tips, { lo: -3, hi: 10, age: 10, jump: .6 });
    const disc = merge(S.we.discount, wk['disc'] || []); checkSeries('Discount rate', disc, { lo: 0, hi: 20, age: 10, jump: 1.01 });
    S.we.real = pack(tips); S.we.discount = pack(disc);
    return `yields to ${iso(ds[ds.length - 1])}; inflation-indexed and discount rate to ${iso(tips[tips.length - 1][0])}`;
  },
  async eiaCost(S) {
    const e = parseEIA(await get(SOURCES.eiaCost), 'monthly'), rows = e.rows.slice(-36);
    checkSeries('Crude oil cost', rows, { lo: 1, hi: 400, age: 120, jump: .6, rel: true });
    S.we.crude_cost = { ...pack(rows), released: e.released }; return `to ${iso(rows[rows.length - 1][0]).slice(0, 7)}, released ${e.released}`;
  },
  async eiaStocks(S) {
    const e = parseEIA(await get(SOURCES.eiaStocks), 'weekly'), rows = e.rows.slice(-160);
    checkSeries('Crude oil stocks', rows, { lo: 1e5, hi: 2e6, age: 30, jump: .08, rel: true });
    S.we.crude_stocks = { ...pack(rows), released: e.released }; return `week to ${iso(rows[rows.length - 1][0])}, released ${e.released}`;
  },
  /* central bank policy rates, daily, as the BIS publishes them from each central bank */
  async bis(S) {
    const w = csv(await get(SOURCES.bisWho)), wh = w[0], who = {};          // which central bank each series comes from
    for (const x of w.slice(1)) who[x[wh.indexOf('REF_AREA')]] = x[wh.indexOf('SOURCE_REF')];
    const r = csv(await get(SOURCES.bis(iso(today() - 800)))), h = r[0], A = h.indexOf('REF_AREA'), T = h.indexOf('TIME_PERIOD'), V = h.indexOf('OBS_VALUE');
    need(A >= 0 && T >= 0 && V >= 0 && wh.includes('SOURCE_REF'), 'BIS file: columns not found');
    const by = {}; for (const x of r.slice(1)) if (NUM.test(x[V] || '')) (by[x[A]] ||= { src: who[x[A]], rows: [] }).rows.push([dnum(x[T]), +x[V]]);
    const msg = [];
    for (const [area, bank] of RATES) {
      const s = by[area]; need(s, `${area}: missing from the BIS file`); need(s.src === bank, `${area}: source is now "${s.src}"`);
      s.rows.sort((a, b) => a[0] - b[0]); checkSeries(`${area} policy rate`, s.rows, { lo: -1, hi: 60, age: 150, jump: 3.01 });
      S.we.rates[area] = pack(s.rows); msg.push(`${area} ${s.rows[s.rows.length - 1][1]} on ${iso(s.rows[s.rows.length - 1][0])}`);
    }
    return msg.join(', ');
  },
  /* World Bank: look once a day for a new release; when there is one, refresh one indicator per run */
  async wbCheck(S) {
    const j = await get(SOURCES.wbSource, 'json'), upd = j?.[1]?.[0]?.lastupdated; need(/^\d{4}-\d\d-\d\d$/.test(upd || ''), 'World Bank: release date not found');
    const st = S.state.wb ||= { seen: null, queue: [] };
    if (upd !== st.seen) { st.seen = upd; st.queue = WB.map(w => w[0]); return `new World Bank release ${upd}: ${st.queue.length} indicators queued`; }
    return `no new release (last ${upd})`;
  },
  async wbOne(S) {
    const st = S.state.wb; if (!st || !st.queue.length) return null;
    const code = st.queue.shift(), [, lo, hi] = WB.find(w => w[0] === code);
    try { return await wbFetch(S, st, code, lo, hi); }
    catch (e) { st.tries = st.tries || {}; st.tries[code] = (st.tries[code] || 0) + 1; if (st.tries[code] < 3) st.queue.push(code); throw e; }
  },
  /* USGS: magnitude 4.5+ worldwide in the past week, and 2.5+ around South Asia */
  async quakes(S) {
    return quakeJob(S);
  },
  /* each source's terms page still says what allows this use (see TERMS) */
  async terms(S) {
    const T = S.state.terms ||= {}, now = new Date().toISOString(), msg = [];
    for (const [src, t] of Object.entries(TERMS)) {
      const r = T[src] ||= { first: now };
      let page = null, err = '';
      try { page = termsText(await get(t.url, 'text', TERMS_HOSTS)); } catch (e) { err = 'could not read the terms page: ' + String(e.message).slice(0, 150); }
      if (page != null) {
        const gone = t.need.filter(s => !page.includes(s));
        if (gone.length) { r.alarm ||= now; r.note = `the terms page no longer says: "${gone.join('", "')}"`; }
        else { r.seen = now; r.alarm = null; r.note = `all ${t.need.length} sentences found`; }
      } else if (!r.alarm) {                                               // not read: an alarm only after TERMS_GRACE days without a good read
        const days = (Date.now() - Date.parse(r.seen || r.first)) / DAY;
        if (days >= TERMS_GRACE) { r.alarm = now; r.note = `could not confirm the terms for ${Math.floor(days)} days (${err})`; }
        else r.note = err;
      }
      r.checked = now; msg.push(`${src} ${r.alarm ? 'ALARM' : page == null ? 'not read' : 'ok'}`);
    }
    return msg.join(', ');
  },
};
const termsText = t => plain(t).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').toLowerCase();
/* the jobs stopped because their source's terms page changed: job name -> source */
function stopped(state) {
  const out = {};
  for (const [src, t] of Object.entries(TERMS)) if (state?.terms?.[src]?.alarm) for (const j of t.jobs) out[j] = src;
  return out;
}
async function wbFetch(S, st, code, lo, hi) {
    const meta = await get(SOURCES.wbMeta(code), 'json'), org = meta?.[1]?.[0]?.sourceOrganization || '';
    need(org && !WB_NOT_ALLOWED.test(org), `${code}: source is "${org.slice(0, 80)}"`);
    const j = await get(SOURCES.wbData(code, WB_FROM), 'json'); need(Array.isArray(j?.[1]), `${code}: no data in the answer`);
    const data = {};                                                     // none of the values the package leaves out is from 2010 on
    for (const x of j[1]) {
      const c = x.countryiso3code, y = +x.date; if (!WB_COUNTRIES.includes(c) || x.value == null) continue;
      need(Number.isFinite(x.value) && x.value >= lo && x.value <= hi, `${code}: ${c} ${y} is ${x.value}, outside ${lo} to ${hi}`);
      (data[c] ||= []).push([y, Math.abs(x.value) < 1e6 ? Number(x.value.toFixed(6)) : Math.round(x.value)]);   // rounded as in the package's own file
    }
    for (const c in data) data[c].sort((a, b) => a[0] - b[0]);
    need(data.IND && data.IND.length, `${code}: no figures for India`);
    S.iw.ind[code] = data; S.iw.updated = st.seen; S.iw.from = WB_FROM; if (st.tries) delete st.tries[code];
    return `${code}: ${Object.keys(data).length} places, India to ${data.IND[data.IND.length - 1][0]}`;
}
async function quakeJob(S) {
    const [a, b] = await Promise.all([get(SOURCES.quakes, 'json'), get(SOURCES.quakesNear, 'json')]), list = new Map();
    for (const [j, near] of [[a, 0], [b, 1]]) {
      need(j?.type === 'FeatureCollection' && Array.isArray(j.features), 'USGS: not an earthquake list');
      need(Date.now() - j.metadata.generated < 6 * 36e5, 'USGS: the list is more than 6 hours old');
      need(j.features.length < 6000, 'USGS: too many events');
      for (const f of j.features) {
        const p = f.properties, [lon, lat, dep] = f.geometry.coordinates;
        if (p.type !== 'earthquake' || p.mag == null || p.status === 'deleted') continue;
        if (near && !(lat >= 0 && lat <= 40 && lon >= 60 && lon <= 100)) continue;
        need(/^[a-z0-9]{4,30}$/.test(f.id), 'USGS: odd event id');
        need(p.mag >= 2 && p.mag <= 10 && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && dep > -10 && dep < 800, `USGS: impossible event ${f.id}`);
        list.set(f.id, [f.id, Math.round(p.time / 6e4), +lat.toFixed(2), +lon.toFixed(2), Math.round(dep), +p.mag.toFixed(1), String(p.place || '').slice(0, 90)]);
      }
    }
    const L = [...list.values()].sort((x, y) => y[1] - x[1]);
    S.earth.quakes = { made: new Date(Math.max(a.metadata.generated, b.metadata.generated)).toISOString(), list: L };
    return `${L.length} earthquakes`;
}
Object.assign(JOBS, {
  /* NASA FIRMS: VIIRS fire detections over South Asia, last 7 days, both NOAA satellites; counted in 0.25-degree squares */
  async fires(S) {
    const files = await Promise.all(SOURCES.fires.map(u => get(u))), cells = new Map(), days = new Map(); let n = 0;
    for (const t of files) {
      const nl = t.indexOf('\n'), head = t.slice(0, nl).trim().split(',');
      const I = k => head.indexOf(k), LA = I('latitude'), LO = I('longitude'), DA = I('acq_date'), CO = I('confidence'), FR = I('frp');
      need(LA === 0 && LO === 1 && DA > 0 && CO > 0 && FR > 0, 'FIRMS: columns changed');
      let p = nl + 1; const dc = {};
      while (p < t.length) {
        let e = t.indexOf('\n', p); if (e < 0) e = t.length;
        const f = t.slice(p, e).split(','); p = e + 1;
        if (f.length < head.length) continue;
        if (f[CO] === 'l') continue;                                      // keep nominal and high confidence only
        const lat = +f[LA], lon = +f[LO], d = dc[f[DA]] ??= dnum(f[DA]), frp = +f[FR];
        need(lat > -5 && lat < 45 && lon > 50 && lon < 106, `FIRMS: a point outside South Asia (${lat}, ${lon})`);
        need(d >= today() - 9 && d <= today() + 1, `FIRMS: a date outside the past week (${f[DA]})`);
        const k = Math.floor(lat * 4) * 1000 + Math.floor(lon * 4), c = cells.get(k);
        if (c) { c[2]++; if (d > c[3]) c[3] = d; if (frp > c[4]) c[4] = frp; } else cells.set(k, [(Math.floor(lat * 4) + .5) / 4, (Math.floor(lon * 4) + .5) / 4, 1, d, frp]);
        days.set(d, (days.get(d) || 0) + 1); n++;
      }
    }
    need(n < 400000, 'FIRMS: far too many detections');
    S.earth.fires = { made: new Date().toISOString(), detections: n, days: [...days].sort((a, b) => a[0] - b[0]), cells: [...cells.values()].map(c => [c[0], c[1], c[2], c[3], Math.round(c[4])]) };
    return `${n} detections in ${cells.size} squares`;
  },
});

/* ---------------------------------------------------------------- where each job keeps its figures */
const WHERE = { h10week: 'state', fx: 'we', idx: 'we', h15: 'we', eiaCost: 'we', eiaStocks: 'we', bis: 'we', wbCheck: 'state', wbOne: 'iw', quakes: 'earth', fires: 'earth', terms: 'state' };
const EMPTY = { we: () => ({ v: 1, fx: {}, idx: {}, rates: {} }), iw: () => ({ v: 1, ind: {} }), earth: () => ({ v: 1 }), state: () => ({}) };

async function load(kv, k) { const t = await kv.get('obj:' + k); return t ? JSON.parse(t) : EMPTY[k](); }

export { VERSION, FX };
export async function runJobs(env, names) {
  const kv = env.FIGURES, S = { state: await load(kv, 'state') }, status = JSON.parse((await kv.get('status')) || '{"jobs":{}}');
  const touched = new Set(['state']);
  for (const full of names) {
    const [name, arg] = full.split(':'), where = WHERE[name], halt = stopped(S.state)[name];
    if (halt) {                                                           // its source's terms changed: fetch nothing, keep the last good figures
      status.jobs[full] = { ...status.jobs[full], ok: false, paused: true, at: new Date().toISOString(), note: `paused: the ${TERMS[halt].name} terms page changed (see terms_alarm); last good figures kept`, ms: 0 };
      continue;
    }
    if (status.jobs[full]) delete status.jobs[full].paused;
    if (!S[where]) S[where] = await load(kv, where);
    const backup = JSON.stringify(S[where]), t0 = Date.now(), rec = status.jobs[full] || {};
    try {
      const msg = await JOBS[name](S, arg == null ? undefined : +arg);
      if (msg == null) continue;
      Object.assign(rec, { ok: true, at: new Date().toISOString(), good: new Date().toISOString(), note: msg, ms: Date.now() - t0 }); touched.add(where);
    } catch (e) {
      S[where] = JSON.parse(backup);                                     // keep the last good figures
      Object.assign(rec, { ok: false, at: new Date().toISOString(), note: (e instanceof Fail ? 'check failed: ' : 'could not fetch: ') + String(e.message).slice(0, 300), ms: Date.now() - t0 });
    }
    status.jobs[full] = rec;
  }
  const now = new Date().toISOString();
  for (const k of touched) { if (k !== 'state') S[k].made = now; await kv.put('obj:' + k, JSON.stringify(S[k])); }
  status.version = VERSION; status.checked = now; status.terms_recheck_due = new Date() > new Date(TERMS_RECHECK_BY) ? `terms re-check was due on ${TERMS_RECHECK_BY}` : null;
  const tw = S.state.terms || {}, on = Object.keys(TERMS).filter(s => tw[s]?.alarm);
  status.terms = { manual: `USGS and NASA FIRMS block automatic reading of their terms pages; re-read by hand by ${TERMS_RECHECK_BY}` };
  for (const s of Object.keys(TERMS)) if (tw[s]) status.terms[s] = { ok: !tw[s].alarm, checked: tw[s].checked, last_confirmed: tw[s].seen || null, note: tw[s].note };
  status.terms_alarm = on.length ? on.map(s => `${TERMS[s].name}: ${tw[s].note} (since ${tw[s].alarm.slice(0, 10)}); its figures are paused`).join(' | ') : null;
  await kv.put('status', JSON.stringify(status));
  return status;
}

export const _test = { JOBS, SOURCES, FX, MATS, RATES, WB, TERMS, parseH10Week, parseH10Table, parseDDP, parseH15Week, parseEIA, csv };
