"""금융투자협회 FreeSIS가 GitHub Actions(해외)에서 막혀(2026-11-27~) 신용잔고를 네이버에서 받기 시험.

네이버 증시자금 동향 화면(/market/stock/kr/deposit)이 부르는 JSON:
https://stock.naver.com/api/domestic/market/trendDeposit — bizdate, creditLoan(억 원?), customerDeposit …
쪽 넘기기·한 번에 몇 개까지·1년 넘게 거슬러 갈 수 있는지 확인.
"""
import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      "Referer": "https://stock.naver.com/market/stock/kr/deposit"}
U = "https://stock.naver.com/api/domestic/market/trendDeposit"

r = requests.get(U, headers=UA, timeout=20).json()
print("키:", [k for k in r if k != "content"], {k: r[k] for k in r if k != "content"})
for q in [{"pageSize": 100, "page": 1}, {"pageSize": 100, "page": 2}, {"pageSize": 100, "page": 0},
          {"size": 100, "page": 1}, {"pageSize": 500, "page": 1}]:
    j = requests.get(U, headers=UA, params=q, timeout=20).json()
    c = j.get("content") or []
    print(q, len(c), c[0]["bizdate"] if c else None, c[-1]["bizdate"] if c else None,
          {k: j[k] for k in j if k != "content"})
for p in (3, 4, 5, 6):
    c = requests.get(U, headers=UA, params={"pageSize": 100, "page": p}, timeout=20).json().get("content") or []
    print("page", p, len(c), c[0]["bizdate"] if c else None, c[-1]["bizdate"] if c else None)
