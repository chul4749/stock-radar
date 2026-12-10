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
