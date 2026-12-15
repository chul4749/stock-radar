"""동일 후보의 청산 가설 검증. 매수 기준·실전 기본 규칙은 변경하지 않는다."""
import json
import math
from collections import defaultdict, Counter
from pathlib import Path

import numpy as np
import pandas as pd

VERSION = 1
# (감지, 첫 매도 비중, 추적선, 확장 매도 비중). 비중은 최초 수량 기준.
STRATEGIES = {
    "hold": ("그냥 보유", None, 0, None, ()),
    "stop": ("기존 정리선", None, 0, None, ()),
    "old": ("기존 3파 · 절반", "old", .5, None, ()),
    "new": ("신규 3파 · 절반", "new", .5, None, ()),
    "old5": ("기존 3파 · 절반 + 5% 추적", "old", .5, .05, ()),
    "new5": ("신규 3파 · 절반 + 5% 추적", "new", .5, .05, ()),
    "new7": ("신규 3파 · 절반 + 7% 추적", "new", .5, .07, ()),
    "atr": ("신규 3파 · 절반 + ATR 2배", "new", .5, "atr", ()),
    "trail": ("신규 3파 · 전량 추적 5%", "new", 0, .05, ()),
    "fib": ("신규 3파 · 25/25/25% + 잔량 추적", "new", .25, .05, (.25, .25)),
    "fib50": ("신규 3파 · 50/25/25%", "new", .5, .05, (.25, .25)),
}


def valid(x):
    return x is not None and math.isfinite(x) and x > 0


def scan_extremes(bars, days, breaks=None):
    """차트와 실험의 단일 신규 3파 원천. 고저가 좌우 2일, 60일 돌파, 거래량 1.5배.
    변곡점은 오른쪽 2일이 끝나야 확정. 가격 단절·빈 일봉은 파동을 끊는다.
    bars: O,H,L,C,V; 반환은 신호일 및 당시 확정한 변곡점(날짜, 가격)."""
    pivots, events, start, last_pullback = [], {}, 0, None
    for i, bar in enumerate(bars):
        if bar is None or not all(valid(x) for x in bar[:4]):
            pivots, start, last_pullback = [], i + 1, None
            continue
        if breaks is not None and breaks[i]:
            pivots, start, last_pullback = [], i, None
        if i - 4 < start:
            continue
        p = i - 2
        b = bars[p]
        before, after = bars[p-2:p], bars[p+1:i+1]
        hi = all(x[1] <= b[1] for x in before) and all(x[1] < b[1] for x in after)
        lo = all(x[2] >= b[2] for x in before) and all(x[2] > b[2] for x in after)
        if hi != lo:
            point = (p, b[1] if hi else b[2], "H" if hi else "L")
            if not pivots or pivots[-1][2] != point[2]:
                pivots.append(point)
            elif (hi and point[1] >= pivots[-1][1]) or (lo and point[1] <= pivots[-1][1]):
                pivots[-1] = point
        if len(pivots) < 3 or i - start < 60:
            continue
        a, h, l = pivots[-3:]
        if [a[2], h[2], l[2]] != ["L", "H", "L"]:
            continue
        rise = h[1] - a[1]
        if rise <= 0 or rise / a[1] < .10 or h[0]-a[0] < 5 or l[0]-h[0] < 3:
            continue
        retrace = (h[1]-l[1])/rise
        major = max(x[1] for x in bars[i-60:i])
        if not (.236 <= retrace <= .786 and l[1] > a[1] and bar[3] > max(major, h[1])):
            continue
        vols = [x[4] for x in bars[i-21:i]]
        if bar[4] is None or any(v is None or not math.isfinite(v) or v < 0 for v in vols) or sum(vols) <= 0:
            continue
        ratio = math.floor(bar[4] / (sum(vols)/21)*100 + .5)/100
        if ratio < 1.5 or last_pullback == l[0] or any(x[2] < l[1] for x in bars[l[0]+1:i+1]):
            continue
        events[days[i]] = {"date": days[i], "start": [days[a[0]], a[1]], "peak": [days[h[0]], h[1]],
                           "pullback": [days[l[0]], l[1]], "breakout": major, "ratio": ratio}
        last_pullback = l[0]
    return events


def atr_series(bars, breaks):
    """확정된 일봉만으로 Wilder ATR14. 빈 일봉/단절 뒤 재시작."""
    out, tr, prev, atr = [], [], None, None
    for row, brk in zip(bars, breaks):
        if brk or row is None or not all(valid(v) for v in row[:4]):
            tr, prev, atr = [], None, None
        if row is not None and all(valid(v) for v in row[:4]):
            if prev is not None:
                t = max(row[1]-row[2], abs(row[1]-prev), abs(row[2]-prev))
                if atr is None:
                    tr.append(t)
                    if len(tr) == 14:
                        atr = sum(tr)/14
                else:
                    atr = (atr*13+t)/14
            prev = row[3]
        out.append(atr)
    return out


