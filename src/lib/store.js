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

export function createStore(dir) {
  const file = path.join(dir, 'history.json');
  const read = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { days: {} }; }
  };
  return {
    file,
    /** 같은 날짜는 마지막 실행 결과로 덮어쓴다 */
    upsert(entry) {
      const clean = validateEntry(entry);
      const db = read();
      db.days[clean.date] = clean;
      const keys = Object.keys(db.days).sort();
      for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete db.days[k];
      fs.mkdirSync(dir, { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, file);
      return clean;
    },
    summary(limit = 30) {
      const dates = Object.keys(read().days).sort();
      const db = read();
      const latest = dates.length ? db.days[dates[dates.length - 1]] : null;
      const previous = dates.length > 1 ? db.days[dates[dates.length - 2]] : null;
      const history = dates.slice(-limit).map((d) => ({ date: d, ...db.days[d].counts }));
      return { latest, previous, history };
    },
  };
}
