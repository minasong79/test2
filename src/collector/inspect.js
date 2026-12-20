// 선택자 보정용: 첫 번째 행의 태그/클래스 '뼈대'만 출력한다(텍스트 내용은 출력하지 않음 → 고객 정보 노출 없음).
import { openContext, loadConfig, requireChannelUrl } from './browser.js';
import { waitForReady } from './auth.js';

const url = requireChannelUrl();
const cfg = loadConfig(process.env.SELECTORS_FILE);
const ctx = await openContext({ headed: true });
const page = ctx.pages()[0] || (await ctx.newPage());
await page.goto(url, { waitUntil: 'domcontentloaded' });
try {
  await waitForReady(page, cfg, { interactive: true, timeoutMs: 600000 });
} catch (e) { console.error(e.message); await ctx.close(); process.exit(e.exitCode || 1); }
const skeleton = await page.evaluate((rowSel) => {
  const row = document.querySelector(rowSel);
  if (!row) return null;
  const walk = (el, depth) => {
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '';
    const attrs = ['href', 'data-id', 'role'].filter((a) => el.hasAttribute(a)).map((a) => `[${a}]`).join('');
    return '  '.repeat(depth) + el.tagName.toLowerCase() + cls + attrs + '\n' + [...el.children].map((c) => walk(c, depth + 1)).join('');
  };
  return { count: document.querySelectorAll(rowSel).length, tree: walk(row, 0) };
}, cfg.row);
console.log(skeleton ? `row 선택자 '${cfg.row}' 일치 ${skeleton.count}개. 첫 행 구조:\n${skeleton.tree}` : `row 선택자 '${cfg.row}' 에 일치하는 요소가 없습니다. 개발자도구로 목록 항목 선택자를 찾아 config/selectors.json 을 수정하세요.`);
await ctx.close();
