"""Temporary, loopback-only review of the compiled buyer and operator sites.

Run after creating both local SSO builds. The storefront and user console share
only a test customer. One separate origin provides a test super admin login.
"""
from contextlib import ExitStack
from html import escape
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit
import json
import mimetypes
import os
import re
import secrets
import subprocess

from verify_manual import EVIDENCE, IDS, QUEUE, Sink, gateway
from verify_payments import NAMES, STRIPE_STUB

ROOT = Path(__file__).resolve().parents[1]
HOST = '127.0.0.1'
PORTS = {5184: 1, 5185: 3, 5187: 1}
ARTIFACTS = EVIDENCE.parent / 'super-admin'
BUILDS = {port: ARTIFACTS / ('shop-dist' if port == 5184 else 'admin-dist') for port in PORTS}
PREFIX = '/api/v1/payment/chatgpt-topup'

# Only the loopback review server injects this fixture into the compiled order page.
# The SDK and the payment tests use local test keys and no card input.
LOCAL_STRIPE = STRIPE_STUB + """
window.localStripeConfirmation = async () => {
  const ref = document.querySelector('.order-ref b')?.textContent;
  if (location.hostname !== '127.0.0.1' || !/^sub2_t[0-9a-f]{24}$/.test(ref)) {
    throw Error('Expected a local test order');
  }
  const response = await fetch('/pay/' + ref, {method:'POST'});
  if (!response.ok) throw Error('Test confirmation unavailable');
};
"""


def backend(method, path, body=None, headers=None):
    conn = HTTPConnection(HOST, 18082, timeout=12)
    try:
        conn.request(method, path, body, headers or {})
        res = conn.getresponse()
        return res.status, res.read()
    finally:
        conn.close()


def api(path, uid=1, payload=None):
    headers = {'Content-Type': 'application/json'}
    if uid:
        headers['Authorization'] = 'Bearer ' + identities[uid]['access_token']
    status, body = backend('GET' if payload is None else 'POST', path,
                           None if payload is None else json.dumps(payload), headers)
    if status != 200:
        raise RuntimeError(f'Local fixture HTTP {status}')
    return json.loads(body)['data']


def seed():
    for uid in sorted(set(PORTS.values())):
        identities[uid] = api('/api/v1/auth/login', 0, {'email': f'buyer{uid}@example.invalid'})
        assert identities[uid]['user']['id'] == uid
    quotes = api('/api/v1/payment/public/chatgpt-topup', 0)['quotes']
    refund_example = None
    for plan, currency, stages in [
        ('plus', 'CNY', ()),
        ('pro100', 'CNY', ('processing',)),
        ('pro200', 'USD', ('processing', 'completed')),
        ('pro500', 'CNY', ('processing', 'completed', 'refunded')),
    ]:
        quote = next(q for q in quotes if q['plan'] == plan and q['currency'] == currency)
        row = api(PREFIX, payload={**quote, 'target_email': plan + '@example.invalid',
                                    'target_consent': True, 'request_id': secrets.token_hex(16)})
        ref = row['out_trade_no']
        gateway(ref, 'paid')
        for revision, stage in enumerate(stages, 1):
            action = {
                'order_no': ref, 'amount_minor': quote['amount_minor'], 'currency': quote['currency'],
                'confirmed': True, 'stage': stage, 'revision': revision,
            }
            if stage == 'refunded':
                refund_example = row['order_id']
                action['refund'] = {
                    'channel': 'alipay', 'reference': 'LOCAL-RF-' + ref[-8:] + '-4Z7Q',
                    'reason': 'other', 'note': '本机示例，核对站外全额退款。'
                }
            api(f"/api/v1/admin/payment/chatgpt-topup/{row['order_id']}/actions", 3, action)
    return refund_example


