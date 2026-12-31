"""Audit grid pixels independently of the browser's seek, loaded and paused signals.

Run .local/opus-repair/venv/bin/python -B studio/checks/scene-audit.py.
The original JPEG files do not change. No requests or video decoding are used.
"""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from itertools import product
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from reference_catalog import cache, load, report, save, sha, version

cv.setNumThreads(1)
screens = report / 'screens'
output = report / 'scene-audit.json'
source = load(report / 'catalog.json')
posters = load(report / 'posters.json')
codes = {k: r for k, r in source['rows'].items() if r['kind'] == 'grid'}
sides = ('fari', 'cheapbuddy')
layouts = ('zh-390', 'en-390', 'zh-1366', 'en-1366')
offsets = (0, -.5, .5, -1, 1)
corrections = tuple(product((0, -1, 1), offsets, offsets))
inset = 6   # exclude rounded corners, border antialias and surrounding page colors


def require(ok, label):
    if not ok:
        raise ValueError(str(label))


def jpeg(path, digest=None):
    raw = path.read_bytes()
    fingerprint = sha(raw)
    if digest:
        require(fingerprint == digest, path.name)
    im = cv.imdecode(np.frombuffer(raw, np.uint8), cv.IMREAD_COLOR)
    require(im is not None, path.name)
    return im, fingerprint


def low_pass(img):
    # Same spatial filter on source and screenshot; suppress resampler, JPEG and chroma artifacts.
    return cv.GaussianBlur(img, (9, 9), 1.6)


@lru_cache(maxsize=256)
def samples(width, height):
    # Evaluate 1,200 evenly spaced positions strictly inside the media rectangle.
    ys = np.linspace(inset, height-1-inset, 25, dtype=np.float32)
    xs = np.linspace(inset, width-1-inset, 48, dtype=np.float32)
    return np.meshgrid(xs, ys)


@lru_cache(maxsize=512)
def coordinates(width, height, sw, sh):
    x, y = samples(width, height)
    coords_x, coords_y = [], []
    for d, dx, dy in corrections:
        factor = 1 + d / min(width, height)
        coords_x.append((x - (width-1)/2 - dx) / factor + (sw-1)/2)
        coords_y.append((y - (height-1)/2 - dy) / factor + (sh-1)/2)
    return cv.convertMaps(np.vstack(coords_x), np.vstack(coords_y), cv.CV_16SC2)


def project(img, natural, w, h):
    # Source JPEG stores coded pixels. The display aspect ratio may differ, e.g. 640x360 => 640x423.
    vw, vh = natural
    scale = max(w / vw, h / vh)
    sw, sh = round(scale * vw), round(scale * vh)
    view = cv.resize(img, (sw, sh), interpolation=cv.INTER_AREA)
    sample = cv.remap(low_pass(view), *coordinates(w, h, sw, sh), interpolation=cv.INTER_LINEAR)
    return sample.reshape((len(corrections), -1)), (sw, sh)


def distances(samples_by_transform, observed):
    data, fitted = samples_by_transform
    errors = cv.absdiff(data, np.broadcast_to(observed, data.shape))
    scores = cv.reduce(errors, 1, cv.REDUCE_AVG, dtype=cv.CV_32F).ravel()
    idx = int(np.argmin(scores))
    return float(scores[idx]), idx, float(scores[0])


