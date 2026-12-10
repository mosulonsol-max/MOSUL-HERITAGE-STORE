import json, urllib.request, concurrent.futures, sys
from pathlib import Path
e=json.loads((Path(sys.argv[1]) / 'evidence' / 'devnet-invoice-live.json').read_text())
opts=[e['successfulTransaction'],{'encoding':'jsonParsed','commitment':'finalized','maxSupportedTransactionVersion':0}]
def verify(url):
 ans={}
 for method,params in [('getGenesisHash',[]),('getTransaction',opts)]:
  wire=json.dumps(dict(jsonrpc='2.0',id=1,method=method,params=params)).encode()
  r=urllib.request.Request(url,data=wire,headers={'Content-Type':'application/json'})
  with urllib.request.urlopen(r,timeout=15) as resp:
   d=json.load(resp);ans[method]=d.get('result')
 return url,ans
urls=['https://api.devnet.solana.com','https://solana-devnet.api.onfinality.io/public']
evidence=[]
with concurrent.futures.ThreadPoolExecutor() as pool:
 for f in concurrent.futures.as_completed({pool.submit(verify,u) for u in urls}):
  try:
   u,d=f.result(); tx=d['getTransaction']; print(u,d['getGenesisHash'],tx and tx['slot'])
   if d['getGenesisHash']=='EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG' and tx and tx['meta']['err'] is None and tx['transaction']['signatures'][0]==e['successfulTransaction']:
    evidence.append(dict(url=u,**d))
  except Exception as error: print(type(error).__name__,error)
assert len(evidence) == 2, 'Require two independent Devnet sources'
assert len({(r['getTransaction']['slot'], r['getTransaction']['blockTime']) for r in evidence})==1
Path(sys.argv[2]).write_text(json.dumps(evidence))