def with_local_qr(body, order_id):
    """Test a dual response without turning any checkout link into a payment code."""
    payload = json.loads(body)
    data = payload.get('data') or {}
    if (data.get('order_id') != order_id or data.get('status') != 'PENDING'
            or data.get('currency') != 'CNY' or data.get('payment_type') != 'alipay'):
        return body
    if not data.get('qr_code') and urlsplit(data.get('pay_url') or '').hostname == HOST:
        data['qr_code'] = f'https://example.invalid/local-qr/{order_id}'
    if urlsplit(data.get('qr_code') or '').hostname == 'example.invalid':
        data['test_only'] = True
    return json.dumps(payload)


def overview(refund_example):
    orders = api('/api/v1/payment/orders/my?order_type=chatgpt_topup&page=1&page_size=10')['items']
    names = dict(zip(IDS, NAMES))
    pending = ''.join('<form method="post" action="/pay/' + o['out_trade_no'] + '"><strong>' +
                      escape(names.get(o['topup_plan'], o['topup_plan'])) + ' · ' + escape(o['currency']) + f" {o['pay_amount']:,.2f}" +
                      '</strong><code>' +
                      escape(o['out_trade_no']) + '</code><button>模拟本单收款</button></form>'
                      for o in orders if o['status'] == 'PENDING' and re.fullmatch('sub2_t[0-9a-f]{24}', o['out_trade_no']))
    mailbox.drain()
    messages = []
    for msg in reversed(mailbox.captured):
        ref = re.search(r'sub2_t[0-9a-f]{24}', msg.get_content())
        if ref:
            messages.append('<li>' + escape(str(msg['Subject'])) + '<code>' + ref[0] + '</code></li>')
    return """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>CheapBuddy · 本地验收</title>
<style>
*{box-sizing:border-box}body{background:#060e1a;color:#e8f4fb;font:15px/1.65 system-ui;margin:auto;max-width:880px;padding:5vh 5vw}
b,h2{color:#45ecac}h1{font-size:clamp(27px,5vw,38px);margin:.35em 0}h2{font-size:18px;margin:1.8em 0 .5em}
p,code{color:#b5c9d8}nav,li,form{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
a,button{background:#183046;color:white;text-decoration:none;border:none;border-radius:10px;padding:.7em 1em;font:600 14px system-ui;cursor:pointer}
a:first-child,button{background:#45ecac;color:#032018}a:hover,button:hover{filter:brightness(1.18)}
ul{padding:0}li,form{padding:13px 0;border-top:1px solid #294053;justify-content:space-between;gap:3px}
code{font-size:12px;overflow-wrap:anywhere}small{color:#97b6cb}
</style>""" + f"""<b>cheapbuddy.cc　/　本地测试</b><h1>订阅代充验收</h1>
<p>测试账号与订单仅在本机有效。请勿输入真实资料。这里不会收款、开通会员、划款或向外发信。</p>
<h2>从用户控制台开始</h2>
<p>用「用户控制台」进入虚构买家账号。侧栏「我的订单」下方有「订阅代充」和「代充订单」，可直接往返。退出后可从此处重新进入。用独立的「CheapBuddy 超管」入口办理已付款订单。</p>
<nav><a target="_blank" rel="noopener" href="http://127.0.0.1:5187/start">用户控制台 ↗</a>
<a target="_blank" rel="noopener" href="http://127.0.0.1:5185/start">CheapBuddy 超管 ↗</a>
<a target="_blank" rel="noopener" href="/start">用户订单 ↗</a></nav>
<h2>用超管办理测试单</h2>
<p>在「订阅代充」里按订单号找到已付款订单，核对目标邮箱和套餐，点击「开始处理」。模拟手动办理后，在同一后台重新打开这笔订单，点击「标记完成」。回到「用户订单」查看进度。</p>
<h2>对照退款记录</h2>
<p>打开 Pro 500 已退款样单，再到超管后台按同一单号查看详情。用户只能看到原因分类和流水号后四位。超管可核对完整流水号和内部说明。</p>
<nav><a target="_blank" rel="noopener" href="/start?order={refund_example}">查看 Pro 500 退款样单 ↗</a></nav>
<p>想自己登记一次，可选待处理的 Plus、处理中的 Pro 100 或已完成的 Pro 200。填写虚构流水号（如 TEST-RF-10001），选择原因，核对原单后确认。每笔请用不同流水号。登记后无法撤销。</p>
<h2>从下单开始</h2>
<p>用 <code>demo@example.invalid</code> 核对账号。中文订单保留支付页，回到这里刷新，按单号点击「模拟本单收款」。支付宝测试码不可付款。英文订单在支付页点「Pay with Stripe」，再确认模拟金额，无需输入卡号。确认后刷新超管办理队列即可查看新订单。测试另一种币种前，请先完成或取消同套餐的待支付订单。</p>
<nav><a target="_blank" rel="noopener" href="/new?plan=pro500">新建 Pro 500 · ¥3,200 ↗</a>
<a target="_blank" rel="noopener" href="/new?lang=en&amp;plan=pro500">Pro 500 · $477 ↗</a>
<a target="_blank" rel="noopener" href="/topup/?lang=zh#plans">全部套餐 ↗</a><a href="/review">刷新订单和收件箱</a></nav>
""" + pending + '<h2>本地收件箱 · ' + str(len(messages)) + '</h2><small>buyer1@example.invalid　·　仅本机 SMTP 接收</small><ul>' + ''.join(messages) + '</ul></html>'