def simulate(opens, closes, stop=None, *, signals=None, trim=0, trail=None, extensions=(), atr=None, cost=.2):
    """진입일 시가, 신호일 종가, 다음 유효 시가 체결, 만기 종가 청산.
    현금+실제 잔량의 순서 있는 평가 경로 (종가 및 체결 시가). 비용은 기존과 동일한 왕복 %p.
    시가가 비면 주문을 유지, 정리선/추적선 전량 요청이 부분 매도보다 우선.
    signals: 날짜 위치 -> 확정 파동 정보; 확장가는 종가 도달 확인 후 다음 시가."""
    from .logic import _drawdown
    buy = float(opens[0])
    n = len(closes)
    cash, qty, peak, protect, signal, pending = 0., 1., None, None, None, []
    fills, path = [], [buy]
    levels, triggered = [], set()

    def execute(i, price, orders):
        nonlocal cash, qty
        # 동일 시가의 주문들은 실제 잔량을 초과하지 않는다.
        for reason, amount in orders:
            sold = min(qty, amount)
            if sold <= 1e-9:
                continue
            cash += sold*price
            qty -= sold
            fills.append((i, reason, sold, float(price)))

    for i, close in enumerate(closes):
        if pending and valid(opens[i]) and qty > 1e-9:
            path.append(cash + qty*opens[i])
            execute(i, opens[i], pending)
            pending = []
            path.append(cash + qty*opens[i])
        if valid(close):
            path.append(cash + qty*close)
        if qty <= 1e-9 or not valid(close) or i == n-1:
            continue
        if stop is not None and close < stop:
            pending = [("stop", 1.)]
            continue
        if any(r in ("stop", "trail") for r, _ in pending):
            continue
        if signal is None and signals is not None and i in signals:
            signal = i
            peak = close
            info = signals[i]
            if trim:
                pending.append(("wave", trim))
            if extensions and info:
                rise = info["peak"][1]-info["start"][1]
                levels = [info["pullback"][1]+rise*m for m in (1.618, 2.618)]
        if signal is not None:
            peak = max(peak, close)
            if trail == "atr":
                candidate = peak-2*atr[i] if atr is not None and valid(atr[i]) else None
            else:
                candidate = peak*(1-trail) if trail else None
            if candidate is not None:
                protect = max(protect, candidate) if protect is not None else candidate
            if protect is not None and close < protect:
                # 이미 요청한 전량 정리도 유지한다.
                if not any(r == "stop" for r, _ in pending):
                    pending = [("trail", 1.)]
                continue
            if not any(r in ("stop", "trail") for r, _ in pending):
                for k, target in enumerate(levels):
                    if k not in triggered and close >= target:
                        pending.append((f"fib{k+1}", extensions[k]))
                        triggered.add(k)
    if qty > 1e-9:
        execute(n-1, closes[-1], [("end", 1.)])
    result = (cash/buy-1)*100-cost
    # 주가 최고 수익 및 익절 후 추가 상승은 동일 만기까지의 기회 비용 지표.
    best = max([buy]+[v for v in closes if valid(v)])
    wave_fill = next((f for f in fills if f[1] == "wave"), None)
    more = None
    if wave_fill:
        later = [v for v in closes[wave_fill[0]:] if valid(v)]
        if later:
            more = max(0., (max(later)/wave_fill[3]-1)*100)
    return {"ret": result, "dd": _drawdown(path), "signal": signal is not None, "fills": fills,
            "giveback": max(0., (best/buy-1)*100-cost-result), "after_trim": more,
            "fixed_fill": next((f[3] for f in fills if f[1] == "stop"), None)}


def read_bundle(root, base):
    """180일 차트 캐시 전 블록. 일부만 읽거나 날짜가 다르면 검증하지 않는다."""
    days, stocks = None, {}
    for block in range(16):
        data = json.loads((Path(root)/"charts"/"candles"/f"{block}.json").read_text())
        if data["date"] != base or (days is not None and data["days"] != days):
            raise ValueError("차트 캐시 기준일 또는 거래일 불일치")
        days = data["days"]
        stocks.update(data["stocks"])
    return days, stocks


