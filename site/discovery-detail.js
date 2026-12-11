"use strict";

const DISCOVERY_CHART_PATH = "./vendor/lightweight-charts-5.0.9.mjs";
const DISCLOSURE_COLOR = "#c4a3ff";
const CROSS_COLOR = "#4aced0";
const RECOVERY_COLOR = "#f6bf72";
const BAND_EXPANSION_MIN = 5;
const SIGNAL_VOLUME_MIN = 1.5;
const WAVE_RULES = {
  pivotBasis: "extremes", retracementMin: 0.236, retracementMax: 0.786, trendDays: 0,
  pivotConfirmDays: 2, initialRise: 0.10, riseDays: 5, pullbackDays: 3, breakoutLookback: 60, volumeMin: 1.5,
};
const WAVE_EXIT = { firstTrim: 0.5, trail: 0.05, horizon: 20, extensions: [1.618, 2.618] };
const isoDay = (day) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
let liveDiscoveryChart;
let disposeChartLabels;
let preferredPriceView = "candles";

function discoveryDetailShell() {
  return `<section class="discovery-detail" id="discovery-detail" aria-label="일봉·거래량과 공시">
    <div class="discovery-chart-card">
      <div class="discovery-toolbar" hidden>
        <div class="discovery-ranges" role="group" aria-label="차트 표시 기간">
          <button type="button" data-bars="20" aria-pressed="false">20일</button>
          <button type="button" data-bars="60" aria-pressed="false">60일</button>
          <button type="button" data-bars="all" aria-pressed="false">전체</button>
        </div>
        <div class="discovery-key"><span><i class="discovery-cross-key">─</i> 5일선</span>
          <span><i class="discovery-ma20-key">─</i> 20일선</span></div>
        <div class="discovery-price-views" role="group" aria-label="가격 표시 방식" hidden>
          <button type="button" data-price-view="candles" aria-pressed="false">캔들봉</button>
          <button type="button" data-price-view="close" aria-pressed="false">종가 점</button>
        </div>
        <button class="discovery-band-toggle" type="button" aria-pressed="false" hidden>볼린저밴드</button>
      </div>
      <div class="discovery-chart-plot" hidden>
        <div class="discovery-chart" aria-label="가격 및 거래량 차트"></div>
        <div class="discovery-chart-labels"></div>
      </div>
      <section class="discovery-wave-exit" aria-label="3파 보유자 익절 참고" hidden></section>
      <section class="discovery-cross-context" aria-label="최근 골든크로스 당일 비교" hidden></section>
      <section class="discovery-band-panel" aria-label="볼린저밴드 위치와 폭" hidden></section>
      <div class="discovery-chart-quote" hidden></div>
      <p class="discovery-chart-status">차트를 불러오는 중입니다.</p>
    </div>
    <section class="discovery-timeline" aria-label="발굴 신호와 주요 공시"></section>
  </section>`;
}

function disposeDiscoveryChart() {
  disposeChartLabels?.();
  disposeChartLabels = null;
  liveDiscoveryChart?.remove();
  liveDiscoveryChart = null;
}

const signalLabel = kind => kind === "cross" ? "골든크로스" : "20일선 돌파";

function filingLabel(kind) {
  if (kind === "임원·주요주주 주식 매수") return "내부자 매수";
  if (kind === "5% 이상 보유자 장내매수") return "5% 보유자 매수";
  if (kind === "자사주 취득 결정") return "자사주 취득";
  return kind;
}

function discoveryEventCard(event, id, body) {
  return `<article class="discovery-event discovery-tone-${event.type}" id="${id}" tabindex="-1">
    <div class="discovery-event-meta"><span>${esc(event.badge)}</span><time datetime="${isoDay(event.date)}">${ymd(event.date)}</time></div>
    <h4>${esc(event.title)}</h4>${body}</article>`;
}

function fillDiscoveryTimeline(root, events, signalRows, crossFacts, waves, catalogAvailable) {
  const signals = signalRows.flatMap(row => row.signals.map(type => ({
    date: row.date, type, title: signalLabel(type), badge: "발굴 신호",
    summary: type === "cross" ? "5일 이동평균선이 20일 이동평균선 위로 올라섰습니다." : "마감 가격이 20일 이동평균선 위로 올라섰습니다.",
    facts: type === "cross" ? crossFacts.get(row.date)?.facts : undefined,
    reading: type === "cross" ? crossFacts.get(row.date)?.verdict : undefined,
  })));
  signals.push(...waves);
  const waiting = [...signals, ...events.map(event => ({ ...event, type: "filing", badge: filingLabel(event.kind) }))]
    .sort((a, b) => b.date.localeCompare(a.date) || Number(a.type === "filing") - Number(b.type === "filing"));
  const byDate = new Map();
  const cards = waiting.map((event, index) => {
    const id = `discovery-event-${index}`;
    event.id = id;
    if (event.type === "filing") {
      if (!byDate.has(event.date)) byDate.set(event.date, []);
      byDate.get(event.date).push(event);
    }
    const summary = event.type === "filing" && !event.facts?.length && /(?:관련 공시가 접수됐습니다|공시가 확인됐습니다)\.$/.test(event.summary)
      ? "저장된 핵심 수치가 없습니다." : event.summary;
    const facts = event.facts?.length ? `<dl>${event.facts.map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join("")}</dl>` : "";
    const link = /^\d{14}$/.test(event.receipt || "") ? `<a href="https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${event.receipt}" target="_blank" rel="noopener noreferrer">DART 원문 보기</a>` : "";
    const reading = event.reading ? `<p><strong>${esc(event.reading.title)}</strong> · ${esc(event.reading.detail)}</p>` : "";
    return discoveryEventCard(event, id, `<p>${esc(summary)}</p>${facts}${reading}${link}`);
  });
  root.querySelector(".discovery-timeline").innerHTML = cards.length
    ? `<h3>발굴 신호와 주요 공시</h3><div class="discovery-event-list">${cards.join("")}</div>`
    : `<p class="hint">${catalogAvailable ? "저장된 신호와 주요 공시가 없습니다." : "공시 자료를 불러오지 못했습니다."}</p>`;
  return { signals, byDate };
}

