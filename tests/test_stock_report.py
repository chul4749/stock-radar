"""종목 보고서 규칙(site/stock-report.js)을 node로 확인한다."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

JS = Path(__file__).resolve().parents[1] / "site" / "stock-report.js"
pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="node 없음")


def run(expr, data):
    code = f"const m=require({json.dumps(str(JS))});const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(JSON.stringify({expr}))"
    out = subprocess.run(["node", "-e", code], input=json.dumps(data), capture_output=True, text=True, encoding="utf-8", check=True)
    return json.loads(out.stdout)


def bars(closes):
    return [{"time": f"2026-{i // 28 + 1:02d}-{i % 28 + 1:02d}", "open": c, "high": c, "low": c, "close": c, "volume": 1} for i, c in enumerate(closes)]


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


def test_all_bull_and_all_bear():
    up = run("m.buildStockReport(d)", payload(path(100, 200, step=150), 50, 20, 90, ds=[{"k": "insider"}]))
    assert (up["verdict"], up["tone"], up["bear"]) == ("강세 우세", "up", 0) and up["bull"] == up["total"]
    down = run("m.buildStockReport(d)", payload(path(200, 100, step=150), -50, -5, 10, x=["유상증자"]))
    assert (down["verdict"], down["tone"], down["bull"]) == ("약세 우세", "down", 0) and down["bear"] == down["total"]


def test_missing_data_gives_no_verdict():
    r = run("m.buildStockReport(d)", {"date": "20261222", "rows": bars(path(100, 200, step=150)), "stock": None, "cx": None, "fin": None})
    assert r["verdict"] == "자료 부족" and r["judged"] == 3
    empty = run("m.buildStockReport(d)", {"date": "20261222", "rows": [], "stock": None, "cx": None, "fin": None})
    assert empty["verdict"] == "자료 부족" and empty["wave"] is None


def test_every_reference_has_a_fact():
    r = run("m.buildStockReport(d)", payload(path(200, 100, step=150), -50, 20, 50))
    refs = {k for x in r["items"] + r["toBull"] + r["toBear"] for k in x["refs"]}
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
