import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {proxyMarket} from './bridge.mjs'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
export async function capture(mode,dir){
  if(process.env.MKT_NEXT_CAPTURE!=='1')return
  const token=randomUUID()
  const app=createServer(async(req,res)=>{
    if(req.headers.authorization!=='Bearer '+token)return res.writeHead(401).end()
    if(!await proxyMarket(req,res,103,{dir,routes:[]}))res.writeHead(404).end()
  })
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve))
  try{
   const proc=spawn('python3',[fileURLToPath(new URL('./control-capture.py',import.meta.url)),mode],{
    stdio:'inherit',env:{MARKET_A16:process.env.MARKET_A16,MARKET_SEGMENTS:process.env.MARKET_SEGMENTS,MARKET_LOCALE_RETEST:process.env.MARKET_LOCALE_RETEST,MARKET_LABEL_CHECK:process.env.MARKET_LABEL_CHECK,MARKET_FULL_BUILD:process.env.MARKET_FULL_BUILD,PYTHONDONTWRITEBYTECODE:"1",PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,
      MKT_TEST_SERVER:'http://127.0.0.1:'+app.address().port,MKT_TOKEN:token}})
   await new Promise((resolve,reject)=>proc.on('exit',code=>code===0?resolve():reject(Error('Capture failure'))))
  }finally{app.closeAllConnections();app.close()}
}
