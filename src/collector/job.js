// 앱이 실행하는 작업들(수집/로그인/상태확인/구조점검). 한 번에 하나만 실행된다.
import { openContext } from './browser.js';
import { waitForReady, probeState, AuthError } from './auth.js';
import { collect, watchBlocked } from './collect.js';
import { createStore } from '../lib/store.js';
import { createLedger } from '../lib/ledger.js';

let running = null; // 프로세스 전체에서 한 번에 하나의 작업만
const status = { running: null, message: '', lastError: null };

export function createJobs({ dir, appState, cfg, profileDir, log = () => {} }) {
  const guard = async (name, fn) => {
    if (running) throw Object.assign(new Error(`다른 작업(${running})이 실행 중입니다.`), { code: 409 });
    running = name; status.running = name; status.message = '';
    try { return await fn(); } finally { running = null; status.running = null; }
  };
  const channel = () => appState.settings().browserChannel;
  const needChannel = () => {
    const ch = appState.activeChannel();
    if (!ch) throw Object.assign(new Error('설정 화면에서 채널을 먼저 추가·선택해 주세요.'), { code: 400 });
    return ch;
  };
  const onAuthError = (e) => {
    if (e instanceof AuthError && e.kind === 'anomaly') appState.halt(e.message); // 이상 접속 경고 → 이후 모든 실행 차단
    appState.setResult({ ok: false, kind: e.kind || 'error', message: e.message });
    status.lastError = e.message;
  };

  return {
    get status() { return status; },
    collect: (opts = {}) => guard('collect', async () => {
      const ch = needChannel();
      const chk = appState.checkCollect();
      if (!chk.ok) { appState.setResult({ ok: false, kind: chk.code === 14 ? 'limit' : 'halted', message: chk.reason }); throw Object.assign(new Error(chk.reason), { code: 429 }); }
      appState.recordRun(); // 시작 시점에 횟수 차감(실패해도 접속은 한 번 한 것)
      try {
        const { entry, rows } = await collect({ url: ch.url, cfg, profileDir, channel: channel(), headed: false, interactive: false, log, ...opts });
        await createStore(dir).upsert(entry);
        createLedger(dir).update(rows, cfg.statusRules);
        appState.setResult({ ok: true, kind: 'collected', message: `총 ${entry.counts.total}건 수집`, reconcile: entry.reconcile });
        return entry;
      } catch (e) { onAuthError(e); throw e; }
    }),
    /** 로그인 상태 확인(읽기 전용, 목록 화면만 연다) */
    probe: () => guard('probe', async () => {
      const ch = needChannel();
      const chk = appState.checkProbe();
      if (!chk.ok) throw Object.assign(new Error(chk.reason), { code: 429 });
      appState.recordProbe();
      const ctx = await openContext({ headed: false, profileDir, channel: channel() });
      try {
        const page = ctx.pages()[0] || (await ctx.newPage());
        watchBlocked(page);
        await page.goto(ch.url, { waitUntil: 'domcontentloaded' });
        const s = await probeState(page, cfg);
        if (s === 'anomaly') appState.halt('로그인 상태 확인 중 이상 접속 경고 감지');
        return s;
      } finally { await ctx.close(); }
    }),
    /** 창을 띄워 사람이 직접 로그인/추가인증. 끝나면 세션 저장 후 창 닫힘 */
    login: () => guard('login', async () => {
      const ch = needChannel();
      if (appState.state().halted) throw Object.assign(new Error('이상 접속 경고로 중단된 상태입니다.'), { code: 429 });
      const ctx = await openContext({ headed: true, profileDir, channel: channel() });
      try {
        const page = ctx.pages()[0] || (await ctx.newPage());
        watchBlocked(page);
        await page.goto(ch.url, { waitUntil: 'domcontentloaded' });
        status.message = '열린 브라우저 창에서 직접 로그인(추가인증 포함)하세요. 최대 10분 대기';
        await waitForReady(page, cfg, { interactive: true, timeoutMs: 10 * 60 * 1000, log });
        appState.setResult({ ok: true, kind: 'login', message: '로그인 확인됨, 세션 저장' });
        return 'ready';
      } catch (e) { onAuthError(e); throw e; } finally { await ctx.close(); }
    }),
    /** 선택자 보정용: 첫 행의 태그/클래스 뼈대만(텍스트 없음) */
    inspect: () => guard('inspect', async () => {
      const ch = needChannel();
      const ctx = await openContext({ headed: true, profileDir, channel: channel() });
      try {
        const page = ctx.pages()[0] || (await ctx.newPage());
        await page.goto(ch.url, { waitUntil: 'domcontentloaded' });
        await waitForReady(page, cfg, { interactive: true, timeoutMs: 10 * 60 * 1000, log });
        return await page.evaluate((rowSel) => {
          const row = document.querySelector(rowSel);
          if (!row) return { count: 0, tree: '' };
          const walk = (el, d) => {
            const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '';
            const at = ['href', 'data-id', 'role'].filter((a) => el.hasAttribute(a)).map((a) => `[${a}]`).join('');
            return '  '.repeat(d) + el.tagName.toLowerCase() + cls + at + '\n' + [...el.children].map((c) => walk(c, d + 1)).join('');
          };
          return { count: document.querySelectorAll(rowSel).length, tree: walk(row, 0) };
        }, cfg.row);
      } catch (e) { onAuthError(e); throw e; } finally { await ctx.close(); }
    }),
  };
}