function focusDiscoveryEvent(root, event) {
  const card = root.querySelector(`#${event.id}`);
  if (!card) return;
  card.focus({ preventScroll: true });
  card.scrollIntoView({ block: "nearest", behavior: "instant" });
}

function averageSeries(rows, count) {
  return rows.flatMap(({ time }, index) => {
    const window = rows.slice(Math.max(0, index - count + 1), index + 1);
    if (window.length !== count || window.some(row => row.close == null)) return [];
    return [{ time, value: window.reduce((sum, row) => sum + row.close, 0) / count }];
  });
}

function chartSignalRows(rows, fast, slow, scanRows) {
  // 발굴 목록은 최근 6거래일만 담는다. 상세 핀은 차트의 동일한 이동평균선에서 계산한다.
  const existing = new Map(scanRows.map(row => [row.date, { ...row, signals: row.signals.filter(type => type !== "cross") }]));
  const byTime = series => new Map(series.map(({ time, value }) => [time, value]));
  const fastValues = byTime(fast), slowValues = byTime(slow);
  let previous;
  for (const { time } of rows) {
    const diff = fastValues.get(time) - slowValues.get(time);
    if (previous <= 0 && diff > 0) {
      const date = time.replaceAll("-", "");
      const record = existing.get(date) ?? { date, signals: [] };
      record.signals.unshift("cross");
      existing.set(date, record);
    }
    previous = diff;
  }
  return [...existing.values()].filter(row => row.signals.length);
}

function bollingerBands(rows, middle) {
  const averageByDate = new Map(middle.map(({ time, value }) => [time, value]));
  return rows.map(({ time, close }, i) => {
    const mean = averageByDate.get(time);
    if (mean == null || mean <= 0) return null;
    const window = rows.slice(i - 19, i + 1);
    const deviation = Math.sqrt(window.reduce((sum, row) => sum + (row.close - mean) ** 2, 0) / 20);
    const upper = mean + 2 * deviation, lower = mean - 2 * deviation;
    const span = upper - lower;
    return { time, upper, lower, width: span / mean * 100, position: span > 0 ? (close - lower) / span : 0.5 };
  });
}

function bandWidthRank(band, recent) {
  if (recent.length !== 60 || !recent.every(Boolean)) return null;
  return recent.reduce((count, item) => count + (item.width < band.width ? 1 : item.width === band.width ? 0.5 : 0), 0) / 60;
}

function eventDayComparison(rows, bands, index, savedRatio) {
  const day = bands[index];
  const yesterday = bands[index - 1];
  const formatWidth = band => `${num(band.width, 1)}%`;
  const movement = day && yesterday
    ? Math.round(day.width * 10) - Math.round(yesterday.width * 10) : null;
  const expansion = day && yesterday && yesterday.width > 0
    ? (day.width / yesterday.width - 1) * 100 : null;
  const baseline = rows.slice(Math.max(0, index - 21), Math.max(0, index));
  const volume = rows[index]?.volume;
  const avg = baseline.length === 21 && baseline.every(row => Number.isFinite(row.volume))
    ? baseline.reduce((sum, row) => sum + row.volume, 0) / 21 : 0;
  const ratio = Number.isFinite(savedRatio) ? savedRatio
    : Number.isFinite(volume) && avg > 0 ? Math.round(volume / avg * 100) / 100 : null;
  const width = day ? (yesterday ? `${formatWidth(yesterday)} → ` : "") + formatWidth(day) : "비교 자료 없음";
  const trend = movement > 0 ? " · 확대" : movement < 0 ? " · 축소" : "";
  return { expansion, ratio, facts: [
    ["전일 → 당일 밴드 폭", width + trend],
    ["당일 거래량 / 직전 21일 평균", ratio == null ? "비교 자료 없음" : `${num(ratio, 2)}배`],
  ] };
}

function bollingerVerdict(rank, expansion, ratio, bar, previous, band) {
  if (expansion != null && expansion < BAND_EXPANSION_MIN) return {
    title: "골든크로스만 확인 · 확장 기준 미달",
    detail: `이동평균선은 교차했습니다. 밴드 폭은 전일 대비 ${BAND_EXPANSION_MIN}% 확대 기준에 못 미쳤습니다.`,
  };
  if (rank != null && rank > 0.2) return {
    title: "수축 구간 아님",
    detail: "직전 5일 중 가장 좁았던 폭도 종목의 최근 60거래일 하위 20%에 들지 않았습니다.",
  };
  if (rank == null || expansion == null) return {
    title: "밴드 수축·확장 판단 보류",
    detail: "종목의 평소 밴드 폭이나 전일 대비 변화를 비교할 기록이 부족합니다.",
  };
  if (ratio == null) return {
    title: "수축 후 확장 · 거래량 미확인",
    detail: "좁았던 밴드는 넓어졌습니다. 거래량을 비교할 자료가 없어 돌파에 거래가 붙었는지는 판단할 수 없습니다.",
  };
  if (ratio < SIGNAL_VOLUME_MIN) return {
    title: "수축 후 확장 · 거래량 기준 미달",
    detail: `변동성이 커졌습니다. 당일 거래량은 직전 21거래일 평균의 ${SIGNAL_VOLUME_MIN}배에 못 미쳤습니다.`,
  };
  const midpoint = (band.upper + band.lower) / 2;
  if (bar.close > previous.close && bar.close > midpoint) return {
    title: "상방 확장 · 거래량 동반",
    detail: "종가가 전일보다 올랐고 20일선 위에서 마감했습니다. 다음 종가도 20일선 위에 있는지 보세요.",
  };
  if (bar.close < previous.close && bar.close < midpoint) return {
    title: "하방 확장 · 거래량 동반",
    detail: "종가가 전일보다 내렸고 20일선 아래에서 마감했습니다. 골든크로스 당일에도 가격은 아래 방향으로 움직였습니다.",
  };
  return {
    title: "수축 후 확장 · 방향 엇갈림",
    detail: "거래량은 늘었지만 전일 대비 종가 방향과 20일선 위·아래 위치가 같은 방향을 가리키지 않습니다.",
  };
}

