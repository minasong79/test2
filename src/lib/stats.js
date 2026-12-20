import { kstDateString } from './time.js';
import { TOPICS, INTENT_LABEL } from './analysis.js';

const KST = 9 * 3600e3;
const k = (ms) => new Date(ms + KST); // UTC getter 가 KST 값이 되도록 이동

export function periodRange(period, now = new Date()) {
  const n = k(now.getTime());
  const y = n.getUTCFullYear(), m = n.getUTCMonth(), d = n.getUTCDate();
  const startOf = (yy, mm, dd) => Date.UTC(yy, mm, dd) - KST;
  if (period === 'week') {
    const dow = (n.getUTCDay() + 6) % 7; // 월=0
    const s = startOf(y, m, d - dow);
    return { period, start: s, end: s + 7 * 86400e3, bucket: 'day' };
  }
  if (period === 'month') {
    const s = startOf(y, m, 1), e = startOf(y, m + 1, 1);
    return { period, start: s, end: e, bucket: 'day' };
  }
  const s = startOf(y, m, d);
  return { period: 'today', start: s, end: s + 86400e3, bucket: 'hour' };
}

function inPeriod(chats, r) {
  return Object.values(chats).filter((c) => c.last && Date.parse(c.last) >= r.start && Date.parse(c.last) < r.end);
}

export function buildStats(ledger, history, period, now = new Date()) {
  const r = periodRange(period, now);
  const list = inPeriod(ledger.chats, r);
  const nb = r.bucket === 'hour' ? 24 : Math.round((r.end - r.start) / 86400e3);
  const bars = Array.from({ length: nb }, (_, i) => ({ label: r.bucket === 'hour' ? `${i}시` : (r.period === 'week' ? '월화수목금토일'[i] : `${i + 1}일`), count: 0 }));
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0)); // [월..일][시]
  for (const c of list) {
    const t = Date.parse(c.last), kk = k(t);
    const idx = r.bucket === 'hour' ? kk.getUTCHours() : Math.floor((t - r.start) / 86400e3);
    if (bars[idx]) bars[idx].count++;
    heat[(kk.getUTCDay() + 6) % 7][kk.getUTCHours()]++;
  }
  const startDate = kstDateString(new Date(r.start)), endDate = kstDateString(new Date(r.end - 1));
  const resp = ledger.responses.filter((x) => x.date >= startDate && x.date <= endDate);
  const avgSecs = resp.length ? Math.round(resp.reduce((a, x) => a + x.secs, 0) / resp.length) : null;
  const days = history.history || [];
  const today = days.at(-1), prev = days.length > 1 ? days.at(-2) : null;
  return {
    period: r.period, range: { start: startDate, end: endDate }, total: list.length, bars, heat,
    firstResponse: { avgSecs, samples: resp.length },
    unansweredDelta: today && prev ? { today: today.unanswered, prevDate: prev.date, prev: prev.unanswered, diff: today.unanswered - prev.unanswered } : null,
  };
}

export function buildAnalysis(ledger, latest, period, now = new Date()) {
  const r = periodRange(period, now);
  const list = inPeriod(ledger.chats, r);
  const labeled = list.filter((c) => c.topic);
  const topics = TOPICS.map((t) => ({ topic: t, count: labeled.filter((c) => c.topic === t).length }));
  const faq = {};
  for (const c of labeled) if (c.intent) faq[c.intent] = (faq[c.intent] || 0) + 1;
  const top = Object.entries(faq).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([id, count]) => ({ question: INTENT_LABEL[id], count }));
  const now0 = now.getTime();
  const attention = (latest?.unansweredList || []).map((x) => {
    const reasons = [];
    if (x.complaint) reasons.push('불만');
    if (x.urgent) reasons.push('급함');
    if (x.lastMessageAt && now0 - Date.parse(x.lastMessageAt) > 86400e3) reasons.push('장기 미응답');
    return reasons.length ? { lastMessageAt: x.lastMessageAt, topic: x.topic, reasons } : null;
  }).filter(Boolean);
  return {
    period: r.period, analyzed: labeled.length, unlabeled: list.length - labeled.length, topics, faq: top,
    attention: { total: attention.length, complaint: attention.filter((a) => a.reasons.includes('불만')).length,
      urgent: attention.filter((a) => a.reasons.includes('급함')).length, longWait: attention.filter((a) => a.reasons.includes('장기 미응답')).length, items: attention },
  };
}
