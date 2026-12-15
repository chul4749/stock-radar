"""EWY 하루 −14% (2026-12-15) 진짜인지 확인: 야후 일봉·배당/분할 이벤트·장중 1시간봉, 그리고 EUR/KRW·EUR/USD."""
import requests

UA = {"User-Agent": "Mozilla/5.0"}
for sym, rng, itv in [("EWY", "1mo", "1d"), ("EWY", "5d", "60m"), ("EURUSD=X", "5d", "1d"), ("EURKRW=X", "5d", "1d"), ("KRW=X", "5d", "1d")]:
    r = requests.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}",
                     params={"range": rng, "interval": itv, "events": "div,split"}, headers=UA, timeout=20).json()
    res = r["chart"]["result"][0]
    q = res["indicators"]["quote"][0]
    print(f"\n== {sym} {itv}", res.get("events"))
    for t, c, v in list(zip(res["timestamp"], q["close"], q.get("volume") or []))[-12:]:
        print(" ", t, c, v)
