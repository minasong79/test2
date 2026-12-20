import path from 'node:path';
import fs from 'node:fs';
import { chromium } from 'playwright';

export function loadConfig(file = 'config/selectors.json') {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** 브라우저 프로필(세션)을 .auth/profile 에 보관해 재사용한다. 계정 정보는 코드/환경변수 어디에도 없다. */
export async function openContext({ headed }) {
  const dir = path.resolve(process.env.AUTH_DIR || '.auth/profile');
  fs.mkdirSync(dir, { recursive: true });
  const exe = process.env.CHROMIUM_PATH;
  return chromium.launchPersistentContext(dir, {
    headless: !headed,
    ...(exe ? { executablePath: exe } : {}),
    args: process.env.CHROMIUM_NO_SANDBOX ? ['--no-sandbox'] : [],
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  });
}

export function requireChannelUrl() {
  const url = process.env.KAKAO_CENTER_URL;
  if (!url) {
    console.error('KAKAO_CENTER_URL 이 없습니다. .env 에 관리자센터 1:1 채팅 목록 주소를 넣어 주세요. (.env.example 참고)');
    process.exit(2);
  }
  return url;
}
