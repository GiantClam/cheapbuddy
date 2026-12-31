// A 403 page has no scripts, remote assets, account data or user-provided HTML.
export function accessDenied(req, res, path) {
 const english=/^en\b/i.test(req.headers['accept-language']||'')
 const t=(cn,en)=>english?en:cn
 const operations=path==='/admin/operations'
 const title=operations?t('需要运营权限','Operator access required'):t('需要市场管理权限','Market administrator access required')
 const code=operations?'OPERATOR_REQUIRED':'MARKET_ADMIN_REQUIRED'
 const blurb=t('当前账号无权查看此页面。你可以返回工作台，或切换到已获授权的账号。','This account does not have access. Return to the studio or switch to an authorized account.')
 const html='<!doctype html><html lang="'+t('zh-CN','en')+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title>'+
 '<style>*{box-sizing:border-box}body{margin:0;display:grid;place-items:center;min-height:100dvh;background:#07111f;color:#eff6ff;font:16px/1.6 system-ui,sans-serif;padding:24px}main{max-width:32rem;width:100%;padding:clamp(20px,5vw,40px);background:#0b1b2a;border:1px solid #34516a;border-radius:18px}a{display:inline-block;line-height:24px;padding:10px 18px;background:#50e3a4;color:#07111f;border-radius:10px;font-weight:650;text-decoration:none}a:focus-visible{outline:2px solid white;outline-offset:4px}h1{font-size:clamp(22px,4vw,30px);line-height:1.3;margin:.6em 0}p{color:#bfd3df}strong{color:#50e3a4}code{display:block;font:12px monospace;margin-top:24px;color:#abc0cf;overflow-wrap:anywhere}</style>'+
 '<main><strong>CheapBuddy</strong><h1>'+title+'</h1><p>'+blurb+'</p><a href="/chat/">'+t('返回工作台','Return to studio')+'</a><code>403 · '+code+'</code></main></html>'
 res.writeHead(403,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff'})
 res.end(html)
 return true
}
