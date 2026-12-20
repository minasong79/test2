// 관리자센터 목록의 시각 표기("오후 3:20", "어제", "12월 18일", "2025. 12. 18." 등)를 ISO 시각으로 변환.
// 모든 계산은 한국 표준시(KST, UTC+9) 기준.
const KST = 9 * 3600e3;

const kstParts = (d) => {
  const k = new Date(d.getTime() + KST);
  return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate() };
};
const fromKst = (y, m, d, hh = 0, mm = 0) => new Date(Date.UTC(y, m - 1, d, hh, mm) - KST);

export function kstDateString(date = new Date()) {
  const p = kstParts(date);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

function findClock(text) {
  let m = text.match(/(오전|오후)\s*(\d{1,2})\s*:\s*(\d{2})/);
  if (m) {
    let h = Number(m[2]) % 12;
    if (m[1] === '오후') h += 12;
    return { h, min: Number(m[3]) };
  }
  m = text.match(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
  return m ? { h: Number(m[1]), min: Number(m[2]) } : null;
}

/** @returns {{iso:string, approx:boolean}|null} approx=true 이면 시각 없이 날짜만 알 수 있었던 경우 */
export function parseKakaoTime(raw, now = new Date()) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const today = kstParts(now);
  const clock = findClock(text);
  const make = (y, m, d) =>
    clock
      ? { iso: fromKst(y, m, d, clock.h, clock.min).toISOString(), approx: false }
      : { iso: fromKst(y, m, d).toISOString(), approx: true };

  let m;
  if ((m = text.match(/(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/))) {
    return make(+m[1], +m[2], +m[3]);
  }
  if ((m = text.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일?/)) || (m = text.match(/^(\d{1,2})\s*[./]\s*(\d{1,2})\.?(?!\d|:)/))) {
    let y = today.y;
    const r = make(y, +m[1], +m[2]);
    if (new Date(r.iso).getTime() > now.getTime() + 24 * 3600e3) return make(y - 1, +m[1], +m[2]);
    return r;
  }
  if (/그저께|그제/.test(text)) {
    const p = kstParts(new Date(now.getTime() - 2 * 86400e3));
    return make(p.y, p.m, p.d);
  }
  if (/어제/.test(text)) {
    const p = kstParts(new Date(now.getTime() - 86400e3));
    return make(p.y, p.m, p.d);
  }
  if (/방금|지금/.test(text)) return { iso: now.toISOString(), approx: true };
  if ((m = text.match(/(\d+)\s*분\s*전/))) return { iso: new Date(now.getTime() - m[1] * 60e3).toISOString(), approx: true };
  if ((m = text.match(/(\d+)\s*시간\s*전/))) return { iso: new Date(now.getTime() - m[1] * 3600e3).toISOString(), approx: true };
  if ((m = text.match(/(\d+)\s*일\s*전/))) {
    const p = kstParts(new Date(now.getTime() - m[1] * 86400e3));
    return make(p.y, p.m, p.d);
  }
  if (clock) {
    let r = make(today.y, today.m, today.d);
    // 오늘 표기인데 미래 시각이면 전날로 간주(자정 직후 수집 등)
    if (new Date(r.iso).getTime() > now.getTime() + 3600e3) {
      const p = kstParts(new Date(now.getTime() - 86400e3));
      r = make(p.y, p.m, p.d);
    }
    return r;
  }
  return null;
}
