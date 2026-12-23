"""하루치 시장 온도 + 종목 필터 결과를 site/data/{기준일}.json 으로 만든다.

실행: python -m collector.main [기준일 YYYYMMDD]
기준일을 안 주면 18시 이후는 오늘, 그 전은 전 영업일.
"""
import json
import os
import socket
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta

import pandas as pd

from . import discovery_chart, etf, exit_research, kofia_public, logic, reindex, sources, validation
from .util import EOK, KST, log

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "site", "data")


def pick_base_date(arg=None):
    if arg:
        return arg
    now = datetime.now(KST)
    d = now if now.hour >= 18 else now - timedelta(days=1)
    return d.strftime("%Y%m%d")


def step(name):
    log(f"\n== {name}")
    return time.time()


def safe(name, fn, errors):
    try:
        return fn()
    except Exception as e:
        log(f"  {name} 실패: {type(e).__name__}: {e}")
        errors.append(f"{name}: {type(e).__name__}")
        return None


def _limit_requests_timeout(sec):
    import requests
    if getattr(requests.Session.request, "_radar_timeout", False):
        return
    orig = requests.Session.request

    def request(self, method, url, **kw):
        if kw.get("timeout") is None:
            kw["timeout"] = sec
        return orig(self, method, url, **kw)

    request._radar_timeout = True
    requests.Session.request = request


