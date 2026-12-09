"""반대매매(위탁매매 미수금·반대매매 금액) 대신 받을 곳 찾기 — 금융투자협회 FreeSIS가 해외(GitHub Actions)에서 막힘(2026-11-27~).

시도한 곳 (다시 하지 않음):
- 2026-11-30 FreeSIS https·http, www.kofia.or.kr → 해외 접속 시간 초과
- 2026-11-30 네이버 증시자금 동향 stock.naver.com/api/domestic/market/trendDeposit → 신용잔고·예탁금만, 반대매매 없음 (신용잔고 대신 받기로 씀)
- 2026-11-30 공공데이터포털 검색 → 반대매매 일별 API 못 찾음
- 2026-12-02 웹 검색 → 반대매매 일별 공개처는 협회 '증시자금추이'뿐으로 보임
- 2026-12-02 네이버 시장 API 4개(ipo·stock/default·trendDeposit·chart) → 반대매매 없음
이번(2026-12-09): 다음 금융·한경 데이터센터·KRX 정보데이터시스템 화면과 스크립트에서 반대매매·미수금 단서 찾기
"""
import re

import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"}
KEYS = ("반대매매", "미수금", "liquidat", "unpaidAmount", "forcedSale", "misu", "Misu")
PAGES = {
    "다음": ["https://finance.daum.net/", "https://finance.daum.net/domestic/investors"],
    "한경": ["https://datacenter.hankyung.com/", "https://markets.hankyung.com/"],
    "KRX": ["https://data.krx.co.kr/contents/MDC/MAIN/main/index.cmd"],
}
for site, pages in PAGES.items():
    for page in pages:
        try:
            r = requests.get(page, headers={**UA, "Referer": page}, timeout=20)
        except Exception as e:
            print(site, page, "실패", type(e).__name__)
            continue
        t = r.text
        print(site, page, r.status_code, len(t), [k for k in KEYS if k in t])
        srcs = re.findall(r'<script[^>]+src="([^"]+)"', t)[:40]
        for s in srcs:
            u = s if s.startswith("http") else requests.compat.urljoin(page, s)
            try:
                js = requests.get(u, headers={**UA, "Referer": page}, timeout=20).text
            except Exception:
                continue
            hit = [k for k in KEYS if k in js]
            if hit:
                print("  JS", u[:120], hit)
                for k in hit[:2]:
                    i = js.find(k)
                    print("    ", js[max(0, i - 200):i + 150].replace("\n", " ")[:350])
