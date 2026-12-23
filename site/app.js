"use strict";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = 0) => (v == null ? "–" : Number(v).toLocaleString("ko-KR", { maximumFractionDigits: d, minimumFractionDigits: d }));
const signed = (v, d = 1, unit = "") => (v == null ? "–" : (v > 0 ? "+" : "") + num(v, d) + unit);
const cls = (v) => (v == null ? "na" : v > 0 ? "up" : v < 0 ? "down" : "");
const ymd = (s) => `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}`;

let state = { data: null, discovery: undefined, tab: "swing", score: null, expAll: false, watch: {}, watchFrom: {}, prices: null, morning: null, mlog: null, latest: null };
try {
  state.tab = localStorage.getItem("tab") || "swing";
  state.expAll = localStorage.getItem("expAll") === "1";
  state.watch = JSON.parse(localStorage.getItem("watch") || "{}") || {};
  state.watchFrom = JSON.parse(localStorage.getItem("watchFrom") || "{}") || {};   // ★ 누른 날 가격 {코드: {price, date, kospi}}
} catch (e) { /* 저장 불가 환경 */ }

async function load(date) {
  const r = await fetch(`data/${date}.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${date} 데이터를 불러오지 못했습니다`);
  state.data = await r.json();
  state.discovery = undefined;
  render();
  if (!$("#panel-discovery").hidden) loadDiscovery();
}

async function init() {
  try {
    const r = await fetch("data/index.json", { cache: "no-cache" });
    const idx = await r.json();
    const sel = $("#date");
    sel.innerHTML = idx.dates.map((d) => `<option value="${d}">${ymd(d)}</option>`).join("");
    sel.onchange = () => load(sel.value);
    state.latest = idx.latest;
    setupSearch();
    await load(idx.latest);
    fetch("data/scorecard.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null))
      .then((sc) => { state.score = sc; renderScore(); if (state.data) renderFilter(); renderRegime(); renderTurn(); }).catch(() => renderScore());
    fetch("data/prices.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null))
      .then((p) => { state.prices = p; renderWatch(); }).catch(() => {});
    fetch("data/morning.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null))
      .then((m) => { state.morning = m; renderMorning(); }).catch(() => {});
    fetch("data/morning_log.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null))
      .then((l) => { state.mlog = l; renderMorning(); }).catch(() => {});
  } catch (e) {
    $("#cards").innerHTML = `<div class="empty">${esc(e.message || "데이터가 아직 없습니다")}</div>`;
  }
  $("#discovery-period").onchange = renderDiscovery;
  $("#discovery-watch").onchange = renderDiscovery;
  const ea = $("#exp-all");
  ea.checked = state.expAll;
  ea.onchange = () => {
    state.expAll = ea.checked;
    try { localStorage.setItem("expAll", state.expAll ? "1" : "0"); } catch (e) { /* 무시 */ }
    applyExpAll();
  };
  document.querySelectorAll(".tabs button").forEach((b) => {
    b.onclick = () => {
      state.tab = b.dataset.tab;
      try { localStorage.setItem("tab", state.tab); } catch (e) { /* 무시 */ }
      renderFilter();
    };
  });
}

function render() {
  const d = state.data;
  const gen = d.generated_at.replace("T", " ").slice(0, 16);
  $("#meta").textContent = `기준일 ${ymd(d.base_date)} · 업데이트 ${gen}` + (d.backfill ? " · 나중에 다시 계산한 기록" : "");
  renderTemp();
  renderSectors();
  renderThemes();
  renderManagers();
  renderReplay();
  renderMyths();
  renderRegime();
  renderTv();
  renderFilter();
  renderDiscovery();
  renderToday();
  renderTurn();
  renderRules();
  renderMorning();
  const n = d.filter.news_count;
  $("#sources").textContent = `데이터: KRX(시세·수급), 구글 뉴스 ${n.google}건 · 네이버 ${n.naver}건 · DART 공시 ${n.dart}건, CBOE(VIX), FRED(하이일드·미국 금리·물가·발표 달력), 연준(FOMC 일정), 한국은행 ECOS(한국 금리·물가), CNN(공포·탐욕). 네이버·CNN은 비공식 경로라 바뀌면 빠질 수 있습니다.`;
  $("#errors").textContent = d.errors && d.errors.length ? `수집 실패: ${d.errors.join(", ")}` : "";
}


/* ---------------- 지표 설명(ⓘ)과 한 줄 해석 ---------------- */

const INFO = {
  exp: "📌 무엇을 보나: 지금 주가가 이 회사에 '얼마나 잘할 거라고' 기대하고 있는지를 거꾸로 풀어 봅니다.\n· 계산: 지금 PBR × 8% = 가격에 반영된 ROE. (S-RIM이라는 적정가 공식을 거꾸로 푼 것 — 회사가 자기자본으로 매년 ROE만큼 벌면 적정 PBR ≈ ROE ÷ 요구수익률)\n· ROE: 회사가 가진 자기 돈(자기자본)으로 1년에 몇 %를 버는지. 8%는 투자자가 이 정도 위험이면 바라는 최소 수익(회사채 금리 수준)이에요.\n📌 무슨 뜻(상징)인가:\n· 높게 반영: 시장이 '앞으로 더 잘할 것'에 이미 돈을 낸 상태. 성장주·인기주가 보통 여기. 실적이 기대에 못 미치면 실망 매도가 크게 나오기 쉬움(기대가 높을수록 넘어야 할 문턱이 높음)\n· 비슷: 가격이 실력과 맞음\n· 낮게 반영: 시장이 '앞으로 못할 것'이라고 걱정하는 상태. 걱정이 지나치면 오를 여지, 걱정이 맞으면(이익이 계속 줄면) 싸 보여도 싼 게 아님 — 가치 함정\n📌 주의: 적정 주가가 아니라 '기대 수준'을 보는 참고값이에요. 요구수익률을 8%로 고정해서 숫자 자체보다 높게·비슷·낮게 세 칸만 봐요. 금융·지주회사와 적자 회사는 계산이 맞지 않아 '해당 없음'. 오르는 신호로 검증된 게 아니라, 성적표에 '기대 높게/낮게 반영' 조건별 성적으로 쌓아 확인 중이에요.",
  usev: "미국에서 큰 지표가 나오는 날입니다. 한국 시각으로 밤·새벽에 나와서 그다음 날 한국 장에 반영돼요.\n· CPI: 미국 소비자 물가 — 예상보다 높으면 '금리를 늦게 내리겠다'는 걱정에 크게 흔들리기 쉬움\n· 고용 보고서: 일자리 수·실업률 — 너무 좋아도(금리 걱정) 너무 나빠도(경기 걱정) 흔들림\n· PCE: 연준이 직접 보는 물가 — 보통 CPI보다 반응이 작음\n· FOMC: 미국 기준금리 결정 — 점도표가 같이 나오는 회의는 더 크게 흔들리기 쉬움\n발표 전날 새로 사거나 크게 늘리면 결과 하나에 크게 휘둘릴 수 있다는 정도로 참고하세요. 일정은 연준·FRED 발표 달력에서 받아요.",
  macro: "미국 금리와 물가가 지금 어느 쪽으로 가고 있는지 보는 배경 자료입니다.\n· 기준금리: 연준이 정하는 금리. 내리면 돈이 풀리는 쪽\n· 국채 2년: 시장이 보는 앞으로 1~2년 기준금리\n· 국채 10년: 전 세계 금리의 기준 — 오르면 성장주에 부담\n· 10년−2년 금리차: 마이너스(역전)면 시장이 경기 둔화를 걱정한다는 뜻으로 많이 봄 (꼭 침체가 온다는 뜻은 아님)\n· CPI·근원 CPI·근원 PCE: 1년 전보다 물가가 몇 % 올랐나. 연준 목표는 2% (근원 = 값이 크게 출렁이는 식료품·에너지를 뺀 것)\n· 실업률: 빠르게 오르면 경기가 식는 신호일 수 있음\n몇 달 단위로 천천히 움직여서 며칠~몇 주 매매 신호로 쓰기엔 약해요. 온도 점수에는 넣지 않습니다.",
  thermo: "지금 시장 분위기가 '겁먹은 쪽'인지 '들뜬 쪽'인지 0~100점으로 보여 줍니다.\n· 25점 아래: 다들 겁먹음 (극단적 공포)\n· 50점 근처: 보통\n· 75점 위: 다들 들뜸 (극단적 탐욕)\n아래 '무엇으로 계산했나'의 여러 지표를 점수로 바꿔 평균했습니다. 공포가 크다고 바로 바닥이라는 뜻은 아닙니다.",
  korea_vol: "코스피200이 최근 20일 동안 하루하루 얼마나 크게 오르내렸는지입니다.\n· 높을수록: 장이 크게 출렁임 = 불안\n· 낮을수록: 잔잔함\n원래는 'VKOSPI(한국 공포지수)'를 보는데, 구할 수 없어 대신 씁니다.",
  vix: "미국 증시의 '공포지수'입니다. 앞으로 한 달 동안 미국 주가가 얼마나 출렁일지 시장이 예상하는 값입니다.\n· 20 아래: 평온\n· 20~30: 경계\n· 30 위: 불안\n미국 장이 흔들리면 다음 날 한국 장도 영향을 받습니다.",
  cnn: "미국 CNN이 매일 발표하는 '투자 심리 점수'입니다.\n· 0에 가까울수록: 겁먹음 (공포)\n· 100에 가까울수록: 들뜸 (탐욕)\n미국 주가 흐름, 오르는 종목 수 등 7가지를 합쳐 만듭니다.",
  tv: "트레이딩뷰에서 쓰시던 Pine 스크립트('XAUUSD & BTCUSD Buy/Sell Signals')를 그대로 옮겨 코스피에 적용한 것입니다.\n· BUY: 빠른 평균선(EMA 9)이 느린 평균선(EMA 21)을 아래에서 위로 뚫은 날 + RSI(14)가 50 위 + MACD(12·26)가 신호선(9) 위\n· SELL: 반대 (EMA 9가 21을 위에서 아래로 + RSI 50 아래 + MACD가 신호선 아래)\nEMA는 최근 가격에 더 무게를 둔 평균, RSI는 최근 오른 힘과 내린 힘의 비율(50이 중간), MACD는 짧은 평균과 긴 평균의 차이예요.\n마감 가격으로만 계산해서, 장중에 보는 트레이딩뷰와 하루 늦거나 조금 다를 수 있어요.",
  tv_check: "지표 이름에 붙은 '80% 정확도'가 맞는지 우리 자료로 잰 결과입니다. 코스피 하나로는 1년에 신호가 몇 번 안 나와서, 시총 500억 이상 종목 전체에 같은 규칙을 적용했어요.\n· 이익 낸 횟수: 신호대로 사고팔았을 때 비용을 빼고도 남은 거래가 100번 중 몇 번인지\n· 비교 기준: 같은 종목들에서 아무 날이나 사서 10영업일 들고 있었을 때\n이 지표는 원래 금·비트코인용으로 만든 것이고, 성적은 기간(상승장·하락장)에 따라 크게 달라질 수 있어요.",
  ma200: "200일 평균선 = 최근 200영업일(약 10개월) 마감 가격의 평균. 주가가 이 선 위에 있으면 '긴 흐름으로 오르는 중', 아래면 '긴 흐름으로 내리는 중'으로 많이 봅니다.\n시장의 종목 100개 중 몇 개가 200일선 위에 있는지는 '시장 전체가 얼마나 건강한가'를 보는 흔한 지표예요. 지수는 큰 종목 몇 개 때문에 올라도, 이 비율이 낮으면 대부분 종목은 힘이 없다는 뜻입니다.\n· 대략 100개 중 60개 넘음: 넓게 강한 장 / 20개 아래: 크게 무너진 장 (반등 바닥 근처에서 자주 나오지만, 그것만으로 바닥이라고 볼 수는 없음)\n종목마다 200영업일 기록이 다 있어야 하고, 그사이 권리락·분할로 가격이 끊긴 종목은 평균이 틀어져서 뺍니다. 시장 온도 점수에는 넣지 않은 참고 지표예요.",
  breadth: "최근 60일 중 가장 비싼 값(신고가) 또는 가장 싼 값(신저가)을 찍은 종목 수입니다.\n· 신저가가 많을수록: 시장 안쪽이 약함\n지수는 삼성전자 같은 큰 종목 몇 개 때문에 버틸 수 있어서, 종목 전체가 어떤지 따로 봅니다.",
  updown: "그날 오른 종목 수와 내린 종목 수입니다.\n지수는 올랐는데 내린 종목이 더 많으면, 큰 종목 몇 개만 지수를 끌어올렸다는 뜻입니다.",
  momentum: "코스피가 최근 20거래일(약 한 달) 동안 몇 % 오르거나 내렸는지입니다.\n· 많이 내렸으면: 공포 쪽\n· 많이 올랐으면: 들뜬 쪽",
  flows: "최근 20거래일 중 외국인과 기관(큰손)이 코스피 주식을 산 날이 며칠인지입니다.\n· 많을수록: 큰손이 꾸준히 사는 중 (좋은 신호)\n· 적을수록: 큰손이 계속 파는 중",
  credit: "형편이 어려운 미국 회사들이 돈을 빌릴 때 이자를 얼마나 더 내야 하는지입니다.\n· 높아질수록: 돈 빌리기가 어려워짐 = 금융시장이 긴장\n주가 하락이 '돈줄 문제'로 번지는지 보는 지표입니다.",
  kospi: "코스피 지수, 그날 몇 % 움직였는지, 최근 20거래일(약 한 달) 동안 몇 % 움직였는지입니다.",
  kosdaq: "코스닥 지수(작은 회사·성장주 위주), 그날 등락, 최근 20거래일 등락입니다.",
  usdkrw: "1달러를 사려면 원화가 얼마 필요한지입니다.\n· 환율이 빠르게 오르면(원화 가치 하락): 외국인이 한국 주식을 팔고 나가는 경우가 많음\n미국 자료라 며칠 늦게 반영됩니다.",
  us10y: "미국 정부가 10년 동안 돈을 빌릴 때 내는 이자율입니다. 전 세계 금리의 기준입니다.\n· 오르면: 주식, 특히 성장주에 불리 (돈이 안전한 채권으로 감)",
  marketflows: "시장 전체에서 외국인과 기관이 산 금액에서 판 금액을 뺀 값(순매수)입니다. 단위는 억 원입니다.\n· +면 더 많이 삼, −면 더 많이 팖",
  selling: "주가가 60일 중 최저가까지 떨어진 종목 수를 최근 5일 평균과 비교합니다.\n· 늘어나면: 버티던 종목까지 팔리는 중 (파는 힘이 셈)\n· 줄어들면: 마구 팔던 게(투매) 잦아드는 중",
  regime: "지금 장이 어떤 상태인지 넷 중 하나로 나눕니다.\n· 상승장: 코스피가 20일·60일 평균 가격 위에서 오르는 중\n· 하락장: 둘 다 아래에서 내리는 중\n· 횡보·전환: 방향이 섞임\n· 패닉: 급락, 극단적 공포, 큰 출렁임, 강제 매도 급증 중 두 가지 이상이 겹침\n장마다 잘 통하는 전략이 다르다는 연구 결과를 바탕으로 '어떤 탭이 맞는지'를 함께 보여 줍니다.",
  inverse: "지수가 떨어지면 돈을 버는 상품(ETF)입니다. 예: 코스피가 1% 내리면 약 1% 오름.\n주의: 매일 다시 계산되는 구조라, 지수가 오르락내리락하며 제자리여도 손해가 쌓입니다. 2배 상품은 더 심합니다. 그래서 '확실히 내리는 짧은 구간'에만 맞고, 이미 많이 떨어진 뒤 따라 들어가면 반등에 크게 당하기 쉽습니다.",
  score_swing: "강도: 이 종목이 조건에 얼마나 강하게 걸렸는지 0~100점입니다. 지금까지 같은 탭에 걸린 종목들 중 어디쯤인지로 매겨서, 세 탭을 같은 눈금으로 비교할 수 있습니다.\n스윙 계산: 회사 크기에 비해 최근 5일 큰손이 얼마나 많이 샀는지 + 며칠 연속 샀는지.\n강도가 높다고 오른다는 보장은 없습니다. '어떤 종목부터 볼지' 순서로만 쓰세요.",
  score_scalp: "강도: 이 종목이 조건에 얼마나 강하게 걸렸는지 0~100점입니다. 지금까지 같은 탭에 걸린 종목들 중 어디쯤인지로 매깁니다.\n단타 계산 (100점 만점을 나눠 가짐):\n· 큰손 확인 50%: 오늘 거래 중 큰손이 산 비중 (20% 이상이면 만점)\n· 거래 증가 25%: 평소보다 거래가 몇 배 늘었나 (8배면 만점, 15배 넘게 과열되면 오히려 감점)\n· 상승폭 25%: 5~15% 오르면 만점, 상한가 근처까지 튀면 감점\n너무 과열된 종목은 다음 날 꺾이는 경우가 많아서 이렇게 만들었습니다.",
  report: "증권사 애널리스트가 이 회사를 분석해 쓴 보고서입니다. 참고 정보예요 — 리포트가 나왔다고 오른다는 게 확인된 건 아닙니다.\n· '오랜만에 다뤄짐': 석 달 넘게 리포트가 없다가 최근 2주 안에 새로 나온 경우. 관심이 오기 시작했을 수 있다는 정도로만 보세요\n· 목표가: 애널리스트가 생각하는 적정 주가. 다만 증권사 목표가는 대체로 높게 잡히는 편이라 '지금보다 +50%'를 그대로 믿진 마세요\n· 목표가를 올렸는지 내렸는지가 숫자 자체보다 더 중요합니다\n정말 도움이 되는지는 성적표 '조건별 성적'의 리포트 줄에서 확인합니다.",
  heat: "줄마다 테마 하나, 칸마다 하루입니다. 오른쪽 끝이 가장 최근이에요.\n· 큰손 돈: 그날 그 테마 ETF가 담은 종목들에 기관+외국인이 넣은 돈. 빨강 = 들어옴, 파랑 = 빠짐, 진할수록 많음 (테마 덩치 대비라 큰 테마·작은 테마를 같은 눈으로 봄)\n· ETF 가격: 그날 대표 ETF 등락. 빨강 = 오름, 파랑 = 내림\n읽는 법: 한 줄이 오른쪽으로 갈수록 빨개지면 돈이 그쪽으로 옮겨 가는 중이에요. '큰손 돈'은 빨간데 'ETF 가격'은 아직 파랗거나 옅으면 돈이 먼저 들어오고 가격은 아직인 곳(미리 볼 곳)입니다.",
  themes: "업종·테마마다 ETF를 짝지어, '돈이 어디로 가나 → 그럼 어떤 ETF'를 보여 줍니다.\n· 큰손 5일: 그 ETF가 실제로 담은 종목(구성 상위 10개)에 기관+외국인이 5일 동안 넣은 돈\n· 넓이: 그 종목들 중 20일 평균 가격 위에 있는 비율 (한두 종목만 오르는지, 다 같이 오르는지)\n· 리포트: 그 종목들에 최근 2주 나온 증권사 리포트 수 ('오랜만'은 석 달 만에 나온 것)\n판정:\n· 돈이 먼저 들어오는 중: 큰손은 사는데 ETF 가격은 아직 평균 아래 — 미리 볼 후보 (선취매에 가까움). 단, 돈이 덩치 대비 0.1% 이상·4일 이상 고르게·여러 종목에 나눠 들어오고(한 종목이 60% 넘으면 안 됨), 가격이 더 무너지지 않을 때만 (아니면 '지켜보기')\n· 돈도 들어오고 흐름도 좋음: 이미 오르는 중\n· 과열: 20일 새 20% 넘게 올라 따라 사기 조심\n· 가격은 강한데 큰손은 파는 중: 주의\n정말 맞는지는 성적표 '테마 판정별 성적'에서 확인합니다.",
  mgr_skill: "운용사마다 직접 고른 액티브 ETF가 최근 60일 동안 KODEX 200(코스피 대표 200종목)보다 얼마나 더 벌었는지 평균입니다. +면 시장보다 잘 고른 곳.\n'요즘 잘하는 곳'이 산 종목을 조금 더 무겁게 봅니다. 다만 60일은 짧아서 운이 섞입니다.",
  managers: "액티브 ETF는 펀드매니저가 직접 종목을 골라 사고파는 ETF입니다 (TIME=타임폴리오, KoAct=삼성액티브, ACE=한국투자 등).\nETF는 매일 담고 있는 종목을 공개하는데, 종목별 '담은 주식 수'는 펀드에 돈이 들어와도 그대로이고 매니저가 사고팔 때만 바뀝니다. 그래서 5일·20일 전과 비교하면 매니저가 뭘 샀고 뭘 팔았는지 보입니다.\n· 새로 담음: 전에 없던 종목을 넣음 (가장 강한 신호)\n· 늘림 / 줄임: 담은 주식 수를 10% 이상 바꿈\n· 모두 뺌: 다 팔아 버림\n여러 운용사가 같은 종목을 같이 사면 더 눈여겨볼 만합니다.\n붙는 표시:\n· 계속 사는 중: 20일 동안 샀고 최근 5일에도 또 삼 (확신이 있다는 뜻)\n· 비중 크게 담음: ETF 안에서 3% 넘게 담음\n· 그 뒤 주가: 비교 시작일 이후 주가 등락. 이미 15% 넘게 올랐으면 따라 사기엔 늦었을 수 있음\n· 투신 5일: 자산운용사 전체(펀드)가 이 종목을 최근 5일 산 금액. 같은 방향이면 더 믿을 만함\n순서는 운용사 수 → 계속 사는지 → 비중 → 잘하는 운용사 순으로 매깁니다. 매니저도 틀리고, 공개는 하루 늦게 반영될 수 있어요.",
  replay: "급등한 종목을 거꾸로 따라가 '미리 알 수 있었나'를 확인합니다.\n· 미리 잡음 (성공): 급등 전날 저녁까지 우리 후보(스윙·단타·저평가)에 있었음 → 급등 날 아침에 살 수 있었음\n· 당일 마감 뒤 — 이미 늦음: 급등한 날 장 마감 뒤에야 후보에 걸림. 우리 자료는 저녁에 나오니 다음 날 아침에야 살 수 있어 이미 오른 뒤\n· 뒤늦게 잡음: 급등이 시작되고 며칠 뒤에야 걸림\n· 놓침: 후보에 안 걸림\n'N일 먼저' 신호는 급등 시작일보다 며칠 앞서 그 신호가 처음 보였는지입니다. 여러 급등주에서 같은 신호가 자주 먼저 보이면, 그 신호를 조건에 넣을 이유가 됩니다.",
  myths: "주식 커뮤니티에서 흔히 도는 '속설'을 하나씩 꺼내, 최근 약 80영업일 실제 주가로 확인합니다.\n판정 방법 (통으로 보지 않으려고)\n· 같은 날 비교: 그런 날 다음 날 아침 첫 가격에 산 종목의 3일 뒤 수익에서 '같은 날 산 다른 모든 종목의 평균'을 뺍니다. 폭락 다음 날처럼 시장 전체가 튄 날의 효과가 속설 효과로 잘못 잡히지 않게.\n· 극단값 빼기: 위아래 5%를 빼고 평균 (삼성E&A처럼 한 종목이 폭등해 평균을 끌어올리는 것 막기)\n· 쏠림 점검: 이긴 몫 중 위 5종목이 절반 넘게 차지하거나, 기간 앞 절반·뒤 절반이 반대 방향이면 '불안정'\n· 나눠 보기: 코스피/코스닥, 대형/중형/소형, 시장이 오르는 중/내리는 중\n· 우연인가: 같은 날 걸린 종목끼리는 같이 움직이니, 날짜별 평균으로 묶어 '이 정도 차이가 우연히 나올 확률'을 잽니다 (t가 ±2 넘으면 우연으로 보기 어려움)\n· 맞았음: 우연이 아니고 + 같은 날 대비 +1%p 넘게, 이긴 비율 55% 넘음 ('늦었다'·'뉴스에 팔아라' 같은 파는 쪽은 반대)\n· 작지만 맞음: 우연은 아니지만 그보다 작음 (꾸준하지만 약함)\n· 차이 없음: 우연과 구분 안 됨 — '효과가 없다'가 아니라 '있다고 말할 근거가 부족'\n· 반대로 나옴 / 작지만 반대 / 불안정 / 건수 적어 보류(30번·20종목·8일 미만)\n· 상승장 때·하락장 때: 코스피가 20일 평균 위·아래인 날로 나눠 따로 판정 (화면 '장세'와 같은 기준)\n갭은 '원래 출렁여서 다시 닿는 것'과 구분하려고, 갭 없이 같은 만큼 벌어진 날과 비교합니다.\n같은 속설도 상승장·하락장에 따라 다르게 나오니, 판정이 바뀌는 것 자체가 공부가 됩니다.",
  hold: "이미 들고 있던 종목이 하루에 +20% 넘게 오른 날(급등), 그 뒤를 실제 기록으로 봅니다 (최근 약 80영업일, 시총·거래대금 기준 이상 종목).\n· 흐름선: 급등일 종가를 0으로 두고 1·3·5·10일 뒤 종가의 가운데 값 (절반은 이보다 좋고 절반은 나쁨 — 몇 종목 폭등에 안 끌려감)\n· 오른 걸 다 돌려줌: 10일 안에 종가가 급등 전날 종가 아래로 내려간 비율\n· 팔기 방법: 급등한 날 종가에 바로 판 것과 비교해 각 방법으로 팔았을 때 얼마나 더(덜) 받았나\n  - 전날 저가 깨지면 팖: 그날 종가가 전날 가장 낮은 가격보다 낮으면 그날 종가에 팖 (힘이 빠진 첫 신호)\n  - 최고가에서 −7%면 팖: 급등 뒤 가장 높았던 종가에서 7% 내려온 날 종가에 팖 (오르는 동안은 들고 감)\n  - 둘 다 10일째까지 안 걸리면 10일째 종가에 팖\n묶음: 거래 폭발 = 그날 거래대금이 20일 평균의 5배 넘음 (관심이 한꺼번에 몰림), 조용한 첫 급등 = 전 5일 +10% 안 + 거래 3배 안.\n원리: 사람들은 이익 난 건 빨리 팔고 손해 난 건 오래 들고 가는 경향(처분 효과)이 있어, 급등 직후엔 차익 매물이 나옵니다. 이 기록은 그 매물이 실제로 얼마나 눌렀는지 보여 줍니다.",
  vp: "매물대 = 최근 60영업일 동안 어느 가격대에서 거래가 많았는지(거래대금)를 가로 막대로 나타낸 것. 그 가격에 산 사람이 많다는 뜻입니다.\n· 지금 가격보다 아래 매물: 그 사람들은 이익 중 → 급하게 안 팔고, 가격이 내려오면 '싸다'며 다시 사는 경향 → 받쳐 주는 가격대(지지)\n· 지금 가격보다 위 매물: 그 사람들은 손해 중 → 가격이 올라와 본전이 되면 팔고 나오려는 경향 → 누르는 가격대(저항)\n· 매물대를 뚫고 올라가면 그 위가 가벼워지고, 뚫린 매물대가 다음엔 받쳐 주는 쪽으로 바뀌는 경우가 많음\n· 평균 매수가: 거래대금으로 가중한 60일 평균 가격. 지금 가격이 이보다 위면 최근 산 사람들 대부분이 이익 중\n주의: 하루 거래를 그날 저가~고가에 고르게 펼친 근사이고, 60일보다 오래된 매물은 안 보입니다. 같은 사람이 사고팔기를 반복한 것도 다 들어가요. '왜 이 가격에서 막히나/받치나'를 이해하는 공부 자료로 보세요.",
  follow: "급등한 날(하루 +20%↑) 뒤 며칠이 어떻게 흘렀는지 최근 약 80영업일 실제 기록을 셉니다. 시총·거래대금 기준 이상 종목만.\n· 다음 날도 오름: 급등 다음 날 종가가 또 올랐던 비율\n· 3일 안 또 급등: 다음 3일 중 하루라도 +20% 넘게 오른 비율\n· 하루 쉬고 다시: 다음 날은 보합·하락이었다가 2~3일째 +5% 넘게 오른 비율 (하루 건너 이어지는 모양)\n'평소' 줄은 아무 날·아무 종목이나 같은 방법으로 센 값이라, 급등 줄이 평소보다 높아야 '급등은 이어지는 편'이라고 말할 수 있어요.\n아래 표는 우리 자료가 장 마감 뒤에 나오니 실제로 살 수 있는 '다음 날 아침 첫 가격'에 사서 3·5영업일째 종가에 판 결과입니다 (거래 비용 뺌). 이어지는 경우가 많아도 다음 날 아침 첫 가격가 이미 높게 시작하면 남는 게 적을 수 있어서 따로 봅니다.",
  follow_split: "급등한 날(하루 +20% 이상)을 그날의 모양으로 나눠, 어떤 경우가 그 뒤에 더 잘 이어졌는지 봅니다.\n· 종가가 고가 근처: 장 끝까지 힘이 남아 있었음 / 고가에서 밀림: 오르다 팔려 내려옴\n· 첫 급등 vs 이미 오른 뒤: 전 5일 동안 +10% 넘게 올라 있었는지\n· 거래 배수: 그날 거래대금이 20일 평균의 몇 배인지\n· 큰손: 그날 기관+외국인이 샀는지 팔았는지 (최근 약 25일만 있어 건수가 적음)\n· 시총: 3천억 기준 (지금 시총으로 나눔)\n건수가 적은 줄은 우연일 수 있어 참고만 하세요.",
  own: "공식 자료로만 보여 줍니다. ① 외국인 지분율: 한국거래소가 매일 내는 외국인 보유 비율. ② 최대주주·특수관계인 지분: 회사가 분기마다 내는 보고서의 기말 지분(보통주). ③ 5% 넘게 가진 큰손(운용사·연기금 등): 지분이 바뀔 때마다 내는 대량보유 공시의 보유 비율.\n기관·개인 전체의 지분율은 공식으로 매일 나오는 자료가 없어 넣지 않았어요(순매수 금액은 위 큰손 순매수 막대). 괄호 안 숫자는 지분율이 몇 %만큼 늘었나(+)·줄었나(−)예요.",
  wave3: "엘리엇 파동 이론: 오를 때 5번(1·3·5는 오름, 2·4는 쉼)에 걸쳐 오르고, 그중 3번째 오름이 가장 크고 힘차다는 생각. 3파가 보이면 크게 오른 걸 일부 확정해 두라는 사람도 있어요.\n여기선 파동을 정확히 세지 않고 '그렇게 보이는' 모양만 기계적으로 찾습니다(꺾임 크기는 종목의 평소 움직임에 맞춤). 그리고 그 모양이 나온 뒤 실제로 다른 종목보다 어땠는지, 상승장·하락장 때를 나눠 보여 줍니다.\n파동 이론은 지나고 나서 세기 쉬운 이론이라, 미리 맞히는 힘은 검증된 적이 많지 않습니다.",
  precursor: "급등(하루 +20%↑) 며칠 전에 보일 만한 모양을 여러 개 후보로 두고, 약 1년 기록에서 그 모양이 보인 날 뒤 5일 안에 급등이 나왔던 횟수를 평소(아무 종목·아무 날)와 비교합니다.\n속지 않으려고 세 가지를 봅니다. ① 기간을 반으로 나눠 앞에서 찾은 게 뒤에서도 맞나(과거에만 맞춘 규칙 거르기). ② 원래 크게 출렁이는 종목은 급등도 잦으니, 출렁임이 비슷한 종목끼리 견줘도 잦은가. ③ 급등이 잦아도 그만큼 크게 빠지기도 하면 소용없으니, 그날 마감에 샀다면 5일 뒤 같은 날 다른 종목보다 나았나.\n종가·거래대금만 써서 공시·뉴스로 갑자기 뛰는 급등은 미리 알 수 없습니다.",
  signal_check: "거꾸로도 확인합니다: 그 신호가 뜬 종목들 중 실제로 5일 안에 하루 +20% 넘게 오른 날이 있었던 비율(100번 중 몇 번)이 얼마인지, 아무 신호 없이 고른 종목(평소)보다 몇 배인지.\n급등주에만 신호가 있었던 게 아니라 평범한 종목에도 흔하게 뜨는 신호라면 '평소의 몇 배'가 1에 가까워서 쓸모가 없습니다.",
  exit: "정리선 = 미리 정해 두는 '이 가격 아래로 마감하면 판다'는 가격입니다. 사기 전에 언제 팔지 정해 두려는 것이고, 걸린 날 값으로 정한 뒤 바꾸지 않아요.\n· 스윙: 걸린 날의 20일 평균 가격 (오르는 흐름이 깨짐)\n· 단타: 걸린 날의 저가 (급등시킨 힘이 빠짐)\n· 저평가: 걸린 날까지 최근 10일 중 가장 낮은 가격 (아직 바닥이 아니었음)\n마감 가격으로만 판단해요 — 장중에 잠깐 내려갔다 올라오면 팔지 않고, 마감이 아래면 다음 날 아침 첫 가격에 팝니다.\n정리선은 손실을 막아 주는 보장이 아니에요. 밤사이 나쁜 소식으로 다음 날 아침 크게 낮게 시작하면 더 낮은 가격에 팔려요. 이 규칙을 실제로 지켰다면 어땠는지는 성적표 '정리 기준을 지켰다면'에서 확인합니다.",
  vol_bucket: "단타 후보를 걸린 날의 '평소 하루 변동폭'(최근 14일 하루 움직임 폭의 평균, ATR14를 가격으로 나눈 %) 크기로 나눠, 그 뒤 성적을 비교합니다.\n· 너무 조용한 종목: 거래 비용과 정리선 거리에 비해 움직임이 작아 단타로 남는 게 적을 수 있음\n· 아주 많이 출렁이는 종목: 크게 오를 수도 있지만 평균 성적은 오히려 나쁘다는 연구가 많음 (사람들이 '한 방'을 기대하고 비싸게 사서)\n그래서 '많이 출렁이는 종목 고르기'가 아니라, 기록이 쌓이면 '너무 조용한 종목 빼기'(하한선)가 맞는지를 따로 확인하려는 칸입니다.",
  move_x: "같은 +20%라도 평소 하루에 1% 움직이던 종목과 6% 움직이던 종목은 무게가 다릅니다. 그래서 급등한 그 하루 상승률(전날 마감 → 급등일 마감)을, 급등 전 평소 하루 변동폭(ATR14 ÷ 가격)으로 나눠 '평소의 몇 배'로 보여 줍니다.\n평소 변동폭은 급등 전 자료로만 잽니다 (급등한 날이 섞이면 변동폭이 커져 배수가 작아 보이므로).\n배수가 클수록 이례적인 움직임이고, 작으면 원래 잘 출렁이는 종목의 큰 하루입니다. 좋고 나쁨이 아니라 '얼마나 드문 일이었나'를 보는 숫자예요.",
  rs: "같은 기간 종목 주가 상승률에서, 그 종목이 속한 시장 지수(코스피 종목은 코스피, 코스닥 종목은 코스닥) 상승률을 뺀 값입니다. 날짜는 같은 영업일끼리 맞춥니다.\n예: 20일 동안 종목 +10%, 코스닥 +4% → +6%p (시장보다 강함). %p는 '수익률끼리 뺀 차이'라는 뜻이에요.\n기간 중 거래가 없던 날(신규 상장·거래 정지)이나 권리락·분할로 가격이 끊긴 날이 있으면 계산하지 않습니다.\n같은 업종 대비: 거래소 업종 분류와 이름이 같은 KRX 업종 지수(예: 코스닥 화학)와 비교합니다. 그 종목이 실제로 지수에 들어 있고 지수 종목이 10개 이상일 때만 (종목이 적으면 그 종목 하나가 지수를 좌우해서). 기타금융·은행처럼 같은 이름 지수가 없는 업종은 계산하지 않습니다.\n참고 정보일 뿐 점수·필터에는 넣지 않았고, 앞으로 더 오른다는 근거로 확인된 것도 아닙니다 — 성적표 '시장보다 강했던 후보가 나았나'에서 확인 중.",
  risk: "평소 하루 움직임(ATR14): 최근 14일 동안 이 종목이 하루에 보통 얼마나 오르내렸는지입니다. 매일 '고가−저가'와 '전날 마감 대비 벌어진 폭' 중 큰 값을 재서 부드럽게 평균했어요(와일더 방식).\n· 정리선까지 '평소 하루 움직임의 약 N배': 1배 안쪽이면 평범한 하루 흔들림만으로도 닿을 수 있는 거리, 3배 넘으면 꽤 여유 있는 거리\n· '내가 산(살) 가격 넣어 보기': 실제로 산 가격(또는 사려는 가격)을 넣으면 그 가격 기준으로 정리선까지 몇 % 아래인지 바로 다시 계산해요. 주문 기능은 없어요\n최대 손실이나 예상 손실이 아니에요. 다음 날 아침 갭 하락이면 정리선보다 낮게 팔릴 수 있어요.",
  track: "어제(바로 전 기록) 화면 상위 10개와 비교한 것입니다.\n· 새로 들어옴 / 유지: 어제도 상위 10개에 있었나\n· 점수 변화: 점수를 만드는 항목(큰손·거래·상승폭 등)마다 얼마나 바뀌었는지 — 실제 계산 값에서만 나눈 것이라, 적힌 원인 말고 다른 이유를 지어내지 않습니다\n· 우리 기록상 처음: 우리가 가진 기록 중 이 탭에 처음 걸린 날 (기록을 시작하기 전 일은 모름). 그 사이 권리락·분할로 가격이 끊겼으면 '추적 불가'",
  earn_season: "회사들은 분기가 끝나면 정해진 기한 안에 실적을 발표합니다 (1분기 5/15, 반기 8/14, 3분기 11/14, 1년 결산 3/31까지).\n발표 전에는 결과를 모르니, 좋든 나쁘든 발표 날 주가가 크게 움직일 수 있습니다. 조건에 맞아 산 종목도 실적 한 번에 기준이 깨질 수 있어 미리 알려 드립니다.\n'발표 예고 공시'는 회사가 실적 발표 날짜를 미리 알린 경우입니다.",
  fg_cnn: "미국 CNN이 매일 내는 '시장 심리 온도계'. 7가지 지표(주가가 평균보다 얼마나 위인지, 신고가·신저가 종목 수, 오른·내린 종목 거래량, 옵션, VIX, 국채 대비 주식 수익, 정크본드 금리 차)를 0~100으로 바꿔 평균 낸 값입니다.\n0에 가까울수록 겁먹은 장(극도의 공포), 100에 가까울수록 들뜬 장(극도의 탐욕). 미국 시장 기준이에요.",
  morning: "새벽에 끝난 미국 시장 결과로 오늘 아침 한국 시장 분위기를 미리 짐작해 봅니다.\n· 한국 ETF(EWY): 미국에 상장된 한국 주식 묶음이라 밤사이 외국인 시각이 가장 잘 보입니다 (가장 크게 반영)\n· 나스닥·미국 반도체: 삼성전자·SK하이닉스 같은 큰 종목과 같이 움직이는 경우가 많음\n· 공포지수(VIX)·환율: 오르면 부담\n짐작일 뿐이고, 장이 열리면 다르게 움직일 수 있습니다.\n결론에는 맨 위 6개(한국 ETF·나스닥·S&P·반도체·VIX·원/달러)만 쓰고, 아래 묶음(다른 나라 지수·금리·원자재·암호화폐)은 참고로만 보여 줍니다. 색은 좋고 나쁨이 아니라 방향(▲ 빨강 오름, ▼ 파랑 내림).",
  wake: "싼 종목도 시장이 관심을 안 주면 몇 년이고 싼 채로 남습니다 (가치 함정). 특히 한국 시장에서 흔합니다.\n그래서 '다시 주목받기 시작했나'를 따로 봅니다:\n· 큰손(기관+외국인)이 최근 5일 동안 샀나\n· 최근 3일 안에 기사·공시 같은 소식이 있나\n· 거래가 평소보다 늘었나\n· 최근 10일 바닥에서 5% 이상 올라왔나\n· 최근 2주 안에 증권사 리포트가 나왔나 (오랫동안 없다가 나오면 더 의미 있음)\n2개 이상이면 '움직일 계기가 생긴' 쪽입니다. 점수(강도)에는 넣지 않았고, 정말 성적이 나은지는 성적표의 '저평가 조건별 성적'에서 확인합니다.",
  score_value: "강도: 이 종목이 조건에 얼마나 강하게 걸렸는지 0~100점입니다. 지금까지 같은 탭에 걸린 종목들 중 어디쯤인지로 매깁니다.\n저평가 계산 (100점 만점을 나눠 가짐):\n· 낙폭 25%: 최근 고점보다 많이 빠졌나 (50% 빠지면 만점)\n· 싸짐 15%: 평소(1년)보다 얼마나 싸게 거래되나\n· PER 35%: 버는 돈에 비해 싼가 (PER 5 이하면 만점)\n· 이익 25%: 이익이 줄지 않고 버티거나 늘었나\n'싸면서 돈은 잘 버는 회사'가 위로 오게 했습니다.",
  futures: "외국인이 '코스피 선물'을 산 금액에서 판 금액을 뺀 값입니다.\n선물은 '앞으로 지수가 오를지 내릴지'에 거는 상품이라, 외국인의 방향 생각이 잘 드러납니다.\n· 며칠 연속 사면(+): 지수가 오를 쪽으로 보는 중\n· 며칠 연속 팔면(−): 내릴 쪽으로 보는 중\n한국 장의 방향을 먼저 알려 주는 지표로 많이 봅니다.",
  signals: "많이 떨어진 뒤 시장이 회복하고 있는지를 세 단계로 확인합니다.\n1단계 투매 진정: 마구 팔던 게 잦아드는지 (신저가 종목·강제 매도 감소, 한국 출렁임·미국 VIX 진정, 미국 위험 회사채 금리 차(신용스프레드)가 더 안 벌어짐 — 5개 중 3개)\n2단계 수급 전환: 큰손이 다시 사기 시작하는지 (외국인 선물·주식 순매수, 분위기 회복)\n3단계 추세 확인: 지수가 다시 오르는 흐름인지 (20일 평균 가격 회복)\n지금 상태를 보여 줄 뿐이고, 단계마다 얼마를 사라는 안내는 하지 않습니다 (그런 나눠 사기 규칙이 실제로 나았는지 확인한 적이 없어서).",
  transition: "지금 장(예: 하락장)이 다음 장(예: 횡보·전환)으로 바뀌려면 무엇이 필요한지, 지금 얼마나 남았는지입니다.\n핵심은 코스피가 20일 평균선(최근 20일 종가 평균) 위로 올라서느냐입니다. 평균선까지 2% 안쪽으로 가까워지면 '전환 임박'이 뜹니다.",
  loan: "개인이 증권사에서 돈을 빌려 산 주식 금액(빚투)입니다.\n· 많이 쌓여 있을수록: 주가가 빠질 때 강제로 팔리는 물량이 커질 수 있음\n하루 늦게 발표되는 자료입니다.",
  forced: "빌려서 산 주식 대금을 제때 못 갚아 증권사가 강제로 판 금액(반대매매)입니다.\n· 갑자기 늘면: 좋은 종목까지 같이 떨어지는 투매가 나오는 중\n· 줄어들면: 투매가 잦아드는 중\n하루 늦게 발표되는 자료입니다.",
};

// 1년 중 위치(백분위)로 쓰는 한 줄 해석. high = 값이 높을 때의 의미
function pctLine(p, high, low) {
  if (p == null) return "";
  if (p >= 80) return `1년 중 높은 편 → ${high}`;
  if (p <= 20) return `1년 중 낮은 편 → ${low}`;
  return "1년 기준 보통 범위";
}

function interpret(key, t) {
  switch (key) {
    case "korea_vol": return pctLine(t.korea_vol && t.korea_vol.pct_1y, "국내 시장이 크게 출렁이는 중", "국내 시장이 잠잠함");
    case "vix": {
      const v = t.vix; if (!v) return "";
      const lv = v.value >= 30 ? "불안 구간(30 이상)" : v.value >= 20 ? "경계 구간(20~30)" : "평온 구간(20 미만)";
      return `${lv}${v.change != null ? `, 5일 ${v.change > 0 ? "상승" : v.change < 0 ? "하락" : "변화 없음"}` : ""}`;
    }
    case "cnn": {
      const f = t.fear_greed; if (!f) return "";
      const d = f.week_ago != null ? f.score - f.week_ago : null;
      return `미국 투자심리 ${THERMO_KR(f.score)}${d != null ? `, 1주 전보다 ${d > 0 ? "개선" : d < 0 ? "악화" : "비슷"}` : ""}`;
    }
    case "credit": return pctLine(t.hy_spread && t.hy_spread.pct_1y, "돈줄이 조여지는 쪽", "자금시장 여유");
    case "usdkrw": return pctLine(t.usdkrw && t.usdkrw.pct_1y, "원화 약세, 외국인 매도 압력 주의", "원화 강세");
    case "us10y": return pctLine(t.us10y && t.us10y.pct_1y, "금리 부담 큼 (성장주에 불리)", "금리 부담 작음");
    case "breadth": {
      const b = t.breadth; if (!b) return "";
      const lo = b.new_lows.at(-1), hi = b.new_highs.at(-1);
      return lo > hi * 2 ? "신저가가 훨씬 많음 → 시장 속이 약함" : hi > lo * 2 ? "신고가가 훨씬 많음 → 시장 속이 강함" : "신고가·신저가 비슷";
    }
    case "updown": {
      const b = t.breadth; if (!b) return "";
      const k = (t.index || {}).kospi;
      const r = b.up / Math.max(1, b.up + b.down);
      const base = r >= 0.6 ? "오른 종목이 많음" : r <= 0.4 ? "내린 종목이 많음" : "오른 종목·내린 종목 비슷";
      if (k && k.change > 0.5 && r < 0.45) return base + " (지수는 올랐는데 다수는 내림 → 대형주 쏠림)";
      if (k && k.change < -0.5 && r > 0.55) return base + " (지수는 내렸는데 다수는 오름)";
      return base;
    }
    case "futures": {
      const f = t.futures; if (!f) return "";
      const dir = f.d20 < 0 ? "20일 누적 순매도 → 지수 하락 쪽 베팅" : "20일 누적 순매수 → 지수 상승 쪽 베팅";
      let out = f.d5 * f.d20 < 0 ? `${dir}, 다만 최근 5일은 반대로 ${f.d5 < 0 ? "팔고" : "사고"} 있음` : dir;
      if (f.streak && Math.abs(f.streak) >= 3) out += ` · ${Math.abs(f.streak)}일 연속 ${f.streak > 0 ? "순매수" : "순매도"}`;
      return out;
    }
    case "loan": {
      const l = (t.credit_balance || {}).loan; if (!l) return "";
      const p = pctLine(l.pct_1y, "빚투 많이 쌓임", "빚투 부담 작음");
      return l.change != null && Math.abs(l.change) >= 5000 ? `${p} · 5일 새 ${eokText(Math.abs(l.change))} ${l.change > 0 ? "늘어남" : "줄어듦 (빚 정리 중)"}` : p;
    }
    case "forced": return pctLine(((t.credit_balance || {}).forced || {}).pct_1y, "강제 매도가 많은 편 → 투매 압력", "강제 매도 적음");
    case "kospi": case "kosdaq": {
      const x = (t.index || {})[key]; if (!x) return "";
      return x.change_20d <= -10 ? "20일 새 10% 넘게 하락 — 조정 폭이 큼" : x.change_20d >= 10 ? "20일 새 10% 넘게 상승 — 단기 과열 주의" : "20일 흐름은 보통 범위";
    }
    default: return "";
  }
}

const THERMO_KR = (s) => (s < 25 ? "극단적 공포" : s < 45 ? "공포" : s < 55 ? "중립" : s < 75 ? "탐욕" : "극단적 탐욕");
const THERMO_COLOR = (s) => (s < 25 ? "var(--g0)" : s < 45 ? "var(--g1)" : s < 55 ? "var(--g2)" : s < 75 ? "var(--g3)" : "var(--g4)");

const infoBtn = (key) => (INFO[key] ? `<button class="info" type="button" data-info="${key}" aria-label="설명 보기">ⓘ</button>` : "");
const infoBox = (key) => (INFO[key] ? `<p class="exp" data-exp="${key}"${state.expAll ? "" : " hidden"}>${esc(INFO[key])}</p>` : "");

// '설명 항상 펼치기': 모든 ⓘ 설명과 온도계 지표 목록을 펼치거나 접는다
function applyExpAll() {
  document.querySelectorAll("[data-exp]").forEach((b) => { b.hidden = !state.expAll; });
  const d = $("#thermo details");
  if (d) d.open = state.expAll;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("button.info");
  if (!b) return;
  const box = b.closest(".tile, .thermo, .part, .sum, .fit > li, .scorerow").querySelector(`[data-exp="${b.dataset.info}"]`);
  if (box) box.hidden = !box.hidden;
});

/* ---------------- 시장 온도계(게이지) ---------------- */

function gauge(score) {
  const cx = 120, cy = 120, r = 88, sw = 18;
  const pt = (deg, rad) => [cx + rad * Math.cos((Math.PI * deg) / 180), cy - rad * Math.sin((Math.PI * deg) / 180)];
  const seg = (from, to, color) => {
    const [x1, y1] = pt(180 - from * 1.8, r), [x2, y2] = pt(180 - to * 1.8, r);
    return `<path d="M${x1.toFixed(1)},${y1.toFixed(1)} A${r},${r} 0 0 1 ${x2.toFixed(1)},${y2.toFixed(1)}" stroke="${color}" stroke-width="${sw}" fill="none"/>`;
  };
  const arcs = [[0, 25, "var(--g0)"], [25.6, 45, "var(--g1)"], [45.6, 55, "var(--g2)"], [55.6, 75, "var(--g3)"], [75.6, 100, "var(--g4)"]]
    .map(([a, b, c]) => seg(a, b, c)).join("");
  const [nx, ny] = pt(180 - score * 1.8, r - 22);
  const ticks = `<text x="${cx}" y="${cy - r - 14}" text-anchor="middle">50</text>` +
    `<text x="${cx - r}" y="${cy + 15}" text-anchor="middle">0</text><text x="${cx + r}" y="${cy + 15}" text-anchor="middle">100</text>`;
  return `<svg viewBox="0 0 240 150" class="gauge" role="img" aria-label="시장 온도 ${score}점">
    ${arcs}${ticks}
    <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="var(--text)" stroke-width="4" stroke-linecap="round"/>
    <circle cx="${cx}" cy="${cy}" r="8" fill="var(--card)" stroke="var(--text)" stroke-width="3"/>
    <text x="${cx - r}" y="${cy + 27}" text-anchor="middle" class="end">극단적 공포</text><text x="${cx + r}" y="${cy + 27}" text-anchor="middle" class="end">극단적 탐욕</text>
  </svg>`;
}

// 점수와 원래 숫자가 왜 다른지 VIX로 예시
function vixEx(th) {
  const v = state.data.temperature.vix, p = th.parts.find((x) => x.key === "vix");
  return v && p && v.pct_1y != null ? ` 예: VIX ${num(v.value, 1)}은 지난 1년 값 중 아래에서 ${v.pct_1y}% 지점이라, 높을수록 공포이므로 100 − ${v.pct_1y} = ${p.score}점.` : "";
}

function renderThermo() {
  const th = state.data.temperature.thermo;
  if (!th) { $("#thermo").innerHTML = ""; return; }
  const badge = (s) => `<span class="badge" style="background:${THERMO_COLOR(s)}">${s}</span>`;
  const h = th.history || {};
  const cmp = [["prev", "전일"], ["week", "1주 전"], ["month", "1달 전"]].map(([k, name]) => {
    const x = h[k];
    return `<li><div><small>${name}</small><b style="color:${x ? THERMO_COLOR(x.score) : "var(--faint)"}">${x ? esc(x.label) : "기록 없음"}</b></div>${x ? badge(x.score) : ""}</li>`;
  }).join("");
  const parts = th.parts.map((p) => `<div class="part">
      <div class="part-hd"><span>${esc(p.name)} ${infoBtn(p.key)}${p.weight && p.weight < 1 ? ` <small class="half">반 무게</small>` : ""}</span><b style="color:${THERMO_COLOR(p.score)}">${p.score}점 <small>${THERMO_KR(p.score)}</small></b></div>
      <div class="part-bar"><i style="left:${p.score}%"></i></div>
      <small>${esc(String(p.raw).replace(/1년 중 (\d+)% 위치/, (m, n) => pctWord(Number(n))))}</small>${infoBox(p.key)}
    </div>`).join("");
  $("#thermo").innerHTML = `<div class="thermo">
    <div class="th-top">
      <div class="th-now"><small>지금 ${infoBtn("thermo")}</small><b style="color:${THERMO_COLOR(th.score)}">${esc(th.label)}</b>${gauge(th.score)}
        <div class="th-score" style="color:${THERMO_COLOR(th.score)}">${th.score}<small>/100</small></div></div>
      <ul class="th-cmp">${cmp}</ul>
    </div>
    ${infoBox("thermo")}
    <p class="hint">여러 지표를 하나로 묶은 보조 요약이에요. 판단은 아래 지표와 장세를 같이 보세요.${th.missing && th.missing.length ? ` 오늘 자료를 못 받아 빠진 지표: <b>${th.missing.map(esc).join(", ")}</b>` : ""}</p>
    <details class="rules"${state.expAll ? " open" : ""}><summary>무엇으로 계산했나 (${th.parts.length}개 지표${th.missing && th.missing.length ? `, ${th.missing.length}개 빠짐` : ""})</summary><p class="hint">오른쪽은 각 지표를 0(공포)~100(탐욕) 점수로 바꾼 값이고, 막대 아래 작은 글씨가 지표의 원래 숫자입니다. 온도는 이 점수들의 평균인데, '코스피 20일 추세'와 '신고가 vs 신저가'는 둘 다 주가 하락을 보는 지표라 반 무게로 넣었습니다(급락장에서 공포 쪽으로 겹쳐 쏠리지 않게).${vixEx(th)}</p>${parts}</details>
  </div>`;
}

/* ---------------- 시장 온도 ---------------- */

/* ---------------- 차트를 누르면(끌면) 그날 값 보기: 차트를 감싸고 값은 data-tip 에 ---------------- */

// labels: 칸마다 이름(날짜 등), series: [[이름, 값들, 단위]], bars: 막대면 칸 가운데 기준
function tipWrap(html, labels, series, bars = false) {
  const data = { l: labels, s: series, b: bars ? 1 : 0 };
  return `<div class="tipchart" data-tip='${esc(JSON.stringify(data))}'>${html}<i class="tipline" hidden></i><div class="tipbox" hidden></div></div>`;
}

function tipFmt(v, unit) {
  if (v == null) return "–";
  if (unit === "억") return sEok(v);
  const d = Number.isInteger(v) || Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 100 ? 1 : 2;
  return `${num(v, d)}${unit || ""}`;
}

function showTip(wrap, clientX) {
  let data;
  try { data = JSON.parse(wrap.dataset.tip); } catch (e) { return; }
  const r = wrap.getBoundingClientRect(), n = data.l.length;
  if (!n || !r.width) return;
  const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
  const i = data.b ? Math.min(n - 1, Math.floor(ratio * n)) : Math.round(ratio * (n - 1));
  const x = data.b ? ((i + 0.5) / n) * r.width : (n > 1 ? (i / (n - 1)) * r.width : r.width / 2);
  const line = wrap.querySelector(".tipline"), box = wrap.querySelector(".tipbox");
  line.hidden = false; line.style.left = `${x}px`;
  box.innerHTML = `<b>${esc(data.l[i])}</b>` + data.s.map(([name, vals, unit]) => `<span>${esc(name)} <b>${tipFmt(vals[i], unit)}</b></span>`).join("");
  box.hidden = false;
  const bw = box.offsetWidth;
  box.style.left = `${Math.max(0, Math.min(r.width - bw, x - bw / 2))}px`;
}

function hideTips(except) {
  document.querySelectorAll(".tipchart").forEach((w) => {
    if (w === except) return;
    w.querySelectorAll(".tipline, .tipbox").forEach((el) => (el.hidden = true));
  });
}

document.addEventListener("pointerdown", (e) => {
  const w = e.target.closest(".tipchart");
  hideTips(w);
  if (w) showTip(w, e.clientX);
});
document.addEventListener("pointermove", (e) => {
  const w = e.target.closest(".tipchart");
  if (w && (e.pointerType === "mouse" || e.buttons)) showTip(w, e.clientX);
});

// 시장 온도 칸의 작은 추세선: 날짜가 없어 '며칠 전'으로
const agoLabels = (n) => Array.from({ length: n }, (_, i) => (i === n - 1 ? "가장 최근" : `${n - 1 - i}일 전`));

function spark(vals, color = "currentColor") {
  const v = (vals || []).filter((x) => x != null);
  if (v.length < 2) return "";
  const min = Math.min(...v), max = Math.max(...v), w = 100, h = 28;
  const pts = v.map((x, i) => `${(i / (v.length - 1)) * w},${h - 2 - ((x - min) / (max - min || 1)) * (h - 4)}`).join(" ");
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`;
}

// 지표 구간 막대: 지금 값이 어느 구간(평온·보통·위험 등)에 있는지 색으로 보여 준다
// zones = [[끝값(0~100 눈금), 색, 이름], ...], pos = 0~100 눈금 위 현재 위치
function zoneBar(zones, pos) {
  let from = 0;
  const segs = zones.map(([to, color, name]) => {
    const w = to - from; from = to;
    return { w, color, name };
  });
  const bar = segs.map((z) => `<span style="flex:${z.w};background:${z.color}"></span>`).join("");
  // 이름은 칸이 좁아 구간 너비에 맞추지 않고 양 끝·가운데에 나눠 둔다
  const labs = segs.filter((z) => z.name).map((z) => `<span>${esc(z.name)}</span>`).join("");
  const at = Math.max(1, Math.min(99, pos));
  return `<div class="zb"><b class="zb-now" style="left:${at.toFixed(1)}%">지금</b><div class="zb-bar">${bar}<i style="left:${at.toFixed(1)}%"></i></div><div class="zb-lab">${labs}</div></div>`;
}

const PCT_ZONES = (low, high) => [[20, "var(--g4)", low], [80, "var(--g2)", "보통"], [100, "var(--g0)", high]];

function zoneFor(key, t) {
  const pct = (x, low, high) => (x && x.pct_1y != null ? zoneBar(PCT_ZONES(low, high), x.pct_1y) : "");
  switch (key) {
    case "vix": return t.vix ? zoneBar([[33.3, "var(--g4)", "평온"], [66.7, "var(--g1)", "경계"], [100, "var(--g0)", "불안"]], ((t.vix.value - 10) / 30) * 100) : "";
    case "korea_vol": return pct(t.korea_vol, "잠잠", "출렁임");
    case "credit": return pct(t.hy_spread, "여유", "돈줄 조임");
    case "usdkrw": return pct(t.usdkrw, "원화 강세", "원화 약세");
    case "loan": return pct((t.credit_balance || {}).loan, "적음", "빚투 과열");
    case "forced": return pct((t.credit_balance || {}).forced, "적음", "많음");
    case "us10y": return pct(t.us10y, "부담 작음", "부담 큼");
    case "cnn": return t.fear_greed ? zoneBar([[25, "var(--g0)", "극단 공포"], [45, "var(--g1)", ""], [55, "var(--g2)", "중립"], [75, "var(--g3)", ""], [100, "var(--g4)", "탐욕"]], t.fear_greed.score) : "";
    case "kospi": case "kosdaq": {
      const x = (t.index || {})[key];
      return x && x.change_20d != null ? zoneBar([[16.7, "var(--g0)", "급락"], [83.3, "var(--g2)", "보통"], [100, "var(--g1)", "과열"]], ((x.change_20d + 15) / 30) * 100) : "";
    }
    case "updown": {
      const b = t.breadth; if (!b || !(b.up + b.down)) return "";
      const r = (100 * b.up) / (b.up + b.down);
      return `<div class="zb"><div class="zb-bar"><span style="flex:${r.toFixed(1)};background:var(--up)"></span><span style="flex:${(100 - r).toFixed(1)};background:var(--down)"></span><i style="left:50%" class="mid"></i></div>` +
        `<div class="zb-lab"><span>상승 ${Math.round(r)}%</span><span>하락 ${Math.round(100 - r)}%</span></div></div>`;
    }
    default: return "";
  }
}

// 시장에 좋은 쪽이 높은 값인지 낮은 값인지 (빨강·파랑은 오름·내림일 뿐 좋고 나쁨이 아님)
const DIR = { vix: -1, korea_vol: -1, credit: -1, usdkrw: -1, us10y: -1, loan: -1, forced: -1, cnn: 0, kospi: 1, kosdaq: 1 };

function tile(label, value, sub, sparkVals, opts = {}) {
  const key = opts.key;
  const line = key ? interpret(key, state.data.temperature) : "";
  const zb = key ? zoneFor(key, state.data.temperature) : "";
  // 해외·협회 자료는 하루 이상 늦게 나오므로, 기준일과 다른 날짜면 언제 값인지 붙인다
  const b = state.data.base_date, baseIso = `${b.slice(0, 4)}-${b.slice(4, 6)}-${b.slice(6)}`;
  if (opts.date && opts.date !== baseIso) sub += ` · <span class="asof">${opts.date.slice(5)} 기준</span>`;
  const dir = DIR[key];
  const dirChip = dir ? `<span class="dir ${dir > 0 ? "hi" : "lo"}">${dir > 0 ? "↑ 높을수록 좋음" : "↓ 낮을수록 좋음"}</span>` : "";
  return `<div class="tile${opts.wide ? " wide" : ""}"><div class="l">${label} ${key ? infoBtn(key) : ""}</div>${dirChip}<div class="v ${opts.vcls || ""}">${value}</div>` +
    `<div class="s">${sub}</div>${sparkVals && sparkVals.filter((x) => x != null).length > 1 ? `<div style="color:var(--faint)">${tipWrap(spark(sparkVals), agoLabels(sparkVals.filter((x) => x != null).length), [["값", sparkVals.filter((x) => x != null), ""]])}</div>` : ""}${opts.extra || ""}${zb}` +
    `${line ? `<div class="why">${esc(line)}</div>` : ""}${key ? infoBox(key) : ""}</div>`;
}

// 요약 카드 한 줄 해석 (key → level → 문장)
const SUM_LINE = {
  selling: {
    "커지는 중": "버티던 종목까지 팔리는 중 → 하락이 넓게 퍼지고 있음",
    "줄어드는 중": "새로 무너지는 종목이 줄어듦 → 투매가 잦아드는 중",
    "비슷함": "파는 힘이 더 세지지도 약해지지도 않음 → 흐름 유지",
  },
};

// 최근 20일 신고가(위)·신저가(아래) 막대, 점선 = 신저가 직전 5일 평균 (매도 압력 판정 기준)
function highLowChart(b) {
  const lo = b.new_lows, hi = b.new_highs, n = lo.length;
  if (n < 2) return "";
  const w = 200, h = 64, mid = h / 2, gap = 1.2, bw = w / n - gap;
  const max = Math.max(1, ...lo, ...hi);
  const y = (v) => (v / max) * (mid - 2);
  const rects = lo.map((l, i) => {
    const x = (i * w) / n, op = i === n - 1 ? 1 : 0.4;
    return `<rect x="${x.toFixed(1)}" y="${(mid - y(hi[i])).toFixed(1)}" width="${bw.toFixed(1)}" height="${y(hi[i]).toFixed(1)}" fill="var(--up)" opacity="${op}"/>` +
      `<rect x="${x.toFixed(1)}" y="${mid}" width="${bw.toFixed(1)}" height="${y(l).toFixed(1)}" fill="var(--down)" opacity="${op}"/>`;
  }).join("");
  const avg = n >= 6 ? lo.slice(-6, -1).reduce((a, v) => a + v, 0) / 5 : null;
  const avgLine = avg == null ? "" : `<line x1="${((n - 6) * w) / n}" x2="${w}" y1="${(mid + y(avg)).toFixed(1)}" y2="${(mid + y(avg)).toFixed(1)}" stroke="var(--text)" stroke-width="1" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>`;
  const d0 = b.dates && b.dates[0], d1 = b.dates && b.dates[n - 1];
  const svg = `<svg class="hilo" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="최근 ${n}일 신고가·신저가 종목 수">` +
    `${rects}<line x1="0" x2="${w}" y1="${mid}" y2="${mid}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>${avgLine}</svg>`;
  return tipWrap(svg, (b.dates || agoLabels(n)).map((d) => (/^\d{8}$/.test(d) ? ymd(d) : d)), [["신고가", hi, "개"], ["신저가", lo, "개"]], true) +
    `<div class="legend"><span><i style="background:var(--up)"></i>신고가 ${num(hi[n - 1])}</span><span><i style="background:var(--down)"></i>신저가 ${num(lo[n - 1])}</span>` +
    `${avg == null ? "" : `<span><i class="dash"></i>신저가 5일 평균</span>`}</div>` +
    (d0 && d1 ? `<div class="barlab"><span style="text-align:left">${ymd(d0)}</span><span style="text-align:right">${ymd(d1)}</span></div>` : "");
}

// 200일선 위 종목 수 추이: 두 시장을 한 그림에, 위아래로 넉넉하게 + 눈금 (작은 스파크라인은 움직임이 안 보였음)
function ma200Chart(m, lines) {
  const w = 300, h = 130, d = m.markets[lines[0][0]].dates, n = d.length;
  const all = lines.flatMap(([k]) => m.markets[k].spark).filter((v) => v != null);
  const step = Math.max(...all) - Math.min(...all) > 30 ? 10 : 5;
  const lo = Math.max(0, Math.floor((Math.min(...all) - 2) / step) * step), hi = Math.min(100, Math.ceil((Math.max(...all) + 2) / step) * step);
  const y = (v) => h - ((v - lo) / (hi - lo || 1)) * h;
  const ticks = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  const grid = ticks.map((v) => `<line x1="0" x2="${w}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join("");
  const paths = lines.map(([k, , col]) => `<polyline points="${m.markets[k].spark.map((v, i) => `${((i / (n - 1)) * w).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}" fill="none" stroke="${col}" stroke-width="1.8" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`).join("");
  const labs = ticks.map((v) => `<span style="top:${(y(v) / h * 100).toFixed(1)}%">${v}</span>`).join("");
  const svg = `<div class="ma200ch"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="최근 ${n}일 200일선 위 종목 수">${grid}${paths}</svg><div class="ylab">${labs}</div></div>`;
  return `<div class="chart-cap">100개 중 200일선 위에 있는 수 (최근 ${n}일)</div>` +
    tipWrap(svg, d.map(ymd), lines.map(([k, name]) => [name, m.markets[k].spark, "개"])) +
    `<div class="legend">${lines.map(([, name, col]) => `<span><i style="background:${col}"></i>${name}</span>`).join("")}</div>` +
    `<div class="barlab"><span style="text-align:left">${ymd(d[0])}</span><span style="text-align:right">${ymd(d[n - 1])}</span></div>`;
}

// 200일 평균선 위·아래 종목 수 (시장별) + 최근 '위에 있는 비율' 추이
function ma200Tile(m) {
  const rows = [["KOSPI", "코스피"], ["KOSDAQ", "코스닥"]].filter(([k]) => m.markets[k]).map(([k, name]) => {
    const x = m.markets[k], tot = x.above + x.below;
    const first = x.spark[0], chg = x.spark.length > 1 ? x.pct - first : null;
    return `<tr><td>${name}</td><td class="up">${num(x.above)}</td><td class="down">${num(x.below)}</td><td><b>${num(x.pct, 0)}개</b>${chg != null ? ` <small class="${cls(chg)}">(${x.dates.length}일 전 ${num(first, 0)}개)</small>` : ""}</td></tr>`;
  }).join("");
  const lines = [["KOSPI", "코스피", "var(--up)"], ["KOSDAQ", "코스닥", "var(--down)"]].filter(([k]) => m.markets[k] && m.markets[k].spark.length > 1);
  const chart = lines.length ? ma200Chart(m, lines) : "";
  const exc = Object.values(m.markets).reduce((a, x) => a + x.excluded, 0);
  const k = m.markets.KOSPI;
  const read = k ? `코스피 종목 100개 중 ${num(k.pct, 0)}개가 200일 평균 위 — ${k.pct >= 60 ? "대부분이 긴 오름 흐름 위" : k.pct >= 40 ? "반반" : k.pct >= 20 ? "대부분이 긴 흐름 아래(약한 장)" : "거의 다 긴 흐름 아래(크게 무너진 장)"}` : "";
  return `<div class="tile wide"><div class="l">200일 평균선 위·아래 종목 ${infoBtn("ma200")}</div>
    <table class="flowtbl"><thead><tr><th></th><th>위</th><th>아래</th><th>100개 중 위</th></tr></thead><tbody>${rows}</tbody></table>
    ${chart}<div class="s">보통주 · 200영업일 기록이 없거나 그사이 권리락·분할로 가격이 끊긴 ${num(exc)}종목은 계산에서 뺌</div>
    ${read ? `<p class="interp">${read}</p>` : ""}${infoBox("ma200")}</div>`;
}

/* ---------------- 미국 금리·물가 추이와 발표 일정 ---------------- */

// 무엇인지 + 왜 흔들리는지 (원래 뜻 — 지금 값이 그렇다는 뜻 아님)
const EV_DESC = {
  cpi: "미국 소비자 물가(지난달분). 예상보다 높게 나오면 '금리를 늦게 내리겠다'는 걱정에 주가가 크게 흔들리기 쉬워요.",
  jobs: "미국 일자리 수·실업률(지난달분). 너무 좋으면 금리 걱정, 너무 나쁘면 경기 걱정 — 어느 쪽이든 크게 움직일 수 있어요.",
  pce: "연준이 물가 목표(2%)로 직접 보는 지표(지난달분). CPI가 먼저 나와서 보통 반응은 CPI보다 작아요.",
  fomc: "미국 기준금리 결정. 성명과 의장 기자회견 뒤 크게 움직여요. '점도표'가 같이 나오는 회의는 위원들이 보는 앞으로의 금리 길이 공개돼 더 크게 흔들리기 쉬워요.",
};
const WD = ["일", "월", "화", "수", "목", "금", "토"];

// 일정 시각은 한국 시각 문자열('2026-12-10T22:30+09:00') 그대로 읽는다 — 보는 사람 기기 시간대와 무관하게
const evParts = (at) => {
  const [y, mo, d] = at.slice(0, 10).split("-").map(Number), h = Number(at.slice(11, 13)), mi = at.slice(14, 16);
  return { y, mo, d, h, mi, wd: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() };
};
const dayPart = (h) => (h < 6 ? "새벽" : h < 12 ? "아침" : h < 18 ? "낮" : "밤");
const kstDayNo = (ms) => Math.floor((ms + 9 * 3600e3) / 86400e3);   // 한국 날짜 번호

// '12/10(목) 밤 10:30'
function evWhen(at) {
  const p = evParts(at), h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  return `${p.mo}/${p.d}(${WD[p.wd]}) ${dayPart(p.h)} ${h12}:${p.mi}`;
}

// 지금(보는 사람 시계) 기준 남은 때: '오늘 밤', '내일 새벽', 'D-5' — 날짜는 한국 날짜로 센다
function evLeft(at, now = Date.now()) {
  const p = evParts(at), gap = kstDayNo(Date.UTC(p.y, p.mo - 1, p.d) - 9 * 3600e3) - kstDayNo(now);
  return gap === 0 ? `오늘 ${dayPart(p.h)}` : gap === 1 ? `내일 ${dayPart(p.h)}` : `D-${gap}`;
}

const evName = (e) => `${e.name}${e.ref ? ` <small>${e.ref}월분</small>` : ""}${e.kind === "fomc" && e.sep ? ` <small>· 점도표</small>` : ""}`;

// 아직 안 지난 일정 (발표 1시간 뒤까지는 '방금'으로 남김)
function upcomingEvents(days) {
  const ev = (state.data.temperature || {}).us_events || [], now = Date.now();
  return ev.filter((e) => { const t = new Date(e.at).getTime(); return t > now - 3600e3 && t < now + days * 86400e3; });
}

// 오늘 한눈에 한 줄: 7일 안 발표 (없으면 다음 하나)
function eventRow() {
  if (state.data.base_date !== state.latest) return null;
  let list = upcomingEvents(7), far = false;
  if (!list.length) { list = upcomingEvents(90).slice(0, 1); far = true; }
  if (!list.length) return null;
  const items = list.slice(0, 4).map((e) => {
    const left = evLeft(e.at), soon = /^오늘|^내일/.test(left);
    return `<span class="ev${soon ? " soon" : ""}"><b>${left}</b> ${evName(e)} <small>${evWhen(e.at)}</small></span>`;
  }).join("");
  return ["미국 발표 일정", `<span class="evs">${items}</span>${far ? " <small>(7일 안엔 없음)</small>" : ""}${infoBtn("usev")}${infoBox("usev")}`];
}

// 아침 요약 경고: 앞으로 24시간 안 발표
function eventWarn() {
  const list = upcomingEvents(1);
  if (!list.length) return "";
  return `<p class="evwarn">⚠ ${list.map((e) => `<b>${evLeft(e.at)} ${evWhen(e.at).split(" ").pop()}</b> ${evName(e)}`).join(" · ")} 발표 — 결과에 따라 다음 장이 크게 흔들릴 수 있어요.</p>`;
}

// 작은 추이 그림: 값 선 + 기준선(물가 목표 2%, 금리차 0) + 위아래 눈금
function macroChart(x, ref, unit) {
  const v = x.spark, n = v.length;
  if (n < 2) return "";
  const w = 200, h = 64;
  let lo = Math.min(...v, ref ?? Infinity), hi = Math.max(...v, ref ?? -Infinity);
  if (hi - lo < 0.5) { const c = (hi + lo) / 2; lo = c - 0.25; hi = c + 0.25; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const y = (val) => h - ((val - lo) / (hi - lo)) * h;
  const pts = v.map((val, i) => `${((i / (n - 1)) * w).toFixed(1)},${y(val).toFixed(1)}`).join(" ");
  const refLine = ref == null ? "" : `<line x1="0" x2="${w}" y1="${y(ref).toFixed(1)}" y2="${y(ref).toFixed(1)}" stroke="var(--sub)" stroke-width="1" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>`;
  const svg = `<div class="mch"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="추이">${refLine}<polyline points="${pts}" fill="none" stroke="var(--text)" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>` +
    `<div class="ylab"><span class="hi">${num(hi, 1)}</span><span class="lo">${num(lo, 1)}</span></div></div>`;
  const lab = (d) => `${d.slice(2, 4)}.${d.slice(5, 7)}${x.kind === "rate" ? `.${d.slice(8, 10)}` : ""}`;
  return tipWrap(svg, x.dates.map(lab), [["값", v, unit]]) +
    `<div class="barlab"><span style="text-align:left">${lab(x.dates[0])}</span><span style="text-align:right">${lab(x.dates[n - 1])}</span></div>`;
}

const MACRO_VIEW = [
  // key, 짧은 이름, 기준선, 기준선 뜻, 해석
  ["fed", "기준금리 (상단)", null, "", (x) => (x.chg_1y < 0 ? "1년 동안 내렸어요 (돈 풀기 쪽)" : x.chg_1y > 0 ? "1년 동안 올렸어요 (돈 조이기 쪽)" : "1년 동안 그대로")],
  ["us2y", "국채 2년", null, "", (x) => "앞으로 1~2년 기준금리를 시장이 어떻게 보는지 가장 잘 비춰요"],
  ["us10y", "국채 10년", null, "", (x) => (x.chg_1m > 0.2 ? "한 달 새 빠르게 오름 — 성장주에 부담" : x.chg_1m < -0.2 ? "한 달 새 빠르게 내림" : "한 달 새 큰 변화 없음")],
  ["spread", "10년 − 2년 금리차", 0, "점선 = 0", (x) => (x.value < 0 ? "마이너스(역전) — 시장이 경기 둔화를 걱정할 때 나오는 모양" : "플러스 — 보통 모양")],
  ["cpi", "CPI 물가 상승률", 2, "점선 = 목표 2%", (x) => `목표 2%보다 ${x.value > 2 ? "높아요" : "낮아요"} · 지난달보다 ${x.chg_1m > 0 ? "올랐어요" : x.chg_1m < 0 ? "내렸어요" : "같아요"}`],
  ["core_cpi", "근원 CPI", 2, "점선 = 목표 2%", (x) => `목표 2%보다 ${x.value > 2 ? "높아요" : "낮아요"} · 지난달보다 ${x.chg_1m > 0 ? "올랐어요" : x.chg_1m < 0 ? "내렸어요" : "같아요"}`],
  ["core_pce", "근원 PCE", 2, "점선 = 목표 2%", (x) => `연준 목표 2%보다 ${x.value > 2 ? "높아요" : "낮아요"}`],
  ["unrate", "실업률", null, "", (x) => (x.chg_1y > 0.3 ? "1년 새 눈에 띄게 오름 — 경기 식는 신호일 수 있음" : "1년 새 큰 변화 없음")],
  // 한국 (한국은행 ECOS)
  ["kr_base", "한국 기준금리", null, "", (x) => (x.chg_1y < 0 ? "1년 동안 내렸어요" : x.chg_1y > 0 ? "1년 동안 올렸어요" : "1년 동안 그대로")],
  ["kr3y", "국고채 3년", null, "", (x) => "앞으로 1~3년 한국 금리를 시장이 어떻게 보는지 비춰요"],
  ["kr10y", "국고채 10년", null, "", (x) => (x.chg_1m > 0.2 ? "한 달 새 빠르게 오름" : x.chg_1m < -0.2 ? "한 달 새 빠르게 내림" : "한 달 새 큰 변화 없음")],
  ["kr_cpi", "한국 CPI 물가 상승률", 2, "점선 = 한국은행 목표 2%", (x) => `목표 2%보다 ${x.value > 2 ? "높아요" : "낮아요"} · 지난달보다 ${x.chg_1m > 0 ? "올랐어요" : x.chg_1m < 0 ? "내렸어요" : "같아요"}`],
];

// 지표마다 '무엇인가 · 시장이 받아들이는 상징 · 오를 때/내릴 때 주식에는' (원래 뜻 — 지금 값이 그렇다는 뜻 아님)
const MACRO_DESC = {
  fed: ["미국 중앙은행(연준)이 정하는 정책 금리. 전 세계 돈값의 출발점이에요.",
    "돈을 풀까(인하) 조일까(인상)를 보여 주는 가장 직접적인 신호. '금리 인하 사이클'은 보통 주식에 우호적인 환경으로 받아들여져요.",
    "올리면: 빚 내서 투자하기 비싸지고 미래 이익의 현재 가치가 줄어 성장주부터 부담", "내리면: 돈이 풀려 주식에 우호적 — 다만 경기가 나빠서 급히 내리는 거면 오히려 하락 신호일 수 있음"],
  us2y: ["미국 정부가 2년 동안 돈을 빌리는 금리. 시장이 앞으로 1~2년 기준금리를 어떻게 볼지 가장 민감하게 비춰요.",
    "'시장이 예상하는 연준의 다음 행동'. 기준금리보다 먼저 움직여서, 기준금리보다 많이 낮으면 시장이 인하를 기대한다는 뜻이에요.",
    "오르면: 금리를 생각보다 늦게·덜 내릴 거라는 쪽", "내리면: 금리 인하 기대가 커지는 쪽"],
  us10y: ["미국 정부가 10년 동안 돈을 빌리는 금리. 집 대출·회사채 등 전 세계 장기 금리의 기준이에요.",
    "'주식의 경쟁 상대'. 위험 없이 10년 동안 이만큼 받을 수 있으니, 이게 높을수록 주식(특히 먼 미래 이익을 보고 사는 성장주)의 매력이 줄어요.",
    "빠르게 오르면: 주가, 특히 성장주·기술주에 부담 (한국 반도체·2차전지도 영향)", "내리면: 성장주에 숨통 — 다만 경기 걱정 때문에 내리는 거면 다른 이야기"],
  spread: ["10년 금리에서 2년 금리를 뺀 값. 보통은 오래 빌릴수록 이자가 높아서 플러스예요.",
    "'경기 침체 경보'로 유명한 지표. 마이너스(역전)는 시장이 '앞으로 경기가 나빠져 금리를 내릴 것'이라고 본다는 뜻이고, 과거 미국 침체 전에 자주 나왔어요. 다만 역전 뒤 실제 침체까지 1~2년 걸리거나 오지 않은 적도 있어요.",
    "마이너스에서 플러스로 돌아설 때: 오히려 침체가 가까워졌다는 신호로 보는 사람도 많음(역사적으로 침체 직전에 역전이 풀리곤 했음)", "더 깊은 마이너스: 경기 둔화 걱정이 커지는 쪽"],
  cpi: ["미국 소비자가 사는 물건·서비스 값이 1년 전보다 몇 % 올랐는지. 매달 발표돼 시장을 가장 크게 흔드는 지표 중 하나예요.",
    "'금리를 내릴 수 있나'를 가르는 숫자. 연준 목표는 2%. 목표보다 높게 버티면 금리 인하가 늦어진다는 뜻으로 받아들여져요.",
    "예상보다 높게 나오면: 금리 인하가 늦어질 걱정 → 주가 하락·달러 강세가 흔함", "낮게 나오면: 금리 인하 기대 → 주가에 우호적"],
  core_cpi: ["CPI에서 값이 크게 출렁이는 식료품·에너지를 뺀 물가. '진짜 바닥에 깔린 물가 흐름'을 봐요.",
    "연준과 시장이 실제로 더 무게를 두는 쪽. 기름값 때문에 CPI가 내려도 근원이 안 내리면 '아직 멀었다'로 받아들여요.",
    "높게 버티면: 금리 인하가 늦어질 근거", "꾸준히 내려오면: 금리 인하 여지"],
  core_pce: ["개인이 실제로 쓴 돈 기준으로 잰 물가(식료품·에너지 뺌). 연준이 공식 목표(2%)로 삼는 지표예요.",
    "'연준의 성적표'. CPI가 먼저 나와 보통 반응은 작지만, 연준이 금리를 정할 때 직접 보는 숫자예요.",
    "2%보다 높으면: 연준이 금리를 서둘러 내리기 어려움", "2% 가까이 오면: '목표 달성' → 금리 인하 명분"],
  unrate: ["일하고 싶은 사람 중 일자리를 못 구한 사람의 비율.",
    "'경기가 식고 있나'의 대표 신호. 천천히 움직이다가 한번 오르기 시작하면 빠르게 오르는 경우가 많아서, 몇 달 새 0.5%p쯤 오르면 침체 경보로 보는 사람이 많아요(삼 법칙).",
    "빠르게 오르면: 경기 침체 걱정 → 금리는 내려가도 주가엔 부담일 수 있음", "낮게 유지되면: 경기 튼튼 — 다만 너무 뜨거우면 물가·금리 걱정"],
  kr_base: ["한국은행이 정하는 정책 금리.",
    "한국 돈값의 출발점. 미국 기준금리와의 차이(한미 금리차)가 환율과 외국인 자금 흐름을 움직이는 중요한 변수예요.",
    "올리면: 대출 부담 늘고 내수·부동산에 부담", "내리면: 돈이 풀려 주식에 우호적 — 다만 미국보다 너무 낮아지면 원화 약세 압력"],
  kr3y: ["한국 정부가 3년 동안 돈을 빌리는 금리. 한국 시장이 앞으로 1~3년 기준금리를 어떻게 보는지 비춰요.",
    "'한국은행의 다음 행동에 대한 시장 예상'. 기준금리보다 많이 낮으면 인하를 기대한다는 뜻이에요.",
    "오르면: 인하 기대가 줄어드는 쪽", "내리면: 인하 기대가 커지는 쪽"],
  kr10y: ["한국 정부가 10년 동안 돈을 빌리는 금리. 미국 10년 금리를 크게 따라가요.",
    "한국 장기 돈값. 주식과 견주는 '위험 없는 수익'이라 높을수록 주식 매력이 줄어요.",
    "빠르게 오르면: 성장주에 부담", "내리면: 성장주에 숨통"],
  kr_cpi: ["한국 소비자 물가가 1년 전보다 몇 % 올랐는지. 한국은행 목표도 2%예요.",
    "'한국은행이 금리를 내릴 수 있나'를 가르는 숫자.",
    "목표보다 높게 버티면: 금리 인하가 늦어짐", "목표 근처면: 금리 인하 여지"],
};

// 지금 판 한 줄 읽기 (숫자 대신 말로)
function macroDesc(k) {
  const d = MACRO_DESC[k];
  if (!d) return "";
  return `<details class="mdesc"${state.expAll ? " open" : ""}><summary>📖 뜻·상징</summary><div class="exp"><p><b>무엇</b> ${esc(d[0])}</p><p><b>상징</b> ${esc(d[1])}</p><p><b>▲</b> ${esc(d[2])}</p><p><b>▼</b> ${esc(d[3])}</p></div></details>`;
}

function macroRead(mc) {
  const out = [];
  const pce = mc.core_pce || mc.core_cpi;
  if (pce) out.push(pce.value > 2.5 ? "미국 물가가 목표(2%)보다 아직 높아 금리를 빨리 내리기 어려운 판" : pce.value > 2 ? "미국 물가가 목표(2%) 가까이 내려온 판" : "미국 물가가 목표(2%) 아래");
  if (mc.fed && mc.fed.chg_1y != null) out.push(mc.fed.chg_1y < 0 ? "연준은 1년 동안 금리를 내리는 중" : mc.fed.chg_1y > 0 ? "연준은 1년 동안 금리를 올리는 중" : "연준 금리는 1년째 그대로");
  if (mc.spread) out.push(mc.spread.value < 0 ? "장단기 금리 역전(경기 둔화 걱정 모양)" : "장단기 금리차는 플러스(보통 모양)");
  if (mc.unrate && mc.unrate.chg_1y != null && mc.unrate.chg_1y >= 0.5) out.push("실업률이 1년 새 눈에 띄게 오름(경기 식는 신호일 수 있음)");
  return out;
}

function macroTile(t) {
  const mc = t.macro;
  if (!mc) return "";
  const cell = ([k, name, ref, refTxt, read]) => {
    const x = mc[k], isRate = x.kind === "rate";
    const asof = isRate ? x.date.slice(5).replace("-", "/") : `${Number(x.date.slice(5, 7))}월분`;
    const c1 = x.chg_1m == null ? "" : `${isRate ? "1달" : "지난달"} ${signed(x.chg_1m, 2, "%p")}`;
    const cy = x.chg_1y == null ? "" : ` · 1년 ${signed(x.chg_1y, 2, "%p")}`;
    return `<div class="mac"><div class="mh"><b>${name}</b> <small>${asof}</small></div><div class="mv">${num(x.value, 2)}%</div>` +
      `<div class="s">${c1}${cy}${refTxt ? ` · ${refTxt}` : ""}</div>${macroChart(x, ref, "%")}<p class="interp">${esc(read(x))}</p>${macroDesc(k)}</div>`;
  };
  const us = MACRO_VIEW.filter(([k]) => mc[k] && !k.startsWith("kr")).map(cell).join("");
  const kr = MACRO_VIEW.filter(([k]) => mc[k] && k.startsWith("kr")).map(cell).join("");
  // 한미 금리차: 한국 기준금리 − 미국 기준금리(상단)
  const gap = mc.kr_base && mc.fed ? mc.kr_base.value - mc.fed.value : null;
  const gapLine = gap == null ? "" : `<div class="krus"><p><b>한미 금리차</b> 한국 ${num(mc.kr_base.value, 2)}% − 미국 ${num(mc.fed.value, 2)}% = <b class="${cls(gap)}">${signed(gap, 2, "%p")}</b></p>` +
    `<p class="interp">${gap < 0 ? "한국 금리가 미국보다 낮아요(역전)" : gap > 0 ? "한국 금리가 미국보다 높아요" : "두 나라 금리가 같아요"}</p>` +
    `<details class="mdesc"><summary>📖 뜻·상징</summary><div class="exp"><p><b>무엇</b> 두 나라 기준금리의 차이.</p><p><b>상징</b> 돈은 이자를 더 주는 곳으로 가려는 성질이 있어서, 한국 금리가 미국보다 많이 낮을수록 달러로 바꿔 나가려는 힘(원화 약세)이 커진다고 봐요. 원화가 약해지면 외국인이 한국 주식을 파는 경우가 많아 국내 증시에 부담 요인으로 꼽혀요.</p><p><b>주의</b> 금리차만으로 환율이 정해지진 않아요(무역·경기·위험 회피 심리도 큼). 차이가 커져도 원화가 버틴 때도 많아요.</p></div></details></div>`;
  const read = macroRead(mc);
  const readBox = read.length ? `<div class="mread"><b>지금 판 읽기</b><ul>${read.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></div>` : "";
  const cells = readBox + (us ? `<h4 class="sub">미국</h4><div class="macgrid">${us}</div>` : "") + (kr ? `<h4 class="sub">한국</h4>${gapLine}<div class="macgrid">${kr}</div>` : "");
  const ev = upcomingEvents(60);
  const evList = ev.length ? `<h4 class="sub">앞으로 60일 미국 발표 <small>한국 시각</small></h4><ul class="evlist">${ev.map((e) =>
    `<li><span class="when">${evWhen(e.at)} <small>${evLeft(e.at)}</small></span><span class="what">${evName(e)}</span><details><summary>왜 중요?</summary><p class="exp">${esc(EV_DESC[e.kind])}</p></details></li>`).join("")}</ul>` : "";
  return `<div class="tile wide"><div class="l">금리·물가 추이 (미국·한국) ${infoBtn("macro")}</div>${infoBox("macro")}${cells}${evList}` +
    `<p class="hint">금리는 최근 2년(주 1회), 물가·실업률은 최근 3년(월별). 보여 주기만 하고 온도 점수에는 넣지 않아요. 출처 FRED·연준·한국은행 ECOS.</p></div>`;
}

// 내 지표 (트레이딩뷰 Pine 스크립트를 옮김): 코스피 종가 + EMA 9·21, BUY/SELL 신호, 지금 상태, 여러 종목에서 따라 했을 때 실제 성적
const tvLab = (d) => d.length > 8 ? `${ymd(d)} ${d.slice(8)}시` : ymd(d);
const TV_TF = { d: "일봉", w: "주봉", h4: "4시간봉" };
let tvTf = "d";   // 기준은 일봉 (열 때마다 일봉으로 시작)
document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tvtf]");
  if (!b) return;
  tvTf = b.dataset.tvtf;
  renderTv();
});
function tvChart(c) {
  const n = c.close.length;
  if (n < 2) return "";
  const w = 320, h = 150, pad = 14;
  const vals = [...c.close, ...c.ema_f, ...c.ema_s].filter((v) => v != null);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const x = (i) => (i / (n - 1)) * w, y = (v) => pad + (1 - (v - lo) / (hi - lo || 1)) * (h - 2 * pad);
  const path = (arr) => arr.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const idx = (d) => c.dates.indexOf(d);
  // 선은 칸 너비에 맞춰 늘리고(preserveAspectRatio none), ▲▼·글자는 찌그러지지 않게 위에 따로 얹는다
  const mk = (d, buy) => {
    const i = idx(d);
    if (i < 0) return "";
    const l = Math.min(97, Math.max(3, (x(i) / w) * 100)), t = (y(c.close[i]) / h) * 100;
    return `<span class="tvmk ${buy ? "buy" : "sell"}" style="left:${l.toFixed(2)}%;top:${t.toFixed(1)}%">${buy ? "▲<b>BUY</b>" : "<b>SELL</b>▼"}</span>`;
  };
  const svg = `<div class="tvwrap"><svg class="tvchart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="코스피와 EMA 9·21, 매수·매도 신호">
    <path d="${path(c.close)}" fill="none" stroke="var(--sub)" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
    <path d="${path(c.ema_f)}" fill="none" stroke="#f59e0b" stroke-width="1.6" vector-effect="non-scaling-stroke"/>
    <path d="${path(c.ema_s)}" fill="none" stroke="#3b82f6" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>
    ${c.buy.map((d) => mk(d, true)).join("")}${c.sell.map((d) => mk(d, false)).join("")}</div>`;
  return tipWrap(svg, c.dates.map(tvLab), [["코스피", c.close, ""], ["EMA 9", c.ema_f, ""], ["EMA 21", c.ema_s, ""]]) +
    `<div class="legend"><span><i style="background:var(--sub)"></i>코스피</span><span><i style="background:#f59e0b"></i>EMA ${c.rules.fast}</span><span><i style="background:#3b82f6"></i>EMA ${c.rules.slow}</span><span style="color:var(--up)">▲ BUY</span><span style="color:var(--down)">▼ SELL</span></div>
    <div class="barlab"><span style="text-align:left">${tvLab(c.dates[0])}</span><span style="text-align:right">${tvLab(c.dates[n - 1])}</span></div>`;
}
function renderTv() {
  const el = $("#tv-body");
  if (!el) return;
  const t = state.data.temperature || {}, k = t.tv_check;
  const tfs = t.tv_tf || (t.tv ? { d: t.tv } : {});
  if (!tfs[tvTf]) tvTf = tfs.d ? "d" : Object.keys(tfs)[0];
  const c = tfs[tvTf];
  if (!c) {   // 지표를 넣기 전 날짜 기록: 자리만 보여 줌
    el.innerHTML = `<h3 class="fit-h">내 지표 — EMA 9·21 + RSI 14 + MACD</h3><div class="empty">이 날짜 기록엔 아직 없어요. 지표를 넣은 뒤 저녁 수집부터 나와요 (가장 최근 날짜를 보세요).</div>`;
    return;
  }
  const seg = Object.keys(tfs).length > 1 ? `<div class="seg" role="tablist">${["h4", "d", "w"].filter((f) => tfs[f]).map((f) => `<button type="button" data-tvtf="${f}" aria-selected="${f === tvTf}">${TV_TF[f]}</button>`).join("")}</div>` : "";
  const tfNote = { d: "하루 마감 가격 기준 (최근 1년)", w: "그 주 마지막 거래일 마감 가격 기준 (최근 2년)", h4: "09~13시·13~15:30 두 봉, 최근 약 4달 (야후 시간봉을 묶음, 마감 뒤 하루 한 번 갱신)" }[tvTf];
  const nw = c.now, last = nw.last;
  const state1 = `EMA ${c.rules.fast}가 ${c.rules.slow} ${nw.ema_up ? "위" : "아래"} · RSI ${num(nw.rsi, 0)} (${nw.rsi > 50 ? "50 위" : "50 아래"}) · MACD가 신호선 ${nw.macd_up ? "위" : "아래"}`;
  const sigs = [...c.buy.map((d) => [d, 1]), ...c.sell.map((d) => [d, 0])].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const sigList = sigs.length ? `<div class="s">보이는 기간 신호 ${sigs.length}번: ${sigs.map(([d, b]) => `<span class="${b ? "up" : "down"}">${b ? "▲" : "▼"}${tvLab(d).slice(2)}</span>`).join(" · ")}</div>
    <p class="hint">원리: 9일·21일 평균이 서로 엇갈리는 날에만 신호가 나요. 한쪽으로 쭉 가는 장(크게 오르거나 크게 빠질 때)엔 엇갈림이 없어 신호가 드물고, 오르내림이 잦은 장에서 몰려 나와요.</p>` : "";
  const lastTxt = last ? `마지막 신호: <b class="${last.kind === "buy" ? "up" : "down"}">${last.kind === "buy" ? "BUY" : "SELL"}</b> (${tvLab(last.date).slice(5)})` : "보이는 기간 안에 신호 없음";
  let check = "";
  if (k) {
    const b = k.base || {};
    check = `<h3 class="sub">이 지표를 실제로 따라 했다면 (일봉) <small>${ymd(k.from).slice(2)}~${ymd(k.to).slice(2)}, 시총 500억 이상 종목</small>${infoBtn("tv_check")}</h3>${infoBox("tv_check")}
      ${take(`BUY 신호 ${num(k.n)}번을 따라 샀다면 100번 중 ${num(k.win)}번 이익이었어요 (지표 이름의 '80%'와 비교). 아무 날이나 사서 들고 있었을 때는 100번 중 ${num(b.win)}번.` + (k.n < 30 ? " 아직 30번이 안 돼 운일 수 있어요." : ""))}
      <div class="tile wide"><div class="chart-cap">이익 낸 횟수 (100번 중)</div>
      ${colBars([{ label: "아무 날이나 사기", sub: `${num(b.n)}번 · 10일 들고 있기`, bars: [{ v: b.win, base: true }] }, { label: "BUY 신호 따라 사기", sub: `${num(k.n)}번 · 보통 ${num(k.hold, 0)}일 들고 있음`, bars: [{ v: k.win }] }, { label: "지표 이름의 주장", sub: "검증된 숫자 아님", bars: [{ v: 80, base: true }] }], { unit: "번", count: true, vs: "100번 중 몇 번 이익" })}
      <div class="chart-cap">${kindTag(false)}한 번 거래의 평균 주가 변화 (비용 뺌)</div>
      ${colBars([{ label: "아무 날이나 사기", bars: [{ v: b.avg, base: true }] }, { label: "BUY 신호 따라 사기", sub: `나쁜 10% 평균 ${signed(k.low10, 1, "%")}`, bars: [{ v: k.avg }] }], { vs: "주가가 오른(내린) %" })}</div>
      <p class="hint">BUY 다음 날 마감 가격에 사서, SELL 신호가 나온 다음 날 마감 가격에 판다고 계산했어요 (SELL이 ${c.rules.hold_max}영업일 안에 안 나오면 그날 팖). 수수료·세금 ${num(k.cost, 1)}% 뺌, 보유 중 권리락·분할로 가격이 끊긴 거래는 뺐어요.</p>`;
  }
  el.innerHTML = `<h3 class="fit-h">내 지표 — EMA ${c.rules.fast}·${c.rules.slow} + RSI ${c.rules.rsi} + MACD ${infoBtn("tv")}</h3>${infoBox("tv")}
    ${seg}<div class="tile wide"><div class="chart-cap">코스피 ${TV_TF[tvTf]} · ${tfNote}</div>${tvChart(c)}${sigList}<p class="interp">${state1}<br>${lastTxt}</p></div>${check}`;
}

// 외국인 코스피200 선물: 금액(억 원)이 먼저, 계약 수는 보조. 최근 20일 일별 막대 + 누적선
const sEok = (v) => (v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${eokText(Math.abs(v))}`);
const sCt = (v) => (v == null ? "" : `${v > 0 ? "+" : ""}${num(v)}계약`);

function futuresTile(f) {
  const b = state.data.base_date, baseIso = `${b.slice(0, 4)}-${b.slice(4, 6)}-${b.slice(6)}`;
  const asof = f.date && f.date !== baseIso ? ` <span class="asof">${f.date.slice(5)} 기준</span>` : "";
  if (!f.daily) {  // 예전 기록: 계약 수만 있음
    return tile("외국인 선물 순매수", `<span class="${cls(f.today)}">${sCt(f.today)}</span>`, `5일 ${sCt(f.d5)} · 20일 ${sCt(f.d20)}`, f.cum20, { key: "futures", date: f.date });
  }
  const d = f.daily, n = d.length, w = 300, h = 90, mid = h / 2;
  const maxBar = Math.max(1, ...d.map((x) => Math.abs(x.foreign_eok || 0)));
  const bw = w / n - 2;
  const bars = d.map((x, i) => {
    const v = x.foreign_eok || 0, bh = (Math.abs(v) / maxBar) * (mid - 4);
    return `<rect x="${(i * w / n + 1).toFixed(1)}" y="${(v >= 0 ? mid - bh : mid).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, bh).toFixed(1)}" fill="var(--${v >= 0 ? "up" : "down"})" opacity="${i === n - 1 ? 1 : 0.55}"><title>${ymd(x.date)} ${sEok(v)} (${sCt(x.foreign)})</title></rect>`;
  }).join("");
  let acc = 0;
  const cum = d.map((x) => (acc += x.foreign_eok || 0));
  const cmin = Math.min(0, ...cum), cmax = Math.max(0, ...cum), cy = (v) => h - 4 - ((v - cmin) / (cmax - cmin || 1)) * (h - 8);
  const line = `<polyline points="${cum.map((v, i) => `${((i + 0.5) * w / n).toFixed(1)},${cy(v).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--text)" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
  const chart = tipWrap(`<svg class="futchart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="최근 ${n}일 외국인 선물 순매수">` +
    `<line x1="0" x2="${w}" y1="${mid}" y2="${mid}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>${bars}${line}</svg>`,
    d.map((x) => ymd(x.date)), [["그날", d.map((x) => x.foreign_eok), "억"], ["20일 누적", cum, "억"]], true) +
    `<div class="legend"><span><i style="background:var(--up)"></i>순매수</span><span><i style="background:var(--down)"></i>순매도</span><span><i style="background:var(--text)"></i>20일 누적</span><span class="rng">누적 ${sEok(f.d20_eok)}</span></div>` +
    `<div class="barlab"><span style="text-align:left">${ymd(d[0].date)}</span><span style="text-align:right">${ymd(d[n - 1].date)}</span></div>`;
  const streak = f.streak ? `${f.streak > 0 ? "순매수" : "순매도"} ${Math.abs(f.streak)}일째` : "";
  const who = [["외국인", f.today_eok, f.today], ["기관", f.inst_today_eok, f.inst_today], ["개인", f.retail_today_eok, f.retail_today]]
    .map(([k, e, c]) => `<td class="${cls(e)}">${sEok(e)}<small>${sCt(c)}</small></td>`).join("");
  const line1 = interpret("futures", state.data.temperature);
  return `<div class="tile wide fut"><div class="l">외국인 코스피200 선물 순매수 ${infoBtn("futures")}${asof}</div>
    <div class="futhead"><div class="v ${cls(f.today_eok)}">${sEok(f.today_eok)}</div><div class="s">${sCt(f.today)}${streak ? ` · ${streak}` : ""}</div></div>
    <div class="nums">
      <div><small>최근 5일</small><b class="${cls(f.d5_eok)}">${sEok(f.d5_eok)}</b><small>${sCt(f.d5)}</small></div>
      <div><small>최근 20일</small><b class="${cls(f.d20_eok)}">${sEok(f.d20_eok)}</b><small>${sCt(f.d20)}</small></div>
      <div><small>20일 중 순매수일</small><b>${f.up_days20}일</b><small>/ ${f.days20}일</small></div>
    </div>
    ${chart}
    <table class="flowtbl futwho"><thead><tr><th>오늘</th><th>외국인</th><th>기관</th><th>개인</th></tr></thead><tbody><tr><td>순매수</td>${who}</tr></tbody></table>
    ${line1 ? `<div class="why">${esc(line1)}</div>` : ""}${infoBox("futures")}</div>`;
}

// 억 원 → "1.23조" / "456억"
const eokText = (v) => (v == null ? "–" : Math.abs(v) >= 10000 ? `${num(v / 10000, 2)}조` : `${num(v)}억`);

// '1년 중 76% 위치' 대신 말로: 지난 1년 값들 사이에서 어디쯤인지
const pctWord = (p) => (p == null ? "" : p >= 90 ? "1년 중 가장 높은 쪽" : p >= 70 ? "1년 중 높은 편" : p > 30 ? "1년 중 보통" : p > 10 ? "1년 중 낮은 편" : "1년 중 가장 낮은 쪽");
const pctText = (p) => (p == null ? "" : ` · ${pctWord(p)}`);

function renderTemp() {
  const t = state.data.temperature;
  renderThermo();
  // 온도계가 있으면 공포 크기·자금시장은 온도계 지표와 겹치므로 뺀다
  $("#summary").innerHTML = (t.summary || []).filter((s) => !(t.thermo && (s.key === "fear" || s.key === "credit"))).map((s) => {
    const line = SUM_LINE[s.key] && SUM_LINE[s.key][s.level];
    const viz = s.key === "selling" && t.breadth ? highLowChart(t.breadth) : "";
    return `<div class="sum ${s.tone}"><div class="row"><span class="t">${esc(s.title)} ${infoBtn(s.key)}</span><span class="lv">${esc(s.level)}</span></div><p>${esc(s.text)}</p>${viz}` +
      `${line ? `<div class="why">${esc(line)}</div>` : ""}${infoBox(s.key)}</div>`;
  }).join("") || `<div class="empty">시장 온도 데이터를 받지 못했습니다</div>`;

  const tiles = [];
  const ix = t.index || {};
  for (const [k, name] of [["kospi", "코스피"], ["kosdaq", "코스닥"]]) {
    const x = ix[k];
    if (x) tiles.push(tile(name, num(x.close, 2), `<span class="${cls(x.change)}">${signed(x.change, 2, "%")}</span> · 20일 ${signed(x.change_20d, 1, "%")}`, x.spark, { key: k }));
  }
  if (t.futures) tiles.push(futuresTile(t.futures));  // 한국 장세를 먼저 보여 주는 지표라 지수 바로 다음에

  if (t.vix) tiles.push(tile("미국 VIX (공포지수)", num(t.vix.value, 1), `5일 ${signed(t.vix.change, 1)}${pctText(t.vix.pct_1y)}`, t.vix.spark, { key: "vix", date: t.vix.date }));
  if (t.korea_vol) tiles.push(tile("국내 변동성 <small>(VKOSPI 대체)</small>", num(t.korea_vol.value, 1) + "%", `코스피200 20일 실제 변동성${pctText(t.korea_vol.pct_1y)}`, t.korea_vol.spark, { key: "korea_vol", date: t.korea_vol.date }));
  if (t.fear_greed) {
    const fg = t.fear_greed;
    const kr = { "extreme fear": "극단적 공포", fear: "공포", neutral: "중립", greed: "탐욕", "extreme greed": "극단적 탐욕" }[fg.rating] || fg.rating;
    tiles.push(tile("CNN 공포·탐욕", `${num(fg.score)} <small style="font-size:13px;font-weight:500">${esc(kr)}</small>`,
      `전일 ${num(fg.prev)} · 1주 전 ${num(fg.week_ago)} · 1달 전 ${num(fg.month_ago)}${fg.year_ago != null ? ` · 1년 전 ${num(fg.year_ago)}` : ""}`, fg.spark, { key: "cnn", date: fg.date }));
  }
  if (t.hy_spread) tiles.push(tile("미국 하이일드 스프레드", num(t.hy_spread.value, 2) + "%p", `20일 ${signed(t.hy_spread.change, 2, "%p")}${pctText(t.hy_spread.pct_1y)}`, t.hy_spread.spark, { key: "credit", date: t.hy_spread.date }));
  if (t.usdkrw) tiles.push(tile("원/달러 환율", num(t.usdkrw.value, 1) + "원", `5일 ${signed(t.usdkrw.change, 1)}${pctText(t.usdkrw.pct_1y)}`, t.usdkrw.spark, { key: "usdkrw", date: t.usdkrw.date }));
  if (t.us10y) tiles.push(tile("미국 10년 국채금리", num(t.us10y.value, 2) + "%", `5일 ${signed(t.us10y.change, 2, "%p")}${pctText(t.us10y.pct_1y)}`, t.us10y.spark, { key: "us10y", date: t.us10y.date }));
  if (t.breadth) {
    const b = t.breadth;
    const bm = b.by_market || {};
    const ud = [["KOSPI", "코스피"], ["KOSDAQ", "코스닥"]].filter(([m]) => bm[m]).map(([m, name]) => [name, bm[m]]);
    if (ud.length) {
      ud.push(["합계", b]);
      const rows = ud.map(([name, x]) => `<tr><td>${name}</td><td class="up">${num(x.up)}</td><td class="down">${num(x.down)}</td></tr>`).join("");
      tiles.push(tile("오르고 내린 종목", `<table class="flowtbl udtbl"><thead><tr><th></th><th>상승</th><th>하락</th></tr></thead><tbody>${rows}</tbody></table>`, "보통주 기준", null, { key: "updown" }));
    } else {
      tiles.push(tile("오르고 내린 종목", `<span class="up">${num(b.up)}</span> / <span class="down">${num(b.down)}</span>`, "상승 / 하락 (보통주)", null, { key: "updown" }));
    }
    if (t.ma200 && t.ma200.markets) tiles.push(ma200Tile(t.ma200));
    if (!(t.summary || []).some((s) => s.key === "selling")) tiles.push(tile("60일 신저가 종목", num(b.new_lows.at(-1)), `신고가 ${num(b.new_highs.at(-1))} · 최근 20일 추이`, b.new_lows, { key: "breadth" }));
  }
  if (t.flows) {
    const rows = [];
    for (const [m, name] of [["KOSPI", "코스피"], ["KOSDAQ", "코스닥"]]) {
      const f = t.flows[m];
      if (!f) continue;
      for (const [k, who] of [["foreign", "외국인"], ["inst", "기관"]]) {
        const x = f[k];
        if (x) rows.push(`<tr><td>${name} ${who}</td><td class="${cls(x.today)}">${sEok(x.today)}</td><td class="${cls(x.d5)}">${sEok(x.d5)}</td><td class="${cls(x.d20)}">${sEok(x.d20)}</td></tr>`);
      }
    }
    const kf = (t.flows.KOSPI || {}).foreign, ki = (t.flows.KOSPI || {}).inst;
    const say = (who, x) => `${who}은 ${x > 0 ? `${eokText(Math.abs(x))} 샀고` : `${eokText(Math.abs(x))} 팔았고`}`;
    const line = kf && ki ? `코스피에서 최근 20일 동안 ${say("외국인", kf.d20)} ${say("기관", ki.d20).replace(/고$/, "어요")}.` +
      (kf.d5 * kf.d20 < 0 ? ` 다만 최근 5일은 외국인이 ${kf.d5 > 0 ? "다시 사는" : "다시 파는"} 쪽이에요.` : "") : "";
    tiles.push(`<div class="tile wide"><div class="l">시장 전체 순매수 ${infoBtn("marketflows")}</div>${infoBox("marketflows")}<table class="flowtbl"><thead><tr><th></th><th>오늘</th><th>5일</th><th>20일</th></tr></thead><tbody>${rows.join("")}</tbody></table>${line ? `<p class="interp">${line}</p>` : ""}</div>`);
  }
  const cb = t.credit_balance || {};
  if (cb.loan) {
    const l = cb.loan;
    const split = l.src === "naver" ? `출처 네이버 (시장별 나눔 없음)` : `코스피 ${eokText(l.kospi)} · 코스닥 ${eokText(l.kosdaq)}`;
    tiles.push(tile("신용융자 잔고 (빚투)", eokText(l.value), `${split}<br>5일 ${l.change == null ? "–" : (l.change > 0 ? "+" : "−") + eokText(Math.abs(l.change))}`, l.spark, { key: "loan", date: l.date }));
  }
  if (cb.forced) {
    const f = cb.forced;
    tiles.push(tile("반대매매 (강제 매도)", eokText(f.value), `미수금 ${eokText(f.unpaid)} 중 ${num(f.ratio, 1)}% · 20일 평균 ${eokText(f.avg20)}`, f.spark, { key: "forced", date: f.date }));
  }
  if (cb.loan && !cb.forced) tiles.push(tile("반대매매 (강제 매도)", `<span class="na">–</span>`, "이번 기준일엔 받지 못함 (금융투자협회 접속 안 됨)", null));
  if (!cb.loan && !cb.forced) tiles.push(tile("신용잔고·반대매매", `<span class="na">–</span>`, "이번 기준일엔 받지 못함", null));
  if (t.macro) tiles.push(macroTile(t));
  $("#tiles").innerHTML = tiles.join("");
}

/* ---------------- 종목 필터 ---------------- */

const TAB_HINT = {
  swing: "며칠~몇 주 들고 가는 후보. 최근 3일 안에 소식(기사·공시)이 있고, 큰손(기관·외국인)이 며칠째 사고 있으며, 주가가 오르는 흐름인 종목.",
  scalp: "하루~이틀 짧게 보는 후보. 오늘 소식이 나왔고, 평소보다 몇 배 많이 거래됐으며, 오늘 큰손(기관·외국인)도 산 종목.",
  value: "많이 떨어져서 1년 중 싼 편인데, 회사가 버는 돈(이익)은 크게 줄지 않은 종목. 회사 문제가 아니라 시장이 겁먹어서 싸진 건지 살펴볼 후보. 싼 종목은 관심을 못 받으면 오래 싼 채로 남으니, 카드 아래 '주목 신호'가 2개 이상인지 함께 보세요.",
};
const TAB_NAME = { swing: "스윙", scalp: "단타", value: "저평가", mgr: "운용사 매수" };

// 후보 위에 이 필터의 실제 성적을 먼저 보여 준다 (장 시작 전에 남긴 기록만, 비용 뺌)
function tabRecord(tab) {
  const x = state.score?.extra, st = x?.validation_ver === 2 && x.live_stats?.[tab];
  if (!st) return "";
  const rows = [1, 5, 20].filter((h) => st[h]?.n).map((h) => { const r = st[h]; return `<tr><th>${h}거래일 뒤</th><td>${num(r.n)}</td><td class="${cls(r.avg)}">${signed(r.avg, 1, "%")}</td><td>${num(r.win)}%</td><td class="${cls(r.excess)}">${r.excess == null ? "–" : signed(r.excess, 1, "%p")}</td></tr>`; });
  if (!rows.length) return "";
  const avg5 = st[5]?.avg;
  return `<section class="tabrec"><b>${TAB_NAME[tab]} 후보의 실제 성적</b><table><thead><tr><th></th><th>거래</th><th>평균</th><th>오른 비율</th><th>지수 대비</th></tr></thead><tbody>${rows.join("")}</tbody></table>
    <p class="hint">${avg5 < 0 ? "5거래일 평균이 손실입니다. " : ""}다음 날 시가에 사고 비용 0.2%를 뺀 값입니다. 2026.12.23 검증에서 시장 평균과의 차이는 우연과 구분되지 않았으니, 살 종목이 아니라 살펴볼 종목으로 보세요.</p></section>`;
}

function renderFilter() {
  const f = state.data.filter;
  $("#n-swing").textContent = f.swing_total;
  $("#n-scalp").textContent = f.scalp_total;
  $("#n-value").textContent = f.value_total ?? "–";
  renderWatch();
  renderOverlap();
  renderExcluded();
  document.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === state.tab));
  $("#tab-hint").textContent = TAB_HINT[state.tab];
  const list = f[state.tab] || [];
  const total = f[state.tab + "_total"] || 0;
  if (!list.length) {
    const why = state.tab === "value"
      ? (f.value_total == null ? "이 날짜는 저평가 필터가 생기기 전 기록입니다." : "많이 떨어지면서도 이익이 버틴 종목이 없었습니다.")
      : `기사 걸린 종목 ${f.news_count.matched_3d}개 중 0개`;
    $("#cards").innerHTML = tabRecord(state.tab) + changesBox() + `<div class="empty">이 날은 조건을 모두 통과한 종목이 없습니다.<br><small>${why}</small></div>`;
    return;
  }
  const more = total > list.length ? `<p class="hint">통과 ${total}개 중 점수 상위 ${list.length}개 (나머지도 기록엔 모두 남김)</p>` : "";
  $("#cards").innerHTML = tabRecord(state.tab) + changesBox() + list.map(card).join("") + more;
}

function bars(daily) {
  const max = Math.max(1, ...daily.map((d) => Math.abs(d.sum || 0)));
  const hasNeg = daily.some((d) => (d.sum || 0) < 0);
  // 음수가 있으면 가운데 기준선 위아래로, 없으면 전체 높이를 쓴다
  const cols = daily.map((d) => {
    const v = d.sum || 0, h = Math.max(3, (Math.abs(v) / max) * 100);
    const bar = `<i class="${v < 0 ? "neg" : ""}" style="height:${h}%;background:var(--${v >= 0 ? "up" : "down"})"></i>`;
    const inner = hasNeg
      ? `<div style="height:50%;display:flex;align-items:flex-end;width:100%">${v >= 0 ? bar : ""}</div><div style="height:50%;width:100%">${v < 0 ? bar : ""}</div>`
      : bar;
    return `<div title="${ymd(d.date)} ${signed(v, 0, "억")}">${inner}</div>`;
  }).join("");
  const labs = daily.map((d) => `<span>${d.date.slice(4, 6)}/${d.date.slice(6)}</span>`).join("");
  return tipWrap(`<div class="bars">${cols}</div>`, daily.map((d) => ymd(d.date)), [["기관+외국인", daily.map((d) => d.sum), "억"]], true) + `<div class="barlab">${labs}</div>`;
}

/* ---------------- 오늘 한눈에 (페이지 맨 위 요약) ---------------- */

// 시장 회복 확인 단계: 상태만 (예전 기록 파일의 '1/3만 사기' 같은 안내 문구는 쓰지 않음)
const SIG_STATE = ["회복 확인 전 — 투매가 아직 안 멈춤", "1단계 확인 — 투매가 잦아드는 중", "2단계까지 확인 — 큰손 돈이 다시 들어오기 시작", "3단계까지 확인 — 지수가 다시 오르는 흐름"];

function renderToday() {
  const d = state.data, t = d.temperature, rg = t.regime, th = t.thermo, f = d.filter;
  const rows = [], more = [];
  if (rg || th) {
    const miss = th && th.missing && th.missing.length ? ` <small>· 지표 ${th.parts.length}개로 계산 (빠짐: ${th.missing.map(esc).join(", ")})</small>` : "";
    rows.push(["시장 상태", `${rg ? `<b>${esc(rg.label)}</b> <small>코스피 20일 ${signed(rg.trend.chg20, 1, "%")}</small>` : ""}${th ? `${rg ? "<br>" : ""}온도 <b style="color:${THERMO_COLOR(th.score)}">${th.score}점 ${esc(th.label)}</b> <small>(0 몹시 겁먹음 ~ 100 과열, 보조 요약)</small>${miss}` : ""}`]);
  }
  const evr = eventRow();
  if (evr) rows.push(evr);
  const sg = t.signals, tn = t.transition;
  if (sg) rows.push(["시장 회복 확인", sg.applies ? `<b style="color:${SIG_COLOR[sg.level]}">${sg.level}/3단계</b> <small>${esc(SIG_STATE[sg.level])}</small>` : `<span class="na">상승 추세라 해당 없음</span>`]);
  // 어제와 달라진 후보 (전체 기록을 남기기 전 날짜는 연속일로 대신)
  const chg = f.changes;
  if (chg && ["swing", "scalp", "value"].some((g) => chg[g] && chg[g].prev_date)) {
    rows.push(["어제와 달라진 후보", ["swing", "scalp", "value"].filter((g) => chg[g] && chg[g].counts).map((g) => {
      const c = chg[g].counts;
      return `${TAB_NAME[g]} <b>새로 ${c.new}</b> · 빠짐 ${c.dropped}`;
    }).join("<br>") + ` <small>(${ymd(chg.swing.prev_date || chg.scalp.prev_date).slice(5)} 상위 10개와 비교)</small>`]);
  } else if (["swing", "scalp", "value"].some((g) => (f[g] || []).some((x) => x.streak_days != null))) {
    const fresh = ["swing", "scalp", "value"].map((g) => [g, (f[g] || []).filter((x) => x.streak_days === 1).length]).filter(([, n]) => n);
    rows.push(["새로 걸림", fresh.length ? fresh.map(([g, n]) => `${TAB_NAME[g]} ${n}개`).join(" · ") : `<span class="na">없음 (모두 어제도 있던 종목)</span>`]);
  }
  const tops = ["swing", "scalp", "value"].filter((g) => (f[g] || []).length).map((g) => {
    const x = f[g][0], st = x.track ? (x.track.st === "new" ? " · 새로" : x.track.st === "kept" ? " · 유지" : "") : "";
    return `<button class="more pick" type="button" data-code="${x.code}">${esc(x.name)}</button><small>${TAB_NAME[g]} 1위${x.score_pct != null ? ` · 강도 ${x.score_pct}` : ""}${st}</small>`;
  });
  if (tops.length) rows.push(["먼저 볼 후보", `<span class="picks">${tops.map((p) => `<span>${p}</span>`).join("")}</span>`]);
  const hits = Object.keys(state.watch).filter((c) => ["swing", "scalp", "value"].some((g) => (f[g] || []).some((y) => y.code === c)));
  if (Object.keys(state.watch).length) rows.push(["관심 종목", hits.length ? `<b>${hits.map((c) => esc(state.watch[c])).join(", ")}</b> 오늘 걸림` : `<span class="na">오늘 걸린 종목 없음</span>`]);
  const w3w = watchW3();
  if (w3w.length) rows.push(["관심 종목 3파", `<b>${w3w.map((c) => `<button type="button" class="lnk" data-stock="${c}">★ ${esc(state.watch[c])}</button>`).join(", ")}</b> 3파처럼 보여요${infoBtn("wave3")}<br><small>${esc(w3Past())}</small>`]);
  if (rg) {
    const by = (grade) => ["swing", "scalp", "value"].filter((g) => rg.fit[g].grade === grade).map((g) => TAB_NAME[g]);
    const good = by("good"), bad = by("bad");
    const desc = (names) => names.map((n) => `${n} <small>(${TAB_DESC[n]})</small>`).join("<br>");
    more.push(["잘 맞는 방식", good.length ? `<b class="good">${desc(good)}</b>` : `<span class="na">없음 — 기다리는 게 나은 장</span>`]);
    if (bad.length) more.push(["피할 방식", `<b class="bad">${desc(bad)}</b>`]);
    more.push(["인버스", esc(rg.inverse.label)]);
    if (tn) more.push(["장의 전환", tn.gap20 > 0 ? `${esc(tn.from)}에서 벗어나려면 코스피가 <b>${num(tn.gap20, 1)}%</b> 더 올라야 함 <small>(20일 평균 가격까지)</small>${tn.near ? ` <span class="tag new">전환 임박</span>` : ""}` : `코스피가 20일 평균 가격 위로 올라섬`]);
  }
  const vals = f.value || [];
  if (vals.length && vals[0].wake) {
    const woke = vals.filter((x) => x.wake.met >= 2);
    more.push(["주목받는 저평가", woke.length ? `<b>${woke.length}개</b> <small>${woke.slice(0, 3).map((x) => esc(x.name)).join(", ")}</small>` : `<span class="na">없음 (싼데 아무도 안 보는 중)</span>`]);
  }
  const ths = (d.themes || {}).themes || [];
  if (ths.length) {
    const early = ths.filter((x) => x.key === "early").map((x) => x.name), strong = ths.filter((x) => x.key === "strong").map((x) => x.name);
    more.push(["테마 ETF", early.length || strong.length
      ? `${early.length ? `<b class="good">미리 볼 곳: ${early.slice(0, 3).map(esc).join("·")}</b>` : ""}${early.length && strong.length ? "<br>" : ""}${strong.length ? `오르는 중: ${strong.slice(0, 3).map(esc).join("·")}` : ""}`
      : `<span class="na">돈이 들어오는 테마 없음</span>`]);
  }
  const mgm = ((d.managers || {}).moves || {})["20"];
  if (mgm) {
    const many = mgm.buys.filter((r) => r.n >= 2);
    more.push(["운용사들이 산 종목", many.length ? `<b>${many.slice(0, 3).map((r) => esc(r.name)).join(", ")}</b> <small>(20일, 2곳 이상 ${many.length}개)</small>` : `<span class="na">여러 곳이 같이 산 종목 없음</span>`]);
  }
  const tbl = (rs) => `<div class="today">${rs.map(([k, v]) => `<div class="tr"><span class="k">${k}</span><span class="v">${v}</span></div>`).join("")}</div>`;
  $("#today-body").innerHTML = verdictBox() + (rows.length ? tbl(rows) : "") +
    (more.length ? `<details class="rules"><summary>더 보기 — 맞는 방식·장의 전환·테마·운용사</summary>${tbl(more)}</details>` : "") +
    `<p class="hint">아래 칸들의 결론만 모은 것입니다. 매수·매도 추천이 아닙니다.</p>`;
}

const TAB_DESC = { "스윙": "오르는 종목을 며칠~몇 주 들고 가기", "단타": "하루 이틀 짧게", "저평가": "싸진 종목을 나눠 사서 기다리기" };

// 맨 위 '오늘의 결론': 시장 분위기 → 할 일 → 볼 곳 → 무엇이 바뀌면 달라지나
function verdictBox() {
  const d = state.data, t = d.temperature || {}, rg = t.regime, th = t.thermo, sg = t.signals, tn = t.transition;
  if (!rg || !th) return "";
  const mood = th.score < 25 ? "몹시 겁먹은" : th.score < 45 ? "겁먹은" : th.score < 55 ? "차분한" : th.score < 75 ? "들뜬" : "과열된";
  let act;
  if (rg.key === "up") act = "평소처럼 — 오르는 흐름 종목(스윙) 위주로 보세요";
  else if (sg && sg.applies) act = ["시장 회복 확인 전 — 새로 사기보다 지켜보는 날", "회복 1단계(투매 진정)만 확인 — 서두를 근거는 아직 없음",
    "회복 2단계(큰손 돈 복귀)까지 확인 — 3단계(지수 추세)는 아직", "회복 3단계까지 확인 — 오르는 흐름 종목 위주로"][sg.level];
  else act = rg.key === "range" ? "방향이 없는 장 — 짧게(단타)나 싼 종목(저평가) 위주로 조금씩" : "조심해서 — 천천히";
  const look = [];
  const early = ((d.themes || {}).themes || []).filter((x) => x.key === "early").map((x) => x.name);
  if (early.length) look.push(`돈이 먼저 들어오는 업종: ${early.slice(0, 3).map(esc).join("·")}`);
  const mg = (((d.managers || {}).moves || {})["20"] || {}).buys || [];
  const many = mg.filter((r) => r.n >= 2);
  if (many.length) look.push(`운용사 여러 곳이 같이 산 종목: ${many.slice(0, 2).map((r) => esc(r.name)).join("·")}`);
  const woke = (d.filter.value || []).filter((x) => x.wake && x.wake.met >= 2);
  if (woke.length) look.push(`다시 주목받는 싼 종목: ${woke.slice(0, 2).map((x) => esc(x.name)).join("·")}`);
  const change = [];
  if (sg && sg.applies && sg.level < 3) change.push(esc(sg.next));
  if (tn && tn.gap20 > 0) change.push(`코스피가 ${num(tn.gap20, 1)}% 더 오르면 하락장에서 벗어남`);
  return `<div class="verdict"><p class="vm">지금은 <b>${mood} ${esc(rg.label)}</b>이에요 <small>(온도 ${th.score}/100)</small></p>
    <p class="va">👉 ${act}</p>
    ${look.length ? `<p class="vl">👀 볼 곳: ${look.join(" / ")}</p>` : ""}
    ${change.length ? `<p class="vc">🔁 바뀌는 조건: ${change.join(" · ")}</p>` : ""}</div>`;
}

/* ---------------- 장의 전환 · 시장 회복 확인 단계 ---------------- */

const SIG_COLOR = ["var(--faint)", "var(--g1)", "var(--g3)", "var(--g4)"];

function renderTurn() {
  const t = state.data.temperature, sig = t.signals, tr = t.transition, box = $("#turn-body");
  if (!sig || !tr) { box.innerHTML = `<div class="empty">이 날짜는 전환 신호가 생기기 전 기록입니다.</div>`; return; }
  // 신호등: 1·2·3단계, 통과한 단계까지 불이 켜짐
  const lights = sig.stages.map((st, i) => `<div class="lamp ${i < sig.level ? "on" : ""}" style="--c:${SIG_COLOR[i + 1]}"><i></i><b>${i + 1}단계</b><small>${esc(st.name)}</small></div>`).join("");
  // 최근 날짜별 단계 띠
  const lv = (state.score || {}).signal_levels || {};
  const ds = Object.keys(lv).sort().filter((d) => d <= state.data.base_date).slice(-20);
  const strip = ds.length > 1 ? `<div class="rgstrip"><div class="cells">${ds.map((d) => `<i style="background:${SIG_COLOR[lv[d]]}" title="${ymd(d)} ${lv[d]}단계"></i>`).join("")}</div><small>최근 ${ds.length}일 신호 단계 (회색 0 → 초록 3)</small></div>` : "";
  const stageCards = sig.stages.map((st, i) => `<li class="qstage${st.pass ? " pass" : ""}"><div class="row"><b>${i + 1}단계 · ${esc(st.name)}</b><span class="cnt">${st.met}/${st.checks.length}${st.pass ? " 통과" : ` <small>(${st.need}개면 통과)</small>`}</span></div>
      <div class="qbar"><i style="width:${(st.met / st.checks.length * 100).toFixed(0)}%"></i><em style="left:${(st.need / st.checks.length * 100).toFixed(0)}%"></em></div>${qList(st.checks)}</li>`).join("");
  const sigBox = `<div class="sum ${sig.level >= 2 ? "calm" : sig.level === 1 ? "neutral" : "fear"}">
      <div class="row"><span class="t">시장 회복 확인 단계 ${infoBtn("signals")}</span><span class="lv">${sig.level}/3단계</span></div>
      <div class="lamps">${lights}</div>
      <p class="guide">${esc(SIG_STATE[sig.level])}</p><p>${esc(sig.next)}</p>${sig.applies ? "" : `<p><small>지금은 이미 상승 추세라 이 신호보다 아래 '장의 전환'(꺾임 경고)을 보세요.</small></p>`}
      ${strip}${infoBox("signals")}</div>`;
  // 장의 전환: 다음 장세까지 남은 조건
  const gap = Math.max(-10, Math.min(10, tr.gap20));
  const gauge = `<div class="gapbar"><span class="mid"></span><i style="left:${50 - gap * 5}%"></i></div><div class="barlab"><span style="text-align:left">평균선 아래</span><span>20일 평균선</span><span style="text-align:right">위</span></div>`;
  const turnBox = `<div class="sum neutral turnbox"><div class="row"><span class="t">장의 전환 ${infoBtn("transition")}</span><span class="lv">${esc(tr.from)} → ${esc(tr.to)}</span>${tr.near ? `<span class="tag new">전환 임박</span>` : ""}</div>
      <p>코스피가 20일 평균선보다 ${tr.gap20 > 0 ? `${num(tr.gap20, 1)}% 아래` : `${num(-tr.gap20, 1)}% 위`}, 60일 평균선보다 ${tr.gap60 > 0 ? `${num(tr.gap60, 1)}% 아래` : `${num(-tr.gap60, 1)}% 위`}</p>
      ${gauge}${checkList(tr.items)}<p><small>전환 조건 ${tr.met}/${tr.items.length}</small></p>${infoBox("transition")}</div>`;
  box.innerHTML = sigBox + `<ul class="fit sigstages">${stageCards}</ul>` + turnBox +
    `<p class="hint">급락 뒤 회복은 보통 '투매 진정 → 수급 전환 → 추세 확인' 순서로 확인됩니다. 지금 상태를 보여 줄 뿐, 단계마다 얼마를 사라는 안내나 매수 추천이 아닙니다.</p>`;
}

/* ---------------- 지금 장세와 시나리오 ---------------- */

const FIT_TXT = { good: ["◎", "잘 맞음"], ok: ["△", "조심해서"], bad: ["✕", "안 맞음"] };
const REGIME_TONE = { up: "calm", range: "neutral", down: "fear", panic: "fear" };
const REGIME_NAME = { up: "상승장", range: "횡보·전환", down: "하락장", panic: "패닉" };
const INV_PRODUCTS = "예: KODEX 인버스(114800, 코스피200 1배) · KODEX 200선물인버스2X(252670, 2배, 하루~며칠만) · KODEX 코스닥150선물인버스(251340)";

// 성적표의 장세별 기록 (5일 뒤)
function regimeStat(key, g) {
  const score = state.score || {};
  const r = (score.extra?.validation_ver === 2 ? (score.extra.live_by_regime || {}) : (score.by_regime || {}))[key];
  const x = r && r.groups[g] && r.groups[g]["5"];
  return x ? { ...x, days: r.days } : null;
}

function regimeRecord(key, g) {
  const x = regimeStat(key, g);
  if (!x) return "이 장세 기록 아직 없음";
  return `이 장세 기록: 5일 뒤 소속 시장 대비 ${signed(x.excess, 1, "%p")} · 100번 중 ${x.win}번 이익 (${x.n}건, ${x.days}일)${x.days < 10 ? " — 아직 참고만" : ""}`;
}

// 규칙과 실제 기록이 반대로 나오면 알려 준다 (표본 10건 이상일 때만)
function mismatch(grade, x) {
  if (!x || x.n < 10 || x.excess == null) return "";
  if (grade === "good" && x.excess < 0) return "기록은 규칙과 반대: 이 장세에서 소속 시장보다 못했습니다.";
  if (grade === "bad" && x.excess > 2) return "기록은 규칙과 반대: 이 장세에서 소속 시장보다 나았습니다.";
  return "";
}

// 점검표 모양: 동그라미(맞으면 채움) + 질문 + 작은 설명 + 지금 값 (자료로 자동 판정 — 직접 체크하는 칸 아님)
const qList = (items) => `<ul class="qchk">${items.map((c) => `<li class="${c.ok ? "ok" : "no"}"><i>${c.ok ? "✓" : ""}</i>
  <div><b>${esc(c.q || c.label)}</b>${c.q ? `<small>${esc(c.label)}</small>` : ""}</div><span>${esc(c.value)}</span></li>`).join("")}</ul>`;
const checkList = (items) => `<ul class="chk">${items.map((c) =>
  `<li class="${c.ok ? "ok" : "no"}"><span>${c.ok ? "✓" : "✗"} ${esc(c.label)}</span><b>${esc(c.value)}</b></li>`).join("")}</ul>`;

// 최근 장세 흐름 띠와 '몇 일째'
function regimeStrip(key) {
  const rs = (state.score || {}).regimes || {};
  const ds = Object.keys(rs).sort().filter((d) => d <= state.data.base_date).slice(-20);
  if (!ds.length) return "";
  let run = 0;
  for (let i = ds.length - 1; i >= 0 && rs[ds[i]] === key; i--) run++;
  const cells = ds.map((d) => `<i class="rg-${rs[d]}" title="${ymd(d)} ${REGIME_NAME[rs[d]]}"></i>`).join("");
  return `<div class="rgstrip"><div class="cells">${cells}</div><small>최근 ${ds.length}일 장세 흐름${run ? ` · ${REGIME_NAME[key]} ${run}일째` : ""}</small>` +
    `<div class="legend">${Object.entries(REGIME_NAME).map(([k, n]) => `<span><i class="rg-${k}"></i>${n}</span>`).join("")}</div></div>`;
}

function regimeTable(cur) {
  const score = state.score || {};
  const br = score.extra?.validation_ver === 2 ? (score.extra.live_by_regime || {}) : (score.by_regime || {});
  const keys = ["up", "range", "down", "panic"].filter((k) => br[k]);
  if (!keys.length) return "";
  const cell = (k, g) => {
    const x = regimeStat(k, g);
    return x ? `<td class="${cls(x.excess)}">${signed(x.excess, 1, "%")}<small>${x.n}건</small></td>` : `<td class="na">–</td>`;
  };
  const rows = keys.map((k) => `<tr class="${k === cur ? "cur" : ""}"><th>${REGIME_NAME[k]} <small>${br[k].days}일</small></th>${["swing", "scalp", "value"].map((g) => cell(k, g)).join("")}</tr>`).join("");
  return `<details class="rules"><summary>장세별 성적 전체 보기</summary><table class="score rgtbl"><thead><tr><th></th><th>스윙</th><th>단타</th><th>저평가</th></tr></thead><tbody>${rows}</tbody></table>` +
    `<p class="hint">당시 장세가 저장된 실제 기록의 경우, 5일 뒤 소속 시장 대비 초과수익 평균입니다. 예전 성적표는 혼합 기록일 수 있습니다. 날짜가 적으면 우연이 크게 섞입니다.</p></details>`;
}

function renderRegime() {
  const rg = state.data.temperature.regime;
  const box = $("#regime-body");
  document.querySelectorAll(".tabs button").forEach((b) => { if (rg) b.dataset.fit = rg.fit[b.dataset.tab].grade; else delete b.dataset.fit; });
  if (!rg) { box.innerHTML = `<div class="empty">이 날짜는 장세 판정이 생기기 전 기록입니다.</div>`; return; }
  const tr = rg.trend;
  const head = `<div class="sum ${REGIME_TONE[rg.key]}"><div class="row"><span class="t">지금 장세 ${infoBtn("regime")}</span><span class="lv">${esc(rg.label)}</span></div>` +
    `<p>${esc(rg.reason || `코스피 ${num(tr.close, 2)} · 20일 평균 ${num(tr.ma20, 0)} · 60일 평균 ${num(tr.ma60, 0)}`)}</p>${infoBox("regime")}${regimeStrip(rg.key)}</div>`;

  // 왜 이렇게 판단했나: 1단계 패닉 조건 → 2단계 추세 조건 → 바뀌려면
  const why = rg.panic_checks ? `<details class="rules why-box" open><summary>왜 이렇게 판단했나</summary>
      ${rg.chart ? lineChart(rg.chart) : ""}
      <h3>① 급락·공포 신호 <small>두 개 이상 켜지면 패닉. 하나만 켜져도 인버스를 뒤쫓아 사는 건 조심</small></h3>${checkList(rg.panic_checks)}
      <h3>② 오르는 흐름인가 <small>셋 다 ✓면 상승장, 셋 다 ✗면 하락장, 섞여 있으면 횡보·전환</small></h3>${checkList(rg.trend_checks)}
      <h3>판정이 바뀌려면</h3><p class="next">${esc(rg.next)}</p></details>` : "";

  const rows = ["swing", "scalp", "value"].map((g) => {
    const f = rg.fit[g], [ic, lab] = FIT_TXT[f.grade], mm = mismatch(f.grade, regimeStat(rg.key, g));
    return `<li class="fit-${f.grade}"><div class="row"><b>${ic} ${TAB_NAME[g]}</b><span>${lab}</span></div><p><span class="rule">원리</span>${esc(f.why)}</p>` +
      `<small><span class="now">실제 기록</span>${regimeRecord(rg.key, g).replace(/^이 장세 기록:? ?/, "")}</small>${mm ? `<p class="mm">⚠ ${mm}</p>` : ""}` +
      (f.evidence ? `<details class="ev"><summary>왜?</summary><p>${esc(f.evidence)}</p><small>근거: ${esc(f.source)}</small></details>` : "") + `</li>`;
  }).join("");

  const iv = rg.inverse, fi = rg.fit.inverse;
  const ivTone = { consider: "fit-good", caution: "fit-bad", watch: "fit-ok", no: "fit-bad" }[iv.verdict];
  const ivChecks = iv.checks.map((c) => ({ value: "", ...c }));
  const inv = `<li class="${ivTone} inv"><div class="row"><b>${FIT_TXT[fi.grade][0]} 인버스 ${infoBtn("inverse")}</b><span>${esc(iv.label)}</span></div>` +
    `<p>${esc(iv.text)}</p>${checkList(ivChecks)}` +
    `<small>하락 신호 ${iv.met}/${iv.checks.length}${iv.blockers.length ? ` · 추격 주의: ${iv.blockers.map(esc).join(", ")}` : ""}</small>` +
    (iv.next ? `<p class="next">${esc(iv.next)}</p>` : "") +
    (fi.evidence ? `<details class="ev"><summary>왜?</summary><p>${esc(fi.evidence)}</p><small>근거: ${esc(fi.source)}</small></details>` : "") +
    `<p class="prod">${INV_PRODUCTS}. 2배 상품은 출렁이는 장에서 지수가 제자리여도 손실이 쌓입니다.</p>${infoBox("inverse")}</li>`;

  box.innerHTML = head + why + `<h3 class="fit-h">이 장세에서 시나리오별 적합도</h3><ul class="fit">${rows}${inv}</ul>` + regimeTable(rg.key) +
    `<p class="hint">연구 결과를 바탕으로 한 경향이고 매수·매도 추천이 아닙니다. '이 장세 기록'이 쌓이면 실제로 맞는지 확인할 수 있습니다.</p>`;
}

/* ---------------- 종목 발굴 ---------------- */

const DISCOVERY_SIGNALS = {
  cross: "5·20일선 골든크로스",
  recovery: "20일선 상향 돌파",
};

const discoveryScans = new Map();

function fetchDiscovery(date) {
  if (!discoveryScans.has(date)) {
    discoveryScans.set(date, fetch(`data/discovery/${date}.json`, { cache: "no-cache" })
      .then(async response => {
        const scan = response.ok ? await response.json() : null;
        return scan?.date === date && Array.isArray(scan.items) ? scan : null;
      }).catch(() => null));
  }
  return discoveryScans.get(date);
}

async function loadDiscovery() {
  const data = state.data;
  if (!data || state.discovery !== undefined) return;
  const scan = await fetchDiscovery(data.base_date);
  if (state.data !== data || state.discovery !== undefined) return;
  state.discovery = scan;
  renderDiscovery();
}

function discoveryRow(row) {
  const money = (value) => value == null ? "–" : value >= 10000 ? eokText(value) : `${num(value, 2)}억 원`;
  const ratio = row.volume_ratio ?? row.value_ratio;
  const ratioLabel = row.volume_ratio == null ? "거래대금 배수" : "거래량 배수";
  return `<li class="tile">
    <div class="discovery-head">
      <div><button type="button" class="lnk" data-stock="${esc(row.code)}" data-discovery><b>${esc(row.name)}</b></button>
        <small>${row.market === "P" ? "코스피" : "코스닥"} · ${ymd(row.date).slice(5)} 포착</small></div>
      <b>${num(row.close)}원</b>
      ${starBtn({ ...row, code: esc(row.code) })}
    </div>
    <div class="discovery-signals">${row.signals.map((signal) => `<span class="tag stay">${DISCOVERY_SIGNALS[signal]}</span>`).join("")}</div>
    <dl class="discovery-stats">
      <div><dt>${ratioLabel}</dt><dd>${ratio == null ? "–" : `${num(ratio, 2)}배`}</dd></div>
      <div><dt>발생일 거래대금</dt><dd>${money(row.value_eok)}</dd></div>
      <div><dt>평균 거래대금</dt><dd>${money(row.avg_value_eok)}</dd></div>
      <div><dt>60일 최고 종가 대비</dt><dd class="${cls(row.drop60)}">${signed(row.drop60, 1, "%")}</dd></div>
    </dl>
  </li>`;
}

function renderDiscovery() {
  const el = $("#discovery-body");
  const scan = state.discovery;
  if (!scan) {
    el.innerHTML = `<p class="hint">${scan === undefined ? "발굴 기록을 불러오는 중입니다." : "이 기준일에는 저장된 발굴 기록이 없습니다."}</p>`;
    return;
  }
  const onlyDay = $("#discovery-period").value === "day";
  const watchOnly = $("#discovery-watch").checked;
  const seen = new Set();
  const rows = scan.items.filter((row) => {
    if ((onlyDay && row.date !== scan.date) || (watchOnly && !state.watch[row.code]) || seen.has(row.code)) return false;
    seen.add(row.code);
    return true;
  });
  if (!rows.length) {
    el.innerHTML = `<p class="hint">${watchOnly ? "선택한 기간에 포착된 관심 종목이 없습니다." : "선택한 기간에 포착된 종목이 없습니다."}</p>`;
    return;
  }
  const list = (items) => `<ul class="discovery-list">${items.map(discoveryRow).join("")}</ul>`;
  const first = 12;
  el.innerHTML = `<p class="hint">포착 ${num(rows.length)}종목 · 최근 포착일과 평균 거래대금 순<br>
    배수와 평균 거래대금은 발생일 직전 ${scan.baseline}거래일 기준입니다.${rows.some((row) => row.volume_ratio == null && row.value_ratio != null) ? " 거래량 자료가 없는 날은 거래대금 배수를 표시합니다." : ""}</p>
    ${list(rows.slice(0, first))}
    ${rows.length > first ? `<details class="rules"><summary>나머지 ${num(rows.length - first)}종목 보기</summary>${list(rows.slice(first))}</details>` : ""}`;
}

/* ---------------- 관심 종목 (☆ 눌러 저장, 이 브라우저에만) ---------------- */

const starBtn = (x) => {
  const on = !!state.watch[x.code];
  return `<button class="star${on ? " on" : ""}" type="button" data-code="${x.code}" data-name="${esc(x.name)}" data-price="${x.close ?? ""}"${x.date ? ` data-date="${x.date}"` : ""} aria-pressed="${on}" aria-label="관심 종목${on ? " 해제" : "에 추가"}">${on ? "★" : "☆"}</button>`;
};

// ★ 누른 날 가격 대비 지금(가장 최근 수집일 종가) 몇 %인지, 같은 기간 코스피와 함께
function watchPerf(c) {
  const from = state.watchFrom[c], p = state.prices;
  const now = p && p.close ? p.close[c] : null;
  if (!from || !from.price || now == null || p.date <= from.date) return from ? ` <small class="perf">${ymd(from.date)}부터</small>` : "";
  const r = (now / from.price - 1) * 100;
  const k = from.kospi && p.index && p.index.kospi ? (p.index.kospi / from.kospi - 1) * 100 : null;
  return ` <small class="perf">${ymd(from.date).slice(5)}부터 <b class="${cls(r)}">${signed(r, 1, "%")}</b>${k != null ? ` (코스피 ${signed(k, 1, "%")})` : ""}</small>`;
}

function renderWatch() {
  const codes = Object.keys(state.watch);
  if (!codes.length) { $("#watch").innerHTML = ""; return; }
  const f = state.data.filter;
  const rows = codes.map((c) => {
    const groups = ["swing", "scalp", "value"].filter((g) => (f[g] || []).some((y) => y.code === c));
    const name = esc(state.watch[c]);
    const perf = watchPerf(c) + (watchW3().includes(c) ? ` <span class="tag stay" title="${esc(w3Past())}">3파처럼 보임</span>` : "");
    return groups.length
      ? `<li class="hit"><button class="more" type="button" data-code="${c}">${name}</button> <span class="tag both">${groups.map((g) => TAB_NAME[g]).join("·")}</span>${perf}</li>`
      : `<li class="miss"><button type="button" class="lnk" data-stock="${c}">${name}</button> <small>조건 밖</small>${perf}</li>`;
  });
  const hits = rows.filter((r) => r.startsWith('<li class="hit"')).length;
  $("#watch").innerHTML = `<div class="watch"><div class="l">관심 종목 <small>${hits ? `오늘 ${hits}개 걸림` : "오늘 걸린 종목 없음"}</small></div><ul>${rows.join("")}</ul></div>`;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("button.star");
  if (!b) return;
  const c = b.dataset.code;
  if (state.watch[c]) {
    delete state.watch[c];
    delete state.watchFrom[c];
  } else {
    state.watch[c] = b.dataset.name;
    const k = ((state.data.temperature || {}).index || {}).kospi;
    if (b.dataset.price) state.watchFrom[c] = { price: Number(b.dataset.price), date: b.dataset.date || state.data.base_date, kospi: !b.dataset.date || b.dataset.date === state.data.base_date ? (k ? k.close : null) : null };
  }
  try {
    localStorage.setItem("watch", JSON.stringify(state.watch));
    localStorage.setItem("watchFrom", JSON.stringify(state.watchFrom));
  } catch (err) { /* 무시 */ }
  const on = !!state.watch[c];
  document.querySelectorAll(`button.star[data-code="${c}"]`).forEach((s) => {
    s.classList.toggle("on", on); s.textContent = on ? "★" : "☆"; s.setAttribute("aria-pressed", on);
  });
  renderWatch();
  renderDiscovery();
  renderToday();
});

function renderOverlap() {
  const f = state.data.filter;
  const codes = f.overlap || [];
  if (!codes.length) { $("#overlap").innerHTML = ""; return; }
  // 겹침은 조건 통과 전체 기준이라 화면 상위 10개에 없을 수 있음 → 이름·순위는 pools에서
  const pool = (g) => (f.pools && f.pools[g]) || (f[g] || []).map((y, i) => ({ c: y.code, n: y.name, r: i + 1 }));
  const names = codes.map((c) => {
    let name = null;
    const groups = ["swing", "scalp", "value"].map((g) => {
      const y = pool(g).find((z) => z.c === c);
      if (!y) return null;
      name = name || y.n;
      return `${TAB_NAME[g]} ${y.r}위`;
    }).filter(Boolean);
    return `<button type="button" class="lnk" data-stock="${c}"><b>${esc(name || c)}</b></button> <small>(${groups.join("·")})</small>`;
  });
  $("#overlap").innerHTML = `<div class="overlap">두 관점에 함께 걸린 종목: ${names.join(", ")}<br><small>돈이 들어오는 흐름(스윙·단타)과 공포 속 저평가에 동시에 해당</small></div>`;
}

// 급락장 점검 ①: 이익 전망을 20% 낮춰 잡아도 싼가 (올해 추정 EPS가 있으면 그것, 없으면 지난 이익 기준)
const STRESS = 0.8;
// 가격에 반영된 기대 (S-RIM 거꾸로): 지금 PBR × 요구수익률 8% = 지금 가격이 '계속 낼 거라 보는 ROE'
const EXP_WORD = {
  high: ["기대가 실적보다 높게 반영됨", "지금 실력보다 더 잘할 거라는 기대가 이미 가격에 들어 있어요. 실적이 조금만 빗나가도 크게 빠지기 쉬운 상태예요."],
  mid: ["기대와 실적이 비슷함", "지금 가격이 회사의 최근 실력과 대체로 맞아요."],
  low: ["기대가 실적보다 낮게 반영됨", "지금 실력만큼도 못 할 거라고 보는 가격이에요. 그 걱정이 틀리면 오를 여지가, 맞으면(이익이 줄면) 싼 게 아닐 수 있어요."],
};
function expLine(e, short = false) {
  if (!e) return "";
  if (e.lv === "na") return short ? "" : `<p class="xexp na">🎯 가격에 반영된 기대 — 해당 없음 <small>(${esc(e.why)})</small></p>`;
  const [head, body] = EXP_WORD[e.lv];
  const basis = e.basis ?? e.avg3, ratio = basis > 0 ? e.implied / basis : null;
  const gap = ratio == null ? "" : e.lv === "mid" ? "" : `실제의 <b>${num(ratio, 1)}배</b> 기대 · `;
  const fall = e.falling && e.lv === "low" ? "⚠ ROE가 몇 년째 떨어지는 중 — 낮은 기대가 맞을 수도" : e.falling ? "ROE가 몇 년째 떨어지는 중" : "";
  if (short) return `<p class="xexp ${e.lv}">🎯 <b>${head}</b> <small>가격이 기대하는 ROE ${num(e.implied, 1)}% vs 실제 ${num(basis, 1)}%${fall ? " · " + fall : ""}</small></p>`;
  const basisLab = `실제 ROE<small>${e.fwd != null ? `${e.n}년 평균·추정 반반` : `최근 ${e.n}년 평균`}</small>`;
  return `<div class="xexp ${e.lv}"><p>🎯 <b>${head}</b> ${infoBtn("exp")}</p>${expBar(e, basisLab)}` +
    `<p class="take">👉 ${gap}${body}</p>${fall ? `<p class="hint" style="margin:2px 0 0">${fall}</p>` : ""}${infoBox("exp")}</div>`;
}
// 가격이 기대하는 ROE와 실제 ROE를 같은 눈금 가로 막대 두 줄로
function expBar(e, basisLab) {
  const basis = e.basis ?? e.avg3, hi = Math.max(e.implied, basis, 1);
  const w = (v) => Math.max(2, Math.min(100, (Math.max(v, 0) / hi) * 100)).toFixed(1);
  const row = (lab, v, c) => `<div class="eb-row"><span class="eb-lab">${lab}</span><span class="eb-track"><i class="${c}" style="width:${w(v)}%"></i></span><b class="eb-v">${num(v, 1)}%</b></div>`;
  return `<div class="expbar">${row("가격 속 기대 ROE", e.implied, "imp")}${row(basisLab, basis, "act")}</div>`;
}

function stressLine(x) {
  if (!x.per || x.per <= 0) return "";
  const fwd = x.eps_fwd_ratio && x.eps_fwd_ratio > 0 ? x.per / x.eps_fwd_ratio : null;
  const base = fwd ?? x.per, hard = base / STRESS;
  const word = hard <= 10 ? "그래도 싼 편" : hard <= 15 ? "보통 수준" : "싸다고 보기 어려움";
  return `<p class="xstress">📉 이익 전망을 20% 낮춰 잡아도 PER <b>${num(hard, 1)}배</b> — ${word}
    <small>(${fwd != null ? `올해 추정 이익 기준 ${num(fwd, 1)}배` : `지난 이익 기준 ${num(x.per, 1)}배 · 추정 이익 없음`} → 이익 ×0.8. 10배 이하 = 싼 편, 15배 넘음 = 비싼 편이라는 대략의 눈금)</small></p>`;
}
function valueCard(x) {
  const news = newsList(x.news);
  return `<article class="card">
    ${cardHead(x)}
    ${whyLine(x)}
    ${trackLine(x)}
    ${rsLine(x)}
    <div class="nums">
      <div><small>60일 고점 대비</small><b class="down">-${num(x.drop_60d, 1)}%</b></div>
      <div><small>PBR (1년 중앙)</small><b>${num(x.pbr, 2)} <small style="display:inline;font-size:12px;color:var(--sub)">(${num(x.pbr_med, 2)})</small></b></div>
      <div><small>5일 기관+외국인</small><b class="${cls(x.flow5_eok)}">${signed(x.flow5_eok, 0, "억")}</b></div>
    </div>
    ${x.flow && x.flow.daily ? `<div class="l" style="font-size:12px;color:var(--sub)">최근 5일 기관+외국인 순매수 (억)</div>${bars(x.flow.daily)}` : ""}
    ${stressLine(x)}
    ${expLine(x.exp, true)}
    ${exitBlock(x)}
    ${scoreRow(x)}
    <ul class="checks">${x.checks.map((c) => `<li><span>${esc(c.label)}</span><span>${esc(c.value)}</span></li>`).join("")}</ul>
    ${wakeBlock(x.wake)}
    ${reportBlock(x)}
    ${qualityRow(x)}
    ${news ? `<ul class="news">${news}</ul>` : `<p class="hint" style="margin:8px 0 0">최근 3일 관련 기사 없음</p>`}
    ${detailBtn(x)}
  </article>`;
}

// 증권사 리포트: 최근 2주에 나온 것, 오랜만에 다뤄지기 시작했는지, 가장 최근 리포트의 의견·목표가
const OPINION = { buy: "매수", "strong buy": "강력 매수", outperform: "시장보다 좋음", hold: "보유", neutral: "중립", marketperform: "시장 수준", sell: "매도", underperform: "시장보다 나쁨", "trading buy": "단기 매수" };
function reportBlock(x) {
  const rp = x.reports;
  if (!rp) return "";
  if (!rp.n) return `<div class="rep"><small class="faint">최근 2주 증권사 리포트 없음${rp.known && !rp.before ? " (석 달 넘게 아무도 안 다룸)" : ""}</small></div>`;
  const top = rp.items[0], d = rp.detail || {};
  const op = d.opinion && d.opinion !== "없음" ? OPINION[d.opinion.toLowerCase()] || d.opinion : null;
  const goal = d.goal ? `목표가 <b>${num(d.goal)}원</b>${d.prev_goal && d.prev_goal !== d.goal ? ` <small class="${cls(d.goal - d.prev_goal)}">(${d.goal > d.prev_goal ? "올림" : "내림"}, 전 ${num(d.prev_goal)})</small>` : ""}${x.close ? ` · 지금보다 <b class="${cls(d.goal - x.close)}">${signed((d.goal / x.close - 1) * 100, 0, "%")}</b>` : ""}` : "";
  const more = rp.items.slice(1).map((r) => `<li><a href="https://m.stock.naver.com/research/company/${r.id}" target="_blank" rel="noopener">${esc(r.title)}</a><small>${esc(r.broker)} ${ymd(r.date).slice(5)}</small></li>`).join("");
  return `<div class="rep"><div class="row"><b>증권사 리포트 ${rp.n}건 <small>(2주) · 참고 정보</small>${infoBtn("report")}</b>${rp.fresh ? `<span class="tag fresh" title="오르는 신호로 확인된 것은 아님">오랜만에 다뤄짐</span>` : ""}</div>${infoBox("report")}
    <a href="https://m.stock.naver.com/research/company/${top.id}" target="_blank" rel="noopener">${esc(top.title)}</a>
    <small>${esc(top.broker)} ${ymd(top.date).slice(5)}${op ? ` · 의견 ${esc(op)}` : ""}</small>
    ${goal ? `<div class="goal">${goal}</div>` : ""}
    ${d.summary ? `<details class="rsum"><summary>리포트 요약 보기</summary><p>${esc(d.summary)}</p></details>` : ""}
    ${more ? `<ul class="news">${more}</ul>` : ""}</div>`;
}

// 언제 정리할지 + 이번 실적 시즌 발표 여부
function exitBlock(x) {
  const e = x.exit, es = x.earn_season;
  let earn = "";
  if (es && es.state === "pending") {
    earn = `<div class="earnwarn">⚠ ${esc(es.label)} 실적 아직 안 나옴 — ${ymd(es.due).slice(5)}까지 발표${es.days_left >= 0 ? ` (${es.days_left}일 남음)` : ""}.${es.notice ? ` <a href="${esc(es.notice.url || "#")}" target="_blank" rel="noopener">발표 예고 공시 ${ymd(es.notice.date).slice(5)}</a>` : ""} 발표 전후로 크게 출렁일 수 있음${infoBtn("earn_season")}</div>${infoBox("earn_season")}`;
  } else if (es && es.state === "done") {
    earn = `<div class="earnok">${esc(es.label)} 실적 발표함 (${ymd(es.date).slice(5)})</div>`;
  }
  return exitRisk(x, e, earn);
}

// 정리선(얼마에 팔지)과 진입 위험을 한 상자로: 정리선 가격 → 지금 가격에서 얼마나 아래인지 → 평소 하루 움직임으로 치면 며칠 거리인지
const EXIT_SHORT = { swing: "걸린 날의 20일 평균 가격", scalp: "걸린 날의 저가", value: "걸린 날까지 최근 10일 중 가장 낮은 가격" };
// who: 비교할 가격 이름 ("지금(10/26 마감 11,190원)", "산 가격(12,000원)")
function gapText(price, stop, atr, who) {
  if (!price || !stop) return "";
  if (price === stop) return `${who}이 <b>정리선과 같아요</b> — 마감 가격이 조금만 더 내려도 정리 규칙에 걸려요`;
  if (price < stop) return `${who}은 <b class="down">이미 정리선보다 아래</b>예요`;
  const d = (price - stop) / price * 100, m = atr ? (price - stop) / atr : null;
  return `정리선은 ${who}보다 <b class="down">${num(d, 1)}% (${num(price - stop)}원) 아래</b>` +
    (m != null ? ` · 평소 하루 움직임의 <b>약 ${num(m, 1)}배</b> 거리${m < 1 ? " <small>(하루만 흔들려도 닿을 수 있음)</small>" : ""}` : "");
}
function exitRisk(x, e, earn) {
  const r = x.risk || {}, asof = ymd(state.data.base_date).slice(5);
  const stop = e ? e.stop : null, atr = r.atr || null, ref = r.ref || Math.round(x.close);
  const head = stop
    ? `<div class="row"><b>정리선${infoBtn("exit")}</b><b class="xstop">${num(stop)}원</b></div>${infoBox("exit")}
       <p class="xwhat">= ${EXIT_SHORT[state.tab] || "정리 기준 가격"}. <b>마감 가격</b>이 이 아래로 내려가면 다음 날 아침에 판다는 규칙 (장중에 잠깐 내려간 건 상관없음)</p>`
    : `<div class="row"><b>정리선${infoBtn("exit")}</b><span class="na">계산 안 됨</span></div>${infoBox("exit")}<p class="xwhat">이 날 기록엔 정리선이 없어요 (가격 기록이 20일이 안 되거나, 저가 자료가 어긋나 계산에서 빠짐 — 10/27 수집부터 고침).</p>`;
  const now = stop ? `<p class="xnow">${gapText(ref, stop, atr, `지금 가격(${asof} 마감 ${num(ref)}원)`)}</p>` : "";
  const usual = atr ? `<p class="xusual">이 종목은 평소 하루에 <b>${num(atr)}원 (${num(r.atr_pct, 1)}%)</b>쯤 움직여요${infoBtn("risk")}</p>${infoBox("risk")}` : "";
  const calc = stop ? `<div class="risk" data-stop="${stop}" data-atr="${atr || ""}">
      <label class="rk-in">내가 산(살) 가격 넣어 보기 <input type="number" inputmode="numeric" min="0" step="1" placeholder="${num(ref)}" aria-label="내가 산 가격 (원)"> 원</label>
      <p class="rk-out" hidden></p></div>` : "";
  const w3 = x.w3 ? `<p class="xw3">📈 <b>지금 3파처럼 보여요</b>${infoBtn("wave3")} — 가진 사람이라면 일부(예: 절반) 수익 확정을 생각해 볼 자리라는 게 파동 이론 쪽 생각이에요.<br><small>${esc(w3Past())}</small></p>` : "";
  return `<div class="exit">${head}${now}${usual}${w3}${calc}
    <p class="hint rk-note">정리선은 손실을 막아 주는 보장이 아니에요 — 밤사이 나쁜 소식으로 다음 날 아침 크게 낮게 시작하면 정리선보다 더 낮은 가격에 팔려요.${e ? ` 들고 가는 기간은 ${esc(e.hold)}.` : ""}</p>${earn}</div>`;
}
document.addEventListener("input", (e) => {
  const inp = e.target.closest(".rk-in input");
  if (!inp) return;
  const box = inp.closest(".risk"), out = box.querySelector(".rk-out");
  const p = Number(inp.value), stop = Number(box.dataset.stop), atr = Number(box.dataset.atr) || null;
  out.hidden = !(p > 0);
  if (p > 0) out.innerHTML = `👉 ${gapText(p, stop, atr, `산 가격(${num(p)}원)`)}`;
});

// 어제와 비교: 새로 들어옴/유지, 점수 변화와 그 원인(점수 재료에서만), 우리 기록상 처음 걸린 날
function scoreNum(v) { return num(v, state.tab === "swing" ? 2 : 1); }
function firstLine(f, holds) {
  if (f === undefined) return "";
  const basis = ((state.data.filter.changes || {}).basis || "우리 기록").replace(/ 중$/, "");
  if (f === null) return `<small class="tf">${esc(basis)} 중 처음 걸림: 오늘</small>`;
  const tail = f.chg != null ? ` → 지금 <b class="${cls(f.chg)}">${signed(f.chg, 1, "%")}</b> <small>(주가 자체)</small>`
    : f.why ? ` → <span class="na">추적 불가 (${esc(f.why)})</span>` : "";
  return `<small class="tf">${esc(basis)} 중 처음: ${ymd(f.date).slice(5)} · 그때 ${num(f.price)}원${tail}${holds != null ? ` · ${holds ? "지금도 조건 통과" : "지금은 조건 깨짐"}` : ""}</small>`;
}
function causeList(sc) {
  if (!sc) return "";
  const c = sc.causes.slice(0, 3).map((k) => `${esc(k.label)} <b class="${cls(k.d)}">${signed(k.d, state.tab === "swing" ? 2 : 1, "")}</b> <small>(${esc(String(k.from))}→${esc(String(k.to))})</small>`);
  return `<div class="tsc">점수 ${scoreNum(sc.prev)} → ${scoreNum(sc.now)} <b class="${cls(sc.d)}">(${signed(sc.d, state.tab === "swing" ? 2 : 1, "")})</b>${c.length ? ` — ${c.join(" · ")}` : " — 점수 재료 변화 없음"}</div>`;
}
function trackLine(x) {
  const t = x.track;
  if (!t) return "";
  const ch = (state.data.filter.changes || {})[state.tab] || {};
  const pd = ch.prev_date ? ymd(ch.prev_date).slice(5) : "";
  let head;
  if (t.st === "unknown") head = `<span class="tag">비교 불가</span> 전 기록이 없어 어제와 비교할 수 없어요`;
  else if (t.st === "kept") head = `<span class="tag stay">유지</span> ${pd} ${t.prev_rank}위 → 오늘 ${t.rank}위`;
  else head = `<span class="tag new">새로 들어옴</span> ${t.prev_rank ? `${pd}에도 조건은 통과, ${t.prev_rank}위라 화면 밖` : t.prev_known === false ? `${pd} 상위 10개엔 없었음 <small>(그 밑 순위는 기록 전)</small>` : `${pd}엔 조건 통과 못 함`}`;
  return `<div class="track"><div class="row"><span>${head}</span>${infoBtn("track")}</div>${infoBox("track")}${causeList(t.score)}${firstLine(t.first, true)}</div>`;
}
// 시장 대비 힘 (상대강도) 20·60영업일: 참고 정보, 점수·필터엔 안 씀
function rsLine(x) {
  const r = x.rs;
  if (!r) return "";
  const mk = (x.market || "").startsWith("KOSDAQ") ? "코스닥" : "코스피";
  const one = (n) => {
    const v = r["r" + n];
    if (!v) return "";
    if (v.diff == null) return `<li class="no"><span>${n}일</span><span>계산 안 함 — ${esc(v.why || "자료 없음")}</span></li>`;
    return `<li><span>${n}일 <small>주가 ${signed(v.stock, 1, "%")} · ${mk} ${signed(v.mkt, 1, "%")}</small></span><span><b class="${cls(v.diff)}">${v.diff >= 0 ? "시장보다 강함" : "시장보다 약함"} ${signed(v.diff, 1, "%p")}</b></span></li>`;
  };
  const sc = r.sector;
  const sone = (n) => {
    const v = sc && sc["r" + n];
    if (!v) return "";
    if (v.diff == null) return `<li class="no"><span>${n}일</span><span>계산 안 함 — ${esc(v.why || "자료 없음")}</span></li>`;
    return `<li><span>${n}일 <small>주가 ${signed(v.stock, 1, "%")} · ${esc(sc.name)} 지수 ${signed(v.mkt, 1, "%")}</small></span><span><b class="${cls(v.diff)}">${v.diff >= 0 ? "업종보다 강함" : "업종보다 약함"} ${signed(v.diff, 1, "%p")}</b></span></li>`;
  };
  const secPart = sc ? `<div class="row sub"><b>같은 업종(${esc(sc.name)}) 대비</b></div>${sc.why ? `<p class="hint">계산 안 함 — ${esc(sc.why)}</p>` : `<ul class="checks info">${sone(20)}${sone(60)}</ul>`}` : "";
  return `<div class="rs"><div class="row"><b>시장 대비 힘${infoBtn("rs")}</b><small>참고 · 점수엔 안 씀</small></div>${infoBox("rs")}<ul class="checks info">${one(20)}${one(60)}</ul>${secPart}</div>`;
}

// 탭 위 요약: 어제와 비교해 몇 개가 새로 들어오고 빠졌나, 빠진 종목은 왜 (순위 밖 vs 조건 깨짐)
function changesBox() {
  const all = state.data.filter.changes;
  const ch = all && all[state.tab];
  if (!ch) return "";
  if (!ch.prev_date) return `<div class="chg"><small>어제와 비교: 전 기록이 없어 비교할 수 없어요.</small></div>`;
  const c = ch.counts || {}, pd = ymd(ch.prev_date).slice(5);
  const why = (d) => d.why === "rank" ? `<span class="na">순위 밖으로 밀림</span> — 오늘 ${d.rank}위 (조건은 여전히 통과)`
    : d.why === "filter" ? `<span class="down">조건 깨짐</span>: ${d.broken.map(esc).join(" · ")}`
    : `<span class="na">추적 불가</span> (오늘 자료가 없거나 깨진 조건을 못 찾음)`;
  const px = (d) => d.close && d.prev_close ? ` <small>· ${pd} 마감 ${num(d.prev_close)}원 → 오늘 ${num(d.close)}원 (${signed((d.close / d.prev_close - 1) * 100, 1, "%")})</small>` : "";
  const list = (ch.dropped || []).map((d) => `<li><b>${esc(d.name || d.code)}</b> <small>${pd} ${d.prev_rank}위</small><br>${why(d)}${px(d)}${d.score ? `<br>${causeList(d.score)}` : ""}${d.first !== undefined ? `<br>${firstLine(d.first, d.why === "rank" ? true : d.why === "filter" ? false : null)}` : ""}</li>`).join("");
  return `<div class="chg"><div class="row"><b>${pd}와 비교</b><small>화면 상위 10개 기준${ch.gap ? " · 바로 전 영업일 기록이 없어 그 전 기록과 비교" : ""}</small></div>
    <p>새로 들어옴 <b>${c.new ?? 0}</b> · 유지 <b>${c.kept ?? 0}</b> · 빠짐 <b>${c.dropped ?? 0}</b></p>
    ${list ? `<details class="rules"><summary>빠진 종목 ${ch.dropped.length}개 — 왜 빠졌나</summary><ul class="plain drop">${list}</ul></details>` : ""}</div>`;
}


// 싼 종목이 다시 주목받기 시작했나 (가치 함정 거르기용, 점수엔 안 들어감)
function wakeBlock(w) {
  if (!w) return "";
  const tone = w.met >= 2 ? "good" : w.met === 1 ? "" : "bad";
  const msg = w.met >= 2 ? "시장이 다시 보기 시작한 신호가 있음" : w.met === 1 ? "신호가 하나뿐 — 좀 더 지켜보기" : "아직 아무도 안 보는 중 — 싼 채로 오래 갈 수 있음";
  return `<div class="wake"><div class="row"><b>주목 신호 <span class="${tone}">${w.met}/${w.total}</span>${infoBtn("wake")}</b><small>${msg}</small></div>${infoBox("wake")}
    <ul class="checks">${w.checks.map((c) => `<li class="${c.ok ? "" : "no"}"><span>${esc(c.label)}</span><span>${esc(c.value)}</span></li>`).join("")}</ul></div>`;
}

// 카드 맨 위 한 줄: 왜 걸렸는지 쉬운 말로
function whyLine(x) {
  const fl = x.flow || {}, bits = [];
  if (state.tab === "swing") {
    bits.push(`큰손(기관·외국인)이 ${fl.streak ? `${fl.streak}일째` : "며칠째"} 사는 중`, "주가가 오르는 흐름");
  } else if (state.tab === "scalp") {
    bits.push(`오늘 ${signed(x.change, 1, "%")}`, `거래가 평소의 ${num(x.value_mult, 1)}배`, "큰손도 같이 삼");
  } else {
    bits.push(`최근 고점보다 ${num(x.drop_60d, 0)}% 빠짐`, `버는 돈에 비해 싼 편(PER ${num(x.per, 1)})`);
    if (x.wake) bits.push(x.wake.met >= 2 ? "다시 주목받기 시작" : "아직 관심 적음");
  }
  if (x.managers && x.managers.buy && x.managers.buy.length) bits.push(`운용사 ${x.managers.buy.length}곳이 삼`);
  return `<p class="why">${bits.map(esc).join(" · ")}</p>`;
}

function cardHead(x) {
  return `<div class="hd">
      <a class="nm" data-stock-detail="${x.code}" href="https://m.stock.naver.com/domestic/stock/${x.code}" target="_blank" rel="noopener">${esc(x.name)}<span class="mk">${esc(x.market)} ${x.code}${x.sector ? " · " + esc(x.sector) : ""}</span></a>
      <div class="px">${starBtn(x)}<b>${num(x.close)}</b><span class="${cls(x.change)}">${signed(x.change, 1, "%")}</span></div>
    </div>${streakTag(x)}${mgrTag(x.managers)}${dsTag(x.dart_sig)}${w3Tag(x.w3)}${x.search_rank ? `<span class="tag known" title="네이버 증권 검색 상위 100개 안. 사람들이 많이 찾아본다는 뜻일 뿐, 순위만으로 늦었다고 볼 근거는 없음">관심 집중 · 검색 ${x.search_rank}위</span>` : ""}${x.overlap ? `<span class="tag both">두 관점 겹침</span>` : ""}`;
}

// '3파처럼 보이는' 모양 (엘리엇 파동을 느슨하게) — 상태만 알려 주고, 지난 기록은 연구 자료 '3파처럼 보이면'에서
function w3Past() {
  const w = state.data && state.data.replay && state.data.replay.wave3;
  if (!w) return "";
  const mk = w.mk_now, x = w.parts && w.parts[mk];
  if (!x || x.exc10 == null) return "";
  const fw = 10;
  const h = w.hold && w.hold[mk];
  if (h) return `지난 기록(${MK_NAME[mk]}): 이 모양에서 20일 더 들고 있었다면 평균 ${signed(h.h20, 1, "%")}, 보통 ${signed(h.med20, 1, "%")} (100번 중 ${num(h.up20, 0)}번만 올라 있음)${h.verdict === "sell" ? " — 그날 파는 쪽이 나았음" : ""}`;
  return `지난 기록(${MK_NAME[mk]}): 그 뒤 ${fw}일 동안 다른 종목보다 ${signed(x.exc10, 1, "%")}${x.verdict === "few" || x.verdict === "none" ? " — 근거 부족" : ""}`;
}
// 관심 종목(★) 중 지금 3파처럼 보이는 것 (★은 이 브라우저에만 있어서 화면에서 맞춰 봄)
function watchW3() {
  const now = ((state.data.replay || {}).wave3 || {}).now || {};
  return Object.keys(state.watch).filter((c) => now[c]);
}
function w3Tag(w) {
  if (!w) return "";
  return `<span class="tag stay" title="오름 → 덜 빠짐 → 앞 꼭대기를 넘어 그만큼 더 오르는 중 (엘리엇 파동 3파를 느슨하게 본 모양). ${esc(w3Past())}">3파처럼 보임</span>`;
}
function w3Line(w) {
  if (!w) return "";
  const p = w3Past();
  return `<h3 class="sub">단기 파동 참고 ${infoBtn("wave3")}</h3>${infoBox("wave3")}<p class="interp">단기 패턴 감지일 ${w.since ? ymd(w.since).slice(5) : "–"} · 세 번째 오름이 첫 오름의 ${num(w.w3x, 1)}배<br><small>차트의 ‘3파 관찰’은 고가·저가로 파동을 잡고, 종가가 60거래일 최고가를 넘은 날의 거래량을 함께 확인합니다.</small>${p ? `<br><small>${esc(p)}</small>` : ""}</p>`;
}

// OpenDART '사는' 공시 (최근 10영업일): 임원·주요주주 매수, 5% 큰손 장내매수, 자사주 취득 결정
const DS_NAME = { insider: "회사 사람 매수", major: "5% 큰손 장내매수", buyback: "자사주 취득 결정" };
function dsTag(list) {
  if (!list || !list.length) return "";
  const kinds = [...new Set(list.map((x) => x.k))];
  return kinds.map((k) => `<span class="tag fresh" title="최근 10영업일 공시 (OpenDART)">${DS_NAME[k] || k}</span>`).join("");
}
function dsLines(list) {
  if (!list || !list.length) return "";
  const m = state.data && state.data.replay && state.data.replay.myths;
  const v = (k) => { const it = m && m.items.find((x) => x.key === k); return it ? ` <small>— 지난 기록: ${(MYTH_VERDICT[it.verdict] || MYTH_VERDICT.few)[0]}</small>` : ""; };
  return `<h3 class="sub">최근 '사는' 공시 <small>10영업일, OpenDART</small></h3><ul class="plain">${list.map((x) =>
    `<li>${ymd(x.d).slice(5)} <b>${DS_NAME[x.k] || x.k}</b>${x.w ? ` (${esc(x.w)}${x.r && x.r !== "-" ? `, 지분 ${esc(String(x.r))}%p` : ""})` : ""}${v(x.k)}</li>`).join("")}</ul>`;
}

// 운용사(액티브 ETF)가 20일 동안 산·판 종목
function mgrTag(m) {
  if (!m) return "";
  return (m.buy && m.buy.length ? `<span class="tag fresh" title="액티브 ETF 20일 구성 변화">운용사 매수 ${m.buy.length}곳: ${m.buy.map(esc).join("·")}</span>` : "") +
    (m.sell && m.sell.length ? `<span class="tag known" title="액티브 ETF 20일 구성 변화">운용사 매도 ${m.sell.length}곳</span>` : "");
}

// 같은 탭에 며칠 연속 걸렸는지: 오늘 처음이면 '새로', 아니면 'N일째'
function streakTag(x) {
  if (x.streak_days == null) return "";
  return x.streak_days <= 1 ? `<span class="tag new">새로</span>`
    : `<span class="tag stay" title="${x.since ? ymd(x.since) + "부터" : ""}">${x.streak_days}일째</span>`;
}

function newsList(items) {
  return (items || []).map((n) => {
    const at = n.at.slice(5, 16).replace("T", " ").replace("-", "/");
    const tag = (n.kind === "공시" ? `<span class="tag dart">공시</span>` : "") +
      (n.earn ? `<span class="tag earn-${n.earn}" title="${esc(n.earn_text || "")}">실적${n.earn === "up" ? "↑" : "↓"}</span>` : "");
    return `<li>${tag}<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a><small>${esc(n.source)} ${at}</small></li>`;
  }).join("");
}

// 정렬용 점수: 탭마다 공식·단위가 달라 숫자 자체보다 탭 안 순위와 1위 대비 크기로 보여 준다
function scoreFormula(x) {
  if (state.tab === "swing") {
    const ratio = parseFloat((x.checks[1] || {}).value);
    return `시총 대비 5일 순매수 ${num(ratio, 2)}% × (1 + 연속 ${x.flow.streak}일 ÷ 5)`;
  }
  if (state.tab === "scalp" && x.score_parts) {
    const p = x.score_parts;
    return `큰손 확인 ${p.flow} · 거래 증가 ${p.volume} · 상승폭 ${p.move}점의 가중평균 (50·25·25%)`;
  }
  if (state.tab === "scalp") {
    const extra = x.value_mult ? Math.max(0, (x.score / x.value_mult - 1) * 100) : 0;
    return `거래대금 평소의 ${num(x.value_mult, 1)}배 × (1 + 오늘 순매수/거래대금 ${num(extra, 1)}%)`;
  }
  const p = x.score_parts;
  if (p) return `낙폭 ${p.drop} · 싸짐 ${p.cheap} · PER ${p.per} · 이익 ${p.eps}점의 가중평균 (25·15·35·25%)` +
    (x.eps_fwd_ratio != null ? ` · 이익엔 올해 추정 EPS(지금의 ${num(x.eps_fwd_ratio, 2)}배)를 반 섞음` : "");
  return `60일 고점 대비 ${num(x.drop_60d, 1)}% 하락 × (1년 중앙 PBR ${num(x.pbr_med, 2)} ÷ 지금 ${num(x.pbr, 2)}) (예전 공식)`;
}

function scoreRow(x) {
  const list = state.data.filter[state.tab] || [];
  const i = list.findIndex((y) => y.code === x.code);
  if (i < 0 || x.score == null) return "";
  const total = state.data.filter[state.tab + "_total"] || list.length;
  const raw = `계산값 ${num(x.score, x.score >= 10 ? 1 : 2)} = ${scoreFormula(x)}`;
  // 강도: 지금까지 이 탭 후보들 중 몇 % 위치인지 (탭끼리 같은 0~100 눈금). 예전 기록엔 없어서 1위 대비로 대신
  if (x.score_pct != null) {
    return `<div class="scorerow"><div class="row"><span>강도 <b>${x.score_pct}점</b> · 오늘 ${i + 1}위/${total} ${infoBtn("score_" + state.tab)}</span>` +
      `<small>역대 상위 ${Math.max(1, 100 - x.score_pct)}%</small></div>` +
      `<div class="sbar"><i style="width:${Math.max(3, x.score_pct)}%"></i></div>` +
      `<small class="f">지금까지 ${TAB_NAME[state.tab]} 후보 ${num(x.score_pool)}개 중 위에서 ${Math.max(1, 100 - x.score_pct)}% 안 <details class="calc"><summary>계산 보기</summary>${raw}</details></small>${infoBox("score_" + state.tab)}</div>`;
  }
  const top = list[0].score || 1, rel = Math.round((x.score / top) * 100);
  return `<div class="scorerow"><div class="row"><span>오늘 ${i + 1}위/${total} ${infoBtn("score_" + state.tab)}</span><small>1위 대비 ${rel}%</small></div>` +
    `<div class="sbar"><i style="width:${Math.max(3, Math.min(100, rel))}%"></i></div><small class="f">${raw}</small>${infoBox("score_" + state.tab)}</div>`;
}

function card(x) {
  if (state.tab === "value") return valueCard(x);
  const fl = x.flow;
  const both5 = (fl.foreign_5d || 0) + (fl.inst_5d || 0);
  const bothToday = (fl.foreign_today || 0) + (fl.inst_today || 0);
  const nums = state.tab === "swing"
    ? [["5일 기관+외국인", `<span class="${cls(both5)}">${signed(both5, 0, "억")}</span>`],
       ["연속 순매수", `${fl.streak}일`],
       ["외국인 지분율", x.quality && x.quality.fratio != null ? `${num(x.quality.fratio, 1)}% <small style="display:inline;font-size:11px" class="${cls(x.quality.fratio_chg)}">${signed(x.quality.fratio_chg, 2, "p")}</small>` : "–"]]
    : [["거래대금", `${num(x.value_eok, 0)}억`],
       ["평소 대비", `${num(x.value_mult, 1)}배`],
       ["오늘 기관+외국인", `<span class="${cls(bothToday)}">${signed(bothToday, 0, "억")}</span>`]];
  const news = newsList(x.news);
  return `<article class="card">
    ${cardHead(x)}
    ${whyLine(x)}
    ${trackLine(x)}
    ${rsLine(x)}
    <div class="nums">${nums.map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join("")}</div>
    <div class="l" style="font-size:12px;color:var(--sub)">최근 5일 기관+외국인 순매수 (억)</div>
    ${bars(fl.daily)}
    ${exitBlock(x)}
    ${scoreRow(x)}
    ${qualityRow(x)}
    <ul class="checks">${x.checks.map((c) => `<li><span>${esc(c.label)}</span><span>${esc(c.value)}</span></li>`).join("")}</ul>
    ${reportBlock(x)}
    <ul class="news">${news}</ul>
    ${detailBtn(x)}
  </article>`;
}

// 점수가 쓸모 있는지: 같은 날·같은 탭 후보를 점수순으로 반 나눠, 위 절반과 아래 절반의 5일 뒤 성적 비교
function scoreCheckTable(chk, verified) {
  if (!chk) return "";
  const horizon = (g) => verified ? ({ scalp: "1", swing: "5", value: "20" })[g] : "5";
  const rows = ["swing", "scalp", "value"].filter((g) => chk[g]).map((g) => {
    const c = (h) => {
      const x = (chk[g][h] || {})[horizon(g)];
      return x ? `<td><b class="${cls(x.excess)}">${signed(x.excess, 1, "%p")}</b><br><small>상승 ${x.win}% · ${x.n}건</small></td>` : `<td class="na">–</td>`;
    };
    const hi = (chk[g].hi || {})[horizon(g)], lo = (chk[g].lo || {})[horizon(g)];
    const gap = hi && lo && hi.excess != null && lo.excess != null ? hi.excess - lo.excess : null;
    const verdict = gap == null ? "–" : Math.min(hi.n, lo.n) < 30 ? "기록 부족" : gap > 0 ? "위쪽 수치가 높음 (참고)" : gap < 0 ? "아래쪽 수치가 높음 (참고)" : "같음";
    return `<tr><th>${TAB_NAME[g]} · ${horizon(g)}일</th>${c("hi")}${c("lo")}<td><small>${verdict}</small></td></tr>`;
  }).join("");
  const groups = ["swing", "scalp", "value"].filter((g) => chk[g]).map((g) => {
    const hi = (chk[g].hi || {})[horizon(g)], lo = (chk[g].lo || {})[horizon(g)];
    const n = Math.min(hi ? hi.n : 0, lo ? lo.n : 0);
    return { label: TAB_NAME[g] + " · " + horizon(g) + "일", sub: n < 30 ? "⚠ 기록 적음" : `${num(n)}건씩`, bars: [hi && { v: hi.excess }, lo && { v: lo.excess, base: true }].filter(Boolean) };
  });
  return `<h3 class="fit-h">점수가 쓸모 있나</h3><div class="tile wide"><div class="chart-cap">${kindTag(true)}${verified ? "실제 기록만 · 당시 저장 점수 기준" : "이전 집계 · 전체 기록 섞임"} — 점수 높은 절반(색)과 낮은 절반(회색)의 지수 대비 성적</div>
    ${colBars(groups, { vs: "지수보다 더 번(덜 번) %", legend: [["점수 위 절반", "up"], ["아래 절반", "faint"]] })}${asTable(`<table class="score">
    <thead><tr><th></th><th>점수 위 절반</th><th>아래 절반</th><th></th></tr></thead><tbody>${rows}</tbody></table>`)}</div>
    <p class="hint">화면에 표시된 후보를 같은 날 비교한 참고 수치예요. 동점·중앙값은 제외하며, 건수가 많아도 같은 날 시장 움직임의 영향을 함께 받으므로 우위가 입증된 것은 아니에요.</p>`;
}

let scoreH = 5;
try { scoreH = Number(localStorage.getItem("scoreH")) || 5; } catch (e) { /* 무시 */ }
document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-scoreh]");
  if (!b) return;
  scoreH = Number(b.dataset.scoreh);
  try { localStorage.setItem("scoreH", String(scoreH)); } catch (err) { /* 무시 */ }
  renderScore();
});

function renderScore() {
  const sc = state.score;
  if (!sc || !sc.stats) {
    $("#scorecard").innerHTML = `<div class="empty">아직 기록이 없습니다.</div>`;
    return;
  }
  const displayStats = sc.extra?.validation_ver === 2 ? (sc.extra.live_stats || {}) : sc.stats;
  const hs = sc.horizons || [1, 5, 20];
  const rows = ["swing", "scalp", "value", ...(displayStats.mgr ? ["mgr"] : [])].map((g) => {
    const st = displayStats[g] || {};
    const cells = hs.map((h) => {
      const s = st[String(h)];
      if (!s) return `<td class="na">–</td>`;
      return `<td><b class="${cls(s.avg)}">${signed(s.avg, 1, "%")}</b><br><small>상승 ${s.win}% · 초과 <span class="${cls(s.excess)}">${signed(s.excess, 1, "%p")}</span> · ${s.n}건${s.ex_n != null && s.ex_n !== s.n ? " (지수 " + s.ex_n + "건)" : ""}</small></td>`;
    }).join("");
    return `<tr><th>${TAB_NAME[g]}${g === "mgr" ? "<br><small>2곳 이상</small>" : ""}</th>${cells}</tr>`;
  }).join("");
  const minN = Math.min(...["swing", "scalp", "value"].map((g) => ((displayStats[g] || {})["5"] || { n: 0 }).n));
  const warn = minN < 30 ? `<p class="hint">기록이 ${sc.extra?.validation_ver === 2 ? sc.extra.origins.live : sc.days}일치뿐이라 아직 기록이 적습니다 (30건이 안 되는 칸이 있음). 지금 숫자는 우연일 수 있으니 참고만 하세요.</p>` : "";
  const recent = (sc.extra?.validation_ver === 2 ? (sc.extra.live_recent || []) : (sc.recent || [])).filter((e) => e.r1 != null && (sc.extra?.validation_ver !== 2 || sc.origins?.[e.date] === "live")).slice(0, 15).map((e) =>
    `<tr><td>${e.date.slice(4, 6)}/${e.date.slice(6)}</td><td>${TAB_NAME[e.group]}</td><td style="text-align:left">${esc(e.name)}</td>` +
    hs.map((h) => `<td class="${cls(e["r" + h])}">${e["r" + h] == null ? "–" : signed(e["r" + h], 1, "%")}</td>`).join("") + "</tr>").join("");
  const m = sc.method;
  const how = m ? `<p class="hint">${sc.extra?.validation_ver === 2 ? "첫 성적표는 실제 기록만 표시합니다. 재계산 기록은 아래에서 별도 비교합니다. 시가가 없으면 거래 제외, 시장 지수가 없으면 초과수익만 제외. " : ""}후보에 걸린 다음 날 아침 첫 가격에 사서 N일 뒤 마감 가격에 팔았다고 계산해요 (가정한 왕복 거래비용 ${m.cost}% 뺌). 같은 종목이 며칠 연속 걸리면 한 번만 셉니다.</p>`
    : `<p class="hint">기준일 종가 기준, 코스피 대비 성적입니다 (예전 계산 방식).</p>`;
  const bf = (sc.backfill_dates || []).length
    ? `<p class="hint">${sc.backfill_dates.length}일(${ymd(sc.backfill_dates[0])}~${ymd(sc.backfill_dates.at(-1))})은 나중에 다시 계산한 기록이라, 그날 실제로 보이던 뉴스와 달라 스윙·단타 성적은 조금 할인해서 보세요.</p>` : "";
  if (!hs.includes(scoreH)) scoreH = hs.includes(5) ? 5 : hs[0];
  const groups = ["swing", "scalp", "value", ...(displayStats.mgr ? ["mgr"] : [])];
  const bars = colBars(groups.map((g) => {
    const s = (displayStats[g] || {})[String(scoreH)];
    return s ? { label: TAB_NAME[g] + (g === "mgr" ? " (2곳↑)" : ""), sub: `${num(s.n)}번${s.n < 30 ? " · ⚠ 기록 적음" : ""} · 주가 자체 ${signed(s.avg, 1, "%")}`, bars: [{ v: s.excess }] } : null;
  }).filter(Boolean), { vs: "지수보다 더 번(덜 번) %" });
  const ranked = groups.map((g) => [g, (displayStats[g] || {})[String(scoreH)]]).filter(([, x]) => x && x.excess != null).sort((p, q) => q[1].excess - p[1].excess);
  const sTake = ranked.length ? `${scoreH}일 뒤 기준, ${TAB_NAME[ranked[0][0]]} 탭 후보가 지수보다 ${signed(ranked[0][1].excess, 1, "%")} 더 벌어(주가 자체는 ${signed(ranked[0][1].avg, 1, "%")}) 가장 나았고` +
    `${ranked.length > 1 ? ` ${TAB_NAME[ranked.at(-1)[0]]} 탭은 지수보다 ${signed(ranked.at(-1)[1].excess, 1, "%")}였어요` : "어요"}.` +
    (Math.min(...ranked.map(([, x]) => x.n)) < 30 ? " 아직 기록이 적어 운일 수 있어요." : "") : "";
  $("#scorecard").innerHTML = how + bf + `<p class="hint kdleg">${kindTag(false)} = 그 종목 주가가 실제로 오르내린 % · ${kindTag(true)} = 같은 기간 지수나 다른 종목보다 몇 % 더(덜) 올랐나 (숫자 아래에 무엇과 비교했는지 적혀 있어요)</p>` + take(sTake) + `<div class="tile wide"><div class="chart-cap">${kindTag(true)}후보에 걸린 다음 날 아침에 사서 N일 뒤 팔았다면, 그냥 코스피·코스닥을 산 것보다 몇 % 더 벌었나</div>
      <div class="seg" role="tablist">${hs.map((h) => `<button type="button" data-scoreh="${h}" aria-selected="${h === scoreH}">${h}일 뒤</button>`).join("")}</div>
      ${bars}${asTable(`<table class="score">
      <thead><tr><th></th>${hs.map((h) => `<th>${h}일 뒤</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`)}</div>${warn}
    ${originBlock(sc)}
    ${scoreCheckTable(sc.score_check, sc.extra?.validation_ver === 2)}
    ${shadowBlock(sc.extra)}
    ${periodBlock(sc.extra)}
    ${stopTable(sc.stops)}
    ${exitResearchBlock(sc)}
    ${scopeBlock(sc.extra)}
    ${rsScoreBlock(sc.extra)}
    ${multBlock(sc.extra)}
    ${volBlock(sc.extra)}
    ${themeScoreTable(sc.themes)}
    ${moverScoreTable(sc.movers)}
    ${featureTable(sc.features)}
    ${recent ? `<details class="rules"><summary>최근 기록 보기</summary><table class="score recent"><thead><tr><th>날짜</th><th>구분</th><th style="text-align:left">종목</th>${hs.map((h) => `<th>${h}일</th>`).join("")}</tr></thead><tbody>${recent}</tbody></table></details>` : ""}`;
}

// 판정 문구 (성적표 비교): few = 30건 미만, none = 차이가 운으로도 나올 폭 안
const CMP_TXT = { few: "근거 부족 — 한쪽이라도 30건이 안 됨", none: "근거 부족 — 차이가 운으로도 나올 수 있는 폭 안", better: "위쪽이 나았음 (운으로 보기 어려운 차이)", worse: "오히려 아래쪽이 나았음 (운으로 보기 어려운 차이)", info: "참고 (비교 판정은 안 함)", unconfirmed: "개선 효과 미확인 — 검증 기간 기록 부족" };

// 실제 기록 vs 다시 계산한 기록: 섞지 않고 따로
function originBlock(sc) {
  const ex = sc.extra;
  if (!ex || !ex.origins) return "";
  const o = ex.origins, live = (ex.by_origin || {}).live || {}, re = (ex.by_origin || {}).recalc || {};
  const groups = ["swing", "scalp", "value"].map((g) => ({ label: TAB_NAME[g], sub: `실제 ${live[g] ? num(live[g].n) : 0}번 · 재계산 ${re[g] ? num(re[g].n) : 0}번`,
    bars: [re[g] && { v: re[g].excess, base: true }, live[g] && { v: live[g].excess }].filter(Boolean) }));
  const anyLive = Object.keys(live).length;
  return `<h3 class="sub">실제 기록과 다시 계산한 기록 <small>${ex.horizon}일 뒤</small></h3>
    <p class="hint">실제 기록 <b>${o.live}일</b> · 다시 계산 <b>${o.recalc}일</b>${o.unknown ? ` · 판별 불가 ${o.unknown}일` : ""}. 실제 기록 = 그날 장 마감 뒤 ~ 다음 날 장 시작 전에 저장된 기록입니다. 공시 시각 추정·자료 누락 가능성은 남아 있어요. 다시 계산한 기록은 나중에 만든 거라 그날 보이던 뉴스·정보와 다를 수 있어요. 나중에 다시 계산해도 실제 기록은 덮어쓰지 않아요.</p>
    ${anyLive ? `<div class="tile wide"><div class="chart-cap">${kindTag(true)}${ex.horizon}일 뒤 지수보다 몇 % 더 벌었나 — 실제 기록(색) vs 다시 계산(회색)</div>${colBars(groups, { vs: "지수보다 더 번(덜 번) %", legend: [["다시 계산", "faint"], ["실제 기록", "up"]] })}</div>`
      : `<p class="hint">👉 실제 기록의 ${ex.horizon}일 뒤 성적은 아직 없어요 (실제 기록이 쌓이고 ${ex.horizon}영업일이 지나야 나와요). 위 성적은 모두 다시 계산한 기록이에요.</p>`}`;
}

function shadowBlock(ex) {
  const r = ex?.shadow;
  if (!r) return "";
  const horizons = {scalp:[1,3,5], swing:[5,10,20], value:[20,60,120]};
  const rows = (phase) => ["scalp","swing","value"].map(g => {
    const x = r.groups[g]?.[phase];
    const cells = horizons[g].map(h => {
      const y = x?.horizons?.[String(h)];
      return y ? `<div class="tile"><small>${h}일 · ${y.days}일치</small><div>기존 ${signed(y.old,1,"%p")} / 실험 ${signed(y.new,1,"%p")}</div><b class="${cls(y.gap)}">차이 ${signed(y.gap,1,"%p")}</b></div>` :
        `<div class="tile"><small>${h}일</small><div class="na">기록 부족</div></div>`;
    }).join("");
    return `<h4>${TAB_NAME[g]} <small>점수 산출 ${x?.scored || 0}/${x?.eligible || 0}후보</small></h4><div class="mgrid">${cells}</div>`;
  }).join("");
  return `<h3 class="sub">새 점수 실험 <small>실제 순위에는 미반영</small></h3>
    <p class="hint">같은 날 전체 후보에서 각각 상위 절반(최대 10개)을 뽑아 시장 지수 대비 수익률을 비교합니다. 실험 점수: 단타는 과열·시장 대비 힘, 스윙은 순매수 상한·지속성·상대강도, 저평가는 가치와 주목 신호. 누락 후보가 있는 날은 제외하며 날짜별 평균을 비교합니다. 보유기간은 겹칠 수 있어 실거래 성적이 아닙니다.</p>
    ${rows("forward")}
    <details class="rules"><summary>공식 수립 전 기록 및 재계산 탐색 결과</summary>${rows("exploratory")}<p class="hint">이 결과는 가설 탐색용이며 새로운 점수의 효과를 입증하지 않습니다.</p></details>
    <p class="hint">새 공식 적용 이후 실제 기록만 검증용입니다. 결과가 쌓여도 자동 교체하지 않습니다. 60·120일 검증은 시가·종가를 장기간 축적한 뒤 표시합니다.</p>`;
}

// 점수 공식을 정한 기간 vs 그 뒤 검증 기간: 점수 위 절반 − 아래 절반
function periodBlock(ex) {
  const p = ex && ex.periods;
  if (!p) return "";
  const rows = ["swing", "scalp", "value"].filter((g) => p[g]).map((g) => {
    const r = p[g], gap = (x) => x && x.hi && x.lo && x.hi.excess != null && x.lo.excess != null ? x.hi.excess - x.lo.excess : null;
    const cell = (x, name) => x ? `${name}: 위−아래 <b class="${cls(gap(x))}">${signed(gap(x), 1, "%p")}</b> <small>(${num(Math.min(x.hi ? x.hi.n : 0, x.lo ? x.lo.n : 0))}건씩)</small>` : `${name}: 기록 없음`;
    return `<li><b>${TAB_NAME[g]}</b>${r.since ? ` <small>지금 공식 ${ymd(r.since).slice(5)}부터</small>` : ` <small>공식 시작일 미확인</small>`}<br>${cell(r.set, r.since ? "공식 이전 기록" : "전체")}${r.since ? `<br>${cell(r.eval, "그 뒤 검증 기간")}` : ""}<br><small>👉 ${CMP_TXT[r.verdict] || r.verdict}</small></li>`;
  }).join("");
  return `<h3 class="sub">현재 공식의 순위 검증 <small>공식 확정 전후의 기록</small></h3>
    <ul class="plain">${rows}</ul><p class="hint">공식을 만들 때 본 기간에서 잘 맞는 건 당연해서, 그 뒤 기간(검증 기간)만 따로 봐요. 실제 기록·같은 전략 버전만 집계합니다(새 집계 기준). 이전 공식과의 직접 비교는 아닙니다. 30건은 최소 참고 기준이며 우위 입증이 아닙니다. %p = 수익률끼리 뺀 차이.</p>`;
}

// 화면 상위 10개 vs 조건 통과 전체 (전체 기록이 있는 날만)
function scopeBlock(ex) {
  const sp = ex && ex.scope;
  if (!sp) return "";
  const gs = ["swing", "scalp", "value"].filter((g) => sp[g]);
  if (!gs.length) return `<h3 class="sub">화면 상위 10개 vs 조건 통과 전체</h3><p class="hint">조건을 통과한 후보 전체 기록은 오늘부터 쌓여요. ${ex.horizon}영업일이 지나면 비교가 나와요.</p>`;
  return `<h3 class="sub">화면 상위 10개 vs 조건 통과 전체 <small>${ex.horizon}일 뒤</small></h3>
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}점수로 고른 상위 10개(색)와 조건 통과 전체(회색)의 비교</div>
    ${colBars(gs.map((g) => ({ label: TAB_NAME[g], sub: `${sp[g].days}일 · 전체 ${sp[g].all ? num(sp[g].all.n) : 0}번${(sp[g].all ? sp[g].all.n : 0) < 30 ? " · ⚠ 기록 적음" : ""}`,
      bars: [sp[g].all && { v: sp[g].all.excess, base: true }, sp[g].top && { v: sp[g].top.excess }].filter(Boolean) })), { vs: "지수보다 더 번(덜 번) %", legend: [["조건 통과 전체", "faint"], ["상위 10개", "up"]] })}</div>`;
}

// 같은 날 같은 탭 후보 중 시장 대비 힘(20일) 위 절반 vs 아래 절반
function rsScoreBlock(ex) {
  const r = ex && ex.rs;
  if (!r) return "";
  const gs = ["swing", "scalp", "value"].filter((g) => r[g]);
  if (!gs.length) return "";
  return `<h3 class="sub">시장보다 강했던 후보가 나았나 <small>같은 날·같은 탭 안, ${ex.horizon}일 뒤</small>${infoBtn("rs")}</h3>${infoBox("rs")}
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}20일 시장 대비 힘이 위 절반(색) vs 아래 절반(회색)</div>
    ${colBars(gs.map((g) => ({ label: TAB_NAME[g], sub: CMP_TXT[r[g].verdict] || "", bars: [r[g].lo && { v: r[g].lo.excess, base: true }, r[g].hi && { v: r[g].hi.excess }].filter(Boolean) })),
      { vs: "지수보다 더 번(덜 번) %", legend: [["힘 아래 절반", "faint"], ["힘 위 절반", "up"]] })}</div>
    <p class="hint">상대강도는 가격만으로 계산해서 예전 후보도 그날까지의 가격으로 다시 쟀어요 (그날 알 수 있던 값). 결과와 상관없이 점수·필터엔 자동으로 넣지 않아요.</p>`;
}

// 단타 후보: 거래가 평소의 몇 배였나 구간별 그 뒤 성적 (점수 공식은 자동으로 안 바꿈)
function multBlock(ex) {
  const m = ex && ex.mult;
  if (!m || !m.rows.some((r) => r.n)) return "";
  return `<h3 class="sub">단타: 거래 배수별 그 뒤 성적 <small>${ex.horizon}일 뒤</small></h3>
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}거래대금이 20일 평균의 몇 배였나에 따라 나눔</div>
    ${colBars(m.rows.filter((r) => r.n).map((r) => ({ label: r.label, sub: `${num(r.n)}번${r.n < 30 ? " · ⚠ 기록 적음" : ""}`, bars: [{ v: r.excess }] })), { vs: "지수보다 더 번(덜 번) %" })}</div>
    <p class="hint">👉 ${CMP_TXT[m.verdict]}. 기록이 충분히 쌓여도 점수 공식은 자동으로 바꾸지 않고, 바꿀 땐 검증 기간을 따로 둬요.</p>`;
}

// 단타 후보: 평소 하루 변동폭(ATR14 ÷ 가격) 구간별 그 뒤 성적 — 필터는 근거가 쌓인 뒤에 정함
function volBlock(ex) {
  const m = ex && ex.vol;
  if (!m || !m.rows.some((r) => r.n)) return "";
  return `<h3 class="sub">단타: 평소 출렁임 크기별 그 뒤 성적 <small>${ex.horizon}일 뒤</small>${infoBtn("vol_bucket")}</h3>${infoBox("vol_bucket")}
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}걸린 날까지의 평소 하루 변동폭(ATR14 ÷ 가격)으로 나눔</div>
    ${colBars(m.rows.filter((r) => r.n).map((r) => ({ label: r.label, sub: `${num(r.n)}번${r.n < 30 ? " · ⚠ 기록 적음" : ""} · 나쁜 10% ${signed(r.low10, 1, "%")}`, bars: [{ v: r.excess }] })), { vs: "지수보다 더 번(덜 번) %" })}</div>
    <p class="hint">👉 ${CMP_TXT[m.verdict]}. 출렁임이 크면 크게 벌 수도, 크게 잃을 수도 있어요 — 평균만 말고 '나쁜 10%'도 같이 보세요. 이 결과로 필터를 바로 바꾸진 않고, 구간마다 30번 넘게 쌓이면 '너무 조용한 종목 빼기' 같은 하한선을 따로 검증해요.</p>`;
}

// 동일 후보의 매도 가설: 실제 기록을 기본, 표본/발동수가 적으면 채택하지 않음.
let exitResearchSelection = { origin: "live", group: "swing", horizon: "20", metric: "avg" };
document.addEventListener("change", e => {
  const key = e.target.dataset?.exitResearch;
  if (!key || !(key in exitResearchSelection)) return;
  exitResearchSelection[key] = e.target.value;
  const root = $("#exit-research");
  if (root) root.outerHTML = exitResearchBlock(state.score);
});
function exitResearchBlock(sc) {
  const r = sc.exit_research;
  if (!r) return sc.exit_research_error ? `<h3 class="sub">매도 전략 비교</h3><p class="hint">${esc(sc.exit_research_error)}</p>` : "";
  const { origin, group, horizon, metric } = exitResearchSelection;
  const origins = [["live", "실제 기록"], ["recalc", "사후 재계산"], ["unknown", "출처 불명"], ["all", "전체 (혼합)"]];
  const regimeLabels = { up: "상승장", down: "하락장", flat: "횡보·전환", range: "횡보·전환", panic: "공포장", unknown: "장세 불명" };
  for (const k of Object.keys(r.results).filter(k => k.startsWith("live:"))) {
    origins.push([k, "실제 · " + (regimeLabels[k.split(":")[1]] || k.split(":")[1])]);
  }
  const groups = [["swing", "스윙"], ["scalp", "단타"], ["value", "저평가"]];
  const metrics = [["avg", "실제 수익률"], ["excess", "지수 대비 초과"], ["vs_stop", "정리선 대비 차이"], ["low10", "하위 10% 평균"], ["dd", "평균 최대 낙폭"], ["giveback", "최고 수익 반납폭"], ["active_vs_stop", "발동 거래의 정리선 대비"], ["after_trim", "분할 매도 후 추가 상승"], ["cost05", "비용 0.5% 적용"], ["cost10", "비용 1.0% 적용"]];
  const choice = (key, label, options) => `<label>${label}<select data-exit-research="${key}">${options.map(([v,t]) => `<option value="${esc(v)}"${exitResearchSelection[key] === v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
  const data = r.results[origin]?.[group]?.[horizon];
  const n = data?.stop?.n || 0;
  const benchN = data?.stop?.bench_n || 0;
  const metricValue = s => metric === "cost05" ? s.avg - (0.5 - r.cost) : metric === "cost10" ? s.avg - (1.0 - r.cost) : s[metric];
  const val = (s, k) => s[k] == null ? "–" : signed(s[k], 1, "%");
  const metricLabel = metrics.find(([k]) => k === metric)?.[1];
  const values = data ? Object.entries(r.strategies).filter(([k]) => data[k]).map(([k,label]) => {
    const s = data[k];
    return {label, v: metric === "dd" || metric === "giveback" ? -s[metric] : metricValue(s),
      base: k === "stop", sub: k === "hold" || k === "stop" ? `${s.n}건` :
      `감지 ${s.signals}건 · 성과 달라짐 ${s.changed}건${s.signals < 30 ? " · 근거 부족" : ""}`};
  }) : [];
  const counts = data ? Object.entries(r.strategies).filter(([k]) => data[k]).map(([k,label]) => {
    const s = data[k];
    return `<tr><th>${esc(label)}</th><td>${val(s,"avg")}<br><small>정리선 대비 ${val(s,"vs_stop")}</small></td><td>${val(s,"low10")}<br><small>낙폭 ${num(s.dd,1)}%</small></td><td>${s.signals}/${s.wave_fills}<br><small>추적 ${s.trail_fills} · 확장 ${s.fib1}/${s.fib2}</small></td></tr>`;
  }).join("") : "";
  const headline = !n ? "완료된 거래가 아직 없습니다." : n < 30 ? "거래 자체가 30건 미만 — 아직 판단하기 이릅니다." :
    `신규 감지 ${data.new.signals}건 / ${n}건${data.new.signals < 30 ? " — 발동 표본 부족, 신규 규칙 채택 보류" : " — 관찰 결과, 규칙 자동 교체 없음"}`;
  const excluded = r.excluded || {};
  return `<section id="exit-research"><h3 class="sub">매도 전략 검증 <small>${ymd(r.date)} 기준 · ${Object.keys(r.strategies).length}가지</small></h3>
    <div class="tile wide">
      <div class="exit-research-selects">${choice("origin","기록",origins)}${choice("group","후보",groups)}${choice("horizon","보유 기간",[["5","5거래일"],["20","20거래일"]])}${choice("metric","비교 지표",metrics)}</div>
      ${take(headline)}
      ${n ? `<div class="chart-cap">${esc(metricLabel)} · 동일 ${n}건 / ${data.stop.days}일 · 비용 ${r.cost}%${benchN < n && metric === "excess" ? ` · 지수 확보 ${benchN}건만` : ""}</div>
        ${values.some(x=>x.v!=null) ? divBars(values,{vs:metric === "dd" || metric === "giveback" ? "낙폭(0에 가까울수록 적음)" : "거래 수익률",axis:["불리","유리"]}) : '<p class="hint">이 지표를 계산할 수 있는 거래가 없습니다. 다른 지표를 선택하세요.</p>'}
        ${asTable(`<table class="score exit-research-table"><thead><tr><th>전략</th><th>평균</th><th>하위10%</th><th>감지/절반·부분 체결</th></tr></thead><tbody>${counts}</tbody></table>`)}` : ""}
      <details class="rules"><summary>계산 기준·제외 기록</summary>
        <p>모두 같은 후보·진입일·만기와 기존 고정 정리선을 사용(단순 보유 제외). 신규 3파는 차트와 같은 수집기 신호입니다. 종가로 확인하고 다음 유효 시가에 매도, 만기 종가 청산. 확장가도 종가 도달 뒤 체결. ATR 보호선은 고점 종가 − ATR14×2이며 내려가지 않아요.</p>
        <p>실제 기록/재계산은 분리. 같은 탭·종목의 기간 중복은 기록 구분별로 제거(전체 표본 기준 ${excluded.duplicate || 0}건), 기간 미완료(${excluded.not_mature || 0}건), 가격 단절(${excluded.price_break || 0}건), 기타 자료·정리선 부족(${["no_price","no_history","price_mismatch","no_stop","warmup"].reduce((a,k)=>a+(excluded[k]||0),0)}건). 차트 캐시에 없는 종목은 제외되어 생존 편향 가능. 제외 건수는 5일·20일 합계.</p>
        <p>낙폭은 현금+잔량의 종가 및 실제 체결 시가 기준(계좌 전체 아님). 최고 수익 반납폭은 만기까지 단순 보유 시 최고 종가 수익과 실현 수익의 차이. 매도 후 추가 상승은 첫 부분 체결가 대비 만기까지 최고 종가의 상승폭. 발동 거래 비교는 각각의 발동 표본이 달라 전체 성과와 함께 확인. 거래 비용은 왕복 ${r.cost}%p 고정(0.5%·1.0%는 비용만 바꾼 민감도), 슬리피지·거래 불가·세금 차이는 별도 미반영. 소표본 과최적화 방지를 위해 기본 전략은 자동 변경하지 않습니다.</p>
      </details>
    </div></section>`;
}

// 정리 기준을 지켰다면: 그냥 들고 있기 vs 정리선 아래 마감 → 다음 날 아침 첫 가격에 팔고 현금 (5일, 같은 날 사서 같은 날까지)
// 정리선 + '3파처럼 보이면 절반 정리' (20일): 들고 있기 / 정리선만 / 정리선 + 3파 절반
function w3StopChart(st) {
  const gs = ["swing", "scalp", "value"].filter((g) => st[g] && st[g]["20"] && st[g]["20"].w3 && st[g]["20"].hold);
  if (!gs.length) return "";
  const best = gs.map((g) => { const a = st[g]["20"]; return a.hold.n >= 30 && a.w3.excess != null && a.stop.excess != null ? [g, a.w3.excess - a.stop.excess] : null; }).filter(Boolean);
  const tk = best.length ? best.map(([g, d]) => `${TAB_NAME[g]}: 3파에서 절반 정리를 더했더니 정리선만 지킬 때보다 ${signed(d, 1, "%")}${Math.abs(d) < 0.5 ? " (거의 차이 없음)" : ""}`).join(" · ") : "아직 기록이 30번이 안 돼 판단하기 일러요.";
  return `<h3 class="sub">정리선 + 3파에서 절반 정리 <small>20일, 실제·재계산 혼합</small>${infoBtn("wave3")}</h3>${take(tk)}
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}20일 동안: 그냥 들고 있기 / 정리선만 지키기 / 정리선 + 들고 있는 동안 3파처럼 보이면 다음 날 아침 절반 팔기</div>
    ${colBars(gs.map((g) => { const a = st[g]["20"]; return { label: TAB_NAME[g], sub: `${a.hold.n < 30 ? "⚠ 기록 적음 · " : ""}100번 중 ${a.w3_hit}번 3파 나옴`, bars: [{ v: a.hold.excess, base: true }, { v: a.stop.excess, k: "s" }, { v: a.w3.excess, k: "w" }] }; }),
      { vs: "지수보다 더 번(덜 번) %", legend: [["들고 있기", "faint"], ["정리선만", "sub"], ["정리선 + 3파 절반", "up"]], color: (b) => b.base ? "faint" : b.k === "s" ? "sub" : "up" })}
    <div class="chart-cap">${kindTag(false)}가장 나빴던 10% 거래의 평균 (0에 가까울수록 큰 손실을 잘 막음)</div>
    ${colBars(gs.map((g) => { const a = st[g]["20"]; return { label: TAB_NAME[g], bars: [{ v: a.hold.low10, base: true }, { v: a.stop.low10, k: "s" }, { v: a.w3.low10, k: "w" }] }; }),
      { vs: "주가가 오른(내린) %, 비용 뺌", legend: [["들고 있기", "faint"], ["정리선만", "sub"], ["정리선 + 3파 절반", "up"]], color: (b) => b.base ? "faint" : b.k === "s" ? "sub" : "up" })}</div>
    <p class="hint">3파처럼 보였는지는 그날 마감까지의 가격으로만 판단하고(미래 정보 안 씀), 다음 거래되는 날 아침 첫 가격에 절반을 판다고 셈해요. 남은 절반은 정리선 규칙 그대로. 거래 비용은 다른 방법과 똑같이 뺐어요.</p>`;
}

function stopTable(st) {
  if (!st) return "";
  const gs = ["swing", "scalp", "value"].filter((g) => st[g] && st[g]["5"] && st[g]["5"].hold);
  if (!gs.length) return "";
  const rows = gs.map((g) => {
    const a = st[g]["5"];
    const c = (x) => `<td><b class="${cls(x.excess)}">${signed(x.excess, 1, "%p")}</b><br><small>이긴 ${x.win}% · 나쁜 10% ${signed(x.low10, 1, "%")} · 최대 하락 ${num(x.dd, 1)}% · ${x.n}건</small></td>`;
    const gap = a.stop.excess != null && a.hold.excess != null ? a.stop.excess - a.hold.excess : null;
    const verdict = gap == null ? "–" : a.hold.n < 30 ? "기록 부족" : gap > 0.5 ? "지키는 게 나음" : gap < -0.5 ? "들고 있는 게 나음" : "차이 없음";
    return `<tr><th>${TAB_NAME[g]}</th>${c(a.hold)}${c(a.stop)}<td><small>${a.hit}% 정리${a.fill_gap != null ? `<br>정리선보다 ${signed(a.fill_gap, 1, "%")}에 팔림` : ""}<br>${verdict}</small></td></tr>`;
  }).join("");
  const pair = (key, lab) => colBars(gs.map((g) => {
    const a = st[g]["5"];
    return { label: TAB_NAME[g], sub: a.hold.n < 30 ? "⚠ 기록 적음" : `${num(a.hold.n)}번`, bars: [{ v: key === "dd" ? -a.hold.dd : a.hold[key], base: true }, { v: key === "dd" ? -a.stop.dd : a.stop[key] }] };
  }), { vs: lab, legend: [["그냥 5일 들고 있기", "faint"], ["정리선 지키기", "g3"]], color: (b) => b.base ? "faint" : "g3" });
  return `<h3 class="sub">정리 기준을 지켰다면 <small>5일, 같은 날 사서 같은 날까지</small></h3>
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}평균: 그냥 5일 들고 있기(회색) vs 정리선 아래로 마감하면 다음 날 아침 첫 가격에 팔고 남은 기간 현금(색)</div>
    ${colBars(gs.map((g) => {
      const a = st[g]["5"];
      return { label: TAB_NAME[g], sub: `${a.hold.n < 30 ? "⚠ 기록 적음 · " : ""}100번 중 ${a.hit}번 정리됨`, bars: [{ v: a.hold.excess, base: true }, { v: a.stop.excess }] };
    }), { vs: "지수보다 더 번(덜 번) %", legend: [["그냥 5일 들고 있기", "faint"], ["정리선 지키기", "up"]] })}
    <div class="chart-cap">${kindTag(false)}가장 나빴던 10% 거래의 평균 — 덜 깊으면(0에 가까우면) 큰 손실을 더 잘 막은 것</div>${pair("low10", "주가가 오른(내린) %, 비용 뺌")}
    <div class="chart-cap">${kindTag(false)}거래 하나 동안 가장 깊이 빠진 폭의 평균 (마감 가격 기준, 거래별 — 계좌 전체 최대 손실이 아님)</div>${pair("dd", "빠진 폭 %")}
    ${asTable(`<table class="score"><thead><tr><th></th><th>그냥 5일 들고 있기</th><th>정리선 지키기</th><th></th></tr></thead><tbody>${rows}</tbody></table>`)}</div>
    <p class="hint">정리선 = 카드마다 적힌 가격(걸린 날 값으로 고정). 깨진 다음 날 거래가 없으면 거래되는 첫 날 아침 가격으로, 끝날까지 못 팔면 끝날 마감 가격으로 셈해요 — 빈 자료가 유리한 가격이 되지 않게. 보유 중 권리락·분할로 가격이 끊긴 거래는 양쪽 모두에서 뺐어요.</p>${w3StopChart(st)}`;
}

// 그동안 급등주를 얼마나 미리 잡았나, 급등 전에 어떤 신호가 자주 먼저 보였나
function moverScoreTable(mv) {
  if (!mv) return "";
  return `<h3 class="sub">급등주 복기 성적 <small>지금까지 급등주 ${mv.n}개</small></h3>
    <div class="tile wide"><div class="mvbar"><span style="flex:${mv.early};background:var(--calm)"></span><span style="flex:${mv.sameday};background:var(--g1)"></span><span style="flex:${mv.late || 0};background:var(--g0)"></span><span style="flex:${mv.missed};background:var(--line)"></span></div>
    <div class="zb-lab"><span>미리(성공) ${mv.early}%</span><span>당일·뒤늦게 ${mv.sameday + (mv.late || 0)}%</span><span>놓침 ${mv.missed}%</span></div>
    ${mv.signals.length ? `<table class="score" style="margin-top:8px"><thead><tr><th>급등 전에 먼저 보인 신호</th><th>급등주 중</th><th>평균</th></tr></thead><tbody>
    ${mv.signals.map((r) => `<tr><th>${esc(r.label)}</th><td>${r.pct}%</td><td>${num(r.lead, 1)}일 먼저</td></tr>`).join("")}</tbody></table>` : ""}</div>
    <p class="hint">우리 자료는 장 마감 뒤에 나오니 '미리 잡음'(급등 전날까지 후보)만 실제로 살 수 있었던 경우예요. 이걸 늘리는 게 목표예요. 급등주 대부분에 먼저 보인 신호가 있고, 위 '어떤 신호가 급등을 앞섰나'에서도 평소보다 자주 급등했다면 그 신호를 조건에 넣을 근거가 됩니다.</p>`;
}

// 테마 판정별로 대표 ETF를 그날 종가에 샀다면 (KODEX 200 대비)
function themeScoreTable(ts) {
  if (!ts) return "";
  const NAME = { early: "돈이 먼저 들어오는 중", strong: "돈도·흐름도 좋음", watch: "돈만 들어옴", hot: "과열", fading: "큰손 매도", weak: "약함" };
  const cell = (x) => (x ? `<td><b class="${cls(x.excess)}">${signed(x.excess, 1, "%p")}</b><br><small>상승 ${x.win}% · ${x.n}건</small></td>` : `<td class="na">–</td>`);
  const rows = Object.keys(NAME).filter((k) => ts[k]).map((k) => `<tr><th>${NAME[k]}</th>${cell(ts[k]["5"])}${cell(ts[k]["20"])}</tr>`).join("");
  if (!rows) return `<h3 class="sub">테마 판정별 성적</h3><p class="hint">테마 ETF 기록이 5일 이상 쌓이면 나옵니다.</p>`;
  return `<h3 class="sub">테마 판정별 성적 <small>대표 ETF, KODEX 200 대비</small></h3>
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}테마 판정이 나온 뒤 5일 동안, 대표 ETF가 KODEX 200(대형주 묶음)보다 몇 % 더 벌었나</div>
    ${divBars(Object.keys(NAME).filter((k) => ts[k] && ts[k]["5"]).map((k) => ({ label: NAME[k], v: ts[k]["5"].excess, n: ts[k]["5"].n,
      sub: `${num(ts[k]["5"].n)}건${ts[k]["20"] ? ` · 20일 뒤 ${signed(ts[k]["20"].excess, 1, "%")}` : ""}` })), { axis: ["못함", "나음"], vs: "대형주보다" })}
    ${asTable(`<table class="score"><thead><tr><th></th><th>5일 뒤</th><th>20일 뒤</th></tr></thead><tbody>${rows}</tbody></table>`)}</div>
    <p class="hint">그날 종가에 테마의 첫 번째 ETF를 샀다면 KODEX 200보다 얼마나 더 벌었는지입니다. '돈이 먼저 들어오는 중'이 앞서야 이 판정이 쓸모 있습니다.</p>`;
}

/* ---------------- 그림 부품 (표 대신 한눈에) ---------------- */

// 표는 접어서 남겨 둠 (숫자를 직접 보고 싶을 때)
const asTable = (html, label = "숫자 표로 보기") => html ? `<details class="hold numtbl"><summary>${label}</summary>${html}</details>` : "";

// 그림 제목 앞 종류 표시: 주가 자체가 오르내린 값인지, 무엇과 비교해 더(덜) 오른 값인지
const kindTag = (rel) => rel ? `<span class="kd rel">비교</span>` : `<span class="kd abs">주가 변화</span>`;

// 그림 위 '그래서?' 한 줄 (데이터로 만든 쉬운 결론)
const take = (t) => t ? `<p class="tk">👉 ${t}</p>` : "";
const tenth = (pct) => Math.round((pct || 0) / 10);   // 42% → 열 번 중 4번

// 0을 가운데 둔 좌우 막대: 오른쪽(빨강) = 나음, 왼쪽(파랑) = 못함. 건수 30 미만은 '⚠ 기록 적음'을 글로.
// rows: {label, v, sub, n, mark, base}  o: {unit, ref, refLabel, axis:[왼쪽 말, 오른쪽 말], min}
function divBars(rows, o = {}) {
  rows = rows.filter((r) => r.v != null);
  if (!rows.length) return "";
  const unit = o.unit || "%";
  const M = Math.max(o.min || 1, ...rows.map((r) => Math.abs(r.v)), o.ref != null ? Math.abs(o.ref) : 0) * 1.08;
  const pos = (v) => 50 + (v / M) * 50;
  const ref = o.ref != null ? `<i class="dref" style="left:${pos(o.ref)}%"></i>` : "";
  const body = rows.map((r) => {
    const a = pos(Math.min(0, r.v)), b = pos(Math.max(0, r.v));
    const few = r.n != null && r.n < 30 ? "⚠ 기록 적음 — 운일 수 있음" : "";
    const sub = [r.sub, r.base ? "(비교 기준)" : "", few].filter(Boolean).join(" · ");
    return `<div class="db${r.base ? " base" : ""}"><div class="dl">${esc(r.label)}${r.mark ? ` <b class="mk">${r.mark}</b>` : ""}${sub ? `<small>${sub}</small>` : ""}</div>
      <div class="dt"><i class="z"></i>${ref}<span style="left:${a}%;width:${Math.max(0.8, b - a)}%;background:var(--${r.base ? "faint" : r.v >= 0 ? "up" : "down"})"></span></div>
      <b class="dv ${r.base ? "" : cls(r.v)}">${signed(r.v, 1, unit)}${o.vs ? `<small class="vs">${o.vs}</small>` : ""}</b></div>`;
  }).join("");
  const axis = o.axis ? `<div class="dax"><span>← ${o.axis[0]}</span><span>${o.axis[1]} →</span></div>` : "";
  const leg = o.ref != null ? `<div class="dax"><span></span><span><i class="dref-leg"></i> ${o.refLabel || "평소"} ${signed(o.ref, 1, unit)}</span></div>` : "";
  return `<div class="dbars">${body}${axis}${leg}</div>`;
}

// 세로 막대를 가로로 나란히: 몇 개 안 되는 것끼리 키를 비교할 때.
// groups: [{label, sub, bars:[{v, base, name, n}]}]  o: {unit, vs, legend:[[이름, 색]], color(v,bar)}
function colBars(groups, o = {}) {
  groups = groups.map((g) => ({ ...g, bars: g.bars.filter((b) => b.v != null) })).filter((g) => g.bars.length);
  if (!groups.length) return "";
  const vals = groups.flatMap((g) => g.bars.map((b) => b.v));
  let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const pad = (hi - lo || 1) * 0.18;
  hi += hi > 0 ? pad : 0; lo -= lo < 0 ? pad : 0;
  if (hi - lo < (o.minSpan || 1)) hi = lo + (o.minSpan || 1);
  const H = 130, y = (v) => ((hi - v) / (hi - lo)) * H, zero = y(0);
  const unit = o.unit ?? "%";
  const fmt = (v) => o.count ? `${num(v, 0)}번` : signed(v, 1, unit);
  const col = (b) => o.color ? o.color(b) : b.base ? "faint" : b.v >= 0 ? "up" : "down";
  const cols = groups.map((g) => `<div class="cg"><div class="cbars" style="height:${H}px">${g.bars.map((b) => {
      const top = Math.min(y(b.v), zero), h = Math.max(2, Math.abs(y(b.v) - zero));
      const lab = b.v >= 0 ? `bottom:${H - top + 3}px` : `top:${top + h + 3}px`;
      return `<div class="cb"><i style="top:${top}px;height:${h}px;background:var(--${col(b)})"></i><b class="cv ${b.base || o.count ? "" : cls(b.v)}" style="${lab}">${fmt(b.v)}</b></div>`;
    }).join("")}<i class="cz" style="top:${zero}px"></i></div>
    <div class="cl">${esc(g.label)}${g.sub ? `<small>${g.sub}</small>` : ""}</div></div>`).join("");
  const leg = o.legend ? `<div class="cleg">${o.legend.map(([n, c]) => `<span><i style="background:var(--${c})"></i>${n}</span>`).join("")}</div>` : "";
  return `<div class="cols">${leg}<div class="crow">${cols}</div>${o.vs ? `<div class="dax"><span></span><span>값 = ${o.vs}</span></div>` : ""}</div>`;
}

// 100번 중 몇 번: 맨 위 회색 '평소' 막대 + 경우별 막대.  rows: {label, v, base, n, sub}
function rateDots(rows, o = {}) {
  // 100번 중 몇 번이었나: 맨 왼쪽 회색 '평소' 막대와 키를 비교
  rows = rows.filter((r) => r.v != null);
  if (!rows.length) return "";
  const base = rows.find((r) => r.base != null)?.base;
  const few = (r) => r.n != null && r.n < 30 ? "⚠ 기록 적음" : "";
  const groups = [...(base != null ? [{ label: o.baseLabel || "평소", sub: "아무 종목·아무 날", bars: [{ v: base, base: true }] }] : []),
    ...rows.map((r) => ({ label: r.label, sub: [base ? `평소의 ${num(r.v / base, 1)}배` : "", few(r)].filter(Boolean).join(" · "), bars: [{ v: r.v }] }))];
  return colBars(groups, { unit: "번", count: true, vs: "100번 중 몇 번", color: (b) => b.base || base == null ? "faint" : b.v > base * 1.1 ? "up" : b.v < base * 0.9 ? "down" : "sub" });
}

// 속설 결과 막대: 같은 날 다른 종목들보다 몇 % 더(덜). 운으로도 나올 만한 작은 차이면 회색 + '근거 부족'.  rows: {label, sub, x, se, head}
function forest(rows, o = {}) {
  rows = rows.filter((r) => r.head || r.x != null);
  if (!rows.length) return "";
  const M = Math.max(o.min || 1, ...rows.filter((r) => r.x != null).map((r) => Math.abs(r.x))) * 1.1;
  const pos = (v) => 50 + (v / M) * 50;
  const body = rows.map((r) => {
    if (r.head) return `<div class="fh">${r.head}</div>`;
    const sig = r.se ? Math.abs(r.x) >= 2 * r.se - 1e-9 : false;   // 판정의 '우연이 아님'(|t|≥2)과 같은 기준
    const col = !sig ? "faint" : r.x > 0 ? "up" : "down";
    const a = pos(Math.min(0, r.x)), b = pos(Math.max(0, r.x));
    return `<div class="db"><div class="dl">${esc(r.label)}${r.sub ? `<small>${r.sub}</small>` : ""}</div>
      <div class="dt"><i class="z"></i><span style="left:${a}%;width:${Math.max(0.8, b - a)}%;background:var(--${col})"></span></div>
      <b class="dv ${sig ? cls(r.x) : ""}">${signed(r.x, 1, o.unit || "%")}<small class="vs">${o.vs || "다른 종목보다"}</small></b></div>`;
  }).join("");
  return `<div class="dbars">${body}<div class="dax"><span>← ${(o.axis || ["말과 반대로", "말대로"])[0]}</span><span>${(o.axis || ["말과 반대로", "말대로"])[1]} →</span></div>
    <p class="hint">색 막대 = 운으로 보기 어려운 차이. 회색 막대 = 차이가 작아서 운인지 실력인지 아직 구분이 안 됨(근거 부족).</p></div>`;
}

// 급등일 종가(0) 대비 그 뒤 흐름: 1·3·5·10일 뒤 가운데 값을 선으로
function flowPath(pts) {
  pts = pts.filter((p) => p.v != null);
  if (!pts.length) return "";
  const all = [{ d: 0, v: 0, up: null }, ...pts];
  const W = 320, H = 132, L = 14, R = 14, T = 22, B = 34;
  const M = Math.max(1, ...all.map((p) => Math.abs(p.v))) * 1.25;
  // 0·1·3·5·10일을 같은 간격으로 (날짜 비율대로 두면 앞쪽 글자가 겹침)
  const xi = Object.fromEntries(all.map((p, i) => [p.d, i]));
  const X = (d) => L + 18 + (xi[d] / (all.length - 1)) * (W - L - R - 36), Y = (v) => T + (1 - (v + M) / (2 * M)) * (H - T - B);
  const line = all.map((p, i) => `${i ? "L" : "M"}${X(p.d).toFixed(1)},${Y(p.v).toFixed(1)}`).join("");
  const dots = all.map((p) => `<circle cx="${X(p.d)}" cy="${Y(p.v)}" r="4" fill="var(--${p.d === 0 ? "text" : p.v >= 0 ? "up" : "down"})" stroke="var(--card)" stroke-width="2"/>
    <text x="${X(p.d)}" y="${p.v >= 0 ? Y(p.v) - 9 : Y(p.v) + 16}" text-anchor="middle" class="fp-v">${p.d === 0 ? "급등일" : signed(p.v, 1, "%")}</text>
    <text x="${X(p.d)}" y="${H - 14}" text-anchor="middle" class="fp-x">${p.d === 0 ? "그날 종가" : p.d + "일 뒤"}</text>
    ${p.up != null ? `<text x="${X(p.d)}" y="${H - 2}" text-anchor="middle" class="fp-u">${num(p.up, 0)}/100번↑</text>` : ""}`).join("");
  return `<svg class="fpath" viewBox="0 0 ${W} ${H}" role="img" aria-label="급등일 종가 대비 그 뒤 가운데 값 흐름">
    <line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" class="fp-z"/><path d="${line}" class="fp-l"/>${dots}</svg>`;
}

/* ---------------- 급등주 복기 ---------------- */

// 자료는 장 마감 뒤에 나오므로, 급등 '전날' 저녁까지 후보였어야 다음 날 아침에 살 수 있다 → 그것만 성공
const VERDICT = { early: ["미리 잡음", "good"], sameday: ["당일 마감 뒤 — 이미 늦음", "ok"], late: ["뒤늦게 잡음", "ok"], missed: ["놓침", "bad"] };

function moverCard(m) {
  const [vlab, vcls] = VERDICT[m.verdict];
  const maxNet = Math.max(1, ...m.timeline.map((t) => Math.abs(t.net || 0)));
  const cells = m.timeline.map((t) => {
    const a = t.net == null ? 0 : Math.min(1, Math.abs(t.net) / maxNet);
    const bg = t.net == null ? "var(--neutral-bg)" : t.net > 0 ? `rgba(229,72,77,${0.15 + 0.75 * a})` : `rgba(59,130,246,${0.15 + 0.75 * a})`;
    return `<div class="tc${t.d === m.surge ? " surge" : ""}" title="${ymd(t.d)} 등락 ${signed(t.chg, 1, "%")} · 큰손 ${t.net == null ? "–" : signed(t.net, 0, "억")} · 거래 ${num(t.mult, 1)}배${t.cand.length ? " · " + t.cand.join("·") + " 후보" : ""}">
      <span class="tb" style="background:${bg}"></span><small class="${cls(t.chg)}">${t.chg == null ? "" : Math.round(t.chg)}</small>${t.cand.length ? `<i>●</i>` : ""}</div>`;
  }).join("");
  const early = m.early.length ? m.early.map((e) => `<li><b>${e.lead}일 먼저</b> ${esc(e.label)} <small>(${ymd(e.first).slice(5)})</small></li>`).join("")
    : `<li class="na">급등 전에 미리 보인 신호가 없었음</li>`;
  return `<li class="fit-${vcls === "good" ? "good" : vcls === "ok" ? "ok" : "bad"}"><div class="row"><button type="button" class="lnk" data-stock="${m.code}"><b>${esc(m.name)}</b></button>
      <span><b class="up">하루 ${signed(m.surge_chg, 1, "%")}</b> <small>5일 ${signed(m.r5, 1, "%")}</small> <span class="tag ${vcls === "good" ? "fresh" : vcls === "ok" ? "stay" : "known"}">${vlab}</span></span></div>
    <small class="mfacts">급등 시작 ${ymd(m.surge).slice(5)} (${signed(m.surge_chg, 1, "%")}) · ${esc(m.how)}</small>
    ${m.vol ? `<small class="mfacts">급등 전 평소 하루 움직임 ${num(m.vol.atr_pct, 1)}% → 급등한 날 ${signed(m.vol.rise, 1, "%")} = 평소의 <b>약 ${num(m.vol.x, 0)}배</b>${m.vol.x >= 8 ? " (평소엔 조용하던 종목이 크게 튐)" : m.vol.x < 4 ? " (원래 잘 출렁이는 종목)" : ""}${infoBtn("move_x")}</small>${infoBox("move_x")}` : ""}
    <div class="tl">${cells}</div>
    <div class="tl-lab"><span>${ymd(m.timeline[0].d).slice(5)}</span><span>막대 색 = 큰손 순매수(빨강 삼·파랑 팖) · 숫자 = 그날 등락% · ● 우리 후보 · 테두리 = 급등 시작</span><span>${ymd(m.timeline.at(-1).d).slice(5)}</span></div>
    <ul class="early">${early}</ul></li>`;
}

function renderReplay() {
  const rp = state.data.replay, el = $("#replay-body");
  if (!el) return;
  if (!rp) { el.innerHTML = `<div class="empty">이 날짜는 복기 자료가 없습니다.</div>`; if ($("#research-body")) $("#research-body").innerHTML = ""; return; }
  const v = rp.validation;
  const vtable = v ? `<table class="score"><thead><tr><th>신호</th><th>급등한 종목 (100개 중)</th><th>평소의 몇 배</th></tr></thead><tbody>
    <tr><th>아무 신호 없이 (평소)</th><td>${num(v.base, 1)}%</td><td><small>${num(v.base_n)}건</small></td></tr>
    ${v.rows.map((r) => `<tr><th>${esc(r.label)}</th><td>${r.rate == null ? "–" : num(r.rate, 1) + "%"}<br><small>${num(r.n)}건</small></td><td>${r.lift == null ? "–" : r.lift + "배"}</td></tr>`).join("")}</tbody></table>` : "";
  const vt = v ? `<h3 class="sub">어떤 신호가 급등을 앞섰나 <small>${ymd(v.from).slice(5)}~${ymd(v.to).slice(5)}</small>${infoBtn("signal_check")}</h3>${infoBox("signal_check")}
    ${take((() => { const ok = v.rows.filter((r) => r.n >= 30 && r.lift != null).sort((p, q) => q.lift - p.lift);
      return ok.length && ok[0].lift >= 1.5 ? `‘${esc(ok[0].label)}’ 신호가 뜬 종목은 아무 종목보다 ${ok[0].lift}배 자주 급등했어요.`
        : "아직 어떤 신호도 급등을 확실히 미리 알려 주진 못했어요 (아무 종목이나 고른 것과 비슷)."; })())}
    <div class="tile wide"><div class="chart-cap">이 신호가 뜬 종목 100개 중, ${v.fwd}일 안에 하루 +${v.hit}% 넘게 오른 날이 있었던 종목 수</div>
      ${rateDots(v.rows.map((r) => ({ label: r.label, v: r.rate, base: v.base, n: r.n, sub: `${num(r.n)}건` })), { baseLabel: "아무 종목" })}
      ${asTable(vtable)}</div>
    <p class="hint">맨 위 회색 막대(아무 종목이나 골랐을 때)보다 긴 빨간 막대면 그 신호가 실제로 급등을 미리 알려 줬다는 뜻. 기간이 약 ${v.days}일로 짧아 참고용이고, 매일 다시 계산해요.</p>` : "";
  const fo = rp.follow, frows = fo ? fo.rows.filter((r) => r.n) : [];
  const fbase = frows.find((r) => r.key === "base") || {};
  const fcases = frows.filter((r) => r.key !== "base");
  const ftable = `<table class="score"><thead><tr><th>경우</th><th>다음 날도 오름</th><th>3일 안 또 급등</th><th>하루 쉬고 다시</th><th>시가→3일</th></tr></thead><tbody>
    ${frows.map((r) => `<tr><th>${esc(r.label)}<br><small>${num(r.n)}건</small></th><td>${num(r.next_up, 0)}%</td><td>${num(r.again3, 0)}%</td><td>${num(r.rest_again, 0)}%</td><td>${signed(r.h3, 1, "%")}</td></tr>`).join("")}</tbody></table>`;
  const ft = frows.length > 1 ? `<h3 class="sub">급등한 다음엔 어떻게 됐나 <small>${ymd(fo.from).slice(5)}~${ymd(fo.to).slice(5)} 실제 기록</small>${infoBtn("follow")}</h3>${infoBox("follow")}
    ${take((() => { const big = fcases.find((r) => r.key === "big"), two = fcases.find((r) => r.key === "big2");
      if (!big || !fbase.again3) return "";
      let t = `하루 +${fo.rules.big}% 넘게 급등한 종목은 100번 중 ${num(big.again3, 0)}번이 3일 안에 또 급등했어요 (평소엔 ${num(fbase.again3, 0)}번). 위아래로 크게 출렁이는 상태라는 뜻이에요. 그런데 다음 날 아침에 따라 샀다면 3일 뒤 평균 ${signed(big.h3, 1, "%")} — 남는 게 거의 없었어요.`;
      if (two && two.n >= 30 && two.h3 < -2) t += ` 이틀 연속 +${fo.rules.big}%였던 종목은 평균 ${signed(two.h3, 1, "%")}로 손해였어요.`;
      return t; })())}
    <div class="tile wide"><div class="chart-cap">급등 뒤 3일 안에, 하루 +${fo.rules.again}% 넘게 또 오른 날이 있었던 횟수</div>
      ${rateDots(fcases.map((r) => ({ label: r.label, v: r.again3, base: fbase.again3, n: r.n, sub: `${num(r.n)}건` })), { baseLabel: "평소" })}
      <div class="chart-cap">다음 날은 쉬었다가(제자리·하락), 그다음 이틀 안에 다시 +${fo.rules.rebound}% 넘게 오른 횟수</div>
      ${rateDots(fcases.map((r) => ({ label: r.label, v: r.rest_again, base: fbase.rest_again, n: r.n })), { baseLabel: "평소" })}
      <div class="chart-cap">${kindTag(false)}그런데 따라 샀다면? 우리가 실제로 살 수 있는 다음 날 아침에 사서 3일 뒤, 주가가 평균 몇 % 올랐나</div>
      ${colBars([{ label: "평소", sub: "아무 종목·아무 날", bars: [{ v: fbase.h3, base: true }] },
        ...fcases.map((r) => ({ label: r.label, sub: `100번 중 ${num(r.h3_win, 0)}번 이익${r.n < 30 ? " · ⚠ 기록 적음" : ""}`, bars: [{ v: r.h3 }] }))], { vs: "주가가 오른(내린) %" })}
      ${asTable(ftable)}</div>
    ${(fo.splits || []).length > 1 ? (() => {
      const all = fo.splits[0];
      const rest = fo.splits.slice(1).map((r) => ({ label: r.label, v: r.h3 != null && all.h3 != null ? r.h3 - all.h3 : null, n: r.n,
        sub: `${num(r.n)}번 · 100번 중 ${num(r.h3_win, 0)}번 이익` })).sort((p, q) => (q.v ?? -99) - (p.v ?? -99));
      const stable = `<table class="score"><thead><tr><th>그날 모양</th><th>3일 안 또 급등</th><th>다음 날 아침 사서 3일 뒤 (가격 %)</th><th>이익 낸 횟수 (100번 중)</th></tr></thead><tbody>
        ${fo.splits.map((r) => `<tr><th>${esc(r.label)}<br><small>${num(r.n)}건</small></th><td>${num(r.again3, 0)}%</td><td>${signed(r.h3, 1, "%")}</td><td>${num(r.h3_win, 0)}%</td></tr>`).join("")}</tbody></table>`;
      return `<h3 class="sub">어떤 급등이 더 이어졌나 <small>${fo.rules.big >= 20 ? `하루 +${fo.rules.big}%↑` : `+${fo.rules.mid}%↑`} 급등 ${num(all.n)}번을 그날 모양으로 나눔</small>${infoBtn("follow_split")}</h3>${infoBox("follow_split")}
      ${take((() => { const ok = rest.filter((r) => r.n >= 30 && r.v != null); if (!ok.length) return "";
        const good = ok.filter((r) => r.v >= 1).slice(0, 2), bad = ok.filter((r) => r.v <= -1).slice(-1);
        return (good.length ? `${good.map((r) => `‘${esc(r.label)}’`).join(", ")} 급등이 더 잘 이어졌어요.` : "어떤 모양도 확실히 더 잘 이어지진 않았어요.") +
          (bad.length ? ` 반대로 ‘${esc(bad[0].label)}’는 못했어요.` : ""); })())}
      <div class="tile wide"><div class="chart-cap">${kindTag(true)}다음 날 아침에 사서 3일 뒤 주가 변화가, 모든 급등의 평균(${signed(all.h3, 1, "%")})보다 몇 % 더 좋았나</div>
        ${divBars(rest, { axis: ["급등 전체보다 못함", "더 나음"], vs: "평균보다" })}${asTable(stable)}</div>
      <p class="hint">예: +2.4% = 모든 급등 평균보다 2.4% 더 올랐다는 뜻. ⚠ 표시는 30번이 안 돼 참고만.</p>`;
    })() : ""}` : "";
  el.innerHTML = `<p class="hint">${rp.rules.r5 ? `최근 5일 동안 크게 오른 종목(5일 +${rp.rules.r5}% 또는 하루 +${rp.rules.d1}%)을` : `최근 5일 중 하루에 +${rp.rules.d1}% 넘게 급등한 종목을`} 거꾸로 따라가 봅니다. 급등 전에 어떤 신호가 며칠 먼저 있었는지, 우리가 언제 잡았는지 보여 줘요.${infoBtn("replay")}</p>${infoBox("replay")}<p class="hint kdleg">${kindTag(false)} = 그 종목 주가가 실제로 오르내린 % · ${kindTag(true)} = 같은 기간 지수나 다른 종목보다 몇 % 더(덜) 올랐나 (숫자 아래에 무엇과 비교했는지 적혀 있어요)</p>
    ${rp.movers.length ? `<ul class="fit movers">${rp.movers.slice(0, 4).map(moverCard).join("")}</ul>` : `<p class="hint">최근 5일 급등주가 없습니다.</p>`}
    ${rp.movers.length > 4 ? `<details class="rules"><summary>급등주 ${rp.movers.length - 4}개 더 보기</summary><ul class="fit movers">${rp.movers.slice(4).map(moverCard).join("")}</ul></details>` : ""}
    <p class="hint">급등 뒤 흐름·가진 종목이 급등했을 때·신호 검증은 <a href="#research">연구 탭</a>에서 볼 수 있어요.</p>`;
  const rb = $("#research-body");
  if (rb) rb.innerHTML = `<p class="hint kdleg">${kindTag(false)} = 그 종목 주가가 실제로 오르내린 % · ${kindTag(true)} = 같은 기간 지수나 다른 종목보다 몇 % 더(덜) 올랐나</p>${holdBlock(rp.follow && rp.follow.hold)}${ft}${vt}${preBlock(rp.precursor)}${waveBlock(rp.wave3)}`;
}

/* '3파처럼 보이면' 그 뒤 실제 흐름: 상승장·하락장 따로, 기간 앞·뒤 */
function waveSketch() {
  // 0→1→2→3 모양 (설명용 그림)
  const pts = [[8, 62], [70, 30], [105, 46], [190, 8]];
  const lab = [["0", 8, 74], ["1", 70, 24], ["2", 105, 58], ["3 (지금)", 172, 8]];
  return `<svg class="wsk" viewBox="0 0 220 80" role="img" aria-label="3파처럼 보이는 모양"><polyline points="${pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="var(--up)" stroke-width="2"/>
    <line x1="70" x2="215" y1="30" y2="30" stroke="var(--sub)" stroke-dasharray="3 3" stroke-width="1"/><text x="214" y="27" text-anchor="end" font-size="8" fill="var(--sub)">1의 꼭대기</text>
    ${lab.map(([t, x, y]) => `<text x="${x}" y="${y}" font-size="9" fill="var(--text)" text-anchor="middle">${t}</text>`).join("")}</svg>`;
}
function waveBlock(w) {
  if (!w || !w.parts) return "";
  const P = w.parts, mk = w.mk_now, fw = 10;
  const rows = [["all", "전체"], ["up", "상승장 때"], ["down", "하락장 때"], ["a", "기간 앞 절반"], ["b", "기간 뒤 절반"]].filter(([k]) => P[k] && P[k].exc10 != null);
  const cur = P[mk], mkNow = mk === "up" ? "상승장" : "하락장";
  const tk = cur && (cur.verdict === "down" ? `지금은 ${mkNow}이에요. 지난 기록에선 ${MK_NAME[mk]} 3파처럼 보인 종목이 그 뒤 ${fw}일 동안 다른 종목보다 ${signed(cur.exc10, 1, "%")} — 크게 오른 걸 일부라도 확정해 둔 쪽이 나았던 셈이에요.`
    : cur.verdict === "up" ? `지금은 ${mkNow}이에요. 지난 기록에선 ${MK_NAME[mk]} 3파처럼 보인 종목이 그 뒤에도 다른 종목보다 ${signed(cur.exc10, 1, "%")} 더 올랐어요.`
    : `지금은 ${mkNow}이에요. ${MK_NAME[mk]} 3파처럼 보인 뒤 흐름은 다른 종목과 차이가 운인지 아직 구분이 안 돼요 (근거 부족).`);
  const tbl = `<table class="score"><thead><tr><th></th><th>건수</th><th>5일 뒤 (다른 종목보다)</th><th>10일 뒤</th><th>10일 안 −${w.rules.dd}%↓ (100번 중)</th></tr></thead><tbody>
    ${rows.map(([k, l]) => { const x = P[k]; return `<tr><th>${l}</th><td>${num(x.n)}</td><td>${signed(x.exc5, 1, "%")}<br><small>${chance(x.t5)}</small></td><td>${signed(x.exc10, 1, "%")}<br><small>${chance(x.t10)}</small></td><td>${num(x.dd, 0)}번<br><small>평소 ${num(x.dd_base, 0)}번</small></td></tr>`; }).join("")}</tbody></table>`;
  const H = w.hold || {}, hd = H[mk];
  const hk = hd ? (hd.verdict === "sell" ? `가진 종목이 ${mkNow}에서 3파처럼 보였을 때, 20일 더 들고 있었다면 평균 ${signed(hd.h20, 1, "%")} (보통 ${signed(hd.med20, 1, "%")}, 100번 중 ${num(hd.up20, 0)}번만 그날보다 올라 있었음) — 그날 파는 쪽이 나았어요.`
    : `가진 종목이 ${mkNow}에서 3파처럼 보였을 때, 20일 더 들고 있었다면 평균 ${signed(hd.h20, 1, "%")}지만 보통은 ${signed(hd.med20, 1, "%")} (100번 중 ${num(hd.up20, 0)}번만 그날보다 올라 있었음). 대부분은 빠지고 몇몇이 크게 올라 평균을 끌어올렸어요 — 절반만 파는 게 둘 사이 절충이에요.`) : "";
  const methods = [["sell", "그날 다 팔기", () => 0], ["half20", "절반 팔고 20일", (x) => x.half20], ["h20", "20일 더 들고 있기", (x) => x.h20], ["trail", `고점보다 −${w.rules.trail}% 빠지면 팔기`, (x) => x.trail]];
  const holdChart = H.up && H.down ? `<div class="chart-cap">${kindTag(false)}가진 종목이 3파처럼 보인 날 마감 가격 기준 — 팔기 방법별 평균 주가 변화 (그날 다 팔면 0)</div>
      ${colBars(methods.map(([k, l, f]) => ({ label: l, bars: [{ v: f(H.up), mk: "up" }, { v: f(H.down), mk: "down" }] })), { vs: "그날 마감 가격보다 몇 %", legend: [["상승장 때", "faint"], ["하락장 때", "sub"]], color: (b) => b.mk === "up" ? "faint" : "sub" })}
      <p class="hint">20일 더 들고 있었을 때 — 상승장: 보통 ${signed(H.up.med20, 1, "%")} · 100번 중 ${num(H.up.up20, 0)}번 올라 있음 · 그사이 가장 높을 때 평균 ${signed(H.up.best, 1, "%")} / 하락장: 보통 ${signed(H.down.med20, 1, "%")} · 100번 중 ${num(H.down.up20, 0)}번 · 가장 높을 때 ${signed(H.down.best, 1, "%")}. ${H.down.n < 30 || H.up.n < 30 ? "⚠ 건수가 적은 쪽은 운일 수 있음." : ""}</p>` : "";
  return `<h3 class="sub">3파처럼 보이면 팔아야 하나? <small>${ymd(w.from).slice(2)}~${ymd(w.to).slice(2)}, 엘리엇 파동을 느슨하게</small>${infoBtn("wave3")}</h3>${infoBox("wave3")}
    ${hk ? take(hk) : tk ? take(tk) : ""}
    <div class="tile wide"><div class="chart-cap">이런 모양을 찾았어요 — 지금 ${num(w.n_now)}종목이 이렇게 보여요</div>${waveSketch()}
      ${holdChart}
      <div class="chart-cap">${kindTag(true)}참고: 이 모양이 나온 날 새로 샀다면, ${fw}일 뒤 주가가 같은 날 다른 종목들보다 몇 % 더 올랐나</div>
      ${forest(rows.map(([k, l]) => { const x = P[k]; return { label: l + (k === mk ? " ← 지금" : ""), sub: `${num(x.n)}번 · 100번 중 ${num(x.win10, 0)}번 이익`, x: x.exc10, se: x.t10 ? Math.abs(x.exc10 / x.t10) : null }; }), { axis: ["다른 종목보다 못함", "더 오름"], vs: "다른 종목보다" })}
      <div class="chart-cap">${fw}일 안에 그날 마감보다 −${w.rules.dd}% 넘게 빠진 적이 있었던 횟수 (4파 조정처럼)</div>
      ${rateRows(rows.filter(([k]) => k === "up" || k === "down").map(([k, l]) => ({ label: l, v: P[k].dd, col: P[k].dd > P[k].dd_base * 1.1 ? "down" : "faint", sub: `같은 장 평소 ${num(P[k].dd_base, 0)}번` })), P.all.dd_base, "평소 (전체)")}
      ${asTable(tbl)}</div>
    <p class="hint">모양 정하는 법: 마감 가격이 평소 움직임의 3배(5~25%)만큼 꺾여야 꼭대기·바닥으로 셉니다. 오름(1) → 1의 20~90%만 되돌림(2, 1의 시작보다 위) → 1의 꼭대기를 넘고 1의 0.8배 넘게 오르는 중(3). 파동을 정확히 세는 게 아니라 ‘그렇게 보이는’ 정도라, 같은 차트도 사람마다 다르게 셀 수 있어요. 매수·매도 신호가 아니라 지난 기록이에요.</p>`;
}

/* 급등 전조 찾기: 앞 기간에서 찾고 뒤 기간에서 다시 확인. 규칙은 자동으로 안 바꿈 */
const PRE_SHORT = { squeeze: "움직임 줄어듦", near_high: "60일 고점 근처", deep_dip: "크게 빠진 뒤", prior_surge: "최근 20일 급등 이력",
  big_drop: "오늘 −10%↓", up3: "조용히 3일 오름", vol_creep: "가격 그대로·거래만 늘어남", vol_spike: "오늘 거래 폭발", thin: "거래 적은 종목", cheap: "2,000원 미만" };
const PRE_V = { pass: ["확인됨", "fresh"], vol_only: ["출렁이는 종목이라 그런 것", "stay"], first_only: ["앞 기간에서만 — 뒤엔 안 맞음", "known"],
  less: ["오히려 덜 급등", "known"], none: ["차이 없음", "known"], few: ["기록 적음", "known"] };
const preLabel = (k) => k.split("+").map((x) => PRE_SHORT[x] || x).join(" + ");
// 가로 막대: 100번 중 몇 번, 세로 선 = 평소
function rateRows(rows, base, baseLabel = "평소") {
  const M = Math.max(base * 1.2, ...rows.map((r) => r.v || 0)) * 1.08;
  const row = (label, sub, v, col, isBase) => `<div class="rd${isBase ? " rbase-row" : ""}"><div class="dl">${esc(label)}${sub ? `<small>${sub}</small>` : ""}</div>
    <div class="rt"><span class="rbar" style="width:${(v / M * 100).toFixed(1)}%;background:var(--${col})"></span><i class="rbase" style="left:${(base / M * 100).toFixed(1)}%"></i></div>
    <b class="dv">${num(v, 1)}번<small class="vs">100번 중</small></b></div>`;
  return `<div class="dbars">${row(baseLabel, "아무 종목·아무 날 (비교 기준)", base, "faint", true)}${rows.map((r) => row(r.label, r.sub, r.v, r.col, false)).join("")}
    <div class="dax"><span></span><span><i class="rbase-leg"></i>${baseLabel}</span></div></div>`;
}
function preBlock(p) {
  if (!p) return "";
  const b = p.base, all = [...p.rows, ...(p.pairs || [])];
  const ok = all.filter((r) => r.verdict === "pass");
  const singles = p.rows.filter((r) => r.b && r.b.n);
  const vtag = (r) => { const [t, c] = PRE_V[r.verdict] || ["", "known"]; return `<span class="tag ${c}">${t}</span>`; };
  const rowOf = (r) => ({ label: preLabel(r.key), v: r.b.rate, col: r.verdict === "pass" ? "up" : r.verdict === "vol_only" ? "sub" : "faint",
    sub: `${vtag(r)} 평소의 ${num(r.b.lift, 1)}배 · 출렁임 비슷한 종목의 ${num(r.b.adj, 1)}배${r.b.n < 300 ? ` · ${num(r.b.n)}건` : ""}` });
  const money = ok.filter((r) => r.exc5 != null);
  const goodMoney = money.filter((r) => r.exc5_t != null && r.exc5_t >= 2);
  const tk = !ok.length ? "앞·뒤 기간 모두에서 급등을 미리 알려 준 모양은 아직 없어요."
    : `급등이 더 잦았던 모양: ${ok.slice(0, 3).map((r) => `‘${preLabel(r.key)}’`).join(", ")}${ok.length > 3 ? ` 등 ${ok.length}개` : ""}. ` +
      (goodMoney.length ? `그중 ${goodMoney.map((r) => `‘${preLabel(r.key)}’`).join(", ")}은 그날 마감에 샀어도 다른 종목보다 나았어요.`
        : "하지만 그날 마감에 샀다면 5일 뒤 다른 종목보다 나았던 건 없어요 — 급등이 잦다는 건 크게 빠지는 날도 잦다는 뜻이었어요.");
  const tbl = `<table class="score"><thead><tr><th>모양</th><th>앞 기간 (100번 중)</th><th>뒤 기간 (100번 중)</th><th>출렁임 비슷한 종목 대비</th><th>5일 뒤 다른 종목보다</th></tr></thead><tbody>
    <tr><th>평소</th><td>${num(b.a.rate, 1)}번</td><td>${num(b.b.rate, 1)}번</td><td>–</td><td>–</td></tr>
    ${all.filter((r) => r.a && r.b).map((r) => `<tr><th>${esc(preLabel(r.key))}<br><small>${(PRE_V[r.verdict] || [""])[0]}</small></th><td>${r.a.rate == null ? "–" : num(r.a.rate, 1) + "번"}<br><small>${num(r.a.n)}건 · ${r.a.lift ?? "–"}배</small></td><td>${r.b.rate == null ? "–" : num(r.b.rate, 1) + "번"}<br><small>${num(r.b.n)}건 · ${r.b.lift ?? "–"}배</small></td><td>${r.a.adj ?? "–"}배 / ${r.b.adj ?? "–"}배</td><td>${signed(r.exc5, 1, "%")}</td></tr>`).join("")}</tbody></table>`;
  return `<h3 class="sub">급등 전조 찾기 <small>${ymd(p.from).slice(2)}~${ymd(p.to).slice(2)}, 하루 +${p.rules.hit}%↑가 ${p.rules.fwd}일 안에</small>${infoBtn("precursor")}</h3>${infoBox("precursor")}
    ${take(tk)}
    <div class="tile wide"><div class="chart-cap">이 모양이 보인 종목 100번 중, ${p.rules.fwd}일 안에 하루 +${p.rules.hit}% 넘게 오른 날이 있었던 횟수 (뒤 기간 ${ymd(b.b.from).slice(5)}~${ymd(b.b.to).slice(5)} = 확인용)</div>
      ${rateRows(singles.map(rowOf).sort((x, y) => y.v - x.v), b.b.rate)}
      ${p.vol_ready ? "" : `<p class="hint">⏳ 거래대금 모양(가격 그대로·거래만 늘어남, 오늘 거래 폭발, 거래 적은 종목)은 긴 거래 기록을 쌓는 중이라 다음 수집부터 나와요.</p>`}
      ${(p.pairs || []).length ? `<details class="rules"><summary>두 모양이 같이 보였을 때 (${num(p.n_pairs)}개 조합 시험 — 여럿을 시험할수록 운으로 통과하는 게 섞여서 더 엄하게 봄)</summary>
        ${rateRows(p.pairs.filter((r) => r.b && r.b.rate != null).map(rowOf), b.b.rate)}</details>` : ""}
      ${money.length ? `<div class="chart-cap">${kindTag(true)}그런데 그날 마감 가격에 샀다면? 5일 뒤 주가가 같은 날 다른 종목들보다 몇 % 더 올랐나 (비용 뺌)</div>
        ${forest(money.map((r) => ({ label: preLabel(r.key), sub: `100번 중 ${num(r.ret5_win, 0)}번 이익`, x: r.exc5, se: r.exc5_t ? Math.abs(r.exc5 / r.exc5_t) : null })), { axis: ["다른 종목보다 못함", "더 나음"], vs: "다른 종목보다" })}` : ""}
      ${asTable(tbl)}</div>
    <p class="hint">기간을 반으로 나눠 앞에서 찾은 모양이 뒤 기간에도 맞았을 때만 ‘확인됨’이에요. 원래 크게 출렁이는 종목은 급등도 잦아서, 출렁임이 비슷한 종목끼리 견줘도 1.3배 넘게 잦아야 해요. 확인돼도 필터에 자동으로 넣지 않아요 — 넣을지는 직접 정하세요.</p>`;
}

/* 가진 종목이 급등했을 때: 급등일 종가 기준 그 뒤 10일 (언제 가장 높았나·팔기 방법 비교) */
const HOLD_G = { all: "모든 급등", big: "상한가 근처", hot: "거래 몰린 급등", quiet: "조용한 첫 급등" };
const HOLD_DESC = {
  all: "하루에 +20% 넘게 오른 날 전부",
  big: "하루에 +29% 넘게 (상한가 근처까지) 오른 날만",
  hot: "+20% 넘게 오르면서, 그날 거래대금이 평소(20일 평균)의 5배 넘게 몰린 날 — 사람들이 한꺼번에 달려든 급등",
  quiet: "+20% 넘게 올랐지만 거래는 평소의 3배가 안 되고, 그 전 5일 동안은 별로 안 오른(+10% 미만) 날 — 아직 소문이 덜 난 급등" };
// 예전 기록(급등 = +8%, 큰 급등 = +15%)도 그 기록의 기준대로 설명
function holdDesc(k, rules) {
  const min = (rules && rules.min) ?? 8;
  if (k === "big" && !(rules && rules.limit)) return "하루에 +15% 넘게 오른 날만";
  return (HOLD_DESC[k] || "").replaceAll("+20%", `+${min}%`);
}
const HOLD_EXIT = { open1: "다음 날 아침 첫 가격에 팖", a1: "다음 날 마감 때 팖", a3: "3일 더 들고 팖", a5: "5일 더 들고 팖", a10: "10일 더 들고 팖",
  trail_low: "전날 최저가가 깨지는 날 팖", trail_pk: "최고점에서 7% 빠지면 팖" };
let holdG = "all";
try { holdG = localStorage.getItem("holdG") || "all"; } catch (e) { /* 무시 */ }

function holdBlock(h) {
  if (!h || !h.groups || !Object.keys(h.groups).length) return "";
  if (!h.groups[holdG]) holdG = "all" in h.groups ? "all" : Object.keys(h.groups)[0];
  const g = h.groups[holdG], a = g.after;
  const sgn = (v) => `<b class="${cls(v)}">${signed(v, 1, "%")}</b>`;
  // 보통(가운데 값)이 가장 좋았던 팔기 방법
  const ex = Object.entries(g.exits);
  const best = ex.slice().sort((p, q) => q[1].med - p[1].med)[0][0];
  const table = `<table class="score"><thead><tr><th>팔기 방법</th><th>평균 (가격 %)</th><th>보통 (가격 %)</th><th>더 비싸게 판 횟수 (100번 중)</th></tr></thead><tbody>
      ${ex.map(([k, v]) => `<tr><th>${HOLD_EXIT[k] || k}</th><td>${sgn(v.avg)}</td><td>${sgn(v.med)}</td><td>${num(v.up, 0)}%</td></tr>`).join("")}</tbody></table>`;
  const meds = [1, 3, 5, 10].map((d) => [d, a["a" + d].med]);
  const peak = meds.slice().sort((p, q) => q[1] - p[1])[0];
  const hTake = (peak[1] <= 0
    ? `보통은 급등한 날이 꼭대기였어요. 그 뒤로 조금씩 내려가 10일 뒤엔 보통 ${signed(a.a10.med, 1, "%")}.`
    : `보통은 ${peak[0]}일쯤 더 들고 간 게 나았어요 (보통 ${signed(peak[1], 1, "%")}).`) +
    ` 그리고 100번 중 ${num(g.giveback, 0)}번은 10일 안에 오른 만큼 다 내줬어요 (급등 전 가격 아래로).`;
  return `<h3 class="sub">가진 종목이 급등했다면 — 언제 팔았나 <small>실제 기록 ${num(g.n)}번</small>${infoBtn("hold")}</h3>${infoBox("hold")}
    <p class="hint">내가 가진 종목이 하루에 크게 오른 날, 그 뒤 주가가 어떻게 됐는지 지난 기록을 모아 봤어요. 어떤 급등을 볼지 고르세요.</p>
    <div class="seg" role="tablist">${Object.keys(h.groups).map((k) => `<button type="button" data-holdg="${k}" aria-selected="${k === holdG}">${HOLD_G[k] || k}</button>`).join("")}</div>
    <p class="hint seldesc"><b>${HOLD_G[holdG]}</b> = ${holdDesc(holdG, h.rules)} · 이런 날 ${num(g.n)}번</p>
    ${take(hTake)}
    <div class="tile wide"><div class="chart-cap">${kindTag(false)}급등한 날 마감 가격을 0으로 두고, 그 뒤 주가가 몇 % 오르고 내렸나 (보통의 경우)</div>
      ${flowPath([1, 3, 5, 10].map((d) => ({ d, v: a["a" + d].med, up: a["a" + d].up })))}
      <p class="hint">위 숫자(−0.9% 등) = 주가가 오르고 내린 정도. '보통' = 결과를 줄 세웠을 때 한가운데 (몇 종목 폭등·폭락에 안 흔들림). 아래 '42/100번↑' = 100번 중 42번은 그날 주가가 급등한 날보다 높았다는 뜻.</p></div>
    <div class="tile wide"><div class="chart-cap">${kindTag(false)}이렇게 팔았다면, 급등한 날 마감 때 바로 판 것보다 가격을 몇 % 더(덜) 받았나 (보통의 경우)</div>
      ${divBars(ex.map(([k, v]) => ({ label: HOLD_EXIT[k] || k, v: v.med, mark: k === best ? "✓" : "", sub: `100번 중 ${num(v.up, 0)}번 이득` })), { unit: "%", axis: ["바로 판 게 나음", "들고 간 게 나음"], vs: "주가" })}
      ${asTable(table)}</div>
    <p class="hint">✓ = 이 기간 보통 가장 나았던 방법. 장 분위기에 따라 달라지고, 매도 추천이 아니라 지난 기록이에요.</p>`;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("button[data-holdg]");
  if (!b) return;
  holdG = b.dataset.holdg;
  try { localStorage.setItem("holdG", holdG); } catch (err) { /* 무시 */ }
  renderReplay();
});

/* ---------------- 주식 속설 검증 ---------------- */

// 원리(왜 사람들이 그렇게 믿나)는 고정 설명, 판정과 숫자는 매일 다시 계산한 실제 기록
const MYTH_WHY = {
  vp_break: "그 가격대에 산 사람이 많으면, 주가가 거기까지 올라올 때마다 '본전이니 팔자'는 매물이 나와 막힙니다. 그걸 다 받아 내고 넘어서면 위에 팔 사람이 적어 가벼워진다는 생각.",
  new_high: "사람들은 최근 최고가를 기준점으로 삼아 '너무 올랐다'며 망설입니다(기준점 효과). 그래서 신고가를 뚫어도 바로 따라붙지 않고 뒤늦게 따라오니, 오히려 신고가에 사라는 말.",
  gap: "아침에 좋은·나쁜 소식으로 흥분해 크게 벌어져 시작해도, 흥분이 식으면 원래 가격으로 돌아간다는 생각.",
  down5: "며칠씩 계속 빠지면 겁먹고 던진 물량이 다 나와 '너무 싸다'며 사는 사람이 생긴다는 생각 (과매도 반등).",
  hype: "거래가 폭발하고 다들 이야기할 때는 살 사람이 이미 다 샀다는 뜻이라, 그때 따라 사면 늦는다는 생각 ('소문에 사서 뉴스에 팔아라'와 같은 뿌리).",
};
const MYTH_VERDICT = { true: ["맞았음", "fresh"], false: ["반대로 나옴", "known"], none: ["근거 부족", "stay"], few: ["건수 부족", "stay"],
  shaky_true: ["맞는 듯하나 불안정", "stay"], shaky_false: ["반대인 듯하나 불안정", "stay"],
  weak_true: ["약하게 맞음", "fresh"], weak_false: ["약하게 반대", "known"] };
const MK_NAME = { up: "상승장 때", down: "하락장 때" };
// 우연인가: 날짜로 묶은 t (|t|≥2면 우연으로 보기 어려움)
const chance = (t) => t == null ? "" : Math.abs(t) >= 3 ? "우연일 가능성 매우 낮음" : Math.abs(t) >= 2 ? "우연일 가능성 낮음" : "우연과 구분 안 됨";
MYTH_WHY.insider = "회사 사정을 가장 잘 아는 임원·대주주가 자기 돈으로 주식을 더 산다면, 앞으로 좋아질 걸 안다는 신호라는 생각. 다만 스톡옵션·상속처럼 시장에서 산 게 아닌 것도 섞여 있어요.";
MYTH_WHY.buyback = "회사가 자기 주식을 사면 시장에 도는 주식이 줄고, '우리 주식이 싸다'는 회사의 판단이기도 하다는 생각. 다만 '사겠다'는 발표일 뿐 실제로 다 사지 않는 경우도 있어요.";
MYTH_WHY.major = "이미 5% 넘게 가진 큰손이 장에서 더 사들인다면 뭔가 알고 있거나 경영권을 노린다는 생각.";
MYTH_WHY.rumor = "좋은 소식(실적·리포트)이 나오기 전에 소문을 듣고 미리 산 사람들이, 정작 소식이 나오면 '이제 다 알려졌다'며 판다는 생각. 그래서 소식 전에 이미 많이 오른 종목은 뉴스 뒤에 힘이 빠진다는 말.";
const SEG_NAME = { kospi: "코스피", kosdaq: "코스닥", large: "대형 (1조↑)", mid: "중형 (3천억~1조)", small: "소형 (3천억↓)" };

// 같은 날 전 종목 평균 대비 (위아래 5% 뺀 평균)과 이긴 비율 — 판정의 기준
const xs = (p) => p && p.n ? `같은 날 산 다른 종목들보다 3일 뒤 주가가 <b class="${cls(p.x3)}">${signed(p.x3, 1, "%")}</b> 더 오름 · 100번 중 ${num(p.beat3, 0)}번 이김${p.t3 != null ? ` · <small>${chance(p.t3)}</small>` : ""}` : "없음";

// 상승장 때 / 하락장 때 따로 (시장 = 전 종목 평균 흐름이 20일 평균 위·아래)
function mkLines(x) {
  if (!x.by_mk) return "";
  return Object.entries(MK_NAME).map(([k, lab]) => {
    const q = x.by_mk[k];
    if (!q) return "";
    const [vl, vc] = MYTH_VERDICT[q.verdict] || MYTH_VERDICT.none;
    let body;
    if (x.kind === "gap") body = q.n ? `갭 ${num(q.n)}번 · 다른 날보다 ${signed(q.diff, 0, "%p")} 더 메워짐` : "없음";
    else if (x.kind === "pair") body = q.rumor && q.rumor.n ? `소문 ${signed(q.rumor.x3, 1, "%p")} (${num(q.rumor.n)}번) vs 소문 없음 ${signed(q.quiet.x3, 1, "%p")} (${num(q.quiet.n)}번)` : "없음";
    else body = q.n ? `${num(q.n)}번 · ${xs(q)}` : "없음";
    return `<li class="mk"><b>${lab}</b> <span class="tag ${vc}">${vl}</span> ${body}</li>`;
  }).join("");
}

function robustLine(p) {
  if (!p || !p.n) return "";
  const warn = [];
  if (p.top5 != null && p.top5 > 50) warn.push(`<b class="down">몇 종목 쏠림</b>`);
  const h = p.halves || [];
  if (h.length === 2 && h[0] != null && h[1] != null && h[0] * h[1] < 0 && Math.min(Math.abs(h[0]), Math.abs(h[1])) >= 0.5) warn.push(`<b class="down">기간 따라 반대</b>`);
  if (p.day_max > 25) warn.push(`<b class="down">하루에 몰림</b>`);
  return `<li class="rob">${num(p.n)}번 · ${num(p.stocks)}종목 · ${num(p.days)}일에 걸침 · 위 5종목 몫 ${p.top5 == null ? "–" : num(p.top5, 0) + "%"} · 가장 많은 하루 ${num(p.day_max, 0)}%
    · 앞 절반 ${signed(h[0], 1, "%p")} / 뒤 절반 ${signed(h[1], 1, "%p")}${warn.length ? ` → ${warn.join(" · ")}` : " → 고르게 퍼짐"}</li>`;
}

function segTable(seg) {
  if (!seg) return "";
  const rows = Object.entries(SEG_NAME).filter(([k]) => seg[k]).map(([k, lab]) => {
    const v = seg[k];
    return `<tr><th>${lab}<br><small>${num(v.n)}번${v.n < 30 ? " · 적음" : ""}</small></th><td><b class="${v.n < 30 ? "" : cls(v.x3)}">${signed(v.x3, 1, "%")}</b></td><td>${num(v.beat3, 0)}번</td></tr>`;
  }).join("");
  return `<details class="hold"><summary>나눠 보기 — 어디서 맞고 어디서 안 맞았나</summary><table class="score"><thead><tr><th>묶음</th><th>다른 종목보다 3일 뒤 (가격 %)</th><th>이긴 횟수 (100번 중)</th></tr></thead><tbody>${rows}</tbody></table></details>`;
}

// 속설대로인 방향을 오른쪽(+)으로 맞춘 점과 표준오차 (파는 쪽 속설·소문/뉴스는 부호를 뒤집음, 갭은 '더 메워진 비율')
function mythPoint(x, q) {
  if (!q) return null;
  if (x.kind === "gap") return q.diff == null ? null : { x: q.diff, se: q.z ? Math.abs(q.diff / q.z) : null, n: q.n };
  if (x.kind === "pair") {
    const a = q.rumor, b = q.quiet;
    if (!a || !b || a.x3 == null || b.x3 == null) return null;
    return { x: -(a.x3 - b.x3), se: a.se3 != null && b.se3 != null ? Math.hypot(a.se3, b.se3) : null, n: a.n };
  }
  if (q.x3 == null) return null;
  return { x: x.kind === "sell" ? -q.x3 : q.x3, se: q.se3, n: q.n };
}

function mythRows(x) {
  const all = x.kind === "pair" ? { rumor: x.rows.at(-1).rumor, quiet: x.rows.at(-1).quiet } : x;
  return [["전체", all], ["상승장 때", x.by_mk && x.by_mk.up], ["하락장 때", x.by_mk && x.by_mk.down]].map(([lab, q]) => {
    const p = mythPoint(x, q);
    const vq = lab === "전체" ? x.verdict : q && q.verdict;
    return p ? { label: lab, sub: `${num(p.n)}번 · ${(MYTH_VERDICT[vq] || MYTH_VERDICT.few)[0]}`, ...p } : null;
  }).filter(Boolean);
}

function mythCard(x, base) {
  const [vl, vc] = MYTH_VERDICT[x.verdict] || MYTH_VERDICT.none;
  const sg = (v) => `<b class="${cls(v)}">${signed(v, 1, "%")}</b>`;
  let rec = "";
  if (x.kind === "gap") {
    const side = (v, lab) => v && v.n ? `<li>${lab} ${num(v.n)}번 — 그날 안에 메워짐 <b>${num(v.same_day, 0)}%</b>${v.after != null ? ` · 마감 때도 벌어져 있던 ${num(v.after_n)}번은 다음 4일 안에 ${num(v.after, 0)}% 메워짐 (갭 없이 같은 만큼 벌어진 날은 ${num(v.base, 0)}%)` : ""}</li>` : "";
    rec = `<ul class="plain">${side(x.up, "위로 갭")}${side(x.down, "아래로 갭")}${x.z != null ? `<li><small>갭 쪽이 ${signed(x.diff, 0, "%p")} · ${chance(x.z)}</small></li>` : ""}${mkLines(x)}</ul>`;
  } else if (x.kind === "pair") {
    rec = `<table class="score"><thead><tr><th>뉴스 종류</th><th>소문 있었음<br><small>뉴스 전 10일 +10%↑</small></th><th>소문 없었음</th></tr></thead><tbody>
      ${x.rows.map((r) => `<tr><th>${esc(r.label)}</th>${[r.rumor, r.quiet].map((p) => `<td>${p && p.n ? `<b class="${p.n < 30 ? "" : cls(p.x3)}">${signed(p.x3, 1, "%p")}</b><br><small>${num(p.n)}번 · 이긴 ${num(p.beat3, 0)}%</small>` : "–"}</td>`).join("")}</tr>`).join("")}
      </tbody></table><p class="hint">숫자 = 뉴스 다음 날 아침 첫 가격에 샀을 때 같은 날 다른 종목보다 3일 뒤 몇 %p. '소문 있었음' 쪽이 낮으면 속설이 맞는 것.${x.pre_run != null ? ` 소문 쪽은 뉴스 전 10일 평균 ${signed(x.pre_run, 1, "%")} 올라 있었음.` : ""}</p>
      <ul class="plain">${robustLine(x.rows.at(-1).rumor)}${mkLines(x)}</ul>`;
  } else if (x.n) {
    rec = `<ul class="plain"><li>${xs(x)}</li>${mkLines(x)}
      <li><small>다른 종목과 비교 안 한 그냥 수익률: 3일 뒤 평균 ${sg(x.h3)} (100번 중 ${num(x.h3_win, 0)}번 이익) · 5일 ${sg(x.h5)} — 평소 ${sg(base.h3)} (${num(base.h3_win, 0)}번)</small></li>
      ${x.next_up != null ? `<li><small>다음 날 바로 오른 횟수 100번 중 ${num(x.next_up, 0)}번 (평소 ${num(x.base_next_up, 0)}번)</small></li>` : ""}
      ${robustLine(x)}
      ${(x.subs || []).filter((s) => s.n).map((s) => `<li>${esc(s.label)} ${num(s.n)}번${s.n < 30 ? " (적어서 참고만)" : ""}: ${xs(s)}</li>`).join("")}</ul>${segTable(x.seg)}`;
  } else rec = `<p class="hint">이 기간엔 이런 날이 없었어요.</p>`;
  const isGap = x.kind === "gap";
  rec = `<div class="chart-cap">${kindTag(true)}${isGap ? "갭이 아닌 날(같은 만큼 벌어진 날)보다, 4일 안에 원래 가격으로 돌아온 횟수가 100번 중 몇 번 더 많았나" : "같은 날 산 다른 종목들보다 3일 뒤 주가가 몇 % 더 올랐나 — 말대로 됐으면 오른쪽"}</div>
    ${colBars(mythRows(x).map((r) => ({ label: r.label, sub: r.sub, bars: [{ v: r.x, sig: r.se ? Math.abs(r.x) >= 2 * r.se - 1e-9 : false }] })),
      { unit: isGap ? "번" : "%", vs: isGap ? "100번 중 몇 번 더 메워졌나" : "다른 종목보다 더 오른(덜 오른) % — 위로 클수록 말대로",
        color: (b) => !b.sig ? "faint" : b.v > 0 ? "up" : "down" })}
    <p class="hint">색 막대 = 운으로 보기 어려운 차이, 회색 = 아직 근거 부족.</p>${asTable(rec, "자세한 숫자 보기")}`;
  const sell = x.kind === "sell" || x.kind === "pair";
  const say = { true: sell ? "이 기간엔 정말 그런 경우 따라 사면 다른 종목보다 못했어요." : x.kind === "gap" ? "같은 거리만큼 벌어진 다른 날보다 실제로 더 잘 돌아왔어요." : "이 기간엔 같은 날 다른 종목보다 정말 나았어요.",
    false: sell ? "이 기간엔 오히려 따라 산 게 다른 종목보다 나았어요." : x.kind === "gap" ? "갭이 아닌 날보다 오히려 덜 돌아왔어요 — 갭 방향으로 더 가는 편." : "이 기간엔 오히려 같은 날 다른 종목보다 못했어요.",
    none: x.kind === "gap" ? "자주 메워지긴 하지만, 주가가 원래 출렁여서 그런 정도 — 갭이라서 특별하진 않았어요." : "같은 날 다른 종목과 거의 같았어요 — 이것만으로 사고팔 이유는 안 됐어요.",
    weak_true: "우연은 아닌 것 같지만 차이가 작아요 — 이것 하나로 사고팔기엔 약하고, 다른 신호와 겹칠 때 참고할 정도.",
    weak_false: "우연은 아닌 것 같지만 작게 반대로 나왔어요 — 속설을 믿고 움직이면 조금씩 손해 보는 쪽.",
    shaky_true: "평균은 맞는 쪽이지만 몇 종목에 쏠렸거나 기간에 따라 달라 믿기 어려워요.",
    shaky_false: "평균은 반대쪽이지만 몇 종목에 쏠렸거나 기간에 따라 달라 믿기 어려워요.",
    few: "이런 경우가 아직 적어(30번·20종목·8일 미만) 판단을 미뤄요." }[x.verdict] || "";
  return `<li><div class="row"><b>“${esc(x.title)}”</b><span class="tag ${vc}">${vl}</span></div>
    <p class="mwhy"><span class="rule">원리</span> ${esc(MYTH_WHY[x.key] || "")}</p>
    <small>확인한 것: ${esc(x.event)}</small>
    <div class="mrec"><span class="now">실제 기록</span>${rec}<p class="msay">${say}</p></div></li>`;
}

function renderMyths() {
  const el = $("#myth-body");
  if (!el) return;
  const m = state.data.replay && state.data.replay.myths;
  if (!m || !m.items) { el.innerHTML = `<div class="empty">이 날짜는 속설 검증 자료가 없습니다.</div>`; return; }
  el.innerHTML = `<p class="hint">흔히 도는 주식 격언을 최근 ${ymd(m.from).slice(5)}~${ymd(m.to).slice(5)} 실제 주가로 확인해요. 그런 날 다음 날 아침에 샀다면, <b>같은 날 산 다른 종목들보다</b> 더 벌었나로 따져요 (시장 전체가 오르내린 효과는 빼려고). 한두 종목 덕분인지, 기간 앞뒤로 같은지도 봐요.${infoBtn("myths")}</p>${infoBox("myths")}
    ${take((() => { const pick = (ks) => m.items.filter((x) => ks.includes(x.verdict)).map((x) => `‘${esc(x.title)}’`);
      const yes = pick(["true", "weak_true"]), no = pick(["false", "weak_false"]);
      return [yes.length ? `말대로 된 편: ${yes.join(", ")}` : "", no.length ? `반대로 나온 편: ${no.join(", ")}` : "",
        "나머지는 아직 운인지 구분할 만큼 기록이 쌓이지 않았어요"].filter(Boolean).join(". ") + "."; })())}
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}한눈에 — 말대로 됐나? (그런 날 다음 날 아침에 산 종목이, 같은 날 산 다른 종목들보다 3일 뒤 주가가 몇 % 더 올랐나)</div>
      ${forest(m.items.filter((x) => x.kind !== "gap").flatMap((x) => {
        const [vl, vc] = MYTH_VERDICT[x.verdict] || MYTH_VERDICT.few;
        return [{ head: `“${esc(x.title)}” <span class="tag ${vc}">${vl}</span>` }, ...mythRows(x)];
      }))}
      ${(() => { const g = m.items.find((x) => x.kind === "gap"); if (!g) return ""; const [vl, vc] = MYTH_VERDICT[g.verdict] || MYTH_VERDICT.few;
        return `<p class="hint">“갭은 메워진다” <span class="tag ${vc}">${vl}</span> — 단위가 달라 아래 카드에 따로 그렸어요.</p>`; })()}
    </div>
    <p class="hint">상승장·하락장은 ${m.mk_basis === "kospi" ? "코스피가 20일 평균 위·아래인 날" : "전 종목 평균 흐름이 20일 평균 위·아래인 날"}로 나눴어요${m.mk_days ? ` (이 기간 상승장 ${m.mk_days.up}일 · 하락장 ${m.mk_days.down}일)` : ""}. '늦었다', '뉴스에 팔아라'처럼 사지 말라는 말도, 말대로 됐으면 오른쪽에 오게 맞췄어요.</p>
    <ul class="fit myths">${m.items.map((x) => mythCard(x, m.base)).join("")}</ul>
    <p class="hint">장 분위기가 바뀌면 판정도 바뀔 수 있어 매일 다시 계산해요. 지금 기간은 하락장이 섞여 있습니다. 매수·매도 추천이 아닙니다.</p>`;
}

// 종목 팝업: 이 종목에 지금 해당하는 속설 (60일 종가·매물대·52주 고가로 판단)
function mythNow(c, vp, fin) {
  const m = state.data && state.data.replay && state.data.replay.myths;
  if (!m || !c || c.length < 20) return "";
  const it = Object.fromEntries(m.items.map((x) => [x.key, x]));
  const v = c.filter((x) => x != null), last = v.at(-1), prev = v.at(-2);
  const hits = [];
  const prior = v.slice(0, -1);
  if (prior.length >= 40 && last > Math.max(...prior) && !(prev > Math.max(...prior.slice(0, -1)))) hits.push(["new_high", `오늘 종가가 최근 ${v.length - 1}일 최고 종가를 넘음`]);
  let dn = 0;
  for (let i = v.length - 1; i > 0 && v[i] < v[i - 1]; i--) dn++;
  if (dn >= 5) hits.push(["down5", `${dn}일 연속 내림`]);
  if (vp && vp.b) {
    const step = (vp.hi - vp.lo) / vp.b.length, topHi = vp.lo + step * (vp.top + 1);
    if (prev <= topHi && last > topHi) hits.push(["vp_break", `가장 많이 거래된 가격대(${num(Math.round(topHi))}원 아래)를 오늘 넘음`]);
  }
  const near = fin && fin.high52 ? (last / fin.high52 - 1) * 100 : null;
  if (!hits.length && near == null) return "";
  const rows = hits.map(([k, why]) => {
    const x = it[k];
    const [vl] = x ? MYTH_VERDICT[x.verdict] || MYTH_VERDICT.none : ["–"];
    return `<li>${esc(why)} → “${esc(x ? x.title : k)}” <b>${vl}</b>${x && x.n ? ` (실제 기록: 같은 날 다른 종목보다 3일 뒤 ${signed(x.x3, 1, "%p")})` : ""}</li>`;
  }).join("");
  return `<h3 class="sub">지금 해당하는 속설 <small>자세히는 '속설' 구역</small></h3>
    <ul class="plain">${rows || "<li>오늘 해당하는 속설 없음</li>"}${near != null ? `<li>52주 최고가 ${num(fin.high52)}원까지 ${near >= 0 ? "넘어섬 (신고가)" : `${num(-near, 1)}% 남음`}${near > -5 && near < 0 ? " — 사람들이 기준점으로 보는 가격 바로 아래" : ""}</li>` : ""}</ul>`;
}

/* ---------------- 아침 요약 ---------------- */

const FG_KO = { "extreme fear": "극도의 공포", fear: "공포", neutral: "중립", greed: "탐욕", "extreme greed": "극도의 탐욕" };
const FG_ZONES = [[25, "#2563eb", "극도의 공포"], [45, "#60a5fa", "공포"], [55, "#a3a3a3", "중립"], [75, "#fb923c", "탐욕"], [100, "#dc2626", "극도의 탐욕"]];
const fgColor = (v) => (FG_ZONES.find(([t]) => v <= t) || FG_ZONES[4])[1];
const fgWord = (v) => (FG_ZONES.find(([t]) => v <= t) || FG_ZONES[4])[2];
// 아침 요약 한 칸: 이름·날짜 → 값 → ▲▼ 변화 (오르면 빨강, 내리면 파랑 — 좋고 나쁨이 아니라 방향)
function mCell(x, common) {
  const up = x.change > 0, dn = x.change < 0, c = up ? "up" : dn ? "down" : "";
  const dv = Math.abs(x.value - x.prev);
  const delta = x.how === "diff" ? `${up ? "▲" : dn ? "▼" : ""} ${num(Math.abs(x.change), 3)}` : `${up ? "▲" : dn ? "▼" : ""} ${num(dv, dv >= 100 ? 0 : 2)} (${signed(x.change, 2, "%")})`;
  const own = x.date !== common ? ` <em>${x.date.slice(5).replace("-", "/")}</em>` : "";   // 묶음의 기준 날짜와 다를 때만
  return `<div class="mc" title="${esc(x.desc || "")}"><small>${esc(x.name)}${own}</small>
    <b>${num(x.value, x.value >= 10000 ? 0 : x.value >= 10 ? 2 : 3)}<i>${esc(x.unit || "")}</i></b><span class="${c}">${delta}</span></div>`;
}
function fgBlock(fg) {
  if (!fg || fg.score == null) return "";
  // 반원 바늘: 0(왼쪽) ~ 100(오른쪽)
  const R = 70, cx = 90, cy = 82, pt = (v, r = R) => { const a = Math.PI * (1 - v / 100); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; };
  let from = 0;
  const arcs = FG_ZONES.map(([to, col]) => { const [x0, y0] = pt(from + 0.6), [x1, y1] = pt(to - 0.6); from = to;
    return `<path d="M${x0.toFixed(1)},${y0.toFixed(1)} A${R},${R} 0 0 1 ${x1.toFixed(1)},${y1.toFixed(1)}" stroke="${col}" stroke-width="16" fill="none"/>`; }).join("");
  const [nx, ny] = pt(fg.score, R - 18);
  const gauge = `<svg class="fgg" viewBox="0 0 180 96" role="img" aria-label="공포·탐욕 ${fg.score}">${arcs}
    <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="var(--text)" stroke-width="3" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="5" fill="var(--text)"/>
    <text x="14" y="95" font-size="9" fill="var(--sub)">0</text><text x="160" y="95" font-size="9" fill="var(--sub)">100</text></svg>`;
  const chip = (v) => v == null ? "–" : `<span class="fgc" style="background:${fgColor(v)}">${fgWord(v)}</span>`;
  const cmp = [["전날", fg.prev], ["1주 전", fg.week_ago], ["1달 전", fg.month_ago], ["1년 전", fg.year_ago]].filter(([, v]) => v != null)
    .map(([l, v]) => { const d = fg.score - v; return `<tr><th>${l}</th><td><b>${num(v, 1)}</b></td><td>${chip(v)}</td><td class="${cls(d)}">${d > 0 ? "▲" : d < 0 ? "▼" : ""} ${num(Math.abs(d), 1)}</td></tr>`; }).join("");
  const parts = (fg.parts || []).map((p) => `<div class="fgp" title="${esc(p.desc)}"><span class="n">${esc(p.name)}</span>
    <span class="t"><i style="width:${Math.max(2, p.score).toFixed(0)}%;background:${fgColor(p.score)}"></i><em></em></span>
    <b>${num(p.score, 0)}</b><span class="w" style="color:${fgColor(p.score)}">${FG_KO[p.rating] || fgWord(p.score)}</span></div>`).join("");
  const sp = fg.spark || [], n = sp.length, w = 300, h = 60;
  const band = FG_ZONES.map(([to, col], i) => { const lo = i ? FG_ZONES[i - 1][0] : 0; return `<rect x="0" width="${w}" y="${(h - to / 100 * h).toFixed(1)}" height="${((to - lo) / 100 * h).toFixed(1)}" fill="${col}" opacity=".13"/>`; }).join("");
  const line = n > 1 ? tipWrap(`<svg class="fgl" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-label="최근 ${n}일 흐름">${band}<polyline points="${sp.map((v, i) => `${(i / (n - 1) * w).toFixed(1)},${(h - v / 100 * h).toFixed(1)}`).join(" ")}" fill="none" stroke="var(--text)" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`,
    (fg.spark_dates || []).map((d) => d.slice(5).replace("-", "/")), [["공포·탐욕", sp, ""]]) +
    `<div class="barlab"><span style="text-align:left">${(fg.spark_dates || [""])[0].slice(5).replace("-", "/")}</span><span style="text-align:right">${(fg.spark_dates || []).slice(-1)[0]?.slice(5).replace("-", "/") || ""}</span></div>` : "";
  const leg = FG_ZONES.map(([, col, w]) => `<span><i style="background:${col}"></i>${w}</span>`).join("");
  return `<div class="mg fgbox"><div class="mh"><b>CNN 공포·탐욕 지수</b> <small>${fg.date ? fg.date.slice(5).replace("-", "/") + " 기준 · " : ""}0 극도의 공포 ~ 100 극도의 탐욕</small>${infoBtn("fg_cnn")}</div>${infoBox("fg_cnn")}
    <div class="fgrow">
      <div class="fg1">${gauge}<p class="fgs" style="color:${fgColor(fg.score)}"><b>${num(fg.score, 0)}</b> ${FG_KO[fg.rating] || fgWord(fg.score)}</p><div class="fgleg">${leg}</div></div>
      <div class="fg2"><small class="cap">과거와 비교 (화살표 = 지금이 그때보다 높은/낮은 쪽)</small><table class="fgt">${cmp}</table>${line ? `<small class="cap">최근 ${sp.length}거래일 흐름 (바탕색 = 구간)</small>${line}` : ""}</div>
      ${parts ? `<div class="fg3"><small class="cap">구성 지표 ${(fg.parts || []).length}개 <span class="sub">(50 = 중립)</span></small>${parts}</div>` : ""}
    </div></div>`;
}

// 아침 요약 예측 성적: 그날 코스피 '아침 출발'(시가 ÷ 전날 종가) 방향이 맞았나 + 마감까지 같은 방향이었나
function mlogBlock(lg) {
  const rows = Object.entries(lg).filter(([, x]) => x.res).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  if (!rows.length) return "";
  const n = rows.length, hit = rows.filter(([, x]) => x.res.hit).length, hitC = rows.filter(([, x]) => x.res.hit_close).length;
  const TONE = { up: ["상승", "up"], down: ["하락", "down"], neutral: ["방향 없음", ""] };
  const list = rows.slice(0, 10).map(([d, x]) => { const [w, c] = TONE[x.tone] || ["–", ""]; const r = x.res.kospi;
    return `<tr><th>${ymd(d).slice(5)}</th><td class="${c}">${w}</td><td class="${cls(r.open)}">${signed(r.open, 2, "%")}</td><td class="${cls(r.close)}">${signed(r.close, 2, "%")}</td><td>${x.res.hit ? "✓" : "✗"}</td></tr>`; }).join("");
  return `<details class="mg mlog"><summary><b>예측이 맞았나</b> <small>최근 ${n}번 중 아침 출발 방향 <b>${hit}번</b> 맞음 · 마감까지 같은 방향 ${hitC}번${n < 30 ? ` · ⚠ 아직 ${n}번뿐 — 운일 수 있음` : ""}</small></summary>
    <table class="fgt"><thead><tr><th></th><th>예측</th><th>코스피 출발</th><th>마감</th><th></th></tr></thead><tbody>${list}</tbody></table>
    <p class="hint">출발 = 그날 아침 첫 가격이 전날 마감보다 몇 %. '방향 없음' 예측은 출발이 ±0.5% 안이면 맞음으로 셌어요. 장 열리기 전(9시 전)에 만든 예측만 기록해요.</p></details>`;
}

function renderMorning() {
  const m = state.morning, el = $("#morning");
  if (!el) return;
  // 가장 최근 날짜를 볼 때는 늘 보여 준다 (저녁 수집 뒤에도 — 그날 실제 결과와 같이). 지난 날짜를 볼 땐 숨김
  if (!m || !state.data || state.data.base_date !== state.latest || !m.items.length) {
    el.hidden = true;
    return;
  }
  const lg = (state.mlog && state.mlog.days) || {}, res = (lg[m.date] || {}).res;
  const sm = { ...(m.summary || {}) };
  // 주말에 만든 요약이면 '오늘 아침' 대신 '다음 장'으로
  const wd = new Date(`${m.date.slice(0, 4)}-${m.date.slice(4, 6)}-${m.date.slice(6, 8)}T12:00:00+09:00`).getDay();
  if (wd === 0 || wd === 6) sm.text = (sm.text || "").replace("오늘 아침", "다음 장(월요일) 시작");
  const color = sm.tone === "up" ? "var(--up)" : sm.tone === "down" ? "var(--down)" : "var(--text)";
  const KEY = ["ewy", "nasdaq", "sp500", "sox", "vix", "usdkrw"];
  const keyNums = KEY.map((k) => m.items.find((x) => x.key === k)).filter(Boolean).map((x) => {
    const c = x.change > 0 ? "up" : x.change < 0 ? "down" : "";
    return `<div><small>${esc(x.name.replace(" (공포지수)", ""))}</small><b class="${c}">${x.change > 0 ? "▲" : x.change < 0 ? "▼" : ""}${num(Math.abs(x.change), 2)}%</b><small class="faint">${num(x.value, x.value < 100 ? 2 : 0)}</small></div>`;
  }).join("");
  const grp = (g) => m.items.filter((x) => !KEY.includes(x.key) || ["sp500", "nasdaq", "sox", "usdkrw"].includes(x.key)).filter((x) => (x.group || "idx") === g);
  const card = (title, list) => {
    if (!list.length) return "";
    const cnt = {};
    list.forEach((x) => { cnt[x.date] = (cnt[x.date] || 0) + 1; });
    const common = Object.keys(cnt).sort((p, q) => cnt[q] - cnt[p] || (p < q ? 1 : -1))[0];
    return `<div class="mg"><div class="mh"><b>${title}</b> <small>${common.slice(5).replace("-", "/")} 마감</small></div><div class="mcells">${list.map((x) => mCell(x, common)).join("")}</div></div>`;
  };
  el.hidden = false;
  el.innerHTML = `<h2>아침 요약 <small>${m.at.slice(5, 10).replace("-", "/")} ${m.at.slice(11, 16)} · 새벽 미국장 마감 기준</small>${infoBtn("morning")}<span class="mlegend">오름 <b class="up">▲ 빨강</b> · 내림 <b class="down">▼ 파랑</b></span></h2>${infoBox("morning")}
    <div class="tile wide msumbox"><p class="msum" style="color:${color}"><b>${esc(sm.label || "")}</b></p><p class="hint" style="margin:2px 0 8px">${esc(sm.text || "")}</p>
    ${res ? `<p class="mres ${res.hit ? "hit" : "miss"}">${res.hit ? "✓ 맞음" : "✗ 빗나감"} — 실제 코스피 아침 출발 <b class="${cls(res.kospi.open)}">${signed(res.kospi.open, 2, "%")}</b> · 마감 <b class="${cls(res.kospi.close)}">${signed(res.kospi.close, 2, "%")}</b>${res.kosdaq ? ` <small>(코스닥 출발 ${signed(res.kosdaq.open, 2, "%")} · 마감 ${signed(res.kosdaq.close, 2, "%")})</small>` : ""}</p>`
      : m.date <= (state.data.base_date || "") && !sm.stale ? `<p class="hint">실제 결과는 저녁 수집 때 붙어요.</p>` : ""}
    <div class="nums mnums">${keyNums}</div>${eventWarn()}</div>
    ${mlogBlock(lg)}
    <div class="mgrid">${card("주요국 지수", grp("idx"))}${card("금리·환율", grp("rate"))}${card("원자재·암호화폐", grp("cmd"))}</div>
    ${fgBlock(m.fg)}
    <p class="hint">짐작일 뿐, 장이 열리면 다를 수 있어요. 날짜는 각 시장의 현지 마감일 (비트코인·이더리움은 24시간 거래라 한국 아침 값).</p>`;
}

function featureTable(all) {
  // 어느 후보 집단의 계산인지(who)로 나눈다. 리포트처럼 두 집단이 같은 조건 이름을 쓰는 경우가 있어 이름으로 나누면 섞임
  // 예전 기록(who 없음): 저평가 줄은 첫 'v_' 줄부터 끝까지 이어서 붙어 있다
  const firstV = (all || []).findIndex((f) => f.key.startsWith("v_"));
  if ((all || []).some((f) => f.who === "swing" || f.who === "scalp")) {
    return ["scalp", "swing", "value"].map(g => featureTableOf(all.filter(f => f.who === g), TAB_NAME[g] + " 실제 기록", "자료가 없는 조건은 있음·없음 모두에서 제외합니다.")).join("");
  }
  const isValue = (f, i) => (f.who ? f.who === "value" : firstV >= 0 && i >= firstV);
  return featureTableOf((all || []).filter((f, i) => !isValue(f, i)), "스윙·단타 후보") +
    featureTableOf((all || []).filter(isValue), "저평가 후보",
      "싼 종목 중 '주목받는 쪽'이 '아무도 안 보는 쪽'보다 실제로 나았는지 봅니다. '주목 신호 2개 이상'은 10/23 기록부터 셉니다.");
}

function featureTableOf(fs, who, note) {
  if (!fs || !fs.length) return "";
  // 값은 시장 지수 대비 초과 수익, '앞섬'은 지수보다 더 오른 비율
  const cell = (s) => (s ? `<b class="${cls(s.avg)}">${signed(s.avg, 1, "%p")}</b><br><small>앞섬 ${s.win}% · ${s.n}건</small>` : `<span class="na">–</span>`);
  // 한쪽이라도 비어 있는 조건(예: 아직 한 건도 없는 '두 관점 겹침')은 빼고 보여 준다
  const rows = fs.filter((f) => f.yes && f.no).map((f) => `<tr><th>${esc(f.label)}</th><td>${cell(f.yes)}</td><td>${cell(f.no)}</td></tr>`).join("");
  if (!rows) return "";
  const diffs = fs.filter((f) => f.yes && f.no && f.yes.avg != null && f.no.avg != null).map((f) => ({ label: f.label, v: f.yes.avg - f.no.avg,
    n: Math.min(f.yes.n, f.no.n), sub: `있음 ${signed(f.yes.avg, 1, "%p")} (${num(f.yes.n)}건) · 없음 ${signed(f.no.avg, 1, "%p")}` })).sort((p, q) => q.v - p.v);
  return `<h3 class="sub">조건별 성적 <small>${who}, ${fs[0].horizon}일 뒤 시장 지수 대비</small></h3>
    <div class="tile wide"><div class="chart-cap">${kindTag(true)}이 조건이 맞은 후보가, 안 맞은 후보보다 몇 % 더 벌었나 (오른쪽일수록 쓸모 있는 조건)</div>
    ${divBars(diffs, { axis: ["조건 있으면 못함", "있으면 나음"], vs: "없을 때보다" })}
    ${asTable(`<table class="score"><thead><tr><th></th><th>조건 있음</th><th>없음</th></tr></thead><tbody>${rows}</tbody></table>`)}</div>
    <p class="hint">${note ? note + " " : ""}기록이 쌓이면 어떤 조건이 실제로 도움이 됐는지 보입니다. 건수가 적을 때는 참고만 하세요.</p>`;
}

/* ---------------- 업종·제외·상세 ---------------- */

/* ---------------- 테마별 ETF ---------------- */

// ETF 구성 종목과 비중 (상위 10개)
function holdingsDetails(etfs) {
  const withTop = (etfs || []).filter((e) => e.top && e.top.length);
  if (!withTop.length) return "";
  return `<details class="hold"><summary>구성 종목·비중 보기</summary>${withTop.map((e) => `<div class="hl"><b>${esc(e.name)}</b>
    <ol>${e.top.map(([c, n, w]) => `<li><button type="button" class="lnk" data-stock="${c}">${esc(n)}</button><span>${num(w, 1)}%</span></li>`).join("")}</ol></div>`).join("")}</details>`;
}

/* ---------------- 운용사 방향 (액티브 ETF) ---------------- */

const ACT = { new: "새로 담음", add: "늘림", cut: "줄임", out: "모두 뺌" };
let mgrWin = "20";
try { mgrWin = localStorage.getItem("mgrWin") || "20"; } catch (e) { /* 무시 */ }

function mgrRow(r, side) {
  const acts = r.etfs.slice(0, 4).map((e) => `<span>${esc(e.name)} <b class="${side === "buy" ? "up" : "down"}">${ACT[e.act]}${e.chg != null && e.act !== "out" ? ` ${signed(e.chg, 0, "%")}` : ""}</b>${e.w ? ` · 비중 ${num(e.w, 1)}%` : ""}</span>`).join("");
  const sk = (state.data.managers || {}).skill || {};
  const badges = [];
  if (r.persist) badges.push(`<span class="tag ${side === "buy" ? "fresh" : "known"}">${side === "buy" ? "계속 사는 중" : "계속 파는 중"}</span>`);
  if (r.big) badges.push(`<span class="tag stay">비중 크게 담음</span>`);
  if (side === "buy" && r.good) badges.push(`<span class="tag fresh">요즘 잘하는 곳 ${r.good}</span>`);
  const facts = [];
  if (r.sector) facts.push(esc(r.sector));
  if (r.since != null) facts.push(`그 뒤 주가 <b class="${cls(r.since)}">${signed(r.since, 1, "%")}</b>${side === "buy" && r.since >= 15 ? " (이미 많이 오름)" : side === "buy" && r.since < 0 ? " (아직 안 오름)" : ""}`);
  if (r.trust5 != null) facts.push(`투신 5일 <b class="${cls(r.trust5)}">${signed(r.trust5, 0, "억")}</b>`);
  const mtag = (m) => `<span class="tag ${side === "buy" ? "fresh" : "known"}" title="${sk[m] ? `60일 시장보다 ${signed(sk[m].x60, 1, "%p")}` : ""}">${esc(m)}</span>`;
  return `<li><div class="row"><button type="button" class="lnk" data-stock="${r.code}"><b>${esc(r.name)}</b></button>
    <span class="mchips">${r.managers.map(mtag).join("")}</span></div>
    ${badges.length ? `<div class="mbadges">${badges.join("")}</div>` : ""}
    ${facts.length ? `<small class="mfacts">${facts.join(" · ")}</small>` : ""}
    ${r.mixed ? `<small class="hint">⚖ 다른 운용사는 반대로 움직임</small>` : ""}<div class="macts">${acts}${r.etfs.length > 4 ? `<span>외 ${r.etfs.length - 4}개 ETF</span>` : ""}</div></li>`;
}

function renderManagers() {
  const mg = state.data.managers, el = $("#mgr-body");
  if (!el) return;
  if (!mg || !mg.etfs || !mg.etfs.length) { el.innerHTML = `<div class="empty">이 날짜는 운용사 자료가 없습니다.</div>`; return; }
  const mv = (mg.moves || {})[mgrWin] || { buys: [], sells: [] };
  const many = mv.buys.filter((r) => r.n >= 2), one = mv.buys.filter((r) => r.n < 2);
  const since = (mg.windows || {})[mgrWin];
  const perEtf = mg.etfs.map((e) => {
    const m = e["moves_" + mgrWin];
    const list = m == null ? `<small class="na">그때는 자료 없음 (새로 생긴 ETF)</small>`
      : m.length ? m.slice(0, 8).map((x) => `<li><button type="button" class="lnk" data-stock="${x.code}">${esc(x.name)}</button> <b class="${x.act === "new" || x.act === "add" ? "up" : "down"}">${ACT[x.act]}${x.chg != null && x.act !== "out" ? ` ${signed(x.chg, 0, "%")}` : ""}</b></li>`).join("")
      : `<small class="na">바꾼 것 없음</small>`;
    const perf = e.r60 != null && e.b60 != null ? ` · 60일 <b class="${cls(e.r60 - e.b60)}">시장보다 ${signed(e.r60 - e.b60, 1, "%p")}</b>` : "";
    return `<div class="hl"><b>${esc(e.name)}</b> <small>${esc(e.manager)} · ${e.n}종목${perf}</small><ul class="mlist">${list}</ul>
      <details class="hold"><summary>지금 구성 상위 10·비중</summary><ol>${e.top.map(([c, n, w]) => `<li><button type="button" class="lnk" data-stock="${c}">${esc(n)}</button><span>${num(w, 1)}%</span></li>`).join("")}</ol></details></div>`;
  }).join("");
  const sk = Object.entries(mg.skill || {}).sort((a, b) => b[1].x60 - a[1].x60);
  const skillBox = sk.length ? `<h3 class="sub">요즘 잘하는 운용사 <small>최근 60일, KODEX 200보다</small>${infoBtn("mgr_skill")}</h3>${infoBox("mgr_skill")}
    <div class="skill">${sk.map(([m, v]) => `<span class="${v.x60 > 0 ? "good" : "bad"}"><b>${esc(m)}</b> ${signed(v.x60, 1, "%p")}</span>`).join("")}</div>` : "";
  const tilt = (mg.tilt || []);
  const tiltBox = tilt.length ? `<h3 class="sub">운용사들이 늘리는·줄이는 업종 <small>20일</small></h3><div class="tilt">
    ${tilt.slice(0, 4).filter((a) => a.net > 0).map((a) => `<div><b class="up">▲ ${esc(a.sector)}</b> <small>${a.buy.map(esc).join(", ")}</small></div>`).join("")}
    ${tilt.slice(-4).filter((a) => a.net < 0).reverse().map((a) => `<div><b class="down">▼ ${esc(a.sector)}</b> <small>${a.sell.map(esc).join(", ")}</small></div>`).join("")}</div>` : "";
  el.innerHTML = `<p class="hint">읽는 법${infoBtn("managers")} · 액티브 ETF ${mg.etfs.length}개${since ? ` · ${ymd(since).slice(5)} 이후` : ""}</p>${infoBox("managers")}
    ${skillBox}${tiltBox}
    <div class="seg" role="tablist">${["5", "20"].map((w) => `<button type="button" data-mgrwin="${w}" aria-selected="${w === mgrWin}">${w}일 동안</button>`).join("")}</div>
    <h3 class="sub">여러 운용사가 같이 산 종목 <small>${many.length}개</small></h3>
    ${many.length ? `<ul class="fit mgr">${many.slice(0, 5).map((r) => mgrRow(r, "buy")).join("")}</ul>` : `<p class="hint">두 곳 이상이 같이 산 종목은 없습니다.</p>`}
    ${many.length > 5 ? `<details class="rules"><summary>여러 곳이 같이 산 종목 ${Math.min(many.length, 30) - 5}개 더 보기</summary><ul class="fit mgr">${many.slice(5, 30).map((r) => mgrRow(r, "buy")).join("")}</ul></details>` : ""}
    ${one.length ? `<details class="rules"><summary>한 곳만 산 종목 ${one.length}개</summary><ul class="fit mgr">${one.slice(0, 20).map((r) => mgrRow(r, "buy")).join("")}</ul></details>` : ""}
    ${mv.sells.length ? `<details class="rules"><summary>운용사들이 판 종목 ${mv.sells.length}개</summary><ul class="fit mgr">${mv.sells.slice(0, 20).map((r) => mgrRow(r, "sell")).join("")}</ul></details>` : ""}
    <details class="rules"><summary>운용사·ETF별로 보기</summary>${perEtf}</details>
    <p class="hint">운용사도 틀립니다. 여러 곳이 같은 방향일 때 더 의미 있고, 정말 앞서는지는 성적표 '운용사 매수' 줄에서 확인합니다.</p>`;
}

document.addEventListener("click", (e) => {
  const w = e.target.closest("button[data-mgrwin]");
  if (!w) return;
  mgrWin = w.dataset.mgrwin;
  try { localStorage.setItem("mgrWin", mgrWin); } catch (err) { /* 무시 */ }
  renderManagers();
});

const THEME_TONE = { early: "fit-good", strong: "fit-good", watch: "fit-ok", hot: "fit-bad", fading: "fit-bad", weak: "" };

function themeCard(t) {
  const etfs = t.etfs.map((e) => {
    const tr = e.trend;
    if (!tr) return `<li><span>${esc(e.name)}</span><small class="na">시세 없음</small></li>`;
    return `<li><div><a data-stock-detail="${e.code}" href="https://m.stock.naver.com/domestic/stock/${e.code}" target="_blank" rel="noopener">${esc(e.name)}</a><b class="${cls(tr.r20)}">${signed(tr.r20, 1, "%")}</b></div>
      <small>20일 등락${tr.rel20 != null ? ` · 시장보다 ${signed(tr.rel20, 1, "%p")}` : ""} · 20일 평균 ${tr.above20 ? "위" : "아래"}${tr.value_eok != null ? ` · 거래 ${num(tr.value_eok)}억` : ""}</small></li>`;
  }).join("");
  const top = t.top.map((m) => `${esc(m.name)} <span class="${cls(m.flow_eok)}">${signed(m.flow_eok, 0, "억")}</span>`).join(" · ");
  return `<li class="${THEME_TONE[t.key] || ""}"><div class="row"><b>${esc(t.name)}</b><span>${esc(t.label)}</span></div>
    <div class="tnums"><span>큰손 5일 <b class="${cls(t.flow_eok)}">${signed(t.flow_eok, 0, "억")}</b> <small>(${t.flow_days}/5일 순매수)</small></span>
      <span>넓이 <b>${t.breadth}%</b> <small>(${t.n}종목 중 평균 위)</small></span>
      <span>리포트 <b>${t.reports}</b>${t.fresh ? ` <small class="good">오랜만 ${t.fresh}</small>` : ""}</span></div>
    ${t.warn ? `<p class="hint warn">⚠ ${esc(t.warn)}</p>` : ""}
    <ul class="etfs">${etfs}</ul>
    <small class="tm">돈 많이 들어온 구성 종목: ${top}</small>
    ${holdingsDetails(t.etfs)}</li>`;
}

// 테마 × 날짜 히트맵: 칸 색 = 그날 그 테마에 들어온(빨강)·빠진(파랑) 큰손 돈, 또는 대표 ETF 등락
let heatMode = "flow";
try { heatMode = localStorage.getItem("heatMode") || "flow"; } catch (e) { /* 무시 */ }

function heatColor(v, scale) {
  if (v == null) return "transparent";
  const a = Math.min(1, Math.abs(v) / scale);
  if (a < 0.04) return "var(--neutral-bg)";
  return `color-mix(in srgb, var(${v > 0 ? "--up" : "--down"}) ${Math.round(15 + 85 * a)}%, var(--neutral-bg))`;
}

function heatmap(h) {
  if (!h || !h.rows || !h.rows.length) return "";
  const flow = heatMode === "flow";
  const vals = h.rows.flatMap((r) => (flow ? r.pct : r.ret)).filter((v) => v != null).map(Math.abs).sort((a, b) => a - b);
  // 아주 큰 하루가 나머지를 다 옅게 만들지 않게 상위 5%에서 자른다
  const scale = Math.max(flow ? 0.02 : 1, vals[Math.floor(vals.length * 0.95)] || 1);
  const n = h.days.length;
  // 테마 카드에서 '돈이 한 종목에 몰림'으로 나온 테마는 지도에서도 표시 (업종 전체가 아니라 그 종목 이야기)
  const one = {};
  ((state.data.themes || {}).themes || []).forEach((t) => { const m = /한 종목\(([^)]+)\)/.exec(t.label || ""); if (m) one[t.name] = m[1]; });
  const rows = h.rows.map((r, i) => `<div class="hm-name${one[r.name] ? " one" : ""}" title="${esc(r.name)}${one[r.name] ? ` — 돈이 거의 ${esc(one[r.name])} 한 종목` : ""}">${one[r.name] ? "⚠" : ""}${esc(r.name)}</div>` +
    (flow ? r.pct : r.ret).map((v, j) => `<button type="button" class="hm-c" data-hr="${i}" data-hd="${j}" style="background:${heatColor(v, scale)}" aria-label="${esc(r.name)} ${ymd(h.days[j])}"></button>`).join("")).join("");
  const lab = [0, Math.floor(n / 2), n - 1].map((j) => `<span>${ymd(h.days[j]).slice(5)}</span>`).join("");
  return `<h3 class="sub">테마별 돈 흐름 지도 <small>최근 ${n}일${infoBtn("heat")}</small></h3>${infoBox("heat")}
    <div class="seg" role="tablist"><button type="button" data-heat="flow" aria-selected="${flow}">큰손 돈</button><button type="button" data-heat="ret" aria-selected="${!flow}">ETF 가격</button></div>
    <div class="hm" style="grid-template-columns: minmax(64px, 84px) repeat(${n}, minmax(0, 1fr))">${rows}
      <div></div><div class="hm-days" style="grid-column: span ${n}">${lab}</div></div>
    <div class="hm-leg"><span>${flow ? "팖" : "내림"}</span><i></i><span>${flow ? "삼" : "오름"}</span><small>(가운데 회색 = 0)</small></div>
    ${Object.keys(one).length ? `<p class="hint">⚠ = 돈이 거의 한 종목에 몰린 테마라 업종 전체 흐름이 아님 (${Object.entries(one).map(([t, n]) => `${esc(t)}: ${esc(n)}`).join(", ")})</p>` : ""}
    <p class="hint hm-tip" id="hm-tip">칸을 누르면 그날 값이 나와요. 위에서부터 최근 5일 돈이 많이 들어온 테마 순.</p>`;
}

document.addEventListener("click", (e) => {
  const m = e.target.closest("button[data-heat]");
  if (m) {
    heatMode = m.dataset.heat;
    try { localStorage.setItem("heatMode", heatMode); } catch (err) { /* 무시 */ }
    renderThemes();
    return;
  }
  const c = e.target.closest(".hm-c");
  if (!c) return;
  const h = state.data.themes.heat, r = h.rows[+c.dataset.hr], j = +c.dataset.hd;
  document.querySelectorAll(".hm-c.sel").forEach((x) => x.classList.remove("sel"));
  c.classList.add("sel");
  $("#hm-tip").innerHTML = `<b>${esc(r.name)}</b> ${ymd(h.days[j]).slice(5)} · 큰손 <b class="${cls(r.eok[j])}">${signed(r.eok[j], 0, "억")}</b> <small>(덩치의 ${signed(r.pct[j], 2, "%")})</small> · ETF <b class="${cls(r.ret[j])}">${r.ret[j] == null ? "–" : signed(r.ret[j], 1, "%")}</b>`;
});

function renderThemes() {
  const th = state.data.themes, el = $("#theme-list");
  if (!th || !th.themes || !th.themes.length) { el.innerHTML = `<div class="empty">이 날짜는 테마 ETF 자료가 없습니다.</div>`; return; }
  const main = th.themes.filter((t) => ["early", "strong", "watch"].includes(t.key));
  const rest = th.themes.filter((t) => !main.includes(t));
  const b = (th.bench || {})["069500"];
  el.innerHTML = `${heatmap(th.heat)}<p class="hint">읽는 법${infoBtn("themes")}${b ? ` · 기준: KODEX 200 20일 ${signed(b.r20, 1, "%")}` : ""}</p>${infoBox("themes")}
    ${main.length ? `<ul class="fit themes">${main.slice(0, 4).map(themeCard).join("")}</ul>` : `<p class="hint">지금 돈이 들어오는 테마가 없습니다.</p>`}
    ${main.length > 4 ? `<details class="rules"><summary>돈이 들어오는 테마 ${main.length - 4}개 더 보기</summary><ul class="fit themes">${main.slice(4).map(themeCard).join("")}</ul></details>` : ""}
    ${rest.length ? `<details class="rules"><summary>나머지 테마 ${rest.length}개 (과열·약함·큰손 매도)</summary><ul class="fit themes">${rest.map(themeCard).join("")}</ul></details>` : ""}
    <p class="hint">ETF는 여러 종목을 한 번에 사는 상품이라 한 종목 악재에 덜 흔들립니다. 레버리지·인버스는 뺐습니다. 매수 추천이 아닙니다.</p>`;
}

function renderSectors() {
  const s = state.data.sectors;
  if (!s || (!s.inflow.length && !s.outflow.length)) {
    $("#sector-list").innerHTML = `<div class="empty">이 날짜는 업종 데이터가 없습니다.</div>`;
    return;
  }
  // 들어온 쪽·빠져나간 쪽을 각자 가장 큰 값에 맞춘다
  const scale = (list) => Math.max(1, ...list.map((r) => Math.abs(r.flow_eok)));
  const row = (r, max) => {
    const w = Math.max(2, (Math.abs(r.flow_eok) / max) * 100);
    const names = r.flow_eok > 0 ? r.top : r.bottom;
    return `<div class="sec"><div class="sec-hd"><b>${esc(r.sector)}</b><span class="${cls(r.flow_eok)}">${signed(r.flow_eok, 0, "억")}</span></div>
      <div class="sec-bar"><i style="width:${w}%;background:var(--${r.flow_eok > 0 ? "up" : "down"})"></i></div>
      <small>${r.n}종목 · 5일 등락(가운데 값) <span class="${cls(r.rise_5d)}">${signed(r.rise_5d, 1, "%")}</span>${names.length ? " · " + names.map(esc).join(", ") : ""}</small></div>`;
  };
  $("#sector-list").innerHTML = `<div class="tile wide">${s.inflow.map((r) => row(r, scale(s.inflow))).join("")}</div>` +
    (s.outflow.length ? `<details class="rules"><summary>빠져나간 업종 보기</summary><div class="tile wide">${s.outflow.map((r) => row(r, scale(s.outflow))).join("")}</div></details>` : "");
}

function renderExcluded() {
  const ex = state.data.filter.excluded || [];
  if (!ex.length) { $("#excluded").innerHTML = ""; return; }
  $("#excluded").innerHTML = `<details class="rules"><summary>위험 공시로 뺀 종목 ${ex.length}개</summary><ul class="exlist">` +
    ex.map((x) => `<li><b>${esc(x.name)}</b> <small>${x.reasons.map(esc).join(" / ")}</small></li>`).join("") + `</ul></details>`;
}

function qualityRow(x) {
  const q = x.quality;
  if (!q) return "";
  const it = (k, v) => `<span>${k} <b class="${cls(v)}">${signed(v, 0, "억")}</b></span>`;
  return `<div class="qrow"><small>5일 기관 세부</small>${it("연기금", q.pension_5d)}${it("투신", q.trust_5d)}${it("사모", q.private_5d)}</div>`;
}

function detailBtn(x) {
  return `<button class="more" type="button" data-code="${x.code}">차트·상세 보기</button>`;
}

function lineChart(ch) {
  const series = [["close", "var(--text)", 1.8], ["ma20", "var(--up)", 1.2], ["ma60", "var(--down)", 1.2]];
  const all = series.flatMap(([k]) => ch[k]).filter((v) => v != null);
  const min = Math.min(...all), max = Math.max(...all), w = 320, h = 150, n = ch.close.length;
  const y = (v) => h - 8 - ((v - min) / (max - min || 1)) * (h - 16);
  const lines = series.map(([k, c, sw]) => {
    const pts = ch[k].map((v, i) => (v == null ? null : `${(i / (n - 1)) * w},${y(v)}`)).filter(Boolean).join(" ");
    return `<polyline points="${pts}" fill="none" stroke="${c}" stroke-width="${sw}" vector-effect="non-scaling-stroke" stroke-linejoin="round"/>`;
  }).join("");
  return `${tipWrap(`<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="60일 주가와 이동평균">${lines}</svg>`,
    ch.dates.map(ymd), [["종가", ch.close, ""], ["20일 평균", ch.ma20, ""], ["60일 평균", ch.ma60, ""]])}
    <div class="legend"><span><i style="background:var(--text)"></i>종가</span><span><i style="background:var(--up)"></i>20일 평균선</span><span><i style="background:var(--down)"></i>60일 평균선</span>
    <span class="rng">${num(min)} ~ ${num(max)}</span></div>
    <div class="barlab"><span style="text-align:left">${ymd(ch.dates[0])}</span><span style="text-align:right">${ymd(ch.dates[n - 1])}</span></div>`;
}

// 재무 지표 뜻 (상세의 '지표 설명 보기')
const FIN_INFO = {
  "시가총액": "주가 × 주식 수. 시장이 매기는 회사 전체 값입니다.",
  "PER": "주가 ÷ 주당순이익. 지금 이익으로 회사 값을 몇 년이면 버는지입니다. 낮을수록 싸지만, 이익이 줄 회사는 낮아 보여도 비쌀 수 있습니다. 적자면 계산되지 않습니다.",
  "PBR": "주가 ÷ 주당순자산. 1보다 낮으면 회사가 가진 순자산보다 싸게 거래된다는 뜻입니다.",
  "배당수익률": "1년 배당금 ÷ 주가. 은행 이자처럼 받는 몫입니다.",
  "52주 중 위치": "최근 1년 최저가를 0%, 최고가를 100%로 놓았을 때 지금 주가가 어디쯤인지입니다.",
  "매출액": "물건·서비스를 팔아 들어온 돈 전체입니다. 회사 덩치와 성장을 봅니다.",
  "영업이익": "매출에서 원가·인건비·판매비를 뺀 본업 이익입니다. 마이너스면 본업에서 적자입니다.",
  "당기순이익": "영업이익에 이자·투자 손익·세금 등을 모두 반영한 최종 이익입니다. 일회성 손익이 섞일 수 있습니다.",
  "영업이익률": "영업이익 ÷ 매출. 100원 팔아 몇 원 남기는지입니다. 업종마다 보통 수준이 다릅니다.",
  "ROE": "순이익 ÷ 자기자본. 주주 돈으로 1년에 몇 % 벌었는지입니다. 10% 넘으면 좋은 편으로 봅니다.",
  "부채비율": "부채 ÷ 자기자본. 100%면 빚과 자기 돈이 같다는 뜻입니다. 200% 넘으면 높은 편으로 봅니다(금융·건설 등은 원래 높음).",
};

// 연간 실적 흐름을 문장으로: 실제 값의 방향 + 올해 추정
function finTrend(title, years, vals) {
  const act = years.map((y, i) => [y, vals[i]]).filter(([y, v]) => !y.est && v != null);
  const est = years.map((y, i) => [y, vals[i]]).find(([y, v]) => y.est && v != null);
  if (act.length < 2) return "";
  const yr = (y) => y.label.slice(0, 4);
  const [y0, v0] = act[0], [y1, v1] = act[act.length - 1];
  const prevV = act[act.length - 2][1];
  const pct = /률|ROE|비율/.test(title);
  // 전체 방향과 지난해 방향이 다르면 덧붙인다 (예: 2년 새 늘었지만 지난해엔 줄어듦)
  const lastTurn = () => (act.length > 2 && prevV > 0 && v1 > 0 && Math.sign(v1 - v0) !== Math.sign(v1 - prevV)
    ? `, 다만 ${yr(y1)}년엔 ${Math.abs(Math.round((v1 / prevV - 1) * 100))}% ${v1 >= prevV ? "늘어남" : "줄어듦"}` : "");
  const f = (v) => (pct ? `${num(v, 1)}%` : eokText(v));
  let line;
  if (title === "영업이익" || title === "당기순이익") {
    const neg = act.filter(([, v]) => v < 0).length;
    const prev = act[act.length - 2][1];
    if (neg === act.length) line = `${act.length}년 연속 적자 (${f(v1)})`;
    else if (v1 < 0 && prev >= 0) line = `${yr(y1)}년 적자 전환 (${f(prev)} → ${f(v1)})`;
    else if (v1 >= 0 && prev < 0) line = `${yr(y1)}년 흑자 전환 (${f(prev)} → ${f(v1)})`;
    else if (v1 < 0) line = `적자 지속 (${f(v1)})`;
    else line = `흑자 유지, ${yr(y0)}년 대비 ${v1 >= v0 ? "늘어남" : "줄어듦"} (${f(v0)} → ${f(v1)})${lastTurn()}`;
    if (est) line += est[1] < 0 ? (v1 < 0 ? `. 올해도 적자 전망 (${f(est[1])})` : `. 올해 적자 전환 전망 (${f(est[1])})`)
      : v1 < 0 ? `. 올해 흑자 전환 전망 (${f(est[1])})` : `. 올해 ${est[1] >= v1 ? "늘어날" : "줄어들"} 전망 (${f(est[1])})`;
    return line;
  }
  if (pct) {
    const lvl = title === "부채비율" ? (v1 < 100 ? "낮은 편(안정)" : v1 <= 200 ? "보통" : "높은 편(주의)")
      : title === "ROE" ? (v1 < 0 ? "적자" : v1 < 5 ? "낮은 편" : v1 < 10 ? "보통" : v1 < 20 ? "좋은 편" : "매우 높음")
      : v1 < 0 ? "적자" : v1 < 5 ? "낮은 편" : v1 < 15 ? "보통" : "높은 편";
    const dir = Math.abs(v1 - v0) < 1 ? "비슷" : v1 > v0 ? "오름" : "내림";
    line = `${lvl} (${f(v1)}), ${yr(y0)}년 ${f(v0)}에서 ${dir}`;
    if (est && title !== "부채비율") line += `. 올해 추정 ${f(est[1])}`;
    return line;
  }
  const ch = v0 ? Math.round((v1 / v0 - 1) * 100) : null;
  let streak = 1;
  for (let i = act.length - 1; i > 0 && Math.sign(act[i][1] - act[i - 1][1]) === Math.sign(v1 - act[act.length - 2][1]); i--) streak++;
  line = `${act.length - 1}년 새 ${ch == null ? "" : `${Math.abs(ch)}% `}${v1 >= v0 ? "늘어남" : "줄어듦"} (${f(v0)} → ${f(v1)})` +
    (streak >= 3 ? `, ${streak - 1}년 연속 ${v1 >= act[act.length - 2][1] ? "증가" : "감소"}` : lastTurn());
  if (est) line += `. 올해 추정 ${f(est[1])}로 ${est[1] >= v1 ? (v1 >= prevV ? "더 늘어날" : "다시 늘어날") : (v1 < prevV ? "더 줄어들" : "줄어들")} 전망`;
  return line;
}

// 실적 한 줄 요약: 매출 방향 + 영업이익 상태
function finVerdict(a) {
  const row = (t) => (a.rows.find((r) => r.title === t) || {}).values;
  const lastAct = (vals) => { const v = vals ? a.years.map((y, i) => (!y.est ? vals[i] : null)).filter((x) => x != null) : []; return v; };
  const rev = lastAct(row("매출액")), op = lastAct(row("영업이익"));
  if (rev.length < 2 || op.length < 2) return "";
  const opRow = row("영업이익"), ei = a.years.findIndex((y) => y.est);
  const opEst = ei >= 0 && opRow ? opRow[ei] : null;
  const [tone, text] = finVerdictBase(rev, op);
  // 올해 추정 영업이익이 지난해와 반대 방향이면 덧붙인다
  if (opEst == null) return [tone, text];
  if (tone === "bad" && opEst > op.at(-1)) return ["mid", `${text} (다만 올해는 영업이익 회복 전망)`];
  if (tone === "good" && opEst < op.at(-1)) return ["mid", `${text} (다만 올해는 영업이익 감소 전망)`];
  return [tone, text];
}

function finVerdictBase(rev, op) {
  const revUp = rev.at(-1) >= rev.at(-2), opNow = op.at(-1), opPrev = op.at(-2);
  if (opNow < 0 && !revUp) return ["bad", "매출이 줄고 본업이 적자인 상태 — 실적이 나빠지는 중"];
  if (opNow < 0) return ["mid", "매출은 늘었지만 본업은 아직 적자"];
  if (opPrev < 0) return ["good", "본업이 흑자로 돌아섬 — 실적 회복 중"];
  if (revUp && opNow >= opPrev) return ["good", "매출과 영업이익이 함께 늘고 있음 — 실적 좋아지는 중"];
  if (!revUp && opNow < opPrev) return ["bad", "매출과 영업이익이 함께 줄고 있음 — 실적 둔화"];
  return ["mid", "매출과 이익 방향이 엇갈림"];
}

// 종목 상세의 기업 정보 (네이버 증권, 수집 시점 값)
function companyBlock(x) {
  const p = x.profile;
  if (!p) return "";
  const pos52 = p.high52 && p.low52 && p.high52 > p.low52 ? Math.max(0, Math.min(100, Math.round(((x.close - p.low52) / (p.high52 - p.low52)) * 100))) : null;
  const m = (label, v) => `<div><small>${label}</small><b>${v}</b></div>`;
  const metrics = [
    m("시가총액", eokText(p.cap_eok ?? x.cap_eok)),
    m("PER", (p.per == null ? (p.eps != null && p.eps < 0 ? "적자" : "–") : `${num(p.per, 1)}배`) +
      (p.cns_per != null ? ` <small style="display:inline;font-size:11px">추정 ${p.cns_per < 0 ? "적자" : num(p.cns_per, 1)}</small>` : "")),
    m("PBR", p.pbr == null ? "–" : `${num(p.pbr, 2)}배`),
    m("배당수익률", p.div_yield == null ? "–" : `${num(p.div_yield, 2)}%`),
    m("52주 범위", p.low52 && p.high52 ? `<span style="font-size:12px">${num(p.low52)}~${num(p.high52)}</span>` : "–"),
    m("52주 중 위치", pos52 == null ? "–" : `${pos52}%`),
  ].join("");
  const a = p.annual;
  const fmt = (t, v) => (v == null ? "–" : /률|ROE|비율/.test(t) ? `${num(v, 1)}%` : eokText(v));
  const table = a ? `<table class="score fin"><thead><tr><th></th>${a.years.map((y) => `<th class="${y.est ? "est" : ""}">${esc(y.label.replace(" (추정)", ""))}${y.est ? "<br><small>추정</small>" : ""}</th>`).join("")}</tr></thead>` +
    `<tbody>${a.rows.map((r) => `<tr><th>${esc(r.title)}</th>${r.values.map((v, i) => `<td class="${a.years[i].est ? "est" : ""}">${fmt(r.title, v)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : "";
  const vd = a ? finVerdict(a) : "";
  const trends = a ? a.rows.map((r) => [r.title, finTrend(r.title, a.years, r.values)]).filter(([, t]) => t) : [];
  const flow = trends.length ? `<div class="finflow">${vd ? `<p class="verdict v-${vd[0]}">${esc(vd[1])}</p>` : ""}` +
    `<ul>${trends.map(([t, l]) => `<li><b>${esc(t)}</b> ${esc(l)}</li>`).join("")}</ul></div>` : "";
  const help = `<details class="rules"><summary>지표 설명 보기</summary><ul class="finhelp">${Object.entries(FIN_INFO).map(([k, v]) => `<li><b>${k}</b> ${esc(v)}</li>`).join("")}</ul></details>`;
  return `<div class="company"><h3>기업 정보 <small>네이버 증권 · ${esc((p.as_of || "").slice(5))} 수집 (시총·PER 등은 수집 시점 값)</small></h3>` +
    (p.summary ? `<p class="summary">${esc(p.summary)}</p>` : "") +
    `<div class="nums">${metrics}</div>${expLine(p.exp || x.exp)}${table}${flow}${help}</div>`;
}

/* ---------------- 전체 종목 찾기 ---------------- */

let stocksLoad = null;
const loadStocks = () => (stocksLoad ||= fetch("data/stocks.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null));

function setupSearch() {
  const q = $("#q"), list = $("#q-list");
  if (!q) return;
  q.addEventListener("focus", loadStocks, { once: true });
  q.addEventListener("input", async () => {
    const t = q.value.trim().toLowerCase();
    const db = await loadStocks();
    if (!t || !db) { list.hidden = true; return; }
    const hits = Object.entries(db.stocks)
      .filter(([c, s]) => c.startsWith(t) || s.n.toLowerCase().includes(t))
      .sort((a, b) => (a[1].n.toLowerCase().startsWith(t) ? 0 : 1) - (b[1].n.toLowerCase().startsWith(t) ? 0 : 1) || b[1].cap - a[1].cap)
      .slice(0, 8);
    list.innerHTML = hits.length
      ? hits.map(([c, s]) => `<li><button type="button" data-stock="${c}"><b>${esc(s.n)}</b> <small>${c} · ${s.m === "P" ? "코스피" : "코스닥"}${s.p ? " · 오늘 후보" : ""}</small><span class="${cls(s.ch)}">${signed(s.ch, 1, "%")}</span></button></li>`).join("")
      : `<li class="none">찾는 종목이 없어요 (보통주만, 스팩·우선주 제외)</li>`;
    list.hidden = false;
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-stock]");
    if (b) {
      list.hidden = true;
      q.value = "";
      openStock(b.dataset.stock);
      return;
    }
    if (!e.target.closest(".search")) list.hidden = true;
  });
}

// 종목 하나의 오늘 상태와 탭별 조건 ✓/✗ — 왜 후보에 안 걸렸는지
// 전 종목 차트·재무: 코드 끝자리별 파일을 필요할 때만 받는다
const shardCache = {};
// collector/main.py _shard와 같아야 함: 코드 글자 합 % 16
const shardOf = (code) => String([...code].reduce((a, ch) => a + ch.charCodeAt(0), 0) % 16);
const loadShard = (kind, code) => {
  const k = `${kind}/${shardOf(code)}`;
  return (shardCache[k] ||= fetch(`data/${k}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
};


// 지분 추세 (공식 자료만): 외국인 지분율(KRX, 날마다) · 최대주주·특수관계인(분기 보고서) · 5% 큰손 지분 공시(OpenDART)
const qLabel = (k) => { const [y, m] = k.split("."); return `${y.slice(2)}년 ${Number(m)}월 말`; };
function ownBlock(cx, days) {
  const parts = [];
  const f = cx.f || [], fi = f.map((v, i) => [v, i]).filter(([v]) => v != null);
  // 지금 지분 한눈에: 0~100% 같은 눈금 위 가로 막대 (외국인·최대주주·5% 큰손 — 서로 겹칠 수 있음)
  const bars = [];
  if (fi.length) bars.push(["외국인 전체", fi.at(-1)[0], "KRX · 매일"]);
  if (cx.mh && cx.mh.length) bars.push(["최대주주·특수관계인", cx.mh.at(-1)[1], `${qLabel(cx.mh.at(-1)[0])} 보고서`]);
  const lastBy = {};
  (cx.s5 || []).forEach(([d, who, r]) => { if (who && r != null) lastBy[who] = [d, r]; });
  Object.entries(lastBy).sort((p, q) => q[1][1] - p[1][1]).slice(0, 3).forEach(([who, [d, r]]) => bars.push([who, r, `5% 공시 ${ymd(d).slice(5)}`]));
  if (bars.length) {
    parts.push(`<div class="ownbars">${bars.map(([l, v, sub]) => `<div class="rd"><div class="dl">${esc(l)}<small>${sub}</small></div>
      <div class="rt">${[25, 50, 75].map((g) => `<i class="og" style="left:${g}%"></i>`).join("")}<span class="rbar" style="width:${Math.min(100, v).toFixed(1)}%;background:var(--sub)"></span></div>
      <b class="dv">${num(v, 2)}%</b></div>`).join("")}
      <div class="dax"><span>0%</span><span>50%</span><span>100%</span></div>
      <p class="hint">모두 0~100% 같은 눈금이에요. 최대주주가 외국 회사이거나, 5% 큰손이 외국 운용사면 외국인 지분과 겹쳐요.</p></div>`);
  }
  if (fi.length >= 2) {
    // 등락이 보이게 값 근처로 확대하되, 너무 작은 변화가 크게 보이지 않게 위아래 폭은 최소 2(%) — 눈금에 실제 지분율, 점선 = 60일 전 값(기준선).
    // 전체(0~100%) 속 위치는 위 가로 막대로 본다
    const [a, ia] = fi[0], [b] = fi.at(-1), vlo = Math.min(...fi.map(([v]) => v)), vhi = Math.max(...fi.map(([v]) => v));
    const span = Math.max(2, (vhi - vlo) * 1.3), mid = (vhi + vlo) / 2;
    const step = [0.25, 0.5, 1, 2, 5, 10].find((t) => span / t <= 5) || 10;
    let lo = Math.floor((mid - span / 2) / step) * step, top = Math.ceil((mid + span / 2) / step) * step;
    if (lo < 0) { top -= lo; lo = 0; }
    if (top > 100) { lo -= top - 100; top = 100; }
    const w = 300, h = 110, y = (v) => h - ((v - lo) / (top - lo)) * h;
    const grid = [];
    for (let g = lo + step; g < top - 1e-9; g += step) grid.push(+g.toFixed(2));
    const pts = fi.map(([v, i]) => `${((i / (f.length - 1)) * w).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
    const d = b - a;
    parts.push(`<p class="interp">외국인 지분율: ${ymd(days[ia]).slice(5)} <b>${num(a, 2)}%</b> → 지금 <b>${num(b, 2)}%</b> <span class="${cls(d)}">(${d >= 0 ? "+" : "−"}${num(Math.abs(d), 2)})</span></p>` +
      tipWrap(`<div class="ownch"><svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-label="외국인 지분율 추이">
        ${grid.map((g) => `<line x1="0" x2="${w}" y1="${y(g).toFixed(1)}" y2="${y(g).toFixed(1)}" stroke="var(--line)" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join("")}
        <line x1="0" x2="${w}" y1="${y(a).toFixed(1)}" y2="${y(a).toFixed(1)}" stroke="var(--sub)" stroke-dasharray="4 3" stroke-width="1" vector-effect="non-scaling-stroke"/>
        <line x1="0" x2="${w}" y1="${h}" y2="${h}" stroke="var(--sub)" stroke-width="1" vector-effect="non-scaling-stroke"/>
        <polyline points="${pts}" fill="none" stroke="var(--text)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
        ${[lo, ...grid, top].map((g) => `<span class="yl" style="top:${(y(g) / h * 100).toFixed(1)}%">${num(g, step < 1 ? 2 : 0)}%</span>`).join("")}</div>`,
        days.map(ymd), [["외국인 지분율", f, "%"]]) +
      `<div class="legend"><span><i style="background:var(--text)"></i>외국인 지분율</span><span><i class="dash"></i>${ymd(days[ia]).slice(5)} 값 (기준선)</span><span class="rng">눈금 ${num(lo, step < 1 ? 2 : 0)}~${num(top, step < 1 ? 2 : 0)}%</span></div>`);
  }
  if (cx.mh && cx.mh.length) {
    parts.push(`<p class="hint">최대주주·특수관계인 지분 <small>(분기 보고서)</small>: ${cx.mh.map(([k, v], i) => { const p = i ? cx.mh[i - 1][1] : null; return `${qLabel(k)} <b>${num(v, 2)}%</b>${p != null && Math.abs(v - p) >= 0.01 ? ` <small class="${cls(v - p)}">(${v - p > 0 ? "+" : "−"}${num(Math.abs(v - p), 2)})</small>` : ""}`; }).join(" · ")}</p>`);
  }
  if (cx.s5 && cx.s5.length) {
    parts.push(`<p class="hint">5% 넘게 가진 큰손의 지분 공시 <small>(최근 150일)</small></p><ul class="plain">${cx.s5.slice().reverse().map(([d, who, r, ch, why]) =>
      `<li>${ymd(d).slice(5)} <b>${esc(who || "–")}</b> ${r == null ? "" : `${num(r, 2)}%`}${ch ? ` <small class="${cls(ch)}">(${ch > 0 ? "+" : "−"}${num(Math.abs(ch), 2)})</small>` : ""}${why ? ` <small>${esc(why)}</small>` : ""}</li>`).join("")}</ul>`);
  }
  if (!parts.length) return "";
  return `<h3 class="sub">지분 추세 <small>공식 자료만</small>${infoBtn("own")}</h3>${infoBox("own")}${parts.join("")}`;
}

function netBars(days, vals) {
  const max = Math.max(1, ...vals.map((v) => Math.abs(v || 0)));
  const cols = vals.map((v) => `<div class="nb"><i style="height:${Math.max(2, (Math.abs(v || 0) / max) * 50)}%;${(v || 0) >= 0 ? "bottom:50%" : "top:50%"};background:var(--${(v || 0) >= 0 ? "up" : "down"})"></i></div>`).join("");
  return tipWrap(`<div class="nbars">${cols}</div>`, days.map(ymd), [["기관+외국인", vals, "억"]], true) +
    `<div class="barlab"><span style="text-align:left">${ymd(days[0]).slice(5)}</span><span style="text-align:right">${ymd(days.at(-1)).slice(5)}</span></div>`;
}

// 매물대: 가격대별 거래 비중 가로 막대 (위 = 비싼 가격). 지금 가격 위는 손해 중(파랑), 아래는 이익 중(빨강)
function vpBlock(vp) {
  if (!vp || !vp.b || !vp.b.length) return "";
  const n = vp.b.length, step = (vp.hi - vp.lo) / n, max = Math.max(...vp.b);
  const nowBin = Math.min(n - 1, Math.max(0, Math.floor((vp.now - vp.lo) / step)));
  const rows = vp.b.map((w, i) => {
    const mid = vp.lo + step * (i + 0.5), above = i > nowBin;
    return `<div class="vprow${i === nowBin ? " vnow" : ""}${i === vp.top ? " top" : ""}"><span>${num(Math.round(mid))}</span><i style="width:${Math.max(1, (w / max) * 100)}%;background:var(--${above ? "down" : i === nowBin ? "sub" : "up"})"></i><small>${i === nowBin ? "◀ 지금" : i === vp.top ? "가장 많음" : ""}</small></div>`;
  }).reverse().join("");
  const topLo = Math.round(vp.lo + step * vp.top), topHi = Math.round(vp.lo + step * (vp.top + 1));
  const avgGap = (vp.now / vp.avg - 1) * 100;
  const read = vp.below >= 70 ? "최근 60일 동안 산 사람 대부분이 이익 중 — 위에서 누르는 본전 매물은 적은 편. 대신 이익 실현(차익) 매물이 나올 수 있음"
    : vp.below <= 30 ? "최근 60일 동안 산 사람 대부분이 손해 중 — 오를 때마다 '본전이면 팔자' 매물이 나올 수 있음"
    : "이익 중인 사람과 손해 중인 사람이 섞여 있음 — 위쪽 매물대에서 한 번 막히는지 볼 만함";
  return `<h3 class="sub">매물대 <small>최근 60일 가격대별 거래</small>${infoBtn("vp")}</h3>${infoBox("vp")}
    <div class="vp">${rows}</div>
    <div class="barlab"><span style="text-align:left"><b style="color:var(--up)">■</b> 지금 가격 아래 = 이익 중</span><span style="text-align:right"><b style="color:var(--down)">■</b> 위 = 손해 중</span></div>
    <p class="interp">${read}</p>
    <ul class="plain"><li>지금 가격 아래에서 거래된 비중 <b>${num(vp.below, 0)}%</b> · 위 <b>${num(100 - vp.below, 0)}%</b></li>
      <li>가장 많이 거래된 가격대 <b>${num(topLo)}~${num(topHi)}원</b> (지금보다 ${vp.top > nowBin ? "<b class=\"down\">위 — 누를 수 있는 쪽</b>" : vp.top < nowBin ? "<b class=\"up\">아래 — 받칠 수 있는 쪽</b>" : "같은 가격대"})</li>
      <li>60일 평균 매수가 <b>${num(vp.avg)}원</b> — 지금 가격은 ${signed(avgGap, 1, "%")}</li></ul>`;
}

// 최근 5일 안에 하루 +20%↑ 급등한 날이 있으면: 가진 사람용 '급등 뒤 기록' 요약 (기준은 그날 기록의 HOLD 규칙)
function surgeNote(days, closes) {
  const h = state.data && state.data.replay && state.data.replay.follow && state.data.replay.follow.hold;
  if (!h || !h.groups || !closes || closes.length < 6) return "";
  let hit = null;
  for (let i = closes.length - 5; i < closes.length; i++) {
    const r = closes[i] != null && closes[i - 1] ? (closes[i] / closes[i - 1] - 1) * 100 : null;
    if (r != null && r >= (h.rules.min ?? 8) - 1e-6 && r <= 30.5 && (!hit || r > hit.r)) hit = { i, r };
  }
  if (!hit) return "";
  const g = h.groups[hit.r >= (h.rules.limit ?? 15) && h.groups.big ? "big" : "all"];
  if (!g) return "";
  return `<div class="tile wide surgenote"><div class="l">${ymd(days[hit.i]).slice(5)} ${signed(hit.r, 1, "%")} 급등 — 가지고 있다면 참고 <small>실제 기록 ${num(g.n)}번</small></div>
    <ul class="plain"><li>비슷한 급등 뒤 10일 중 <b>급등한 날 종가가 가장 높았던</b> 경우 ${num(g.peak.d0, 0)}%, 1~2일 뒤가 최고 ${num(g.peak.d1 + g.peak.d2, 0)}%</li>
    <li>3일 들고 판 평균 ${signed(g.exits.a3.avg, 1, "%")} · 전날 저가 깨지면 판 평균 ${signed(g.exits.trail_low.avg, 1, "%")} (급등일 종가 대비)</li>
    <li>10일 안에 오른 걸 다 돌려준 경우 ${num(g.giveback, 0)}%</li></ul>
    <p class="hint">자세히는 '급등 복기 → 가진 종목이 급등했다면'. 매도 추천이 아니라 지난 기록이에요.</p></div>`;
}

let stockDetailRequest = 0;

async function openStock(code) {
  if (!code || !state.data) return;
  const current = state.data;
  const date = current.base_date;
  const request = ++stockDetailRequest;
  const candidate = ["swing", "scalp", "value"].flatMap(group => current.filter?.[group] || [])
    .find(item => item.code === code);
  const [db, chs, fins] = await Promise.all([loadStocks(), loadShard("charts", code), loadShard("fin", code)]);
  if (request !== stockDetailRequest || current !== state.data) return;
  const stock = db?.stocks?.[code];
  const cx = chs?.stocks?.[code];
  const fin = fins?.stocks?.[code];
  const name = stock?.n || candidate?.name || state.watch[code] || code;
  const market = stock ? (stock.m === "P" ? "KOSPI" : "KOSDAQ") : candidate?.market;
  const cutoffClose = stock && db.date === date ? stock.c : candidate?.close;
  const sourceDate = stock ? db.date : date;
  const priceFinal = current.record?.data_asof?.price_final === true;
  const starPrice = stock?.c ?? candidate?.close;
  const priceChange = stock && db.date === date ? stock.ch : candidate?.change;
  const details = stock ? stockIndexDetails(stock, db, code, cx, chs, fin, candidate) : candidate ? companyBlock(candidate) : "";
  disposeDiscoveryChart();
  $("#detail-body").innerHTML = stockReportShell(`${details}${candidate ? candidateStockDetails(candidate) : ""}`);
  const reportRoot = $("#detail-body .sr");
  setupReportTabs(reportRoot);
  const head = {
    name: `<a href="https://m.stock.naver.com/domestic/stock/${esc(code)}" target="_blank" rel="noopener">${esc(name)}</a>`,
    star: ` ${starBtn({ code, name, close: starPrice, date: sourceDate })}`,
    sub: [code, market, stock?.s || candidate?.sector].filter(Boolean).map(esc).join(" · "),
    today: cutoffClose == null ? "" : `${ymd(date).replaceAll(".", "-")} ${priceFinal ? "KRX" : "저녁 수집"} ${num(cutoffClose)}원${stock && db.date === date ? ` · 시총 ${eokText(stock.cap)} · 거래대금 ${eokText(stock.v)}${priceFinal ? "" : " · 확정 종가와 조금 다를 수 있음"}` : ""}`,
  };
  // 신호·공시 차트가 들어갈 자리를 먼저 만들어 둔다 (보고서 숫자는 일봉을 받은 뒤 채움)
  const signalBox = document.createElement("div");
  signalBox.innerHTML = `<div class="sr-h"><i style="background:var(--sr-c1)"></i><h3>신호 차트와 공시</h3><small>골든크로스 · 볼린저밴드 · DART</small></div>${discoveryDetailShell()}`;
  reportRoot.querySelector("#sr-risk").append(signalBox);
  reportRoot.querySelector(".sr-top").innerHTML = `<p class="hint">보고서를 만드는 중입니다.</p>`;
  openDialog();

  const saved = new Map();
  if (cx) chs.days.slice(-cx.c.length).forEach((day, i) => saved.set(day, cx.c[i]));
  if (candidate?.chart) {
    candidate.chart.dates.forEach((day, i) => {
      const close = candidate.chart.close[i];
      if (close != null && (date !== db?.date || !saved.has(day))) saved.set(day, close);
    });
  }
  renderDiscoveryDetail(code, date, $("#discovery-detail"), saved, { date: sourceDate, close: stock?.c }, (rows, breakDays) => {
    // 수급·재무는 최신 기준일 것만 있다. 지난 날짜를 볼 때는 섞지 않는다.
    const same = db?.date === date;
    const report = buildStockReport({ date, rows, breakDays, past: !same, stock: same ? stock : null, cx: same && chs?.date === date ? cx : null, fin: same ? fin : null });
    fillStockReport(reportRoot, report, head);
    reportRoot.querySelector(".sr-extra").append(signalBox);
    return report;
  });
}

function stockIndexDetails(s, db, code, cx, chs, fin, candidate) {
  const finHtml = fin ? companyBlock({ profile: { ...fin, cap_eok: s.cap }, close: s.c })
    : candidate?.profile ? companyBlock(candidate)
    : `<p class="hint">이 종목의 재무는 아직 모으는 중이에요 (날마다 시총 큰 순으로 채움). <a href="https://m.stock.naver.com/domestic/stock/${esc(code)}" target="_blank" rel="noopener">네이버에서 보기</a></p>`;
  const L = db.labels, R = db.rules;
  const tabs = (s.p || []).map((g) => TAB_NAME[g]);
  const gate = (ok, label) => `<li class="${ok ? "" : "no"}"><span>${esc(label)}</span><span></span></li>`;
  const list = (bits, labels) => labels.map((l, i) => `<li class="${bits[i] === "1" ? "" : "no"}"><span>${esc(l)}</span><span></span></li>`).join("");
  const miss = (bits, labels) => labels.filter((l, i) => bits[i] !== "1");
  const verdict = (g, pre, bits, labels, why) => {
    if (s.p && s.p.includes(g)) return `<b class="good">오늘 후보 ✓</b>`;
    if (!bits) return `<small>${esc(why || "자료 부족으로 판단 못 함")}</small>`;
    const m = [...pre.filter(([ok]) => !ok).map(([, l]) => l), ...miss(bits, labels)];
    const all = pre.length + labels.length;
    return m.length ? `<small>${all - m.length}/${all} 맞음 · ${m.length === 1 ? "하나만 더 맞으면 후보" : `${m.length}개 안 맞음`}</small>` : `<small>조건은 맞지만 ${s.x ? "위험 공시로 제외" : "기준일 이후 바뀜"}</small>`;
  };
  const sw = [[s.sz[0] === "1", `시총 ${num(R.min_cap)}억·거래대금 ${num(R.min_value)}억 이상`], [s.nw >= 1, "최근 3일 안에 기사·공시"]];
  const sc = [[s.sz[0] === "1", `시총 ${num(R.min_cap)}억·거래대금 ${num(R.min_value)}억 이상`], [s.nw === 2, "오늘 기사·공시"]];
  const va = [[s.sz[1] === "1", `시총 ${num(R.v_min_cap)}억·거래대금 ${num(R.v_min_value)}억 이상`]];
  const block = (g, pre, bits, labels, why) => `<li><div class="row"><b>${TAB_NAME[g]}</b>${verdict(g, pre, bits, labels, why)}</div>
    <ul class="checks">${pre.map(([ok, l]) => gate(ok, l)).join("")}${bits ? list(bits, labels) : ""}</ul></li>`;
  const trend = s.g20 == null ? "–" : s.g20 > 0 && s.g60 > 0 ? "오르는 흐름 (20·60일 평균 위)" : s.g20 < 0 && s.g60 < 0 ? "내리는 흐름 (20·60일 평균 아래)" : "섞여 있음";
  return `<p class="hint">${ymd(db.date)} 기준 · 시총 ${eokText(s.cap)} · 거래대금 ${num(s.v)}억${tabs.length ? ` · <b>오늘 ${tabs.join("·")} 후보</b>` : ""}</p>
    ${s.x ? `<div class="earnwarn">⚠ 위험 공시·투자주의로 후보에서 뺀 종목: ${s.x.map(esc).join(", ")}</div>` : ""}
    ${dsLines(s.ds)}${w3Line(s.w3)}
    ${s.mg ? `<p class="hint">20일 동안 운용사(액티브 ETF): ${s.mg.buy && s.mg.buy.length ? `<b class="up">산 곳 ${s.mg.buy.map(esc).join("·")}</b>` : ""}${s.mg.buy && s.mg.buy.length && s.mg.sell && s.mg.sell.length ? " · " : ""}${s.mg.sell && s.mg.sell.length ? `<b class="down">판 곳 ${s.mg.sell.map(esc).join("·")}</b>` : ""}</p>` : ""}
    <div class="nums">
      <div><small>5일 기관+외국인</small><b class="${cls(s.f5)}">${signed(s.f5, 0, "억")}</b><small>${s.pd}일 순매수</small></div>
      <div><small>20일 평균 대비</small><b class="${cls(s.g20)}">${signed(s.g20, 1, "%")}</b><small>60일 ${signed(s.g60, 1, "%")}</small></div>
      <div><small>PER · PBR (지난 사업연도)</small><b>${s.per == null ? "–" : num(s.per, 1)} · ${s.pbr == null ? "–" : num(s.pbr, 2)}</b><small>${s.mul != null ? `거래 평소의 ${num(s.mul, 1)}배` : ""}</small></div>
    </div>
    <p class="hint">흐름: ${trend}${s.dr != null ? ` · 60일 고점보다 −${num(s.dr, 1)}%` : ""}</p>
    ${cx?.n && chs.net_days?.length ? `<h3 class="sub">최근 ${chs.net_days.length}일 큰손(기관+외국인) 순매수</h3>${netBars(chs.net_days, cx.n)}` : ""}
    ${cx ? ownBlock(cx, chs.days.slice(-cx.c.length)) : ""}
    ${cx ? surgeNote(chs.days.slice(-cx.c.length), cx.c) : ""}
    ${cx && cx.vp ? vpBlock(cx.vp) : ""}
    ${cx ? mythNow(cx.c, cx.vp, fin) : ""}
    <h3 class="sub">탭별 조건 <small>✓ 맞음 · ✗ 안 맞음</small></h3>
    <ul class="fit why">${block("swing", sw, s.sw, L.swing)}${block("scalp", sc, s.sc, L.scalp)}${block("value", va, s.va, L.value, s.vr)}</ul>
    ${finHtml}
    <p class="hint">조건에 다 맞아도 매수 추천은 아닙니다. 네이버에서 더 보려면 이름을 누르세요.</p>`;
}

// 팝업 열기: 뒤 화면 고정, 맨 위부터 보이게
function openDialog() {
  const d = $("#detail");
  document.documentElement.classList.add("modal-open");
  if (!d.open) d.showModal();
  $("#detail .dlg-in").scrollTop = 0;
}
try {
  $("#detail").addEventListener("close", () => {
    document.documentElement.classList.remove("modal-open");
    stockDetailRequest++;
    disposeDiscoveryChart();
  });
} catch (e) { /* 무시 */ }

function candidateStockDetails(x) {
  const q = x.quality || {};
  const fl = x.flow;
  return `<h3 class="sub">후보 세부 지표</h3>
    <div class="nums">
      <div><small>외국인 지분율</small><b>${q.fratio == null ? "–" : num(q.fratio, 1) + "%"}</b></div>
      <div><small>지분율 20일 변화</small><b class="${cls(q.fratio_chg)}">${signed(q.fratio_chg, 2, "%p")}</b></div>
      <div><small>연기금 5일</small><b class="${cls(q.pension_5d)}">${signed(q.pension_5d, 0, "억")}</b></div>
      <div><small>투신 5일</small><b class="${cls(q.trust_5d)}">${signed(q.trust_5d, 0, "억")}</b></div>
      <div><small>사모 5일</small><b class="${cls(q.private_5d)}">${signed(q.private_5d, 0, "억")}</b></div>
      <div><small>외국인 5일</small><b class="${cls(fl ? fl.foreign_5d : x.flow5_eok)}">${fl ? signed(fl.foreign_5d, 0, "억") : "–"}</b></div>
    </div>
    ${fl ? `<div class="l" style="font-size:12px;color:var(--sub)">최근 5일 기관+외국인 순매수 (억)</div>${bars(fl.daily)}` : ""}
    <ul class="checks">${(x.checks || []).map((c) => `<li><span>${esc(c.label)}</span><span>${esc(c.value)}</span></li>`).join("")}</ul>
    <ul class="news">${newsList(x.news)}</ul>
    <p class="links"><a href="https://m.stock.naver.com/domestic/stock/${x.code}" target="_blank" rel="noopener">네이버 증권</a>
      <a href="https://dart.fss.or.kr/dsab007/main.do?option=corp&textCrpNm=${encodeURIComponent(x.name)}" target="_blank" rel="noopener">DART 공시</a></p>`;
}

document.addEventListener("click", (e) => {
  const link = e.target.closest("a[data-stock-detail]");
  if (link && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    openStock(link.dataset.stockDetail);
    return;
  }
  const b = e.target.closest("button.more[data-code]");
  if (b) openStock(b.dataset.code);
  if (e.target.closest("#detail .close") || e.target.id === "detail") $("#detail").close();
});

function renderRules() {
  const r = state.data.filter.rules;
  const eok = (v) => num(v / 1e8) + "억";
  $("#rules").innerHTML = `
    <h3>공통</h3>
    <ul><li>보통주만 (우선주·스팩·관리종목·투자주의환기종목 제외)</li>
    <li>최근 5영업일 안에 유상증자·전환사채·최대주주 변경·횡령·거래정지 같은 악재성 공시가 있으면 제외</li><li>시가총액 ${eok(r.min_cap)} 이상, 거래대금 ${eok(r.min_value)} 이상</li>
    <li>기사 제목에 종목명이 나온 종목만. 종목을 4개 이상 나열한 시황 기사는 제외</li>
    <li>공시는 계약·수주·자사주 취득·실적 발표·특허·합병 등 재료가 되는 제목만. 실적 공시는 본문에서 영업이익을 전년 같은 분기와 비교해 늘었거나 흑자 전환한 것만 넣음 (줄었거나 적자면 제외, 본문을 못 읽으면 그대로 포함). 합병·타법인주식 공시는 제목만으로는 좋고 나쁨을 알 수 없어 그대로 포함</li></ul>
    <h3>단타</h3>
    <ul><li>전 영업일 장 마감 뒤 ~ 기준일 사이 기사·공시</li><li>거래대금이 20일 평균의 ${r.scalp_value_mult}배 이상</li>
    <li>${r.scalp_min_change}% 이상 상승</li><li>기준일 기관+외국인 순매수가 그날 거래대금의 ${r.scalp_min_net_ratio ?? 0}% 이상</li></ul>
    <h3>스윙</h3>
    <ul><li>최근 3영업일 안에 기사·공시</li><li>최근 5일 중 ${r.swing_min_days}일 이상 기관+외국인 순매수</li>
    <li>5일 순매수 합이 시가총액의 ${r.swing_min_ratio}% 이상</li><li>주가 &gt; 20일 이동평균 &gt; 60일 이동평균, 20일 이동평균 상승 중</li>
    <li>5일 상승률 ${r.swing_max_5d_rise}% 이하 (이미 급등한 종목 제외)</li></ul>
    ${state.data.filter.value_rules ? valueRules(state.data.filter.value_rules, eok) : ""}
    <h3>점수 (정렬용)</h3>
    <ul><li>스윙: 시총 대비 5일 기관+외국인 순매수 비율(%) × (1 + 연속 순매수일 ÷ 5)</li>
    <li>단타: 0~100점 가중평균 — 큰손 확인(거래대금 중 기관+외국인 순매수 비중 0%→0, 20%→100) 50%, 거래 증가(평소의 3배→0, 8배→100, 15배 넘으면 깎여 30배에 0) 25%, 상승폭(2%→0, 5~15%→100, 29%→0) 25%</li>
    <li>저평가: 0~100점 가중평균 — 낙폭(20%→0, 50%→100) 25%, 1년 중앙 PBR 대비 할인(20%→0, 70%→100) 15%, PER(15→0, 5→100) 35%, 이익(EPS 1년 전의 0.8배→0, 1.5배→100, 추정 EPS 있으면 반반) 25%</li>
    <li>카드의 강도는 이 계산값이 지금까지 같은 탭 후보들 중 몇 % 위치인지 (세 탭 공통 0~100)</li></ul>
    <h3>정리선 (카드 아래)</h3>
    <ul><li>정리선은 걸린 날 값으로 고정: 스윙 = 걸린 날의 20일 평균 가격 · 단타 = 걸린 날 저가 · 저평가 = 걸린 날까지 최근 10일 최저가. 마감 가격이 그 아래면 다음 날 아침에 정리</li>
    <li>성적표 '정리 기준을 지켰다면': 다음 날 아침 첫 가격에 사서, 마감 가격이 정리선 아래인 날이 나오면 그다음 날 아침 첫 가격에 팔고 끝날까지 현금. 그다음 날 거래가 없으면(거래 정지) 거래되는 첫 날 아침 가격, 끝날까지 못 팔면 끝날 마감 가격. '그냥 들고 있기'와 같은 날 사서 같은 날까지 잼</li>
    <li>평소 하루 변동폭 ATR14: 매일 max(고가−저가, |고가−전날 종가|, |저가−전날 종가|)를 와일더 방식으로 평균 (첫 값 = 14일 평균, 그 뒤 (전 값×13 + 오늘)÷14). 거래 없던 날·가격 끊긴 날 뒤부터, 28일 이상 이어져야 계산</li>
    <li>시장 대비 힘(상대강도): 20·60영업일 종목 수익률 − 같은 날짜 사이 그 시장 지수 수익률. 같은 업종 대비는 이름이 같은 KRX 업종 지수와(구성 종목이고 지수 종목 10개 이상일 때만). 점수·필터엔 안 씀</li>
    <li>후보 기록: 조건을 통과한 후보는 화면 수(10개)와 상관없이 전부 최소 기록(순위·점수 재료·종가·상대강도)을 남김. 장 마감 뒤 ~ 다음 날 장 시작 전에 만든 기록만 '실제 기록'으로 따로 보관하고, 나중에 다시 계산해도 덮어쓰지 않음</li>
    <li>증권사 리포트 (참고 정보): 네이버 리서치 종목분석 목록(150일 보관). 최근 2주 리포트 수, 그 전 석 달 동안 없었으면 '오랜만에 다뤄짐'. 가장 최근 리포트의 투자의견·목표가. 오르는 신호로 확인된 것은 아님</li>
    <li>'관심 집중 · 검색 N위': 네이버 증권 검색 상위 100. 많이 찾아본다는 표시일 뿐, 순위만으로 늦었다고 판단하지 않음 (속설 검증 '모두가 볼 때는 늦었다'에서 확인 중)</li>
    <li>테마별 ETF: collector/etf.py 표(23개 테마, ETF 51개, 레버리지·인버스 제외). 테마 강도는 ETF 구성 상위 10종목의 5일 큰손 순매수(3일 이상 순매수면 '돈이 들어옴', '먼저 들어옴'은 시총 대비 0.1% 이상·4일 이상·하루 60% 이하·한 종목 60% 이하·ETF 5일 −3% 이상·20일 평균에서 −10% 안쪽), 20일 평균 위 비율(60% 이상이면 넓음), ETF가 20일 평균 위·KODEX 200보다 강한지, 20일 +20% 넘으면 과열</li>
    <li>운용사 방향: 국내 주식형 액티브 ETF 30개(collector/etf.py ACTIVE)의 오늘 구성과 5·20영업일 전 구성 비교. 담은 주식 수(설정 단위당) 10% 이상 변하면 늘림·줄임, 새로 생기면 새로 담음. 모든 종목이 같은 비율로 바뀌면(설정 단위 변경) 그 비율을 빼고 봄. 성적표 '운용사 매수'는 20일 동안 2곳 이상이 같이 산 종목</li>
    <li>실적 시즌(1분기 4/1~5/15, 반기 7/1~8/14, 3분기 10/1~11/14, 결산 1/1~3/31)에는 DART에서 분기·반기·사업보고서나 잠정실적을 아직 안 낸 후보에 경고 표시</li></ul>`;
}

function valueRules(v, eok) {
  return `<h3>저평가</h3>
    <ul><li>시가총액 ${eok(v.min_cap)} 이상, 거래대금 ${eok(v.min_value)} 이상 (기사 없어도 됨)</li>
    <li>60일 최고 종가 대비 ${v.min_drop}% 이상 하락</li><li>PBR이 최근 1년(분기마다 1번, 4번) 중앙값의 ${Math.round(v.max_pbr_ratio * 100)}% 이하</li>
    <li>절대 수준도 싼 편: PER ${v.max_per ?? "–"} 이하, PBR ${v.max_pbr ?? "–"} 이하 (1년 내내 급등했던 종목 제외)</li>
    <li>흑자이고, EPS가 1년 전의 ${Math.round(v.min_eps_ratio * 100)}% 이상 (KRX EPS는 결산 실적이라 늦게 바뀜)</li></ul>
    <p>주목 신호 (걸러내는 조건 아님, 카드에 따로 표시): 큰손 5일 순매수, 최근 3일 소식, 5일 평균 거래대금이 20일 평균의 1.3배 이상, 최근 10일 최저가보다 5% 이상 위. 2개 이상이면 '다시 주목받는 중'.</p>`;
}

/* ---------------- 한두 글자 넘쳐 줄바꿈되는 글은 글자를 살짝 줄여 한 줄로 ---------------- */

// 짧은 이름·라벨·표 머리 등만 대상 (긴 설명 문장은 원래대로 줄바꿈)
const FIT_SEL = [".checks li > span:first-child", ".today .tr .k", ".today .tr .v", ".tile .l", ".tile .s", "table.score th", "table.score td",
  ".fit .row > b", ".fit .row > span", ".fit .row > button", ".mfacts", ".card .why", ".nums small", ".nums b", ".flowtbl td",
  ".etfs li > div", ".hold ol li", ".tnums span", ".sum .row", ".zb-lab span", ".scorerow .row span", ".hl > small",
  ".verdict .vm", ".verdict .va", ".earnok", ".tl-lab span"].join(",");
const FIT_MIN = 0.85;

function fitOne(el) {
  if (el.dataset.fitBase) { el.style.fontSize = ""; el.style.whiteSpace = ""; }
  const w = el.clientWidth;
  if (!w) return;
  const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.4;
  if (el.scrollHeight < lh * 1.6) return;              // 이미 한 줄
  el.style.whiteSpace = "nowrap";
  el.dataset.fitBase = "1";            // 남긴 설정은 다음 번(글꼴 바뀜·화면 크기 바뀜)에 되돌리고 다시 잰다
  const need = el.scrollWidth;
  if (need <= w) return;
  const ratio = w / need;
  if (ratio < FIT_MIN) { el.style.whiteSpace = ""; delete el.dataset.fitBase; return; }   // 많이 넘치면 줄바꿈 그대로
  const fs = parseFloat(getComputedStyle(el).fontSize);
  el.dataset.fitBase = "1";
  // 안쪽에 글자 크기가 고정된 조각(small 등)이 있으면 계산만큼 안 줄어들 수 있어, 줄인 뒤 다시 재고 안 맞으면 조금 더, 그래도 넘치면 원래대로
  for (let f = ratio; f >= FIT_MIN; f -= 0.03) {
    el.style.fontSize = `${Math.floor(fs * f * 10) / 10}px`;
    if (el.scrollWidth <= el.clientWidth) return;
  }
  el.style.fontSize = ""; el.style.whiteSpace = ""; delete el.dataset.fitBase;
}

let fitTimer = null;
function fitAll() {
  clearTimeout(fitTimer);
  fitTimer = setTimeout(() => {
    document.querySelectorAll(FIT_SEL).forEach((el) => { try { fitOne(el); } catch (e) { /* 무시 */ } });
    // 표 칸은 한 줄로 만들면 칸이 아니라 표가 넓어져 fitOne이 못 잡는다: 표가 자리보다 넓어졌으면 그 표 칸들은 원래대로 줄바꿈
    document.querySelectorAll("table").forEach((t) => {
      if (!t.parentElement || t.offsetWidth <= t.parentElement.clientWidth + 0.5) return;
      t.querySelectorAll("[data-fit-base]").forEach((el) => { el.style.fontSize = ""; el.style.whiteSpace = ""; delete el.dataset.fitBase; });
    });
  }, 60);
}
try {
  new MutationObserver(fitAll).observe(document.querySelector("main"), { childList: true, subtree: true });
  new MutationObserver(fitAll).observe(document.getElementById("detail"), { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
  window.addEventListener("resize", fitAll);
  document.addEventListener("toggle", fitAll, true);   // details 펼칠 때
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitAll);   // 웹 글꼴이 늦게 오면 글자 폭이 바뀜
  window.addEventListener("load", fitAll);
} catch (e) { /* 오래된 브라우저 */ }

init();

/* ---------------- 화면 탭 ---------------- */

const viewTabList = document.querySelector(".view-tabs");
const viewTabs = Array.from(viewTabList.querySelectorAll('[role="tab"]'));

function viewTabFromHash(hash) {
  const section = document.getElementById(hash.slice(1));
  const panel = section?.closest('[role="tabpanel"]');
  return panel && document.getElementById(panel.getAttribute("aria-labelledby"));
}

function showViewTab(tab) {
  for (const candidate of viewTabs) {
    const selected = candidate === tab;
    candidate.setAttribute("aria-selected", selected);
    candidate.tabIndex = selected ? 0 : -1;
    document.getElementById(candidate.getAttribute("aria-controls")).hidden = !selected;
  }
  const tabBounds = tab.getBoundingClientRect();
  const listBounds = viewTabList.getBoundingClientRect();
  if (tabBounds.left < listBounds.left) viewTabList.scrollLeft += tabBounds.left - listBounds.left;
  if (tabBounds.right > listBounds.right) viewTabList.scrollLeft += tabBounds.right - listBounds.right;
  if (tab.id === "tab-discovery") loadDiscovery();
  fitAll();
}

function showViewFromLocation() {
  showViewTab(viewTabFromHash(location.hash) || viewTabs[0]);
  window.scrollTo(0, 0);
}

document.addEventListener("click", (event) => {
  const link = event.target.closest('a[href^="#"]');
  if (!link || event.defaultPrevented || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const tab = viewTabFromHash(link.hash);
  if (!tab) return;
  event.preventDefault();
  if (location.hash !== link.hash) history.pushState(null, "", link.hash);
  showViewFromLocation();
  if (link !== tab) {
    document.getElementById(tab.getAttribute("aria-controls")).focus({ preventScroll: true });
  }
});

viewTabList.addEventListener("keydown", (event) => {
  const index = viewTabs.indexOf(event.target);
  if (index === -1) return;
  const last = viewTabs.length - 1;
  const next = { ArrowLeft: index > 0 ? index - 1 : last,
    ArrowRight: index < last ? index + 1 : 0, Home: 0, End: last, " ": index }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  viewTabs[next].click();
  viewTabs[next].focus({ preventScroll: true });
});

window.addEventListener("hashchange", showViewFromLocation);
showViewTab(viewTabFromHash(location.hash) || viewTabs[0]);

/* ---------------- 넘침 찾기 (주소 끝에 ?debug=1) ---------------- */

// 어떤 휴대폰에서만 화면이 옆으로 밀릴 때: 화면보다 넓은 요소를 빨간 테두리로 칠하고 목록을 띄운다
if (/[?&]debug=1/.test(location.search)) {
  // 2초마다 다시 잼 (칸을 펼치거나 팝업을 연 뒤에도 잡히게). 화면 확대 상태도 함께 보여 줌
  const box = document.createElement("pre");
  box.style.cssText = "position:fixed;left:0;right:0;bottom:0;max-height:35vh;overflow:auto;margin:0;padding:8px;font-size:11px;background:#000;color:#0f0;z-index:2147483647;white-space:pre-wrap;pointer-events:none";
  document.body.appendChild(box);
  const check = () => {
    const W = document.documentElement.clientWidth, vv = window.visualViewport;
    document.querySelectorAll("[data-dbg]").forEach((e) => { e.style.outline = ""; delete e.dataset.dbg; });
    const bad = [...document.querySelectorAll("body *")].filter((e) => {
      if (e === box) return false;
      const r = e.getBoundingClientRect();
      return r.width && (r.right > W + 0.5 || r.left < -0.5);
    });
    const leaf = bad.filter((e) => !bad.some((o) => o !== e && e.contains(o)));
    leaf.forEach((e) => { e.style.outline = "2px solid red"; e.dataset.dbg = "1"; });
    box.textContent = `화면 ${W}px · 문서 ${document.documentElement.scrollWidth}px · 가로 위치 ${Math.round(scrollX)}` +
      (vv ? ` · 확대 ${vv.scale.toFixed(2)}배 · 보이는 폭 ${Math.round(vv.width)}px · 밀린 정도 ${Math.round(vv.offsetLeft)}px` : "") + `\n${navigator.userAgent}\n` +
      (leaf.length ? leaf.slice(0, 15).map((e) => { const r = e.getBoundingClientRect(); let s = e; while (s && !s.id) s = s.parentElement;
        return `${e.tagName.toLowerCase()}.${e.className} @${s ? s.id : ""} ${Math.round(r.left)}~${Math.round(r.right)} "${(e.textContent || "").trim().slice(0, 30)}"`; }).join("\n") : "넘치는 요소 없음");
  };
  setInterval(check, 2000);
  setTimeout(check, 1500);
}
