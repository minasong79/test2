// 로그인/추가인증 상태 감지. 인증을 대신 처리하거나 우회하는 코드는 없다: 감지하면 멈추고 사람을 기다리거나 종료한다.
export class AuthError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; this.exitCode = kind === 'twofactor' ? 11 : 10; }
}

export async function detectState(page, cfg) {
  const url = page.url();
  if ((cfg.twoFactorUrlPatterns || []).some((p) => new RegExp(p, 'i').test(url))) return 'twofactor';
  if ((cfg.loginUrlPatterns || []).some((p) => new RegExp(p, 'i').test(url))) return 'login';
  if (await page.locator(cfg.listContainer).count()) return 'ready';
  let body = '';
  try { body = await page.locator('body').innerText({ timeout: 2000 }); } catch { /* 이동 중 */ }
  if ((cfg.twoFactorTextPatterns || []).some((p) => new RegExp(p).test(body))) return 'twofactor';
  return 'unknown';
}

const MESSAGES = {
  login: '로그인이 필요합니다. 열린 브라우저 창에서 직접 로그인해 주세요.',
  twofactor: '관리자 추가인증(카카오톡/SMS)이 요청되었습니다. 자동화를 멈췄습니다. 직접 인증을 완료해 주세요.',
};

/**
 * 목록 화면이 보일 때까지 대기.
 * interactive=false(무인 실행): 로그인/추가인증이 보이면 즉시 AuthError.
 * interactive=true(창이 열린 상태): 사람이 끝낼 때까지 timeoutMs 동안 기다리며 안내만 출력.
 */
export async function waitForReady(page, cfg, { interactive, timeoutMs = 600000, log = console.error } = {}) {
  const started = Date.now();
  let lastNotified = null;
  for (;;) {
    const state = await detectState(page, cfg);
    if (state === 'ready') return;
    if (state === 'login' || state === 'twofactor') {
      if (!interactive) throw new AuthError(state, MESSAGES[state] + ' → `npm run login` 을 실행해 직접 처리한 뒤 다시 실행하세요.');
      if (lastNotified !== state) { log('[대기] ' + MESSAGES[state]); lastNotified = state; }
    } else if (!interactive && Date.now() - started > 15000) {
      throw new Error('채팅 목록 화면을 확인하지 못했습니다(listContainer 선택자 또는 URL 확인). `npm run inspect` 로 점검하세요.');
    }
    if (Date.now() - started > timeoutMs) throw new AuthError(state === 'twofactor' ? 'twofactor' : 'login', '대기 시간이 초과되었습니다.');
    await page.waitForTimeout(1000);
  }
}