class Review(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, status, data, mime='text/html; charset=utf-8'):
        raw = data.encode() if isinstance(data, str) else data
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(raw)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'same-origin' if self.path == '/review' else 'no-referrer')
        self.send_header('Content-Security-Policy', "default-src 'self'; connect-src 'self' http://127.0.0.1:18082; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; form-action 'self'")
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        port = self.server.server_port
        origin = f'{HOST}:{port}'
        if self.headers.get('Host') != origin or (self.command == 'POST' and self.headers.get('Origin') != 'http://' + origin):
            return self.send_error(403)
        uid = PORTS[port]
        path = urlsplit(self.path).path
        if path == '/setup/status' and self.command == 'GET':
            return self.respond(200, '{"code":0,"data":{"needs_setup":false}}', 'application/json')
        if path.startswith('/api/v1/'):
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 <= length <= 8192 or not self.path.startswith('/api/v1/'):
                return self.send_error(400)
            payload = self.rfile.read(length) if length else None
            if path == '/api/v1/auth/login':
                try:
                    account = json.loads(payload or b'{}')
                except (ValueError, UnicodeDecodeError):
                    return self.send_error(400)
                if not isinstance(account, dict) or account.get('email') != f'buyer{uid}@example.invalid':
                    return self.send_error(403)
            status, body = backend(self.command, self.path, payload,
                                   {'Host': origin, 'Content-Type': 'application/json', 'Authorization': self.headers.get('Authorization', '')})
            checkout = re.fullmatch(PREFIX + '/([1-9][0-9]*)/checkout', path)
            if port == 5184 and self.command == 'GET' and status == 200 and checkout:
                body = with_local_qr(body, int(checkout[1]))
            return self.respond(status, body, 'application/json')
        if self.command == 'POST':
            match = re.fullmatch('/pay/(sub2_t[0-9a-f]{24})', path)
            if not match or port != 5184:
                return self.send_error(404)
            gateway(match[1], 'paid')
            self.send_response(303)
            self.send_header('Location', '/review')
            self.end_headers()
            return
        if path == '/review' and port == 5184:
            return self.respond(200, overview(refund_example))
        if path in ['/new', '/start']:
            dest = QUEUE if uid != 1 else '/topup/orders/?lang=zh'
            if port == 5184 and path == '/new':
                query = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
                plans = query.get('plan', ['plus'])
                if len(plans) != 1 or plans[0] not in IDS:
                    return self.respond(400, '请选择有效套餐')
                lang = 'en' if query.get('lang') == ['en'] else 'zh'
                dest = f'/topup/checkout/?lang={lang}&plan={plans[0]}'
            if port == 5187:
                dest = '/dashboard'
            if port == 5184 and path == '/start':
                ids = parse_qs(urlsplit(self.path).query, keep_blank_values=True).get('order', [])
                if len(ids) == 1 and re.fullmatch('[1-9][0-9]{0,8}', ids[0]):
                    dest += '&id=' + ids[0]
            return self.respond(200, """<!doctype html><meta charset="utf-8">正在进入本地测试环境…
<script>
(async () => {
  const id = %d;
  const {data} = await fetch('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({email:'buyer'+id+'@example.invalid'})}).then(r=>r.json());
  if (data.user.id !== id) return;
  const shop = location.port === '5184';
  const prefix = shop ? 'cheapbuddy_' : '';
  localStorage.setItem(prefix+'auth_token',data.access_token);
  localStorage.setItem(prefix+'refresh_token',data.refresh_token);
  localStorage.setItem(prefix+'auth_user',JSON.stringify(data.user));
  if(!shop){
    localStorage.setItem('token_expires_at',String(Date.now()+data.expires_in*1000));
    localStorage.setItem('sub2api_locale','zh');
    const role=data.user.role;
    localStorage.setItem(role+'_guide_'+id+'_'+role+'_v4_interactive','true');
  }
  location.replace('%s')
})()
</script>""" % (uid, dest))
        root = BUILDS[port]
        dest = (root / path.lstrip('/')).resolve()
        if dest.is_dir():
            dest = (dest / 'index.html').resolve()
        if port != 5184 and path in (QUEUE, '/dashboard', '/orders', '/login', '/purchase', '/profile'):
            dest = root / 'index.html'
        if not dest.is_relative_to(root) or not dest.is_file():
            return self.send_error(404)
        if port == 5184 and dest == root / 'topup/orders/index.html':
            page = dest.read_text().replace('</head>', '<script>' + LOCAL_STRIPE + '</script></head>', 1)
            return self.respond(200, page)
        return self.respond(200, dest.read_bytes(), mimetypes.guess_type(dest.name)[0] or 'application/octet-stream')

    do_POST = do_GET


