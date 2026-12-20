import { maskPII } from './privacy.js';

export const TOPICS = ['가격', '일정', '신청 방법', '환불·취소', '불만', '기타'];

// 우선순위 순서. 외부 AI/서버를 쓰지 않고 이 PC 안에서 키워드 규칙으로만 분류한다.
const TOPIC_RULES = [
  ['환불·취소', /환불|취소|반품|철회|해지|돈\s*돌려/],
  ['불만', /불만|항의|화가|짜증|최악|엉망|불친절|어이없|사기|신고|보상|책임|실망|안\s*와요|오류|왜\s*이렇게/],
  ['가격', /가격|얼마|비용|요금|금액|할인|견적|단가/],
  ['일정', /일정|언제|날짜|몇\s*시|스케줄|운영|영업|오픈|마감|휴무|시간/],
  ['신청 방법', /신청|등록|가입|예약|방법|어떻게|접수|참여|주문|구매/],
];
const COMPLAINT = /불만|항의|화가|짜증|최악|엉망|불친절|어이없|사기|신고|보상|책임|실망|왜\s*이렇게|답변.*(없|늦)|연락.*(없|안)/;
const URGENT = /급해|급합|긴급|빨리|당장|지금\s*바로|오늘\s*안에|제발|답변\s*좀|응답\s*좀|asap/i;

// 자주 묻는 질문: 정해진 대표 문장으로만 집계(고객 문장을 그대로 저장하지 않는다)
export const INTENTS = [
  ['refund', '환불은 어떻게 받나요?', /환불|돈\s*돌려/],
  ['cancel', '예약·주문을 취소하고 싶어요', /취소|철회|해지/],
  ['change', '예약·일정을 변경하고 싶어요', /변경|바꿔|연기|미뤄/],
  ['discount', '할인·쿠폰·이벤트가 있나요?', /할인|쿠폰|이벤트|프로모션/],
  ['price', '가격(비용)이 얼마인가요?', /가격|얼마|비용|요금|금액|견적/],
  ['hours', '운영 시간이 어떻게 되나요?', /운영|영업|몇\s*시|휴무|오픈|마감/],
  ['schedule', '일정은 언제인가요?', /일정|언제|날짜|스케줄/],
  ['reserve', '예약은 어떻게 하나요?', /예약/],
  ['apply', '신청·가입 방법이 궁금해요', /신청|가입|등록|접수|참여/],
  ['order', '주문·결제는 어떻게 하나요?', /주문|구매|결제/],
  ['delivery', '배송은 언제 되나요?', /배송|택배|도착|발송/],
  ['location', '위치·오시는 길이 어디인가요?', /위치|주소|오시는|어디/],
  ['receipt', '영수증·세금계산서를 받고 싶어요', /영수증|세금계산서/],
  ['contact', '담당자와 통화하고 싶어요', /전화|통화|담당자|연락/],
];
export const INTENT_LABEL = Object.fromEntries(INTENTS.map(([id, label]) => [id, label]));

/** 원문 → (마스킹) → 분류 라벨. 반환값에는 원문이 포함되지 않는다. */
export function analyzeMessage(raw, names = []) {
  const text = maskPII(raw, names);
  if (!text.trim()) return { topic: null, intent: null, complaint: false, urgent: false };
  const topic = (TOPIC_RULES.find(([, re]) => re.test(text)) || ['기타'])[0];
  const intent = (INTENTS.find(([, , re]) => re.test(text)) || [null])[0];
  return { topic, intent, complaint: COMPLAINT.test(text), urgent: URGENT.test(text) };
}