def capture(item, meta, layout, frame, index, side, views):
    code = item['code']
    key = f'{code}-{layout}-{index+1}-{sides[side]}.jpg'
    rect = frame['rect'][side]
    left, top, right, bottom = rect['box']
    sample = meta['frames'][index]
    media = frame['media'][side]
    require(frame['images'][side] == 'studio/reference/screens/' + key, key)
    require(abs(media['pts'] - sample['pts']) < .00011 and
            abs(media['seconds'] - sample['seconds']) < .001 and
            abs(frame['seconds'] - sample['seconds']) < .001, 'timestamp ' + key)
    require((media['source'] == meta['source']) if not side else
            (f"cb-ref-{meta['sourceSHA256'][:32]}.mp4" in media['source']), 'source ' + key)
    img, digest = jpeg(screens / key)
    require([img.shape[1], img.shape[0]] == rect['size'] and 0 <= left < right <= img.shape[1]
            and 0 <= top < bottom <= img.shape[0] and rect['hit'] and rect['overflow'] <= 1, 'box ' + key)
    w, h = right - left, bottom - top
    tile = img[top:bottom, left:right].copy()
    sample_grid = cv.remap(low_pass(tile), *samples(w, h), interpolation=cv.INTER_LINEAR).reshape(-1)
    natural = tuple(media['size'])
    models = views(natural, w, h)
    target, best, baseline = distances(models[index], sample_grid)
    other, _, _ = distances(models[1-index], sample_grid)
    poster = distances(models[2], sample_grid)[0] if len(models) == 3 else None
    a = models[index][0][best].reshape(25, 48, 3).astype(np.float32)
    b = sample_grid.reshape(25, 48, 3).astype(np.float32)
    deviation = (b - a)
    texture = (np.abs(np.diff(deviation,axis=0)).mean() + np.abs(np.diff(deviation,axis=1)).mean()) / 2
    centered_a = a - a.mean(axis=(0,1))
    centered_b = b - b.mean(axis=(0,1))
    # Stabilized structural agreement. Uniform colors are evaluated by the separate raw MAE.
    agreement = (2 * (centered_a * centered_b).mean() + 25) / ((centered_a**2 + centered_b**2).mean() + 25)
    result = dict(structure=round(float(agreement),5), gradientMAE=round(float(texture),4), file=key, sha256=digest, box=rect['box'], natural=natural, cover=models[index][1],
                  seconds=media['seconds'], pts=media['pts'], sourceIndex=sample['index'], sourceFrameSHA256=sample['sha256'],
                  firstMAE=round(baseline, 4), mae=round(target, 4), correction=corrections[best],
                  otherMAE=round(other, 4), posterMAE=round(poster, 4) if poster is not None else None,
                  reasons=[])
    return result, tile[inset:-inset, inset:-inset].copy()


def audit_one(code):
    item = codes[code]
    meta = load(report / 'frames' / (code + '.json'))
    require(meta['sourceCommit'] == version and meta['code'] == code and meta['id'] == item['id']
            and meta['source'] == item['urls']['g'] and len(meta['frames']) == 2, code)
    refs = [jpeg(report / 'frames' / f['file'], f['sha256'])[0] for f in meta['frames']]
    require(all([v.shape[1], v.shape[0]] == [meta['width'], meta['height']] for v in refs), code)
    picture = item['source'].get('p')
    if picture:
        poster, _ = jpeg(cache / 'artwork' / picture, posters[picture]['sha256'])

    @lru_cache(maxsize=4)
    def views(natural, width, height):
        projected = [project(im, natural, width, height) for im in refs]
        if picture:
            projected.append(project(poster, poster.shape[1::-1], width, height))
        return projected

    rows, crops, incomplete = {}, {}, {}
    for layout in layouts:
        stem = code + '-' + layout
        try:
            raw = (screens / (stem + '.json')).read_bytes()
            doc = json.loads(raw)
            require(doc['code'] == code and doc['id'] == meta['id'] and len(doc['frames']) == 2, stem)
            group = []
            for index, frame in enumerate(doc['frames']):
                both = []
                for side in range(2):
                    entry, crops[layout, index, side] = capture(item, meta, layout, frame, index, side, views)
                    both.append(entry)
                group.append(both)
            rows[layout] = dict(sourcePixels=[meta['width'], meta['height']], sourceSHA256=meta['sourceSHA256'],
                                screenRecordSHA256=sha(raw), frames=group)
        except (OSError, KeyError, ValueError, IndexError) as exc:
            incomplete[stem] = str(exc)[:200]
    views.cache_clear()
    for layout, g in rows.items():
        peer = ('en' if layout.startswith('zh') else 'zh') + layout[2:]
        if peer not in rows:
            continue
        for i, frame in enumerate(g['frames']):
            for side, entry in enumerate(frame):
                other = rows[peer]['frames'][i][side]
                a, b = crops[layout, i, side], crops[peer, i, side]
                entry['localeMAE'] = round(cv.norm(a, b, cv.NORM_L1) / a.size, 4)
                score = entry['mae']
                if entry['localeMAE'] > 1 and score > other['mae'] + .5:
                    entry['reasons'].append('locale')
                if score > 18 or entry['gradientMAE'] > 6 or entry['structure'] < .90:
                    entry['reasons'].append('source')
                for field in ('posterMAE', 'otherMAE'):
                    v = entry[field]
                    if v is not None and score > v * 1.18 + .5:
                        entry['reasons'].append(field[:-3])
    return rows, incomplete