def main(argv):
    # 시간 제한 없이 부르는 라이브러리(pykrx 등)가 끊긴 연결에서 15분 넘게 멈추던 것 막기: 응답 없으면 60초에 실패 → 재시도.
    # requests는 timeout=None이면 socket 기본값도 무시하고 무한정 기다리므로, Session.request에서 직접 기본값을 넣는다
    socket.setdefaulttimeout(60)
    _limit_requests_timeout(60)
    errors = []
    wanted = pick_base_date(argv[1] if len(argv) > 1 else None)

    t = step("영업일")
    # 기존 후보 계산은 여전히 최근 82일. 반대매매의 252일 백분위/결측 확인용 달력만 확장.
    credit_days = sources.business_days(wanted, 253)
    days = credit_days[-82:]
    base = days[-1]
    log(f"  기준일 {base} (요청 {wanted}), 영업일 {len(days)}개 {days[0]}~{base}")
    redo = False
    if os.environ.get("IF_MISSING"):
        path = os.path.join(DATA, f"{base}.json")
        saved = None
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                saved = json.load(f)
        plan = logic.rerun_plan(saved, base, datetime.now(KST))
        if plan == "skip":
            log("  예비 실행: 이미 수집한 기준일이라 건너뜀")
            return 0
        redo = plan == "redo"
        if redo:
            log("  예비 실행: 확정 전 종가로 만든 기록이라 다시 계산")

    t = step("전종목 목록")
    listing = sources.listing(base)
    if sum(v["value"] for v in listing.values()) == 0:
        log("  기준일 거래 없음 — 종료")
        return 0
    universe = {c: v for c, v in listing.items() if logic.is_common_stock(c, v["name"], v["section"])}
    log(f"  전체 {len(listing)}, 보통주 {len(universe)}")

    t = step("일별 시세 (약 80영업일)")
    daily = sources.daily_ohlcv(days)
    used_days = sorted(daily)
    price_final = base in daily and logic.close_is_final(daily[base], base, datetime.now(KST))
    log(f"  기준일 종가 {'확정' if price_final else '확정 전 (애프터마켓 가격이 섞임)'}")
    if redo and not price_final:
        log("  아직 확정 전이라 그대로 둠")
        return 0
    closes = pd.DataFrame({d: daily[d]["종가"] for d in used_days}).T.astype(float)
    values = pd.DataFrame({d: daily[d]["거래대금"] for d in used_days}).T.astype(float)
    closes = closes.replace(0, float("nan"))
    opens = pd.DataFrame({d: daily[d]["시가"] for d in used_days}).T.astype(float).replace(0, float("nan"))
    lows = pd.DataFrame({d: daily[d]["저가"] for d in used_days}).T.astype(float).replace(0, float("nan"))
    highs = pd.DataFrame({d: daily[d]["고가"] for d in used_days}).T.astype(float).replace(0, float("nan"))
    # 권리락·분할 등으로 가격이 끊긴 날 (종가 변화 ≠ 거래소 등락률): 상대강도·변동폭·성적표에서 그 구간을 뺀다
    chg = pd.DataFrame({d: daily[d]["등락률"] for d in used_days}).T.astype(float) if all("등락률" in daily[d] for d in used_days) else None
    breaks = logic.price_breaks(closes, chg)
    log(f"  {len(used_days)}일, {time.time() - t:.0f}초, 가격 끊긴 종목 {int(breaks.any().sum())}개")
    # 종목이 속한 시장 지수 (상대강도·성적표 비교 기준): 같은 영업일 index 로 맞춘다
    bench = {}
    bench_from = (datetime.strptime(base, "%Y%m%d") - timedelta(days=420)).strftime("%Y%m%d")
    for mk, ticker in (("KOSPI", "1001"), ("KOSDAQ", "2001")):
        oc = safe(f"{mk} 시가·종가", lambda: sources.index_open_close(ticker, bench_from, base), errors)
        if oc is not None:
            bench[mk] = oc

    # 아침 요약 예측 vs 그날 실제 (코스피·코스닥 시가·종가) — morning_log.json 에 결과를 붙인다
    if len(bench) == 2:   # 지난 기준일 재계산 때도 써도 됨 (그날까지의 실제 결과만 붙음)
        safe("아침 예측 결과", lambda: update_morning_log(base, bench), errors)

    # 200일 이동평균용 긴 종가 기록: data-cache 의 hist/ 에 쌓아 두고 모자란 날만 받는다 (처음 한 번만 오래 걸림)
    t = step("긴 종가 기록 (200일선)")
    long_closes, long_breaks, long_values, long_opens = safe("긴 시세 기록", lambda: long_history(base, closes, chg, values, opens=opens), errors) or (None, None, None, None)
    log(f"  {0 if long_closes is None else len(long_closes)}일, {time.time() - t:.0f}초")

    t = step("종목별 수급")
    last5 = used_days[-5:]
    flows_daily = []
    for d in last5:
        fl = {"foreign": sources.net_purchase(d, d, "외국인"), "inst": sources.net_purchase(d, d, "기관합계")}
        log(f"  {d}: 외국인 {len(fl['foreign'])} · 기관 {len(fl['inst'])}")
        flows_daily.append((d, fl))
    # 급등주 복기·신호 검증용: 그 전 20영업일도 날마다 (총 25일)
    flows_hist = []
    for d in used_days[-25:-5]:
        fl = safe(f"수급 {d}", lambda: {"foreign": sources.net_purchase(d, d, "외국인"), "inst": sources.net_purchase(d, d, "기관합계")}, errors)
        if fl:
            flows_hist.append((d, fl))
    flows_hist += flows_daily
    log(f"  복기용 일별 수급 {len(flows_hist)}일")
    flows_5d = {"foreign": sources.net_purchase(last5[0], base, "외국인"),
                "inst": sources.net_purchase(last5[0], base, "기관합계")}
    pension_5d = safe("연기금", lambda: sources.net_purchase(last5[0], base, "연기금"), errors)
    quality = {
        "pension": pension_5d,
        "trust": safe("투신", lambda: sources.net_purchase(last5[0], base, "투신"), errors),
        "private": safe("사모", lambda: sources.net_purchase(last5[0], base, "사모"), errors),
        "fratio_now": safe("외국인 지분율", lambda: sources.foreign_ratio(base), errors),
        "fratio_prev": safe("외국인 지분율(20일 전)", lambda: sources.foreign_ratio(used_days[-21]), errors),
    }
    sectors = safe("업종", lambda: sources.sectors(base), errors)
    if all(len(fl["foreign"]) == 0 for _, fl in flows_daily):
        errors.append("일별 수급이 모두 비어 있음")

    t = step("뉴스·공시")
    iso = lambda d: f"{d[:4]}-{d[4:6]}-{d[6:]}"
    g_start = iso(used_days[-4])
    g_end = (datetime.strptime(base, "%Y%m%d") + timedelta(days=1)).strftime("%Y-%m-%d")
    news = safe("구글 뉴스", lambda: sources.google_news(g_start, g_end), errors) or []
    log(f"  구글 뉴스 {len(news)} ({g_start} ~ {g_end} 전)")
    # 네이버 주요뉴스는 최신 목록만 주므로 기준일이 최근일 때만 쓴다
    backfill = (datetime.now(KST).date() - datetime.strptime(base, "%Y%m%d").date()).days > 3
    # '지금' 값만 주는 자료(추정 EPS·기업 정보·검색 순위)는 실제 기록(장 마감 뒤 ~ 다음 날 장 전)일 때만 쓴다 — 재계산엔 그날 몰랐던 정보
    live_now = not backfill and logic.record_origin(base, datetime.now(KST)) == "live"
    nv = [] if backfill else (safe("네이버 주요뉴스", sources.naver_main_news, errors) or [])
    log(f"  네이버 주요뉴스 {len(nv)}{' (과거 기준일이라 생략)' if backfill else ''}")
    dart = safe("DART", lambda: sources.dart_today(base), errors)
    dart_failed = dart is None
    dart = dart or []
    # 실적 공시는 제목만으로 좋고 나쁨을 모르니 본문에서 영업이익 방향을 읽어, 줄었거나 적자면 재료에서 뺀다
    read_ok = 0
    for x in [x for x in dart if x.get("earnings")][:40]:
        try:
            e = logic.parse_earnings(sources.dart_document_text(x["url"].split("rcpNo=")[1]))
        except Exception as err:
            log(f"  실적 본문 {x['corp']} 실패: {type(err).__name__}")
            e = None
        if e:
            read_ok += 1
            x["earn"], x["earn_text"] = e["dir"], e["label"]
            if e["dir"] == "down":
                x["good"] = False
        time.sleep(0.3)
    log(f"  실적 공시 {sum(1 for x in dart if x.get('earnings'))}건 중 방향 읽음 {read_ok}건")
    log(f"  DART {len(dart)} (재료성 {sum(1 for x in dart if x['good'])})")
    all_items = news + nv + dart
    # 악재성 공시는 최근 5영업일을 본다 (기준일은 위에서 받음)
    dart_bad = [x for x in dart if x["bad"]]
    dart_days = {base: dart}
    for d in used_days[-5:-1]:
        got = safe(f"DART {d}", lambda: sources.dart_today(d), errors)
        dart_failed = dart_failed or got is None
        dart_days[d] = got or []
        dart_bad += [x for x in dart_days[d] if x["bad"]]
    if dart_failed:
        dart_days = {d: v for d, v in dart_days.items() if v}   # 못 받은 날은 '확인한 날'로 치지 않음
    season, reported = update_season(base, dart_days, {v["name"]: c for c, v in listing.items()}, errors)

    matcher = logic.NameMatcher({c: v["name"] for c, v in universe.items()})
    base_dt = datetime.strptime(base, "%Y%m%d").replace(tzinfo=KST)
    prev_close = datetime.strptime(used_days[-2], "%Y%m%d").replace(hour=15, minute=30, tzinfo=KST)
    since_3d = datetime.strptime(used_days[-3], "%Y%m%d").replace(tzinfo=KST)
    until = min(base_dt.replace(hour=23, minute=59), datetime.now(KST))
    news_today = logic.attach_news(all_items, matcher, prev_close, until)
    news_3d = logic.attach_news(all_items, matcher, since_3d, until)
    log(f"  기사 걸린 종목: 오늘 {len(news_today)} · 3일 {len(news_3d)}")

    risk = logic.risk_codes(dart_bad, matcher, {c: v["section"] for c, v in universe.items()})
    if dart_failed:
        # DART를 못 받은 날은 위험 공시 제외가 비게 되므로, 바로 전 기록의 제외 목록을 이어서 쓴다
        prev = sorted(n[:8] for n in os.listdir(DATA) if n[:8].isdigit() and n.endswith(".json") and n[:8] < base)
        if prev:
            with open(os.path.join(DATA, f"{prev[-1]}.json"), encoding="utf-8") as f:
                carried = (json.load(f).get("filter") or {}).get("excluded") or []
            for e in carried:
                if e["code"] not in risk:
                    risk[e["code"]] = list(e.get("reasons") or []) + [f"{prev[-1][4:6]}/{prev[-1][6:]} 기록에서 이어옴 (DART 접속 실패)"]
            log(f"  DART 실패 → {prev[-1]} 제외 목록 {len(carried)}개 이어서 씀")
    excluded = [{"code": c, "name": universe[c]["name"], "reasons": r[:3]} for c, r in risk.items() if c in universe]
    universe_all = universe
    universe = {c: v for c, v in universe.items() if c not in risk}
    log(f"  위험 공시·투자주의환기로 제외 {len(excluded)}")

    t = step("종목 필터")
    scalp, swing = logic.screen(universe, closes, values, flows_daily, flows_5d, pension_5d,
                                news_today, news_3d)
    log(f"  단타 {len(scalp)} · 스윙 {len(swing)}")
    for x in swing[:5]:
        log(f"   스윙 {x['name']} {x['score']}")
    for x in scalp[:5]:
        log(f"   단타 {x['name']} {x['score']}")

    t = step("공포 속 저평가")
    value = []
    fund_now = safe("PER·PBR(기준일)", lambda: sources.fundamentals(base), errors)
    year_days = safe("1년 영업일", lambda: sources.business_days(base, 250), errors) or []
    fund_hist = []
    for d in [year_days[i] for i in (0, 62, 125, 187) if i < len(year_days)]:
        f = safe(f"PER·PBR({d})", lambda: sources.fundamentals(d), errors)
        if f is not None and len(f):
            fund_hist.append(f)
    if fund_now is not None and fund_hist:
        value = logic.value_screen(universe, closes, fund_now, fund_hist, flows_5d, news_3d, values=values)
    log(f"  저평가 {len(value)} (과거 스냅샷 {len(fund_hist)}개)")
    for x in value[:5]:
        log(f"   저평가 {x['name']} -{x['drop_60d']}% PBR {x['pbr']}/{x['pbr_med']}")
    # 기업 정보(네이버): 저평가 후보 전체 + 화면에 나갈 후보. 저평가는 추정 EPS를 점수에 반영
    profiles, failed = {}, 0

    def profile(code):
        nonlocal failed
        if code not in profiles:
            try:
                profiles[code] = logic.parse_profile(*sources.naver_profile(code))
                profiles[code]["as_of"] = datetime.now(KST).strftime("%Y-%m-%d")
            except Exception as e:
                profiles[code], failed = None, failed + 1
                log(f"  상세 {code} 실패: {type(e).__name__}")
            time.sleep(0.2)
        return profiles[code]

    # 추정 EPS는 '지금' 값이라 실제 기록일 때만 쓴다 (재계산 땐 그날은 몰랐던 정보)
    if live_now:
        for x in value:
            profile(x["code"])
        logic.apply_forward_eps(value, profiles)
    # 전 종목 재무(검색 화면용, fin/ — data-cache 브랜치에 보관): 아직 없는 종목은 전부, 이미 있으면 오래된 것부터 FIN_BATCH개.
    # 여러 개를 동시에 받되 FIN_BUDGET초가 넘으면 남은 건 다음 날로 (예전 기준일을 다시 계산할 땐 안 받음)
    fin_cache = load_fin_cache()
    stale = sorted((c for c in universe_all if len(c) == 6 and c not in profiles),
                   key=lambda c: ((fin_cache.get(c) or {}).get("as_of") or "", -universe_all[c]["cap"]))
    missing = sum(1 for c in stale if c not in fin_cache)
    todo = [] if backfill else stale[:max(FIN_BATCH, missing)]
    got, t0 = fetch_profiles(todo)
    profiles.update(got)
    log(f"  전 종목 재무: {len(got)}/{len(todo)}개 받음 ({time.time() - t0:.0f}초), 캐시에 없던 것 {missing}개")
    overlap = logic.mark_overlap(scalp, swing, value)
    # 며칠째 걸려 있는지: 기준일 전 기록을 최근 날짜부터 거슬러 본다
    prev = []
    for n in sorted((n for n in os.listdir(DATA) if n[:8].isdigit() and n.endswith(".json") and n[:8] < base), reverse=True)[:30]:
        with open(os.path.join(DATA, n), encoding="utf-8") as f:
            prev.append((n[:8], json.load(f).get("filter", {})))
    logic.mark_streaks({"scalp": scalp, "swing": swing, "value": value}, prev)
    past = past_scores(base)
    for g, items in (("scalp", scalp), ("swing", swing), ("value", value)):
        logic.score_percentiles(items, past.get(g, []))
    log(f"  겹침 {len(overlap)}")
    for group in (scalp[:10], swing[:10], value[:10]):
        logic.enrich(group, closes, sectors, quality)
    for x in value[:10]:   # 저평가도 상세 화면에서 일별 수급을 보이게
        x["flow"] = logic.flow_detail(x["code"], flows_daily, flows_5d, pension_5d)
    # 종목 상세(눌렀을 때)용 기업 정보: 화면에 나가는 후보만, 네이버 지금 시점 값 (실제 기록일 때만)
    for x in (scalp[:10] + swing[:10] + value[:10] if live_now else []):
        if profile(x["code"]):
            x["profile"] = profiles[x["code"]]
            x["exp"] = logic.priced_expectation(x["profile"], x.get("name"))   # 가격에 반영된 기대 (작은 값이라 실제 기록에도 남김)
    # 증권사 리포트(참고 정보: 오랜만에 다뤄지기 시작했나)와 네이버 검색 상위(관심 집중 표시)
    reports = update_reports(base, errors)
    search_top = (safe("검색 상위", sources.naver_search_top, errors) or []) if live_now else []
    attention = update_attention(base, search_top)
    dart_sig = update_dart_signals(base, used_days, errors) if not backfill else load_dart_signals()
    rank = {c: i + 1 for i, c in enumerate(search_top)}
    details = {}
    for g, items in (("scalp", scalp[:10]), ("swing", swing[:10]), ("value", value[:10])):
        for x in items:
            att = logic.report_attention(x["code"], reports, base)
            if att and att["items"]:
                top = att["items"][0]
                if top["id"] not in details:
                    details[top["id"]] = safe(f"리포트 {top['id']}", lambda: sources.naver_research_detail(top["id"]), errors)
                    time.sleep(0.2)
                att["detail"] = details[top["id"]]
            x["reports"] = att
            if search_top:
                x["search_rank"] = rank.get(x["code"])
    for x in value[:10]:   # 리포트는 저평가 주목 신호에도 넣는다
        logic.add_report_wake(x)
    log(f"  리포트 기록 {len((reports or {}).get('items', []))}건 (since {(reports or {}).get('since')}), 상세 {len(details)}건, 검색 상위 {len(search_top)}")
    # 언제 정리할지(정리 가격)와 이번 실적 시즌 발표 여부
    for g, items in (("scalp", scalp[:10]), ("swing", swing[:10]), ("value", value[:10])):
        for x in items:
            if x["code"] in closes.columns:
                x["exit"] = logic.exit_level(g, closes[x["code"]], lows[x["code"]] if x["code"] in lows.columns else None)
            x["earn_season"] = logic.earnings_status(x["code"], base, season, reported)
    # 업종 지수 (업종 분류와 이름이 같은 KRX 업종 지수만, 구성 종목은 기준일 시점)
    sec_idx = safe("업종 지수", lambda: sources.sector_indices(base), errors) or {}
    sec_close = {}

    def sector_of(code, market):
        name = sectors.get(code) if sectors is not None else None
        hit = sec_idx.get((logic.mkt_of(market), name)) if name else None
        if not hit:
            return None
        t, _, members = hit
        if t not in sec_close:
            s = safe(f"업종 지수 {t}", lambda: sources.index_open_close(t, used_days[0], base)[1], errors)
            sec_close[t] = s
        return {"name": name, "members": members, "close": sec_close[t]}

    # 상대강도(20·60일, 종목이 속한 시장 지수 대비)와 평소 하루 변동폭(ATR14): 조건 통과 후보 전체. 점수·필터엔 안 씀
    for g, items in (("scalp", scalp), ("swing", swing), ("value", value)):
        for x in items:
            c = x["code"]
            if c not in closes.columns:
                continue
            mk = bench.get(logic.mkt_of(x.get("market")))
            x["rs"] = logic.rs_pair(closes[c], mk[1] if mk else None, breaks[c])
            sec = sector_of(c, x.get("market"))
            if sec:
                x["rs"]["sector"] = logic.sector_rs(c, closes[c], sec, breaks[c])
            atr = logic.atr_wilder(highs[c], lows[c], closes[c], breaks_s=breaks[c]) if c in highs.columns else None
            x["risk"] = logic.entry_risk(float(closes[c].iloc[-1]), (x.get("exit") or {}).get("stop"), atr)
    log(f"  기업 정보 {len(profiles) - failed}/{len(profiles)}")
    save_fin_cache(fin_cache, profiles, base, {c: v["name"] for c, v in universe_all.items()})
    if profiles and failed == len(profiles):
        errors.append("기업 정보: 전부 실패")
    sector_flow = logic.sector_flows(universe, sectors, flows_5d, closes)
    log(f"  업종 유입 상위 {[r['sector'] for r in sector_flow['inflow'][:5]]}")

    t = step("시장 온도")
    temp = {}
    year_ago = (datetime.strptime(base, "%Y%m%d") - timedelta(days=420)).strftime("%Y%m%d")
    k200 = safe("코스피200", lambda: sources.index_history("1028", year_ago, base), errors)
    if k200 is not None:
        temp["korea_vol"] = logic.korea_vol(k200)
    idx = {}
    for key, ticker in (("kospi", "1001"), ("kosdaq", "2001")):
        s = safe(key, lambda: sources.index_history(ticker, used_days[-21], base), errors)
        if s is not None and len(s) >= 2:
            idx[key] = {"close": logic.r1(s.iloc[-1]), "change": logic.r1((s.iloc[-1] / s.iloc[-2] - 1) * 100),
                        "change_20d": logic.r1((s.iloc[-1] / s.iloc[0] - 1) * 100),
                        "spark": [logic.r1(v) for v in s.values]}
    temp["index"] = idx
    vix = safe("VIX", sources.vix, errors)
    if vix:
        # 기준일(한국) 이전 미국 장 마감값까지만
        vix = [r for r in vix if r[0] < iso(base)]
        temp["vix"] = logic.series_stat(vix)
    hy = safe("하이일드", lambda: sources.fred("BAMLH0A0HYM2"), errors)
    hy = [r for r in hy if r[0] < iso(base)] if hy else hy
    if hy:
        temp["hy_spread"] = logic.series_stat(hy, days_back=20)
    temp["fear_greed"] = safe("CNN", lambda: sources.cnn_fear_greed(iso(base)), errors)
    uni_closes = closes[[c for c in universe if c in closes.columns]]
    b = logic.breadth(uni_closes, markets={c: v["market"] for c, v in universe.items()})
    temp["breadth"] = b
    if long_closes is not None:
        lc = long_closes[[c for c in universe_all if c in long_closes.columns]]
        temp["ma200"] = logic.ma_breadth(lc, long_breaks[lc.columns], {c: v["market"] for c, v in universe_all.items()})
    flows = safe("시장 수급", lambda: sources.market_flows(used_days[-20], base), errors)
    if flows:
        temp["flows"] = {m: logic.flows_summary(df) for m, df in flows.items()}
        for m, v in temp["flows"].items():
            if not v:
                errors.append(f"시장 수급 {m}: 빈 응답")
    for key, sid in (("usdkrw", "DEXKOUS"), ("us10y", "DGS10")):
        rows = safe(sid, lambda: sources.fred(sid), errors)
        rows = [r for r in rows if r[0] < iso(base)] if rows else rows
        if rows:
            temp[key] = logic.series_stat(rows)
    # 미국 금리·물가·고용 추이 (보여 주기만, 온도 점수엔 안 넣음) + 다가오는 발표 일정
    macro = {}
    for key, sid, kind, lag, _name in logic.MACRO:
        rows = safe(f"미국 지표 {sid}", lambda: sources.fred(sid), errors)
        m = logic.macro_series(rows, kind, lag, iso(base))
        if m:
            macro[key] = m
    macro.update(kr_macro(base, errors))
    if macro:
        temp["macro"] = macro
    temp["us_events"] = us_events(base, errors)
    # 신용잔고·반대매매: 금융투자협회 FreeSIS (T+1 공표라 기준일 전날까지가 최신). 1년 백분위를 위해 400일치
    kofia_from = (datetime.strptime(base, "%Y%m%d") - timedelta(days=400)).strftime("%Y%m%d")
    loans = safe("신용잔고", lambda: sources.kofia("STATSCU0100000070BO", kofia_from, base), errors)
    # FreeSIS 우선. 직전 거래일부터 252개 실제 거래일을 모두 확보한 출처만 사용.
    # 공공 API는 그날의 공표 여부를 과거에 소급 확인할 수 없으므로 당일 수집에만 허용.
    funds, funds_src = kofia_public.select_forced(
        base, credit_days,
        primary=lambda: sources.kofia("STATSCU0100000060BO", kofia_from, base),
        fallback=lambda: kofia_public.fetch_funds(kofia_from, base),
        allow_public=(base == datetime.now(KST).strftime("%Y%m%d")),
        errors=errors,
    )
    # 공표는 T+1: 같은 기준일 값이 과거 재계산에 섞이지 않도록 제한
    loans = [r for r in loans or [] if r["TMPV1"] < base] or None
    loan_src = "kofia"
    if not loans:   # FreeSIS가 해외(GitHub Actions) 접속을 막을 때가 있음(2026-11-27~) → 신용잔고만 네이버로
        loans = safe("신용잔고(네이버)", lambda: sources.naver_credit(kofia_from), errors)
        loans = [r for r in loans or [] if r["TMPV1"] < base] or None   # T+1 공표: 기준일 전날까지 (재계산 미래 정보 차단)
        loan_src = "naver"
    temp["credit_balance"] = logic.credit_summary(loans, funds)
    if temp["credit_balance"] and temp["credit_balance"].get("loan"):
        temp["credit_balance"]["loan"]["src"] = loan_src
    if temp["credit_balance"] and temp["credit_balance"].get("forced"):
        temp["credit_balance"]["forced"]["src"] = funds_src
    fut = safe("외국인 선물", lambda: sources.daum_futures(base), errors)
    temp["futures"] = logic.futures_summary(fut) if fut else None
    temp["summary"] = logic.summarize_temperature(temp)
    temp["thermo"] = logic.thermometer(temp)
    kospi_long = safe("코스피 1년", lambda: sources.index_history("1001", year_ago, base), errors)
    if kospi_long is not None:
        temp["regime"] = logic.market_regime([float(v) for v in kospi_long.values], temp,
                                             dates=[d.strftime("%Y%m%d") for d in kospi_long.index])
    # 사용자 지표(트레이딩뷰 Pine: EMA 9·21 + RSI 14 + MACD) — 코스피 차트와, 여러 종목에서 신호를 따라 했을 때 실제 성적
    # 일봉·주봉은 코스피 3년 종가(KRX), 4시간봉은 야후 60분봉을 묶어서 (기준일 뒤 자료는 잘라 냄 — 재계산 때 미래 정보 차단)
    k3 = safe("코스피 3년", lambda: sources.index_history("1001", (datetime.strptime(base, "%Y%m%d") - timedelta(days=1100)).strftime("%Y%m%d"), base), errors)
    hourly = [] if backfill else (safe("코스피 시간봉", lambda: sources.yahoo_hourly("^KS11"), errors) or [])
    hourly = [(t, c) for t, c in hourly if t.strftime("%Y%m%d") <= base]
    if k3 is not None:
        ks = pd.Series([float(v) for v in k3.values], index=[d.strftime("%Y%m%d") for d in k3.index])
        tfs = safe("내 지표 코스피", lambda: logic.tv_timeframes(ks, hourly), errors) or {}
        temp["tv"] = tfs.get("d")
        temp["tv_tf"] = tfs
    if long_closes is not None:
        elig = {c for c, v in universe_all.items() if v["cap"] >= logic.RULES["min_cap"]}
        temp["tv_check"] = safe("내 지표 검증", lambda: logic.tv_signal_check(long_closes, long_breaks, eligible=elig), errors)
    # 전일·1주 전·1달 전 온도: 이전 기록 파일에서
    prev_files = sorted(n[:8] for n in os.listdir(DATA) if n[:8].isdigit() and n.endswith(".json") and n[:8] < base)
    hist = {}
    for key, back in (("prev", 1), ("week", 5), ("month", 21)):
        if len(prev_files) >= back:
            d = prev_files[-back]
            with open(os.path.join(DATA, f"{d}.json"), encoding="utf-8") as f:
                old = json.load(f)["temperature"]
            th = old.get("thermo") or logic.thermometer(old)
            if th:
                hist[key] = {"date": d, "score": th["score"], "label": th["label"]}
    if temp["thermo"]:
        temp["thermo"]["history"] = hist
    if temp.get("regime"):
        temp["transition"] = logic.regime_transition(temp["regime"])
        temp["signals"] = logic.entry_signals(temp)

    t = step("업종·테마 ETF")
    themes = build_themes(base, used_days, closes, flows_daily, flows_5d, listing, reports, temp.get("regime"), errors, flows_hist)
    log(f"  테마 {len(themes['themes'])}개: " + ", ".join(f"{x['name']}({x['key']})" for x in themes["themes"][:6]))

    t = step("급등주 복기·신호 검증")
    replay = build_replay(base, closes, values, flows_hist, listing, universe_all, {"scalp": scalp, "swing": swing, "value": value}, reports, opens, highs, lows, reported, attention,
                          {d.strftime("%Y%m%d"): float(v) for d, v in kospi_long.items()} if kospi_long is not None else None, dart_sig, breaks)
    log(f"  급등주 {len(replay['movers'])}개: " + ", ".join(f"{m['name']}({m['verdict']})" for m in replay["movers"][:8]))
    # 급등 전조 찾기 (약 1년 긴 기록, 앞 기간에서 찾고 뒤 기간에서 확인 — 규칙 자동 변경 없음)
    if long_closes is not None:
        t = step("급등 전조 찾기")
        replay["precursor"] = safe("급등 전조", lambda: logic.surge_precursors(long_closes, long_values, long_breaks, eligible=set(universe_all)), errors)
        log(f"  {time.time() - t:.0f}초")
        # '3파처럼 보이는' 모양과 그 뒤 실제 흐름 (엘리엇 파동을 느슨하게)
        w3_state = {}
        replay["wave3"], wave3_now = safe("3파 모양", lambda: logic.wave3_study(long_closes, long_breaks, eligible=set(universe_all), state_out=w3_state), errors) or (None, {})
        w3_state = w3_state.get("state")
        if replay.get("wave3"):   # 지금 3파처럼 보이는 종목 전체 (화면이 관심 종목★과 맞춰 봄 — ★은 브라우저에만 있음)
            replay["wave3"]["now"] = {c: {"since": v["since"], "w3x": v["w3x"]} for c, v in wave3_now.items()}
    else:
        wave3_now, w3_state = {}, None

    t = step("운용사 방향 (액티브 ETF)")
    managers = build_managers(base, used_days, listing, closes, errors, sectors=sectors, trust=quality.get("trust"))
    mg20 = managers["moves"].get("20") or {"buys": [], "sells": []}
    mg_of = {}
    for side in ("buys", "sells"):
        for r in mg20[side]:
            mg_of.setdefault(r["code"], {"buy": [], "sell": []})["buy" if side == "buys" else "sell"] = r["managers"]
    for x in scalp[:10] + swing[:10] + value[:10]:
        x["managers"] = mg_of.get(x["code"])
    log(f"  액티브 ETF {len(managers['etfs'])}개, 20일 매수 {len(mg20['buys'])}종목(2곳 이상 {sum(1 for r in mg20['buys'] if r['n'] >= 2)}) · 매도 {len(mg20['sells'])}종목")

    # 전체 종목 검색용 요약 (탈락 종목의 깨진 조건에도 씀)
    picked = {}
    for g, items in (("swing", swing), ("scalp", scalp), ("value", value)):
        for x in items:
            picked.setdefault(x["code"], []).append(g)
    idx = logic.stock_index(universe_all, {c: r for c, r in risk.items()}, closes, values, flows_daily, flows_5d,
                            news_today, news_3d, fund_now, fund_hist, sectors, picked)
    # 검색 팝업·카드 (기록 파일 저장 전에 붙여야 카드에 나감): 최근 10영업일 OpenDART '사는' 공시 (임원·주요주주 매수, 5% 큰손 장내매수, 자사주 취득 결정)
    recent_ds = {}
    for x in (dart_sig or {}).get("events") or []:
        if x.get("code") and used_days[-10] <= x["date"] <= base:
            recent_ds.setdefault(x["code"], []).append({"k": x["kind"], "d": x["date"], "w": x.get("who"), "r": x.get("rate")})
    for c, v in recent_ds.items():
        if c in idx["stocks"]:
            idx["stocks"][c]["ds"] = v[-5:]
    for g, items in (("scalp", scalp), ("swing", swing), ("value", value)):
        for x in items:
            if x["code"] in recent_ds:
                x["dart_sig"] = recent_ds[x["code"]][-5:]
            if x["code"] in wave3_now:
                x["w3"] = wave3_now[x["code"]]
    for c, v in wave3_now.items():
        if c in idx["stocks"]:
            idx["stocks"][c]["w3"] = {"since": v["since"], "w3x": v["w3x"]}
    # 조건 통과 후보 전체의 최소 기록 + 어제와 비교 (새로 들어옴·유지·빠짐) + 우리 기록상 처음 걸린 날
    groups_now = {"scalp": scalp, "swing": swing, "value": value}
    pools = {}
    for g, items in groups_now.items():
        extra = {x["code"]: {"rs20": ((x.get("rs") or {}).get("r20") or {}).get("diff"),
                             "rs60": ((x.get("rs") or {}).get("r60") or {}).get("diff"),
                             "atr": (x.get("risk") or {}).get("atr"),
                             "srs20": (((x.get("rs") or {}).get("sector") or {}).get("r20") or {}).get("diff")} for x in items}
        pools[g] = logic.pool_record(g, items, extra)
        for row in pools[g]:
            row["shadow_ver"] = validation.SHADOW_VERSION
            row["shadow"] = validation.shadow_score(g, row)
    made = datetime.now(KST)
    origin = "recalc" if backfill else logic.record_origin(base, made)
    changes = build_changes(base, used_days, groups_now, pools, idx, closes, breaks)
    record = {"origin": origin, "strategy_ver": logic.strategy_ver(), "strategy": logic.STRATEGY,
              "data_asof": {"price": f"{base} 15:30 마감" if price_final else f"{base} 확정 전", "price_final": price_final, "flows": last5[-1], "news_until": until.isoformat(timespec="minutes"), "dart_time": "날짜만 제공되는 공시는 시각 추정",
                            "dart": None if dart_failed else base, "profile": made.strftime("%Y%m%d") if live_now else None,
                            "reports": (reports or {}).get("updated"), "search": made.strftime("%Y%m%d") if search_top else None}}

    safe("종목 발굴", lambda: write_discovery(base, daily, days, closes, values, breaks, idx["stocks"]), errors)
    safe("발굴 상세 차트", lambda: discovery_chart.write_bundle(
        DATA, base, daily, {c: universe_all[c] for c in idx["stocks"]},
        [item for items in dart_days.values() for item in items], (dart_sig or {}).get("events", []),
        history_days=sources.business_days(base, discovery_chart.LOOKBACK)), errors)
    out = {
        "version": 1,
        "record": record,
        "base_date": base,
        "generated_at": datetime.now(KST).isoformat(timespec="minutes"),
        "backfill": backfill,
        "temperature": temp,
        "filter": {
            "rules": logic.RULES,
            "news_count": {"google": len(news), "naver": len(nv), "dart": len(dart),
                           "matched_today": len(news_today), "matched_3d": len(news_3d)},
            "scalp": scalp[:10], "scalp_total": len(scalp),
            "swing": swing[:10], "swing_total": len(swing),
            "value_rules": logic.VALUE_RULES,
            "value": value[:10], "value_total": len(value),
            "overlap": overlap,
            # 강도(역대 후보 중 위치) 계산용: 통과한 후보 전체의 점수. score_ver 2 = 저평가 새 공식, 3 = 단타 새 공식
            "all_scores": {g: [x["score"] for x in items] for g, items in (("scalp", scalp), ("swing", swing), ("value", value))},
            "score_ver": 3,
            "excluded": excluded,
            "pools": pools,
            "changes": changes,
        },
        "sectors": sector_flow,
        "themes": themes,
        "managers": managers,
        "replay": replay,
        "errors": errors,
    }
    os.makedirs(DATA, exist_ok=True)
    path = os.path.join(DATA, f"{base}.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"), default=_json_default)
    # 실제 기록(장 마감 뒤 ~ 다음 날 장 시작 전에 만든 것)은 live/ 에 따로 남긴다. 다시 계산한 기록은 여기에 절대 쓰지 않는다
    if origin == "live":
        write_live(base, out)
    dates = reindex.write_index()
    write_prices(base, closes, listing, temp.get("index") or {})
    # 종목별 지분 추세 (공식 자료만): 외국인 지분율(KRX, 날마다) · 최대주주 지분(정기보고서) · 5% 큰손 지분 공시 — 검색 팝업용
    own = {}
    if not backfill:
        t = step("지분 추세 (외국인·최대주주·5% 큰손)")
        own["fr"] = safe("외국인 지분율 추세", lambda: long_fratio(base, quality.get("fratio_now")), errors)
        pri = [x["code"] for g in (scalp, swing, value) for x in g] + sorted(universe_all, key=lambda c: -(universe_all[c].get("cap") or 0))
        own["mh"] = safe("최대주주 지분", lambda: update_holders(base, list(dict.fromkeys(pri)), errors), errors) or {}
        own["st"] = (dart_sig or {}).get("stakes") or []
        log(f"  {time.time() - t:.0f}초")
    write_chart_shards(base, closes, logic.net_frame(flows_hist), idx["stocks"], highs, lows, values, own,
                       foreign=pd.DataFrame({d: fl["foreign"] for d, fl in flows_hist}).T.astype(float) if flows_hist else None)
    for c, m in mg_of.items():   # 검색 화면에도 '운용사가 20일 동안 산·판' 표시
        if c in idx["stocks"]:
            idx["stocks"][c]["mg"] = m
    write_latest("stocks.json", base, {**idx, "date": base, "generated_at": out["generated_at"]})
    log(f"  전체 종목 요약 {len(idx['stocks'])}개")
    log(f"\n저장 {path} ({os.path.getsize(path) // 1024}KB), 오류 {errors or '없음'}")

    t = step("성적표")
    kospi = safe("코스피 기간", lambda: sources.index_history("1001", used_days[0], base), errors)
    if kospi is not None:
        kospi.index = [d.strftime("%Y%m%d") for d in kospi.index]
    build_scorecard(base, dates, closes, opens, lows, kospi, kospi_long, reports, bench, breaks, out["generated_at"], highs, w3_state, long_prices=(long_closes, long_opens, long_breaks))
    return 0


