// 목록을 끝까지 읽는다(스크롤 + 다음 버튼 모두 지원). 읽기 전용: 클릭은 '다음 페이지' 버튼에만, 입력은 하지 않는다.
// 페이지 안에서 고객명/메시지 본문은 읽지 않는다. 행을 구분하는 키는 페이지 안에서 해시로만 쓰고 반환값에서 버린다.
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
    const t = q(sel.time), st = q(sel.status);
    return {
      key: hash(key),
      timeText: t ? t.textContent.trim() : '',
      statusText: st ? st.textContent.trim() : '',
      unread: sel.unread ? !!q(sel.unread) : false,
    };
  });
}

export async function readAllRows(page, cfg, log = () => {}) {
  const seen = new Map();
  let idle = 0;
  for (let round = 0; round < (cfg.maxRounds || 3000) && idle < 3; round++) {
    const before = seen.size;
    for (const r of await page.evaluate(readRows, cfg)) if (!seen.has(r.key)) seen.set(r.key, r);
    let moved = false;
    if (cfg.nextButton) {
      const next = page.locator(cfg.nextButton).first();
      if ((await next.count()) && (await next.isVisible()) && (await next.isEnabled())) {
        await next.click();
        moved = true;
      }
    }
    let atBottom = true;
    if (!moved) {
      // 화면 높이의 80%씩 내려가며 매번 읽는다(가상 스크롤로 위쪽 행이 DOM에서 빠지는 목록 대비)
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
  return [...seen.values()].map(({ key, ...rest }) => rest);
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
