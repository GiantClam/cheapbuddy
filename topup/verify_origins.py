"""Check production builds on isolated browser origins. Local test traffic only.

No public DNS or upstream servers. The test listener binds to 127.0.0.1, serves
the compiled assets itself, and forwards API calls solely to the Go fixture.
"""
from argparse import ArgumentParser
from contextlib import contextmanager
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from urllib.parse import urlsplit
import mimetypes
import secrets
import ssl
import subprocess

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1] / 'test-results' / 'topup' / 'super-admin'
MAIN = 'https://cheapbuddy.cc'
CONSOLE = 'https://console.cheapbuddy.cc'
SSO = '/api/v1/auth/console-session/'
COOKIE = '__Host-cb-customer'
ORIGINS = [MAIN, 'https://www.cheapbuddy.cc', CONSOLE]
HOSTS = {urlsplit(site).hostname for site in ORIGINS}


class LocalHandler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_CONNECT(self):
        if self.path not in {host + ':443' for host in HOSTS}:
            # Chrome sometimes abandons speculative connections before reading the denial.
            try:
                self.send_error(403)
            except (ConnectionResetError, BrokenPipeError):
                pass
            return
        self.send_response_only(200)
        self.end_headers()
        self.wfile.flush()
        self.connection.settimeout(12)
        try:
            with self.server.tls.wrap_socket(self.connection, server_side=True) as tls:
                Origin(tls, self.client_address, self.server)
        except (ConnectionResetError, ssl.SSLError, BrokenPipeError, TimeoutError):
            pass


class Origin(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        host = self.headers.get('Host', '')
        path = urlsplit(self.path).path
        if host not in HOSTS or not self.path.startswith('/') or self.path.startswith('//'):
            return self.send_error(403)
        if host != 'console.cheapbuddy.cc' and COOKIE in self.headers.get('Cookie', ''):
            self.server.cookie_leaked = True
            return self.send_error(400)
        if path.startswith('/api/v1/') or path == '/setup/status':
            headers = {k: v for k, v in self.headers.items() if k.lower() in [
                'host', 'origin', 'access-control-request-method', 'access-control-request-headers',
                'content-type', 'authorization', 'cookie', 'x-cb-session', 'x-cb-proof',
            ]}
            size = int(self.headers.get('content-length', '0'))
            if not 0 <= size <= 8192:
                return self.send_error(400)
            conn = HTTPConnection('127.0.0.1', 18082, timeout=10)
            try:
                conn.request(self.command, self.path, body=self.rfile.read(size), headers=headers)
                res = conn.getresponse()
                self.send_response(res.status)
                for k, v in res.getheaders():
                    if k.lower() in ['content-type', 'set-cookie', 'cache-control', 'vary'] or k.lower().startswith('access-control-'):
                        self.send_header(k, v)
                self.send_data(res.read())
            finally:
                conn.close()
            return
        root = ROOT / ('admin-prod' if host == 'console.cheapbuddy.cc' else 'shop-prod')
        file = (root / path.lstrip('/')).resolve()
        if file.is_dir():
            file = (file / 'index.html').resolve()
        if host == 'console.cheapbuddy.cc' and path in ['/login', '/dashboard', '/orders']:
            file = root / 'index.html'
        if not file.is_relative_to(root) or not file.is_file():
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', mimetypes.guess_type(file.name)[0] or 'application/octet-stream')
        self.send_data(file.read_bytes())

    def send_data(self, data):
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Connection', 'close')
        self.end_headers()
        self.wfile.write(data)

    do_POST = do_OPTIONS = do_GET


@contextmanager
def offline_origins():
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    # A local-only ephemeral certificate. No system trust or hosts changes.
    with TemporaryDirectory(dir=ROOT) as folder:
        key, cert = Path(folder)/'test.key', Path(folder)/'test.crt'
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                        '-subj', '/CN=localhost', '-keyout', key, '-out', cert],
                       check=True, stderr=subprocess.DEVNULL)
        tls.load_cert_chain(cert, key)
    with ThreadingHTTPServer(('127.0.0.1', 0), LocalHandler) as server:
        server.tls = tls
        server.cookie_leaked = False
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            yield 'http://127.0.0.1:' + str(server.server_port)
            assert not server.cookie_leaked
        finally:
            server.shutdown()