def build_scorecard(base, dates, closes, opens, lows, kospi, kospi_long, reports, bench, breaks, generated_at, highs=None, w3_state=None, long_prices=None):
    """기록 파일 전체로 성적표(scorecard.json)를 만든다. 후보는 실제 기록(live/)이 있으면 그것을 쓴다."""
    history, regimes, backfill_dates, signal_levels, theme_recs, mover_recs = [], {}, [], {}, [], {}
    origins, full_history, versions, regime_sources = {}, [], {}, {}
    pos = {d: i for i, d in enumerate(closes.index)}
    # 장세는 그날 저장된 시장 온도 + 그날까지의 코스피로 다시 판정 (예전 기록에도 같은 규칙 적용)
    long_vals = kospi_long if kospi_long is not None else None
    long_days = [d.strftime("%Y%m%d") for d in long_vals.index] if long_vals is not None else []
    for d in dates:
        if d > base:
            continue
        with open(os.path.join(DATA, f"{d}.json"), encoding="utf-8") as f:
            rec = json.load(f)
        # 후보는 실제 기록(live/)이 있으면 그것으로 (날짜 파일은 나중에 다시 계산돼 바뀌었을 수 있음)
        live, origins[d] = load_record(d)
        if origins[d] != "live":
            live = rec
        flt = live["filter"]
        versions[d] = (live.get("record") or {}).get("strategy_ver") or (f"score_ver {flt['score_ver']}" if flt.get("score_ver") else None)
        # 기준일 이틀 뒤 이후에 계산된 기록 = 나중에 다시 계산한 날 (그날 실제로 보던 뉴스와 다를 수 있음)
        made = (rec.get("generated_at") or "")[:10].replace("-", "")
        if rec.get("backfill") or (made and (datetime.strptime(made, "%Y%m%d") - datetime.strptime(d, "%Y%m%d")).days >= 2):
            backfill_dates.append(d)
        groups = {g: flt.get(g, []) for g in ("swing", "scalp", "value")}
        # 상대강도를 저장하기 전 기록도 그날까지의 종가로 다시 잰다 (가격만 쓰므로 그날 알 수 있던 값)
        for g, items in groups.items():
            for x in items:
                if "rs" not in x and d in pos and x["code"] in closes.columns:
                    mk = bench.get(logic.mkt_of(x.get("market")))
                    i0 = pos[d]
                    x["rs"] = {"r20": logic.rel_strength(closes[x["code"]].iloc[:i0 + 1], mk[1] if mk else None,
                                                         breaks[x["code"]].iloc[:i0 + 1], 20)[0] or {}}
                # 평소 하루 변동폭(ATR14 %)도 그날까지의 가격으로 (단타 변동폭 구간별 성적용)
                if not (x.get("risk") or {}).get("atr_pct") and d in pos and highs is not None and x["code"] in highs.columns:
                    i0, c = pos[d], x["code"]
                    atr = logic.atr_wilder(highs[c].iloc[:i0 + 1], lows[c].iloc[:i0 + 1], closes[c].iloc[:i0 + 1], breaks_s=breaks[c].iloc[:i0 + 1])
                    px = closes[c].iloc[i0]
                    if atr and px == px and px > 0:
                        x["atr_pct"] = logic.r1(atr / px * 100)
        # 전체 목록은 실제 저장 순위·점수 포함, 동일 탭으로 유지해 순위 경계 중복 제거
        full = validation.pool_groups(flt)
        if full:
            full_history.append((d, full))
        # 운용사 여러 곳(2곳 이상)이 20일 동안 같이 산 종목도 같은 방식으로 성적을 본다
        picks = (live.get("managers") or {}).get("picks")
        if picks:
            groups["mgr"] = picks
        # 리포트 기록은 150일 치가 있으니, 리포트를 저장하기 전 날짜의 후보에도 그날 기준으로 다시 붙여 조건별 성적에 쓴다
        for x in (y for items in groups.values() for y in items):
            if origins[d] != "live" and x.get("reports") is None and reports:
                x["reports"] = logic.report_attention(x["code"], reports, d)
        history.append((d, groups))
        theme_recs.append((d, rec.get("themes")))
        saved_regime = (live.get("temperature") or {}).get("regime") or {}
        if saved_regime.get("key"):
            regimes[d] = saved_regime["key"]
            regime_sources[d] = "snapshot" if origins[d] == "live" else "recalc"
        elif d in long_days:
            upto = [float(v) for v in long_vals.values[:long_days.index(d) + 1]]
            rg = logic.market_regime(upto, rec.get("temperature") or {})
            if rg:
                regimes[d] = rg["key"]
                regime_sources[d] = "reconstructed"
        for m in (rec.get("replay") or {}).get("movers") or []:
            mover_recs[(m["code"], m["surge"])] = m   # 같은 급등은 여러 날 나와도 한 번 (가장 나중 기록)
        sig = (live.get("temperature") or {}).get("signals")
        if sig:
            signal_levels[d] = sig["level"]
    # 다음 날 시가에 사서 종목이 속한 시장 지수와 비교 (코스닥 종목은 코스닥 지수). bench 는 위에서 받음
    def evaluate(h, out, horizons=logic.HORIZONS, reg=None, long=False):
        c, o, b = long_prices if long and long_prices and all(v is not None for v in long_prices) else (closes, opens, breaks)
        return logic.scorecard(h, c, kospi, reg, opens=o, bench=bench or None, breaks=b,
                               origins=origins, entries_out=out, strict=True, horizons=horizons)
    entries, live_entries, full_entries, top_pool_entries = [], [], [], []
    stats, recent, _, by_regime, _ = evaluate(history, entries, reg=regimes)
    live_history = [(d, gs) for d, gs in history if origins[d] == "live"]
    snapshot_regimes = {d: rg for d, rg in regimes.items() if regime_sources.get(d) == "snapshot"}
    live_stats, _, _, live_by_regime, score_check = evaluate(live_history, live_entries, reg=snapshot_regimes)
    features = []
    for g in validation.GROUPS:
        horizon = {"scalp": 1, "swing": 5, "value": 20}[g]
        fs = logic.feature_stats(live_entries, horizon=horizon, groups=(g,),
                                 features=logic.VALUE_FEATURES if g == "value" else logic.FEATURES)
        features.extend([{**f, "who": g} for f in fs])
    # 같은 전체 기록 날짜, 서로 독립적인 두 가상 선정군으로 각각 중복 제거.
    # 전체는 상위/하위 경계를 넘는 동일 종목도 하나의 보유 구간으로 계산한다.
    research_horizons = tuple(sorted({n for ns in validation.HORIZONS.values() for n in ns}))
    evaluate(full_history, full_entries, research_horizons, long=True)
    evaluate([(d, {g: xs[:10] for g, xs in gs.items()}) for d, gs in full_history], top_pool_entries, long=True)
    stops = logic.stop_scorecard(history, closes, lows, opens=opens, bench=bench or None, index_closes=kospi, breaks=breaks, w3=w3_state, strict=True)
    extra = logic.scorecard_extra(entries)
    # 전체 후보의 상대강도/거래량 분석은 통합 중복 제거된 자료만 사용
    pooled = logic.scorecard_extra(full_entries)
    for key in ("rs", "mult", "vol"):
        extra[key] = pooled[key]
    for row in extra["rs"].values():
        if row["verdict"] != "few":
            row["verdict"] = "info"
    extra["scope"] = validation.cohort_scope(top_pool_entries, full_entries)
    extra["live_stats"] = live_stats
    extra["live_recent"] = sorted((e for e in live_entries if e.get("r1") is not None and 1 not in e.get("dup", [])), key=lambda e: e["date"], reverse=True)[:60]
    extra["live_by_regime"] = live_by_regime
    # 출처별 표는 다른 출처의 보유 구간에 가로막히지 않게 별도 계산
    extra["by_origin"] = {}
    for origin in ("live", "recalc", "unknown"):
        oe = live_entries if origin == "live" else []
        if origin != "live":
            evaluate([(d, gs) for d, gs in history if (origins.get(d) or "unknown") == origin], oe)
        extra["by_origin"][origin] = logic.scorecard_extra(oe)["by_origin"].get(origin, {})
    # 공식 확정 이후 실제 기록 + 동일 전략 버전만 검증. 종목 표본의 독립성은 보장 못함.
    period_entries = [e for e in live_entries if versions.get(e["date"]) == logic.strategy_ver()]
    extra["periods"] = logic.scorecard_extra(period_entries)["periods"]
    for row in extra["periods"].values():
        row["verdict"] = "info" if row.get("eval", {}).get("verdict") in ("better", "worse", "none") else "unconfirmed"
    extra["shadow"] = validation.compare_shadow(full_history, full_entries, origins)
    extra["validation_ver"] = 2
    extra["origins"] = {o: sum(1 for v in origins.values() if v == o) for o in ("live", "recalc", "unknown")}
    extra["versions"] = versions
    card = {"generated_at": generated_at, "base_date": base, "days": len(history), "stops": stops,
            "themes": logic.theme_scorecard(theme_recs),
            "movers": logic.mover_scorecard(list(mover_recs.values())),
            "horizons": list(logic.HORIZONS), "stats": stats, "recent": recent, "features": features,
            "by_regime": by_regime, "regimes": regimes, "regime_sources": regime_sources, "score_check": score_check,
            "method": {"entry": "다음 날 시가", "bench": "종목이 속한 시장 지수", "cost": logic.COST, "dedup": True,
                       "stop": "정리선 아래 마감 → 다음 날 시가에 팔고 끝날까지 현금", "breaks": "보유 중 가격이 끊긴 거래는 뺌"},
            "extra": extra, "origins": origins,
            "backfill_dates": backfill_dates, "signal_levels": signal_levels}
    try:
        # Actual regime groups only use the contemporaneous saved regime.
        research_regimes = {d: rg for d, rg in regimes.items() if origins.get(d) != "live" or d in snapshot_regimes}
        research, waves = exit_research.build(DATA, base, history, origins, bench=bench, regimes=research_regimes, cost=logic.COST)
        exit_research.save_json(os.path.join(DATA, "wave-events.json"), waves)
        card["exit_research"] = research
    except (OSError, ValueError, KeyError) as e:
        log(f"  매도 전략 검증 보류: {e}")
        card["exit_research_error"] = "일봉 캐시 또는 기록 부족 — 다음 수집 때 재검증"
    path = os.path.join(DATA, "scorecard.json")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(card, f, ensure_ascii=False, separators=(",", ":"), default=_json_default, allow_nan=False)
    os.replace(tmp, path)
    log(f"  기록 {len(history)}일, 통계 {json.dumps(stats, ensure_ascii=False)}")
    return card


