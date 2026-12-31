"""Replay strictly image-independent shots from the three illustrated films.

python3 -B studio/checks/illustrated-scenes.py --fonts  # acquire OFL fonts from the upstream recipes
python3 -B studio/checks/illustrated-scenes.py          # offline replay only
No original code in the Fari tree or its working copy is changed.
"""
import ast
import io
import json
import mimetypes
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright
from reference_catalog import base, load, project, report, save, sha, version

library = project / '.local/opus-repair/library'
source = base / 'opuscar/library'
out = report / 'illustrated'
fonts = out / 'fonts'
catalog = load(report / 'catalog.json')['rows']
origin = 'http://127.0.0.1:47229/'
cases = {
    'T042': ('text-flash-cuts', 'main.js', 'shotTunnel', 30, [789, 803],
             '只复跑原时间轴第 786–815 帧的红色窗框隧道。此镜头用代码绘制，未使用人物图或替代图。整片仍缺 11 张原画。'),
    'T056': ('comic-history', 'index.html', 'sceneTitle', 24, [1130, 1134],
             '只复跑第六格标题卡落下时的原始独立画布。未合成六格整页，仍缺三张角色分件原图及 39 个抠图部件。'),
    'T057': ('manga-panels', 'film.js', 'S_kasha', 30, [678, 691],
             '只复跑原时间轴 22.50–23.25 秒的快门拟声字及放射线。未使用替代图。整片仍缺原画及 18 张网点图。'),
}
google = 'https://raw.githubusercontent.com/google/fonts/main/ofl/'


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def files_for(code):
    return library / 'styles' / cases[code][0] / 'demo'


def original(path):
    raw = path.read_bytes()
    require(raw == (source / path.relative_to(library)).read_bytes(), str(path))
    return raw


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def public_font(url, ua=None):
    require(url.startswith((google, 'https://fonts.googleapis.com/css2?family=Dela+Gothic+One&text=',
                            'https://fonts.gstatic.com/l/font?kit=')), url)
    req = Request(url, headers={'User-Agent': ua} if ua else {})
    with build_opener(NoRedirect).open(req, timeout=25) as response:
        require(response.url == url and response.status == 200, url)
        raw = response.read(10_000_001)
        require(0 < len(raw) <= 10_000_000, url)
        return raw


def acquire_fonts():
    fonts.mkdir(parents=True, exist_ok=True)
    comic = files_for('T056')
    recipe = original(comic / 'build.sh').decode()
    paths = re.findall(r'\b([a-z]+/[A-Za-z0-9-]+\.ttf)\b', recipe)
    require(len(paths) == 8 and 'https://github.com/google/fonts/raw/main/ofl' in recipe, paths)
    records = {}

    def get_ttf(relative):
        family, name = relative.split('/')
        url = google + relative
        body = public_font(url)
        require(body[:4] == b'\0\1\0\0', name)
        ofl = 'OFL-' + family + '.txt'
        (fonts / ofl).write_bytes(original(comic / 'fonts' / ofl))
        (fonts / name).write_bytes(body)
        records[name] = dict(url=url, sha256=sha(body), licence=ofl, recipe='comic-history/demo/build.sh')

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(get_ttf, paths))
    recipe = original(files_for('T057') / 'tools/fonts.sh').decode()
    ua = re.search(r'UA="([^"]+)"', recipe)[1]
    glyphs = re.search(r"JP='([^']+)'", recipe)[1]
    require('family=Dela+Gothic+One&text=' in recipe and 'dela.woff2' in recipe, 'Dela recipe')
    css_url = 'https://fonts.googleapis.com/css2?family=Dela+Gothic+One&text=' + quote(glyphs)
    css = public_font(css_url, ua)
    url = re.search(r'src: url\((https://fonts.gstatic.com/l/font\?kit=[^)]+)\)', css.decode())[1]
    dela = public_font(url)
    require(dela[:4] == b'wOF2', 'Dela signature')
    ofl = public_font(google + 'delagothicone/OFL.txt')
    require(b'SIL OPEN FONT LICENSE' in ofl, 'OFL')
    (fonts / 'dela.woff2').write_bytes(dela)
    (fonts / 'OFL-delagothicone.txt').write_bytes(ofl)
    records['dela.woff2'] = dict(url=url, sha256=sha(dela), css=css_url, cssSha256=sha(css),
                                 licence='OFL-delagothicone.txt', recipe='manga-panels/demo/tools/fonts.sh')
    save(out / 'fonts.json', dict(sorted(records.items())))
    print('Verified 9 original recipe fonts')


