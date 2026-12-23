import json

import pandas as pd

from collector import discovery_chart as charts


def test_report_facts_keeps_exact_labels_and_excludes_comparison_rows():
    document = """<TABLE>
      <TR><TD>2. 계약금액 (원)</TD><TE>123,456,000</TE></TR>
      <TR><TD>계약상대</TD><TD>한국 &amp; 공사</TD></TR>
      <TR><TD>영업이익</TD><TD>100</TD><TD>75</TD></TR>
    </TABLE>"""
    assert charts.report_facts(document) == [
        ("2. 계약금액 (원)", "123,456,000"), ("계약상대", "한국 & 공사")
    ]


def test_bundle_contains_krx_volume_and_major_dart_event(tmp_path, monkeypatch):
    monkeypatch.setattr(charts.sources, "opendart_key", lambda: "fixture")
    monkeypatch.setattr(charts, "document_facts", lambda receipt: [("계약금액 (원)", "8,000,000")])
    code = "005930"
    days = ["20261209", "20261210"]
    listing = {code: {"name": "삼성전자"}}
    valid = pd.DataFrame([[10, 15, 9, 13, 100]], index=[code], columns=charts.PRICE_FIELDS)
    receipt = days[-1] + "001234"
    items = [
        {"corp": "삼성전자", "title": "[기재정정]단일판매ㆍ공급계약체결",
         "url": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={receipt}"},
        {"corp": "삼성전자", "title": "결산실적공시예고",
         "url": f"https://dart.fss.or.kr/dsaf001/main.do?rcpNo={days[-1]}001235"},
    ]
    charts.write_bundle(tmp_path, days[-1], {days[0]: valid * 0, days[1]: valid}, listing, items)
    folder = tmp_path / "charts" / "candles"
    shard = json.loads((folder / f"{sum(map(ord, code)) % 16}.json").read_text())
    assert shard["stocks"][code] == [None, [10, 15, 9, 13, 100]]
    events = json.loads((folder / "disclosures.json").read_text())["events"]
    assert len(events) == 1
    assert events[0]["receipt"] == receipt
    assert events[0]["facts"] == [["계약금액 (원)", "8,000,000"]]
    assert "정정" in events[0]["summary"]


def test_bundle_refetches_all_days_when_many_codes_are_missing(tmp_path, monkeypatch):
    monkeypatch.setattr(charts.sources, "opendart_key", lambda: "")
    days = ["20261209", "20261210"]
    codes = [f"{n:05d}0" for n in range(1, 61)]
    frame = lambda cs: pd.DataFrame([[10, 15, 9, 13, 100]] * len(cs), index=cs, columns=charts.PRICE_FIELDS)
    asked = []
    monkeypatch.setattr(charts.sources, "daily_ohlcv", lambda want: asked.append(list(want)) or {d: frame(codes) for d in want})
    few = {c: {"name": c} for c in codes[:40]}
    charts.write_bundle(tmp_path, days[-1], {d: frame(codes) for d in days}, few, [], history_days=days)
    charts.write_bundle(tmp_path, days[-1], {}, few, [], history_days=days)
    assert asked == []                       # 종목이 다 있으면 다시 받지 않음
    charts.write_bundle(tmp_path, days[-1], {}, {c: {"name": c} for c in codes}, [], history_days=days)
    assert asked == [days]                   # 20개가 빠져 있으면 전체 기간을 다시 받음
    stocks = {}
    for i in range(16):
        stocks.update(json.loads((tmp_path / "charts" / "candles" / f"{i}.json").read_text())["stocks"])
    assert set(stocks) == set(codes) and all(all(v) for v in stocks.values())


def test_bootstrap_covers_every_stock_on_the_site(tmp_path, monkeypatch):
    markets = {"005930": "KOSPI", "035720": "KOSDAQ", "196170": "KOSDAQ GLOBAL", "101490": "KONEX", "999990": "KOSPI"}
    row = lambda c: {"name": c, "market": markets[c], "section": ""}
    days = ["20261209", "20261210"]
    (tmp_path / "index.json").write_text(json.dumps({"latest": days[-1]}))
    (tmp_path / "dart_signals.json").write_text(json.dumps({"events": []}))
    shown = set(markets) - {"999990"}
    (tmp_path / "stocks.json").write_text(json.dumps({"stocks": {c: {} for c in shown}}))
    monkeypatch.setattr(charts.sources, "opendart_key", lambda: "")
    monkeypatch.setattr(charts.sources, "business_days", lambda base, n: days)
    monkeypatch.setattr(charts.sources, "listing", lambda base: {c: row(c) for c in markets})
    monkeypatch.setattr(charts.sources, "daily_ohlcv", lambda want: {d: pd.DataFrame([[10, 15, 9, 13, 100]] * 5, index=list(markets), columns=charts.PRICE_FIELDS) for d in want})
    charts.bootstrap(tmp_path)
    got = set()
    for i in range(16):
        got |= set(json.loads((tmp_path / "charts" / "candles" / f"{i}.json").read_text())["stocks"])
    assert got == shown
