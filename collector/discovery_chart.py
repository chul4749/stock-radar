"""발굴 상세에 표시하는 KRX 일봉과 OpenDART 주요 공시."""
import html
import io
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from zipfile import ZipFile

import pandas as pd

from . import sources

PRICE_FIELDS = ["시가", "고가", "저가", "종가", "거래량"]
LOOKBACK = 250   # 약 1년: 상세 화면 1년 차트와 상승 5파 표시용
DART_TYPES = (
    ("자사주 소각", ("주식소각", "자기주식소각")),
    ("자사주", ("자기주식취득", "자기주식처분")),
    ("공급계약", ("단일판매", "공급계약")),
    ("실적", ("잠정)실적", "잠정실적", "손익구조")),
    ("배당", ("현금ㆍ현물배당", "현금·현물배당", "현금배당")),
    ("증자·감자", ("유상증자", "무상증자", "감자결정")),
    ("주식연계채권", ("전환사채", "교환사채", "신주인수권부사채", "사채원리금미지급")),
    ("투자·합병", ("신규시설투자", "타법인주식", "회사합병", "회사분할", "영업양도")),
    ("지배구조", ("최대주주변경", "최대주주변경을수반")),
    ("위험 공시", ("횡령", "배임", "회생절차", "매매거래정지", "상장적격성", "감사의견", "상장폐지")),
)
FIELD_LABELS = (
    "계약금액", "최근매출액", "매출액대비", "계약상대", "계약기간", "영업이익",
    "주당배당금", "배당금총액", "시가배당률", "배당기준일", "취득예정주식",
    "취득예정금액", "처분예정금액", "소각예정금액", "소각예정일", "신주발행가액",
    "자금조달의목적", "납입일", "권면총액", "전환가액", "미지급금액",
    "자기자본대비", "투자금액", "취득금액", "처분금액", "합병비율",
)


