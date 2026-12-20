import path from 'node:path';
import { readJson, atomicWrite } from './store.js';
import { kstDateString } from './time.js';

export const MAX_RUNS_PER_DAY = 3;
export const MAX_PROBES_PER_DAY = 6; // 로그인 상태 확인(목록 화면 접속)도 접속이므로 별도 상한

const DEFAULT_SETTINGS = { channels: [], active: null, perDay: 0, times: ['09:00', '13:00', '18:00'], browserChannel: 'msedge' };

/**
 * 채널 주소를 관리자센터 1:1 채팅 목록 주소로 정규화한다.
 * 받는 형태: pf.kakao.com/_ID, center-pf.kakao.com/_ID(/...), http/https/스킴 없음, 채널 ID(_ID)만.
 * 결과: https://center-pf.kakao.com/_ID/chats  (그 외 사이트는 거절 → null)
 */
export function normalizeChannelUrl(input) {
  const raw = String(input || '').trim();
  if (/^_[A-Za-z0-9]+$/.test(raw)) return `https://center-pf.kakao.com/${raw}/chats`;
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch { return null; }
  if (!['pf.kakao.com', 'center-pf.kakao.com'].includes(u.hostname.toLowerCase())) return null;
  const id = u.pathname.split('/').find((seg) => /^_[A-Za-z0-9]+$/.test(seg));
  return id ? `https://center-pf.kakao.com/${id}/chats` : null;
}

export function createAppState(dir, { allowAnyUrl = false } = {}) {
  const sf = path.join(dir, 'settings.json'), tf = path.join(dir, 'state.json');
  const st = () => readJson(tf, { runs: [], probes: [], halted: null, lastResult: null });
  const saveSt = (s) => atomicWrite(tf, s);
  const today = (arr, now) => arr.filter((i) => kstDateString(new Date(i)) === kstDateString(now));
  const validUrl = (u) => {
    let x; try { x = new URL(u); } catch { return false; }
    if (allowAnyUrl) return ['http:', 'https:'].includes(x.protocol);
    return x.protocol === 'https:' && x.hostname === 'center-pf.kakao.com';
  };
  return {
    settings: () => ({ ...DEFAULT_SETTINGS, ...readJson(sf, {}) }),
    saveSettings(input) {
      const cur = { ...DEFAULT_SETTINGS, ...readJson(sf, {}) };
      const out = { ...cur };
      if (input.channels !== undefined) {
        if (!Array.isArray(input.channels) || input.channels.length > 20) throw new Error('채널 목록이 올바르지 않습니다');
        out.channels = input.channels.map((c, i) => {
          const url = allowAnyUrl && validUrl(c.url) ? c.url : normalizeChannelUrl(c.url);
          if (!url) throw new Error('카카오톡 채널 주소를 넣어 주세요. 예) pf.kakao.com/_abcd 또는 center-pf.kakao.com/_abcd');
          return { id: String(c.id || 'ch' + i).slice(0, 40), name: String(c.name || '채널').slice(0, 40), url };
        });
      }
      if (input.active !== undefined) out.active = input.active;
      if (!out.channels.some((c) => c.id === out.active)) out.active = out.channels[0]?.id ?? null;
      if (input.perDay !== undefined) {
        if (![0, 1, 2, 3].includes(input.perDay)) throw new Error('수집 횟수는 하루 0~3회만 가능합니다');
        out.perDay = input.perDay;
      }
      if (input.times !== undefined) {
        if (!Array.isArray(input.times) || !input.times.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Error('시각 형식이 올바르지 않습니다');
        out.times = input.times.slice(0, 3);
      }
      if (input.browserChannel !== undefined) {
        if (!['msedge', 'chrome'].includes(input.browserChannel)) throw new Error('브라우저는 msedge 또는 chrome');
        out.browserChannel = input.browserChannel;
      }
      atomicWrite(sf, out);
      return out;
    },
    activeChannel() { const s = this.settings(); return s.channels.find((c) => c.id === s.active) || null; },
    state: () => st(),
    /** 수집 실행 전 검사: 중단 상태 / 하루 3회 */
    checkCollect(now = new Date()) {
      const s = st();
      if (s.halted) return { ok: false, code: 13, reason: `이상 접속 경고로 중단된 상태입니다(${s.halted.reason}). 관리자센터를 확인한 뒤 설정에서 '중단 해제'를 눌러야 합니다.` };
      const n = today(s.runs, now).length;
      if (n >= MAX_RUNS_PER_DAY) return { ok: false, code: 14, reason: `오늘 수집 횟수(${MAX_RUNS_PER_DAY}회)를 모두 사용했습니다. 내일 다시 실행할 수 있습니다.` };
      return { ok: true, used: n };
    },
    checkProbe(now = new Date()) {
      const s = st();
      if (s.halted) return { ok: false, reason: '이상 접속 경고로 중단된 상태입니다.' };
      if (today(s.probes, now).length >= MAX_PROBES_PER_DAY) return { ok: false, reason: `오늘 로그인 상태 확인 횟수(${MAX_PROBES_PER_DAY}회)를 모두 사용했습니다.` };
      return { ok: true };
    },
    recordRun(now = new Date()) { const s = st(); s.runs = [...today(s.runs, now), now.toISOString()]; saveSt(s); },
    recordProbe(now = new Date()) { const s = st(); s.probes = [...today(s.probes, now), now.toISOString()]; saveSt(s); },
    halt(reason, now = new Date()) { const s = st(); s.halted = { at: now.toISOString(), reason }; saveSt(s); },
    clearHalt() { const s = st(); s.halted = null; saveSt(s); },
    setResult(r) { const s = st(); s.lastResult = { at: new Date().toISOString(), ...r }; saveSt(s); },
    runsToday(now = new Date()) { return today(st().runs, now).length; },
  };
}
