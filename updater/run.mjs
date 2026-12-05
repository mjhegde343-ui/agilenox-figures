/* agilenox-figures runner: one run of the updater on GitHub (or on a test PC).

     node updater/run.mjs <data folder>          fetch, check and keep the figures
     node updater/run.mjs alarm <data folder>    fails (exit 1) once when a source's terms page has changed, so GitHub emails the owner

   The data folder holds the last good figures (live/*.json) and the updater's notes (state.json).
   This run does every job that is due, using the checks in checks.mjs, and writes the results back
   into the same folder. A job whose check fails changes nothing: the last good figures stay.
   No keys, no passwords, no outside libraries. Node 18 or newer. */

import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runJobs, VERSION, FX } from './checks.mjs';

const MIN = 6e4, HOUR = 36e5;
/* how often each job runs; a job that failed is tried again after an hour */
export const EVERY = { terms: 24 * HOUR, quakes: 0, fires: 3 * HOUR, h10week: 12 * HOUR, idx: 12 * HOUR, h15: 12 * HOUR, eiaCost: 12 * HOUR, eiaStocks: 12 * HOUR, bis: 12 * HOUR, wbCheck: 24 * HOUR };
for (let i = 0; i < FX.length; i++) EVERY['fx:' + i] = 12 * HOUR;
const RETRY = HOUR, SLACK = 10 * MIN;            // GitHub may start a run a few minutes early or late
const RETELL = 7 * 24 * HOUR;                    // a terms alarm that stays on is reported again after a week

/* the jobs that are due at time `now`, in the order they must run (the terms first, the weekly Fed page before the currencies) */
export function due(status, now) {
  const order = ['terms', 'quakes', 'fires', 'h10week', ...FX.map((_, i) => 'fx:' + i), 'idx', 'h15', 'eiaCost', 'eiaStocks', 'bis', 'wbCheck'];
  return order.filter(n => {
    const rec = status?.jobs?.[n], last = Date.parse(rec?.at || '') || 0;
    if (!rec || !last) return true;                                       // never run yet
    const every = rec.ok === false || (n === 'terms' && status.terms_alarm) ? Math.min(EVERY[n], RETRY) : EVERY[n];
    return now - last >= every - SLACK;
  });
}

/* the updater keeps its figures in "KV"; here KV is a folder */
const FILES = { 'obj:we': 'live/world-energy.json', 'obj:iw': 'live/india-world.json', 'obj:earth': 'live/earth.json', status: 'live/status.json', 'obj:state': 'state.json' };
export function folderKV(dir) {
  mkdirSync(join(dir, 'live'), { recursive: true });
  return {
    async get(k) { const f = FILES[k]; if (!f) throw new Error('unknown key ' + k); const p = join(dir, f); return existsSync(p) ? readFileSync(p, 'utf8') : null; },
    async put(k, v) {
      const f = FILES[k]; if (!f) throw new Error('unknown key ' + k);
      if (typeof v !== 'string' || v.length > 5e6) throw new Error('refused to write ' + f);
      JSON.parse(v);                                                       // never write anything that is not whole JSON
      const p = join(dir, f); writeFileSync(p + '.tmp', v); renameSync(p + '.tmp', p);
    },
  };
}

const pause = ms => new Promise(r => setTimeout(r, ms));

/* a terms alarm for a source not reported before (or reported a week ago) sets status.terms_alarm_new for the step "alarm" */
async function tell(env, now) {
  const status = JSON.parse(await env.FIGURES.get('status')), state = JSON.parse((await env.FIGURES.get('obj:state')) || '{}');
  const on = Object.keys(state.terms || {}).filter(s => state.terms[s].alarm).sort(), told = state.terms_told;
  const fresh = on.filter(s => !told || !told.on.includes(s));
  status.terms_alarm_new = null;
  if (!on.length) delete state.terms_told;
  else if (fresh.length || now - told.at >= RETELL) { status.terms_alarm_new = status.terms_alarm; state.terms_told = { on, at: now }; }
  else state.terms_told = { on, at: told.at };
  await env.FIGURES.put('obj:state', JSON.stringify(state)); await env.FIGURES.put('status', JSON.stringify(status));
}

export async function runOnce(dir, { now = Date.now(), gap = 1000, log = console.log } = {}) {
  const env = { FIGURES: folderKV(dir) };
  const status = JSON.parse((await env.FIGURES.get('status')) || '{"jobs":{}}');
  const names = due(status, now), done = [];
  for (const n of names) {
    const st = await runJobs(env, [n]); done.push([n, st.jobs[n]]);
    if (n !== 'quakes' && n !== 'fires') await pause(gap);                // one official page at a time, gently
  }
  for (let i = 0; i < 60; i++) {                                         // World Bank: one indicator at a time while a new release is queued
    const s = JSON.parse((await env.FIGURES.get('obj:state')) || '{}');
    if (!s.wb || !s.wb.queue || !s.wb.queue.length) break;
    const st = await runJobs(env, ['wbOne']); done.push(['wbOne', st.jobs.wbOne]);
    if (st.jobs.wbOne.paused) break;                                     // World Bank terms alarm: wait
    await pause(gap);
  }
  if (!done.length) await runJobs(env, []);                              // still note that the updater looked
  await tell(env, now);
  for (const [n, r] of done) log(`${r.ok ? 'OK  ' : 'FAIL'} ${n.padEnd(10)} ${r.note}`);
  return done;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv[2] === 'alarm') {
    const p = process.argv[3] && join(resolve(process.argv[3]), 'live', 'status.json'), s = p && existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
    if (!s) { console.error('usage: node updater/run.mjs alarm <data folder>'); process.exit(2); }
    if (s.terms_alarm_new) { console.log('::error title=A source changed its terms::' + s.terms_alarm_new); process.exit(1); }
    console.log(s.terms_alarm ? 'Terms alarm still on (already reported): ' + s.terms_alarm : 'Terms: every source still allows this use.');
    process.exit(0);
  }
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node updater/run.mjs <data folder>'); process.exit(2); }
  console.log(VERSION + ', node ' + process.version);
  await runOnce(resolve(dir));
}
