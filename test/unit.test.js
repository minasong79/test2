import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseKakaoTime } from '../src/lib/time.js';
import { aggregate, reconcile } from '../src/lib/aggregate.js';
import { createStore } from '../src/lib/store.js';
import { createApp } from '../src/server.js';
import http from 'node:http';

const NOW = new Date('2026-12-20T06:30:00Z'); // KST 15:30
const kst = (iso) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 16);

test('시각 파싱', () => {
  assert.equal(kst(parseKakaoTime('오후 3:20', NOW).iso), '2026-12-20T15:20');
  assert.equal(kst(parseKakaoTime('오전 12:05', NOW).iso), '2026-12-20T00:05');
  assert.equal(kst(parseKakaoTime('어제 오후 11:10', NOW).iso), '2026-12-19T23:10');
  assert.deepEqual([kst(parseKakaoTime('어제', NOW).iso), parseKakaoTime('어제', NOW).approx], ['2026-12-19T00:00', true]);
  assert.equal(kst(parseKakaoTime('12월 18일', NOW).iso), '2026-12-18T00:00');
  assert.equal(kst(parseKakaoTime('2025. 12. 18. 오전 9:00', NOW).iso), '2025-12-18T09:00');
  assert.equal(kst(parseKakaoTime('12월 30일', NOW).iso), '2025-12-30T00:00'); // 미래 날짜 → 작년
  assert.equal(kst(parseKakaoTime('15:45', NOW).iso), '2026-12-20T00:45'.replace('00:45', '15:45'));
  assert.equal(parseKakaoTime('10분 전', NOW).iso, '2026-12-20T06:20:00.000Z');
  assert.equal(parseKakaoTime('', NOW), null);
  assert.equal(parseKakaoTime('알수없음', NOW), null);
});

const rules = { unanswered: '미답변', answered: '답변완료', done: '^완료$' };
test('집계와 정렬(오래된 순)', () => {
  const rows = [
    { timeText: '오후 3:00', statusText: '미답변', unread: true },
    { timeText: '12월 18일', statusText: '미답변', unread: false },
    { timeText: '어제 오후 1:00', statusText: '미답변', unread: false },
    { timeText: '???', statusText: '미답변', unread: false },
    { timeText: '오후 1:00', statusText: '답변완료', unread: false },
    { timeText: '오전 1:00', statusText: '완료', unread: true },
    { timeText: '오전 1:00', statusText: '이상한상태', unread: false },
  ];
  const e = aggregate(rows, rules, NOW);
  assert.deepEqual(e.counts, { total: 7, unread: 2, unanswered: 4, answered: 1, done: 1, unknown: 1 });
  assert.deepEqual(e.unansweredList.map((x) => kst(x.lastMessageAt || '1970-01-01T00:00Z').slice(5, 16)),
    ['12-18T00:00', '12-19T13:00', '12-20T15:00', '01-01T09:00']);
  assert.equal(e.unansweredList.at(-1).lastMessageAt, null);
  assert.ok(Object.keys(e.unansweredList[0]).every((k) => ['lastMessageAt', 'approx', 'status', 'unread'].includes(k)));
});

test('대조', () => {
  const c = { total: 5, unread: 1, unanswered: 2, answered: 2, done: 1, unknown: 0 };
  assert.equal(reconcile(c, { total: 5, unanswered: 2 }).ok, true);
  assert.equal(reconcile(c, { total: 5, unanswered: 3 }).ok, false);
  assert.equal(reconcile(c, {}).ok, false);
});

test('저장소: 허용되지 않은 필드는 버려진다 / 전일 비교', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-'));
  const s = createStore(dir);
  const base = (date, un) => ({
    date, collectedAt: `${date}T01:00:00Z`, counts: { total: 10, unread: 1, unanswered: un, answered: 5, done: 2, unknown: 0 },
    unansweredList: [{ lastMessageAt: `${date}T00:00:00Z`, approx: false, status: 'unanswered', unread: true, customerName: '홍길동', text: '비밀' }],
  });
  await s.upsert(base('2026-12-19', 3)); await s.upsert(base('2026-12-20', 5));
  const raw = fs.readFileSync(s.file, 'utf8');
  assert.ok(!raw.includes('홍길동') && !raw.includes('비밀'));
  const sum = await s.summary();
  assert.equal(sum.latest.counts.unanswered - sum.previous.counts.unanswered, 2);
  await assert.rejects(s.upsert({ ...base('2026-12-20', 1), counts: { total: 'x' } }));
});

test('서버: 토큰 없는 전송 거부, 인증 후 조회', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-'));
  const app = createApp({ dataDir: dir, ingestToken: 'tok', user: 'u', pass: 'p' });
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const body = JSON.stringify({ date: '2026-12-20', collectedAt: NOW.toISOString(), counts: { total: 1, unread: 0, unanswered: 1, answered: 0, done: 0, unknown: 0 }, unansweredList: [{ lastMessageAt: null, status: 'unanswered' }] });
  const h = { 'content-type': 'application/json' };
  assert.equal((await fetch(base + '/api/ingest', { method: 'POST', headers: h, body })).status, 401);
  assert.equal((await fetch(base + '/api/ingest', { method: 'POST', headers: { ...h, authorization: 'Bearer tok' }, body })).status, 200);
  assert.equal((await fetch(base + '/api/summary')).status, 401);
  const ok = await fetch(base + '/api/summary', { headers: { authorization: 'Basic ' + Buffer.from('u:p').toString('base64') } });
  assert.equal((await ok.json()).latest.counts.unanswered, 1);
  srv.close();
});

test('Redis(Upstash REST) 저장소: 가짜 서버로 저장·조회·전일 비교', async () => {
  const kv = new Map(), hs = new Map();
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      if (req.headers.authorization !== 'Bearer T' || req.url !== '/pipeline') { res.statusCode = 401; return res.end('{}'); }
      const out = JSON.parse(b).map(([cmd, k, ...a]) => {
        if (cmd === 'SET') { kv.set(k, a[0]); return { result: 'OK' }; }
        if (cmd === 'GET') return { result: kv.get(k) ?? null };
        if (cmd === 'HSET') { hs.set(a[0], a[1]); return { result: 1 }; }
        if (cmd === 'HGETALL') return { result: [...hs].flat() };
        if (cmd === 'HDEL') { a.forEach((d) => hs.delete(d)); return { result: a.length }; }
        return { error: 'unknown ' + cmd };
      });
      res.end(JSON.stringify(out));
    });
  }).listen(0);
  const s = createStore('unused', { UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${srv.address().port}`, UPSTASH_REDIS_REST_TOKEN: 'T' });
  assert.equal(s.kind, 'redis');
  const mk = (date, un) => ({ date, collectedAt: `${date}T01:00:00Z`, counts: { total: 9, unread: 0, unanswered: un, answered: 3, done: 1, unknown: 0 }, unansweredList: [{ lastMessageAt: null, status: 'unanswered', name: '홍길동' }] });
  await s.upsert(mk('2026-12-19', 2)); await s.upsert(mk('2026-12-20', 6)); await s.upsert(mk('2026-12-20', 7));
  const sum = await s.summary();
  assert.equal(sum.latest.counts.unanswered, 7);
  assert.equal(sum.previous.counts.unanswered, 2);
  assert.deepEqual(sum.history.map((h) => h.date), ['2026-12-19', '2026-12-20']);
  assert.ok(![...kv.values()].join('').includes('홍길동'));
  srv.close();
});