class ReportRows(HTMLParser):
    """OpenDART 원문 표의 글자만 읽고 태그ㆍ첨부파일을 저장하지 않는다."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows = []
        self.row = None
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "tr":
            self.row = []
        if tag in ("td", "th", "te", "tu") and self.row is not None:
            self.cell = []

    def handle_endtag(self, tag):
        if tag in ("td", "th", "te", "tu") and self.row is not None and self.cell is not None:
            value = " ".join(" ".join(self.cell).split())
            if value and value not in ("-", "–"):
                self.row.append(value)
            self.cell = None
        if tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = self.cell = None

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)


def compact(value):
    return re.sub(r"\s+", "", value)


def report_facts(document):
    parser = ReportRows()
    parser.feed(document)
    facts = []
    # 표의 제목과 값이 정확히 대응하는 행만 뽑는다. 열이 많은 비교표는 그대로 둔다.
    for row in parser.rows:
        if len(row) != 2:
            continue
        label, value = row
        if len(label) > 55 or len(value) > 115 or not any(k in compact(label) for k in FIELD_LABELS):
            continue
        if not re.search(r"\d", value) and not any(k in compact(label) for k in ("계약상대", "자금조달의목적")):
            continue
        if (label, value) not in facts:
            facts.append((label, value))
        if len(facts) == 5:
            break
    return facts


def document_facts(receipt):
    response = sources.get(f"{sources.OPENDART}/document.xml",
                           params={"crtfc_key": sources.opendart_key(), "rcept_no": receipt}, timeout=12)
    with ZipFile(io.BytesIO(response.content)) as archive:
        documents = [f for f in archive.infolist() if f.filename.lower().endswith(".xml")]
        primary = next((f for f in documents if Path(f.filename).stem == receipt), None)
        if primary is None or primary.file_size > 8_000_000:
            return []
        raw = archive.read(primary)
    encoding = re.search(br'encoding=["\']([^"\']+)', raw[:128], re.I)
    document = raw.decode(encoding[1].decode("ascii") if encoding else "utf-8", errors="replace")
    return report_facts(document)


def major_event(item, name_codes):
    title = html.unescape(item["title"])
    key = compact(title)
    if any(word in key for word in ("실적공시예고", "증권발행실적보고서", "결과보고서제출지연")):
        return None
    kind = next((kind for kind, words in DART_TYPES if any(w in key for w in words)), None)
    receipt = item.get("url", "").rsplit("rcpNo=", 1)[-1]
    code = (item.get("code") or "").strip() or name_codes.get(item["corp"])
    if not code or not kind or not re.fullmatch(r"\d{14}", receipt):
        return None
    return {"code": code, "date": receipt[:8], "receipt": receipt, "kind": kind, "title": title,
            "summary": item.get("earn_text") or (f"{kind} 공시의 정정 내용입니다." if "정정" in title[:12] else f"{kind} 관련 공시가 접수됐습니다.")}


def hydrate(event):
    try:
        return event["receipt"], document_facts(event["receipt"])
    except Exception:
        # 원문 수집 실패 시 접수 제목과 기존에 확인한 사실로 표시한다.
        return event["receipt"], None


def disclosure_catalog(base, oldest, old, reports, signals, listing):
    codes = {item["name"]: code for code, item in listing.items()}
    events = {x["receipt"]: x for x in old if oldest <= x["date"] <= base}
    for item in reports:
        event = major_event(item, codes)
        if event and oldest <= event["date"] <= base:
            receipt = event["receipt"]
            events[receipt] = {**events.get(receipt, {}), **event}
    label = {"buyback": "자사주 취득 결정", "insider": "임원·주요주주 주식 매수", "major": "5% 이상 보유자 장내매수"}
    for item in signals:
        code, date, receipt, kind = item.get("code"), item["date"], item["rcept"], item["kind"]
        if kind not in label or code not in listing or not oldest <= date <= base or receipt in events:
            continue
        facts = []
        if item.get("who"):
            facts.append(("보고자", item["who"]))
        if item.get("qty"):
            facts.append(("증가 주식 수", f'{item["qty"]:,}주'))
        events[receipt] = {"code": code, "date": date, "receipt": receipt, "kind": label[kind],
                           "title": label[kind], "summary": f"{label[kind]} 공시가 확인됐습니다.", "facts": facts}
        if kind == "buyback":
            del events[receipt]["facts"]
    if sources.opendart_key():
        pending = sorted((x for x in events.values() if "facts" not in x), key=lambda x: x["receipt"], reverse=True)[:64]
        with ThreadPoolExecutor(max_workers=6) as pool:
            for receipt, facts in pool.map(hydrate, pending):
                if facts is not None:
                    events[receipt]["facts"] = facts
    return sorted(events.values(), key=lambda x: x["receipt"], reverse=True)


def write_bundle(root, base, daily, listing, reports, signals=(), *, history_days=()):
    folder = Path(root) / "charts" / "candles"
    folder.mkdir(parents=True, exist_ok=True)
    catalog_path = folder / "disclosures.json"
    old = json.loads(catalog_path.read_text()) if catalog_path.exists() else {}
    if old.get("date", "") > base:
        return
    def cached_block(index):
        path = folder / f"{index}.json"
        return json.loads(path.read_text()) if path.exists() else {}

    cached_days = set(cached_block(0).get("days", [])) if all(
        (folder / f"{index}.json").is_file() for index in range(16)
    ) else set()
    # 저장된 묶음에 빠진 종목이 많으면(2% 초과) 옛 봉을 믿지 않고 전체 기간을 다시 받는다
    cached_codes = {code for index in range(16) for code in cached_block(index).get("stocks", {})} if cached_days else set()
    if history_days and cached_days and len(set(listing) - cached_codes) > max(5, 0.02 * len(listing)):
        cached_days = set()
    missing = [day for day in history_days if day not in daily and day not in cached_days]
    if missing:
        daily = {**sources.daily_ohlcv(missing), **daily}
    keep_cached = cached_days.intersection(history_days)
    days = sorted(day for day in set(daily) | keep_cached if day <= base)[-LOOKBACK:]
    if not days or days[-1] != base:
        raise ValueError("기준일 KRX 일봉 없음")

    frames = {day: daily[day][PRICE_FIELDS].reindex(listing).to_numpy() for day in days if day in daily}
    codes_by_block = [[] for _ in range(16)]
    for index, code in enumerate(listing):
        codes_by_block[sum(map(ord, code)) % 16].append((index, code))
    catalog = disclosure_catalog(base, days[0], old.get("events", []), reports, signals, listing)
    for idx, codes in enumerate(codes_by_block):
        cached = cached_block(idx) if keep_cached else {}
        stocks = {}
        for index, code in codes:
            archive = dict(zip(cached.get("days", []), cached.get("stocks", {}).get(code, [])))
            series = []
            for day in days:
                if day not in frames:
                    series.append(archive.get(day))
                    continue
                o, h, low, close, volume = frames[day][index]
                if pd.notna(o) and pd.notna(h) and pd.notna(low) and pd.notna(close) and min(o, h, low, close) > 0:
                    series.append([int(o), int(h), int(low), int(close), int(volume) if pd.notna(volume) and volume >= 0 else None])
                else:
                    series.append(None)
            if any(series):
                stocks[code] = series
        save_json(folder / f"{idx}.json", {"date": base, "days": days, "stocks": stocks})
    save_json(catalog_path, {"date": base, "lookback": LOOKBACK if history_days else len(days), "events": catalog})
    print(f"발굴 차트: {base} KRX {len(days)}거래일 · 주요 공시 {len(catalog)}건", flush=True)


def save_json(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(path)


def bootstrap(root):
    from .logic import is_common_stock

    root = Path(root)
    catalog = root / "charts" / "candles" / "disclosures.json"
    base = json.loads((root / "index.json").read_text())["latest"]
    if catalog.exists():
        base = max(base, json.loads(catalog.read_text()).get("date", ""))
    days = sources.business_days(base, LOOKBACK)
    # 화면 종목표에 있는 종목을 그대로 받는다 (시장 이름으로 거르면 코스닥 글로벌·코넥스가 빠짐)
    table = root / "stocks.json"
    shown = set(json.loads(table.read_text(encoding="utf-8"))["stocks"]) if table.exists() else None
    listing = {c: row for c, row in sources.listing(base).items()
               if (c in shown if shown is not None else is_common_stock(c, row["name"], row["section"]))}
    reports = []
    if sources.opendart_key():
        since = (datetime.strptime(base, "%Y%m%d") - timedelta(days=8)).strftime("%Y%m%d")
        try:
            for day in pd.date_range(since, base).strftime("%Y%m%d"):
                reports.extend(sources.dart_today(day))
        except Exception as err:
            print(f"발굴 공시 초기 수집 중단: {type(err).__name__}", flush=True)
    signals = json.loads((root / "dart_signals.json").read_text()).get("events", [])
    write_bundle(root, base, {}, listing, reports, signals, history_days=days)


if __name__ == "__main__":
    bootstrap(sys.argv[1])
