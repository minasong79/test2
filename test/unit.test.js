import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseKakaoTime } from '../src/lib/time.js';
import { aggregate, reconcile } from '../src/lib/aggregate.js';
import { createStore } from '../src/lib/store.js';
import { maskPII } from '../src/lib/privacy.js';
import { analyzeMessage } from '../src/lib/analysis.js';
import { createLedger } from '../src/lib/ledger.js';
import { createAppState, normalizeChannelUrl } from '../src/lib/appstate.js';
import { buildStats, buildAnalysis } from '../src/lib/stats.js';
import { createApp, listen } from '../src/server.js';
import http from 'node:http';

const NOW = new Date('2026-12-20T06:30:00Z'); // KST 15:30 (일요일)
const kst = (iso) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 16);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kd-'));

test('시각 파싱', () => {
  assert.equal(kst(parseKakaoTime('오후 3:20', NOW).iso), '2026-12-20T15:20');
  assert.equal(kst(parseKakaoTime('어제 오후 11:10', NOW).iso), '2026-12-19T23:10');
  assert.deepEqual([kst(parseKakaoTime('어제', NOW).iso), parseKakaoTime('어제', NOW).approx], ['2026-12-19T00:00', true]);
  assert.equal(kst(parseKakaoTime('12월 18일', NOW).iso), '2026-12-18T00:00');
  assert.equal(kst(parseKakaoTime('2025. 12. 18. 오전 9:00', NOW).iso), '2025-12-18T09:00');
  assert.equal(kst(parseKakaoTime('12월 30일', NOW).iso), '2025-12-30T00:00');
  assert.equal(parseKakaoTime('10분 전', NOW).iso, '2026-12-20T06:20:00.000Z');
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
  assert.deepEqual(e.unansweredList.map((x) => kst(x.lastMessageAt || '1970-01-01T00:00Z').slice(5, 16)), ['12-18T00:00', '12-19T13:00', '12-20T15:00', '01-01T09:00']);
});

test('대조', () => {
  const c = { total: 5, unread: 1, unanswered: 2, answered: 2, done: 1, unknown: 0 };
  assert.equal(reconcile(c, { total: 5, unanswered: 2 }).ok, true);
  assert.equal(reconcile(c, { total: 5, unanswered: 3 }).ok, false);
  assert.equal(reconcile(c, {}).ok, false);
});

test('개인정보 마스킹: 전화·이메일·이름·카드·주민번호·링크·계좌', () => {
  const raw = '홍길동입니다. 010-1234-5678 / 02-345-6789 / hong@test.co.kr / 1234-5678-9012-3456 / 900101-1234567 / https://x.kr/a?b=1 / 110-123-456789 김철수님 감사합니다';
  const m = maskPII(raw, ['홍길동']);
  for (const leak of ['홍길동', '010', '5678', 'hong@', '9012', '900101', 'x.kr', '456789', '김철수']) assert.ok(!m.includes(leak), `${leak} 가 남아있음: ${m}`);
  assert.ok(m.includes('[이름]') && m.includes('[전화번호]') && m.includes('[이메일]'));
});

test('분류: 유형·FAQ·불만·급함, 결과에 원문이 없다', () => {
  const a = analyzeMessage('환불 너무 늦어서 불만입니다 빨리 처리해주세요 010-1111-2222', []);
  assert.deepEqual([a.topic, a.intent, a.complaint, a.urgent], ['환불·취소', 'refund', true, true]);
  assert.equal(analyzeMessage('가격이 얼마예요?').topic, '가격');
  assert.equal(analyzeMessage('수강 신청 방법 알려주세요').topic, '신청 방법');
  assert.equal(analyzeMessage('다음 주 일정 언제인가요').topic, '일정');
  assert.equal(analyzeMessage('안녕하세요').topic, '기타');
  assert.ok(!JSON.stringify(a).includes('010'));
});

test('저장소: 허용되지 않은 필드는 버려진다 / 전일 비교', async () => {
  const s = createStore(tmp());
  const base = (date, un) => ({
    date, collectedAt: `${date}T01:00:00Z`, counts: { total: 10, unread: 1, unanswered: un, answered: 5, done: 2, unknown: 0 },
    unansweredList: [{ lastMessageAt: `${date}T00:00:00Z`, approx: false, status: 'unanswered', unread: true, topic: '가격', customerName: '홍길동', text: '비밀' }],
  });
  await s.upsert(base('2026-12-19', 3)); await s.upsert(base('2026-12-20', 5));
  const raw = fs.readFileSync(s.file, 'utf8');
  assert.ok(!raw.includes('홍길동') && !raw.includes('비밀'));
  const sum = await s.summary();
  assert.equal(sum.latest.counts.unanswered - sum.previous.counts.unanswered, 2);
  await assert.rejects(s.upsert({ ...base('2026-12-20', 1), counts: { total: 'x' } }));
});

test('원장: 첫 응답 시간 계산과 저장 필드', () => {
  const dir = tmp(), l = createLedger(dir);
  const t1 = new Date('2026-12-20T01:00:00Z'); // KST 10:00
  l.update([{ key: 'k1', timeText: '오전 9:00', statusText: '미답변', unread: true, topic: '가격', intent: 'price', complaint: false, urgent: false }], rules, t1);
  const t2 = new Date('2026-12-20T03:00:00Z'); // KST 12:00, 우리가 오전 9:40 에 답변
  l.update([{ key: 'k1', timeText: '오전 9:40', statusText: '답변완료', unread: false }], rules, t2);
  const db = l.read();
  assert.deepEqual(db.responses.map((x) => x.secs), [2400]); // 40분
  const chat = Object.values(db.chats)[0];
  assert.equal(chat.topic, '가격'); // 답변 후에도 분류 라벨 유지
  assert.deepEqual(Object.keys(chat).sort(), ['complaint', 'first', 'intent', 'last', 'pendingSince', 'seen', 'state', 'topic', 'urgent']);
  assert.ok(!fs.readFileSync(l.file, 'utf8').includes('k1')); // 원본 키는 해시로만 저장
});

