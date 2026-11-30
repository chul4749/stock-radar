"""네이버 trendDeposit 쪽 넘기기 변수 이름 찾기 (page는 무시됨, pageSize는 200까지)."""
import re

import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      "Referer": "https://stock.naver.com/market/stock/kr/deposit"}
U = "https://stock.naver.com/api/domestic/market/trendDeposit"
for k in ("pageNumber", "pageNo", "offset", "startIdx", "page"):
    for v in (1, 2, 200):
        try:
            j = requests.get(U, headers=UA, params={"pageSize": 200, k: v}, timeout=20).json()
            c = j.get("content") or []
            print(k, v, len(c), c[0]["bizdate"] if c else j.get("message", "")[:120], c[-1]["bizdate"] if c else "")
        except Exception as e:
            print(k, v, "실패", type(e).__name__)
t = requests.get("https://stock.naver.com/market/stock/kr/deposit", headers=UA, timeout=20).text
for s in re.findall(r'<script[^>]+src="([^"]+)"', t):
    u = s if s.startswith("http") else "https://stock.naver.com" + s
    try:
        js = requests.get(u, headers=UA, timeout=20).text
    except Exception:
        continue
    for m in re.finditer(r"trendDeposit\?", js):
        print("JS:", js[max(0, m.start() - 500):m.start() + 100].replace("\n", " "))
