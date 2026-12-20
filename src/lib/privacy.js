// 개인정보 마스킹. 분석 전에 반드시 거친다. 마스킹 이후의 텍스트도 저장하지 않고 분류 라벨만 남긴다.
const RULES = [
  [/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, '[이메일]'],
  [/\b\d{6}\s*[-~]\s*[1-8]\d{6}\b/g, '[주민번호]'],
  [/\b(?:\d{4}[\s-]?){3}\d{4}\b/g, '[카드번호]'],
  [/\b0\d{1,2}[\s.\-)]*\d{3,4}[\s.\-]*\d{4}\b/g, '[전화번호]'],
  [/\b01[016789]\d{7,8}\b/g, '[전화번호]'],
  [/https?:\/\/\S+|www\.\S+/gi, '[링크]'],
  [/\b\d{3,6}[-\s]\d{2,6}[-\s]\d{3,8}\b/g, '[번호]'], // 계좌 등
  [/\d{9,}/g, '[번호]'],
  [/([가-힣]{2,4})\s*(고객님|님|씨)(?![가-힣])/g, '[이름]$2'],
  [/(이름은|성함은|저는|제\s*이름은)\s*([가-힣]{2,4})/g, '$1 [이름]'],
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** names: 화면에 표시된 고객 이름 등(메모리에서만 사용) */
export function maskPII(text, names = []) {
  let t = String(text || '');
  for (const n of names) for (const tok of String(n || '').split(/\s+/)) if (tok.length >= 2) t = t.replace(new RegExp(esc(tok), 'g'), '[이름]');
  for (const [re, rep] of RULES) t = t.replace(re, rep);
  return t;
}
