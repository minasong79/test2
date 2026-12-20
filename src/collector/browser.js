import path from 'node:path';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

export function loadConfig(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * 브라우저 프로필(세션)을 profileDir 에 보관해 재사용한다. 계정 정보는 어디에도 저장하지 않는다.
 * 설치된 Edge/Chrome 을 사용하므로 별도 브라우저를 내려받지 않는다.
 */
const CACHE_PATHS = ['Cache', 'Code Cache', 'GPUCache', 'GraphiteDawnCache', 'DawnCache', 'Service Worker', 'Session Storage', 'History', 'History-journal', 'Visited Links', 'Top Sites', 'Favicons', 'Network/Reporting and NEL', 'Sessions'];
/** 로그인 세션(쿠키)은 남기고, 화면 내용이 들어 있을 수 있는 캐시·방문기록은 작업이 끝날 때마다 지운다 */
export function purgeProfileCaches(profileDir) {
  for (const base of [profileDir, path.join(profileDir, 'Default')])
    for (const p of CACHE_PATHS) { try { fs.rmSync(path.join(base, p), { recursive: true, force: true }); } catch { /* 무시 */ } }
}

export async function openContext({ headed, profileDir, channel = 'msedge' }) {
  fs.mkdirSync(profileDir, { recursive: true });
  const exe = process.env.CHROMIUM_PATH;
  const ctx = await chromium.launchPersistentContext(path.resolve(profileDir), {
    headless: !headed,
    ...(exe ? { executablePath: exe } : { channel }),
    args: ['--disk-cache-size=1', '--media-cache-size=1', ...(process.env.CHROMIUM_NO_SANDBOX ? ['--no-sandbox'] : [])],
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  });
  const close = ctx.close.bind(ctx);
  ctx.close = async () => { await close(); purgeProfileCaches(profileDir); };
  return ctx;
}