def update_season(base, dart_days, name_to_code, errors):
    """이번 실적 시즌에 실적을 낸 회사 목록(reported.json)을 갱신한다. 처음이면 시즌 시작일부터 DART 목록을 거슬러 받는다."""
    season = logic.report_season(base)
    path = os.path.join(DATA, "reported.json")
    try:
        with open(path, encoding="utf-8") as f:
            store = json.load(f)
    except (OSError, ValueError):
        store = {}
    if not season:
        return None, store
    if store.get("season") and store["season"] > season["key"]:   # 지난 시즌 기준일을 다시 계산할 때는 건드리지 않음
        return season, {}
    store = logic.update_reported(store, season, [], name_to_code)
    days = [d for d in sources.business_days(base, 40) if season["start"] <= d <= base]
    todo = [d for d in days if d not in store["checked"] and d not in dart_days][-30:]
    for d in todo:
        dart_days[d] = safe(f"DART {d}", lambda: sources.dart_today(d), errors)
        if dart_days[d] is None:
            del dart_days[d]
    for d, items in dart_days.items():
        if items and d >= season["start"]:
            store = logic.update_reported(store, season, items, name_to_code)
            store["checked"] = sorted(set(store["checked"]) | {d})
    with open(path, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, separators=(",", ":"))
    log(f"  {season['label']} 실적 시즌: 발표 {len(store['reported'])}곳 · 예고 {len(store['notice'])}곳 (확인한 날 {len(store['checked'])}, 이번에 더 받은 날 {len(todo)})")
    return season, store


