"""FreeSIS 장애 시 반대매매 보조 수집원.

공공데이터포털 15094809: 실응답(2026-12-19/21)에서 금액 원, 비율 % 확인.
자료가 지연되거나 252거래일을 충족하지 않으면 지표를 제외한다.
행을 합치거나 전일 값을 복제하지 않는다. 인증키나 응답 본문은 기록하지 않는다.
"""
import math
import os
import time
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation

import requests

from .util import log

URL = ("https://apis.data.go.kr/1160100/service/GetKofiaStatisticsInfoService"
       "/getSecuritiesMarketTotalCapitalInfo")
FIELDS = ("brkTrdUcolMny", "brkTrdUcolMnyVsOppsTrdAmt", "ucolMnyVsOppsTrdRlImpt")
PAGE_SIZE = 100
MAX_PAGES = 5
WINDOW = 252


class DataError(RuntimeError):
    """메시지는 코드에서 지정한 진단명만 사용 (예외/URL/원문 응답 금지)."""


def _date(value):
    if not isinstance(value, str) or len(value) != 8 or not value.isascii() or not value.isdigit():
        raise DataError("invalid_date")
    try:
        return datetime.strptime(value, "%Y%m%d").date()
    except ValueError:
        raise DataError("invalid_date") from None


def _number(value):
    if value is None or isinstance(value, bool):
        raise DataError("missing_or_invalid_value")
    try:
        d = Decimal(str(value).replace(",", ""))
        if not d.is_finite() or d < 0 or not math.isfinite(float(d)):
            raise InvalidOperation
        return d
    except (InvalidOperation, ValueError, OverflowError, TypeError):
        raise DataError("missing_or_invalid_value") from None


def _page(session, key, start, end, page, sleep=time.sleep):
    """오류 메시지에 인증키가 포함될 수 있어 공용 retry/get/safe는 사용하지 않는다."""
    params = dict(serviceKey=key, resultType="json", numOfRows=PAGE_SIZE,
                  pageNo=page, beginBasDt=start, endBasDt=end)
    for attempt in range(3):
        try:
            r = session.get(URL, params=params, timeout=(8, 20), allow_redirects=False)
            if r.status_code == 200:
                try:
                    payload = r.json()
                except (ValueError, TypeError):
                    if attempt == 2:
                        raise DataError("invalid_json") from None
                else:
                    break
            elif r.status_code in (429, 500, 502, 503, 504):
                if attempt == 2:
                    raise DataError("transient_http") from None
            else:
                # 인증 오류, 잘못된 URL, 리다이렉트는 반복하지 않는다.
                raise DataError("http_rejected")
        except (requests.ConnectionError, requests.Timeout):
            if attempt == 2:
                raise DataError("connection_failed") from None
        except requests.RequestException:
            raise DataError("request_failed") from None
        sleep(2 ** attempt)
    else:
        raise DataError("request_failed")
    try:
        response = payload["response"]
        code = str(response["header"]["resultCode"])
        if code in ("03", "0003", "3"):
            return 0, []
        if code not in ("00", "0000", "0"):
            raise DataError("api_rejected")
        body = response["body"]
        raw_total = body["totalCount"]
        if isinstance(raw_total, bool) or not str(raw_total).isascii() or not str(raw_total).isdigit():
            raise DataError("invalid_total")
        total = int(raw_total)
        if not 0 <= total <= PAGE_SIZE * MAX_PAGES:
            raise DataError("invalid_total")
        items = body.get("items") or {}
        items = items.get("item", []) if isinstance(items, dict) else items
        if isinstance(items, dict):
            items = [items]
        if not isinstance(items, list) or any(not isinstance(x, dict) for x in items):
            raise DataError("invalid_items")
        return total, items
    except (KeyError, TypeError, AttributeError, ValueError):
        raise DataError("invalid_response") from None


