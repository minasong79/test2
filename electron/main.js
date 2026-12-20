// 데스크톱 앱 진입점. 로컬 서버(127.0.0.1)를 띄우고 창에 보여준다. 외부 네트워크 요청은 모두 차단한다.
import { app, BrowserWindow, session } from 'electron';
import path from 'node:path';
import { createApp, listen, startScheduler } from '../src/server.js';

// Chromium 의 백그라운드 통신(구성요소 업데이트, 동기화, 핑 등)도 끈다
for (const sw of ['disable-background-networking', 'disable-component-update', 'disable-sync', 'no-pings', 'disable-domain-reliability']) app.commandLine.appendSwitch(sw);

if (!app.requestSingleInstanceLock()) app.quit();

app.whenReady().then(async () => {
  const dataDir = process.env.CB_DATA_DIR || path.join(app.getPath('userData'), 'data');
  const server = createApp({ dataDir });
  startScheduler(server);
  const srv = await listen(server, { port: 0 });
  const origin = `http://127.0.0.1:${srv.address().port}`;

  // 이 창에서 나가는 모든 요청 중 로컬 서버 외에는 취소 (데이터 외부 전송 방지)
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !(d.url.startsWith(origin) || d.url.startsWith('devtools:') || d.url.startsWith('data:')) }));

  const win = new BrowserWindow({ width: 1100, height: 820, title: '카카오톡 채널 고객응대 현황판', autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin)) e.preventDefault(); });
  await win.loadURL(origin);
  if (process.env.CB_SHOT_DIR) { // 검증용: 각 화면을 캡처하고 종료
    const fs = await import('node:fs');
    for (const v of ['dash', 'stats', 'analysis', 'settings']) {
      await win.webContents.executeJavaScript(`period.stats='month';period.analysis='month';show('${v}')`);
      await new Promise((r) => setTimeout(r, 1200));
      fs.writeFileSync(path.join(process.env.CB_SHOT_DIR, `${v}.png`), (await win.webContents.capturePage()).toPNG());
    }
    app.quit();
  }
  app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
});
app.on('window-all-closed', () => app.quit());