def build_replay(base, closes, values, flows_hist, listing, universe, today, reports, opens=None, highs=None, lows=None,
                 reported=None, attention=None, kospi_idx=None, dart_sig=None, breaks=None):
    """최근 급등주를 거슬러 보고(언제 어떤 신호가 먼저 있었나·우리가 언제 잡았나), 신호별로 급등을 앞섰는지 잰다."""
    net = logic.net_frame(flows_hist)
    caps = {c: v["cap"] for c, v in listing.items()}
    tab = {"swing": "스윙", "scalp": "단타", "value": "저평가"}
    cand_by_day = {base: {}}
    for g, items in today.items():
        for x in items:
            cand_by_day[base].setdefault(x["code"], []).append(tab[g])
    for n in sorted(os.listdir(DATA)):
        if n[:8].isdigit() and n.endswith(".json") and n[:8] < base and n[:8] >= closes.index[-logic.SURGE["lookback"]]:
            with open(os.path.join(DATA, n), encoding="utf-8") as f:
                flt = json.load(f).get("filter") or {}
            day = cand_by_day.setdefault(n[:8], {})
            for g in tab:
                for x in flt.get(g) or []:
                    day.setdefault(x["code"], []).append(tab[g])
    movers = []
    for c in logic.find_movers(closes, universe):
        try:
            m = logic.replay_mover(c, listing[c]["name"], closes, values, net, caps, cand_by_day, reports)
            if highs is not None and lows is not None and c in highs.columns:
                m["vol"] = logic.move_vs_atr(highs[c], lows[c], closes[c], m["surge"], breaks[c] if breaks is not None else None)
            movers.append(m)
        except Exception as e:
            log(f"  복기 {c} 실패: {type(e).__name__}: {e}")
    elig = {c for c, v in universe.items() if v["cap"] >= logic.RULES["min_cap"] and v["value"] >= logic.RULES["min_value"]}
    try:
        val = logic.signal_validation(closes, values, net, caps, elig)
    except Exception as e:
        log(f"  신호 검증 실패: {type(e).__name__}: {e}")
        val = None
    try:
        follow = logic.follow_through(closes, opens, elig, highs=highs, values=values, net=net, caps=caps) if opens is not None else None
    except Exception as e:
        log(f"  급등 뒤 흐름 실패: {type(e).__name__}: {e}")
        follow = None
    try:
        hold = logic.hold_after_surge(closes, opens, lows, elig, values=values) if opens is not None and lows is not None else None
    except Exception as e:
        log(f"  급등 뒤 보유 기록 실패: {type(e).__name__}: {e}")
        hold = None
    if follow is not None:
        follow["hold"] = hold
    try:
        markets = {c: {"KOSPI": "P", "KOSDAQ": "D"}.get(v.get("market"), "") for c, v in listing.items()}
        myths = (logic.myth_check(closes, opens, highs, lows, values, elig, reports, markets=markets, caps=caps,
                                  reported=(reported or {}).get("reported"), attention=attention, index=kospi_idx,
                                  dart_events=(dart_sig or {}).get("events"))
                 if opens is not None and highs is not None and lows is not None else None)
        if myths:
            log("  속설 검증: " + ", ".join(f"{x['title']}({x['verdict']}, {x['n']}건)" for x in myths["items"]))
    except Exception as e:
        log(f"  속설 검증 실패: {type(e).__name__}: {e}")
        myths = None
    return {"movers": movers, "validation": val, "follow": follow, "myths": myths, "rules": logic.SURGE}


def build_managers(base, days, listing, closes, errors, sectors=None, trust=None):
    """액티브 ETF마다 오늘 구성과 5·20영업일 전 구성을 비교해 운용사가 사고판 종목을 모은다 (collector/etf.py ACTIVE)."""
    windows = {"5": days[-6], "20": days[-21]} if len(days) >= 21 else {}
    known = set(listing)
    per = {w: [] for w in windows}
    etfs, fails = [], 0
    for mgr, code, name in etf.ACTIVE:
        try:
            now = sources.etf_pdf(code, base)
        except Exception as e:
            fails += 1
            log(f"  {name} 구성 실패: {type(e).__name__}")
            continue
        if not now:
            continue
        entry = {"manager": mgr, "code": code, "name": name, "n": len(now),
                 "top": [[c, n, round(w, 1)] for c, (n, _, w) in sorted(now.items(), key=lambda kv: -kv[1][2])[:10]]}
        # 운용사 실력: 이 ETF의 20·60일 등락 (KODEX 200과 비교는 아래에서)
        try:
            h = sources.etf_history(code, days[-61] if len(days) >= 61 else days[0], base)["종가"]
            entry["r20"] = logic.r1((h.iloc[-1] / h.iloc[-21] - 1) * 100) if len(h) >= 21 else None
            entry["r60"] = logic.r1((h.iloc[-1] / h.iloc[-61] - 1) * 100) if len(h) >= 61 else None
        except Exception:
            entry["r20"] = entry["r60"] = None
        for w, d in windows.items():
            try:
                before = sources.etf_pdf(code, d)
            except Exception:
                before = None
            mv = logic.holdings_diff(now, before) if before else None
            entry["moves_" + w] = mv[:20] if mv is not None else None   # None = 그때는 상장 전이거나 자료 없음
            if mv is not None:
                per[w].append({"manager": mgr, "code": code, "name": name, "moves": mv})
            time.sleep(0.15)
        etfs.append(entry)
    if etf.ACTIVE and fails > len(etf.ACTIVE) / 2:
        errors.append(f"액티브 ETF 구성: {fails}/{len(etf.ACTIVE)} 실패")
    bench = safe("KODEX 200", lambda: sources.etf_history("069500", days[-61] if len(days) >= 61 else days[0], base)["종가"], errors)
    b20 = logic.r1((bench.iloc[-1] / bench.iloc[-21] - 1) * 100) if bench is not None and len(bench) >= 21 else None
    b60 = logic.r1((bench.iloc[-1] / bench.iloc[-61] - 1) * 100) if bench is not None and len(bench) >= 61 else None
    for e in etfs:
        e["b20"], e["b60"] = b20, b60
    skill = logic.manager_skill([e for e in etfs if e.get("r20") is not None and b20 is not None])
    moves = {}
    for w in windows:
        r = logic.manager_moves(per[w], known)
        moves[w] = {"buys": r["buys"], "sells": r["sells"]}
    if "5" in moves:
        logic.enrich_manager_moves(moves["5"], None, closes, windows["5"], sectors, trust, skill)
    if "20" in moves:
        logic.enrich_manager_moves(moves["20"], moves.get("5"), closes, windows["20"], sectors, trust, skill)
    tilt = logic.sector_tilt(moves.get("20") or {}, sectors)
    for w in moves:
        moves[w] = {"buys": moves[w]["buys"][:30], "sells": moves[w]["sells"][:30]}
    # 성적표용: 20일 동안 2곳 이상이 같이 산 종목 (그날 종가·시장과 함께)
    picks = []
    for r in (moves.get("20") or {}).get("buys", []):
        if r["n"] >= 2 and r["code"] in closes.columns and r["code"] in listing:
            picks.append({"code": r["code"], "name": r["name"], "close": float(closes[r["code"]].iloc[-1]),
                          "market": listing[r["code"]]["market"], "score": r["n"]})
    return {"windows": windows, "etfs": etfs, "moves": moves, "picks": picks, "skill": skill, "tilt": tilt, "bench": {"r20": b20, "r60": b60}}