function goldenCrossFacts(rows, bands, signalRows) {
  const indexByDay = new Map(rows.map(({ time }, index) => [time.replaceAll("-", ""), index]));
  const facts = new Map();
  for (const signal of signalRows) {
    if (!signal.signals.includes("cross")) continue;
    const index = indexByDay.get(signal.date) ?? -1;
    const past = bands.slice(Math.max(0, index - 5), Math.max(0, index));
    const narrowest = past.length === 5 && past.every(Boolean)
      ? past.reduce((lowest, band) => band.width < lowest.width ? band : lowest)
      : null;
    const narrowIndex = narrowest ? indexByDay.get(narrowest.time.replaceAll("-", "")) : -1;
    const rank = narrowest ? bandWidthRank(narrowest, bands.slice(Math.max(0, narrowIndex - 59), narrowIndex + 1)) : null;
    const narrow = rank != null && rank <= 0.2;
    const compare = eventDayComparison(rows, bands, index, signal.volume_ratio);
    const lowest = narrowest ? `${num(narrowest.width, 1)}%` : "비교 자료 없음";
    facts.set(signal.date, {
      facts: [["직전 5일 최저 폭", lowest + (narrow ? " · 최근 60일 중 좁은 편" : "")], ...compare.facts],
      verdict: bollingerVerdict(rank, compare.expansion, compare.ratio, rows[index], rows[index - 1], bands[index]),
    });
  }
  return facts;
}

function fillGoldenCrossSummary(root, facts) {
  const latest = [...facts.keys()].sort().at(-1);
  if (!latest) return;
  const panel = root.querySelector(".discovery-cross-context");
  const { facts: metrics, verdict } = facts.get(latest);
  panel.innerHTML = `<h4>골든크로스 당일 · 볼린저밴드 <time datetime="${isoDay(latest)}">${ymd(latest)}</time></h4>
    <strong class="discovery-cross-verdict">${esc(verdict.title)}</strong>
    <p>${esc(verdict.detail)}</p>
    <dl>${metrics.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>
    <small>수축은 최근 60거래일 하위 20% · 확장은 전일 대비 밴드 폭 ${BAND_EXPANSION_MIN}% 이상 · 거래량 동반은 평균 ${SIGNAL_VOLUME_MIN}배 이상</small>`;
  panel.hidden = false;
}