def main():
    require(len(codes) == 421 and source['version'] == version, 'catalog')
    layouts_out, incomplete, suspicious, scores = {}, {}, {}, []
    # Keep independent visual observations only while BOTH exact inputs match.
    reviews = load(output).get('reviews', {}) if output.is_file() else {}
    confirmed = {}
    pending_review = set()
    poster_count = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        for code, (rows, pending) in zip(codes, pool.map(audit_one, codes)):
            incomplete.update(pending)
            for layout, entry in rows.items():
                stem = code + '-' + layout
                layouts_out[stem] = entry
                for i, f in enumerate(entry['frames']):
                    for s, e in enumerate(f):
                        scores.append(e['mae'])
                        poster_count += int(e['posterMAE'] is not None)
                        review = reviews.get(e['file'])
                        if review and all(e[k] == review[k] for k in ('sha256', 'sourceFrameSHA256')):
                            confirmed[e['file']] = review
                        if e['reasons']:
                            if e['file'] not in confirmed or any(x in e['reasons'] for x in ('poster', 'other')):
                                pending_review.add(stem)
                            suspicious.setdefault(stem, []).append(dict(side=sides[s], frame=i+1,
                                causes=e['reasons'], mae=e['mae'], againstPoster=e['posterMAE'],
                                againstOther=e['otherMAE'], localeMAE=e.get('localeMAE')))
    summary = dict(templates=len(codes), expectedLayouts=len(codes)*4, layouts=len(layouts_out),
                   images=len(scores), flaggedLayouts=len(suspicious), pending=len(incomplete),
                   posterComparisons=poster_count, reviewedImages=len(confirmed), unresolved=len(pending_review),
                   maePercentiles={str(i):round(float(np.percentile(scores, i)), 4)
                                   for i in (25, 50, 90, 95, 99, 100)} if scores else {})
    method = dict(
        region='Use rect.box edges, browser natural dimensions and centered object-fit:cover, with a 6 CSS pixel inset.',
        metric='RGB MAE in 0–255 units over 48 × 25 samples after a 1.6 px Gaussian. Raw and aligned results retained.',
        alignment='Search centered size ±1 px on the short side and ±1 px translation in 0.5 px increments.',
        source='Review when MAE >18, adjacent-sample gradient MAE >6 or stabilized centered agreement <0.90. Check color and structure separately to account for video conversion, texture and antialiasing.',
        alternatives='Review if the poster or other timestamp beats the expected frame by 18% plus 0.5. A similar poster cannot be distinguished by pixels alone.',
        locale='Review if the same side across languages differs by >1 over the full inset and expected-frame MAE worsens by >0.5.',
        limitations='T170 has no poster in the pinned gallery. A source-frame match checks the cropped card, not the full film or project.')
    save(output, dict(version=version, auditSHA256=sha(Path(__file__).read_bytes()), summary=summary, method=method, suspicious=suspicious, incomplete=incomplete,
                      reviews=confirmed, unresolved=sorted(pending_review),
                      sides=sides, rows=layouts_out))
    print(summary)
    print('unresolved:', sorted(pending_review)[:60])
    print('pending:', list(incomplete.items())[:3])
    if incomplete or pending_review or len(scores) != len(codes) * 16:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
