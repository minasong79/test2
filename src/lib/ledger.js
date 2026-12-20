// 상담 단위 통계 원장. 저장 항목: 익명 해시 ID, 마지막 메시지 시각, 상태, 분류 라벨. 이름·본문·미리보기는 없다.
import crypto from 'node:crypto';
import path from 'node:path';
import { parseKakaoTime, kstDateString } from './time.js';
import { classifyStatus } from './aggregate.js';
import { readJson, atomicWrite, localSalt } from './store.js';

const KEEP_MS = 120 * 86400e3;

export function createLedger(dir) {
  const file = path.join(dir, 'ledger.json');
  const salt = () => localSalt(dir);
  return {
    file,
    read: () => readJson(file, { chats: {}, responses: [] }),
    /** rows: [{key, timeText, statusText, unread, topic, intent, complaint, urgent}] */
    update(rows, statusRules, now = new Date()) {
      const db = readJson(file, { chats: {}, responses: [] });
      const s = salt();
      for (const r of rows) {
        const id = crypto.createHmac('sha256', s).update(r.key).digest('hex').slice(0, 16);
        const state = classifyStatus(r.statusText, statusRules);
        if (!state) continue;
        const t = parseKakaoTime(r.timeText, now);
        const prev = db.chats[id];
        const cur = {
          first: prev?.first ?? now.toISOString(), last: t ? t.iso : prev?.last ?? null, state,
          topic: prev?.topic ?? null, intent: prev?.intent ?? null, complaint: prev?.complaint ?? false, urgent: prev?.urgent ?? false,
          pendingSince: null, seen: now.toISOString(),
        };
        if (state === 'unanswered') {
          // 고객 메시지가 답을 기다리는 중: 가장 이른 대기 시작 시각을 유지
          cur.pendingSince = prev?.state === 'unanswered' && prev.pendingSince ? prev.pendingSince : cur.last;
          Object.assign(cur, { topic: r.topic ?? cur.topic, intent: r.intent ?? cur.intent, complaint: !!r.complaint, urgent: !!r.urgent });
        } else if (prev?.state === 'unanswered' && prev.pendingSince && t && !t.approx) {
          // 미응답이던 상담이 답변됨 → 마지막 메시지(우리 답변) 시각 − 고객 메시지 시각 = 첫 응답 시간
          const secs = (Date.parse(t.iso) - Date.parse(prev.pendingSince)) / 1000;
          if (secs > 0 && secs < 30 * 86400) db.responses.push({ date: kstDateString(now), secs: Math.round(secs) });
        }
        db.chats[id] = cur;
      }
      const cutoff = now.getTime() - KEEP_MS;
      for (const [id, c] of Object.entries(db.chats)) if (Date.parse(c.seen) < cutoff) delete db.chats[id];
      db.responses = db.responses.filter((x) => Date.parse(x.date) >= cutoff);
      atomicWrite(file, db);
    },
  };
}
