// Vercel 서버리스 진입점. 모든 요청이 이 Express 앱으로 들어온다(vercel.json 의 rewrites).
import { createApp } from '../src/server.js';

export default createApp();
