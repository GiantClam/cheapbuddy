"""Assemble an offline QA-only replay from existing authenticated sample digests.

Reads only materialized files. The original receipt and build directories are
read-only. Re-run from the project with python3 -B studio/checks/film-replay.py.
"""
import argparse
from array import array
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import re
import stat
import subprocess
import sys

root = Path(__file__).resolve().parents[2]
studio = root / 'test-results/studio'
films = studio / 'films'
tools = root / '.local/bin'
output = root / '.local/film-replay'
dataless = getattr(stat, 'SF_DATALESS', 0x40000000)


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def available(path):
    try:
        state = path.lstat()
    except FileNotFoundError:
        return False
    return (stat.S_ISREG(state.st_mode) and not getattr(state, 'st_flags', 0) & dataless
            and path.resolve() == path)


def read(path):
    if not available(path):
        raise FileNotFoundError('Missing or not materialized: ' + str(path))
    return path.read_bytes()


def store(path, blob):
    assert path.parent.parent == output and path.parent.resolve() == path.parent
    temp = path.with_suffix(path.suffix+'.part')
    assert not temp.is_symlink() and not path.is_symlink()
    temp.write_bytes(blob)
    temp.replace(path)
    assert digest(read(path)) == digest(blob)


def locate(paths, expected):
    for path in paths:
        if available(path):
            data = read(path)
            if digest(data) == expected:
                return path, data
    raise FileNotFoundError('No materialized original matching '+expected+' for '+str(paths[0]))


def inspect(path, row):
    code = row['code']
    args = ['-v', 'error', '-protocol_whitelist', 'file', '-threads', '1']
    probe = subprocess.check_output([
        tools/'ffprobe', *args, '-count_frames', '-show_entries',
        'stream=codec_type,codec_name,avg_frame_rate,width,height,channels,sample_rate,duration,nb_read_frames',
        '-of', 'json', path], timeout=40)
    streams = json.loads(probe)['streams']
    kinds = {s['codec_type']:s for s in streams}
    assert len(streams) == 3 and {k:s['codec_name'] for k, s in kinds.items()} == {
        'video':'h264', 'audio':'aac', 'subtitle':'mov_text'}, code
    video = kinds['video']
    assert (video['width'], video['height']) == (row['width'], row['height']), code
    assert video['avg_frame_rate'] == '24/1' and int(video['nb_read_frames']) == row['frames'] == 24*row['duration'], code
    assert all(int(s['nb_read_frames']) > 0 for s in streams), code
    assert all(abs(float(kinds[k]['duration']) - row['duration']) < .1 for k in ('video', 'audio')), code
    # Verify the H.264 elementary stream against the original Annex B digest.
    # No remuxed content is saved. The PCM is decoded only to measure signal.
    result = subprocess.run([
        tools/'ffmpeg', '-nostdin', '-xerror', *args, '-i', path,
        '-map', '0:a:0', '-ar', '8000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 's16le', 'pipe:1',
        '-map', '0:v:0', '-c:v', 'copy', '-bsf:v', 'h264_mp4toannexb',
        '-f', 'hash', '-hash', 'sha256', 'pipe:2'], capture_output=True, timeout=40, check=True)
    assert result.stderr.strip() == ('SHA256='+row['videoSHA256']).encode(), code
    samples = array('h', result.stdout)
    if sys.byteorder != 'little':
        samples.byteswap()
    peak = max(map(abs, samples))
    audible = sum(abs(n) > 256 for n in samples)
    # Use the original QA renderer's mono 8 kHz measurement and peak threshold.
    assert peak > 500 and audible > 8000*.05, (code, peak, audible)
    return streams, peak, audible


