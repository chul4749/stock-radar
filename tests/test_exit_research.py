import json

import numpy as np
import pandas as pd
import pytest

from collector.exit_research import scan_extremes, simulate, atr_series, STRATEGIES, build


def test_half_uses_actual_fill_day_and_cash_path():
    # 신호 직후 거래 없는 날의 종가는 아직 전량 보유, 이후 시가에 절반 체결.
    r = simulate([100, 100, np.nan, 80, 110], [100, 120, 90, 110, 130],
                 signals={1: None}, trim=.5, cost=0)
    assert r["fills"] == [(3, "wave", .5, 80.), (4, "end", .5, 130.)]
    assert r["ret"] == pytest.approx(5)
    assert r["dd"] == pytest.approx(100*(1-80/120))


def test_pending_full_stop_wins_over_delayed_half():
    r = simulate([100, 100, np.nan, 70, 110], [100, 120, 85, 100, 130], 90,
                 signals={1: None}, trim=.5, cost=0)
    assert r["fills"] == [(3, "stop", 1., 70.)]
    assert r["ret"] == pytest.approx(-30)


def test_trailing_and_fibonacci_next_open_and_no_oversell():
    event = {"start": ["a",100], "peak":["b",120], "pullback":["c",110]}
    r = simulate([100,140,150,170,110], [100,145,175,130,100],
                 signals={1:event}, trim=.25, trail=.05, extensions=(.25,.25), cost=0)
    assert r["fills"] == [(2,"wave",.25,150.), (2,"fib1",.25,150.),
                           (3,"fib2",.25,170.), (4,"trail",.25,110.)]
    assert sum(f[2] for f in r["fills"]) == 1


def test_final_day_signal_is_not_fill():
    r = simulate([100,100],[100,150], signals={1:None}, trim=.5, cost=0)
    assert r["fills"] == [(1,"end",1.,150.)]
    assert not r["signal"]


def wave_fixture():
    # 낮은 변동 → 1파 → 눌림 → 60일 고점 돌파. 변곡점 2거래일 확인.
    prices = [101]*61 + [100,98,95,97,100,105,110,115,120,118,116,112,110,112,115,122,125,127]
    days = [str(i).zfill(3) for i in range(len(prices))]
    bars = [[p,p+.1,p-.1,p,100 if i < 76 else 250] for i,p in enumerate(prices)]
    return bars, days


def test_signal_no_future_and_break_reset():
    bars, days = wave_fixture()
    events = scan_extremes(bars,days)
    assert events, "검출 가능한 예제"
    for i in range(len(bars)):
        assert scan_extremes(bars[:i+1],days[:i+1]) == {d:v for d,v in events.items() if d <= days[i]}
    breaks = [False]*len(bars)
    breaks[69] = True
    assert not scan_extremes(bars,days,breaks)


def test_atr_missing_restarts():
    bars = [[100,101,99,100,100]]*35
    atr = atr_series(bars,[i==20 for i in range(35)])
    assert atr[14] == 2 and atr[20] is None and atr[34] == 2


def test_research_same_sample_origin_and_break(tmp_path):
    days = pd.bdate_range("2026-01-01",periods=100).strftime("%Y%m%d").tolist()
    bars = [[100,101,99,100,100]]*100
    candle = tmp_path/"charts"/"candles"
    candle.mkdir(parents=True)
    for k in range(16):
        (candle/f"{k}.json").write_text(json.dumps({"date":days[-1],"days":days,"stocks":{"A":bars} if k==0 else {}}))
    hist = tmp_path/"hist"
    hist.mkdir()
    pd.DataFrame({"A":[100]*100},index=days).to_csv(hist/"closes.csv.gz")
    pd.DataFrame({"A":[0]*100},index=days).to_csv(hist/"chg.csv.gz")
    # 실제 기록은 앞선 재계산 기록 때문에 중복 제거되지 않는다.
    items = {"swing":[{"code":"A","market":"KOSPI","close":100}]}
    history = [(days[69],items),(days[70],items),(days[71],items)]
    origins = {days[69]:"recalc",days[70]:"live",days[71]:"live"}
    result,_ = build(tmp_path,days[-1],history,origins)
    for origin in ("all","live","recalc"):
        rows = result["results"][origin]["swing"]["20"]
        assert set(rows) == set(STRATEGIES)
        assert {x["n"] for x in rows.values()} == {1}
        assert {x["avg"] for x in rows.values()} == {-.2}
        assert all(x["bench_n"]==0 for x in rows.values())