def missing_art(code, script, src):
    if code == 'T042':
        files = ast.literal_eval(re.search(r'  const names = (\[[^\n]+\]);', script)[1])
        require(len(files) == 11, files)
        orig = [f"gen/{'char_lookback' if name == 'char.png' else name.split('.')[0]}_*.png" for name in files]
        parts = ['assets/' + name for name in files]
        scripts = ['tools/gen_all.sh', 'tools/prep.py', 'tools/key.py', 'tools/fonts.sh']
    elif code == 'T056':
        index = json.loads(original(src / 'parts/index.json'))
        orig = ['src/sheet-' + name + '.png' for name in ('fr', 'pr', 'al')]
        parts = [f"parts/{n}_{p['id']}.png" for n in ('fr', 'pr', 'al') for p in index[n]['parts']]
        require(len(parts) == 39, parts)
        scripts = ['tools/sheets.json', 'tools/extract.py', 'parts/index.json', 'vo/lines.json']
    else:
        imgs = ast.literal_eval(re.search(r'  const NAMES = (\[[^\n]+\]);', script)[1])
        prep = original(src / 'tools/prep_all.sh').decode()
        mapping = {target: raw for raw, target in re.findall(r'^p ([a-z_]+) +([a-zA-Z]+) ', prep, flags=re.M)}
        require(set(mapping) == set(imgs) and len(imgs) == 18, mapping)
        orig = sorted({f'gen/{name}_*.png' for name in mapping.values()})
        parts = [f'img/{name}.png' for name in imgs]
        scripts = ['tools/gen_all.sh', 'tools/gen_camswap.sh', 'tools/prep_all.sh', 'tools/prep.py', 'tools/fonts.sh']
    return dict(missingOriginals=[p for p in orig if not list(src.glob(p))],
                missingProcessed=[p for p in parts if not (src / p).exists()],
                buildInputs={name: sha(original(src / name)) for name in ['build.sh'] + scripts})


def prepare(code, record):
    slug, entry, fn, fps, selected, note = cases[code]
    src = files_for(code)
    require(catalog[code]['id'] == 'opuscar.' + slug, code)
    files = {'index.html': original(src / 'index.html'), entry: original(src / entry)}
    text = files[entry].decode()
    record['fullProjectInputs'] = missing_art(code, text, src)
    if code == 'T042':
        files['core/lib.js'] = original(library / 'core/lib.js')
        require('[786, 816, shotTunnel, { red: 1, sp: 7 }]' in text and all(786 <= i < 816 for i in selected), fn)
        # The tunnel does not use any pictures or fonts. Leave the film scheduler and render() intact.
        adapted = text[:text.index('  await Promise.all([\x60900 300px')] + text[text.index('  window.READY = true;'):]
        font_names = []
    elif code == 'T056':
        require('title: 47.0' in text and "scene: sceneTitle, tc: t => t" in text, fn)
        # Run only the original 1920x1080 backing canvas for panel 6, before the page crop/composite.
        # Keep the original font preloads and makePaper size/seed, without loading other panels' puppets.
        start = text.index('  const [topo, index] = await')
        keep = text.index('  await Promise.all([document.fonts.load', start)
        end = text.index('  { const pt = makePaper', keep)
        adapted = (text[:start] + text[keep:end] +
                   "  const panel = PANELS.find(p=>p.id==='p6');\n"
                   "  window.render = t => { TXT=[]; panel.scene(panel.tc(t)); };\n" +
                   text[text.index('  window.READY = true;'):])
        font_names = re.findall(r'url\(fonts/([^)]+\.ttf)\)', text)
        require(len(font_names) == 8, font_names)
    else:
        files['kit.js'] = original(src / 'kit.js')
        files['beats.json'] = original(src / 'beats.json')
        grid = json.loads(files['beats.json'])
        start, end = [grid['offset'] + grid['cuts'][n] * 240 / grid['bpm'] for n in ('kasha', 'hush')]
        require(all(start + 2 / fps <= i / fps < end for i in selected), fn)
        require("['kasha', S_kasha]" in text, fn)
        # The S_kasha cut contains only focus lines and Dela sound-effect lettering.
        adapted = (text[:text.index('  const NAMES = [')] +
                   "  await document.fonts.load('40px Dela', 'パシャッ');\n"
                   "  await document.fonts.ready;\n" + text[text.index('  makeGrain();'):])
        font_names = ['dela.woff2']
    cut = re.search(r'function ' + fn + r'\([^)]*\) \{.*?\n\}', text, flags=re.S)[0]
    require(cut in adapted and len(adapted) < len(text), fn)
    record['source'] = {name: sha(raw) for name, raw in files.items()}
    record['sceneSha256'] = sha(cut.encode())
    files[entry] = adapted.encode()
    record['adapter'] = dict(file=entry, sha256=sha(files[entry]), originalSceneUnchanged=True)
    record['fonts'] = {}
    if font_names:
        recipes = load(out / 'fonts.json')
        for name in font_names:
            raw = (fonts / name).read_bytes()
            require(sha(raw) == recipes[name]['sha256'] and (fonts / recipes[name]['licence']).is_file(), name)
            files['fonts/' + name] = raw
            record['fonts'][name] = sha(raw)
    return files