def poster(code, assets, video):
    candidates = assets.get(code, [])
    original = films/code/'0.jpg'
    if available(original):
        data = read(original)
        if not candidates or any(digest(data).startswith(p.stem[-16:]) for p in candidates):
            return original, data
    for path in candidates:
        if available(path):
            data = read(path)
            if digest(data).startswith(path.stem[-16:]):
                return path, data
    first = subprocess.check_output([
        tools/'ffmpeg', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file',
        '-threads', '1', '-i', video, '-map', '0:v:0', '-frames:v', '1',
        '-an', '-sn', '-q:v', '2', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1'], timeout=30)
    return None, first


def build(row, hashes, folders, posters):
    code = row['code']
    assert re.fullmatch('T[0-9]{3}', code) and row['engine'] == 'code'
    assert hashes['mp4'] == row['sha256']
    assert all(re.fullmatch('[0-9a-f]{64}', hashes[k]) for k in ('mp4', 'vtt'))
    sample = 'cb-clip-'+code+'-'+hashes['mp4'][:16]+'-'+hashes['vtt'][:10]
    video, data = locate([films/code/'film.mp4']+[f/(sample+'.mp4') for f in folders], hashes['mp4'])
    captions, vtt = locate([films/code/'captions.vtt']+[f/(sample+'.vtt') for f in folders], hashes['vtt'])
    assert len(data) == row['bytes'] and vtt.startswith(b'WEBVTT') and row['voice'] in vtt.decode(), code
    streams, peak, audible = inspect(video, row)
    cover, jpeg = poster(code, posters, video)
    assert jpeg.startswith(b'\xff\xd8') and jpeg.endswith(b'\xff\xd9'), code
    paths = dict(mp4=str(video.relative_to(root)), vtt=str(captions.relative_to(root)),
                 poster=str(cover.relative_to(root)) if cover else None)
    doc = {k:row[k] for k in ('code','id','engine','family','width','height','duration','frames',
                              'sha256','videoSHA256','bytes','title','voice','referenceOnly')}
    doc.update(qaReplay=True, sources=paths, streams=streams, speechPeak=peak, peakSampleRate=8000, samplesOver256=audible,
               captionsSHA256=digest(vtt), posterSHA256=digest(jpeg),
               posterOrigin='verified-sample' if cover else 'decoded-first-frame')
    dest = output / code
    dest.mkdir(exist_ok=True)
    for name, raw in [('film.mp4', data), ('captions.vtt', vtt), ('0.jpg', jpeg),
                      ('film.json', (json.dumps(doc, ensure_ascii=False, indent=1)+'\n').encode())]:
        store(dest/name, raw)
    return paths, peak


def main():
    if not __debug__:
        raise RuntimeError('Verification requires assertions. Disable Python optimization.')
    opts = argparse.ArgumentParser(description=__doc__)
    opts.add_argument('--jobs', type=int, default=4)
    opts.add_argument('codes', nargs='*')
    args = opts.parse_args()
    rows = {r['code']:r for r in json.loads(read(films/'manifest.json')) if r['film']}
    hashes = json.loads(read(studio/'clip-downloads.json'))['verified']
    assert len(rows) == 544 and set(hashes) == set(rows) and set(args.codes).issubset(rows)
    folders = sorted((root/'.local/runtime/build').glob('cheapbuddy*/assets'),
                     key=lambda p:(p.parent.name != 'cheapbuddy-verified', p))
    posters = {}
    for folder in folders:
        for path in folder.glob('cb-poster-*.jpg'):
            match = re.fullmatch(r'cb-poster-(T[0-9]{3})-[0-9a-f]{16}\.jpg', path.name)
            if match:
                posters.setdefault(match[1], []).append(path)
    output.mkdir(exist_ok=True)
    assert output.resolve() == output
    counts, peaks, failed = Counter(), [], []
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        jobs = {c:pool.submit(build, rows[c], hashes[c], folders, posters)
                for c in (sorted(set(args.codes)) or rows)}
        for i, (code, task) in enumerate(jobs.items(), 1):
            try:
                paths, peak = task.result()
                peaks.append(peak)
                for name, path in paths.items():
                    counts[(name, 'derived' if path is None else 'test' if path.startswith('test-results/') else 'assets')] += 1
            except Exception as exc:
                failed.append(code)
                print(code, repr(exc)[:240], flush=True)
            if i % 100 == 0:
                print(i, 'processed, failed', len(failed), flush=True)
    print('Verified', len(peaks), 'lowest speech peak', min(peaks, default=0), counts, 'failures', failed)
    return int(bool(failed))


if __name__ == '__main__':
    raise SystemExit(main())
