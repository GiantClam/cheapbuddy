// Keep the original conformance run intact. In the target contract a
// progress-only message must offer read tools but never a filesystem writer.
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {strict as assert} from 'node:assert'
const root=resolve(import.meta.dirname,'../..')
const original=readFileSync(resolve(root,'studio/fari/services/web/toonflow/dedicated-smoke.mjs'),'utf8')
const previous='assert.ok(status[0].tools.some(tool => tool.function?.name === "write"));'
const expected='assert.ok(status[0].tools.length>0 && !status[0].tools.some(tool => tool.function?.name === "write"));'
assert.equal(original.split(previous).length,2)
const originalFilm=readFileSync(resolve(root,'studio/fari/services/web/toonflow/studio-film-run.smoke.mjs'),'utf8')
const line="assert.ok(statusCalls[0].tools.some(t=>t.function?.name==='write'));"
assert.equal(originalFilm.split(line).length,2)
const folder=resolve(root,'.local/adapter')
writeFileSync(resolve(folder,'cb-film.mjs'),originalFilm.replace(line,"assert.ok(!statusCalls[0].tools.some(t=>t.function?.name==='write'));"))
const review=readFileSync(resolve(root,'studio/fari/services/web/toonflow/studio-proposal-review.smoke.mjs'),'utf8')
writeFileSync(resolve(folder,'cb-review.mjs'),review.replace('./studio-film-run.smoke.mjs','./cb-film.mjs'))
writeFileSync(resolve(folder,'cb-test-target.mjs'),original.replace(previous,expected).replace('./studio-proposal-review.smoke.mjs','./cb-review.mjs'))
