import pandas as pd

from collector import logic, validation


def test_strict_never_substitutes_close_or_wrong_market_index():
    ds = ["20261201", "20261202", "20261203"]
    cl = pd.DataFrame({"A": [100., 102., 104.], "B": [100., 99., 101.]}, index=ds)
    op = cl[["B"]].copy()
    ix = pd.Series(100., index=ds)
    xs = [{"code": c, "name": c, "market": "KOSDAQ", "close": 100., "score": 1.} for c in ["A", "B"]]
    stats, _, _, _, halves = logic.scorecard([(ds[0], {"scalp": xs})], cl, ix, opens=op, bench={"KOSPI": (ix, ix)}, strict=True)
    row = stats["scalp"]["1"]
    assert row["n"] == 1 and row["excess"] is None and row["ex_n"] == 0
    assert not halves  # 동점은 점수 순위 비교에서 제외


def _row(code, rank, score=2.):
    return {"c": code, "n": code, "r": rank, "p": 100., "m": "KOSPI", "s": score,
            "k": {"ratio": .15, "pos": 4, "streak": 3, "rise5": 5}, "rs20": 5.}


def test_scope_dedups_across_rank_boundary():
    ds = pd.bdate_range("2026-12-01", periods=10).strftime("%Y%m%d").tolist()
    codes = ["A"] + [str(i) for i in range(10)]
    cl = pd.DataFrame(100., index=ds, columns=codes)
    ix = pd.Series(100., index=ds)
    def group(order):
        rows = [_row(c, i+1) for i, c in enumerate(order)]
        flt = {"pools":{"swing":rows}, "swing_total":len(rows), "swing":[{"code":c} for c in order[:10]]}
        return validation.pool_groups(flt)
    full = [(ds[0], group(codes)), (ds[1], group(codes[1:] + ["A"]))]
    entries, top = [], []
    for h, out in [(full, entries), ([(d, {"swing":g["swing"][:10]}) for d,g in full], top)]:
        logic.scorecard(h, cl, ix, opens=cl, bench={"KOSPI": (ix,ix)}, strict=True, entries_out=out)
    scoped = validation.cohort_scope(top, entries)["swing"]
    assert scoped["all"]["n"] == 11 and scoped["top"]["n"] == 11
    assert next(e for e in entries if e["date"] == ds[1] and e["code"] == "A")["dup"] == [5]


def test_pool_rejects_partial_or_mismatched_snapshot():
    rows = [_row("A",1)]
    f = {"pools":{"swing":rows}, "swing_total":2, "swing":[{"code":"A"}]}
    assert validation.complete_pool(f, "swing") is None
    f["swing_total"] = 1
    f["swing"][0]["code"] = "B"
    assert validation.complete_pool(f, "swing") is None


def test_missing_features_not_negative():
    f = logic.features_of({})
    for key in ("pension","trust","streak3","fratio_up","overlap","v_flow","v_news"):
        assert f[key] is None
    assert logic.features_of({"quality":{"pension_5d":0}})["pension"] is False
    x = {"code":"A"}
    logic.enrich([x], pd.DataFrame(), None, {})
    assert x["quality"]["pension_5d"] is None


def test_shadow_requires_features_and_separates_exploration_from_forward():
    assert validation.shadow_score("swing", {"k":{"ratio":.2}}) is None
    a, b = _row("A",1), _row("B",2)
    a["k"]["rise5"] = 20
    b["k"]["ratio"] = .4
    for r in (a,b):
        r["shadow"] = validation.shadow_score("swing",r)
        r["shadow_ver"] = validation.SHADOW_VERSION
    assert b["shadow"] > a["shadow"]
    f = {"pools":{"swing":[a,b]}, "swing_total":2, "swing":[{"code":"A"},{"code":"B"}]}
    gs = validation.pool_groups(f)
    dates = ["20261214","20261215","20261216"]
    es = [{"date":d,"group":"swing","code":c,"x5":v} for d in dates for c,v in (("A",-1.),("B",2.))]
    r = validation.compare_shadow([(d,gs) for d in dates], es, {dates[0]:"live", dates[1]:"live", dates[2]:"recalc"})
    assert r["groups"]["swing"]["forward"]["horizons"]["5"] == {"days":1,"old":-1.,"new":2.,"gap":3.}
    assert r["groups"]["swing"]["exploratory"]["horizons"]["5"]["days"] == 2
    # 미래 수익을 모르는 후보를 조용히 다른 후보로 대체하면 안 됨
    r = validation.compare_shadow([(dates[1],gs)], [e for e in es if e["code"] == "A"], {dates[1]:"live"})
    assert r["groups"]["swing"]["forward"]["horizons"] == {}