test('통계: 기간·막대·히트맵·평균 응답', () => {
  const ledger = { chats: {
    a: { last: '2026-12-20T01:00:00Z', state: 'unanswered', topic: '가격', intent: 'price' }, // 일 10시
    b: { last: '2026-12-19T05:00:00Z', state: 'answered', topic: '일정', intent: 'schedule' }, // 토 14시
    c: { last: '2026-11-01T05:00:00Z', state: 'done', topic: '불만', intent: null },
  }, responses: [{ date: '2026-12-20', secs: 600 }, { date: '2026-12-20', secs: 1800 }] };
  const hist = { history: [{ date: '2026-12-19', unanswered: 2 }, { date: '2026-12-20', unanswered: 5 }] };
  const today = buildStats(ledger, hist, 'today', NOW);
  assert.equal(today.total, 1); assert.equal(today.bars[10].count, 1); assert.equal(today.heat[6][10], 1);
  assert.equal(today.firstResponse.avgSecs, 1200); assert.equal(today.unansweredDelta.diff, 3);
  assert.equal(buildStats(ledger, hist, 'week', NOW).total, 2);
  assert.equal(buildStats(ledger, hist, 'week', NOW).bars[5].count, 1); // 토요일
  assert.equal(buildStats(ledger, hist, 'month', NOW).total, 2);
  const an = buildAnalysis(ledger, { unansweredList: [{ lastMessageAt: '2026-12-18T00:00:00Z', topic: '불만', complaint: true, urgent: false }] }, 'month', NOW);
  assert.equal(an.topics.find((t) => t.topic === '가격').count, 1);
  assert.equal(an.faq[0].question, '가격(비용)이 얼마인가요?');
  assert.deepEqual(an.attention.items[0].reasons, ['불만', '장기 미응답']);
});

test('수집 제한: 하루 3회, 이상 접속 중단 후 차단, 해제', () => {
  const a = createAppState(tmp());
  for (let i = 0; i < 3; i++) { assert.equal(a.checkCollect(NOW).ok, true); a.recordRun(NOW); }
  const r = a.checkCollect(NOW); assert.equal(r.ok, false); assert.equal(r.code, 14);
  assert.equal(a.checkCollect(new Date(NOW.getTime() + 86400e3)).ok, true); // 다음 날은 다시 가능
  a.halt('테스트');
  assert.equal(a.checkCollect(new Date(NOW.getTime() + 86400e3)).code, 13);
  a.clearHalt(); assert.equal(a.checkCollect(new Date(NOW.getTime() + 86400e3)).ok, true);
});

test('설정: 카카오 관리자센터 주소만 허용', () => {
  const a = createAppState(tmp());
  assert.throws(() => a.saveSettings({ channels: [{ name: 'x', url: 'https://evil.example/chats' }] }));
  assert.throws(() => a.saveSettings({ perDay: 5 }));
  const s = a.saveSettings({ channels: [{ id: 'c1', name: '내 채널', url: 'https://center-pf.kakao.com/_abc/chats' }], perDay: 2 });
  assert.equal(s.active, 'c1');
  const want = 'https://center-pf.kakao.com/_LxadXj/chats';
  for (const x of ['http://pf.kakao.com/_LxadXj', 'pf.kakao.com/_LxadXj', 'http://center-pf.kakao.com/_LxadXj', 'https://center-pf.kakao.com/_LxadXj/chats', 'https://center-pf.kakao.com/_LxadXj/dashboard', '_LxadXj', ' https://pf.kakao.com/_LxadXj/chat '])
    assert.equal(normalizeChannelUrl(x), want, x);
  for (const x of ['https://evil.example/_LxadXj', 'https://pf.kakao.com.evil.io/_LxadXj', 'https://pf.kakao.com/', 'hello']) assert.equal(normalizeChannelUrl(x), null, x);
  assert.equal(a.saveSettings({ channels: [{ id: 'c2', name: 'x', url: 'http://pf.kakao.com/_LxadXj' }] }).channels[0].url, want);
});

test('서버: 로컬 전용 보호(Host/Origin), 설정 API, 외부 리소스 차단 CSP', async () => {
  const app = createApp({ dataDir: tmp() });
  const srv = await listen(app); const base = `http://127.0.0.1:${srv.address().port}`;
  const ok = await fetch(base + '/api/summary'); assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-security-policy'), /connect-src 'self'/);
  const rawStatus = (host) => new Promise((res) => http.get({ host: '127.0.0.1', port: srv.address().port, path: '/api/summary', headers: { host }, agent: false }, (r) => { r.resume(); res(r.statusCode); }));
  assert.equal(await rawStatus('evil.example.com'), 403); // DNS rebinding 방어
  assert.equal(await rawStatus(`127.0.0.1:${srv.address().port}`), 200);
  assert.equal((await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json', origin: 'http://evil.example' }, body: '{}' })).status, 403);
  const bad = await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channels: [{ url: 'https://evil.example' }] }) });
  assert.equal(bad.status, 400);
  assert.equal((await fetch(base + '/api/ingest', { method: 'POST' })).status, 404); // 외부 전송 수신 경로 없음
  const html = await (await fetch(base + '/')).text();
  assert.ok(!/https?:\/\/(?!127)/.test(html.replace(/https:\/\/center-pf\.kakao\.com\/_xxxx\/chats/, '')), '화면에 외부 주소 로드 없음');
  srv.closeAllConnections?.(); srv.close();
});
