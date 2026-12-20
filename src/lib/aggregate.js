import { parseKakaoTime, kstDateString } from './time.js';

export function classifyStatus(statusText, rules) {
  const t = String(statusText || '');
  for (const [state, pattern] of Object.entries(rules)) if (new RegExp(pattern).test(t)) return state;
  return null;
}

/** rows: [{timeText, statusText, unread, topic?, complaint?, urgent?}] (원문 없음) */
export function aggregate(rows, statusRules, now = new Date()) {
  const counts = { total: rows.length, unread: 0, unanswered: 0, answered: 0, done: 0, unknown: 0 };
  const unansweredList = [];
  for (const r of rows) {
    if (r.unread) counts.unread++;
    const state = classifyStatus(r.statusText, statusRules);
    if (!state) { counts.unknown++; continue; }
    counts[state]++;
    if (state === 'unanswered') {
      const t = parseKakaoTime(r.timeText, now);
      unansweredList.push({
        lastMessageAt: t ? t.iso : null, approx: t ? t.approx : true, status: 'unanswered', unread: !!r.unread,
        topic: r.topic || null, complaint: !!r.complaint, urgent: !!r.urgent,
      });
    }
  }
  unansweredList.sort((a, b) => {
    if (a.lastMessageAt === b.lastMessageAt) return 0;
    if (a.lastMessageAt === null) return 1;
    if (b.lastMessageAt === null) return -1;
    return a.lastMessageAt < b.lastMessageAt ? -1 : 1;
  });
  return { date: kstDateString(now), collectedAt: now.toISOString(), counts, unansweredList };
}

export function reconcile(counts, pageCounts) {
  const items = [];
  for (const [key, shown] of Object.entries(pageCounts || {})) {
    if (shown == null) continue;
    items.push({ key, page: shown, collected: counts[key], match: shown === counts[key] });
  }
  return { checked: items.length, ok: items.length > 0 && items.every((i) => i.match) && counts.unknown === 0, items };
}
