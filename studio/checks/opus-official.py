"""Verify the 29 upstream Lemo-Opuscar gallery still sets. Only fetch HTML, JSON and static WebP."""
import argparse
import csv
import io
import itertools
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from fnmatch import fnmatchcase
from hashlib import sha1
from html import escape
from html.parser import HTMLParser
from urllib.parse import urljoin
from urllib.request import build_opener, HTTPRedirectHandler, Request

from PIL import Image, ImageChops, ImageStat
try:
    import tomllib
except ImportError:
    try:
        import tomli as tomllib
    except ImportError:
        from pip._vendor import tomli as tomllib

from reference_catalog import base, load, report, save, sha, version

out = report / 'opus-official'
site = 'https://lemomo-ai.github.io/lemo-opuscar/'
films = 'https://lemomo-ai.github.io/lemo-opuscar-films/'
revision = '439b98af08b04400f8fd8a8dd19cd773c0c96532'
repo = 'https://github.com/lemomo-ai/lemo-opuscar'
licence = 'https://creativecommons.org/licenses/by/4.0/'
# Public GitHub blobs checked independently against the fixed Fari tree on 2026-12-31 UTC.
upstream = {
    'styleboard/films_repo.json': '5eef424c277477021ead8bdaaabc12cd6809ed8d',
    'styleboard/pages.py': 'cca238a54a45d8e87723e31188bb3a6380b8369a',
    'styleboard/media.py': '150124695ac6cd441cf34dfddf0a66b18846d996',
    'REUSE.toml': '040580b4d4d0f2abd9fdeeecd40f686350a36aa9',
    'LICENSE': 'ccf4f6a1d81111fc2d609874e0e08f6955209a3d',
}
fractions = (.15, .37, .59, .81)
ids = (1, 2, 3, 4, 5, 6, 10, 13, 16, 35, 42, 46, 50, 56, 57, 66, 74, 75, 76, 78,
       79, 86, 87, 88, 89, 90, 95, 96, 98)
expected = [f'T{i:03}' for i in ids]
source = base / 'opuscar/library'


def check(condition, info):
    if not condition:
        raise ValueError(info)