def test_live_snapshot_is_immutable_and_keeps_regime(tmp_path, monkeypatch):
    from collector import main
    monkeypatch.setattr(main,"DATA",str(tmp_path))
    monkeypatch.setattr(main,"LIVE",str(tmp_path/"live"))
    out = {"generated_at":"2026-12-15T18:30+09:00","record":{"origin":"live"},
           "filter":{"scalp":[],"swing":[],"value":[],"scalp_total":0,"swing_total":0,"value_total":0,"pools":{},"score_ver":3},
           "temperature":{"regime":{"key":"down"}}}
    main.write_live("20261215",out)
    out["temperature"]["regime"]["key"] = "up"
    main.write_live("20261215",out)
    rec, origin = main.load_record("20261215")
    assert origin == "live" and rec["temperature"]["regime"]["key"] == "down"


def test_long_history_opens_cache(tmp_path, monkeypatch):
    from collector import main, sources
    ds = pd.bdate_range("2026-12-01",periods=5).strftime("%Y%m%d").tolist()
    monkeypatch.setattr(main,"HIST",str(tmp_path))
    monkeypatch.setattr(main,"HIST_DAYS",5)
    monkeypatch.setattr(sources,"business_days",lambda base,n:ds)
    def fetch(days):
        return {d:pd.DataFrame({"종가":[100.],"시가":[98.],"등락률":[0.],"거래대금":[10.]},index=["A"]) for d in days}
    monkeypatch.setattr(sources,"daily_ohlcv",fetch)
    cl = pd.DataFrame(100.,index=ds[3:],columns=["A"])
    _,_,_,op = main.long_history(ds[-1],cl,cl*0,cl*10,opens=cl*0.99)
    assert list(op["A"]) == [98.,98.,98.,99.,99.]
    monkeypatch.setattr(sources,"daily_ohlcv",lambda days: (_ for _ in ()).throw(AssertionError("unexpected fetch")))
    _,_,_,op2 = main.long_history(ds[-1],cl,cl*0,cl*10,opens=cl*0.99)
    assert op2.equals(op)


def test_build_scorecard_full_integration(tmp_path, monkeypatch):
    import json
    from collector import main
    monkeypatch.setattr(main,"DATA",str(tmp_path))
    monkeypatch.setattr(main,"LIVE",str(tmp_path/"live"))
    ds = pd.bdate_range("2026-12-15",periods=26).strftime("%Y%m%d").tolist()
    cl = pd.DataFrame({"A":[100.]*26,"B":[100.+i for i in range(26)]},index=ds)
    ix = pd.Series(100.,index=ds)
    br = cl < 0
    rowa,rowb = _row("A",1),_row("B",2)
    for r in [rowa,rowb]:
        r.update({"shadow_ver":validation.SHADOW_VERSION,"shadow":validation.shadow_score("swing",r)})
    top = [{"code":r["c"],"name":r["n"],"close":r["p"],"market":r["m"],"score":r["s"]} for r in [rowa,rowb]]
    f = {"swing":top,"scalp":[],"value":[],"swing_total":2,"scalp_total":0,"value_total":0,
         "pools":{"swing":[rowa,rowb],"scalp":[],"value":[]},"score_ver":3}
    out = {"generated_at":"2026-12-15T18:30+09:00","record":{"origin":"live","strategy_ver":logic.strategy_ver()},"filter":f,
           "temperature":{"regime":{"key":"down"}}}
    (tmp_path/(ds[0]+".json")).write_text(json.dumps(out))
    main.write_live(ds[0],out)
    card = main.build_scorecard(ds[-1],[ds[0]],cl,cl,cl,ix,None,None,{"KOSPI":(ix,ix)},br,"test",highs=cl)
    assert card["extra"]["validation_ver"] == 2
    assert card["extra"]["live_stats"]["swing"]["5"]["n"] == 2
    assert card["extra"]["scope"]["swing"]["all"]["n"] == 2
    assert card["regime_sources"][ds[0]] == "snapshot"
    assert card["extra"]["shadow"]["groups"]["swing"]["forward"]["horizons"]["20"]["days"] == 1
