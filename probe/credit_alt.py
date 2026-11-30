"""금융투자협회 FreeSIS가 GitHub Actions(해외)에서 막혀(2026-11-27~) 대신 쓸 곳 시험.

네이버 증시자금 동향(새 화면 /market/stock/kr/deposit)은 자바스크립트로
/api/domestic/market/trendDeposit 을 불러 표를 채운다 → 그 주소를 직접 불러 본다.
"""
import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36",
      "Referer": "https://finance.naver.com/market/stock/kr/deposit"}

for host in ["https://finance.naver.com", "https://stock.naver.com", "https://m.stock.naver.com",
             "https://api.stock.naver.com"]:
    for q in ["", "?page=1&pageSize=20"]:
        u = f"{host}/api/domestic/market/trendDeposit{q}"
        try:
            r = requests.get(u, headers=UA, timeout=20)
            print(u, r.status_code, r.headers.get("content-type"), r.text[:700].replace("\n", " "))
        except Exception as e:
            print(u, "실패", type(e).__name__)
