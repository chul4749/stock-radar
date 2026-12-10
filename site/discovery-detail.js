"use strict";

const DISCOVERY_CHART_PATH = "./vendor/lightweight-charts-5.0.9.mjs";
const DISCLOSURE_COLOR = "#7c58c4";
const CROSS_COLOR = "#16815d";
const RECOVERY_COLOR = "#2074bb";
const isoDay = (day) => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;
let liveDiscoveryChart;

function discoveryDetailShell() {
  return `<section class="discovery-detail" id="discovery-detail">
    <h3 class="sub">일봉·거래량과 주요 공시</h3>
    <p class="hint discovery-chart-status">일봉과 공시를 불러오는 중입니다.</p>
    <div class="discovery-ranges" role="group" aria-label="차트 표시 기간" hidden>
      <button type="button" data-bars="20" aria-pressed="false">20일</button>
      <button type="button" data-bars="60" aria-pressed="true">60일</button>
      <button type="button" data-bars="all" aria-pressed="false">전체</button>
    </div>
    <div class="discovery-key hint" hidden>
      <span><i class="discovery-cross-key">▲</i> 골든크로스</span><span><i class="discovery-recovery-key">■</i> 20일선 돌파</span><span><i class="discovery-filing-key">●</i> 공시</span>
      <span>5일선 녹색 · 20일선 주황색</span>
    </div>
    <div class="discovery-chart-quote" hidden></div>
    <div class="discovery-chart" hidden></div>
    <div class="discovery-pin-list"></div>
    <div class="discovery-filing" aria-live="polite" hidden></div>
  </section>`;
}

function disposeDiscoveryChart() {
  liveDiscoveryChart?.remove();
  liveDiscoveryChart = null;
}

function showDiscoveryFiling(root, date, events) {
  const panel = root.querySelector(".discovery-filing");
  panel.hidden = false;
  root.querySelectorAll("[data-filing-day]").forEach(button => {
    button.setAttribute("aria-pressed", button.dataset.filingDay === date);
  });
  panel.innerHTML = `<p class="hint">원문 링크는 DART에서 열립니다. 접속이 제한된 곳에서도 아래 요약을 읽을 수 있습니다.</p>
    ${events.map(event => `<article>
      <small>${ymd(event.date)} · ${esc(event.kind)}</small>
      <p><b>${esc(event.title)}</b></p>
      <p>${esc(event.summary)}</p>
      ${event.facts?.length ? `<dl>${event.facts.map(([key, value]) => `<dt>${esc(key)}</dt><dd>${esc(value)}</dd>`).join("")}</dl>` : `<p class="hint">본문의 핵심 수치를 저장한 기록이 없습니다.</p>`}
      ${/^\d{14}$/.test(event.receipt) ? `<a href="https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${event.receipt}" target="_blank" rel="noopener noreferrer">DART 원문 보기</a>
      <small> · 접수번호 ${event.receipt}</small>` : ""}
    </article>`).join("")}`;
}

function averageSeries(rows, count) {
  return rows.flatMap(({ time }, index) => {
    const window = rows.slice(Math.max(0, index - count + 1), index + 1);
    if (window.length !== count || window.some(row => row.close == null)) return [];
    return [{ time, value: window.reduce((sum, row) => sum + row.close, 0) / count }];
  });
}

function chartColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function mountDiscoveryChart(lwc, root, rows, signalRows, filingByDate) {
  const host = root.querySelector(".discovery-chart");
  const quote = root.querySelector(".discovery-chart-quote");
  const ranges = root.querySelector(".discovery-ranges");
  host.hidden = quote.hidden = root.querySelector(".discovery-key").hidden = ranges.hidden = false;
  const up = chartColor("--up"), down = chartColor("--down");
  const chart = lwc.createChart(host, {
    autoSize: true,
    layout: { textColor: chartColor("--text"), background: { color: chartColor("--card") }, attributionLogo: true },
    grid: { vertLines: { color: chartColor("--line") }, horzLines: { color: chartColor("--line") } },
    timeScale: { borderColor: chartColor("--line"), rightOffset: 3 },
    rightPriceScale: { borderColor: chartColor("--line") },
  });
  liveDiscoveryChart = chart;
  const candles = chart.addSeries(lwc.CandlestickSeries, {
    upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false,
    priceFormat: { type: "price", precision: 0, minMove: 1 },
  });
  candles.setData(rows);
  for (const [period, color] of [[5, CROSS_COLOR], [20, "#bc6500"]]) {
    const average = chart.addSeries(lwc.LineSeries, {
      color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false,
      priceFormat: { type: "price", precision: 0, minMove: 1 },
    });
    average.setData(averageSeries(rows, period));
  }
  const volume = chart.addSeries(lwc.HistogramSeries, { priceFormat: { type: "volume" }, priceLineVisible: false }, 1);
  volume.setData(rows.map(row => row.volume == null ? { time: row.time } : {
    time: row.time, value: row.volume, color: row.close >= row.open ? up : down,
  }));
  chart.panes()[1].setHeight(72);

  const closingDays = new Set(rows.filter(row => row.close != null).map(row => row.time));
  const markers = signalRows.flatMap(row => {
    const time = isoDay(row.date);
    if (!closingDays.has(time)) return [];
    return row.signals.map(signal => {
      const cross = signal === "cross";
      return { time, position: "belowBar", shape: cross ? "arrowUp" : "square",
        color: cross ? CROSS_COLOR : RECOVERY_COLOR };
    });
  });
  const chartDates = new Map();
  for (const date of filingByDate.keys()) {
    const time = rows.find(row => row.time >= isoDay(date) && row.close != null)?.time;
    if (!time || isoDay(date) < rows[0].time) continue;
    const dates = chartDates.get(time) || [];
    dates.push(date);
    chartDates.set(time, dates);
  }
  for (const [time, dates] of chartDates) {
    const count = dates.reduce((n, date) => n + filingByDate.get(date).length, 0);
    markers.push({ id: `filing-${time}`, time, position: "aboveBar", color: DISCLOSURE_COLOR,
      shape: "circle", text: count > 1 ? String(count) : "" });
  }
  markers.sort((a, b) => a.time.localeCompare(b.time));
  lwc.createSeriesMarkers(candles, markers);
  chart.subscribeClick(param => {
    const time = typeof param.hoveredObjectId === "string" && param.hoveredObjectId.startsWith("filing-")
      ? param.hoveredObjectId.slice(7) : param.time;
    const dates = chartDates.get(time);
    if (dates?.length) showDiscoveryFiling(root, dates[0], dates.flatMap(date => filingByDate.get(date)));
  });

  const rowByTime = new Map(rows.map(row => [row.time, row]));
  const latest = rows.findLast(row => row.close != null);
  const priceLine = row => `${row.time} · 시 ${num(row.open)} · 고 ${num(row.high)} · 저 ${num(row.low)} · 종 ${num(row.close)}${row.volume == null ? "" : ` · 거래량 ${num(row.volume)}주`}`;
  quote.textContent = priceLine(latest);
  chart.subscribeCrosshairMove(({ time }) => {
    const row = rowByTime.get(time);
    quote.textContent = priceLine(row?.close != null ? row : latest);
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
  showRange(rangeButtons[1]);
}

const discoveryFilingData = () => {
  const key = "charts/candles/disclosures";
  return (shardCache[key] ||= fetch(`data/${key}.json`, { cache: "no-cache" })
    .then(response => response.ok ? response.json() : null).catch(() => null));
};

async function renderDiscoveryDetail(code, discovery, root) {
  const [bundle, catalog, stockIndex] = await Promise.all([
    loadShard("charts/candles", code), discoveryFilingData(), loadStocks(),
  ]);
  if (!root.isConnected || !$("#detail").open) return;
  const status = root.querySelector(".discovery-chart-status");
  const values = bundle?.stocks?.[code] || [];
  const rows = values.flatMap((bar, i) => {
    const day = bundle.days[i];
    if (day > discovery.date) return [];
    const time = isoDay(day);
    if (!bar) return [{ time }];
    const [open, high, low, close, volume] = bar;
    return [{ time, open, high, low, close, volume }];
  });

  const events = (catalog?.events || []).filter(event => event.code === code && event.date <= discovery.date);
  const byDate = new Map();
  for (const event of events) {
    if (!byDate.has(event.date)) byDate.set(event.date, []);
    byDate.get(event.date).push(event);
  }
  const buttons = root.querySelector(".discovery-pin-list");
  buttons.innerHTML = [...byDate].map(([day, reports]) => `<button type="button" data-filing-day="${day}" aria-pressed="false">${ymd(day).slice(5)} ${esc(reports[0].kind)}${rows.length && isoDay(day) < rows[0].time ? " · 차트 범위 밖" : ""}${reports.length > 1 ? ` 외 ${reports.length - 1}건` : ""}</button>`).join("");
  buttons.addEventListener("click", e => {
    const day = e.target.closest("[data-filing-day]")?.dataset.filingDay;
    if (day) showDiscoveryFiling(root, day, byDate.get(day));
  });

  if (!rows.some(row => row.close != null)) {
    status.textContent = "이 기준일의 KRX 일봉·거래량 기록이 아직 없습니다.";
    return;
  }
  const last = rows.findLast(row => row.close != null);
  const lastDay = last.time.replaceAll("-", "");
  const snapshotClose = stockIndex?.date === lastDay ? stockIndex.stocks?.[code]?.c : null;
  if (snapshotClose != null && snapshotClose !== last.close) {
    const note = document.createElement("p");
    note.className = "hint";
    note.textContent = `같은 날짜의 종가 기록이 다릅니다. 상단 수집 기록 ${num(snapshotClose)}원 · 일봉 ${num(last.close)}원.`;
    status.after(note);
  }
  const source = `${ymd(lastDay)}까지 KRX 장 마감 시세 · 공시 핀은 접수일을 기준으로 표시합니다.`;
  status.textContent = source + (events.length ? "" : catalog ? " 저장된 주요 공시가 없습니다." : " 공시 자료를 불러오지 못했습니다.");
  try {
    const lwc = await import(DISCOVERY_CHART_PATH);
    if (root.isConnected && $("#detail").open) mountDiscoveryChart(lwc, root, rows, discovery.signals, byDate);
  } catch (error) {
    disposeDiscoveryChart();
    root.querySelector(".discovery-chart").hidden = true;
    root.querySelector(".discovery-chart-quote").hidden = true;
    root.querySelector(".discovery-key").hidden = true;
    root.querySelector(".discovery-ranges").hidden = true;
    status.textContent = "차트를 표시할 수 없습니다. 저장된 공시는 아래에서 열 수 있습니다.";
  }
}
