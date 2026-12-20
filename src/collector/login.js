// 사람이 직접 로그인(및 추가인증)하는 용도. 창을 열어두고 채팅 목록이 보이면 세션을 저장하고 종료한다.
import { openContext, loadConfig, requireChannelUrl } from './browser.js';
import { waitForReady } from './auth.js';

const url = requireChannelUrl();
const cfg = loadConfig(process.env.SELECTORS_FILE);
const ctx = await openContext({ headed: true });
const page = ctx.pages()[0] || (await ctx.newPage());
await page.goto(url, { waitUntil: 'domcontentloaded' });
console.error('브라우저 창에서 카카오 계정으로 직접 로그인하세요. 추가인증이 뜨면 직접 완료하세요. (최대 10분 대기)');
try {
  await waitForReady(page, cfg, { interactive: true, timeoutMs: 10 * 60 * 1000 });
  console.error('채팅 목록이 확인되었습니다. 세션을 저장했습니다. 이제 `npm run collect` 를 실행할 수 있습니다.');
  await ctx.close();
} catch (e) {
  console.error('실패: ' + e.message);
  await ctx.close();
  process.exit(e.exitCode || 1);
}
