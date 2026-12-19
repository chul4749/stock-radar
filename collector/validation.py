"""실거래 기록과 실험용 점수 검증. 후보 선정 규칙이나 화면 순위는 변경하지 않는다."""
from collections import defaultdict
import math

from . import logic

GROUPS = ("scalp", "swing", "value")
HORIZONS = {"scalp": (1, 3, 5), "swing": (5, 10, 20), "value": (20, 60, 120)}
SHADOW_VERSION = "shadow-v1"
# 이 날짜 이전은 공식 설계에 참고한 기록: 검증 기간으로 간주하지 않는다.
SHADOW_SINCE = "20261215"


def _num(v):
    return isinstance(v, (int, float)) and math.isfinite(v)


def _clip(v):
    return min(1, max(0, v))


def shadow_score(group, r):
    """저장된 당시 재료만 쓰는 가설. 결측은 0으로 대체하지 않음."""
    k = r.get("k") or {}
    rs = r.get("rs20")
    if group == "scalp":
        if not all(_num(k.get(a)) for a in ("mult", "chg", "nr")) or not all(_num(v) and v > 0 for v in (r.get("atr"), r.get("p"))) or not _num(rs):
            return None
        # 기존 단타 점수 + 당일 상승폭/평소 변동폭 + 시장 대비 힘
        old, _ = logic.score_from_inputs(group, k)
        move_atr = k["chg"] / (r["atr"] / r["p"] * 100)
        risk = _clip(1 - max(0, move_atr - 2) / 3)
        return round(0.5 * old + 30 * risk + 20 * _clip((rs + 10) / 30), 2)
    if group == "swing":
        if not all(_num(k.get(a)) for a in ("ratio", "pos", "streak", "rise5")) or not _num(rs):
            return None
        # 거액 순매수의 무제한 가산 방지 및 단기 과열 완화
        return round(40 * _clip(k["ratio"] / 0.4) + 20 * _clip((k["pos"] + k["streak"]) / 10)
                     + 25 * _clip((rs + 10) / 30) + 15 * _clip(1 - max(0, k["rise5"] - 5) / 15), 2)
    if group == "value":
        if not all(_num(k.get(a)) for a in ("pbr_r", "per", "eps_r")) or not _num(r.get("wake4")):
            return None
        # 낙폭은 싸다는 증거로 두 번 사용하지 않는다. 가치와 주목 신호를 분리.
        value = 100 * (0.25 * _clip((0.8 - k["pbr_r"]) / 0.5)
                       + 0.40 * _clip((15 - k["per"]) / 10)
                       + 0.35 * _clip((k["eps_r"] - 0.8) / 0.7))
        timing = 25 * r["wake4"]
        return round(0.7 * value + 0.3 * timing, 2)
    return None


def complete_pool(flt, g):
    """전체 목록과 표시 순위가 맞는 경우만 사용. 빈 목록도 정상."""
    pools = flt.get("pools") or {}
    rows = pools.get(g)
    top = flt.get(g) or []
    if not isinstance(rows, list) or flt.get(g + "_total") != len(rows):
        return None
    if any(not isinstance(r, dict) or not r.get("c") for r in rows):
        return None
    if len({r["c"] for r in rows}) != len(rows) or [r.get("r") for r in rows] != list(range(1, len(rows) + 1)):
        return None
    if [r["c"] for r in rows[:10]] != [x["code"] for x in top]:
        return None
    return rows


def pool_groups(flt):
    """저장 순위/점수 보존. 전체와 상위만 추출할 수 있도록 동일 자료로 구성."""
    groups = {}
    for g in GROUPS:
        rows = complete_pool(flt, g)
        if rows is None:
            continue
        groups[g] = [{"code": r["c"], "name": r.get("n", r["c"]), "close": r["p"], "market": r.get("m"),
                      "r": r["r"], "score": r.get("s"), "mul": r.get("mul"),
                      "rs": {"r20": {"diff": r.get("rs20")}},
                      "atr_pct": r["atr"] / r["p"] * 100 if _num(r.get("atr")) and r.get("p") else None,
                      "shadow_ver": r.get("shadow_ver"),
                      "shadow": r.get("shadow") if r.get("shadow_ver") == SHADOW_VERSION else None,
                      "experimental": shadow_score(g, r)} for r in rows]
    return groups


