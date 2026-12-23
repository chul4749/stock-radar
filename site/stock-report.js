"use strict";
/* 종목 보고서 계산: 이미 받은 KRX 일봉·수급·재무만으로 강세·약세 근거를 규칙대로 나눈다.
   뉴스·계약·규제는 모른다. 점수는 근거를 정리하는 용도이고, 오르고 내리는 신호로 검증된 것이 아니다. */

const REPORT_RULES = {
  net20: 0.1, net5: 0.05,        // 시총 대비 순매수 % — 이보다 작으면 중립
  own: 0.3,                      // 외국인 지분율 변화 %p
  perLow: 15, perHigh: 30,       // 저평가 조건과 같은 15배
  growth: 10,                    // 이익 변화 %
  vpHigh: 70, vpLow: 30,         // 매물대 설명(vpBlock)과 같은 기준
  minJudged: 7,                  // 판단한 항목이 이보다 적으면 결론을 내지 않음
};

const reportMean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

// 고가·저가가 th 넘게 되돌린 곳만 전환점. 마지막 미확정 구간은 넣지 않는다.
function reportZigzag(bars, th) {
  const out = [];
  let up = null, hi = bars[0], lo = bars[0];
  const top = (b) => out.push({ kind: "H", time: b.time, price: b.high });
  const bottom = (b) => out.push({ kind: "L", time: b.time, price: b.low });
  for (const b of bars) {
    if (up === null) {
      if (b.high > hi.high) hi = b;
      if (b.low < lo.low) lo = b;
      if (b.high >= lo.low * (1 + th) && lo !== b) { bottom(lo); up = true; hi = b; }
      else if (b.low <= hi.high * (1 - th) && hi !== b) { top(hi); up = false; lo = b; }
    } else if (up) {
      if (b.high > hi.high) hi = b;
      else if (b.low <= hi.high * (1 - th)) { top(hi); up = false; lo = b; }
    } else if (b.low < lo.low) lo = b;
    else if (b.high >= lo.low * (1 + th)) { bottom(lo); up = true; hi = b; }
  }
  return out;
}

// 고점 뒤 가장 크게(비율) 되돌린 상승의 시작 = A, 끝 = B, 그 뒤 가장 낮은 전환점 = C
function reportWave(bars) {
  if (bars.length < 60) return null;
  const moves = bars.slice(1).map((b, i) => Math.abs(b.close / bars[i].close - 1));
  const th = Math.max(0.08, Math.min(0.25, reportMean(moves) * 5));
  const turns = reportZigzag(bars, th);
  const highs = turns.filter((t) => t.kind === "H");
  if (!highs.length) return { th, points: [], up: null, turns };
  const peak = highs.reduce((a, b) => (b.price > a.price ? b : a));
  const after = turns.slice(turns.indexOf(peak) + 1);
  const rises = after.slice(0, -1).map((a, i) => [a, after[i + 1]]).filter(([a]) => a.kind === "L");
  const impulse = reportImpulse(bars, { kind: "H", time: peak.time, price: peak.price }, th), up = impulse?.points || null;
  const dots = impulse?.turns || turns;
  if (!rises.length) return { th: impulse?.th ?? th, points: [], up, turns: dots };
  const [a, b] = rises.reduce((x, y) => (y[1].price / y[0].price > x[1].price / x[0].price ? y : x));
  const points = [{ name: "고점", ...peak }, { name: "A", ...a }, { name: "B", ...b }];
  const lows = after.slice(after.indexOf(b) + 1).filter((t) => t.kind === "L");
  if (lows.length) points.push({ name: "C", ...lows.reduce((x, y) => (y.price < x.price ? y : x)) });
  return { th: impulse?.th ?? th, points, up, turns: dots };
}

