// 모든 데이터는 이 PC의 폴더(dir) 안 JSON 파일에만 저장된다. 네트워크 전송 코드 없음.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TOPICS } from './analysis.js';

const KEEP_DAYS = 120;

export function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(data));
  fs.renameSync(file + '.tmp', file);
}
export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function validateEntry(e) {
  const fail = (m) => { throw new Error('invalid entry: ' + m); };
  if (!e || typeof e !== 'object') fail('not an object');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) fail('date');
  if (Number.isNaN(Date.parse(e.collectedAt))) fail('collectedAt');
  const c = e.counts || {}, counts = {};
  for (const k of ['total', 'unread', 'unanswered', 'answered', 'done', 'unknown']) {
    if (!Number.isInteger(c[k]) || c[k] < 0 || c[k] > 1e6) fail('counts.' + k);
    counts[k] = c[k];
  }
  if (!Array.isArray(e.unansweredList) || e.unansweredList.length > 20000) fail('unansweredList');
  // 허용한 필드만 복사 → 그 외 값(이름, 본문 등)은 저장될 수 없다
  const unansweredList = e.unansweredList.map((x) => {
    if (x.lastMessageAt !== null && Number.isNaN(Date.parse(x.lastMessageAt))) fail('lastMessageAt');
    if (x.status !== 'unanswered') fail('status');
    return {
      lastMessageAt: x.lastMessageAt, approx: !!x.approx, status: 'unanswered', unread: !!x.unread,
      topic: TOPICS.includes(x.topic) ? x.topic : null, complaint: !!x.complaint, urgent: !!x.urgent,
    };
  });
  let reconcile = null;
  if (e.reconcile) {
    reconcile = {
      checked: Number(e.reconcile.checked) || 0, ok: !!e.reconcile.ok,
      items: (e.reconcile.items || []).slice(0, 10).map((i) => ({ key: String(i.key).slice(0, 20), page: Number(i.page), collected: Number(i.collected), match: !!i.match })),
    };
  }
  return { date: e.date, collectedAt: new Date(e.collectedAt).toISOString(), counts, unansweredList, reconcile };
}

export function createStore(dir) {
  const file = path.join(dir, 'history.json');
  return {
    dir, file,
    async upsert(entry) {
      const clean = validateEntry(entry);
      const db = readJson(file, { days: {} });
      db.days[clean.date] = clean;
      const keys = Object.keys(db.days).sort();
      for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete db.days[k];
      atomicWrite(file, db);
      return clean;
    },
    async summary(limit = 30) {
      const db = readJson(file, { days: {} });
      const dates = Object.keys(db.days).sort();
      return {
        latest: dates.length ? db.days[dates.at(-1)] : null,
        previous: dates.length > 1 ? db.days[dates.at(-2)] : null,
        history: dates.slice(-limit).map((d) => ({ date: d, ...db.days[d].counts })),
      };
    },
  };
}

/** 이 PC에만 있는 솔트. 상담 식별자를 되돌릴 수 없게 HMAC 하는 데 쓴다. */
export function localSalt(dir) {
  const f = path.join(dir, 'salt.key');
  try { return fs.readFileSync(f, 'utf8'); } catch {
    const s = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, s, { mode: 0o600 });
    return s;
  }
}