function thirdWaveCandidates(rows, bands, rules = WAVE_RULES) {
  const { pivotConfirmDays: confirmationDays, breakoutLookback, trendDays } = rules;
  const highKey = rules.pivotBasis === "close" ? "close" : "high";
  const lowKey = rules.pivotBasis === "close" ? "close" : "low";
  const trendByDay = new Map(trendDays ? averageSeries(rows, trendDays).map(({ time, value }) => [time, value]) : []);
  const waves = [], pivots = [];
  let segmentStart = 0;
  for (let index = 0; index < rows.length; index++) {
    const bar = rows[index];
    if (![bar.high, bar.low, bar.close].every(value => Number.isFinite(value) && value > 0)) {
      pivots.length = 0;
      segmentStart = index + 1;
      continue;
    }
    if (index - 2 * confirmationDays < segmentStart) continue;
    const center = index - confirmationDays;
    const before = rows.slice(center - confirmationDays, center);
    const after = rows.slice(center + 1, index + 1);
    const pivot = rows[center];
    const isHigh = before.every(row => row[highKey] <= pivot[highKey]) && after.every(row => row[highKey] < pivot[highKey]);
    const isLow = before.every(row => row[lowKey] >= pivot[lowKey]) && after.every(row => row[lowKey] > pivot[lowKey]);
    if (isHigh !== isLow) {
      const type = isHigh ? "high" : "low";
      const price = pivot[isHigh ? highKey : lowKey];
      const last = pivots.at(-1);
      if (last?.type !== type) pivots.push({ index: center, type, price });
      else if (isHigh ? price >= last.price : price <= last.price) {
        pivots[pivots.length - 1] = { index: center, type, price };
      }
    }

    const [start, peak, pullback] = pivots.slice(-3);
    if (!pullback || pullback.type !== "low" || bar.close <= peak.price) continue;
    const rise = peak.price - start.price;
    if (rise / start.price < rules.initialRise || peak.index - start.index < rules.riseDays || pullback.index - peak.index < rules.pullbackDays) continue;
    const retracement = (peak.price - pullback.price) / rise;
    if (retracement < rules.retracementMin || retracement > rules.retracementMax || pullback.price <= start.price) continue;
    if (index - segmentStart < breakoutLookback) continue;
    const majorHigh = breakoutLookback ? Math.max(...rows.slice(index - breakoutLookback, index).map(row => row.high)) : peak.price;
    const trend = trendByDay.get(bar.time);
    const earlierTrend = trendByDay.get(rows[index - 10]?.time);
    if (!(bar.close > majorHigh) || (trendDays && !(bar.close > trend && trend > earlierTrend))) continue;
    const compare = eventDayComparison(rows, bands, index);
    if (compare.ratio == null || compare.ratio < rules.volumeMin) continue;
    // 이 눌림 저점이 깨졌거나 같은 파동을 이미 표시했다면 다시 찍지 않는다.
    if (rows.slice(pullback.index + 1, index + 1).some(row => row[lowKey] < pullback.price)
        || waves.at(-1)?.pullbackIndex === pullback.index) continue;

    const pivotText = point => {
      const day = rows[point.index].time.slice(5).replace("-", ".");
      return `${day} · ${num(point.price)}원`;
    };
    waves.push({
      date: bar.time.replaceAll("-", ""), type: "wave", badge: "관찰용",
      title: `3파 관찰 · ${breakoutLookback ? `${breakoutLookback}일 고점` : "첫 상승 고점"} 돌파`,
      pullbackIndex: pullback.index,
      firstRise: rise,
      secondLow: pullback.price,
      breakoutPrice: majorHigh,
      summary: `상승 후 눌림을 거친 종가가 ${breakoutLookback ? `직전 ${breakoutLookback}거래일 최고가를` : "첫 상승 고점을"} 넘었습니다.`,
      facts: [
        ["첫 상승 시작점", pivotText(start)],
        ["첫 상승 고점", pivotText(peak)],
        ["눌림 저점", `${pivotText(pullback)} · 상승폭의 ${num(retracement * 100, 1)}% 되돌림`],
        ["돌파 기준 → 종가", `${num(majorHigh)}원 → ${num(bar.close)}원`],
        ["파동 무효화", `첫 상승 시작가 ${num(start.price)}원 하회`],
        ...(trendDays ? [[`${trendDays}일선`, `${num(earlierTrend)}원 → ${num(trend)}원 · 10거래일 전 대비`]] : []),
        ...compare.facts,
      ],
      reading: { title: "보유자 관찰용", detail: `고가·저가로 파동을 잡고 종가로 돌파를 확인합니다. 눌림 폭은 ${num(rules.retracementMin * 100, 1)}~${num(rules.retracementMax * 100, 1)}%, 거래량은 직전 21거래일 평균의 ${num(rules.volumeMin, 1)}배 이상입니다.` },
    });
  }
  return waves;
}

function waveExitPlan(rows, wave, settings = WAVE_EXIT) {
  const start = rows.findIndex(row => row.time === isoDay(wave.date));
  if (start < 0 || rows[start].close == null) return null;
  const extensions = settings.extensions.map(multiple => ({
    multiple, price: wave.secondLow + wave.firstRise * multiple, reachedOn: null,
  }));
  const path = [];
  let peak = rows[start].close;
  let status = "open";
  let previous = peak;
  for (let index = start; index < rows.length && index - start <= settings.horizon; index++) {
    const { close, time } = rows[index];
    if (!Number.isFinite(close) || close <= 0 || Math.abs(close / previous - 1) > 0.305) {
      status = "unverified";
      break;
    }
    previous = close;
    peak = Math.max(peak, close);
    const trail = peak * (1 - settings.trail);
    path.push({ time, close, trail });
    for (const level of extensions) if (!level.reachedOn && close >= level.price) level.reachedOn = time;
    if (index - start === settings.horizon) {
      status = "expired";
      break;
    }
    if (close < trail) {
      status = "breached";
      break;
    }
  }
  return { date: wave.date, settings, extensions, status, path, last: path.at(-1), peak };
}

function fillWaveExitPanel(root, plan) {
  if (!plan) return;
  const panel = root.querySelector(".discovery-wave-exit");
  const { date, status, settings, extensions, last, peak } = plan;
  const pct = num(settings.trail * 100);
  const trim = num(settings.firstTrim * 100);
  const until = ymd(last.time.replaceAll("-", ""));
  const state = {
    open: "보호선 추적 중",
    breached: `${until} 종가가 보호선을 이탈했습니다. 모의 정리 기준은 다음 시가입니다.`,
    expired: `${until} 종가로 ${settings.horizon}거래일 관찰을 마쳤습니다.`,
    unverified: "종가 공백 또는 큰 가격 단절 이후는 확인할 수 없습니다.",
  }[status];
  panel.innerHTML = `<div class="discovery-wave-exit-header">
      <h4>3파 보유자 익절 참고 <time datetime="${isoDay(date)}">${ymd(date)} 감지</time></h4>
      <button type="button" data-wave-lines aria-pressed="false" hidden>차트에 가격선 표시</button>
    </div>
    <p><strong>분할 정리 참고</strong> · 감지 다음 시가에 ${trim}% 정리</p>
    <dl class="discovery-wave-exit-values">
      <div>
        <dt>잔량 보호선</dt><dd>${num(last.trail)}원</dd>
        <dd class="discovery-wave-level-use">종가가 밑돌면 잔량 정리 검토</dd>
        <dd class="discovery-wave-level-detail">감지 후 최고 종가 ${num(peak)}원에서 ${pct}% 아래</dd>
      </div>
      ${extensions.map((level, index) => `<div>
        <dt>${level.multiple}배 확장 참고가</dt><dd>${num(level.price)}원</dd>
        <dd class="discovery-wave-level-use">${index === 0 ? "도달하면 일부 익절 검토" : "추가 상승으로 도달하면 잔량 익절 검토"}</dd>
        <dd class="discovery-wave-level-detail">${level.reachedOn
          ? `${ymd(level.reachedOn.replaceAll("-", "")).slice(5)} 종가 도달` : "관찰 기간 중 종가 미도달"}</dd>
      </div>`).join("")}
    </dl>
    <small class="discovery-wave-exit-formula">확장 참고가 = 2파 눌림 저점 + 1파 상승폭 × 해당 배수</small>
    <small class="discovery-wave-exit-status" data-status="${status}">${esc(state)}</small>`;
  panel.hidden = false;
}

