import { parseKakaoTime, kstDateString } from './time.js';

/** 상태 배지 문구 → 'unanswered' | 'answered' | 'done' | null. rules: {state: 정규식문자열} (배열 순서대로 검사) */
export function classifyStatus(statusText, rules) {
  const t = String(statusText || '');
  for (const [state, pattern] of Object.entries(rules)) {
    if (new RegExp(pattern).test(t)) return state;
  }
  return null;
}

/**
 * rows: [{timeText, statusText, unread}]  (고객 이름·메시지 본문은 수집 단계에서 이미 제외됨)
 * 반환값은 저장 가능한 최소 정보만 포함한다.
 */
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
        lastMessageAt: t ? t.iso : null,
        approx: t ? t.approx : true,
        status: 'unanswered',
        unread: !!r.unread,
      });
    }
  }
  // 오래 기다린 순(마지막 메시지 시각 오름차순), 시각을 못 읽은 건은 맨 뒤
  unansweredList.sort((a, b) => {
    if (a.lastMessageAt === b.lastMessageAt) return 0;
    if (a.lastMessageAt === null) return 1;
    if (b.lastMessageAt === null) return -1;
    return a.lastMessageAt < b.lastMessageAt ? -1 : 1;
  });
  return {
    date: kstDateString(now),
    collectedAt: now.toISOString(),
    counts,
    unansweredList,
  };
}

/** 화면에 표시된 숫자(pageCounts)와 집계값 대조 */
export function reconcile(counts, pageCounts) {
  const items = [];
  for (const [key, shown] of Object.entries(pageCounts || {})) {
    if (shown == null) continue;
    items.push({ key, page: shown, collected: counts[key], match: shown === counts[key] });
  }
  return { checked: items.length, ok: items.length > 0 && items.every((i) => i.match) && counts.unknown === 0, items };
}