def replay(browser, code):
    slug, entry, fn, fps, indices, note = cases[code]
    r = dict(code=code, id='opuscar.' + slug, passed=False, frames=[], note=note,
             scope='panel-only' if code == 'T056' else 'shots-only', fullProject=False,
             audio=False, sourceCommit=version, scene=fn, fps=fps, browser=browser.version,
             attribution='Lemo-Opuscar by Lemomo (LemoLab)', requested=[], blocked=[], errors=[])
    ctx = browser.new_context(viewport={'width': 640, 'height': 360}, locale='zh-CN',
                              device_scale_factor=1, offline=True, service_workers='block')
    try:
        files = prepare(code, r)

        def local(route):
            url = route.request.url
            name = url[len(origin):]
            if not url.startswith(origin) or name not in files or route.request.method != 'GET':
                r['blocked'].append(url[:130])
                return route.abort()
            r['requested'].append(name)
            route.fulfill(body=files[name], content_type=mimetypes.guess_type(name)[0], status=200)

        ctx.route('**/*', local)
        page = ctx.new_page()
        page.on('pageerror', lambda e: r['errors'].append(str(e)[:170]))
        page.on('console', lambda e: r['errors'].append(e.text[:170]) if e.type in ('error', 'warning') else None)
        page.goto(origin + 'index.html', timeout=12000)
        page.wait_for_function('window.READY === true', timeout=8500)
        page.evaluate("""async () => {
          await document.fonts.ready;
          const canvas = document.querySelector('canvas');
          if (canvas.width !== 1920 || canvas.height !== 1080) throw Error('Unexpected native canvas');
          canvas.style.cssText = 'display:block;width:640px;height:360px';
        }""")
        r['loadedFonts'] = page.evaluate("Array.from(document.fonts).filter(f=>f.status==='loaded').map(f=>f.family)")
        require(len(r['loadedFonts']) == len(r['fonts']), r['loadedFonts'])
        images = []
        for i, frame in enumerate(indices * 2):
            seconds = frame / fps
            page.evaluate("""async t => {
              await window.render(t);
              await document.fonts.ready;
              await new Promise(requestAnimationFrame)
            }""", seconds)
            data = page.screenshot(type='png')
            image = Image.open(io.BytesIO(data)).convert('RGB')
            require(image.size == (640, 360), image.size)
            if i < 2:
                filename = f'{code}-{i}.png'
                (out / filename).write_bytes(data)
                images.append(image)
                r['frames'].append(dict(file=filename, time=seconds, frame=frame, sha256=sha(data),
                                        std=max(ImageStat.Stat(image).stddev)))
            else:
                r['frames'][i-2]['repeatSha256'] = sha(data)
                require(data == (out / r['frames'][i-2]['file']).read_bytes(), 'non-repeatable frame')
        r['delta'] = sum(ImageStat.Stat(ImageChops.difference(*images)).mean) / 3
        require(set(r['requested']) == set(files), sorted(set(files) - set(r['requested'])))
        require(r['delta'] > 1 and min(f['std'] for f in r['frames']) > 2, 'flat or repeated images')
        r['passed'] = not r['errors'] and not r['blocked']
    except Exception as e:
        r['errors'].append(str(e)[:240])
    finally:
        ctx.close()
        save(out / (code + '.json'), r)
        print(code, r['passed'], r.get('delta'), r['errors'][:3], r['blocked'][:2], flush=True)
    return r['passed']


if __name__ == '__main__':
    out.mkdir(parents=True, exist_ok=True)
    if '--fonts' in sys.argv:
        acquire_fonts()
    with sync_playwright() as play:
        browser = play.chromium.launch(channel='chrome', headless=True)
        try:
            results = [replay(browser, code) for code in cases]
        finally:
            browser.close()
    if not all(results):
        raise SystemExit(1)