// 고점까지의 상승을 0-1-2-3-4-5로 센다. 세 규칙을 모두 지키는 조합 중 되돌림이 가장 뚜렷한 것
function reportImpulse(bars, peak, base) {
  const end = bars.findIndex((b) => b.time === peak.time);
  if (end < 20) return null;
  const start = bars.slice(0, end).reduce((a, b) => (b.low < a.low ? b : a));
  const zero = { kind: "L", time: start.time, price: start.low };
  for (const k of [1, 0.85, 0.7, 0.55, 0.4]) {
    const th = base * k;
    const turns = reportZigzag(bars, th), mid = turns.filter((t) => t.time > zero.time && t.time < peak.time);
    let best = null;
    mid.forEach((p1, i) => p1.kind === "H" && mid.slice(i + 1).forEach((p2, j) => p2.kind === "L" && mid.slice(i + j + 2).forEach((p3, m) => p3.kind === "H" && mid.slice(i + j + m + 3).forEach((p4) => {
      if (p4.kind !== "L") return;
      const between = (a, b) => mid.filter((t) => t.time > a.time && t.time < b.time).map((t) => t.price);
      const clean = between(zero, p1).every((v) => v < p1.price) && between(p1, p2).every((v) => v > p2.price && v < p1.price)
        && between(p2, p3).every((v) => v > p2.price && v < p3.price) && between(p3, p4).every((v) => v > p4.price && v < p3.price) && between(p4, peak).every((v) => v > p4.price);
      const w1 = p1.price - zero.price, w3 = p3.price - p2.price, w5 = peak.price - p4.price;
      if (!clean || p2.price <= zero.price || p4.price <= p1.price || (w3 < w1 && w3 < w5) || p3.price <= p1.price) return;
      const depth = Math.min(1 - p2.price / p1.price, 1 - p4.price / p3.price);
      if (!best || depth > best.depth) best = { depth, th, turns, points: [zero, p1, p2, p3, p4, peak].map((p, n) => ({ ...p, name: String(n) })) };
    }))));
    if (best) return best;
  }
  return null;
}

// 가격이 끊긴 날(액면분할·병합·감자 등) 뒤의 일봉만 남긴다. 하루 제한폭(±30%)을 넘는 변화나 수집기가 표시한 날(breakDays)
function reportAfterBreak(rows, breakDays = []) {
  let from = 0, prev = null;
  rows.forEach((r, i) => {
    if (r.close == null) return;
    if (prev != null && (Math.abs(r.close / prev - 1) > 0.305 || breakDays.includes(r.time.replaceAll("-", "")))) from = i;
    prev = r.close;
  });
  return { rows: rows.slice(from), day: from ? rows[from].time : null };
}

