"""Combined scorecard/exit research regressions; no network or production data."""
import json
import pandas as pd

from collector import exit_research, logic, main, validation


def test_stop_entry_open_is_date_aligned_and_strict():
    days = pd.bdate_range("2026-12-01", periods=8).strftime("%Y%m%d").tolist()
    cl = pd.DataFrame(100., index=days, columns=["A"])
    op = pd.DataFrame(100., index=days[1:], columns=["A"])
    op.loc[days[1], "A"] = 80.
    history = [(days[0], {"swing": [{"code": "A", "name": "A", "close": 100., "market": "KOSPI"}]})]
    result = logic.stop_scorecard(history, cl, cl, opens=op, strict=True, horizons=(5,), cost=0)
    assert result["swing"]["5"]["hold"]["avg"] == 25.
    assert result["swing"]["5"]["hold"]["excess"] is None
    assert logic.stop_scorecard(history, cl, cl, opens=op.drop(days[1]), strict=True, horizons=(5,)) == {}


def test_combined_scorecard_and_exit_research(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "DATA", str(tmp_path))
    monkeypatch.setattr(main, "LIVE", str(tmp_path / "live"))
    days = pd.bdate_range("2026-09-01", periods=100).strftime("%Y%m%d").tolist()
    signal_day = next(d for d in days if d >= validation.SHADOW_SINCE)
    i = days.index(signal_day)
    # Ensure 20-day returns are mature; use a shifted fixture if calendar changes.
    assert i + 20 < len(days)
    codes = ["A", "B"]
    cl = pd.DataFrame(100., index=days, columns=codes)
    br = cl < 0
    idx = pd.Series(100., index=days)
    chart = tmp_path / "charts" / "candles"
    chart.mkdir(parents=True)
    for k in range(16):
        stocks = {c: [[100.,101.,99.,100.,100.]]*len(days) for c in codes} if k == 0 else {}
        (chart / f"{k}.json").write_text(json.dumps({"date": days[-1], "days": days, "stocks": stocks}))
    hist = tmp_path / "hist"
    hist.mkdir()
    cl.to_csv(hist / "closes.csv.gz")
    (cl * 0).to_csv(hist / "chg.csv.gz")
    rows = [{"c": c, "n": c, "r": j + 1, "p": 100., "m": "KOSPI", "s": 10. - j,
             "k": {"ratio": .1 + j*.1, "pos":4, "streak":3, "rise5":5}, "rs20":5.}
            for j, c in enumerate(codes)]
    for r in rows:
        r["shadow_ver"] = validation.SHADOW_VERSION
        r["shadow"] = validation.shadow_score("swing", r)
    top = [{"code": r["c"], "name": r["n"], "close": r["p"], "market": r["m"], "score": r["s"]} for r in rows]
    flt = {"swing": top, "scalp": [], "value": [], "swing_total": 2, "scalp_total": 0, "value_total": 0,
           "pools": {"swing": rows, "scalp": [], "value": []}, "score_ver": 3}
    earlier = days[i-1]
    recalc = {"generated_at": "2026-12-19T18:00+09:00", "record": {"origin":"recalc"}, "filter": flt,
              "temperature":{"regime":{"key":"up"}}}
    (tmp_path / f"{earlier}.json").write_text(json.dumps(recalc))
    rec = {**recalc, "record": {"origin":"live", "strategy_ver": logic.strategy_ver()},
           "temperature":{"regime":{"key":"down"}}}
    main.write_live(signal_day, rec)
    live_path = tmp_path / "live" / f"{signal_day}.json"
    snapshot = live_path.read_bytes()
    # Recalculation has a different regime but must not replace the live record.
    (tmp_path / f"{signal_day}.json").write_text(json.dumps(recalc))
    card = main.build_scorecard(days[-1], [earlier, signal_day], cl, cl, cl-1, None, None, None,
                               {"KOSPI": (idx, idx)}, br, "test", highs=cl+1, long_prices=(cl,cl,br))
    assert live_path.read_bytes() == snapshot
    assert card["extra"]["live_stats"]["swing"]["20"]["n"] == 2
    assert card["extra"]["live_by_regime"]["down"]["groups"]["swing"]["20"]["n"] == 2
    assert all(e["date"] == signal_day for e in card["extra"]["live_recent"])
    assert card["extra"]["shadow"]["groups"]["swing"]["forward"]["horizons"]["20"]["days"] == 1
    result = card["exit_research"]["results"]["live:down"]["swing"]["20"]
    assert set(result) == set(exit_research.STRATEGIES)
    assert {r["n"] for r in result.values()} == {2}
    assert (tmp_path / "wave-events.json").exists()
    saved = json.loads((tmp_path / "scorecard.json").read_text())
    assert saved["extra"]["validation_ver"] == 2 and saved["exit_research"]["version"] == exit_research.VERSION
    offline = exit_research.refresh(tmp_path)
    assert offline["results"]["live:down"]["swing"]["20"]["stop"]["n"] == 2
    assert json.loads((tmp_path / "scorecard.json").read_text())["extra"] == saved["extra"]
