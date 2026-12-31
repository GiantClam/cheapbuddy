// Local-only raw /v1/media test contract. Retain a scoped digest, never
// serve a public URL, never persist bytes or pass them to an external host.
import {randomBytes,createHash} from 'node:crypto'
export const uploaded=[]
export async function fixtureInput(req,res){
  if(req.url!=='/v1/media'||req.method!=='POST')return false
  const owner=req.headers.authorization?.match(/^Bearer local-only-user-(1|2|3|42|43)$/)?.[1]
  if(!owner||req.socket.remoteAddress!=='127.0.0.1'||!/^127\.0\.0\.1:[0-9]+$/.test(req.headers.host)){
    res.writeHead(403).end()
    return true
  }
  const version=createHash('sha256')
  for await(const chunk of req) version.update(chunk)
  const id=randomBytes(32).toString('hex')
  const url='http://'+req.headers.host+'/v1/media/'+id
  if(uploaded.length>=256)uploaded.shift()
  uploaded.push({owner,version:version.digest('hex')})
  const content_type=req.headers['content-type']
  res.writeHead(201,{'content-type':'application/json'})
  res.end(JSON.stringify({url,id,content_type,expires_at:new Date(Date.now()+60000).toISOString()}))
  return true
}
