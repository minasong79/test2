// 1:1 채팅 목록을 읽어 집계 → data/history.json 저장(+ DASHBOARD_URL 이 있으면 배포된 현황판으로 전송)
import { pathToFileURL } from 'node:url';
import { openContext, loadConfig, requireChannelUrl } from './browser.js';
import { waitForReady, AuthError } from './auth.js';
import { readAllRows, readPageCounts } from './extract.js';
import { aggregate, reconcile } from '../lib/aggregate.js';
import { createStore } from '../lib/store.js';

export async function collect({ url, cfg, headed = false, interactive = false, log = console.error }) {
  const ctx = await openContext({ headed });
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await waitForReady(page, cfg, { interactive, log });
    log('채팅 목록 읽는 중…');
    const rows = await readAllRows(page, cfg, log);
    const shown = await readPageCounts(page, cfg);
    const entry = aggregate(rows, cfg.statusRules);
    entry.reconcile = reconcile(entry.counts, shown);
    return entry;
  } finally {
    await ctx.close();
  }
}

export function printSummary(e, log = console.log) {
  const c = e.counts;
  log(`\n[${e.date}] 총 ${c.total} | 읽지 않음 ${c.unread} | 미응답 ${c.unanswered} | 답변 ${c.answered} | 완료 ${c.done}` + (c.unknown ? ` | 분류불가 ${c.unknown}` : ''));
  const r = e.reconcile;
  if (r.checked === 0) log('대조: 화면 표시 숫자 선택자(pageCounts)가 설정되지 않아 자동 대조를 건너뜀 → 관리자센터 화면 숫자와 직접 비교하세요.');
  else {
    log('대조(화면 숫자 vs 수집 집계):');
    for (const i of r.items) log(`  ${i.match ? 'OK  ' : 'DIFF'} ${i.key}: 화면 ${i.page} / 수집 ${i.collected}`);
    if (c.unknown) log(`  DIFF 분류불가 ${c.unknown}건 (statusRules 보정 필요)`);
  }
  const old = e.unansweredList.filter((x) => x.lastMessageAt && Date.now() - Date.parse(x.lastMessageAt) > 86400e3).length;
  log(`미응답 ${e.unansweredList.length}건 중 24시간 초과 ${old}건`);
}

async function push(entry) {
  const base = process.env.DASHBOARD_URL, token = process.env.INGEST_TOKEN;
  if (!base) return;
  if (!token) { console.error('DASHBOARD_URL 은 있지만 INGEST_TOKEN 이 없어 전송을 건너뜁니다.'); return; }
  const res = await fetch(new URL('/api/ingest', base), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(entry),
  });
  console.error(res.ok ? `현황판으로 전송 완료 (${base})` : `현황판 전송 실패: HTTP ${res.status}`);
  if (!res.ok) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = requireChannelUrl();
  const cfg = loadConfig(process.env.SELECTORS_FILE);
  try {
    const entry = await collect({ url, cfg, headed: process.env.HEADED === '1', interactive: process.env.HEADED === '1' });
    const store = createStore(process.env.DATA_DIR || 'data');
    await store.upsert(entry);
    printSummary(entry);
    await push(entry);
  } catch (e) {
    console.error('\n중단: ' + e.message);
    process.exit(e instanceof AuthError ? e.exitCode : 12);
  }
}
