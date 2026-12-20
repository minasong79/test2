import { openContext } from './browser.js';
import { waitForReady } from './auth.js';
import { readAllRows, readPageCounts } from './extract.js';
import { aggregate, reconcile } from '../lib/aggregate.js';

function watchBlocked(page) {
  page.on('response', (res) => {
    if (res.request().isNavigationRequest() && res.frame() === page.mainFrame() && [403, 429].includes(res.status())) page._blockedStatus = res.status();
  });
}

/** 목록을 읽어 {entry, rows} 반환. rows 는 라벨만 가진 행(원문 없음) */
export async function collect({ url, cfg, profileDir, channel, headed = false, interactive = false, log = console.error }) {
  const ctx = await openContext({ headed, profileDir, channel });
  try {
    const page = ctx.pages()[0] || (await ctx.newPage());
    watchBlocked(page);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await waitForReady(page, cfg, { interactive, log });
    log('채팅 목록 읽는 중…');
    const rows = await readAllRows(page, cfg, log);
    const shown = await readPageCounts(page, cfg);
    const entry = aggregate(rows, cfg.statusRules);
    entry.reconcile = reconcile(entry.counts, shown);
    return { entry, rows };
  } finally {
    await ctx.close();
  }
}

export { watchBlocked };
