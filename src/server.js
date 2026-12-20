import express from 'express';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createStore } from './lib/store.js';

export function createApp({ dataDir = process.env.DATA_DIR || 'data', ingestToken = process.env.INGEST_TOKEN, user = process.env.DASH_USER, pass = process.env.DASH_PASS } = {}) {
  const store = createStore(dataDir);
  const app = express();
  const safeEq = (a, b) => {
    const x = crypto.createHash('sha256').update(String(a)).digest();
    const y = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(x, y);
  };

  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  // 수집기 → 현황판 전송 (읽기 전용 대시보드에 쓰는 유일한 경로, 토큰 필요)
  app.post('/api/ingest', express.json({ limit: '2mb' }), async (req, res) => {
    const m = /^Bearer (.+)$/.exec(req.get('authorization') || '');
    if (!ingestToken || !m || !safeEq(m[1], ingestToken)) return res.status(401).json({ error: 'unauthorized' });
    try { await store.upsert(req.body); res.json({ ok: true }); } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // 현황판 조회: DASH_USER/DASH_PASS 가 설정되면 Basic 인증
  app.use((req, res, next) => {
    if (!user || !pass) return next();
    const m = /^Basic (.+)$/.exec(req.get('authorization') || '');
    const [u, p] = m ? Buffer.from(m[1], 'base64').toString().split(/:(.*)/s) : [];
    if (m && safeEq(u, user) && safeEq(p ?? '', pass)) return next();
    res.set('WWW-Authenticate', 'Basic realm="dashboard"').status(401).send('인증이 필요합니다');
  });
  app.get('/api/summary', async (_req, res) => {
    try { res.set('Cache-Control', 'no-store').json(await store.summary()); } catch (e) { res.status(500).json({ error: 'storage error' }); }
  });
  app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web')));
  return app;
}

// Vercel 이 src/server.js 를 진입점으로 자동 감지해도 동작하도록 앱을 기본 export 한다
const app = createApp();
export default app;

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = process.env.PORT || 3000;
  if (!process.env.DASH_USER) console.warn('경고: DASH_USER/DASH_PASS 가 없어 현황판이 인증 없이 공개됩니다.');
  if (!process.env.INGEST_TOKEN) console.warn('경고: INGEST_TOKEN 이 없어 /api/ingest 가 비활성화됩니다.');
  app.listen(port, () => console.log(`dashboard on :${port}`));
}
