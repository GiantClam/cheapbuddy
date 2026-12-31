import assert from 'node:assert/strict'
import {createHash, randomUUID} from 'node:crypto'
import {mkdirSync, writeFileSync} from 'node:fs'
import test from 'node:test'
import {documentFormats, textFormats, getReadableFileMimeType, getReadableFileExtension,
  readableFileAccept, decodeTextFile} from '../../.local/runtime/apps/server/src/lib/documentFormats.ts'
import {studioAttachmentGallery} from '../../.local/runtime/apps/web/src/components/fariStudio/studioAttachmentGallery.ts'
import {queueFileProblem, queueTextMatches, restoreQueueFiles} from '../../.local/runtime/apps/web/src/components/fariStudio/studioQueueAttachments.ts'
import {readStudioQueueFiles, studioHeldQueue} from '../../.local/runtime/apps/server/src/utils/workspace/studioQueueJournal.ts'

const dir='test-results/entry/boundaries'
const bytes=Buffer.from('松林记录')
const sha256=createHash('sha256').update(bytes).digest('hex')
const upload=(size, mimeType='image/png', ext='png')=>({
  name:'fixture.'+ext, path:'assets/chat/'+randomUUID()+'.'+ext, size, mimeType, sha256
})

test('all upstream document and text extensions resolve consistently in the picker and server',()=>{
  const report=[]
  for (const [kind, table] of [['document',documentFormats],['text',textFormats]]) {
    for (const [ext,mime] of Object.entries(table)) {
      const name='sample.'+ext.toUpperCase()
      assert.ok(readableFileAccept.split(',').includes('.'+ext), ext)
      assert.equal(getReadableFileMimeType(name),mime,name)
      assert.equal(getReadableFileExtension(name),ext,name)
      report.push({kind,ext,mime,classification:true})
    }
  }
  assert.equal(Object.keys(documentFormats).length,21)
  for (const name of ['README','CHANGELOG','LICENSE','Dockerfile','Makefile','.gitignore','.editorconfig']) {
    assert.match(getReadableFileMimeType(name),/^text\//)
  }
  assert.equal(getReadableFileMimeType('sample.unknown','application/octet-stream'),undefined)
  mkdirSync(dir,{recursive:true})
  writeFileSync(dir+'/formats.json',JSON.stringify(report,null,2)+'\n')
  console.log('Picker and MIME registry:',Object.keys(documentFormats).length,'documents,',Object.keys(textFormats).length,'text extensions')
})

test('strict UTF-8 and UTF-16 with BOM, reject broken and binary bytes',()=>{
  for (const input of [bytes, Buffer.from('\ufeff松林记录','utf16le'), Buffer.from('\ufeff松林记录','utf16le').swap16()]) {
    assert.equal(decodeTextFile(input),'松林记录')
  }
  for (const input of [Buffer.from([0x61,0,0x62]),Buffer.from([0xe9,0x80]),Buffer.from([0xff,0xfe,0xc1])]) {
    assert.throws(()=>decodeTextFile(input))
  }
})

test('gallery preserves missing image slots and resets numbering on the next message',()=>{
  const images=[upload(5),upload(5,'text/plain','txt'),upload(5),upload(5)]
  const result=studioAttachmentGallery(images,f=>f===images[2] ? undefined : f.name)
  assert.deepEqual(result.slots,[{number:1,index:0},undefined,{number:2,index:-1},{number:3,index:1}])
  assert.equal(studioAttachmentGallery([images[3]],()=>undefined).slots[0].number,1)
})

test('editor and journal agree at 4 or 5 files, 32 MiB, 8 MiB documents and 400000 byte text boundaries',()=>{
  const MiB=1024*1024
  const four=Array.from({length:4},()=>upload(8*MiB))
  const cases=[
    [four,true],[[...four.slice(1),upload(8*MiB+1)],false],
    [Array.from({length:5},()=>upload(1)),false],
    [[upload(32*MiB)],true],[[upload(32*MiB+1)],false],[[upload(0)],false],
    [[upload(8*MiB,'application/pdf','pdf')],true],[[upload(8*MiB+1,'application/pdf','pdf')],false],
    [[upload(400000,'text/plain','txt')],true],[[upload(400001,'text/plain','txt')],false],
  ]
  for(const [files,expected] of cases){
    assert.equal(Boolean(readStudioQueueFiles(files)),expected)
    assert.equal(!queueFileProblem(restoreQueueFiles(files),zh=>zh),expected)
  }
})

test('restored pins reject changed bytes, queued model is stable across later picker changes',async()=>{
  const file=upload(bytes.length,'text/plain','txt')
  const model={providerId:'local',modelId:'prior',label:'Original',auto:false}
  const previous=structuredClone(model)
  const data={id:randomUUID(),requestId:randomUUID(),runId:randomUUID(),mode:'followUp',content:'待处理',files:[file],model}
  const journal=structuredClone([{type:'custom',id:randomUUID(),parentId:null,customType:'fariStudioQueued',data}])
  model.modelId='different'
  const [held]=studioHeldQueue(journal)
  assert.deepEqual(held.model,previous)
  const [restored]=restoreQueueFiles(held.files)
  assert(await queueTextMatches(restored,Uint8Array.from(bytes).buffer))
  assert(!await queueTextMatches(restored,Uint8Array.from(bytes).reverse().buffer))
  assert(!await queueTextMatches(restored,Uint8Array.from(bytes.slice(1)).buffer))
})