if __name__ == '__main__':
    identities = {}
    if not all((d / 'index.html').is_file() for d in BUILDS.values()):
        raise SystemExit('Build both sites first. See topup/README.md.')
    with ExitStack() as stack:
        # The mock SMTP endpoint handles only the generated test recipients.
        mailbox = stack.enter_context(Sink())
        servers = [mailbox] + [stack.enter_context(ThreadingHTTPServer((HOST, port), Review)) for port in PORTS]
        # Only use a fixture successfully launched by this process. If 18082 is occupied, exit.
        proc = subprocess.Popen(['go', 'test', '-mod=readonly', '-tags=unit', './internal/server/routes',
                                 '-run', '^TestChatGPTTopupLocalBrowser$', '-count=1', '-timeout=50m', '-v'],
                                cwd=ROOT / 'sub2api-bridge/backend', env={**os.environ, 'CHEAPBUDDY_TOPUP_BROWSER_TEST': '1', 'CHEAPBUDDY_TOPUP_TEST_OTHER_ADMIN': '0'},
                                stdout=subprocess.PIPE, text=True, start_new_session=True)
        if not any('Local test API ready' in line for line in proc.stdout):
            raise SystemExit('Go fixture did not start. Check the Go toolchain and local port 18082.')
        try:
            refund_example = seed()
            for server in servers:
                Thread(target=server.serve_forever, daemon=True).start()
            print('Local review ready at http://127.0.0.1:5184/review (45 minutes)', flush=True)
            proc.wait()
        except KeyboardInterrupt:
            pass
        finally:
            if proc.poll() is None:
                backend('POST', '/__test/stop')
                proc.wait(timeout=12)