def original():
    catalog = load(report / 'catalog.json')
    rows = {k: r for k, r in catalog['rows'].items() if r['family'] == 'opuscar'}
    check(list(rows) == expected and catalog['version'] == version, 'unexpected reference catalog')
    notice_raw = (source.parent / 'NOTICE.txt').read_bytes()
    check(sha(notice_raw) == 'f38aaf82c4397d17842a2ae98bf5cf5203d1e55fc73859505338f026cbb00bd8', 'notice')
    notice = notice_raw.decode()
    check(repo in notice and revision in notice, 'unexpected upstream')
    for name, object_id in upstream.items():
        content = (source / name).read_bytes()
        check(sha1(f'blob {len(content)}\0'.encode() + content).hexdigest() == object_id, name)
    raw = (source.parent / 'official-catalog.json').read_bytes()
    check(sha(raw) == catalog['sources']['opuscar/official-catalog.json'], 'catalog drift')
    library = json.loads(raw)
    inventory = load(source / 'styleboard/films_repo.json')
    check(inventory['base'] == films and len(library) == 99, 'unexpected inventory')
    annotations = tomllib.loads((source / 'REUSE.toml').read_text())['annotations']
    result = []
    for code in expected:
        info = library[int(code[1:]) - 1]
        slug = info['slug']
        row = rows[code]
        video = films + slug + '.mp4'
        check(re.fullmatch('[a-z0-9-]+', slug) and row['id'] == 'opuscar.' + slug
              and row['catalog']['video'] == video and row['name'] == info['cn'], code)
        check(slug in inventory['films'], code)
        demo = f'styles/{slug}/demo/'
        pattern = demo + 'stills/styleframe.jpg'
        check((source / pattern).is_file(), pattern)
        applicable = []
        for rule in annotations:
            paths = rule['path']
            if any(fnmatchcase(pattern, p) for p in ([paths] if isinstance(paths, str) else paths)):
                applicable.append(rule)
        rule = applicable[-1]  # REUSE.toml, last matching table overrides earlier rules.
        terms = rule['SPDX-License-Identifier']
        check('CC-BY-4.0' in terms and 'Clawd' not in terms and 'ThirdPartyMarks' not in terms, code)
        check(all((source / 'LICENSES' / (t + '.txt')).exists() for t in terms.split(' AND ')), terms)
        credits = demo + 'CREDITS'
        rights = dict(stillRuleFor=pattern, terms=terms, holders=rule['SPDX-FileCopyrightText'],
                      credits=credits, creditsSha256=sha((source / credits).read_bytes()))
        result.append(dict(code=code, id=row['id'], slug=slug, name=info['cn'], style=info['en'],
                           film=info['film'], filmCn=info['film_cn'], catalogDuration=info['dur'],
                           filmUrl=video, filmManifestOnly=inventory['films'][slug],
                           gallery=site + f'styles/{slug}/', rights=rights))
    return result


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def get(url, content_type):
    check(re.fullmatch(re.escape(site) +
          r'(styles/[a-z0-9-]+/|media/films/[a-z0-9-]+/(meta\.json|still-[0-3]-640\.webp))', url), url)
    req = Request(url, headers={'Accept': content_type})
    for attempt in range(3):
        try:
            with build_opener(NoRedirect).open(req, timeout=20) as res:
                check(res.status == 200 and res.geturl() == url
                      and res.headers.get_content_type() == content_type, (url, res.status, res.headers.get_content_type()))
                raw = res.read(2_000_001)
                check(0 < len(raw) <= 2_000_000, url)
                return raw, dict(url=url, sha256=sha(raw), bytes=len(raw), status=res.status,
                                 contentType=content_type, utc=datetime.now(timezone.utc).isoformat())
        except OSError:
            if attempt == 2:
                raise
            time.sleep(1 + attempt)


class Page(HTMLParser):
    """Read the gallery as text. No navigation, playback, embedded scripts or tracking."""
    def __init__(self):
        super().__init__()
        self.fields = {'frames': [], 'videos': [], 'ccBy': False}
        self.seek = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'html':
            self.fields['slug'] = a['data-slug']
        elif tag == 'link' and a.get('rel') == 'canonical':
            self.fields['canonical'] = a['href']
        elif tag == 'video':
            self.fields['videos'].append([a['src'], a['aria-label']])
        elif tag == 'button' and 'data-seek' in a:
            self.seek = float(a['data-seek'])
        elif tag == 'img' and self.seek is not None:
            self.fields['frames'].append([self.seek, a['src']])

    def handle_endtag(self, tag):
        if tag == 'button':
            self.seek = None

    def handle_data(self, data):
        if 'our contributions to the film and stills: CC BY 4.0' in data:
            self.fields['ccBy'] = True


def validate(item, fields, meta):
    code, slug = item['code'], item['slug']
    check(fields['slug'] == slug and fields['canonical'] == item['gallery'], code)
    check([item['filmUrl'], f"{item['film']}, the {item['style']} demo film"] in fields['videos'],
          (code, fields['videos'], item['film'], item['style']))
    check(fields['ccBy'], (code, 'missing CC BY statement'))
    check(abs(meta['dur'] - item['catalogDuration']) <= .05001, (code, meta['dur'], item['catalogDuration']))
    check(meta['stills_v'] == 2 and re.fullmatch('[0-9a-f]{16}', meta['sig'])
          and meta['fps'] > 0 and (meta['w'], meta['h']) == (1280, 720), (code, meta))
    stamps = meta['stills']
    check(len(stamps) == len(fields['frames']) == 4 and sorted(set(stamps)) == stamps
          and 0 < stamps[0] < stamps[3] < meta['dur'], (code, stamps))
    for i, (t, src) in enumerate(fields['frames']):
        url = site + f'media/films/{slug}/still-{i}-640.webp'
        check(t == stamps[i] and urljoin(item['gallery'], src) == url, (code, t, src))
        check(abs(t - meta['dur'] * fractions[i]) <= 2.75, (code, t))


