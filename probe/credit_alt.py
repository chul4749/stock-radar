"""금융투자협회 FreeSIS가 GitHub Actions(해외)에서 막힐 때 대신 쓸 곳 시험.

1) FreeSIS http(80) — https만 막혔는지
2) 네이버 증시자금 동향(sise_deposit): 고객예탁금·신용잔고 표
"""
import re

import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"}

for url in ["http://freesis.kofia.or.kr/", "https://www.kofia.or.kr/"]:
    try:
        r = requests.get(url, headers=UA, timeout=20)
        print(url, r.status_code, len(r.text))
    except Exception as e:
        print(url, "실패", type(e).__name__)

url = "https://finance.naver.com/sise/sise_deposit.naver"
try:
    r = requests.get(url, headers=UA, timeout=20)
    r.encoding = r.apparent_encoding
    print("\n네이버", r.status_code, len(r.text))
    t = r.text
    for th in re.findall(r"<th[^>]*>(.*?)</th>", t, re.S)[:30]:
        print(" 머리:", re.sub(r"<[^>]+>|\s+", " ", th).strip())
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S)
    n = 0
    for tr in rows:
        cells = [re.sub(r"<[^>]+>|\s+", " ", c).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
        if cells and re.match(r"\d", cells[0]):
            print(" 행:", cells)
            n += 1
            if n >= 5:
                break
except Exception as e:
    print("네이버 실패", type(e).__name__, e)

# 날짜 칸 주변 원문
m = re.search(r"\d{2}\.\d{2}\.\d{2}", t)
print("\n날짜 위치:", m and m.group(0))
if m:
    print(t[m.start() - 300:m.start() + 900])
i = t.find("채권형펀드")
print("\n표 머리 뒤 원문:")
print(re.sub(r"\s+", " ", t[i:i + 3000]))
for m in re.finditer(r"(?i)(iframe[^>]+src=\"[^\"]+\"|\.naver\?[^\"' ]+|\.nhn\?[^\"' ]+)", t):
    print(" 단서:", m.group(0)[:200])

# 새 네이버 화면은 자바스크립트로 표를 채움 → 스크립트에서 API 주소 찾기
srcs = re.findall(r'<script[^>]+src="([^"]+)"', t)
print("\n스크립트", len(srcs))
seen = set()
for s in srcs:
    u = s if s.startswith("http") else "https://finance.naver.com" + s if s.startswith("/") else s
    try:
        js = requests.get(u, headers=UA, timeout=20).text
    except Exception:
        continue
    for m in re.finditer(r"[\"'`]([^\"'`]{0,80}(?:deposit|Deposit|credit|Credit)[^\"'`]{0,80})[\"'`]", js):
        v = m.group(1)
        if v not in seen and ("/" in v or "api" in v.lower()):
            seen.add(v)
            print(" 단서:", v)
for u in ["https://m.stock.naver.com/front-api/marketIndex/deposit",
          "https://api.stock.naver.com/marketindex/deposit",
          "https://m.stock.naver.com/api/sise/deposit"]:
    try:
        r = requests.get(u, headers=UA, timeout=20)
        print(u, r.status_code, r.text[:300])
    except Exception as e:
        print(u, "실패", type(e).__name__)