function buildStockReport({ stock: s, cx, fin, rows: rawRows, date, past, breakDays }) {
  const allRows = rawRows.map((r) => (r.bar ? { time: r.time, open: r.bar[0], high: r.bar[1], low: r.bar[2], close: r.bar[3], volume: r.bar[4] } : r));
  const evening = !past && Boolean(rawRows.at(-1)?.bar);   // 종목표 종가는 저녁 값, 일봉은 나중에 확정된 값
  const R = REPORT_RULES;
  const facts = [], byKey = {};
  const n = (v, d = 0) => Number(v).toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const sg = (v, d = 1, u = "%") => `${v > 0 ? "+" : ""}${n(v, d)}${u}`;
  const won = (v) => `${n(Math.round(v))}원`;
  const eok = (v) => (Math.round(v) === 0 ? "1억 원 미만" : Math.abs(v) >= 1e4 ? `${n(v / 1e4, 1)}조 원` : `${n(v)}억 원`);
  const eokSigned = (v) => (v > 0 ? "+" : "") + eok(v);
  const fact = (key, group, label, value, src, asof = date) => { facts.push(byKey[key] = { id: facts.length + 1, key, group, label, value, src, asof }); };
  const items = [], val = {};
  // side: 1 강세 · -1 약세 · 0 중립 · null 자료 없음
  const judge = (group, name, side, refs, text, short) => items.push({ group, name, side, refs, text, short });
  const gate = (v, hi, lo = -hi) => (v >= hi ? 1 : v <= lo ? -1 : 0);

  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`, traded = allRows.filter((r) => r.open != null);
  // 일봉은 있는데 기준일 봉만 없으면 그날 거래가 없었던 것 (거래 정지 등) → 옛 가격으로 판단하지 않는다
  const halted = !past && traded.length > 0 && traded.at(-1).time !== iso ? traded.at(-1).time : null;
  const cut = halted ? { rows: traded, day: null } : reportAfterBreak(allRows, breakDays), rows = cut.rows;
  const bars = rows.filter((r) => r.open != null);
  const closes = halted ? (s ? [s.c] : []) : rows.filter((r) => r.close != null).map((r) => r.close);
  const last = closes.at(-1);
  if (halted || (cut.day && (fin?.as_of || "") <= cut.day)) fin = fin && { ...fin, eps: null, bps: null, cns_eps: null, exp: null };   // 주당 값이 옛 가격 단위일 수 있음
  if (cx?.vp && (halted || (cut.day && rows.length < 60))) cx = { ...cx, vp: null };
  const levels = [];
  if (last != null) {
    fact("close", "가격", "종가", won(last), "KRX 일봉");
    if (closes.length > 1) fact("chg", "가격", "하루 등락", sg((last / closes.at(-2) - 1) * 100, 2), "KRX 일봉");
    if (closes.length > 20) fact("chg20", "가격", "최근 20거래일 등락", sg((last / closes.at(-21) - 1) * 100), "KRX 일봉");
    if (bars.length && !halted) {
      const peak = bars.reduce((a, b) => (b.high > a.high ? b : a));
      fact("high", "가격", `최근 ${bars.length}거래일 최고가`, won(peak.high), "KRX 일봉", peak.time.replaceAll("-", ""));
      fact("drop", "가격", "최고가 대비", sg((last / peak.high - 1) * 100), "KRX 일봉");
      const recent = bars.slice(-60), low = recent.reduce((a, b) => (b.low < a.low ? b : a));
      val.up60 = (last / low.low - 1) * 100;
      fact("low60", "가격", "최근 60거래일 최저가", won(low.low), "KRX 일봉", low.time.replaceAll("-", ""));
    }
  }
  for (const days of [20, 60, 120]) {
    if (closes.length < days) { judge("가격 흐름", `${days}일 평균`, null, [], halted ? "기준일에 거래가 없어 판단하지 않았습니다." : cut.day ? "가격 단위가 바뀐 뒤의 일봉이 모자라 판단하지 못했습니다." : "일봉이 모자라 판단하지 못했습니다."); continue; }
    const avg = reportMean(closes.slice(-days)), gap = (last / avg - 1) * 100;
    levels.push({ days, avg });
    fact(`ma${days}`, "가격", `${days}일 평균 가격`, won(avg), "KRX 일봉으로 계산");
    fact(`gap${days}`, "가격", `${days}일 평균 대비`, sg(gap), "KRX 일봉으로 계산");
    judge("가격 흐름", `${days}일 평균`, gap > 0 ? 1 : gap < 0 ? -1 : 0, [`gap${days}`], `주가가 ${days}일 평균보다 ${gap >= 0 ? "높습니다" : "낮습니다"} (${sg(gap)}).`, `${days}일 이동평균 ${gap >= 0 ? "위" : "아래"}(${sg(gap)})`);
    val[`gap${days}`] = gap;
  }

  const cap = s?.cap;
  const flow = (key, name, list, limit) => {
    if (!list?.length || !cap) return judge("수급", name, null, [], "수급 자료가 없습니다.");
    const sum = list.reduce((a, b) => a + (b || 0), 0), side = gate(sum / cap * 100, limit);
    fact(key, "수급", `외국인+기관 ${name} 순매수`, eokSigned(sum), "KRX");
    judge("수급", name, side, [key], `외국인과 기관의 ${name} 순매수 합계는 ${eokSigned(sum)}입니다${side ? "" : ". 회사 규모에 비해 작아 중립으로 봅니다"}.`, `외국인+기관 ${name} ${sum < 0 ? "순매도" : "순매수"}(${eokSigned(sum)})`);
    val[key] = sum;
  };
  flow("net20", "20일", cx?.n, R.net20);
  if (cx?.nf?.length && cx.n?.length) {   // 외국인·기관을 따로 (수집기가 나눠 준 날부터)
    const add = (a) => a.reduce((x, y) => x + (y || 0), 0), f20 = add(cx.nf), all = add(cx.n);
    fact("net20f", "수급", "외국인 20일 순매수", eokSigned(f20), "KRX");
    fact("net20i", "수급", "기관 20일 순매수", eokSigned(all - f20), "KRX");
    fact("net5f", "수급", "외국인 5일 순매수", eokSigned(add(cx.nf.slice(-5))), "KRX");
  }
  flow("net5", "5일", cx?.n?.slice(-5), R.net5);
  const own = (cx?.f || []).filter((v) => v != null);
  if (own.length > 1) {
    const diff = own.at(-1) - own[0];
    fact("own", "수급", "외국인 지분율", `${n(own.at(-1), 2)}%`, "KRX");
    fact("ownchg", "수급", `외국인 지분율 변화 (${cx.f.length}거래일)`, sg(diff, 2, "%p"), "KRX");
    judge("수급", "외국인 지분율", gate(diff, R.own), ["own", "ownchg"], `외국인 지분율이 석 달 새 ${sg(diff, 2, "%p")} 움직였습니다.`, `외국인 지분율 ${diff < 0 ? "감소" : "증가"}(${sg(diff, 2, "%p")})`);
  } else judge("수급", "외국인 지분율", null, [], "지분율 자료가 없습니다.");

  const src = "네이버 증권", asof = (fin?.as_of || "").replaceAll("-", "") || date;
  if (fin?.eps != null && fin.eps !== 0 && last != null) {
    const per = last / fin.eps;
    fact("per", "가치·실적", "PER (최근 실적)", per > 0 ? `${n(per, 1)}배` : "적자", `${src} 주당순이익으로 계산`, asof);
    judge("가치", "PER", per < 0 || per > R.perHigh ? -1 : per <= R.perLow ? 1 : 0, ["per"], per < 0 ? "최근 실적이 적자라 PER로 가격을 받칠 수 없습니다." : `최근 실적 기준 PER은 ${n(per, 1)}배입니다. ${per <= R.perLow ? "이익에 비해 가격이 낮은 편입니다." : per > R.perHigh ? "이익에 비해 가격이 높은 편입니다." : "높지도 낮지도 않습니다."}`, per < 0 ? "최근 실적 적자" : `PER ${n(per, 1)}배`);
    val.per = per;
  } else judge("가치", "PER", null, [], "주당순이익 자료가 없습니다.");
  if (fin?.bps > 0 && last != null) fact("pbr", "가치·실적", "PBR", `${n(last / fin.bps, 2)}배`, `${src} 주당순자산으로 계산`, asof);
  if (fin?.exp && ["high", "mid", "low"].includes(fin.exp.lv)) {
    const lv = fin.exp.lv;
    fact("exp", "가치·실적", "가격에 반영된 기대", { high: "실제 수익성보다 높음", mid: "비슷함", low: "실제 수익성보다 낮음" }[lv], "PBR·ROE로 계산", asof);
    judge("가치", "반영된 기대", lv === "low" ? 1 : lv === "high" ? -1 : 0, ["exp"], `가격에 담긴 기대가 실제 수익성${lv === "mid" ? "과 비슷합니다" : lv === "low" ? "보다 낮습니다" : "보다 높습니다"}.`, `가격에 담긴 기대가 ${lv === "low" ? "낮음" : "높음"}`);
  } else judge("가치", "반영된 기대", null, [], "계산 대상이 아니거나 자료가 없습니다.");

  const op = fin?.annual?.rows?.find((r) => r.title === "영업이익");
  const years = op ? op.values.map((v, i) => ({ v, y: fin.annual.years[i] })).filter((x) => x.v != null) : [];
  if (years.length > 1) {
    const [a, b] = years.slice(-2), growth = a.v > 0 ? (b.v / a.v - 1) * 100 : null;
    const label = (x) => `${x.y.label.slice(0, 4)}년 영업이익${x.y.est ? " 추정치" : ""}`;
    fact("op0", "가치·실적", label(a), eok(a.v), src, asof);
    fact("op1", "가치·실적", label(b), eok(b.v), src, asof);
    const side = b.v < 0 ? -1 : growth == null ? 1 : gate(growth, R.growth);
    judge("실적", "영업이익", side, ["op0", "op1"], `${label(b)}은 ${eok(b.v)}입니다. 전년은 ${eok(a.v)}이었습니다.`, `${label(b)} ${eok(b.v)}`);
    val.growth = growth;
  } else judge("실적", "영업이익", null, [], "연간 실적 자료가 없습니다.");
  if (fin?.eps && fin.cns_eps != null) {
    const g = fin.eps > 0 ? (fin.cns_eps / fin.eps - 1) * 100 : null;
    fact("eps", "가치·실적", "주당순이익 (최근 → 추정)", `${won(fin.eps)} → ${won(fin.cns_eps)}`, src, asof);
    judge("실적", "추정 이익", fin.cns_eps < 0 ? -1 : g == null ? 1 : gate(g, R.growth), ["eps"], `주당순이익은 최근 ${won(fin.eps)}, 증권사 추정 ${won(fin.cns_eps)}입니다.`, `추정 주당순이익 ${won(fin.cns_eps)}`);
  } else judge("실적", "추정 이익", null, [], "증권사 추정치가 없습니다.");

  if (cx?.vp?.below != null) {
    const b = cx.vp.below;
    fact("vp", "매물·공시", "최근 60일 거래 중 지금보다 비싼 가격의 비중", `${n(100 - b, 0)}%`, "KRX 일봉으로 추정");
    fact("vpavg", "매물·공시", "최근 60일 평균 거래 가격", won(cx.vp.avg), "KRX 일봉으로 추정");
    judge("매물·공시", "매물대", b >= R.vpHigh ? 1 : b <= R.vpLow ? -1 : 0, ["vp", "vpavg"], `최근 60일 거래의 ${n(100 - b, 0)}%가 지금보다 비싼 가격에서 이뤄졌습니다. ${b <= R.vpLow ? "오를 때 본전 매물이 나올 수 있습니다." : b >= R.vpHigh ? "위에서 누르는 매물은 적은 편입니다." : "이익과 손해인 사람이 섞여 있습니다."}`, `비싼 가격 매물 ${n(100 - b, 0)}%`);
  } else judge("매물·공시", "매물대", null, [], "매물대 자료가 없습니다.");
  if (s) {
    const bad = s.x?.length, good = s.ds?.length;
    if (bad) fact("risk", "매물·공시", "위험 공시·투자주의", s.x.join(", "), "DART·KRX");
    if (good) fact("ds", "매물·공시", "최근 10영업일 '사는' 공시", `${s.ds.length}건`, "DART");
    judge("매물·공시", "공시", bad ? -1 : good ? 1 : 0, [bad && "risk", good && "ds"].filter(Boolean),
      bad ? `위험 공시나 투자주의가 있습니다: ${s.x.join(", ")}.` : good ? `회사 사람·큰손·자사주의 '사는' 공시가 ${s.ds.length}건 있습니다.` : "눈에 띄는 공시가 없습니다.", bad ? "위험 공시·투자주의" : "\'사는\' 공시");
  } else judge("매물·공시", "공시", null, [], "공시 자료가 없습니다.");

  const groups = [...new Set(items.map((x) => x.group))].map((name) => {
    const list = items.filter((x) => x.group === name);
    return { name, total: list.length, bull: list.filter((x) => x.side === 1).length, bear: list.filter((x) => x.side === -1).length, none: list.filter((x) => x.side === null).length };
  });
  const bull = items.filter((x) => x.side === 1).length, bear = items.filter((x) => x.side === -1).length;
  const judged = items.filter((x) => x.side !== null).length, diff = bull - bear;
  const enough = !halted && judged >= R.minJudged;
  const verdict = halted ? "거래 없음" : !enough ? "자료 부족" : Math.abs(diff) <= 1 ? "팽팽함" : `${diff > 0 ? "강세" : "약세"} ${Math.abs(diff) >= 4 ? "우세" : "조금 우세"}`;
  const tone = !enough || Math.abs(diff) <= 1 ? "" : diff > 0 ? "up" : "down";
  const lean = (sign) => groups.filter((g) => Math.sign(g.bull - g.bear) === sign).map((g) => g.name).join(", ");
  const lead = diff >= 0 ? 1 : -1, sideName = (d) => (d > 0 ? "강세" : "약세");
  const line = halted ? "기준일에 거래가 없어 결론을 내지 않습니다." : past ? "지난 날짜는 가격만 볼 수 있어 결론을 내지 않습니다." : !enough ? `판단할 자료가 ${judged}개뿐이라 결론을 내지 않습니다.`
    : Math.abs(diff) <= 1 ? "지금은 강세와 약세 근거가 팽팽합니다." : `지금은 ${sideName(diff)} 쪽 근거가 ${Math.abs(diff) >= 4 ? "더 단단합니다" : "조금 더 많습니다"}.`;
  const verdictSub = halted ? `마지막 거래 ${halted}` : !enough ? (past ? "수급·재무는 최신 기준일에만 있음" : "판단 보류") : Math.abs(diff) <= 1 ? "양쪽 근거 수가 비슷함" : `${sideName(diff)} 쪽 근거가 더 많음`;
  // 한 줄에 담을 근거: 항목이 겹치지 않게 앞에서부터 고른다
  const pick = (sign, max) => { const seen = {}; return items.filter((x) => x.side === sign && x.short && (seen[x.group] = (seen[x.group] || 0) + 1) <= 2).slice(0, max); };
  const brief = [];
  const main = pick(lead, 4), other = pick(-lead, 4), list = (a) => a.map((x) => x.short).join(", "), keys = (a) => [...new Set(a.flatMap((x) => x.refs))];
  if (halted) brief.push({ mark: line, text: `마지막으로 거래된 날은 ${halted}입니다. 거래 정지 등으로 가격이 오래됐을 수 있어 아래 차트는 참고만 하세요.`, refs: [] });
  else if (main.length) brief.push({ mark: line, text: `${sideName(lead)} 쪽 근거는 ${list(main)}입니다.`, refs: keys(main) });
  else brief.push({ mark: line, text: "", refs: [] });
  if (other.length && !halted) brief.push({ mark: `다만 ${sideName(-lead)} 쪽 근거도 남아 있습니다.`, text: `${list(other)}입니다.`, refs: keys(other) });

  const toBull = [], toBear = [];
  for (const { days, avg } of levels) (last < avg ? toBull : toBear).push({ text: `종가가 ${days}일 평균 ${won(avg)} ${last < avg ? "위로 회복" : "아래로 하락"}`, refs: [`ma${days}`] });
  if (byKey.low60) toBear.push({ text: `종가가 최근 60거래일 최저가 ${byKey.low60.value} 아래로 하락`, refs: ["low60"] });
  if (byKey.net5) {
    const plus = cx.n.slice(-5).reduce((a, b) => a + (b || 0), 0) > 0;
    (plus ? toBear : toBull).push({ text: `외국인+기관 5일 합계가 ${plus ? "순매도" : "순매수"}로 전환`, refs: ["net5"] });
  }
  const next = levels.filter((x) => last < x.avg).sort((a, b) => a.avg - b.avg)[0], below = levels.filter((x) => last >= x.avg).sort((a, b) => b.avg - a.avg)[0];
  const watch = [next && `위로는 ${next.days}일 평균 ${won(next.avg)}`, below ? `아래로는 ${below.days}일 평균 ${won(below.avg)}` : byKey.low60 && `아래로는 60거래일 최저가 ${byKey.low60.value}`].filter(Boolean);
  if (watch.length) brief.push({ mark: "다음에 볼 가격이 있습니다.", text: `${watch.join(", ")}입니다.`, refs: [next && `ma${next.days}`, below ? `ma${below.days}` : "low60"].filter(Boolean) });

  if (cut.day) {
    fact("cut", "가격", "가격 단위가 바뀐 날", cut.day, "일봉에서 하루 제한폭을 넘은 변화");
    brief.push({ mark: "가격 단위가 바뀐 종목입니다.", text: `액면분할·병합 등으로 가격이 이어지지 않아 ${cut.day}부터의 일봉만 썼습니다.`, refs: ["cut"] });
  }

  // 반박: 상대 근거를 약하게 만드는 사실이 자료에 있을 때만 적는다
  const rebut = [], has = (name, side) => items.some((x) => x.name === name && x.side === side);
  const say = (from, text, judge, why, refs) => rebut.push({ from, text, judge, why, refs });
  if (has("20일", -1) && val.net5 != null && val.net5 / 5 > val.net20 / 20 / 2) say(1, val.net5 > 0 ? "최근 5일은 외국인과 기관이 순매수로 돌아섰습니다." : "최근 5일은 외국인과 기관의 매도 속도가 절반 아래로 줄었습니다.", val.net5 > 0 ? "인정" : "일부 인정", val.net5 > 0 ? "20일 합계는 아직 순매도입니다." : "줄었지만 아직 순매도입니다.", ["net5"]);
  if (has("20일", 1) && val.net5 < 0) say(-1, "최근 5일은 외국인과 기관이 순매도로 돌아섰습니다.", "인정", "20일 합계만 보면 놓치는 변화입니다.", ["net5"]);
  if (has("60일 평균", -1) && val.up60 >= 10) say(1, `60거래일 최저가보다 ${n(val.up60, 1)}% 높은 자리입니다.`, "일부 인정", "저점은 지켰지만 60일 평균은 아직 회복하지 못했습니다.", ["low60"]);
  if (has("20일 평균", 1) && val.gap20 >= 15) say(-1, "짧은 기간에 20일 평균보다 크게 올라 되돌림이 나올 수 있는 자리입니다.", "일부 인정", "오르는 흐름 자체가 꺾인 것은 아닙니다.", ["gap20"]);
  if (has("PER", 1) && val.growth >= 100) say(-1, "이익이 한 해에 두 배 넘게 늘었습니다. 낮은 PER은 이익이 정점일 때도 나타납니다.", "인정", "PER만으로 싸다고 말하기 어렵습니다.", ["per", "op1"]);
  if (has("PER", -1) && has("영업이익", 1)) say(1, "영업이익은 전년보다 나아지고 있습니다.", "일부 인정", "나아지고는 있지만 가격 부담은 그대로입니다.", ["op1"]);
  if (has("매물대", -1) && has("공시", 1)) say(1, "회사 사람이나 큰손, 자사주의 '사는' 공시가 있었습니다.", "일부 인정", "매물을 모두 받을 규모인지는 알 수 없습니다.", ["ds"]);

  const lowText = byKey.low60?.value;
  const risk = !enough ? [] : [
    ["위험을 감수하는 시각", `강세 근거 ${bull}개를 더 무겁게 봅니다. 지금 가격이 우려를 이미 반영했다고 가정합니다.`, lowText ? `틀리는 경우: 60거래일 최저가 ${lowText}이 깨질 때` : "틀리는 경우: 이익 추정치가 내려갈 때"],
    ["균형을 보는 시각", "가격이 평균선을 넘는지와 외국인·기관 수급이 같은 방향인지를 함께 봅니다.", "틀리는 경우: 둘이 엇갈린 채 가격만 먼저 움직일 때"],
    ["손실을 먼저 보는 시각", `약세 근거 ${bear}개를 더 무겁게 봅니다. 불확실성이 줄기 전에는 변동이 크다고 가정합니다.`, next ? `틀리는 경우: ${next.days}일 평균 ${won(next.avg)}을 회복할 때` : "틀리는 경우: 수급이 계속 들어올 때"]];

  const allRefs = [...items, ...toBull, ...toBear, ...brief, ...rebut].flatMap((x) => x.refs);
  const checks = [
    ["모든 근거 번호가 사실표에 있음", allRefs.every((k) => byKey[k])],
    ["종가가 그날 고가·저가 안에 있음 (어긋나면 확정 전 종가일 수 있음)", bars.every((b) => b.high >= Math.max(b.open, b.close) && b.low <= Math.min(b.open, b.close))],
    [evening ? "종목표 종가는 저녁 값이라 확정된 일봉 종가와 다름 (일봉 종가로 계산)" : "일봉 종가와 종목표 종가가 같음", s && last != null && !evening ? s.c === last : null],
    ["결론과 점수의 방향이 같음", !enough || tone === (Math.abs(diff) <= 1 ? "" : diff > 0 ? "up" : "down")]];
  const passed = checks.every(([, ok]) => ok !== false);
  const steps = [["사실표", `${facts.length}개 사실`], ["강세·약세", `근거 ${bull + bear}개`], ["반박", `${rebut.length}개`], ["리스크", risk.length ? "3가지 시각" : "보류"], ["심판", `${bull} 대 ${bear}`], ["정리·점검", passed ? "통과" : "확인 필요"]];
  const foot = (text, ...k) => ({ text, refs: k.filter((x) => byKey[x]) });
  const tiles = [
    ["trend", "최근 20거래일", "chg20", foot("한 달 남짓 흐름", "chg20")], ["peak", bars.length >= 240 ? "1년 고점 대비" : "최고가 대비", "drop", foot(`최근 ${bars.length}거래일 고가 기준`, "drop")],
    byKey.net20f ? ["people", "외국인 20일 순매수", "net20f", foot(`5일 ${byKey.net5f.value}`, "net5f")] : ["people", "외국인+기관 20일", "net20", foot(byKey.net5 ? `5일 ${byKey.net5.value}` : "", "net5")], ["bars", "PER", "per", foot(byKey.op1 ? `이익 ${byKey.op1.value}` : "최근 실적 기준", byKey.op1 ? "op1" : "per")],
  ].filter(([, , k]) => byKey[k]).map(([icon, label, k, f]) => ({ icon, label, value: byKey[k].value, foot: f }));
  return { date, facts, byKey, items, groups, bull, bear, judged, total: items.length, verdict, verdictSub, tone, line, brief, rebut, risk, checks, passed, steps, tiles, toBull, toBear, bars, wave: reportWave(bars) };
}

if (typeof module !== "undefined") module.exports = { buildStockReport, reportAfterBreak, reportWave, reportZigzag, REPORT_RULES };
