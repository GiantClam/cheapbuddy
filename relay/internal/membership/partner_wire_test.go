package membership

import (
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

// Optional sibling checkout. Exercise the actual Gateway serializer, event
// planner and HTTP client against the Go routes and PostgreSQL, replacing
// only the upstream adapter and routing the synthetic HTTPS origin locally.
func TestPartnerGatewayWire(t *testing.T) {
	root := os.Getenv("ONESAGENT_TEST_WORKTREE")
	if root == "" {
		t.Skip("set ONESAGENT_TEST_WORKTREE to an Onesagent checkout")
	}
	x := partnerSetup(t)
	x.s.cfg.Partners[0].PaidTermBasis = "activation"
	x.s.native = paidProvider{x.f}
	local := httptest.NewServer(x.s)
	defer local.Close()
	script := `
import assert from "node:assert/strict";
import {createPartnerClient,planMembershipEvent} from "./apps/chat-gateway/src/cheapbuddy-partner.js";
const [origin,epoch,token,base] = process.argv.slice(1);
const partner=createPartnerClient({
 env:{AGENT_RUNTIME_CHEAPBUDDY_PARTNER_URL:"https://fixture.invalid",AGENT_RUNTIME_CHEAPBUDDY_PARTNER_TOKEN:token},
 config:{runtimeEnvironment:"production"},
 fetchImpl:async (url,opts)=>{
  const res=await fetch(origin+new URL(url).pathname,opts);
  if (!res.ok) throw Error("Rejected "+new URL(url).pathname+" "+res.status);
  return res;
 }
});
const accountId="cb_pilot_01";
const intent=partner.registration(accountId);
const proof="user-consent";
await partner.register(intent,null,id=>{intent.requestId=id},accountId);
assert.ok(intent.requestId);
const id=await partner.register(intent,proof,undefined,accountId);
await partner.groups(id);
const now=Date.parse(epoch);
const free=planMembershipEvent(id,[],null,now);
assert.equal(await partner.subscription(id,free.body),"pending");
assert.equal(await partner.subscription(id,free.body,proof,{wallet:Number(base)+2,subscription:Number(base)+1}),"applied");
const start=now-92500;
const row={product_key:"membership.pro",invoice_id:"i1",order_id:"o1",period_start:new Date(start).toISOString(),
 period_end:new Date(start+30*86400000).toISOString(),auto_renew:true,suspended:false};
const paid=planMembershipEvent(id,[row],{active:free,target:free},now);
let receipt;
assert.equal(await partner.subscription(id,paid.body,undefined,undefined,value=>{receipt=value}),"applied");
assert.equal(Date.parse(receipt.nativeStartsAt),now);
assert.equal(Date.parse(receipt.nativeExpiresAt),now+30*86400000);
assert.equal(paid.body.expires_at,row.period_end);
const active={...paid,...receipt};
const cancel=planMembershipEvent(id,[{...row,auto_renew:false}],{active,target:paid},now);
let dispatch;
assert.equal(await partner.subscription(id,cancel.body,undefined,undefined,value=>{dispatch=value}),"scheduled");
assert.equal(Date.parse(dispatch.scheduledFor),Date.parse(receipt.nativeExpiresAt));
const refund=planMembershipEvent(id,[{...row,suspended:true,full_refund:true}],{active,target:cancel,status:"scheduled",...dispatch},now);
assert.equal(await partner.subscription(id,refund.body),"applied");
const end=planMembershipEvent(id,[],{active:refund,target:refund},now,true);
assert.equal(await partner.subscription(id,end.body,proof),"disabled");
`
	cmd := exec.CommandContext(t.Context(), "node", "--input-type=module", "-e", script, local.URL, x.f.now.Format(time.RFC3339), testToken, strconv.FormatInt(x.f.user, 10))
	cmd.Dir = filepath.Clean(root)
	// Never pass a workstation or database credential to the client fixture.
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "SystemRoot=" + os.Getenv("SystemRoot")}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("gateway wire %v: %.600s", err, out)
	}
}