def fetch_funds(start, base, *, session=None, key=None, sleep=time.sleep):
    """400일 페이지 조회 → TMPV1/5/6/7 (백만원/%). 기준일 이후 관측값 제외."""
    start_date, base_date = _date(start), _date(base)
    if start_date != base_date - timedelta(days=400):
        raise DataError("invalid_window")
    key = (os.environ.get("DATA_GO_KR_API_KEY", "") if key is None else key).strip()
    if not key:
        raise DataError("missing_api_key")
    owns_session = session is None
    session = requests.Session() if owns_session else session
    try:
        total, raw = _page(session, key, start, base, 1, sleep)
        raw = list(raw)
        if total == 0:
            if raw:
                raise DataError("pagination_mismatch")
            return []
        page = 1
        while len(raw) < total:
            page += 1
            if page > MAX_PAGES:
                raise DataError("pagination_limit")
            sleep(1)
            count, items = _page(session, key, start, base, page, sleep)
            if count != total or not items:
                raise DataError("pagination_mismatch")
            raw.extend(items)
        if len(raw) != total:
            raise DataError("pagination_mismatch")
        out, seen = [], set()
        for row in raw:
            day = row.get("basDt")
            d = _date(day)
            if not start_date <= d <= base_date:
                raise DataError("date_outside_query")
            if day in seen:
                raise DataError("duplicate_date")
            seen.add(day)
            if d >= base_date:
                continue
            # 변환: API 원 → 기존 백만원, 비중은 이미 %이므로 그대로.
            unpaid, forced, ratio = (_number(row.get(field)) for field in FIELDS)
            out.append({"TMPV1": day, "TMPV5": float(unpaid / Decimal(1000000)),
                        "TMPV6": float(forced / Decimal(1000000)), "TMPV7": float(ratio)})
        return sorted(out, key=lambda r: r["TMPV1"])
    finally:
        if owns_session:
            session.close()


def required_days(base, trading_days):
    """거래소 달력에 있는 기준일 직전 252거래일 (주말/공휴일 제외)."""
    _date(base)
    days = list(trading_days)
    if len(days) < WINDOW + 1 or days != sorted(set(days)) or days[-1] != base:
        raise DataError("calendar_incomplete")
    for day in days[-WINDOW-1:]:
        _date(day)
    return days[-WINDOW-1:-1]


def validate_funds(rows, expected, base):
    """두 출처 동일 규칙: 252일 전체를 한 출처에서 확보, 최신은 직전 거래일."""
    lower, upper = expected[0], expected[-1]
    expected_set = set(expected)
    valid = {}
    seen = set()
    for row in rows or []:
        if not isinstance(row, dict):
            raise DataError("invalid_row")
        day = row.get("TMPV1")
        _date(day)
        if day >= base or day < lower:
            continue
        if day in seen:
            raise DataError("duplicate_date")
        seen.add(day)
        if day not in expected_set:
            raise DataError("unexpected_trading_date")
        vals = [_number(row.get(key)) for key in ("TMPV5", "TMPV6", "TMPV7")]
        valid[day] = {"TMPV1": day, "TMPV5": float(vals[0]), "TMPV6": float(vals[1]),
                      "TMPV7": float(vals[2])}
    if upper not in valid:
        raise DataError("latest_session_missing")
    if set(valid) != expected_set:
        raise DataError("trading_day_gap")
    return [valid[d] for d in expected]


def select_forced(base, trading_days, *, primary, fallback, allow_public, errors):
    """FreeSIS 우선, 결측/지연/오류일 때만 공공 API. 어느 쪽도 신선하지 않으면 None."""
    try:
        expected = required_days(base, trading_days)
    except DataError:
        errors.append("반대매매: calendar_incomplete")
        return None, None
    providers = [("kofia", primary)]
    if allow_public:
        providers.append(("data_go_kr", fallback))
    for name, fn in providers:
        try:
            rows = validate_funds(fn(), expected, base)
            log(f"  반대매매: {name} {len(rows)}거래일, 기준일 {rows[-1]['TMPV1']}")
            return rows, name
        except DataError as e:
            # DataError는 이 모듈의 상수 메시지로만 생성.
            reason = str(e)
        except Exception as e:
            # 요청 예외에는 인증키/URL이 들어갈 수 있으므로 문자열을 기록하지 않는다.
            reason = type(e).__name__
        errors.append(f"반대매매({name}): {reason}")
        log(f"  반대매매({name}): {reason}")
    return None, None
