// Run separately in Bun, using the built Studio server's tsconfig and no network.
import {afterAll, beforeEach, expect, mock, test} from 'bun:test'
import {mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'

const root=mkdtempSync(resolve('.local/queue-'))
const cwd=join(root,'fari-project-'+randomUUID())
mkdirSync(join(cwd,'assets/chat'),{recursive:true})
afterAll(()=>rmSync(root,{recursive:true,force:true}))
const owner={id:randomUUID(),role:'user'}
let signedIn=true
let visible=true
beforeEach(()=>{signedIn=true; visible=true})
process.env.TOONFLOW_SHARED_INSTANCE_ID='queue-check'

// Only identity, project registry and unrelated integrations are simulated.
mock.module('@/utils/multiTenant/context',()=>({currentIdentity:()=>signedIn ? owner : undefined}))
mock.module('@/utils/workspace',()=>({getAccountStorageDirectory:async()=>visible ? root : join(root,'other'),resolveWorkspace:async()=>cwd}))
mock.module('@/routes/workspaces/fariStudioModes',()=>({studioProjectIdForDirectory:()=> 'local-project'}))
mock.module('@/utils/conf',()=>({default:{}}))
mock.module('@/utils/ffmpeg',()=>({getStatus:()=>({})}))
mock.module('@/lib/i18n',()=>({t:String.raw,translateMessage:String,translateError:String}))

const {pinQueueFiles,verifyQueueFiles}=await import('../../.local/runtime/apps/server/src/utils/workspace/studioQueueFiles')
const {prepareQueueDelivery,verifyInlineQueueFile,checkQueueLimits}=await import('../../.local/runtime/apps/server/src/utils/workspace/studioQueueBatch')
const MiB=1024*1024
function add(name:string,mimeType:string,content:string|Buffer){
  const path='assets/chat/'+randomUUID()+'.'+name.split('.').pop()
  writeFileSync(join(cwd,path),content)
  return {name,path,mimeType}
}

test('four real files totaling 32 MiB pin and verify; one more byte or a fifth file fails',async()=>{
  const buf=Buffer.alloc(8*MiB,97)
  const four=Array.from({length:4},(_,n)=>add('entry'+n+'.csv','text/csv',buf))
  const pins=await pinQueueFiles(cwd,four)
  expect(pins).toHaveLength(4)
  await verifyQueueFiles(cwd,pins)
  await assert.rejects(pinQueueFiles(cwd,[...four,add('fifth.txt','text/plain','x')]),{status:400})
  await assert.rejects(pinQueueFiles(cwd,[four[0],four[0]]),{status:400})
  const image=Buffer.alloc(8*MiB+1)
  Buffer.from('89504e470d0a1a0a','hex').copy(image)
  const overflow=add('image.png','image/png',image)
  await pinQueueFiles(cwd,[overflow])
  await assert.rejects(pinQueueFiles(cwd,[...four.slice(0,3),overflow]),{status:400})
})

test('failed ownership check, same-size replacement and deletion prevent delivery',async()=>{
  const document=add('notes.txt','text/plain','sample')
  const files=await pinQueueFiles(cwd,[document])
  const batch={files,documents:[document]}
  expect((await prepareQueueDelivery(cwd,batch,'message')).attachments).toHaveLength(1)
  signedIn=false
  await assert.rejects(prepareQueueDelivery(cwd,batch,'message'),{status:403})
  signedIn=true
  visible=false
  await assert.rejects(prepareQueueDelivery(cwd,batch,'message'),{status:403})
  visible=true
  writeFileSync(join(cwd,document.path),'change')
  await assert.rejects(prepareQueueDelivery(cwd,batch,'message'),{status:409})
  unlinkSync(join(cwd,document.path))
  await assert.rejects(prepareQueueDelivery(cwd,batch,'message'),{status:409})
  const url=(s:string)=>'data:text/plain;base64,'+Buffer.from(s).toString('base64')
  verifyInlineQueueFile(files[0],url('sample'))
  assert.throws(()=>verifyInlineQueueFile(files[0],url('change')),{status:409})
})

test('invalid headers, mismatched MIME, empty and oversized files do not become text-only admissions',async()=>{
  const invalid=[
    add('photo.png','image/png','plain bytes'),add('notes.pdf','application/pdf','invalid pdf'),
    add('data.csv','text/plain','1,2'),add('empty.txt','text/plain',''),
    add('long.txt','text/plain',Buffer.alloc(400001)),add('long.csv','text/csv',Buffer.alloc(8*MiB+1))
  ]
  for(const file of invalid)await assert.rejects(pinQueueFiles(cwd,[file]),{status:400})
  const pins=await pinQueueFiles(cwd,[add('allowed.txt','text/plain',Buffer.alloc(400000,97))])
  expect(pins[0].size).toBe(400000)
  const pdf={...pins[0],size:5*MiB,mimeType:'application/pdf'}
  checkQueueLimits([pdf],true,'http://127.0.0.1')
  assert.throws(()=>checkQueueLimits([{...pdf,size:pdf.size+1}],true,'http://127.0.0.1'),{status:400})
})
