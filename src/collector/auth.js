// 로그인/추가인증/이상 접속 경고 감지. 인증을 대신 처리하거나 우회하는 코드는 없다.
export class AuthError extends Error {
  constructor(kind, message) {
    super(message); this.kind = kind;
    this.exitCode = { login: 10, twofactor: 11, anomaly: 13 }[kind] || 12;
  }
}

export const anomalyRegex = (cfg) => new RegExp((cfg.anomalyTextPatterns || []).join('|'), 'i');

/** 페이지에 이상 접속 경고 문구가 있는지(본문을 가져오지 않고 브라우저 안에서만 검색) */
export async function hasAnomaly(page, cfg) {
  if (!(cfg.anomalyTextPatterns || []).length) return false;
  try { return (await page.locator('body').filter({ hasText: anomalyRegex(cfg) }).count()) > 0; } catch { return false; }
}

export async function detectState(page, cfg) {
  if (page._blockedStatus) return 'anomaly';
  if (await hasAnomaly(page, cfg)) return 'anomaly';
  const url = page.url();
  if ((cfg.twoFactorUrlPatterns || []).some((p) => new RegExp(p, 'i').test(url))) return 'twofactor';
  if ((cfg.loginUrlPatterns || []).some((p) => new RegExp(p, 'i').test(url))) return 'login';
  if (await page.locator(cfg.listContainer).count()) return 'ready';
  let hit = false;
  try { hit = (await page.locator('body').filter({ hasText: new RegExp((cfg.twoFactorTextPatterns || ['$^']).join('|')) }).count()) > 0; } catch { /* 이동 중 */ }
  return hit ? 'twofactor' : 'unknown';
}

const MESSAGES = {
  login: '로그인이 필요합니다. 열린 브라우저 창에서 직접 로그인해 주세요.',
  twofactor: '관리자 추가인증(카카오톡/SMS)이 요청되었습니다. 자동화를 멈췄습니다. 직접 인증을 완료해 주세요.',
  anomaly: '이상 접속 경고가 감지되어 즉시 중단했습니다.',
};

/** 이상 접속 경고는 모드와 상관없이 즉시 AuthError('anomaly'). 로그인/추가인증은 interactive 일 때만 사람을 기다린다. */
export async function waitForReady(page, cfg, { interactive, timeoutMs = 600000, log = console.error } = {}) {
  const started = Date.now();
  let notified = null;
  for (;;) {
    const state = await detectState(page, cfg);
    if (state === 'ready') return;
    if (state === 'anomaly') throw new AuthError('anomaly', MESSAGES.anomaly);
    if (state === 'login' || state === 'twofactor') {
      if (!interactive) throw new AuthError(state, MESSAGES[state] + ' → 설정 화면에서 "다시 로그인"을 눌러 직접 처리하세요.');
      if (notified !== state) { log('[대기] ' + MESSAGES[state]); notified = state; }
    } else if (!interactive && Date.now() - started > 15000) {
      throw new Error('채팅 목록 화면을 확인하지 못했습니다(listContainer 선택자 또는 채널 주소 확인).');
    }
    if (Date.now() - started > timeoutMs) throw new AuthError(state === 'twofactor' ? 'twofactor' : 'login', '대기 시간이 초과되었습니다.');
    await page.waitForTimeout(1000);
  }
}

/** 로그인 상태 확인용: 상태를 돌려준다(예외 없음). 이상 접속이면 'anomaly'. */
export async function probeState(page, cfg, ms = 15000) {
  const t0 = Date.now();
  let s = 'unknown';
  while (Date.now() - t0 < ms) {
    s = await detectState(page, cfg);
    if (s !== 'unknown') return s;
    await page.waitForTimeout(800);
  }
  return s;
}