def verify(browser, engine, start_site, local_fixture):
    context = browser.new_context(service_workers='block', locale='zh-CN', reduced_motion='reduce',
                                  proxy={'server': local_fixture}, ignore_https_errors=True)
    context.add_init_script("""localStorage.setItem('sub2api_locale','zh')
        localStorage.setItem('cheapbuddy_language','zh')
        localStorage.setItem('user_guide_1_user_v4_interactive','true')""")
    page = context.new_page()
    page.set_default_timeout(10000)
    events = []
    def log(res):
        path = urlsplit(res.url).path
        if path.startswith(SSO) or path == '/api/v1/auth/login':
            events.append((path.rsplit('/',1)[-1], res.status))
    page.on('response',log)
    try:
        if start_site == CONSOLE:
            page.goto(CONSOLE+'/dashboard',wait_until='domcontentloaded')
            page.locator('#email').fill('buyer1@example.invalid')
            page.locator('#password').fill(secrets.token_hex(16))
            page.locator('form button[type=submit]').click()
            page.wait_for_url(CONSOLE+'/dashboard',wait_until='domcontentloaded')
            expect(page.locator('aside')).to_be_visible()
        else:
            page.goto(start_site+'/#account', wait_until='domcontentloaded')
            page.locator('.auth-modal input[type=email]').fill('buyer1@example.invalid')
            page.locator('.auth-modal input[type=password]').fill(secrets.token_hex(16))
            page.locator('.auth-modal .button-primary').last.click()
            expect(page.locator('.account-logout')).to_be_visible()
        cookies = [c for c in context.cookies() if c['name']==COOKIE]
        assert len(cookies)==1
        cookie = cookies[0]
        assert cookie['secure'] and cookie['httpOnly'] and cookie['sameSite']=='Strict'
        assert cookie['domain']=='console.cheapbuddy.cc' and cookie['path']=='/'
        assert not page.evaluate('document.cookie.includes("__Host-cb-customer")')
        if start_site == CONSOLE:
            page.locator('aside').get_by_role('link',name='代充订单',exact=True).click()
            page.wait_for_url(MAIN+'/topup/orders/?lang=zh',wait_until='domcontentloaded')
        else:
            page.goto(CONSOLE+'/dashboard',wait_until='domcontentloaded')
            expect(page.locator('aside')).to_be_visible()
            page.locator('aside').get_by_role('link',name='代充订单',exact=True).click()
        expect(page.locator('.history-heading')).to_be_visible()
        page.goto(MAIN+'/#account',wait_until='domcontentloaded')
        expect(page.locator('.account-email')).to_contain_text('buyer1@')
        page.locator('.account-logout').click()
        page.wait_for_function("!localStorage.cb_pending_signout && !localStorage.cheapbuddy_auth_token")
        assert not [c for c in context.cookies() if c['name']==COOKIE]
        page.goto(CONSOLE+'/dashboard',wait_until='domcontentloaded')
        expect(page.locator('#email')).to_be_visible()
        assert events.count(('login',200))==1 and ('resume',200) in events and ('logout',204) in events
        print(engine, start_site, 'local fulfillment only, production build, host-only Secure cookie, identity and logout OK')
    finally:
        print('status only', events, flush=True)
        context.close()


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--browser',choices=['chrome','webkit'],default='chrome')
    args = parser.parse_args()
    with offline_origins() as local_fixture, sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome') if args.browser == 'chrome' else p.webkit.launch()
        try:
            for site in ORIGINS:
                verify(browser,args.browser,site,local_fixture)
        finally:
            browser.close()
