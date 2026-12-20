import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { startMock, MOCK_CONFIG } from './fixtures/mock-center.js';
import { collect } from '../src/collector/collect.js';
import { AuthError } from '../src/collector/auth.js';
import { createJobs } from '../src/collector/job.js';
import { createAppState } from '../src/lib/appstate.js';
import { createStore } from '../src/lib/store.js';
import { createLedger } from '../src/lib/ledger.js';

process.env.CHROMIUM_NO_SANDBOX = '1';
const PII = ['홍길동', '010-9876-5432', 'secret@mail.com', '김영희'];
const TEXTS = ['환불 부탁드립니다 홍길동 010-9876-5432', '가격이 얼마인가요 secret@mail.com', '수강 신청 방법 알려주세요', '일정 언제인가요 김영희님', '너무 불만입니다 빨리 답변 좀'];
const mkRows = () => Array.from({ length: 95 }, (_, i) => ({
  time: i % 3 === 0 ? '12월 18일' : '오후 1:00',
  status: ['미답변', '답변완료', '완료'][i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : 2],
  unread: i % 4 === 0, name: i % 5 === 0 ? '홍길동' : '김영희', text: TEXTS[i % TEXTS.length],
}));
const expected = (rows) => ({ total: rows.length, unanswered: rows.filter((r) => r.status === '미답변').length, answered: rows.filter((r) => r.status === '답변완료').length, done: rows.filter((r) => r.status === '완료').length, unread: rows.filter((r) => r.unread).length });
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cd-'));
const run = (url, cfg, extra = {}) => collect({ url, cfg, profileDir: path.join(dir(), 'p'), channel: 'msedge', log: () => {}, ...extra });

for (const mode of ['scroll', 'pages']) {
  test(`페이지네이션(${mode}) 끝까지 읽고 화면 숫자와 일치`, async () => {
    const rows = mkRows();
    const m = await startMock({ rows, mode });
    const { entry } = await run(m.url, { ...MOCK_CONFIG, ...(mode === 'pages' ? { nextButton: '#next' } : {}) });
    m.close();
    const want = expected(rows);
    for (const k of Object.keys(want)) assert.equal(entry.counts[k], want[k], k);
    assert.equal(entry.reconcile.ok, true);
    assert.equal(entry.unansweredList.length, want.unanswered);
  });
}

test('화면 숫자와 다르면 대조 실패로 표시', async () => {
  const m = await startMock({ rows: mkRows(), mode: 'pages', wrongCount: true });
  const { entry } = await run(m.url, { ...MOCK_CONFIG, nextButton: '#next' });
  m.close();
  assert.equal(entry.reconcile.ok, false);
});

for (const [auth, code] of [['login', 10], ['twofactor', 11], ['anomaly', 13]]) {
  test(`무인 실행 중 ${auth} 감지 → 즉시 중단(exit ${code})`, async () => {
    const m = await startMock({ rows: mkRows(), state: { auth } });
    await assert.rejects(run(m.url, MOCK_CONFIG), (e) => e instanceof AuthError && e.exitCode === code);
    m.close();
  });
}

test('이상 접속 경고는 창이 열린(대화형) 모드에서도 기다리지 않고 즉시 중단', async () => {
  const m = await startMock({ rows: mkRows(), state: { auth: 'anomaly' } });
  const t0 = Date.now();
  await assert.rejects(run(m.url, MOCK_CONFIG, { interactive: true }), (e) => e.kind === 'anomaly');
  assert.ok(Date.now() - t0 < 15000);
  m.close();
});

test('대화형 모드: 사람이 인증을 끝내면 이어서 수집', async () => {
  const rows = mkRows();
  const m = await startMock({ rows, mode: 'pages', state: { auth: 'twofactor' } });
  const logs = [];
  setTimeout(() => { m.state.auth = 'ok'; }, 2500);
  const { entry } = await run(m.url, { ...MOCK_CONFIG, nextButton: '#next' }, { interactive: true, log: (s) => logs.push(s) });
  m.close();
  assert.ok(logs.some((l) => l.includes('추가인증')));
  assert.equal(entry.counts.total, rows.length);
});

const grepDir = (d, needle) => { try { return execSync(`grep -rIl -F -e '${needle}' '${d}'`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
const grepBin = (d, needle) => { try { return execSync(`grep -rl -a -F -e '${needle}' '${d}'`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };

test('앱 작업 흐름: 수집 → 저장, 원문/개인정보 미저장, 분석 라벨 생성, 하루 3회 제한, 이상 접속 중단', async () => {
  const data = dir(), profileDir = path.join(data, 'browser-profile');
  const rows = mkRows();
  const m = await startMock({ rows, mode: 'pages' });
  const cfg = { ...MOCK_CONFIG, nextButton: '#next' };
  const appState = createAppState(data, { allowAnyUrl: true });
  appState.saveSettings({ channels: [{ id: 'c1', name: '테스트', url: m.url }] });
  const jobs = () => createJobs({ dir: data, appState, cfg, profileDir });

  for (let i = 0; i < 3; i++) await jobs().collect();
  await assert.rejects(jobs().collect(), /수집 횟수/); // 4번째는 거절
  assert.equal(appState.runsToday(), 3);

  const sum = await createStore(data).summary();
  assert.equal(sum.latest.counts.total, rows.length);
  const l = createLedger(data).read();
  const topics = Object.values(l.chats).map((c) => c.topic).filter(Boolean);
  assert.ok(topics.includes('환불·취소') && topics.includes('가격') && topics.includes('불만'));
  assert.ok(sum.latest.unansweredList.some((x) => x.complaint && x.urgent));

  // 저장된 모든 파일(브라우저 프로필 포함)에 원문·개인정보가 없어야 한다
  for (const needle of [...PII, '환불 부탁드립니다', '수강 신청 방법', '너무 불만입니다', '고객1-', 'href="/chat/']) {
    assert.equal(grepDir(data, needle), '', `저장 파일에서 발견됨: ${needle}`);
    assert.equal(grepBin(profileDir, needle), '', `브라우저 프로필에서 발견됨: ${needle}`);
  }

  // 이상 접속 경고 → 중단 상태 저장 → 이후 실행 거절 → 해제
  appState.clearHalt();
  const data2 = dir(), as2 = createAppState(data2, { allowAnyUrl: true });
  m.state.auth = 'anomaly';
  as2.saveSettings({ channels: [{ id: 'c1', name: 't', url: m.url }] });
  const j2 = () => createJobs({ dir: data2, appState: as2, cfg, profileDir: path.join(data2, 'p') });
  await assert.rejects(j2().collect(), (e) => e.kind === 'anomaly');
  assert.ok(as2.state().halted);
  await assert.rejects(j2().collect(), /중단/);
  as2.clearHalt();
  m.close();
});

test('로그인 상태 확인(probe): 상태별 결과', async () => {
  const m = await startMock({ rows: mkRows(), state: { auth: 'login' } });
  const data = dir(), as = createAppState(data, { allowAnyUrl: true });
  as.saveSettings({ channels: [{ id: 'c', name: 't', url: m.url }] });
  const j = () => createJobs({ dir: data, appState: as, cfg: MOCK_CONFIG, profileDir: path.join(data, 'p') });
  assert.equal(await j().probe(), 'login');
  m.state.auth = 'twofactor'; assert.equal(await j().probe(), 'twofactor');
  m.state.auth = 'ok'; assert.equal(await j().probe(), 'ready');
  m.close();
});
