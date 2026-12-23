"""Reject Pages artifacts with missing, stale, or mismatched stock-chart data."""

import json
import sys
from pathlib import Path


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def verify(root):
    latest = read_json(root / "index.json")["latest"]
    folder = root / "charts" / "candles"
    catalog = read_json(folder / "disclosures.json")
    if catalog["date"] < latest or catalog.get("lookback", 0) < 250 or not isinstance(catalog["events"], list):
        raise ValueError("공시 목록 또는 250거래일 일봉 묶음이 최신 기준일을 포함하지 않습니다.")

    days = None
    codes = set()
    for index in range(16):
        block = read_json(folder / f"{index}.json")
        if days is None:
            days = block["days"]
            if not days or days != sorted(set(days)) or days[-1] != catalog["date"]:
                raise ValueError("일봉 날짜 목록과 공시 기준일이 일치하지 않습니다.")
        stocks = block["stocks"]
        codes.update(stocks)
        if block["date"] != catalog["date"] or block["days"] != days or not stocks:
            raise ValueError(f"일봉 묶음 {index}의 날짜 또는 종목 자료가 잘못됐습니다.")
        if any(len(bars) != len(days) for bars in stocks.values()):
            raise ValueError(f"일봉 묶음 {index}의 날짜와 봉 개수가 일치하지 않습니다.")
    listed = root / "stocks.json"
    if listed.exists():
        expected = set(read_json(listed)["stocks"])
        lost = expected - codes
        if len(lost) > max(5, 0.03 * len(expected)):
            raise ValueError(f"일봉이 없는 종목이 {len(lost)}개입니다 (전체 {len(expected)}개).")
    print(f"배포 일봉·공시 확인: {catalog['date']}, {len(days)}거래일, 16개 묶음")


if __name__ == "__main__":
    try:
        verify(Path(sys.argv[1]))
    except (OSError, ValueError, TypeError, KeyError) as error:
        sys.exit(f"배포 일봉·공시 확인 실패: {error}")
