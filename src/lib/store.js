import fs from 'node:fs';
import path from 'node:path';

const STATES = ['unanswered'];
const KEEP_DAYS = 120;

export function validateEntry(e) {
  const fail = (m) => { throw new Error('invalid entry: ' + m); };
  if (!e || typeof e !== 'object') fail('not an object');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) fail('date');
  if (Number.isNaN(Date.parse(e.collectedAt))) fail('collectedAt');
  const c = e.counts || {};
  const counts = {};
  for (const k of ['total', 'unread', 'unanswered', 'answered', 'done', 'unknown']) {
    if (!Number.isInteger(c[k]) || c[k] < 0 || c[k] > 1e6) fail('counts.' + k);
    counts[k] = c[k];
  }
  if (!Array.isArray(e.unansweredList) || e.unansweredList.length > 20000) fail('unansweredList');
  // 허용한 필드만 복사 → 그 외 값(이름, 본문 등)은 저장될 수 없다
  const unansweredList = e.unansweredList.map((x) => {
    if (x.lastMessageAt !== null && Number.isNaN(Date.parse(x.lastMessageAt))) fail('lastMessageAt');
    if (!STATES.includes(x.status)) fail('status');
    return { lastMessageAt: x.lastMessageAt, approx: !!x.approx, status: x.status, unread: !!x.unread };
  });
  let reconcile = null;
  if (e.reconcile) {
    reconcile = {
      checked: Number(e.reconcile.checked) || 0,
      ok: !!e.reconcile.ok,
      items: (e.reconcile.items || []).slice(0, 10).map((i) => ({
        key: String(i.key).slice(0, 20), page: Number(i.page), collected: Number(i.collected), match: !!i.match,
      })),
    };
  }
  return { date: e.date, collectedAt: new Date(e.collectedAt).toISOString(), counts, unansweredList, reconcile };
}

const sortDates = (ds) => [...ds].sort();

function fileBackend(dir) {
  const file = path.join(dir, 'history.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { days: {} }; } };
  return {
    file,
    async put(entry) {
      const db = read();
      db.days[entry.date] = entry;
      const keys = sortDates(Object.keys(db.days));
      for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete db.days[k];
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(db));
      fs.renameSync(file + '.tmp', file);
    },
    async recent(limit) {
      const db = read();
      const dates = sortDates(Object.keys(db.days));
      return {
        latest: dates.length ? db.days[dates.at(-1)] : null,
        previous: dates.length > 1 ? db.days[dates.at(-2)] : null,
        history: dates.slice(-limit).map((d) => ({ date: d, ...db.days[d].counts })),
      };
    },
  };
}

// Upstash Redis REST (Vercel Marketplace 의 KV_REST_API_* 변수도 지원). 의존성 없이 fetch 사용.
function redisBackend(url, token) {
  const run = async (cmds) => {
    const res = await fetch(url.replace(/\/$/, '') + '/pipeline', {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(cmds),
    });
    if (!res.ok) throw new Error('redis http ' + res.status);
    const out = await res.json();
    const bad = out.find((r) => r.error);
    if (bad) throw new Error('redis: ' + bad.error);
    return out.map((r) => r.result);
  };
  const TTL = KEEP_DAYS * 86400;
  return {
    async put(entry) {
      await run([
        ['SET', 'kakao:day:' + entry.date, JSON.stringify(entry), 'EX', String(TTL)],
        ['HSET', 'kakao:counts', entry.date, JSON.stringify(entry.counts)],
      ]);
      const [hash] = await run([['HGETALL', 'kakao:counts']]);
      const dates = sortDates(Array.from({ length: hash.length / 2 }, (_, i) => hash[i * 2]));
      const old = dates.slice(0, Math.max(0, dates.length - KEEP_DAYS));
      if (old.length) await run([['HDEL', 'kakao:counts', ...old]]);
    },
    async recent(limit) {
      const [hash] = await run([['HGETALL', 'kakao:counts']]);
      const map = {};
      for (let i = 0; i < hash.length; i += 2) map[hash[i]] = JSON.parse(hash[i + 1]);
      const dates = sortDates(Object.keys(map));
      const pick = dates.slice(-2);
      const got = pick.length ? await run(pick.map((d) => ['GET', 'kakao:day:' + d])) : [];
      const parse = (v) => (v ? JSON.parse(v) : null);
      const latest = pick.length ? parse(got[pick.length - 1]) : null;
      const previous = pick.length > 1 ? parse(got[0]) : null;
      return { latest, previous, history: dates.slice(-limit).map((d) => ({ date: d, ...map[d] })) };
    },
  };
}

/** Redis 환경변수가 있으면 Redis(Vercel 등 서버리스), 없으면 파일(Railway 볼륨/로컬) */
export function createStore(dir = 'data', env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  const backend = url && token ? redisBackend(url, token) : fileBackend(dir);
  return {
    kind: url && token ? 'redis' : 'file',
    file: backend.file,
    async upsert(entry) { const clean = validateEntry(entry); await backend.put(clean); return clean; },
    summary: (limit = 30) => backend.recent(limit),
  };
}
