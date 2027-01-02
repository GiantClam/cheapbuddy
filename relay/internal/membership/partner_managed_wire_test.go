package membership

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"
)

func TestManagedPartnerGatewayWire(t *testing.T) {
	root := os.Getenv("ONESAGENT_TEST_WORKTREE")
	if root == "" {
		t.Skip("set ONESAGENT_TEST_WORKTREE to an Onesagent checkout containing managed enrollment")
	}
	x := partnerSetup(t)
	x.s.cfg.Partners[0].ManagedKeys = true
	x.s.cfg.ManagedKeysToken = "synthetic-signer-token"
	native := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == fmt.Sprintf("/api/v1/admin/users/%d", x.f.user) {
			var account string
			err := x.s.cfg.Pool.QueryRow(r.Context(), `SELECT id FROM cheapbuddy_integration.partner_bindings
WHERE environment=$1 AND partner='onesagent' AND external_id=$2`, x.s.cfg.Environment, pilotOne).Scan(&account)
			if err != nil {
				w.WriteHeader(503)
				return
			}
			data := map[string]any{"id": x.f.user, "notes": "cb-" + account, "status": "active", "role": "user"}
			_ = json.NewEncoder(w).Encode(map[string]any{"code": 0, "data": data})
			return
		}
		var op managedKeyOperation
		if r.URL.Path != "/v1/managed-partner-key" || r.Method != http.MethodPut ||
			r.Header.Get("Authorization") != "Bearer synthetic-signer-token" ||
			json.NewDecoder(r.Body).Decode(&op) != nil || op.UserID != x.f.user || !managedKeyFormat.MatchString(op.Candidate) {
			w.WriteHeader(400)
			return
		}
		id := x.key1
		if op.Purpose == "wallet" && op.GroupID == 4 {
			id = x.key2
		} else if op.Purpose != "subscription" || op.GroupID != 101 {
			w.WriteHeader(400)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]int64{"key_id": id})
	}))
	defer native.Close()
	x.s.cfg.Sub2APIURL, x.s.cfg.ManagedKeysURL = native.URL, native.URL
	x.s.client = native.Client()
	local := httptest.NewServer(x.s)
	defer local.Close()
	const script = `
import assert from "node:assert/strict";
import {createCheapBuddyMembershipAuthorization} from "./apps/chat-gateway/src/cheapbuddy-membership-authorization.js";
const [origin, epoch, token, keyStart] = process.argv.slice(1);
Date.now = () => Date.parse(epoch);
const accountId = "cb_pilot_01";
const tables = new Map();
const id = (collection, key) => collection + "/" + key;
const repository = {
  async readRecord(collection, key) { return tables.get(id(collection, key)) || null; },
  async writeRecord(collection, key, value) { tables.set(id(collection, key), structuredClone(value)); },
  async listRecords(collection) { return [...tables].filter(([key])=>key.startsWith(collection+"/")).map(([,v])=>v); },
  async withAuthTransaction(fn) { return fn(this); }
};
await repository.writeRecord("auth-accounts", accountId, {
  id: accountId, status: "verified", normalizedEmail: "cb-managed-wire@example.test", verifiedAt: epoch
});
const service = createCheapBuddyMembershipAuthorization({
 repository, billingMode:null, config:{runtimeEnvironment:"production", authWebOrigin:"https://app.example.test"},
 env:{
   AGENT_RUNTIME_CHEAPBUDDY_PARTNER_URL:"https://partner.example.test",
   AGENT_RUNTIME_CHEAPBUDDY_PARTNER_TOKEN:token,
   AGENT_RUNTIME_CHEAPBUDDY_PARTNER_AUTO_CREATE:"true",
   AGENT_RUNTIME_CHEAPBUDDY_PARTNER_MANAGED_KEYS:"true",
   AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_OAUTH_ISSUER:"https://console.example.test",
   AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_MCP_URL:"https://console.example.test/api/v1/mcp",
   AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_OAUTH_CLIENT_ID:"fixture-client",
   AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_OAUTH_REDIRECT_URI:"https://gateway.example.test/v1/cheapbuddy/membership/callback",
   AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_FREE_GROUP_ID:"101",
   AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_STANDARD_GROUP_ID:"102",
   AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_PRO_GROUP_ID:"103",
   AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_ENCRYPTION_SECRET:"fixture-key-custody-secret-not-for-production",
 },
 fetchImpl:async (url,opts)=>{
   const dst=new URL(url);
   if (dst.hostname !== "partner.example.test") throw Error("Unexpected OAuth or model request " + dst.pathname);
   return fetch(origin+dst.pathname,opts);
 }
});
assert.equal(service.enabled,true);
assert.equal(await service.registerVerified(accountId),true);
const binding=await service.getBinding(accountId);
assert.ok(binding);
assert.equal((await repository.readRecord("cheapbuddy-membership-bindings",accountId)).sync.status,"applied");
const sub=await service.readMembershipKey({accountId,...binding,groupId:101});
const wallet=await service.readMembershipKey({accountId,...binding,groupId:4});
assert.equal(sub.keyId,Number(keyStart));
assert.equal(wallet.keyId,Number(keyStart)+1);
assert.match(sub.apiKey,/^cbk_[A-Za-z0-9_-]{43}$/);
assert.notEqual(sub.apiKey,wallet.apiKey);
assert.equal((await repository.readRecord("cheapbuddy-membership-bindings",accountId)).delegation,undefined);
assert.equal(JSON.stringify([...tables.values()]).includes("cbk_"),false);
`
	cmd := exec.Command("node", "--input-type=module", "-e", script, local.URL, x.f.now.Format(time.RFC3339Nano), x.token, fmt.Sprint(x.key1))
	cmd.Dir, _ = filepath.Abs(root)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("managed onboarding wire failed: %v\n%s", err, out)
	}
}
