"use strict";
/* 종목 보고서 화면. 계산 결과(buildStockReport)를 받아 그리기만 한다. esc·num·ymd는 app.js 것을 쓴다. */

const SR_ICON = {
  trend: '<path d="M4 7l6 6 3-3 7 7"/><path d="M20 11v6h-6"/>',
  peak: '<path d="M3 19L10 6l4 7 2-3 5 9z"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c0-3.4 2.6-5.4 6-5.4s6 2 6 5.4M15.5 5.2a3 3 0 010 5.6M17.5 14.2c2.2.8 3.5 2.5 3.5 4.8"/>',
  bars: '<path d="M5 20v-7M12 20V5M19 20v-10"/>',
};
const srSvg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${SR_ICON[name]}</svg>`;
const srTone = (v) => (/^\+/.test(v) ? "up" : /^-/.test(v) ? "down" : "");
const srRefs = (rep, keys) => keys.map((k) => rep.byKey[k]).filter(Boolean)
  .map((f) => `<button type="button" class="sr-ref" data-fact="${f.id}" aria-label="근거 ${f.id}번: ${esc(f.label)}">${f.id}</button>`).join("");
const srHead = (color, title, sub) => `<div class="sr-h"><i style="background:var(--sr-${color})"></i><h3>${title}</h3><small>${sub}</small></div>`;
const SR_TABS = [["sum", "요약", "c1"], ["debate", "강세·약세 근거", "c2"], ["risk", "위험과 공시", "c6"], ["more", "수급·재무", "c4"], ["facts", "사실표·점검", "gray"]];

function stockReportShell(more, tabs = SR_TABS) {
  return `<div class="sr"><section class="sr-card sr-top"></section>
    <div class="sr-tabs" role="tablist" aria-label="종목 보고서">${tabs.map(([id, label, color], i) => `<button type="button" role="tab" id="sr-tab-${id}" aria-controls="sr-${id}" aria-selected="${!i}" tabindex="${i ? -1 : 0}"><i style="background:var(--sr-${color})"></i>${label}</button>`).join("")}</div>
    ${tabs.map(([id], i) => `<section role="tabpanel" id="sr-${id}" aria-labelledby="sr-tab-${id}"${i ? " hidden" : ""}>${id === "more" ? `<div class="sr-card">${more}</div>` : ""}</section>`).join("")}</div>`;
}

function selectReportTab(root, id, focus) {
  root.querySelectorAll(".sr-tabs [role=tab]").forEach((b) => {
    const on = b.id === `sr-tab-${id}`;
    b.setAttribute("aria-selected", on);
    b.tabIndex = on ? 0 : -1;
    root.querySelector(`#${b.getAttribute("aria-controls")}`).hidden = !on;
    if (on && focus) b.focus();
  });
  root.dispatchEvent(new CustomEvent("report-tab", { detail: id }));
}

function setupReportTabs(root) {
  const tabs = [...root.querySelectorAll(".sr-tabs [role=tab]")];
  root.addEventListener("click", (e) => {
    const tab = e.target.closest(".sr-tabs [role=tab]");
    if (tab) return selectReportTab(root, tab.id.slice(7));
    const ref = e.target.closest(".sr-ref");
    if (!ref) return;
    selectReportTab(root, "facts");
    root.querySelectorAll(".sr-hit").forEach((x) => x.classList.remove("sr-hit"));
    const row = root.querySelector(`#sr-fact-${ref.dataset.fact}`);
    row.classList.add("sr-hit");
    row.scrollIntoView({ block: "center" });
  });
  root.querySelector(".sr-tabs").addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key], at = tabs.indexOf(e.target);
    if (!step || at < 0) return;
    e.preventDefault();
    selectReportTab(root, tabs[(at + step + tabs.length) % tabs.length].id.slice(7), true);
  });
}

