"""반대매매(위탁매매 미수금·반대매매 금액) 대신 받을 곳 찾기 — 금융투자협회 FreeSIS가 해외(GitHub Actions)에서 막힘(2026-11-27~).

시도한 곳 (다시 하지 않음):
- 2026-11-30 FreeSIS https·http, www.kofia.or.kr → 해외 접속 시간 초과
- 2026-11-30 네이버 증시자금 동향 stock.naver.com/api/domestic/market/trendDeposit → 신용잔고·예탁금만, 반대매매 없음 (신용잔고 대신 받기로 씀)
- 2026-11-30 공공데이터포털 검색 → 반대매매 일별 API 못 찾음
- 2026-12-02 웹 검색 → 반대매매 일별 공개처는 협회 '증시자금추이'뿐으로 보임
이번(2026-12-02): 네이버 새 화면 스크립트에 있는 /api/domestic/market/* 주소 전부 훑기 (반대매매·미수금 들어 있는 게 있나)
"""
import re

import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      "Referer": "https://stock.naver.com/market/stock/kr/deposit"}
paths = set()
for page in ["https://stock.naver.com/market/stock/kr/deposit", "https://stock.naver.com/market/stock/kr"]:
    t = requests.get(page, headers=UA, timeout=20).text
    for s in re.findall(r'<script[^>]+src="([^"]+)"', t):
        u = s if s.startswith("http") else "https://stock.naver.com" + s
        try:
            js = requests.get(u, headers=UA, timeout=20).text
        except Exception:
            continue
        paths |= set(re.findall(r"/api/domestic/market/[A-Za-z0-9/]+", js))
print("주소", len(paths))
for p in sorted(paths):
    try:
        r = requests.get("https://stock.naver.com" + p, headers=UA, timeout=20)
        body = r.text[:300].replace("\n", " ")
        hit = any(k in r.text for k in ("forced", "Forced", "unpaid", "Unpaid", "misu", "liquidat", "oppositeTrade", "반대매매", "미수"))
        print(p, r.status_code, "★" if hit else "", body[:200])
    except Exception as e:
        print(p, "실패", type(e).__name__)
