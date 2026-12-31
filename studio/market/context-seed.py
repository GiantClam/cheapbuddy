"""Build a private test binary. The overlay adds comparable local Fari ledger
rows only, without changing source components or code in the serving app."""
import json,os,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[2]
out=root/'test-results/context/ops/build'
runtime=root/'.local/market/runtime/cmd/cheapbuddy-market'
overlay={}
for file,anchor,insert in [
 ('market_test.go','l.newPolicy()',r'''
   seedReferenceHold(l,l.ids[buyer],"00000000-0000-4000-8000-000000000001","sample-model",140000,70000,"settled")
   seedReferenceHold(l,l.ids[buyer],"00000000-0000-4000-8000-000000000002","sample-model",150000,nil,"reserved")
   seedReferenceHold(l,l.ids[buyer],"00000000-0000-4000-8000-000000000003","sample-model",200000,0,"released")
 '''),
 ('lifecycle_test.go','invoke("refunded")',r'''
   raw, readErr := os.ReadFile(filepath.Join(dir,"settled.json"))
   must(t,readErr)
   var media struct{ RequestID string; Amount float64; Actual float64 }
   must(t,json.Unmarshal(raw,&media))
   check(t, media.Amount>0 && media.Actual>0 && media.RequestID!="", "incomplete fixture")
   seedReferenceHold(l,l.ids[1],media.RequestID,"gpt-image-2.5",int64(media.Amount*1e6+0.5),int64(media.Actual*1e6+0.5),"settled")
 ''')]:
    current=runtime/file
    s=current.read_text()
    assert s.count(anchor)==1
    copy=out/file
    s=s.replace(anchor,insert+anchor)
    if file=='market_test.go':
        s+='''
// Reserve one synthetic unit to satisfy the isolated hold constraint.
// Production billing, rates and balances are not involved.
func seedReferenceHold(l *lab, uid uint64, request,model string, hold int64, actual any, state string){
  var finalized any
  charged:=0
  if state!="reserved"{finalized=time.Now()}
  if state=="settled"{charged=1}
  must(l.t,l.db.Exec("INSERT INTO studio_credit_holds(request_id,user_id,proof_hash,request_hash,currency,cost_micros,actual_cost_micros,tariff,reserved_credits,charged_credits,status,model_id,model_label,modality,provider_id,studio_mode,duration_ms,created_at,finalized_at) VALUES (?,?,'local','local','USD',?,?, '{}'::jsonb, 1,? ,?,?,?,'image','local-fixture','chat',150,?,?)",request,uid,hold,actual,charged,state,model,model,time.Now(),finalized).Error)
}
'''
    copy.write_text(s)
    overlay[str(current)]=str(copy)
(out/'overlay.json').write_text(json.dumps({'Replace':overlay}))
subprocess.run(['go','test','-overlay='+str(out/'overlay.json'),'-c','-o',str(out/'context-test'),'.'],cwd=runtime,env=dict(os.environ,GOPROXY='off',GOSUMDB='off'),check=True)