// head: {name, sub, star, day}  · 글자는 호출하는 쪽에서 esc 한다
function fillStockReport(root, rep, head) {
  const at = (id) => root.querySelector(`#sr-${id}`), refs = (keys) => srRefs(rep, keys);
  const F = rep.byKey, chg = F.chg?.value, c = srTone(chg || "");
  root.querySelector(".sr-top").innerHTML = `${rep.alert ? `<div class="sr-alert" role="note"><b>⚠ ${esc(rep.alert.title)}</b><small>${esc(rep.alert.text)}</small></div>` : ""}<p class="sr-kick">종목 보고서 · ${ymd(rep.date).replaceAll(".", "-")}</p>
    <div class="sr-main"><div><h2>${head.name}${head.star || ""}</h2><p class="sr-sub">${head.sub}</p>
      <p class="sr-price"><b><span data-discovery-price>${F.close ? F.close.value.replace("원", "") : "–"}</span>원</b>${chg ? `<span class="${c}">${c === "up" ? "▲" : c === "down" ? "▼" : ""} ${chg}</span>` : ""}<small>기준일 ${ymd(rep.date).replaceAll(".", "-")} ${refs(["close"])}</small></p></div>
      <div class="sr-ver"><small>${rep.badge.label}</small><b class="${rep.badge.warn ? "warn" : ""}">${rep.badge.text}</b><small>${rep.badge.sub}</small></div></div>
    ${head.today ? `<p class="sr-today"><span>종가</span>${head.today}</p>` : ""}
    <div class="sr-line"><b>${rep.line}</b><small>근거 개수로 이후 주가를 맞히지 못했습니다(${REPORT_CHECK.day} 검증) · 뉴스는 반영하지 않음 · 매수·매도 권유가 아닙니다</small></div>
    <ol class="sr-steps">${rep.steps.map(([a, b], i) => `<li><i style="background:var(--sr-c${i + 1})">${i + 1}</i><b>${a}</b><small>${b}</small></li>`).join("")}</ol>`;

  at("sum").innerHTML = `${srHead("yellow", "한눈에", "근거를 모아 짧게 정리")}
    <div class="sr-card sr-brief">${rep.brief.map((b, i) => `<div><i style="color:var(--sr-c${[1, 3, 4, 5, 6][i]})">0${i + 1}</i><p><mark>${esc(b.mark)}</mark> ${esc(b.text)} ${refs(b.refs)}</p></div>`).join("")}</div>
    <div class="sr-tiles">${rep.tiles.map((t, i) => `<div class="sr-card"><div class="sr-tile"><span style="background:var(--sr-c${[1, 3, 4, 6][i]})">${srSvg(t.icon)}</span><p><small>${t.label}</small><b class="${srTone(t.value)}">${esc(t.value)}</b></p></div><footer>${esc(t.foot.text)} ${refs(t.foot.refs)}</footer></div>`).join("")}</div>
    ${rep.bars.length ? `${srHead("c1", "가격은 지금 어디쯤인가", "일봉 캔들 · 이동평균 · 거래량 · 자동 파동 표시(예측력 확인 안 됨) · 차트 위에 손가락이나 마우스를 올리면 그날 시세가 보입니다")}<div class="sr-card" id="sr-chart"></div>` : ""}`;
  if (rep.bars.length) mountReportChart(at("chart"), rep);

  const arg = (x) => `<li>${esc(x.text)} ${refs(x.refs)}</li>`;
  const list = (a, none) => `<ul class="sr-list">${a.length ? a.map(arg).join("") : `<li>${none}</li>`}</ul>`;
  const side = (sign, name, tone) => `<div class="sr-card sr-side ${tone}"><h4>${name}</h4>${list(rep.items.filter((x) => x.side === sign), "해당하는 근거가 없습니다.")}</div>`;
  const rest = rep.items.filter((x) => !x.side);
  at("debate").innerHTML = `${srHead("c2", "강세·약세", "양쪽이 내세우는 근거 · 개수가 많다고 그쪽으로 움직이지는 않았습니다")}<div class="sr-two">${side(1, "강세 쪽", "up")}${side(-1, "약세 쪽", "down")}</div>
    ${srHead("c3", "반박", "상대 근거를 약하게 만드는 사실")}${rep.rebut.length ? rep.rebut.map((r) => `<div class="sr-card sr-reb"><small class="${r.from > 0 ? "up" : "down"}">${r.from > 0 ? "강세 쪽이 약세 쪽에" : "약세 쪽이 강세 쪽에"}</small><p>${esc(r.text)} ${refs(r.refs)}</p><p class="sr-judge"><b>${r.judge}</b> ${esc(r.why)}</p></div>`).join("") : `<div class="sr-card"><p>자료에서 찾은 반박이 없습니다.</p></div>`}
    ${srHead("c5", "검증", `${REPORT_CHECK.period} · 5거래일 뒤 평균 수익 차이`)}<div class="sr-card sr-check">${REPORT_CHECK.rows.map(([name, v, ok]) => `<div><b>${name}</b><span>${v > 0 ? "+" : ""}${v.toFixed(1)}%p</span><small class="${ok ? "ok" : ""}">${ok ? "관계 있음" : "우연과 구분 안 됨"}</small></div>`).join("")}
      <p class="sr-note">근거마다 강세로 본 종목과 약세로 본 종목의 차이입니다. 위험 공시는 같은 시장 평균과의 차이입니다. 두 달치 하락장 자료라 작은 효과는 놓쳤을 수 있습니다. 이동평균은 이 결과에 따라 강세·약세로 세지 않습니다.</p></div>
    ${rest.length ? `${srHead("gray", "중립이거나 판단하지 못한 것", "")}<div class="sr-card">${`<ul class="sr-list">${rest.map((x) => `<li><b>${esc(x.name)}</b> ${esc(x.text)} ${refs(x.refs)}</li>`).join("")}</ul>`}</div>` : ""}`;

  at("risk").innerHTML = `${srHead("c4", "위험 공시", "검증에서 이후 주가와 관계가 확인된 유일한 항목")}<div class="sr-card"><p>${rep.alert ? `${esc(rep.byKey.risk.value)} ${refs(["risk"])}` : `${rep.badge.text !== "확인 못 함" ? "기준일에 해당하는 위험 공시·투자주의가 없습니다. 안전하다는 뜻은 아닙니다." : "이 날짜에는 확인하지 못했습니다."}`}</p></div>
    ${srHead("c6", "지켜볼 변화", "이 조건이 되면 다시 볼 것 · 이후 방향을 알려주는 신호는 아닙니다")}<div class="sr-two"><div class="sr-card sr-side up"><h4>위쪽 변화</h4>${list(rep.toUp, "이미 주요 평균 가격 위에 있습니다.")}</div><div class="sr-card sr-side down"><h4>아래쪽 변화</h4>${list(rep.toDown, "계산할 자료가 없습니다.")}</div></div>
    <div class="sr-extra"></div>`;

  at("facts").innerHTML = `${srHead("c6", "자동 점검", rep.passed ? "모두 통과" : "확인이 필요한 항목이 있음")}<div class="sr-card"><ul class="sr-checks">${rep.checks.map(([t, ok]) => `<li class="${ok === false ? "bad" : ok ? "ok" : ""}">${ok === false ? "✕" : ok ? "✓" : "–"} ${t}</li>`).join("")}</ul></div>
    ${[...new Set(rep.facts.map((f) => f.group))].map((g) => `${srHead("gray", g, "")}<div class="sr-card sr-facts">${rep.facts.filter((f) => f.group === g)
    .map((f) => `<div id="sr-fact-${f.id}"><i>${f.id}</i><span>${esc(f.label)}</span><b>${esc(f.value)}</b><small>${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.src)}</a>` : esc(f.src)} · ${esc(/^\d{8}$/.test(f.asof) ? ymd(f.asof) : f.asof)}</small></div>`).join("")}</div>`).join("")}`;
}

function srWaveCard(w) {
  const all = [...(w.up || []), ...w.points.filter((p) => p.name !== "고점" || !w.up)];
  if (!all.length) return "";
  const day = (p) => p.time, won = (v) => `${num(v)}원`;
  const abc = w.points.filter((p) => p.name !== "고점");
  const text = [w.up && `${day(w.up[0])} 저점 ${won(w.up[0].price)}에서 ${day(w.up[5])} 고점 ${won(w.up[5].price)}까지를 상승 5파로 셀 수 있습니다.`,
    !w.up && "고점까지의 상승은 5파 규칙에 맞게 셀 수 없었습니다.",
    abc.length && `${w.up ? "이후 " : "고점 뒤 "}${abc.map((p) => `${p.name} ${won(p.price)}(${day(p)})`).join(" → ")} 순서의 조정이 이어지는 모양입니다.`].filter(Boolean).join(" ");
  const chip = (p) => `<li><i class="${/^\d$/.test(p.name) ? "" : "abc"}${p.name.length > 1 ? " long" : ""}">${p.name}</i>${day(p).slice(2).replaceAll("-", ".")} <b>${won(p.price)}</b></li>`;
  return `<div class="sr-wave"><header><span>${srSvg("trend")}</span><div><h4>자동 파동 해석</h4><small>엘리엇 파동 규칙으로 기계가 센 한 가지 후보</small></div><em>예측력 확인 안 됨</em></header>
    <p>${text}</p><ul class="sr-chips">${all.map(chip).join("")}</ul>
    ${w.up ? `<ul class="sr-rules"><li>✓ 2파가 1파 시작점 아래로 내려가지 않음</li><li>✓ 3파가 가장 짧지 않음</li><li>✓ 4파가 1파 끝과 겹치지 않음</li></ul>` : ""}
    <p class="sr-note">고점·저점은 일봉의 고가·저가에서 ${num(w.th * 100)}% 넘게 되돌린 곳만 골랐습니다. 파동 세기는 보는 사람마다 다를 수 있는 해석입니다. 1~5파나 A·B·C 뒤의 주가를 8개월치 일봉으로 확인했지만 쓸 만한 효과는 없었습니다.</p></div>`;
}

function mountReportChart(host, rep) {
  const { bars, wave } = rep, hasWave = Boolean(wave && (wave.up || wave.points.length));
  const avg = Object.fromEntries([20, 60, 120].map((d) => [d, bars.map((_, i) => (i < d - 1 ? null : reportMean(bars.slice(i - d + 1, i + 1).map((b) => b.close))))]));
  const ranges = [[60, "3개월"], [120, "6개월"], [bars.length, bars.length >= 240 ? "1년" : "전체"]].filter(([n], i) => i === 2 || n < bars.length);
  host.innerHTML = `<div class="sr-bar"><div class="sr-seg" role="group" aria-label="차트 기간">${ranges.map(([n, t], i) => `<button type="button" data-n="${n}" aria-pressed="${i === ranges.length - 1}">${t}</button>`).join("")}</div>
      ${hasWave ? `<button type="button" class="sr-wbtn" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15l4-6 4 6 4-6 5 6"/></svg>파동 표시</button>` : ""}</div>
    <div class="sr-leg"><span><i class="b" style="background:var(--sr-up)"></i>상승 봉</span><span><i class="b" style="background:var(--sr-down)"></i>하락 봉</span><span><i style="background:var(--sr-m20)"></i>20일</span><span><i style="background:var(--sr-m60)"></i>60일</span><span><i style="background:var(--sr-m120)"></i>120일</span>${wave?.up ? `<span><i style="background:var(--sr-c1)"></i>파동(상승 5파)</span>` : ""}${wave?.points.length ? `<span><i style="background:var(--sr-c3)"></i>조정(A·B·C)</span>` : ""}${rep.filings?.length ? `<span><i class="f"></i>공시한 날</span>` : ""}</div>
    <div class="sr-plot"><svg role="img" aria-label="일봉 캔들 차트"></svg><div class="sr-tip" hidden></div></div>${hasWave ? srWaveCard(wave) : ""}`;
  const svg = host.querySelector(".sr-plot svg"), tip = host.querySelector(".sr-tip");
  const filed = new Map();
  for (const e of rep.filings || []) { const d = isoDay(e.date), bar = bars.find((b) => b.time >= d); if (bar && d >= bars[0].time) filed.set(bar.time, [...(filed.get(bar.time) || []), filingLabel(e.kind)]); }
  let count = bars.length, showWave = hasWave, geo;

  const draw = () => {
    const W = svg.clientWidth;
    if (!W) return;
    const B = bars.slice(-count), from = bars.length - B.length, small = W < 520;
    const R = small ? 62 : 78, H = small ? 330 : 400, T = 40, PH = H - 108, VH = 58, PW = W - R, L = 12, step = (PW - L) / B.length;
    const hi = Math.max(...B.map((b) => b.high)), lo = Math.min(...B.map((b) => b.low)), pad = (hi - lo) * 0.09, max = hi + pad, min = Math.max(0, lo - pad);
    const x = (i) => L + step * (i + 0.5), y = (v) => T + (max - v) / (max - min) * (PH - T), last = B.at(-1), at = new Map(B.map((b, i) => [b.time, i]));
    const f = (v) => v.toFixed(1);
    let h = "";
    for (let i = 0; i < 5; i++) {
      const v = max - (max - min) * i / 4;
      h += `<line x1="0" x2="${PW}" y1="${f(y(v))}" y2="${f(y(v))}" stroke="var(--sr-line)"/>` + (Math.abs(y(v) - y(last.close)) > 18 ? `<text x="${PW + 7}" y="${f(y(v) + 4)}">${num(Math.round(v))}</text>` : "");
    }
    const vmax = Math.max(1, ...B.map((b) => b.volume || 0)), bw = Math.max(1, step * 0.64), base = H - 26;
    h += `<text x="${PW + 7}" y="${base - VH + 12}">거래량</text>`;
    B.forEach((b, i) => {
      const c = `var(--sr-${b.close >= b.open ? "up" : "down"})`, top = y(Math.max(b.open, b.close)), vh = (b.volume || 0) / vmax * VH;
      h += `<path d="M${f(x(i))} ${f(y(b.high))}V${f(y(b.low))}" stroke="${c}"/><rect x="${f(x(i) - bw / 2)}" y="${f(top)}" width="${f(bw)}" height="${f(Math.max(1, y(Math.min(b.open, b.close)) - top))}" fill="${c}"/><rect x="${f(x(i) - bw / 2)}" y="${f(base - vh)}" width="${f(bw)}" height="${f(vh)}" fill="${c}" opacity=".32"/>`;
    });
    B.forEach((b, i) => { if (filed.has(b.time)) h += `<circle cx="${f(x(i))}" cy="${f(base - VH - 9)}" r="4" fill="var(--sr-c4)" stroke="var(--sr-card)" stroke-width="1.5"/>`; });
    const poly = (pts, c, w, dash = "") => (pts.length > 1 ? `<polyline points="${pts.map(([a, b]) => `${f(a)},${f(b)}`).join(" ")}" fill="none" stroke="var(--sr-${c})" stroke-width="${w}" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ""}/>` : "");
    for (const d of [20, 60, 120]) h += poly(B.map((_, i) => [x(i), avg[d][i + from]]).filter(([, v]) => v != null && v <= max && v >= min).map(([a, v]) => [a, y(v)]), `m${d}`, 1.5);
    const ih = B.findIndex((b) => b.high === hi), il = B.findIndex((b) => b.low === lo);
    const label = (i, yy, t) => { const half = t.length * 4.3; return `<text class="k" x="${f(Math.max(half, Math.min(PW - half, x(i))))}" y="${f(yy)}" text-anchor="middle">${t}</text>`; };
    const hiUp = showWave && at.has((wave.up?.[5] || wave.points[0])?.time) ? 30 : 9;
    if (showWave) {
      const on = (list) => (list || []).filter((p) => at.has(p.time)).map((p) => ({ ...p, X: x(at.get(p.time)), Y: y(p.price) }));
      const up = on(wave.up), down = on(wave.points), named = new Set([...up, ...down].map((p) => p.time + p.kind)), turns = on(wave.turns);
      h += poly(turns.map((p) => [p.X, p.Y]), "dot", 1, "2 3") + turns.filter((p) => !named.has(p.time + p.kind)).map((p) => `<circle cx="${f(p.X)}" cy="${f(p.Y)}" r="3" fill="var(--sr-dot)"/>`).join("");
      h += poly(up.map((p) => [p.X, p.Y]), "c1", 2.2) + poly(down.map((p) => [p.X, p.Y]), "c3", 2.2, "7 4");
      const mark = (p, c) => { const yy = p.Y + (p.kind === "H" ? -15 : 15), long = p.name.length > 1; return `<rect x="${f(p.X - (long ? 18 : 10))}" y="${f(yy - 10)}" width="${long ? 36 : 20}" height="20" rx="10" fill="var(--sr-${c})" stroke="var(--sr-card)" stroke-width="1.5"/><text class="n" x="${f(p.X)}" y="${f(yy + 4.5)}" text-anchor="middle">${p.name}</text>`; };
      h += down.filter((p) => p.name !== "고점" || !up.length).map((p) => mark(p, "c3")).join("") + up.map((p) => mark(p, "c1")).join("");
    }
    h += label(ih, y(hi) - hiUp, `최고 ${num(hi)}원`) + label(il, Math.min(PH + 14, y(lo) + (showWave ? 38 : 18)), `최저 ${num(lo)}원`);
    h += `<line x1="0" x2="${PW}" y1="${f(y(last.close))}" y2="${f(y(last.close))}" stroke="var(--sr-sub)" stroke-dasharray="3 3"/><rect x="${PW + 1}" y="${f(y(last.close) - 11)}" width="${R - 1}" height="22" rx="11" fill="var(--sr-ink)"/><text class="p" x="${PW + R / 2}" y="${f(y(last.close) + 4.5)}" text-anchor="middle">${num(last.close)}</text>`;
    for (const [i, a] of [[0, "start"], [Math.round(B.length / 3), "middle"], [Math.round(B.length * 2 / 3), "middle"], [B.length - 1, "end"]]) h += `<text x="${f(a === "start" ? 0 : a === "end" ? PW : x(i))}" y="${H - 6}" text-anchor="${a}">${B[i].time.slice(2).replaceAll("-", ".")}</text>`;
    h += `<line class="cur" y1="${T}" y2="${base}" stroke="var(--sr-sub)" visibility="hidden"/>`;
    svg.setAttribute("height", H);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = h;
    geo = { B, x, step, PW, L };
  };
  const hide = () => { tip.hidden = true; svg.querySelector(".cur")?.setAttribute("visibility", "hidden"); };
  svg.addEventListener("pointermove", (e) => {
    if (!geo) return;
    const box = svg.getBoundingClientRect(), i = Math.floor((e.clientX - box.left - geo.L) / geo.step), b = geo.B[i];
    if (!b) return hide();
    const p = geo.B[i - 1]?.close, r = p ? (b.close / p - 1) * 100 : null, cur = svg.querySelector(".cur");
    cur.setAttribute("x1", geo.x(i)); cur.setAttribute("x2", geo.x(i)); cur.setAttribute("visibility", "visible");
    tip.innerHTML = `<b>${b.time}</b>종가 ${num(b.close)}원${r == null ? "" : ` <span class="${r > 0 ? "up" : r < 0 ? "down" : ""}">${r > 0 ? "+" : ""}${num(r, 1)}%</span>`}<br>시가 ${num(b.open)} · 고가 ${num(b.high)}<br>저가 ${num(b.low)}${b.volume == null ? "" : `<br>거래량 ${num(b.volume)}주`}${filed.has(b.time) ? `<br>공시: ${[...new Set(filed.get(b.time))].map(esc).join(", ")}` : ""}`;
    tip.hidden = false;
    tip.style.left = `${geo.x(i) > geo.PW / 2 ? Math.max(0, geo.x(i) - tip.offsetWidth - 12) : geo.x(i) + 12}px`;
  });
  svg.addEventListener("pointerleave", hide);
  host.querySelector(".sr-seg").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    count = Number(b.dataset.n);
    host.querySelectorAll(".sr-seg button").forEach((k) => k.setAttribute("aria-pressed", k === b));
    draw();
  });
  host.querySelector(".sr-wbtn")?.addEventListener("click", (e) => { showWave = !showWave; e.currentTarget.setAttribute("aria-pressed", showWave); draw(); });
  draw();
  new ResizeObserver(draw).observe(svg.parentElement);
}