def build(root, base, history, origins, *, bench=None, regimes=None, cost=.2):
    from . import logic
    root = Path(root)
    days, stocks = read_bundle(root, base)
    pos = {d: i for i, d in enumerate(days)}
    def load(name):
        p = root/"hist"/name
        if not p.exists():
            return None
        frame = pd.read_csv(p, index_col=0)
        frame.index = frame.index.astype(str)
        return frame
    long_cl, chg = load("closes.csv.gz"), load("chg.csv.gz")
    if long_cl is None or chg is None:
        raise ValueError("공식 종가·등락률 캐시 없음")
    long_cl = long_cl.loc[long_cl.index <= base]
    br = logic.price_breaks(long_cl, chg)
    # 전체 차트의 공통 신호. 캐시 날짜와 원본 가격이 같은지 확인할 때도 사용.
    event_catalog, break_catalog, prepared = {}, {}, {}
    candidates = {x["code"] for _, gs in history for g, xs in gs.items() if g in logic.EXIT_RULES for x in xs}
    for code, bars in stocks.items():
        if len(bars) != len(days):
            raise ValueError("일봉 길이 불일치")
        flags = br[code].reindex(days).fillna(False).to_numpy(bool) if code in br else np.zeros(len(days), bool)
        events = scan_extremes(bars, days, flags)
        if events:
            event_catalog[code] = list(events.values())
            break_catalog[code] = [d for d, flag in zip(days, flags) if flag]
        if code not in candidates:
            continue
        arr = np.array([b if b else [np.nan]*5 for b in bars], dtype=float)
        if code in long_cl:
            hist = long_cl[code].iloc[-260:]
            ws = logic.wave3_scan(hist.to_numpy(float), brk=br[code].reindex(hist.index).fillna(False).to_numpy(bool))[0]
            old = dict(zip(hist.index, ws))
        else:
            old = {}
        prepared[code] = (arr, flags, events, old, atr_series(bars, flags))
    buckets = defaultdict(lambda: defaultdict(list))
    excluded = Counter()
    last = {}
    # 원본 기록을 한 번 정하고, 모든 방법은 같은 표본에서만 적용한다.
    for date, groups in sorted(history):
        if date not in pos:
            continue
        i = pos[date]
        origin = origins.get(date) or "unknown"
        for group, items in groups.items():
            if group not in logic.EXIT_RULES:
                continue
            for x in items:
                code = x["code"]
                for n in (5, 20):
                    if i+n >= len(days):
                        excluded["not_mature"] += 1
                        continue
                    if code not in prepared or i < 60:
                        excluded["no_history"] += 1
                        continue
                    arr, flags, events, old, atr = prepared[code]
                    if code not in br or code not in long_cl or date not in old or not valid(arr[i,3]) or not valid(arr[i+1,0]) or not valid(arr[i+n,3]):
                        excluded["no_price"] += 1
                        continue
                    official = long_cl[code].reindex(days[i+1:i+n+1]).to_numpy(float)
                    actual = arr[i+1:i+n+1,3]
                    comparable = np.isfinite(official) & np.isfinite(actual)
                    if (np.abs(official[comparable]-actual[comparable]) > .01).any():
                        excluded["price_mismatch"] += 1
                        continue
                    if flags[i+1:i+n+1].any():
                        excluded["price_break"] += 1
                        continue
                    # 신고가는 파동 검출기가 연속 60일 자료를 요구한다. 빈 과거 자료를
                    # 이유로 거래 자체를 배제하지 않고 신호 없음으로 처리한다.
                    cs = pd.Series(arr[:i+1,3], index=days[:i+1])
                    ls = pd.Series(arr[:i+1,2], index=days[:i+1])
                    ex = logic.exit_level(group, cs, ls)
                    if not ex:
                        excluded["no_stop"] += 1
                        continue
                    key = (group, code, n)
                    eligible = [scope for scope in ("all", origin) if i-last.get((scope, *key), -10000) >= n]
                    if "all" not in eligible:
                        excluded["duplicate"] += 1
                    if not eligible:
                        continue
                    for scope in eligible:
                        last[(scope, *key)] = i
                    if origin in eligible:
                        eligible.append(f"{origin}:{(regimes or {}).get(date, 'unknown')}")
                    a, z = i+1, i+n+1
                    s_old = {j-a: None for j in range(a,z) if old.get(days[j], False)}
                    s_new = {j-a: events[days[j]] for j in range(a,z) if days[j] in events}
                    mk = (bench or {}).get(logic.mkt_of(x.get("market")))
                    benchmark = None
                    if mk is not None:
                        p0, p1 = mk[0].get(days[a]), mk[1].get(days[z-1])
                        if valid(p0) and valid(p1):
                            benchmark = (p1/p0-1)*100
                    # live/recalc는 따로, 실제 기록만 기본; 장세도 별도 보관.
                    for k, (_, sig, trim, trail, fib) in STRATEGIES.items():
                        result = simulate(arr[a:z,0], arr[a:z,3], None if k == "hold" else ex["stop"],
                                          signals=s_old if sig == "old" else s_new if sig == "new" else None,
                                          trim=trim, trail=trail, extensions=fib, atr=atr[a:z], cost=cost)
                        result["benchmark"] = benchmark
                        result["date"] = date
                        for label in eligible:
                            buckets[(label, group, str(n))][k].append(result)
    def summarize(items):
        rs = [r["ret"] for r in items]
        x = [r["ret"]-r["benchmark"] for r in items if r["benchmark"] is not None]
        stats = logic.summarize_returns(rs, x)
        stats.update({"bench_n": len(x), "dd": logic.r1(sum(r["dd"] for r in items)/len(items)),
                      "signals": sum(r["signal"] for r in items),
                      "wave_fills": sum(any(f[1]=="wave" for f in r["fills"]) for r in items),
                      "fib1": sum(any(f[1]=="fib1" for f in r["fills"]) for r in items),
                      "fib2": sum(any(f[1]=="fib2" for f in r["fills"]) for r in items),
                      "trail_fills": sum(any(f[1]=="trail" for f in r["fills"]) for r in items),
                      "giveback": logic.r1(sum(r["giveback"] for r in items)/len(items)),
                      "days": len({r["date"] for r in items})})
        conditional = [r["after_trim"] for r in items if r["after_trim"] is not None]
        stats["after_trim"] = logic.r1(sum(conditional)/len(conditional)) if conditional else None
        active = [r["ret"] for r in items if r["signal"]]
        stats["active_avg"] = logic.r1(sum(active)/len(active)) if active else None
        return stats
    results = {}
    for (origin, g, n), methods in buckets.items():
        base_items = methods["stop"]
        rows = {}
        for k, items in methods.items():
            stats = summarize(items)
            stats["vs_stop"] = logic.r1(sum(r["ret"]-b["ret"] for r,b in zip(items,base_items))/len(items))
            changed = [r["ret"]-b["ret"] for r,b in zip(items,base_items) if abs(r["ret"]-b["ret"])>1e-8]
            stats["changed"] = len(changed)
            active_delta = [r["ret"]-b["ret"] for r,b in zip(items,base_items) if r["signal"]]
            stats["active_vs_stop"] = logic.r1(sum(active_delta)/len(active_delta)) if active_delta else None
            rows[k] = stats
        results.setdefault(origin,{}).setdefault(g,{})[n] = rows
    result = {"version": VERSION, "date": base, "from": days[0], "cost": cost, "excluded": dict(excluded),
              "strategies": {k:v[0] for k,v in STRATEGIES.items()}, "results": results,
              "benchmark": "official" if bench else "missing", "stocks": len(stocks)}
    return result, {"version": VERSION, "date": base, "from": days[0], "events": event_catalog, "breaks": break_catalog}


