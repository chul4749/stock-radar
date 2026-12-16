"""공공데이터포털 '금융위원회_금융투자협회종합통계정보'(15094809)에 반대매매·미수금·신용공여가 있나 — 상세 화면 글자에서 찾기."""
import re

import requests

UA = {"User-Agent": "Mozilla/5.0"}
for u in ["https://www.data.go.kr/data/15094809/openapi.do?format=md",
          "https://www.data.go.kr/data/15094809/openapi.do"]:
    try:
        t = requests.get(u, headers=UA, timeout=30).text
    except Exception as e:
        print(u, "실패", type(e).__name__)
        continue
    print("\n==", u, len(t))
    txt = re.sub(r"<[^>]+>", " ", t)
    txt = re.sub(r"\s+", " ", txt)
    for k in ("반대매매", "미수금", "신용공여", "예탁금", "증시자금", "get", "apis.data.go.kr", "이용허락"):
        for m in list(re.finditer(k, txt))[:6]:
            print(f" [{k}]", txt[max(0, m.start() - 80):m.start() + 120])
