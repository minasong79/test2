// 이 PC 안에서만 동작하는 로컬 서버(127.0.0.1). 외부로 데이터를 보내는 코드는 없다.
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore, readJson } from './lib/store.js';
import { createLedger } from './lib/ledger.js';
import { createAppState } from './lib/appstate.js';
import { buildStats, buildAnalysis } from './lib/stats.js';
import { createJobs } from './collector/job.js';
import { kstDateString } from './lib/time.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SELECTORS = path.join(here, '..', 'config', 'selectors.json');

export function createApp({ dataDir, allowAnyUrl = false, jobsFactory } = {}) {
  fs.mkdirSync(dataDir, { recursive: true });
  const selectorsFile = path.join(dataDir, 'selectors.json'); // 사용자가 수정하는 선택자 설정(최초 1회 복사)
  if (!fs.existsSync(selectorsFile)) fs.copyFileSync(DEFAULT_SELECTORS, selectorsFile);
  const store = createStore(dataDir), ledger = createLedger(dataDir);
  const appState = createAppState(dataDir, { allowAnyUrl });
  const profileDir = path.join(dataDir, 'browser-profile');
  const jobs = () => (jobsFactory ? jobsFactory({ dir: dataDir, appState, profileDir, cfg: readJson(selectorsFile, {}) })
    : createJobs({ dir: dataDir, appState, profileDir, cfg: readJson(selectorsFile, {}) }));

  const app = express();
  app.disable('x-powered-by');
  // 로컬 전용 보호: Host/Origin 검사(DNS rebinding·다른 사이트의 요청 차단) + 외부 리소스 로드 차단 CSP
  app.use((req, res, next) => {
    const host = (req.get('host') || '').split(':')[0];
    if (!['127.0.0.1', 'localhost'].includes(host)) return res.status(403).send('forbidden');
    const origin = req.get('origin');
    if (origin && new URL(origin).host !== req.get('host')) return res.status(403).send('forbidden');
    res.set('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:");
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  const wrap = (fn) => async (req, res) => {
    try { res.json(await fn(req)); } catch (e) { res.status(e.code && e.code < 600 ? e.code : 500).json({ error: e.message }); }
  };
  const period = (req) => (['today', 'week', 'month'].includes(req.query.period) ? req.query.period : 'today');

  app.get('/api/summary', wrap(() => store.summary()));
  app.get('/api/stats', wrap(async (req) => buildStats(ledger.read(), await store.summary(40), period(req))));
  app.get('/api/analysis', wrap(async (req) => buildAnalysis(ledger.read(), (await store.summary()).latest, period(req))));
  app.get('/api/settings', wrap(() => ({
    settings: appState.settings(), dataDir, selectorsFile,
    analysisEnabled: !!readJson(selectorsFile, {}).preview,
  })));
  app.put('/api/settings', wrap((req) => { try { return appState.saveSettings(req.body || {}); } catch (e) { throw Object.assign(e, { code: 400 }); } }));
  app.get('/api/status', wrap(() => {
    const s = appState.state(), j = jobs().status;
    return { running: j.running, message: j.message, halted: s.halted, lastResult: s.lastResult, runsToday: appState.runsToday(), maxRuns: 3, today: kstDateString(), channelName: appState.activeChannel()?.name || null };
  }));
  const action = (name) => wrap(async () => {
    const j = jobs();
    if (name === 'clear-halt') { appState.clearHalt(); return { ok: true }; }
    // 오래 걸리는 작업은 백그라운드로 시작하고 /api/status 로 확인
    if (name === 'probe') return { state: await j.probe() };
    if (name === 'inspect') return await j.inspect();
    const p = j[name === 'collect' ? 'collect' : 'login']();
    p.catch(() => {}); // 결과는 status.lastResult 에 기록됨
    await new Promise((r) => setTimeout(r, 300)); // 즉시 거절(횟수 초과/중단/채널 없음)은 바로 응답
    const st = appState.state().lastResult;
    if (st && !st.ok && Date.now() - Date.parse(st.at) < 2000 && ['limit', 'halted'].includes(st.kind)) throw Object.assign(new Error(st.message), { code: 429 });
    return { started: true };
  });
  for (const n of ['collect', 'login', 'probe', 'inspect', 'clear-halt']) app.post('/api/actions/' + n, action(n));

  app.use(express.static(path.join(here, '..', 'web')));
  app.locals.deps = { appState, jobs, store, ledger };
  return app;
}

/** 설정한 시각에 자동 수집(앱이 켜져 있는 동안). 하루 3회 상한은 job 에서 다시 검사한다. */
export function startScheduler(app, log = console.error) {
  const { appState, jobs } = app.locals.deps;
  const fired = new Set();
  return setInterval(() => {
    const s = appState.settings();
    if (!s.perDay) return;
    const now = new Date(Date.now() + 9 * 3600e3);
    const hhmm = now.toISOString().slice(11, 16), day = kstDateString();
    s.times.slice(0, s.perDay).forEach((t) => {
      const key = day + t;
      if (t === hhmm && !fired.has(key)) {
        fired.add(key);
        jobs().collect().catch((e) => log('[자동 수집 실패] ' + e.message));
      }
    });
  }, 20000);
}

export function listen(app, { port = 0, host = '127.0.0.1' } = {}) {
  return new Promise((resolve) => { const srv = app.listen(port, host, () => resolve(srv)); });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = process.env.DATA_DIR || path.resolve('data');
  const app = createApp({ dataDir });
  startScheduler(app);
  const srv = await listen(app, { port: Number(process.env.PORT) || 3000 });
  console.log(`http://127.0.0.1:${srv.address().port}  (데이터: ${dataDir}, 이 PC 안에서만 동작)`);
}
