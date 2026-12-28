"""Server-side AQIC client. Opt-in only; never expose bridge credentials to UI."""
import json
import os
import re
from urllib.request import Request, build_opener, HTTPRedirectHandler

ENDPOINT = "https://vmi3856622.contaboserver.net/portfolio-chat/ask"
SCOPES = {"ALL", "STAMP", "HERITAGE", "TELORITH"}

class AQICUnavailable(RuntimeError):
    pass

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def ask_aqic(question, project="ALL", *, opener=None):
    if not isinstance(question, str) or not question.strip() or len(question) > 600 or project not in SCOPES:
        raise ValueError("invalid AQIC request")
    token = os.environ.get("AQIC_BRIDGE_TOKEN", "")
    if not re.fullmatch(r"[0-9a-f]{64}", token):
        raise AQICUnavailable("AQIC credential not configured")
    payload = json.dumps({"question":question,"project":project},ensure_ascii=False).encode()
    if len(payload)>2048:
        raise ValueError("AQIC request exceeds byte limit")
    request = Request(ENDPOINT, data=payload, headers={"Content-Type":"application/json","Authorization":"Bearer "+token}, method="POST")
    try:
        with (opener or build_opener(NoRedirect())).open(request, timeout=12) as response:
            raw=response.read(131073)
            if len(raw)>131072: raise ValueError("response limit")
            data=json.loads(raw)
        if not isinstance(data,dict) or not isinstance(data.get("answer"),str) or not data["answer"].strip():
            raise ValueError("invalid response")
        if data.get("actionExecuted") is not False or not isinstance(data.get("evidence"),dict):
            raise ValueError("unverified response")
        return {"answer":data["answer"][:4000],"advisory":True,"actionExecuted":False,"evidence":data["evidence"]}
    except (OSError,ValueError,KeyError,TypeError) as exc:
        raise AQICUnavailable("AQIC gateway unavailable") from None