def decode(raw):
    with Image.open(io.BytesIO(raw), formats=['WEBP']) as original_image:
        check(original_image.size == (640, 360) and original_image.n_frames == 1, 'not a 640x360 still')
        return original_image.convert('RGB')


def fetch(item):
    code, slug = item['code'], item['slug']
    folder = out / code
    if (folder / 'receipt.json').exists():
        return
    html, receipt = get(item['gallery'], 'text/html')
    page = Page()
    page.feed(html.decode())
    url = site + f'media/films/{slug}/'
    meta, meta_receipt = get(url + 'meta.json', 'application/json')
    validate(item, page.fields, json.loads(meta))
    images = []
    for i in range(4):
        name = f'still-{i}-640.webp'
        raw, response = get(url + name, 'image/webp')
        decode(raw)
        images.append((name, raw, response))
    folder.mkdir(parents=True, exist_ok=True)
    (folder / 'meta.json').write_bytes(meta)
    for name, raw, _ in images:
        (folder / name).write_bytes(raw)
    save(folder / 'receipt.json', dict(page=receipt, fields=page.fields, meta=meta_receipt,
                                       images=[entry[2] for entry in images]))
    print(code, 'retrieved', flush=True)


def collect(items):
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {r['code']: pool.submit(fetch, r) for r in items}
        errors = {c: str(j.exception()) for c, j in jobs.items() if j.exception()}
        check(not errors, errors)


def checked_file(path, receipt, url, mime):
    raw = path.read_bytes()
    check(receipt['url'] == url and receipt['contentType'] == mime and receipt['status'] == 200
          and receipt['sha256'] == sha(raw) and receipt['bytes'] == len(raw), path)
    return raw


def inspect(item):
    code = item['code']
    folder = out / code
    receipt = load(folder / 'receipt.json')
    page = receipt['page']
    check(page['url'] == item['gallery'] and page['status'] == 200 and page['contentType'] == 'text/html'
          and re.fullmatch(r'[0-9a-f]{64}', page['sha256']), code)
    url = site + f"media/films/{item['slug']}/"
    meta = json.loads(checked_file(folder / 'meta.json', receipt['meta'], url + 'meta.json', 'application/json'))
    validate(item, receipt['fields'], meta)
    check(len(receipt['images']) == 4, code)
    frames, images = [], []
    for i, entry in enumerate(receipt['images']):
        name = f'still-{i}-640.webp'
        raw = checked_file(folder / name, entry, url + name, 'image/webp')
        image = decode(raw)
        images.append(image)
        std = round(ImageStat.Stat(image.convert('L')).stddev[0], 4)
        check(std > 1, (code, i, 'flat image', std))
        frames.append(dict(file=f'{code}/{name}', seconds=meta['stills'][i], url=entry['url'],
                           sha256=entry['sha256'], rgbSha256=sha(image.tobytes()), width=640, height=360, lumaStd=std))
    diffs = []
    for a, b in itertools.combinations(range(4), 2):
        change = ImageChops.difference(images[a], images[b])
        mad = sum(ImageStat.Stat(change).mean) / 3
        r, g, b_channel = change.split()
        hist = ImageChops.lighter(ImageChops.lighter(r, g), b_channel).histogram()
        diffs.append(dict(pair=[a, b], meanAbsoluteRGB=round(mad, 4), changedOver8=round(sum(hist[9:])/sum(hist), 6)))
    # The publisher flags an unresolved blurred still in T074. Do not select it for the pair.
    eligible = [d for d in diffs if d['meanAbsoluteRGB'] > 2 and d['changedOver8'] > .01
                and all(not any('no clean frame' in note and f"{meta['dur']*fractions[i]:.2f}s" in note
                                for note in meta['notes']) for i in d['pair'])]
    check(eligible, (code, 'no distinct, unflagged original pair', diffs))
    selected = next((d for d in eligible if d['pair'] == [0, 2]), max(eligible, key=lambda d: d['meanAbsoluteRGB']))
    return dict(item, frames=frames, pair=selected['pair'], pairDifference=selected, differences=diffs,
                meta=meta, pageSha256=page['sha256'], receiptSha256=sha((folder / 'receipt.json').read_bytes()),
                mediaType='official-gallery-stills', duration=meta['dur'])


