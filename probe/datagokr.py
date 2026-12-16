"""공공데이터포털 '금융위원회_금융투자협회종합통계정보'(15094809): 증시자금추이(반대매매·미수금)·신용공여잔고추이 주소와 항목.

2026-12-16 확인: 증시자금추이 응답에 brkTrdUcolMny(위탁매매 미수금)·brkTrdUcolMnyVsOppsTrdAmt(반대매매)·ucolMnyVsOppsTrdRlImpt(비중 %).
이용허락 제한 없음·무료. 서비스 키(공공데이터포털 활용 신청) 필요.
"""
import json
import re

import requests

UA = {"User-Agent": "Mozilla/5.0"}
t = requests.get("https://www.data.go.kr/data/15094809/openapi.do", headers=UA, timeout=30).text
print("주소 후보:", sorted(set(re.findall(r"https?://apis\.data\.go\.kr/[A-Za-z0-9_/]+", t)))[:20])
print("오퍼레이션 후보:", sorted(set(re.findall(r'"/(get[A-Za-z0-9_]+)"', t)))[:30])
for m in re.finditer(r'"(/get[A-Za-z0-9_]+)"\s*:', t):
    print(" path", m.group(1))
# 응답 항목 이름(증시자금·신용공여 관련)
for k in re.findall(r'"([a-zA-Z0-9]+)":\{"type":"[a-z]+","description":"([^"]+)"', t):
    if any(w in k[1] for w in ("반대매매", "미수금", "신용", "융자", "예탁금", "기준일자", "코스피", "코스닥", "유가증권")):
        print(" 항목", k)