def build_themes(base, days, closes, flows_daily, flows_5d, listing, reports, regime, errors, flows_hist=None):
    """테마마다 ETF 흐름(KRX 시세)과 ETF 구성 종목의 큰손 돈 흐름으로 판정 (collector/etf.py 표)."""
    start = days[-40] if len(days) >= 40 else days[0]
    bench = {}
    for code, name in etf.BENCH:
        h = safe(f"ETF {name}", lambda: sources.etf_history(code, start, base), errors)
        if h is not None:
            bench[code] = h["종가"]
    kospi_etf = bench.get("069500")
    caps = {c: v["cap"] for c, v in listing.items()}
    out, fails, total = [], 0, 0
    heat_src = {}   # 히트맵용: 테마별 구성 종목과 대표 ETF 일별 등락
    for name, etfs in etf.THEMES:
        rows, members = [], {}
        main_ret = None
        for code, ename in etfs:
            total += 1
            tr = None
            try:
                h = sources.etf_history(code, start, base)
                tr = logic.etf_trend(h["종가"], kospi_etf)
                if tr:
                    tr["value_eok"] = round(float(h["거래대금"].iloc[-1]) / EOK)
                    if main_ret is None:
                        main_ret = h["종가"].pct_change() * 100
            except Exception as e:
                fails += 1
                log(f"  ETF {ename} 시세 실패: {type(e).__name__}")
            try:
                hold = sources.etf_holdings(code, base)
            except Exception as e:
                log(f"  ETF {ename} 구성 실패: {type(e).__name__}")
                hold = []
            for c, n, w in hold:
                members.setdefault(c, n)
            rows.append({"code": code, "name": ename, "trend": tr, "top": [[c, n, round(w, 1)] for c, n, w in hold[:10]]})
            time.sleep(0.2)
        th = logic.theme_strength(name, rows, members, caps, closes, flows_daily, flows_5d, reports, base, regime)
        if th:
            out.append(th)
            heat_src[name] = (list(members), main_ret)
    if total and fails > total / 2:
        errors.append(f"ETF 시세: {fails}/{total} 실패")
    order = {"early": 0, "strong": 1, "watch": 2, "hot": 3, "fading": 4, "weak": 5}
    out.sort(key=lambda x: (order[x["key"]], -x["flow_pct"]))
    heat = logic.theme_heat(heat_src, logic.net_frame(flows_hist or []), caps, days=20)
    return {"themes": out, "bench": {c: logic.etf_trend(sr) for c, sr in bench.items()}, "heat": heat}


