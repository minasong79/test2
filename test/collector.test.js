import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock, MOCK_CONFIG } from './fixtures/mock-center.js';
import { collect } from '../src/collector/collect.js';
import { AuthError } from '../src/collector/auth.js';

process.env.CHROMIUM_NO_SANDBOX = '1';
const mkRows = () => Array.from({ length: 95 }, (_, i) => ({
  time: i % 3 === 0 ? '12월 18일' : '오후 1:00',
  status: ['미답변', '답변완료', '완료'][i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : 2],
  unread: i % 4 === 0,
}));
const expected = (rows) => ({ total: rows.length, unanswered: rows.filter((r) => r.status === '미답변').length, answered: rows.filter((r) => r.status === '답변완료').length, done: rows.filter((r) => r.status === '완료').length, unread: rows.filter((r) => r.unread).length });
const authDir = () => { process.env.AUTH_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-')); };

for (const mode of ['scroll', 'pages']) {
  test(`페이지네이션(${mode}) 끝까지 읽고 화면 숫자와 일치`, async () => {
    authDir();
    const rows = mkRows();
    const cfg = { ...MOCK_CONFIG, ...(mode === 'pages' ? { nextButton: '#next' } : {}) };
    const m = await startMock({ rows, mode });
    const e = await collect({ url: m.url, cfg, log: () => {} });
    m.close();
    const want = expected(rows);
    for (const k of Object.keys(want)) assert.equal(e.counts[k], want[k], k);
    assert.equal(e.reconcile.ok, true);
    assert.equal(e.unansweredList.length, want.unanswered);
    assert.ok(!JSON.stringify(e).includes('비공개'));
  });
}

test('화면 숫자와 다르면 대조 실패로 표시', async () => {
  authDir();
  const m = await startMock({ rows: mkRows(), mode: 'pages', wrongCount: true });
  const e = await collect({ url: m.url, cfg: { ...MOCK_CONFIG, nextButton: '#next' }, log: () => {} });
  m.close();
  assert.equal(e.reconcile.ok, false);
  assert.equal(e.reconcile.items.find((i) => i.key === 'unanswered').match, false);
});

for (const [auth, code] of [['login', 10], ['twofactor', 11]]) {
  test(`무인 실행 중 ${auth} 감지 → 즉시 중단(exit ${code})`, async () => {
    authDir();
    const m = await startMock({ rows: mkRows(), state: { auth } });
    await assert.rejects(collect({ url: m.url, cfg: MOCK_CONFIG, log: () => {} }), (e) => e instanceof AuthError && e.exitCode === code);
    m.close();
  });
}

test('대화형 모드: 사람이 인증을 끝내면 이어서 수집', async () => {
  authDir();
  const rows = mkRows();
  const m = await startMock({ rows, mode: 'pages', state: { auth: 'twofactor' } });
  const logs = [];
  setTimeout(() => { m.state.auth = 'ok'; }, 2500); // 사람이 인증을 마친 상황
  const e = await collect({ url: m.url, cfg: { ...MOCK_CONFIG, nextButton: '#next' }, interactive: true, log: (s) => logs.push(s) });
  m.close();
  assert.ok(logs.some((l) => l.includes('추가인증')));
  assert.equal(e.counts.total, rows.length);
});