def verify(items):
    rows = {item['code']: inspect(item) for item in items}
    images = [f for row in rows.values() for f in row['frames']]
    for key in ('url', 'sha256', 'rgbSha256'):
        check(len({entry[key] for entry in images}) == len(images) == 116, 'duplicate ' + key)
    return dict(version=version, upstreamRevision=revision, upstreamGitBlobs=upstream,
                upstreamRepo=repo, attribution='Lemo-Opuscar by Lemomo (LemoLab)', licence=licence,
                filmBytesFetched=False, nativeProjectTest=False, rows=rows)


def publish(data):
    for code, row in data['rows'].items():
        save(out / code / 'evidence.json', row)
    with (out / 'checklist.csv').open('w', encoding='utf-8-sig', newline='') as f:
        table = csv.writer(f)
        table.writerow(['编号', '模板', '标识', '影片', '时长秒', '第一帧秒', '第二帧秒', '第一帧', '第二帧',
                        'RGB平均绝对变化', '任意通道变化大于8的像素比例', '画廊', '素材条款', '证据'])
        for code, item in data['rows'].items():
            a, b = [item['frames'][i] for i in item['pair']]
            d = item['pairDifference']
            table.writerow([code, item['name'], item['slug'], item['film'], item['duration'],
                            a['seconds'], b['seconds'], a['file'], b['file'], d['meanAbsoluteRGB'],
                            d['changedOver8'], item['gallery'], item['rights']['terms'], code + '/evidence.json'])
    save(out / 'manifest.json', data)


def gallery(data):
    html = ['''<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'">
<title>Opuscar 原片静帧核对</title>
<style>
*{box-sizing:border-box}body{max-width:1360px;margin:auto;background:#f7f9fd;color:#1b263c;
font:15px/1.55 -apple-system,BlinkMacSystemFont,sans-serif;padding:16px;overflow-wrap:anywhere}
header,article{padding:20px;background:white;border:1px solid #dbe3ed;border-radius:16px;margin-bottom:16px}
h1,h2,p{margin:0 0 8px}h2{font-size:21px}a{color:#175ac3}small{color:#455673;font-size:13px}
section{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:14px 0}
figure{margin:0}img{display:block;width:100%;border-radius:8px}figcaption{padding:6px 0}
b{color:#075747}nav{display:flex;gap:12px;flex-wrap:wrap}article:target{border-color:#175ac3}
@media(max-width:850px){section{grid-template-columns:repeat(2,minmax(0,1fr))}body,article,header{padding:10px}}
</style><body><header><h1>Opuscar 原片静帧核对</h1>
<p>29 部官方样片，每部 4 张。标记 A、B 的两张用于核对画面变化。时间按官方播放点标注。</p>
<p>仅核对公开样片静帧。工程运行、视频内容、配音与本站交付另行验收。</p>''']
    attribution = (f'<a href="{repo}">{data["attribution"]}</a> · '
                   f'<a href="{licence}">CC BY 4.0</a> · 原图未修改，第三方素材另见各片署名与条款')
    html.append(f'<p>{attribution}</p><nav>' +
                ''.join(f'<a href="#{code}">{code}</a>' for code in data['rows']) + '</nav></header>')
    for code, row in data['rows'].items():
        title = escape(f"{row['name']} · 《{row['filmCn']}》")
        html.append(f'<article id="{code}"><h2>{code}　{title}</h2><p>{escape(row["film"])} · '
                    f'{row["duration"]} 秒 · <a href="{row["gallery"]}">官方画廊</a> · '
                    f'<a href="{code}/evidence.json">逐帧记录</a> · <a href="{code}/meta.json">原始时间</a></p><section>')
        labels = dict(zip(row['pair'], 'AB'))
        for i, frame in enumerate(row['frames']):
            html.append(f'<figure><a href="{frame["file"]}"><img src="{frame["file"]}" '
                        f'alt="{title} {frame["seconds"]} 秒"></a>'
                        f'<figcaption><b>{labels.get(i,"")} {frame["seconds"]:.2f} 秒</b> · '
                        f'<a href="{frame["url"]}">原图</a></figcaption></figure>')
        d = row['pairDifference']
        rights = row['rights']
        owners = rights['holders']
        credits = f'{repo}/blob/{revision}/{rights["credits"]}'
        terms = ' · '.join(f'<a href="{repo}/blob/{revision}/LICENSES/{t}.txt">{t}</a>'
                           for t in rights['terms'].split(' AND '))
        html.append(f'</section><p>A 到 B 平均 RGB 绝对差 {d["meanAbsoluteRGB"]:.2f} / 255，'
                    f'任意通道变化超过 8 的像素占 {d["changedOver8"]:.2%}。</p>')
        if row['meta']['notes']:
            html.append('<p>官方选帧说明　' + escape(' | '.join(row['meta']['notes'])) + '</p>')
        html.append(f'<small>{attribution} · <a href="{credits}">完整署名</a><br>'
                    f'{escape(owners if isinstance(owners, str) else " · ".join(owners))}<br>{terms}</small></article>')
    (out / 'index.html').write_text('\n'.join(html) + '</body></html>\n', encoding='utf-8')