def load_dart_signals():
    try:
        with open(os.path.join(DATA, "dart_signals.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {"v": 1, "checked": [], "events": []}


def update_dart_signals(base, days, errors, keep_days=150, max_detail=400):
    """OpenDART로 '사는' 공시(임원·주요주주 매수, 5% 큰손 장내매수, 자기주식 취득 결정)를 날마다 쌓는다 (dart_signals.json).
    처음엔 최근 영업일(3개월 안)까지 거슬러 받고, 회사별 상세 호출이 한도(max_detail)에 걸리면 남은 날은 다음 실행에서 이어 받음."""
    store = load_dart_signals()
    if not sources.opendart_key():
        return store
    checked = set(store.get("checked") or []) - {base}   # 기준일은 저녁 뒤에도 공시가 나오므로 다시 계산할 때 또 확인 (접수번호로 중복 제거)
    if "stakes" not in store:   # 5% 큰손 지분율을 처음 모을 때는 3개월을 다시 훑는다 (이미 받은 '사는' 공시는 접수번호로 걸러짐)
        checked = set()
    oldest = (datetime.strptime(base, "%Y%m%d") - timedelta(days=88)).strftime("%Y%m%d")
    todo = sorted(d for d in days if d >= oldest and d <= base and d not in checked)
    if not todo:
        return store
    try:
        events, calls, stopped = sources.opendart_signals(todo[0], todo[-1], max_detail=max_detail)
    except Exception as e:
        errors.append(f"OpenDART 매수 공시: {type(e).__name__}")
        log(f"  OpenDART 매수 공시 실패: {type(e).__name__}: {e}")
        return store
    done = [d for d in todo if stopped is None or d > stopped]
    seen = {x["rcept"] for x in store["events"]}
    stakes = [x for x in events if x["kind"] == "stake"]   # 5% 큰손 공식 지분율 (늘림·줄임 모두) — '사는' 공시와 따로 보관
    events = [x for x in events if x["kind"] != "stake"]
    store["events"] += [x for x in events if x["rcept"] not in seen and (stopped is None or x["date"] > stopped or x["kind"] == "buyback")]
    cut = (datetime.strptime(base, "%Y%m%d") - timedelta(days=keep_days)).strftime("%Y%m%d")
    store["events"] = sorted((x for x in store["events"] if x["date"] >= cut), key=lambda x: x["rcept"])
    old_st = {x["rcept"]: x for x in store.get("stakes") or []}
    old_st.update({x["rcept"]: x for x in stakes if x.get("code")})
    store["stakes"] = sorted((x for x in old_st.values() if x["date"] >= cut), key=lambda x: x["rcept"])
    store["checked"] = sorted(d for d in checked | set(done) if d >= cut)
    with open(os.path.join(DATA, "dart_signals.json"), "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, separators=(",", ":"))
    kinds = {k: sum(1 for x in events if x["kind"] == k) for k in ("insider", "major", "buyback")}
    log(f"  OpenDART 매수 공시 {todo[0]}~{todo[-1]}: 임원·주요주주 매수 {kinds['insider']} · 5% 큰손 장내매수 {kinds['major']} · 자사주 취득 결정 {kinds['buyback']}"
        f" (상세 {calls}번{f', {stopped} 이전은 다음에' if stopped else ''})")
    return store


def update_attention(base, search_top, keep_days=150):
    """네이버 검색 상위 100을 날마다 쌓는다 (attention.json) — '모두가 볼 때는 늦었다' 속설을 나중에 검증하려고."""
    path = os.path.join(DATA, "attention.json")
    try:
        with open(path, encoding="utf-8") as f:
            store = json.load(f)
    except (OSError, ValueError):
        store = {}
    if search_top:
        store[base] = list(search_top)
    cut = (datetime.strptime(base, "%Y%m%d") - timedelta(days=keep_days)).strftime("%Y%m%d")
    store = {d: v for d, v in sorted(store.items()) if d >= cut}
    with open(path, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, separators=(",", ":"))
    return store


def update_reports(base, errors, keep_days=150):
    """증권사 리포트 기록(reports.json)을 이어 받는다. 처음이면 150일 전부터, 그 뒤엔 마지막 기준일 사흘 전부터."""
    path = os.path.join(DATA, "reports.json")
    try:
        with open(path, encoding="utf-8") as f:
            store = json.load(f)
    except (OSError, ValueError):
        store = {}
    start = (datetime.strptime(base, "%Y%m%d") - timedelta(days=keep_days)).strftime("%Y%m%d")
    if store.get("updated") and store.get("since", "99999999") <= start:
        start = max(start, (datetime.strptime(min(store["updated"], base), "%Y%m%d") - timedelta(days=3)).strftime("%Y%m%d"))
    new = safe("증권사 리포트", lambda: sources.naver_research(start), errors)
    if new is None:
        return store
    store = logic.merge_reports(store, new, base, start, keep_days)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, separators=(",", ":"))
    return store


FIN_BATCH, FIN_WORKERS, FIN_BUDGET = 300, 4, 900


def fetch_profiles(codes):
    """네이버 기업 정보를 FIN_WORKERS개씩 동시에 받는다. 실패는 빼고, FIN_BUDGET초가 지나면 남은 건 건너뜀."""
    t0 = time.time()

    def one(code):
        if time.time() - t0 > FIN_BUDGET:
            return code, None
        try:
            p = logic.parse_profile(*sources.naver_profile(code))
            p["as_of"] = datetime.now(KST).strftime("%Y-%m-%d")
            return code, p
        except Exception:
            return code, None
        finally:
            time.sleep(0.2)

    with ThreadPoolExecutor(FIN_WORKERS) as ex:
        return {c: p for c, p in ex.map(one, codes) if p}, t0
CHART_DAYS, NET_DAYS = 60, 20


SHARDS = 16


def _shard(code):
    """코드 글자 합 % 16 (보통주 코드는 거의 0으로 끝나 끝자리로 나누면 한 파일에 몰림). site/app.js shardOf와 같아야 함."""
    return str(sum(map(ord, code)) % SHARDS)


def _clear_json(d):
    for n in os.listdir(d):
        if n.endswith(".json"):
            os.remove(os.path.join(d, n))


def write_discovery(base, daily, days, closes, values, breaks, stocks):
    """기존 장 마감 시세로 발굴 화면용 날짜별 기록을 쓴다."""
    if base not in daily:
        raise ValueError("기준일 전 종목 시세가 없음")
    # 빠진 날짜는 임의로 건너뛰지 않아야 이동평균이 실제 거래일 수와 일치한다.
    volumes = pd.DataFrame({d: daily[d]["거래량"] for d in daily}, dtype=float).T
    scan = logic.discovery_scan(closes.reindex(days), values, breaks, stocks, volumes)
    d = os.path.join(DATA, "discovery")
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, f"{base}.json"), "w", encoding="utf-8") as f:
        json.dump(scan, f, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def write_chart_shards(base, closes, net, stocks, highs=None, lows=None, values=None, own=None, foreign=None):
    """전 종목 60일 종가 + 20일 큰손 순매수(억) + 60일 매물대를 _shard로 16개 파일에 나눠 쓴다 (charts/, git 밖, 최신 기준일만)."""
    d = os.path.join(DATA, "charts")
    os.makedirs(d, exist_ok=True)
    for n in os.listdir(d):
        if not n.endswith(".json"):
            continue
        try:
            with open(os.path.join(d, n), encoding="utf-8") as f:
                if json.load(f).get("date", "") > base:
                    return
        except (OSError, ValueError):
            pass
        break
    days = list(closes.index[-CHART_DAYS:])
    ndays = list(net.index[-NET_DAYS:]) if net is not None and not net.empty else []
    _clear_json(d)
    shards = {}
    own = own or {}
    fr = own.get("fr")
    st_by = {}
    for x in own.get("st") or []:
        st_by.setdefault(x["code"], []).append([x["date"], x.get("who"), x.get("rate"), x.get("chg"), x.get("why")])
    for c in stocks:
        if c not in closes.columns:
            continue
        col = closes[c].iloc[-CHART_DAYS:]
        rec = {"c": [None if v != v else round(float(v)) for v in col]}
        if ndays and c in net.columns:
            rec["n"] = [None if v != v else round(float(v) / EOK) for v in net[c].reindex(ndays)]
            if foreign is not None and c in foreign.columns:   # 외국인만 따로 (기관 = n - nf)
                rec["nf"] = [None if v != v else round(float(v) / EOK) for v in foreign[c].reindex(ndays)]
        if highs is not None and lows is not None and values is not None and c in highs.columns and c in lows.columns and c in values.columns:
            vp = logic.volume_profile(highs[c].iloc[-CHART_DAYS:], lows[c].iloc[-CHART_DAYS:], col, values[c].iloc[-CHART_DAYS:])
            if vp:
                rec["vp"] = vp
        if fr is not None and c in fr.columns:   # 외국인 지분율(%) — 종가와 같은 날짜 칸
            f = fr[c].reindex(days)
            if f.notna().sum() >= 2:
                rec["f"] = [None if v != v else round(float(v), 2) for v in f]
        if (own.get("mh") or {}).get(c):          # 최대주주·특수관계인 지분(%) {분기: 값}
            rec["mh"] = sorted(own["mh"][c].items())
        if c in st_by:                              # 5% 큰손 지분 공시 [날짜, 보고자, 지분율, 변동, 사유]
            rec["s5"] = st_by[c][-8:]
        shards.setdefault(_shard(c), {})[c] = rec
    for k, v in shards.items():
        with open(os.path.join(d, f"{k}.json"), "w", encoding="utf-8") as f:
            json.dump({"date": base, "days": days, "net_days": ndays, "stocks": v}, f, ensure_ascii=False, separators=(",", ":"))


HIST = os.path.join(DATA, "hist")
HIST_DAYS = 260   # 200일 평균 + 최근 60일 추이


def long_history(base, closes, chg, values=None, opens=None):
    """최근 HIST_DAYS 영업일 전 종목 종가·등락률·거래대금 (data-cache 의 hist/ 에 보관). 이번 실행에서 받은 날은 그대로 쓰고,
    없는 날만 KRX에서 받는다. → (종가, 가격 끊긴 날, 거래대금) DataFrame"""
    days = sources.business_days(base, HIST_DAYS)

    def load(name):
        try:
            x = pd.read_csv(os.path.join(HIST, name), index_col=0, dtype={0: str})
            x.index = x.index.astype(str)
            return x
        except (OSError, ValueError):
            return None
    old_c, old_r, old_v = load("closes.csv.gz"), load("chg.csv.gz"), load("values.csv.gz")
    old_o = load("opens.csv.gz") if opens is not None else None
    if old_v is not None:
        old_v = old_v * 1e6   # 파일은 백만 원 단위
    have_c = set(closes.index) | (set(old_c.index) if old_c is not None else set())
    have_v = (set(values.index) if values is not None else set()) | (set(old_v.index) if old_v is not None else set())
    # 거래대금은 나중에 보태서(급등 전조) 예전 날짜엔 없음 → 종가가 있어도 거래대금이 없으면 그날을 다시 받는다 (처음 한 번만)
    missing = [d for d in days if d not in have_c or d not in have_v]
    got = sources.daily_ohlcv(missing) if missing else {}
    log(f"  보관 {0 if old_c is None else len(old_c)}일(거래대금 {0 if old_v is None else len(old_v)}일) + 이번 {len(closes)}일 + 새로 받음 {len(got)}/{len(missing)}일")

    def merge(parts):
        parts = [x for x in parts if x is not None]
        if not parts:
            return None
        x = pd.concat(parts)
        return x[~x.index.duplicated(keep="last")].sort_index()
    frame = lambda col: pd.DataFrame({d: got[d][col] for d in got}).T.astype(float) if got else None
    cl = merge([old_c, closes, frame("종가").replace(0, float("nan")) if got else None])
    rt = merge([old_r, chg, frame("등락률") if got else None])
    va = merge([old_v, values, frame("거래대금") if got else None])
    # 시가는 이번 82일과 다른 사유로 받는 시세부터 쌓는다. 기존 종가만 있는 날을 임의 진입가로 쓰지 않는다.
    op = merge([old_o, opens, frame("시가") if opens is not None and got else None])
    keep = [d for d in cl.index if d >= days[0]]
    save = sorted(set(cl.index))[-(HIST_DAYS + 40):]   # 예전 기준일 재계산도 쓸 수 있게 조금 더 남김
    os.makedirs(HIST, exist_ok=True)
    cl.loc[save].round(2).to_csv(os.path.join(HIST, "closes.csv.gz"), compression="gzip")
    if rt is not None:
        rt.loc[[d for d in save if d in rt.index]].round(2).to_csv(os.path.join(HIST, "chg.csv.gz"), compression="gzip")
    if va is not None:
        (va.loc[[d for d in save if d in va.index]] / 1e6).round(0).to_csv(os.path.join(HIST, "values.csv.gz"), compression="gzip")   # 백만 원 단위로 저장
    if op is not None:
        op.loc[[d for d in save if d in op.index]].round(2).to_csv(os.path.join(HIST, "opens.csv.gz"), compression="gzip")
    cl = cl.loc[[d for d in keep if d <= base]]
    rt = rt.reindex(cl.index) if rt is not None else None
    va = va.reindex(index=cl.index, columns=cl.columns) if va is not None else None
    result = (cl, logic.price_breaks(cl, rt), va)
    if opens is not None:
        return (*result, op.reindex(index=cl.index, columns=cl.columns).replace(0, float("nan")))
    return result


def update_morning_log(base, bench):
    path = os.path.join(DATA, "morning_log.json")
    try:
        with open(path, encoding="utf-8") as f:
            st = json.load(f)
    except (OSError, ValueError):
        return
    opens = {mk: v[0] for mk, v in bench.items()}
    closes = {mk: v[1] for mk, v in bench.items()}
    n = 0
    for d, x in st.get("days", {}).items():
        if x.get("res") or d > base:
            continue
        r = logic.morning_result(x.get("tone"), opens, closes, d)
        if r:
            x["res"] = r
            n += 1
    with open(path, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False, separators=(",", ":"))
    log(f"  아침 예측 결과 {n}일 붙임")


FR_DAYS = 60   # 외국인 지분율 추세 (화면 차트와 같은 길이)


def long_fratio(base, today):
    """전 종목 외국인 지분율(%) 최근 FR_DAYS 영업일 (KRX 공식, hist/fratio.csv.gz 에 쌓고 모자란 날만 받음)."""
    days = sources.business_days(base, FR_DAYS)
    path = os.path.join(HIST, "fratio.csv.gz")
    try:
        old = pd.read_csv(path, index_col=0, dtype={0: str})
        old.index = old.index.astype(str)
    except (OSError, ValueError):
        old = None
    got = {}
    if today is not None and len(today):
        got[base] = today
    have = set(old.index) if old is not None else set()
    for d in days:
        if d not in have and d not in got:
            try:
                got[d] = sources.foreign_ratio(d)
            except Exception as e:
                log(f"  외국인 지분율 {d} 실패: {type(e).__name__}")
    parts = ([old] if old is not None else []) + ([pd.DataFrame(got).T.astype(float)] if got else [])
    if not parts:
        return None
    fr = pd.concat(parts)
    fr = fr[~fr.index.duplicated(keep="last")].sort_index()
    fr = fr.loc[[d for d in fr.index if d >= days[0] and d <= base]] if len(fr) else fr
    os.makedirs(HIST, exist_ok=True)
    keep = sorted(set(fr.index))[-(FR_DAYS + 20):]
    fr.loc[keep].round(2).to_csv(path, compression="gzip")
    log(f"  외국인 지분율 {len(fr)}일 (새로 받음 {len(got)}일)")
    return fr


HOLDER_BUDGET = 900   # 하루 OpenDART 최대주주 조회 한도 (전체 2만 건 중, 몇 날에 나눠 채움)


def _report_periods(base, n=4):
    """기준일에 이미 지났을 최근 n개 분기(정기보고서): [(연도, 보고서코드, '2026.09'), ...] 최근 것부터."""
    y, m = int(base[:4]), int(base[4:6])
    q = (m - 1) // 3   # 지금 분기 바로 전 분기까지
    out = []
    while len(out) < n:
        if q == 0:
            y, q = y - 1, 4
        code = {1: "11013", 2: "11012", 3: "11014", 4: "11011"}[q]
        out.append((y, code, f"{y}.{q * 3:02d}"))
        q -= 1
    return out


def update_holders(base, codes, errors, budget=HOLDER_BUDGET):
    """종목별 최대주주·특수관계인 지분율(정기보고서, OpenDART 공식)을 hist/holders.json 에 쌓는다.
    codes 순서대로(후보 먼저) 아직 없는 분기만 묻고, 비었던 분기는 2주 뒤 다시 확인. 하루 budget 번까지."""
    if not sources.opendart_key():
        return {}
    path = os.path.join(HIST, "holders.json")
    try:
        with open(path, encoding="utf-8") as f:
            st = json.load(f)
    except (OSError, ValueError):
        st = {}
    st.setdefault("pts", {})
    st.setdefault("chk", {})
    cmap = st.get("corp") or {}
    if not cmap or st.get("corp_at", "") < (datetime.strptime(base, "%Y%m%d") - timedelta(days=30)).strftime("%Y%m%d"):
        try:
            cmap = sources.opendart_corp_codes()
            st["corp"], st["corp_at"] = cmap, base
        except Exception as e:
            errors.append(f"OpenDART 고유번호: {type(e).__name__}")
            if not cmap:
                return st["pts"]
    periods = _report_periods(base)
    again = (datetime.strptime(base, "%Y%m%d") - timedelta(days=14)).strftime("%Y%m%d")
    calls = 0
    for c in codes:
        cc = cmap.get(c)
        if not cc:
            continue
        pts, chk = st["pts"].setdefault(c, {}), st["chk"].setdefault(c, {})
        for y, rc, label in periods:
            if label in pts or chk.get(label, "") >= again:
                continue
            if calls >= budget:
                break
            try:
                v = sources.opendart_major_holder(cc, y, rc)
            except Exception as e:
                log(f"  최대주주 {c} {label} 실패: {type(e).__name__}")
                v = None
                if "020" in str(e):   # 한도 초과 → 오늘은 그만
                    calls = budget
                    break
            calls += 1
            chk[label] = base
            if v is not None:
                pts[label] = v
            time.sleep(0.05)
        if calls >= budget:
            break
    for k in ("pts", "chk"):
        st[k] = {c: v for c, v in st[k].items() if v}
    os.makedirs(HIST, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False, separators=(",", ":"))
    log(f"  최대주주 지분 {sum(1 for v in st['pts'].values() if v)}종목 (이번에 {calls}번 조회)")
    return st["pts"]


def load_fin_cache():
    out = {}
    d = os.path.join(DATA, "fin")
    if os.path.isdir(d):
        for n in os.listdir(d):
            try:
                with open(os.path.join(d, n), encoding="utf-8") as f:
                    out.update(json.load(f).get("stocks") or {})
            except (OSError, ValueError):
                pass
    return out


def save_fin_cache(cache, profiles, base, names=None):
    """이번에 받은 기업 정보(후보 + 돌아가며 받은 종목)를 재무 캐시에 합쳐 끝자리별로 나눠 쓴다.
    가격에 반영된 기대(exp)는 그 정보를 받은 날 PBR로 매번 다시 계산해 붙인다."""
    for c, p in profiles.items():
        if p:
            cache[c] = p
    for c, p in cache.items():
        if p:
            p["exp"] = logic.priced_expectation(p, (names or {}).get(c, ""))
    d = os.path.join(DATA, "fin")
    os.makedirs(d, exist_ok=True)
    _clear_json(d)
    shards = {}
    for c, p in cache.items():
        shards.setdefault(_shard(c), {})[c] = p
    for k, v in shards.items():
        with open(os.path.join(d, f"{k}.json"), "w", encoding="utf-8") as f:
            json.dump({"date": base, "stocks": v}, f, ensure_ascii=False, separators=(",", ":"))
    log(f"  재무 캐시 저장 {len(cache)}개")


LIVE = os.path.join(DATA, "live")


def write_live(base, out):
    """실제 기록 보관: 그날 화면에 나간 후보(무거운 기사·기업 정보는 뺌)와 전체 최소 기록, 출처·버전·자료 시점."""
    flt = out["filter"]
    slim = lambda items: [{**{k: v for k, v in x.items() if k not in ("profile", "reports")},
                           **({"reports": {k: v for k, v in x["reports"].items() if k != "detail"}} if x.get("reports") else {})}
                          for x in items]
    rec = {"base_date": base, "generated_at": out["generated_at"], "record": out["record"],
           "filter": {**{g: slim(flt[g]) for g in ("scalp", "swing", "value")},
                      **{f"{g}_total": flt[f"{g}_total"] for g in ("scalp", "swing", "value")},
                      "pools": flt["pools"], "score_ver": flt["score_ver"]},
           "managers": {"picks": (out.get("managers") or {}).get("picks")},
           "temperature": {"regime": (out.get("temperature") or {}).get("regime"),
                           "signals": (out.get("temperature") or {}).get("signals")}}
    os.makedirs(LIVE, exist_ok=True)
    path = os.path.join(LIVE, f"{base}.json")
    # 최초 실제 기록만 보존. 재실행/나중 계산으로 당시 후보를 바꾸지 않는다.
    # 예외 한 번: 확정 전 종가로 만든 저녁 기록 → 다음 장이 열리기 전 확정 종가 기록 (저녁 것은 live/prelim/ 에 남김)
    final = lambda r: ((r.get("record") or {}).get("data_asof") or {}).get("price_final")
    if final(rec) and os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            before = json.load(f)
        if final(before) is False:
            os.makedirs(os.path.join(LIVE, "prelim"), exist_ok=True)
            os.replace(path, os.path.join(LIVE, "prelim", f"{base}.json"))
            log(f"  {base} 확정 종가 기록으로 바꿈 (저녁 기록은 live/prelim/)")
    payload = json.dumps(rec, ensure_ascii=False, separators=(",", ":"), default=_json_default)
    try:
        with open(path, "x", encoding="utf-8") as f:
            f.write(payload)
    except FileExistsError:
        log(f"  {base} 최초 실제 기록 보존")


def load_record(d):
    """기준일 d의 기록: 실제 기록(live/)이 있으면 그것, 없으면 날짜 파일. → (기록, 출처)."""
    lp = os.path.join(LIVE, f"{d}.json")
    path = lp if os.path.exists(lp) else os.path.join(DATA, f"{d}.json")
    with open(path, encoding="utf-8") as f:
        rec = json.load(f)
    return rec, ("live" if path == lp else logic.classify_record(rec, d))


def kr_macro(base, errors):
    """한국 기준금리·국고채 3년·CPI 상승률 (한국은행 ECOS). 키가 없으면 조용히 건너뛴다."""
    if not os.environ.get("ECOS_API_KEY"):
        return {}
    iso_b = f"{base[:4]}-{base[4:6]}-{base[6:]}"
    d0 = (datetime.strptime(base, "%Y%m%d") - timedelta(days=1100)).strftime("%Y%m%d")
    out = {}
    for key, stat, cyc, item, kind, lag, _name in logic.MACRO_KR:
        # 월별은 1년 전 대비를 3년치 그리려면 4년 넘게 필요
        start, end = (d0, base) if cyc == "D" else (f"{int(base[:4]) - 5}01", base[:6])
        rows = safe(f"한국 지표 {stat}", lambda: sources.ecos(stat, cyc, start, end, item), errors)
        m = logic.macro_series(rows, kind, lag, iso_b)
        if m:
            out[key] = m
    return out


def us_events(base, errors):
    """미국 CPI·고용·PCE 발표일(FRED 달력)과 FOMC(연준 달력) → 한국 시각 일정.
    못 받은 종류는 바로 전 기록 파일의 일정을 그대로 쓴다 (일정은 미리 공개돼 잘 안 바뀜)."""
    y = int(base[:4])
    rel = {}
    for kind, rid in (("cpi", 10), ("jobs", 50), ("pce", 54)):
        ds = []
        for yy in (y, y + 1):
            ds += safe(f"발표일 {kind} {yy}", lambda: sources.fred_release_dates(rid, yy), errors) or []
        if ds:
            rel[kind] = ds
    fomc = safe("FOMC 일정", sources.fomc_meetings, errors) or []
    ev = logic.us_events(rel, fomc, f"{base[:4]}-{base[4:6]}-{base[6:]}")
    got = set(rel) | ({"fomc"} if fomc else set())
    if got != {"cpi", "jobs", "pce", "fomc"}:
        prev = sorted(n[:8] for n in os.listdir(DATA) if n[:8].isdigit() and n.endswith(".json") and n[:8] < base)
        if prev:
            with open(os.path.join(DATA, f"{prev[-1]}.json"), encoding="utf-8") as f:
                old = json.load(f).get("temperature", {}).get("us_events") or []
            ev = sorted(ev + [e for e in old if e["kind"] not in got], key=lambda e: e["at"])
    return ev


def build_changes(base, used_days, groups_now, pools, idx, closes, breaks, top=10):
    """어제(바로 전 기록) 대비 후보 변화와 우리 기록상 처음 걸린 날. 오늘 후보에 x['track']을 붙이고 탭별 요약을 돌려준다."""
    names = sorted(n[:8] for n in os.listdir(DATA) if n[:8].isdigit() and n.endswith(".json") and n[:8] < base)
    records = []
    for d in names:
        try:
            records.append((d, load_record(d)[0].get("filter") or {}))
        except (OSError, ValueError):
            continue
    pos = {d: i for i, d in enumerate(closes.index)}

    def since(code, fs, now):
        """처음 걸린 날 종가 → 지금 종가. 그 사이 가격이 끊겼거나(권리락·분할) 확인할 시세가 없으면 추적 불가."""
        if not fs or fs["date"] >= base or not fs.get("price") or now is None:
            return fs
        if fs["date"] not in pos or code not in breaks.columns:
            return {**fs, "why": "그날 시세가 받아 둔 기간 밖이라 확인 불가"}
        if bool(breaks[code].iloc[pos[fs["date"]] + 1:].fillna(False).any()):
            return {**fs, "why": "그 사이 가격이 끊김 (권리락·분할 등)"}
        return {**fs, "chg": logic.r1((now / fs["price"] - 1) * 100)}

    out = {"basis": f"우리가 가진 기록 {len(records)}일 중"}
    if not records:
        for g, items in groups_now.items():
            for x in items[:top]:
                x["track"] = {"st": "unknown", "rank": items.index(x) + 1}
            out[g] = {"prev_date": None, "dropped": []}
        return out
    prev_d, prev_f = records[-1]
    gap = len(used_days) >= 2 and prev_d != used_days[-2]
    for g, items in groups_now.items():
        prev_pool = (prev_f.get("pools") or {}).get(g) if "pools" in prev_f else None
        dropped = logic.candidate_changes(g, items, prev_f.get(g) or [], prev_pool, pools[g], idx["stocks"], idx["labels"], top)
        for x in items[:top]:
            x["track"]["first"] = since(x["code"], logic.first_seen(x["code"], g, records), float(x["close"]))
        for y in dropped:
            now = (idx["stocks"].get(y["code"]) or {}).get("c")
            y["first"] = since(y["code"], logic.first_seen(y["code"], g, records), now)
        out[g] = {"prev_date": prev_d, "gap": gap, "dropped": dropped,
                  "counts": {"new": sum(1 for x in items[:top] if x["track"]["st"] == "new"),
                             "kept": sum(1 for x in items[:top] if x["track"]["st"] == "kept"), "dropped": len(dropped)}}
    return out


def write_latest(name, base, obj):
    """가장 최근 기준일 것만 남기는 파일 (예전 기준일을 다시 계산할 때는 덮어쓰지 않음)."""
    path = os.path.join(DATA, name)
    try:
        with open(path, encoding="utf-8") as f:
            if json.load(f).get("date", "") > base:
                return
    except (OSError, ValueError):
        pass
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"), default=_json_default)


def write_prices(base, closes, listing, index):
    """관심 종목 성적용: 가장 최근 기준일의 전 종목 종가 (예전 기준일을 다시 계산할 때는 덮어쓰지 않음)."""
    path = os.path.join(DATA, "prices.json")
    try:
        with open(path, encoding="utf-8") as f:
            if json.load(f).get("date", "") > base:
                return
    except (OSError, ValueError):
        pass
    last = closes.iloc[-1]
    px = {c: int(v) for c, v in last.items() if c in listing and v == v and v > 0}
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"date": base, "close": px, "index": {k: v.get("close") for k, v in index.items()}},
                  f, ensure_ascii=False, separators=(",", ":"))


def past_scores(base):
    """기준일 전 기록 파일들의 탭별 후보 점수 (파일엔 탭마다 상위 10개만 남아 있음)."""
    out = {}
    for n in os.listdir(DATA):
        if not (n[:8].isdigit() and n.endswith(".json") and n[:8] < base):
            continue
        with open(os.path.join(DATA, n), encoding="utf-8") as f:
            flt = json.load(f).get("filter", {})
        for g in ("scalp", "swing", "value"):
            full = (flt.get("all_scores") or {}).get(g)
            if full is not None and flt.get("score_ver", 1) >= {"value": 2, "scalp": 3}.get(g, 1):
                out.setdefault(g, []).extend(full)
            else:  # 예전 파일: 상위 10개만, 저평가·단타는 지금 공식으로 다시 계산
                out.setdefault(g, []).extend(v for v in (logic.rescore(g, x) for x in flt.get(g) or []) if v is not None)
    return out


def _json_default(o):
    if hasattr(o, "item"):
        return o.item()
    raise TypeError(type(o))


if __name__ == "__main__":
    sys.exit(main(sys.argv))
