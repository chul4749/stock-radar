"""종목 보고서 규칙(site/stock-report.js)을 node로 확인한다."""
import json
import shutil
import subprocess
from datetime import date, timedelta
from pathlib import Path

import pytest

JS = Path(__file__).resolve().parents[1] / "site" / "stock-report.js"
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="node 없음")


def run(expr, data):
    code = f"const m=require({json.dumps(str(JS))});const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(JSON.stringify({expr}))"
    out = subprocess.run(["node", "-e", code], input=json.dumps(data), capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(out.stdout)


def bars(closes):
    # 마지막 봉이 2026-12-22 (기준일에 봉이 없으면 '거래 없음'이 되므로)
    return [{"time": str(date(2026, 12, 22) - timedelta(days=len(closes) - 1 - i)), "open": c, "high": c, "low": c, "close": c, "volume": 1} for i, c in enumerate(closes)]


def path(*points, step=20):
    out = []
    for a, b in zip(points, points[1:]):
        out += [a + (b - a) * i / step for i in range(step)]
    return out + [points[-1]]


def payload(closes, net, eps, below, **stock):
    return {"date": "20261222", "rows": bars(closes), "stock": {"cap": 10000, **stock},
            "cx": {"n": [net] * 20, "f": [10, 10 + (1 if net > 0 else -1)], "vp": {"below": below, "avg": 100}},
            "fin": {"eps": eps, "bps": 50, "cns_eps": eps * 1.5 if eps > 0 else eps, "as_of": "2026-12-21", "exp": {"lv": "low" if eps > 0 else "high"},
                    "annual": {"years": [{"label": "2025.12", "est": False}, {"label": "2026.12 (추정)", "est": True}],
                               "rows": [{"title": "영업이익", "values": [100, 200 if eps > 0 else -50]}]}}}


def test_counts_evidence_without_verdict():
    up = run("m.buildStockReport(d)", payload(path(100, 200, step=150), 50, 20, 90, ds=[{"k": "insider"}]))
    down = run("m.buildStockReport(d)", payload(path(200, 100, step=150), -50, -5, 10, x=["유상증자"]))
    assert up["bull"] == 9 and up["bear"] == 0 and down["bear"] == 9 and down["bull"] == 0
    assert not {"verdict", "tone"} & (set(up) | set(down))
    assert "우세" not in json.dumps([up, down], ensure_ascii=False)


def test_moving_average_position_is_not_counted():
    r = run("m.buildStockReport(d)", payload(path(100, 200, step=150), 50, 20, 90))
    assert [x["side"] for x in r["items"] if x["group"] == "가격 흐름"] == [0, 0, 0] and "gap60" in r["byKey"]


def test_risk_filing_is_shown_first():
    r = run("m.buildStockReport(d)", payload(path(100, 200, step=150), 50, 20, 90, x=["유상증자"]))
    assert r["badge"]["text"] == "있음" and "유상증자" in r["alert"]["title"] and r["brief"][0]["refs"] == ["risk"]
    clean = run("m.buildStockReport(d)", payload(path(100, 200, step=150), 50, 20, 90))
    assert clean["badge"]["text"] == "없음" and not clean["alert"]


def test_missing_data():
    r = run("m.buildStockReport(d)", {"date": "20261222", "rows": bars(path(100, 200, step=150)), "stock": None, "cx": None, "fin": None})
    assert r["badge"]["text"] == "확인 못 함" and r["bull"] == r["bear"] == 0 and not r["alert"]
    empty = run("m.buildStockReport(d)", {"date": "20261222", "rows": [], "stock": None, "cx": None, "fin": None})
    assert empty["badge"]["text"] == "확인 못 함" and empty["wave"] is None


def test_every_reference_has_a_fact():
    r = run("m.buildStockReport(d)", payload(path(200, 100, step=150), -50, 20, 50))
    refs = {k for x in r["items"] + r["toUp"] + r["toDown"] for k in x["refs"]}
    assert refs and refs <= set(r["byKey"])


def test_small_flow_is_neutral():
    r = run("m.buildStockReport(d)", payload(path(100, 200, step=150), 0.1, 20, 50))
    assert [x["side"] for x in r["items"] if x["name"] in ("20일", "5일")] == [0, 0]


def test_wave_picks_abc_after_peak():
    w = run("m.reportWave(d)", bars(path(100, 300, 150, 220, 110, 160)))
    assert [(p["name"], round(p["price"])) for p in w["points"]] == [("고점", 300), ("A", 150), ("B", 220), ("C", 110)]
    assert run("m.reportWave(d)", bars(path(100, 300, step=120)))["points"] == []


def _wave(points):
    code = """
const { reportWave } = require('./site/stock-report.js');
const pts = JSON.parse(process.argv[1]), bars = [];
pts.slice(1).forEach((p, k) => { for (let i = 0; i < 12; i++) { const v = pts[k] + (p - pts[k]) * i / 12; bars.push(v); } });
bars.push(pts.at(-1));
const rows = bars.map((v, i) => ({ time: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), open: v, high: v, low: v, close: v }));
const w = reportWave(rows);
console.log(JSON.stringify((w.up || []).map((p) => p.price)));
"""
    import json
    import subprocess
    from pathlib import Path
    out = subprocess.run(["node", "-e", code, json.dumps(points)], cwd=Path(__file__).parents[1], capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(out.stdout)


def test_impulse_counts_five_waves_when_rules_hold():
    assert _wave([100, 160, 120, 300, 220, 380, 200, 290, 150, 180]) == [100, 160, 120, 300, 220, 380]


def test_impulse_is_empty_when_wave4_overlaps_wave1():
    assert _wave([100, 200, 130, 300, 170, 380, 200, 290, 150, 180]) == []


def test_reverse_split_uses_only_bars_after_break():
    d = payload(path(100, 120, step=150) + path(1200, 1300, step=30), 50, 20, 90)
    d["fin"]["as_of"] = "2026-01-02"
    r = run("m.buildStockReport(d)", d)
    assert r["byKey"]["cut"]["value"] == d["rows"][151]["time"]
    assert "ma60" not in r["byKey"] and "per" not in r["byKey"] and "vp" not in r["byKey"]
    assert abs(float(r["byKey"]["gap20"]["value"].strip("+%"))) < 10


def test_halted_stock_is_marked():
    d = payload(path(100, 120, step=150), 50, 20, 90, c=2240)
    d["rows"][-1] = {"time": "2026-12-22", "close": 2240, "closeOnly": True}
    r = run("m.buildStockReport(d)", d)
    assert r["badge"]["text"] == "거래 없음" and r["byKey"]["close"]["value"] == "2,240원"
    assert "chg" not in r["byKey"] and "per" not in r["byKey"] and not r["alert"]


def test_confirmed_close_that_differs_from_evening_close_is_used():
    d = payload(path(100, 200, step=150), 50, 20, 90, c=195)
    d["rows"][-1] = {"time": "2026-12-22", "close": 195, "closeOnly": True, "bar": [198, 203, 197, 200, 10]}
    r = run("m.buildStockReport(d)", d)
    assert r["byKey"]["close"]["value"] == "200원"
    assert r["passed"] and [ok for label, ok in r["checks"] if "저녁 값" in label] == [None]