function attachWaveExitLines(lwc, chart, root, plan, priceFormat) {
  if (!plan?.path.length) return;
  const toggle = root.querySelector("[data-wave-lines]");
  const lineSeries = [
    { name: "잔량 보호선", color: "#59d8b7", value: point => point.trail },
    ...plan.extensions.map((level, index) => ({
      name: `${level.multiple}배 확장 참고가`, color: index === 0 ? "#f6bf72" : "#c4a3ff", value: () => level.price,
    })),
  ].map(({ name, color, value }, index) => {
    const series = chart.addSeries(lwc.LineSeries, {
      title: name, priceFormat, color, lineWidth: 1, lineStyle: index ? lwc.LineStyle.Dashed : lwc.LineStyle.Solid,
      visible: false, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      pointMarkersVisible: plan.path.length === 1, autoscaleInfoProvider: () => null,
    });
    series.setData(plan.path.map(point => ({ time: point.time, value: value(point) })));
    return series;
  });
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    const show = toggle.getAttribute("aria-pressed") !== "true";
    lineSeries.forEach(line => line.applyOptions({ visible: show }));
    toggle.setAttribute("aria-pressed", show);
    toggle.textContent = show ? "차트 가격선 숨기기" : "차트에 가격선 표시";
  });
}

function fillBandPanel(panel, band, recent) {
  if (!band) {
    panel.textContent = "이 날짜에는 밴드를 계산할 최근 20거래일 종가가 부족합니다.";
    return;
  }
  const p = band.position;
  const position = p > 1 ? "상단 위" : p < 0 ? "하단 아래" : p >= 2 / 3 ? "상단 쪽" : p <= 1 / 3 ? "하단 쪽" : "중간";
  const rank = bandWidthRank(band, recent);
  const comparison = rank == null ? "" : `<small>최근 60거래일 중 ${rank <= 0.2 ? "좁은 편" : rank >= 0.8 ? "넓은 편" : "보통"}</small>`;
  panel.innerHTML = `<div class="discovery-band-title"><span>밴드 위치</span><strong>${position}</strong></div>
    <div class="discovery-band-track" aria-hidden="true"><i style="left:${Math.max(0, Math.min(1, p)) * 100}%"></i></div>
    <div class="discovery-band-ticks" aria-hidden="true"><span>하단</span><span>20일선</span><span>상단</span></div>
    <div class="discovery-band-values"><span>하단 <b>${num(band.lower)}원</b></span><span>상단 <b>${num(band.upper)}원</b></span>
      <span>폭 <b>${num(band.width, 1)}%</b> ${comparison}</span></div>`;
}

function mountBollingerBands(lwc, chart, root, rows, bands, priceFormat) {
  const toggle = root.querySelector(".discovery-band-toggle");
  if (!bands.some(Boolean)) return () => {};

  const panel = root.querySelector(".discovery-band-panel");
  const indexByDate = new Map(rows.map(({ time }, i) => [time, i]));
  const edges = ["upper", "lower"].map(edge => {
    const line = chart.addSeries(lwc.LineSeries, {
      priceFormat, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
      color: "#9e89d4", lineWidth: 1, visible: false,
    });
    line.setData(rows.map(({ time }, i) => bands[i] ? { time, value: bands[i][edge] } : { time }));
    return line;
  });

  let enabled = false, shownDate;
  const renderer = {
    draw(target) {
      if (!enabled) return;
      const timeScale = chart.timeScale();
      target.useMediaCoordinateSpace(({ context }) => {
        context.fillStyle = "rgba(162, 124, 234, 0.13)";
        let run = [];
        const fill = () => {
          if (run.length > 1) {
            context.beginPath();
            context.moveTo(run[0].x, run[0].top);
            for (const point of run) context.lineTo(point.x, point.top);
            for (const point of run.reverse()) context.lineTo(point.x, point.bottom);
            context.closePath();
            context.fill();
          }
          run = [];
        };
        for (const band of bands) {
          if (!band) {
            fill();
            continue;
          }
          const x = timeScale.timeToCoordinate(band.time);
          const top = edges[0].priceToCoordinate(band.upper);
          const bottom = edges[1].priceToCoordinate(band.lower);
          if (x == null || top == null || bottom == null) fill();
          else run.push({ x, top, bottom });
        }
        fill();
      });
    },
  };
  const view = { zOrder: () => "bottom", renderer: () => renderer };
  edges[0].attachPrimitive({ paneViews: () => [view] });

  const show = time => {
    if (time === shownDate) return;
    shownDate = time;
    if (!enabled) return;
    const i = indexByDate.get(time);
    fillBandPanel(panel, bands[i], bands.slice(Math.max(0, i - 59), i + 1));
  };
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    enabled = !enabled;
    toggle.setAttribute("aria-pressed", enabled);
    panel.hidden = !enabled;
    edges.forEach(edge => edge.applyOptions({ visible: enabled }));
    if (enabled) {
      const date = shownDate;
      shownDate = undefined;
      show(date);
    }
  });
  return show;
}