def browser_check(data):
    """The screenshots document the official still sets, separate from Fari vs. CheapBuddy screens."""
    from playwright.sync_api import sync_playwright
    with sync_playwright() as play:
        browser = play.chromium.launch(headless=True)
        screens = {}
        errors = []
        for width in (1360, 390):
            page = browser.new_page(viewport=dict(width=width, height=880), offline=True)
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('request', lambda r: errors.append(r.url) if not r.url.startswith('file:') else None)
            page.goto((out / 'index.html').as_uri())
            check(page.locator('article').count() == 29, 'article count')
            check(page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'horizontal overflow')
            for code, row in data['rows'].items():
                card = page.locator('#' + code)
                images = card.locator('img').evaluate_all(
                    '(images)=>images.map(i=>[i.getAttribute("src"), i.naturalWidth, i.naturalHeight, i.clientWidth])')
                check(len(images) == 4 and all(a == f['file'] and (w, h) == (640, 360) and client > 100
                      for (a, w, h, client), f in zip(images, row['frames'])), (code, images))
                if width == 1360:
                    filename = f'{code}/gallery.png'
                    bounds = card.bounding_box()
                    check(bounds and bounds['width'] > 1200 and bounds['height'] > 300, code)
                    png = page.screenshot(path=out / filename, full_page=True, clip=bounds, timeout=90000)
                    screens[code] = dict(file=filename, sha256=sha(png))
            page.close()
        check(not errors, errors)
        save(out / 'browser.json', dict(browser=browser.version, widths=[1360, 390], countPerWidth=116,
                                       screenshots=screens, errors=errors))
        browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--offline', action='store_true', help='Verify the local capture without making requests.')
    parser.add_argument('--browser', action='store_true', help='Check the local gallery in Chromium and save screen evidence.')
    args = parser.parse_args()
    items = original()
    if not args.offline:
        collect(items)
    data = verify(items)
    if (out / 'manifest.json').exists():
        check(load(out / 'manifest.json') == data, 'capture differs from the previous manifest')
    if args.offline:
        check(load(out / 'manifest.json') == data, 'missing or changed manifest')
        for code, record in data['rows'].items():
            check(load(out / code / 'evidence.json') == record, code)
    else:
        publish(data)
        gallery(data)
    if args.browser:
        browser_check(data)
    print('29 upstream films, 116 unique official stills, 29 changed pairs, 0 video or audio requests')


if __name__ == '__main__':
    main()
