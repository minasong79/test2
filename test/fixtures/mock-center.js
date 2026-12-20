// 실제 관리자센터가 아닌 '모의 화면'. 수집기의 로그인/추가인증/페이지네이션 동작을 검증하는 용도.
import http from 'node:http';

export const MOCK_CONFIG = {
  loginUrlPatterns: ['/login'], twoFactorUrlPatterns: ['/twofactor'], twoFactorTextPatterns: ['추가\\s*인증'],
  anomalyTextPatterns: ['비정상적인\\s*접속'], listContainer: '#list', row: '#list > li', time: '.t', status: '.s', unread: '.u', name: '.n', preview: '.p', rowId: 'a', rowIdAttr: 'href',
  scrollContainer: null, nextButton: null, settleMs: 300, maxRounds: 300,
  statusRules: { unanswered: '미답변', answered: '답변완료', done: '^완료$' },
  pageCounts: { total: '#c-total', unanswered: '#c-un', answered: '#c-an', done: '#c-done', unread: '#c-unread' },
};

/** mode: 'scroll'(무한 스크롤) | 'pages'(다음 버튼). state.auth: 'ok'|'login'|'twofactor' */
export function startMock({ rows, mode = 'scroll', state = { auth: 'ok' }, wrongCount = false }) {
  const PAGE = 30;
  const html = (body) => `<!doctype html><meta charset=utf-8><body>${body}`;
  const rowHtml = (r, i) => `<li><a href="/chat/${i}"><b class=n>${r.name || '고객' + i}</b><span class=p>${r.text || ''}</span></a><span class=t>${r.time}</span><span class=s>${r.status}</span>${r.unread ? '<i class=u></i>' : ''}</li>`;
  const counts = () => {
    const c = { total: rows.length, unanswered: 0, answered: 0, done: 0, unread: 0 };
    rows.forEach((r) => { if (r.status === '미답변') c.unanswered++; if (r.status === '답변완료') c.answered++; if (r.status === '완료') c.done++; if (r.unread) c.unread++; });
    if (wrongCount) c.unanswered += 1;
    return c;
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (state.auth === 'login' && u.pathname === '/chats') { res.statusCode = 302; res.setHeader('location', '/login'); return res.end(); }
    if (state.auth === 'twofactor' && u.pathname === '/chats') { res.statusCode = 302; res.setHeader('location', '/twofactor'); return res.end(); }
    if (state.auth === 'anomaly' && u.pathname === '/chats') return res.end(html('<h1>비정상적인 접속이 감지되었습니다</h1>'));
    if (u.pathname === '/login') return res.end(html('<h1>로그인</h1>'));
    if (u.pathname === '/twofactor') return res.end(html('<meta http-equiv=refresh content=1;url=/chats><h1>추가 인증이 필요합니다</h1>'));
    if (u.pathname === '/chats') {
      const c = counts();
      const head = `<b id=c-total>${c.total}</b><b id=c-un>${c.unanswered}</b><b id=c-an>${c.answered}</b><b id=c-done>${c.done}</b><b id=c-unread>${c.unread}</b>`;
      if (mode === 'pages') {
        const p = Number(u.searchParams.get('p') || 0);
        const slice = rows.slice(p * PAGE, (p + 1) * PAGE);
        const more = (p + 1) * PAGE < rows.length;
        return res.end(html(`${head}<ul id=list>${slice.map((r, i) => rowHtml(r, p * PAGE + i)).join('')}</ul>` +
          `<button id=next ${more ? '' : 'disabled'} onclick="location.search='?p=${p + 1}'">다음</button>`));
      }
      // 무한 스크롤: 스크롤할 때마다 PAGE 개씩 추가, 위쪽 행은 DOM에서 제거(가상 스크롤 흉내)
      return res.end(html(`${head}<ul id=list></ul><div id=sp style="height:3000px"></div><script>
        const rows=${JSON.stringify(rows)}; let n=0; const list=document.getElementById('list'),sp=document.getElementById('sp');
        function more(){ if(n>=rows.length || scrollY+innerHeight<document.documentElement.scrollHeight-400) return; for(let i=n;i<Math.min(n+${PAGE},rows.length);i++){const li=document.createElement('li');
          li.innerHTML='<a href="/chat/'+i+'"><b class=n>'+(rows[i].name||'고객'+i)+'</b><span class=p>'+(rows[i].text||'')+'</span></a><span class=t>'+rows[i].time+'</span><span class=s>'+rows[i].status+'</span>'+(rows[i].unread?'<i class=u></i>':'');list.appendChild(li);}
          n=Math.min(n+${PAGE},rows.length); while(list.children.length>70) list.removeChild(list.firstChild); sp.style.height=(sp.offsetHeight+1500)+'px'; }
        more(); window.addEventListener('scroll',more);
      </script>`));
    }
    res.statusCode = 404; res.end('nf');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/chats`, close: () => server.close(), state })));
}