def save_json(path, value):
    path = Path(path)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    tmp.replace(path)


def refresh(root, base=None):
    """네트워크 없이 보관된 실제 기록과 공식 일봉으로 재검증. 기존 scorecard 필드는 보존."""
    from . import logic
    root = Path(root)
    card_path = root/"scorecard.json"
    card = json.loads(card_path.read_text())
    base = base or card["base_date"]
    history, origins, regimes = [], {}, {}
    for p in sorted(root.glob("20??????.json")):
        d = p.stem
        if d > base:
            continue
        live = root/"live"/p.name
        original = json.loads(p.read_text())
        rec = json.loads(live.read_text()) if live.exists() else original
        origins[d] = "live" if live.exists() else logic.classify_record(rec, d)
        regimes[d] = ((original.get("temperature") or {}).get("regime") or {}).get("key","unknown")
        history.append((d, rec["filter"]))
    # 공식 지수 시가가 캐시에 없으므로 오프라인 결과는 초과수익 미표시.
    result, waves = build(root, base, history, origins, regimes=regimes, cost=logic.COST)
    card["exit_research"] = result
    save_json(root/"wave-events.json", waves)
    save_json(card_path, card)
    return result


if __name__ == "__main__":
    import sys
    r = refresh(sys.argv[1] if len(sys.argv)>1 else "site/data")
    print(r["date"], r["excluded"], {g: a.get("20",{}).get("stop",{}).get("n") for g,a in r["results"].get("live",{}).items()})