def cohort_scope(top_entries, all_entries, horizon=5):
    """같은 날짜의 상위와 전체를 각각 통합 중복 제거한 기록으로 비교."""
    key = f"x{horizon}"
    def gather(entries):
        out = defaultdict(list)
        for e in entries:
            if e.get(key) is not None and horizon not in e.get("dup", []):
                out[e["group"]].append(e)
        return out
    top, many = gather(top_entries), gather(all_entries)
    return {g: {"top": logic.summarize_returns([e[key] for e in top[g]], [e[key] for e in top[g]]),
                "all": logic.summarize_returns([e[key] for e in es], [e[key] for e in es]),
                "days": len({e["date"] for e in es}), "verdict": "info" if len(es) >= logic.MIN_N and len(top[g]) >= logic.MIN_N else "few"}
            for g, es in many.items()}


def live_summary(entries, horizons):
    """실제 기록 전용 집계. 이 함수에는 live만 따로 중복 제거한 기록을 전달한다."""
    out = {}
    for g in (*GROUPS, "mgr"):
        for h in horizons:
            rs = [e for e in entries if e["group"] == g and e.get(f"r{h}") is not None and h not in e.get("dup", [])]
            if rs:
                out.setdefault(g, {})[str(h)] = logic.summarize_returns([e[f"r{h}"] for e in rs],
                    [e[f"x{h}"] for e in rs if e.get(f"x{h}") is not None])
    return out


def compare_shadow(full_history, entries, origins):
    """일별 동일 후보군 순위 실험. 미래 수익이 없는 종목을 보고 순위를 다시 정하지 않는다.
    일별 동일 비중 상위 10개, 양쪽 모두 수익 확인 가능한 날짜만. 보유기간 겹침 허용(거래 성적 아님).
    """
    lookup = {(e["date"], e["group"], e["code"]): e for e in entries}
    sums = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    counts = defaultdict(lambda: defaultdict(lambda: {"eligible": 0, "scored": 0, "days": 0}))
    for d, groups in full_history:
        for g, xs in groups.items():
            if not xs:
                continue
            prospective = d >= SHADOW_SINCE and origins.get(d) == "live" and all(x.get("shadow_ver") == SHADOW_VERSION for x in xs)
            phase = "forward" if prospective else "exploratory"
            c = counts[g][phase]
            c["eligible"] += len(xs)
            scored = [x for x in xs if _num(x.get("score")) and _num(x.get("shadow") if prospective else x.get("experimental"))]
            c["scored"] += len(scored)
            # 불완전한 후보군은 순위 비교에서 제외
            if len(scored) != len(xs) or len(xs) < 2:
                continue
            c["days"] += 1
            # 10개 이하인 날에도 두 순위가 달라질 수 있도록 상위 절반(최대 10) 비교
            n = min(10, max(1, len(xs) // 2))
            old = sorted(scored, key=lambda x: x["r"])[:n]
            new = sorted(scored, key=lambda x: (-(x["shadow"] if prospective else x["experimental"]), x["r"]))[:n]
            for h in HORIZONS[g]:
                key = f"x{h}"
                def values(items):
                    return [lookup.get((d, g, x["code"]), {}).get(key) for x in items]
                a, b = values(old), values(new)
                if any(not _num(v) for v in a + b):
                    continue
                sums[g][phase][str(h)].append((sum(a) / n, sum(b) / n))
    out = {}
    for g, phases in counts.items():
        for phase, c in phases.items():
            rows = {}
            for h, pairs in sums[g][phase].items():
                a, b = zip(*pairs)
                rows[h] = {"days": len(pairs), "old": logic.r1(sum(a) / len(a)), "new": logic.r1(sum(b) / len(b)),
                           "gap": logic.r1(sum(y - x for x, y in pairs) / len(pairs))}
            out.setdefault(g, {})[phase] = {**c, "horizons": rows}
    return {"version": SHADOW_VERSION, "since": SHADOW_SINCE, "groups": out}