function chartLabels(chart, priceSeries, layer, annotations, onSelect) {
  const labels = annotations.map(item => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `discovery-callout discovery-tone-${item.type}`;
    button.setAttribute("aria-label", `${ymd(item.event.date)} ${item.text} 자세히`);
    const stamp = document.createElement("time");
    stamp.dateTime = isoDay(item.event.date);
    stamp.textContent = ymd(item.event.date).slice(5);
    const title = document.createElement("strong");
    title.textContent = item.text;
    button.append(stamp, title);
    button.addEventListener("click", () => onSelect(item.event));
    const point = document.createElement("i");
    point.className = `discovery-chart-point discovery-tone-${item.type}`;
    const leader = document.createElement("i");
    leader.className = `discovery-chart-leader discovery-tone-${item.type}`;
    button.hidden = point.hidden = leader.hidden = true;
    layer.append(leader, point, button);
    return { ...item, button, point, leader };
  });

  let frame = 0;
  function render() {
    frame = 0;
    const timeScale = chart.timeScale();
    const width = timeScale.width();
    const height = chart.panes()[0].getHeight();
    const visible = [];
    for (const item of labels) {
      const end = timeScale.timeToCoordinate(item.time);
      const start = item.previous ? timeScale.timeToCoordinate(item.previous) : null;
      const x = end == null ? null : start == null ? end : start + (end - start) * item.fraction;
      const y = priceSeries.priceToCoordinate(item.price);
      item.point.hidden = x == null || y == null || x < 4 || x > width - 4 || y < 4 || y > height - 4;
      if (item.point.hidden) continue;
      item.point.style.left = `${x}px`;
      item.point.style.top = `${y}px`;
      visible.push({ ...item, x, y });
    }

    // Make each latest visible event readable. Older anchors stay on their original dates.
    const usedTypes = new Set(), placed = [], featured = new Set();
    for (const item of visible.reverse()) {
      if (usedTypes.has(item.type)) continue;
      item.button.hidden = false;
      const w = item.button.offsetWidth, h = item.button.offsetHeight;
      const left = Math.max(7, Math.min(width - w - 7, item.x - w / 2));
      const clampY = value => Math.max(6, Math.min(height - h - 6, value));
      const choices = [-26 - h, 27, -54 - h, 55, -82 - h, 83].map(d => clampY(item.y + d));
      const top = choices.find(t => placed.every(p => left + w + 6 < p.left || p.right + 6 < left || t + h + 6 < p.top || p.bottom + 6 < t));
      if (top == null) continue;
      usedTypes.add(item.type);
      placed.push({ left, right: left + w, top, bottom: top + h });
      item.button.style.left = `${left}px`;
      item.button.style.top = `${top}px`;
      featured.add(item.button);
      const dx = Math.max(left + 5, Math.min(left + w - 5, item.x)) - item.x;
      const dy = (top > item.y ? top : top + h) - item.y;
      item.leader.hidden = false;
      Object.assign(item.leader.style, {
        left: `${item.x}px`, top: `${item.y}px`, width: `${Math.hypot(dx, dy)}px`,
        transform: `rotate(${Math.atan2(dy, dx)}rad)`,
      });
    }
    for (const { button, leader, point } of labels) {
      const active = featured.has(button);
      if (button.hidden === active) button.hidden = !active;
      if (leader.hidden === active) leader.hidden = !active;
      point.classList.toggle("featured", active);
    }
  }
  const refresh = () => { if (!frame) frame = requestAnimationFrame(render); };
  const resize = new ResizeObserver(refresh);
  resize.observe(layer);
  chart.timeScale().subscribeVisibleLogicalRangeChange(refresh);
  chart.subscribeCrosshairMove(refresh);
  refresh();
  const dispose = () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    chart.timeScale().unsubscribeVisibleLogicalRangeChange(refresh);
    chart.unsubscribeCrosshairMove(refresh);
  };
  return { dispose, refresh };
}

