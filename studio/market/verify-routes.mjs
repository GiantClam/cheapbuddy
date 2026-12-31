// Exercise the original Express market endpoints without booting any external
// providers. Only the actor, telemetry and outer session/graph hosts are supplied.
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
const work=process.env.MARKET_BUILD;
const server=join(work,'../runtime/apps/server/src');
import {patchAcceptance} from "./acceptance.mjs";
const raw=readFileSync(join(server,'routes/workspaces/fariStudioModes.ts'),'utf8');
const runtime=readFileSync(join(server,'agent/runtime/index.ts'),'utf8');
const {agentSource:agent,routeSource:source}=patchAcceptance(runtime,raw);
function between(text,first,last) {
  const start=text.indexOf(first),end=text.indexOf(last,start+first.length);
  if(start<0||end<0)throw Error('Missing pinned block '+first);
  return text.slice(start,end);
}
const routes=between(source,'const personalId = z.string()','router.post("/personalSkills/canvasDraft"');
const deliver=between(agent,'let userMessageId = history.getBranch()','    session.agent.subscribe(async event =>');
const driver=readFileSync(new URL('./route-fixture.ts',import.meta.url),'utf8');
const dest=join(work,'route-test-'+randomUUID()+'.ts');
try {
  writeFileSync(dest,driver.replace('/* upstream endpoints */',()=>routes).replace('/* upstream message event */',()=>deliver));
  await import(dest);
} finally { unlinkSync(dest); }
