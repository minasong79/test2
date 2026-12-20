// 목록을 끝까지 읽는다. 읽기 전용: 클릭은 '다음 페이지' 버튼에만, 입력은 하지 않는다. 대화방은 열지 않는다(읽음 처리 방지).
// 고객 이름·미리보기 문구는 페이지에서 가져오자마자 analyzeMessage 로 라벨만 뽑고 버린다. 원문은 이 파일 밖으로 나가지 않는다.
import { analyzeMessage } from '../lib/analysis.js';
import { hasAnomaly, AuthError } from './auth.js';

function readRows(sel) {
  const hash = (s) => {
    let a = 5381, b = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { a = ((a * 33) ^ s.charCodeAt(i)) >>> 0; b = Math.imul(b ^ s.charCodeAt(i), 16777619) >>> 0; }
    return a.toString(36) + b.toString(36);
  };
  return [...document.querySelectorAll(sel.row)].map((r) => {
    const q = (s) => (s ? r.querySelector(s) : null);
    const idEl = sel.rowId ? q(sel.rowId) || (r.matches(sel.rowId) ? r : null) : null;
    const key = idEl && idEl.getAttribute(sel.rowIdAttr || 'href') ? idEl.getAttribute(sel.rowIdAttr || 'href') : r.innerText;
    const t = q(sel.time), st = q(sel.status), nm = q(sel.name), pv = q(sel.preview);
    return {
      key: hash(key),
      timeText: t ? t.textContent.trim() : '',
      statusText: st ? st.textContent.trim() : '',
      unread: sel.unread ? !!q(sel.unread) : false,
      _name: nm ? nm.textContent.trim() : '',
      _preview: pv ? pv.textContent.trim() : '',
    };
  });
}

/** 원문 필드를 라벨로 바꾸고 제거 */
function sanitize({ _name, _preview, ...row }, analyzeText) {
  return analyzeText ? { ...row, ...analyzeMessage(_preview, [_name]) } : row;
}

export async function readAllRows(page, cfg, log = () => {}) {
  const analyzeText = !!cfg.preview; // 미리보기 선택자가 없으면 상담 분석은 하지 않는다
  const seen = new Map();
  let idle = 0;
  for (let round = 0; round < (cfg.maxRounds || 3000) && idle < 3; round++) {
    const before = seen.size;
    for (const raw of await page.evaluate(readRows, cfg)) if (!seen.has(raw.key)) seen.set(raw.key, sanitize(raw, analyzeText));
    if (round % 5 === 4 && (page._blockedStatus || (await hasAnomaly(page, cfg)))) throw new AuthError('anomaly', '수집 중 이상 접속 경고가 감지되어 즉시 중단했습니다.');
    let moved = false;
    if (cfg.nextButton) {
      const next = page.locator(cfg.nextButton).first();
      if ((await next.count()) && (await next.isVisible()) && (await next.isEnabled())) { await next.click(); moved = true; }
    }
    let atBottom = true;
    if (!moved) {
      atBottom = await page.evaluate((c) => {
        const el = c ? document.querySelector(c) : null;
        if (el) { el.scrollTop += el.clientHeight * 0.8; return el.scrollTop + el.clientHeight >= el.scrollHeight - 4; }
        window.scrollBy(0, window.innerHeight * 0.8);
        return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
      }, cfg.scrollContainer);
    }
    await page.waitForTimeout(cfg.settleMs ?? 900);
    idle = seen.size === before && atBottom ? idle + 1 : 0;
    if (round % 10 === 9) log(`  … ${seen.size}건 읽음`);
  }
  return [...seen.values()];
}

export async function readPageCounts(page, cfg) {
  const out = {};
  for (const [key, selector] of Object.entries(cfg.pageCounts || {})) {
    const loc = page.locator(selector).first();
    if (!(await loc.count())) { out[key] = null; continue; }
    const m = (await loc.textContent()).replace(/,/g, '').match(/\d+/);
    out[key] = m ? Number(m[0]) : null;
  }
  return out;
}