function mountDiscoveryChart(lwc, root, rows, short, long, bands, signals, filingByDate, exitPlan) {
  const host = root.querySelector(".discovery-chart");
  const quote = root.querySelector(".discovery-chart-quote");
  const ranges = root.querySelector(".discovery-ranges");
  root.querySelector(".discovery-chart-plot").hidden = quote.hidden = root.querySelector(".discovery-toolbar").hidden = false;
  const hasCandles = rows.some(row => row.open != null);
  const hasCloseOnly = rows.some(row => row.close != null && row.open == null);
  const priceViewControls = root.querySelector(".discovery-price-views");
  const showCandles = hasCandles && preferredPriceView === "candles";

  const priceFormat = { type: "custom", minMove: 1, formatter: value => num(value) };
  const up = "#ff716d", down = "#6f9fff", grid = "#263547", muted = "#a1b2c6";
  const chart = lwc.createChart(host, {
    autoSize: true,
    layout: { textColor: muted, background: { color: "#121e2b" }, attributionLogo: true },
    grid: { vertLines: { color: grid, visible: false }, horzLines: { color: grid } },
    timeScale: { borderColor: grid, rightOffset: 3 },
    rightPriceScale: { borderColor: grid, scaleMargins: { top: 0.14, bottom: 0.12 } },
    handleScroll: { vertTouchDrag: false },
    localization: { locale: "ko-KR" },
  });
  liveDiscoveryChart = chart;
  const seriesOptions = { priceFormat, priceLineVisible: false, lastValueVisible: false };
  // 종가만 확인된 날도 같은 시간축에 표시한다. 확인되지 않은 시·고·저로 봉을 만들지 않는다.
  const closeLine = chart.addSeries(lwc.LineSeries, {
    ...seriesOptions, color: "#d9e6f2", lineWidth: 1,
    lineVisible: !showCandles, pointMarkersVisible: !showCandles, crosshairMarkerVisible: false,
  });
  closeLine.setData(rows.map(({ time, close }) => close == null ? { time } : { time, value: close }));
  let candles, closeOnly;
  if (hasCandles) {
    candles = chart.addSeries(lwc.CandlestickSeries, {
      ...seriesOptions, upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false,
      visible: showCandles,
    });
    candles.setData(rows.map(row => row.open == null ? { time: row.time } : row));
  }
  if (hasCandles && hasCloseOnly) {
    closeOnly = chart.addSeries(lwc.LineSeries, {
      ...seriesOptions, color: muted, lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 3,
      visible: showCandles,
    });
    closeOnly.setData(rows.flatMap(({ time, close, open }) => close != null && open == null ? [{ time, value: close }] : []));
  }
  for (const [data, color] of [[short, CROSS_COLOR], [long, RECOVERY_COLOR]]) {
    const average = chart.addSeries(lwc.LineSeries, { ...seriesOptions, color, lineWidth: 2 });
    average.setData(data);
  }
  if (rows.some(row => row.volume != null)) {
    const volume = chart.addSeries(lwc.HistogramSeries, {
      priceFormat: { type: "custom", minMove: 1, formatter: value => Math.abs(value) >= 10000 ? `${num(value / 10000, 1)}만` : num(value) },
      priceLineVisible: false,
    }, 1);
    volume.setData(rows.map(row => row.volume == null ? { time: row.time } : {
      time: row.time, value: row.volume, color: row.close >= row.open ? up : down,
    }));
    chart.panes()[1].setHeight(76);
  }

  const rowByTime = new Map(rows.map(row => [row.time, row]));
  const previousByTime = new Map(rows.slice(1).map((row, i) => [row.time, rows[i].time]));
  const shortByDate = new Map(short.map(item => [item.time, item.value]));
  const longByDate = new Map(long.map(item => [item.time, item.value]));
  const annotations = signals.flatMap(event => {
    const time = isoDay(event.date);
    const row = rowByTime.get(time);
    if (row?.close == null) return [];
    if (event.type === "wave") return [{ event, type: event.type, text: "3파 관찰", time, price: row.close }];
    const isCross = event.type === "cross";
    const now = longByDate.get(time);
    const previousTime = previousByTime.get(time);
    const last = longByDate.get(previousTime);
    const from = (isCross ? shortByDate.get(previousTime) : rowByTime.get(previousTime)?.close) - last;
    const to = (isCross ? shortByDate.get(time) : row.close) - now;
    const crosses = from <= 0 && to > 0;
    const fraction = crosses ? -from / (to - from) : 1;
    return [{ event, type: event.type, text: event.title, time,
      previous: crosses ? previousTime : null, fraction,
      price: crosses ? last + (now - last) * fraction : now ?? row.close }];
  });
  const chartDates = new Map();
  for (const [date, reports] of filingByDate) {
    const reportDay = isoDay(date);
    const row = rows.find(row => row.time >= reportDay && row.close != null);
    if (!row || reportDay < rows[0].time) continue;
    const existing = chartDates.get(row.time) || [];
    chartDates.set(row.time, [...existing, ...reports]);
  }
  for (const [time, reports] of chartDates) {
    const row = rowByTime.get(time);
    const event = reports[0];
    const text = reports.length > 1 ? `공시 ${reports.length}건` : filingLabel(event.kind);
    annotations.push({ event, type: "filing", text, time, price: row.high ?? row.close });
  }
  annotations.sort((a, b) => a.time.localeCompare(b.time) || a.event.date.localeCompare(b.event.date));
  const labels = chartLabels(chart, closeLine, root.querySelector(".discovery-chart-labels"), annotations, event => focusDiscoveryEvent(root, event));
  disposeChartLabels = labels.dispose;
  if (hasCandles) {
    const buttons = [...priceViewControls.querySelectorAll("button")];
    buttons.forEach(button => {
      button.setAttribute("aria-pressed", button.dataset.priceView === preferredPriceView);
      button.addEventListener("click", () => {
        preferredPriceView = button.dataset.priceView;
        const isCandleView = preferredPriceView === "candles";
        buttons.forEach(control => control.setAttribute("aria-pressed", control === button));
        candles.applyOptions({ visible: isCandleView });
        closeOnly?.applyOptions({ visible: isCandleView });
        closeLine.applyOptions({ lineVisible: !isCandleView, pointMarkersVisible: !isCandleView });
        labels.refresh();
      });
    });
    priceViewControls.hidden = false;
  }
  chart.subscribeClick(({ time }) => {
    const event = chartDates.get(time)?.[0];
    if (event) focusDiscoveryEvent(root, event);
  });

  const latest = rows.findLast(row => row.close != null);
  closeLine.createPriceLine({ price: latest.close, color: muted, lineWidth: 1, lineStyle: lwc.LineStyle.Dotted });
  const showBand = mountBollingerBands(lwc, chart, root, rows, bands, priceFormat);
  attachWaveExitLines(lwc, chart, root, exitPlan, priceFormat);
  let shownQuote;
  const showQuote = row => {
    if (row === shownQuote) return;
    shownQuote = row;
    showBand(row.time);
    const values = row.open == null ? [["종가", `${num(row.close)}원`]] : [
      ["시가", num(row.open)], ["고가", num(row.high)], ["저가", num(row.low)], ["종가", num(row.close)],
    ];
    quote.innerHTML = `<div class="discovery-quote-date"><time datetime="${row.time}">${ymd(row.time.replaceAll("-", ""))}</time>${row.volume == null ? "" : `<span>거래량 <b>${num(row.volume)}주</b></span>`}</div>
      <dl>${values.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
  };
  showQuote(latest);
  chart.subscribeCrosshairMove(({ time }) => {
    const row = rowByTime.get(time);
    showQuote(row?.close != null ? row : latest);
  });
  const rangeButtons = [...ranges.querySelectorAll("button")];
  const showRange = button => {
    rangeButtons.forEach(control => control.setAttribute("aria-pressed", control === button));
    const count = button.dataset.bars === "all" ? rows.length : Number(button.dataset.bars);
    chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, rows.length - count), to: rows.length + 1 });
  };
  ranges.addEventListener("click", event => {
    const button = event.target.closest("button[data-bars]");
    if (button) showRange(button);
  });
  showRange(rangeButtons[matchMedia("(max-width: 520px)").matches ? 0 : 1]);
}

function discoveryChartData(file) {
  const key = `charts/candles/${file}`;
  return (shardCache[key] ||= fetch(`data/${key}.json`, { cache: "no-cache" })
    .then(response => response.ok ? response.json() : null).catch(() => null)
    .then(data => {
      if (data == null) delete shardCache[key];
      return data;
    }));
}

function discoveryChartRows(code, discovery, bundle, savedSeries, snapshot) {
  const saved = new Map([...savedSeries].filter(([, close]) => Number.isFinite(close)));
  for (const row of discovery.signals) {
    if (Number.isFinite(row.close)) saved.set(row.date, row.close);
  }
  if (Number.isFinite(snapshot.close)) saved.set(snapshot.date, snapshot.close);
  const bars = new Map((bundle?.stocks?.[code] || []).map((bar, i) => [bundle.days[i], bar]));
  const days = [...new Set([...bars.keys(), ...saved.keys()])].filter(day => day <= discovery.date).sort();
  return days.map(day => {
    const time = isoDay(day);
    const savedClose = saved.get(day);
    const bar = bars.get(day);
    if (!bar || (savedClose != null && savedClose !== bar[3])) {
      return { time, close: savedClose, closeOnly: savedClose != null };
    }
    const [open, high, low, close, volume] = bar;
    return { time, open, high, low, close, volume };
  });
}

async function renderDiscoveryDetail(code, date, root, savedSeries, snapshot) {
  const [bundle, catalog, scan] = await Promise.all([
    discoveryChartData(shardOf(code)), discoveryChartData("disclosures"), fetchDiscovery(date),
  ]);
  const discovery = { date, signals: (scan?.items || []).filter(row => row.code === code) };
  if (!root.isConnected || !$("#detail").open) return;
  const status = root.querySelector(".discovery-chart-status");
  const rows = discoveryChartRows(code, discovery, bundle, savedSeries, snapshot);
  const short = averageSeries(rows, 5);
  const long = averageSeries(rows, 20);
  const bands = bollingerBands(rows, long);
  const signalRows = chartSignalRows(rows, short, long, discovery.signals);
  const crossFacts = goldenCrossFacts(rows, bands, signalRows);
  fillGoldenCrossSummary(root, crossFacts);

  const events = (catalog?.events || []).filter(event => event.code === code && event.date <= discovery.date);
  const waves = thirdWaveCandidates(rows, bands);
  const exitPlans = waves.map(wave => {
    const plan = waveExitPlan(rows, wave);
    if (plan) {
      wave.facts.push(...plan.extensions.map(level => [`${level.multiple}배 확장 참고가`, `${num(level.price)}원`]));
    }
    return plan;
  });
  const exitPlan = exitPlans.at(-1);
  fillWaveExitPanel(root, exitPlan);
  const { signals, byDate } = fillDiscoveryTimeline(root, events, signalRows, crossFacts, waves, Boolean(catalog));

  if (!rows.some(row => row.close != null)) {
    status.textContent = "이 기준일의 KRX 일봉·거래량 기록이 아직 없습니다.";
    return;
  }
  const last = rows.findLast(row => row.close != null);
  const lastDay = last.time.replaceAll("-", "");
  const header = $("#detail-body [data-discovery-price]");
  if (header) header.textContent = num(last.close);
  const incomplete = rows.some(row => row.closeOnly);
  const candleCount = rows.filter(row => row.open != null).length;
  const priceStatus = !bundle ? " · 일봉·거래량을 불러오지 못했습니다" : candleCount
    ? ` · 일봉 ${candleCount}거래일${incomplete ? " · 일부 날짜는 종가만 표시" : ""}` : " · 종가만 확인됨";
  status.textContent = `${ymd(lastDay)} 마감${priceStatus}` +
    (catalog ? "" : " · 공시 자료를 불러오지 못했습니다.");
  try {
    const lwc = await import(DISCOVERY_CHART_PATH);
    if (root.isConnected && $("#detail").open) mountDiscoveryChart(lwc, root, rows, short, long, bands, signals, byDate, exitPlan);
  } catch (error) {
    disposeDiscoveryChart();
    root.querySelector(".discovery-chart-plot").hidden = true;
    root.querySelector(".discovery-chart-quote").hidden = true;
    root.querySelector(".discovery-toolbar").hidden = true;
    status.textContent = "차트를 표시할 수 없습니다. 저장된 신호와 공시는 아래에 표시됩니다.";
  }
}
