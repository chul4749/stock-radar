"""실제 운영 조회 없이 보조 API/최신성·결측·키 보호를 검증."""
from datetime import date, timedelta
from unittest.mock import Mock
import requests
import pytest
from collector import kofia_public as k, logic

BASE = "20261221"
START = (date(2026, 12, 21)-timedelta(days=400)).strftime("%Y%m%d")
# 월요일 기준, 마지막 날은 금요일. 휴장일도 의도적으로 제거.
days = []
d = date(2025, 11, 16)
while d <= date(2026, 12, 21):
    if d.weekday() < 5 and d not in (date(2026, 12, 15), date(2026, 12, 16)):
        days.append(d.strftime("%Y%m%d"))
    d += timedelta(days=1)
CAL = days[-253:]
EXP = CAL[:-1]

def rows():
    return [{"TMPV1": day, "TMPV5": 917089.822786, "TMPV6": 6827.945187, "TMPV7": .8}
            for day in EXP]

def select(p, f, allow=True, cal=CAL):
    err = []
    result = k.select_forced(BASE, cal, primary=p, fallback=f, allow_public=allow, errors=err)
    return result, err

def test_primary_healthy_never_uses_fallback():
    f=Mock(side_effect=AssertionError)
    (result,src),err=select(lambda:rows(),f)
    assert src=="kofia" and result[-1]["TMPV1"]=="20261218" and not err
    f.assert_not_called()

def test_primary_failure_fallback_and_compatibility():
    p=Mock(side_effect=requests.ConnectTimeout("do not log URL"))
    data=rows()
    (result,src),err=select(p,lambda:data)
    assert src=="data_go_kr" and len(result)==252 and len(err)==1
    assert logic.credit_summary([],result)==logic.credit_summary([],data)
    assert logic.credit_summary([],result)["forced"]["value"]==68.3

def test_primary_stale_calls_fallback():
    (result,src),err=select(lambda:rows()[:-1],rows)
    assert src=="data_go_kr" and result[-1]["TMPV1"]=="20261218"
    assert "latest_session_missing" in err[0]

def test_both_stale_omitted():
    (result,src),err=select(lambda:[],lambda:rows()[:-1])
    assert result is None and src is None and len(err)==2

def test_historical_backfill_does_not_query_public():
    f=Mock(return_value=rows())
    (result,src),err=select(lambda:[],f,False)
    assert result is None and src is None
    f.assert_not_called()

def test_inadequate_calendar_never_queries():
    p,f=Mock(),Mock()
    (result,src),err=select(p,f,cal=CAL[1:])
    assert (result,src)==(None,None) and "calendar_incomplete" in err[0]
    p.assert_not_called(); f.assert_not_called()

@pytest.mark.parametrize("damage",["gap","duplicate","null","nan","inf","negative","unexpected"])
def test_bad_data_rejected(damage):
    data=rows()
    if damage=="gap": data.pop(10)
    elif damage=="duplicate": data.append(dict(data[10]))
    elif damage=="unexpected": data.append(dict(data[10],TMPV1="20261215"))
    else: data[10]["TMPV6"]={"null":None,"nan":"NaN","inf":"Infinity","negative":-1}[damage]
    with pytest.raises(k.DataError):
        k.validate_funds(data,EXP,BASE)

def test_true_zero_and_same_day_excluded():
    data=rows()
    data[-1].update(TMPV5=0,TMPV6=0,TMPV7=0)
    data.append({"TMPV1":BASE,"TMPV6":9999999})
    assert k.validate_funds(data,EXP,BASE)[-1]["TMPV6"]==0

def resp(items,total,code="00",status=200):
    r=Mock(status_code=status)
    r.json.return_value={"response":{"header":{"resultCode":code},"body":{"totalCount":total,"items":{"item":items}}}}
    return r

def raw(day,forced="6827945187",unpaid="917089822786",ratio="0.8"):
    return {"basDt":day,k.FIELDS[0]:unpaid,k.FIELDS[1]:forced,k.FIELDS[2]:ratio}

def query(session,sleep=lambda _:None):
    return k.fetch_funds(START,BASE,session=session,key="dummy-secret",sleep=sleep)

def test_paginated_units_and_order():
    data=[raw(d) for d in reversed(EXP)]
    s=Mock()
    s.get.side_effect=[resp(data[:100],252),resp(data[100:200],252),resp(data[200:],252)]
    out=query(s)
    assert len(out)==252 and out[-1]["TMPV1"]=="20261218"
    assert out[-1]["TMPV6"]==pytest.approx(6827.945187)
    assert out[-1]["TMPV5"]==pytest.approx(917089.822786) and out[-1]["TMPV7"]==.8
    assert [c.kwargs["params"]["pageNo"] for c in s.get.call_args_list]==[1,2,3]
    assert all(c.kwargs["allow_redirects"] is False for c in s.get.call_args_list)

def test_empty_api_response():
    s=Mock();s.get.return_value=resp([],0)
    assert query(s)==[]

@pytest.mark.parametrize("change",["mismatch","duplicate","missing","out_of_range"])
def test_bad_api_response(change):
    a=raw(EXP[0]);b=raw(EXP[1])
    if change=="mismatch": pages=[resp([a],2),resp([b],3)]
    elif change=="duplicate": pages=[resp([a,a],2)]
    elif change=="missing": pages=[resp([raw(EXP[0],forced=None)],1)]
    else: pages=[resp([raw("20240101")],1)]
    s=Mock();s.get.side_effect=pages
    with pytest.raises(k.DataError):query(s)

def test_retry_transient_and_secret_safe(capsys):
    s=Mock()
    s.get.side_effect=[requests.ConnectTimeout("https://example/?serviceKey=dummy-secret"),resp([raw(EXP[-1])],1)]
    assert query(s)[0]["TMPV1"]=="20261218" and s.get.call_count==2
    s.get.side_effect=requests.ConnectTimeout("https://example/?serviceKey=dummy-secret")
    with pytest.raises(k.DataError) as e:query(s)
    assert "dummy-secret" not in str(e.value) and "dummy-secret" not in capsys.readouterr().out

def test_redirect_rejected_without_follow():
    s=Mock();s.get.return_value=resp([],0,status=302)
    with pytest.raises(k.DataError,match="http_rejected"):query(s)
    assert s.get.call_count==1

def test_missing_key_never_calls_api(monkeypatch):
    monkeypatch.delenv("DATA_GO_KR_API_KEY",raising=False)
    s=Mock()
    with pytest.raises(k.DataError,match="missing_api_key"):k.fetch_funds(START,BASE,session=s)
    s.get.assert_not_called()
