import json
from datetime import datetime as dt

import pandas as pd

from collector import logic, main

FRI = "20261218"
rec = lambda final: {"record": {"data_asof": {"price_final": final}}}


def frame(bad):
    rows = [[100, 110, 90, 105]] * (1000 - bad) + [[100, 110, 90, 111]] * bad
    return pd.DataFrame(rows, columns=["시가", "고가", "저가", "종가"])


def test_close_is_final_needs_time_and_consistent_range():
    assert not logic.close_is_final(frame(0), FRI, dt(2026, 12, 18, 18, 23))    # 애프터마켓 중
    assert not logic.close_is_final(frame(100), FRI, dt(2026, 12, 18, 20, 47))  # 시간은 지났지만 아직 안 바뀐 값
    assert logic.close_is_final(frame(0), FRI, dt(2026, 12, 18, 20, 47))
    assert logic.close_is_final(frame(0), FRI, dt(2026, 12, 19, 2, 13))
    assert not logic.close_is_final(frame(0) * 0, FRI, dt(2026, 12, 18, 21, 0))


def test_rerun_plan():
    late = dt(2026, 12, 19, 2, 13)
    assert logic.rerun_plan(None, FRI, late) == "new"
    assert logic.rerun_plan(rec(False), FRI, dt(2026, 12, 18, 18, 40)) == "skip"
    assert logic.rerun_plan(rec(False), FRI, late) == "redo"
    assert logic.rerun_plan({}, FRI, late) == "redo"            # 표시가 없던 예전 기록
    assert logic.rerun_plan(rec(True), FRI, late) == "skip"
    assert logic.rerun_plan(rec(False), FRI, dt(2026, 12, 21, 9, 0)) == "skip"   # 다음 장이 열린 뒤


def test_live_record_moves_to_final_once(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "LIVE", str(tmp_path / "live"))

    def out(code, final):
        return {"generated_at": "x", "record": {"origin": "live", "data_asof": {"price_final": final}},
                "filter": {"swing": [{"code": code}], "scalp": [], "value": [], "swing_total": 1, "scalp_total": 0,
                           "value_total": 0, "pools": {}, "score_ver": 3}}
    code = lambda p: json.loads((tmp_path / "live" / p).read_text(encoding="utf-8"))["filter"]["swing"][0]["code"]
    main.write_live(FRI, out("A", False))
    main.write_live(FRI, out("B", False))
    assert code(f"{FRI}.json") == "A"
    main.write_live(FRI, out("C", True))
    main.write_live(FRI, out("D", True))
    assert code(f"{FRI}.json") == "C" and code(f"prelim/{FRI}.json") == "A"
