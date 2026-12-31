"""Extract original frames from verified, silent Fari grid MP4s only.

Run after reference_grid.py. Missing grid receipts remain pending. Re-running
verifies source and JPEG hashes and resumes interrupted work, with --force to
repeat the decoding. A pair with no motion is recorded honestly as such.
"""
import argparse
import io
import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageChops, ImageStat
from reference_catalog import cache, load, project, report, save, sha, version

dest = report / 'frames'
algorithm = 'grid-pts-v1'


def probe(path, receipt):
    raw = subprocess.check_output([
        project / '.local/bin/ffprobe', '-v', 'error', '-protocol_whitelist', 'file',
        '-show_entries', 'packet=pts_time,duration_time,stream_index:stream=index,codec_name,codec_type,width,height,nb_frames,start_time',
        '-of', 'json', path
    ], timeout=25)
    info = json.loads(raw)
    assert all(s['codec_type'] in ('video', 'data') for s in info['streams'])
    stream, = [s for s in info['streams'] if s['codec_type']=='video']
    for key in ('width', 'height', 'nb_frames', 'codec_type', 'codec_name'):
        assert stream[key] == receipt[key], (stream, receipt)
    assert stream['codec_type'] == 'video' and stream['codec_name'] == 'h264'
    start = float(stream['start_time'])
    pts = sorted((float(p['pts_time']), float(p['duration_time'])) for p in info['packets']
                 if p['stream_index'] == stream['index'])
    assert 2 <= len(pts) == int(stream['nb_frames']) <= 2400
    assert all(delta > 0 for _, delta in pts)
    assert all(abs(a + delta - b) < 0.00001 for (a, delta), (b, _) in zip(pts, pts[1:]))
    assert pts[0][0] == start and abs(sum(pts[-1]) - start - float(receipt['duration'])) < 0.00001
    return pts


def decode(path, size, indexes):
    selection = '+'.join('eq(n\\,%d)' % i for i in indexes)
    raw = subprocess.check_output([
        project / '.local/bin/ffmpeg', '-v', 'error', '-nostdin', '-xerror', '-threads', '1',
        '-protocol_whitelist', 'file', '-i', path, '-map', '0:v:0', '-an', '-sn', '-dn',
        '-filter_threads', '1', '-vf', 'select=' + selection, '-fps_mode', 'passthrough',
        '-pix_fmt', 'rgb24', '-threads', '1', '-f', 'rawvideo', 'pipe:1'
    ], timeout=30)
    length = size[0] * size[1] * 3
    assert len(raw) == length * len(indexes)
    return {n: Image.frombytes('RGB', size, raw[j*length:(j+1)*length]) for j, n in enumerate(indexes)}


def delta(a, b):
    r, g, b = ImageChops.difference(a, b).split()
    buckets = ImageChops.lighter(ImageChops.lighter(r, g), b).histogram()
    return dict(changedPixels=sum(buckets[1:]), over32=sum(buckets[33:]),
                meanDelta=round(sum(i*n for i, n in enumerate(buckets)) / sum(buckets), 6))


def select_pair(path, size, pts):
    def at(percent):
        # Some streams start at 50 or 100 ms. Chrome's seek clock uses
        # the original presentation time, including that initial offset.
        t = round(pts[0][0] + (sum(pts[-1]) - pts[0][0]) * percent / 100, 6)
        return max(i for i, (p, _) in enumerate(pts) if p <= t)

    def measure(a, b):
        quality = min(std[a], std[b])
        diff = delta(images[a], images[b])
        return dict(indexes=[a, b], minDeviation=quality, **diff)

    first, last = at(20), at(65)
    if first == last:
        first, last = 0, len(pts)-1
    images = decode(path, size, [first, last])
    std = {i: round(max(ImageStat.Stat(im).stddev), 4) for i, im in images.items()}
    default = measure(first, last)
    choices = [default]
    if default['minDeviation'] <= 1 or default['over32'] < 0.001*size[0]*size[1]:
        more = sorted({at(p) for p in (0, 6, 12, 32, 45, 54, 77, 89, 98)} - set(images))
        if more:
            extra = decode(path, size, more)
            images.update(extra)
            std.update({i: round(max(ImageStat.Stat(im).stddev), 4) for i, im in extra.items()})
        # Prefer two nonblank observations with visible differences. Preserve
        # identical or low-contrast outcomes when that is what Fari serves.
        choices.extend(measure(a, b) for a in sorted(images) for b in sorted(images)
                       if b-a >= len(pts)*0.15 and (a, b) != (first, last))
    best = max(choices, key=lambda d: (d['minDeviation'] > 1, d['over32'], d['meanDelta']))
    return [(i, images[i], std[i]) for i in best['indexes']], default, best, sorted(images)


def capture(row, force):
    code = row['code']
    assert re.fullmatch(r'T[0-9]{3}', code)
    receipt_path = report / 'grid' / (code+'.json')
    if not receipt_path.exists():
        return 'pending'
    receipt = load(receipt_path)
    filename = row['source']['g']
    part = re.fullmatch(r'[a-zA-Z0-9_.-]+-([a-f0-9]{8})\.mp4', filename)
    assert part and receipt['code'] == code and receipt['id'] == row['id'] and receipt['url'] == row['urls']['g']
    path = cache / 'grid' / filename
    assert path.resolve() == path and path.stat().st_size == receipt['bytes']
    checksum = sha(path.read_bytes())
    assert checksum == receipt['sha256'] and checksum.startswith(part[1])
    target = dest / (code+'.json')
    names = [code+'-a.jpg', code+'-b.jpg']
    if not force and target.is_file():
        try:
            data = load(target)
            if (data['algorithm'] == algorithm and data['sourceCommit'] == version and
                    data['sourceSHA256'] == checksum and data['id'] == row['id'] and data['code'] == code and
                    data['source'] == receipt['url'] and [f['file'] for f in data['frames']] == names and
                    all(sha((dest / f['file']).read_bytes()) == f['sha256'] for f in data['frames'])):
                return 'verified'
        except (FileNotFoundError, ValueError, TypeError, KeyError):
            pass
    size = (receipt['width'], receipt['height'])
    pts = probe(path, receipt)
    chosen, default, best, checked = select_pair(path, size, pts)
    frames = []
    for name, (i, image, dev) in zip(names, chosen):
        buffer = io.BytesIO()
        image.save(buffer, format='JPEG', quality=95, subsampling=0)
        raw = buffer.getvalue()
        tmp = dest / (name+'.tmp')
        tmp.write_bytes(raw)
        tmp.replace(dest / name)
        p, step = pts[i]
        assert 0 < p+step/2 < float(receipt['duration'])
        frames.append(dict(file=name, seconds=round(p+step/2, 7), index=i, pts=p, duration=step,
                           sha256=sha(raw), rgbSHA256=sha(image.tobytes()), deviation=dev))
    assert frames[0]['seconds'] < frames[1]['seconds']
    save(target, dict(code=code, id=row['id'], kind='grid', sourceCommit=version,
                      source=receipt['url'], sourceSHA256=checksum, width=size[0], height=size[1],
                      duration=float(receipt['duration']), frameCount=len(pts), algorithm=algorithm,
                      sampledIndexes=checked, initialPair=default, frames=frames, **best))
    return 'captured'


def check_browser(rows):
    """Cross-check the exact seek time against Chrome's compositor and pixels."""
    import base64
    import csv
    from playwright.sync_api import sync_playwright

    def b64(path):
        return base64.b64encode(path.read_bytes()).decode('ascii')

    js = r"""async ({video, frames, width, height}) => {
  const player=document.querySelector('video')
  const canvas=document.querySelector('canvas')
  canvas.width=width; canvas.height=height
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  const readPixels=source=>{
    ctx.drawImage(source,0,0,width,height)
    return ctx.getImageData(0,0,width,height).data
  }
  const expected=await Promise.all(frames.map(async frame=>{
    const img=new Image()
    img.src='data:image/jpeg;base64,'+frame.jpeg
    await img.decode()
    if(img.naturalWidth!==width||img.naturalHeight!==height)throw Error('JPEG dimensions')
    return readPixels(img)
  }))
  const seen=[]
  let id
  function onFrame(_,meta){
    seen.push(meta.mediaTime)
    id=player.requestVideoFrameCallback(onFrame)
  }
  function wait(type){
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Video '+type+' timeout')),2500)
      player.addEventListener(type,()=>{clearTimeout(timer);resolve()},{once:true})
    })
  }
  let result=[]
  try {
    id=player.requestVideoFrameCallback(onFrame)
    const ready=wait('loadeddata')
    player.src='data:video/mp4;base64,'+video
    await ready
    if(!player.videoWidth||!player.videoHeight)
      throw Error('Video size '+player.videoWidth+'x'+player.videoHeight)
    for(let i=0;i<frames.length;i++){
      const frame=frames[i], done=wait('seeked')
      player.currentTime=frame.seconds
      await done
      const start=performance.now()
      while(Math.abs((seen.at(-1)??-1)-frame.pts)>.0001 && performance.now()-start<350)
        await new Promise(requestAnimationFrame)
      const actual=readPixels(player), ref=expected[i]
      let diff=0, over32=0
      for(let j=0;j<ref.length;j+=4){
        const r=Math.abs(ref[j]-actual[j]),g=Math.abs(ref[j+1]-actual[j+1]),b=Math.abs(ref[j+2]-actual[j+2])
        diff+=r+g+b
        if(Math.max(r,g,b)>32)over32++
      }
      result.push({naturalWidth:player.videoWidth,naturalHeight:player.videoHeight,actual:player.currentTime,pts:seen.at(-1),
          mae:diff/(3*width*height),over32:over32/(width*height)})
    }
    return result
  } finally {
    player.cancelVideoFrameCallback(id)
    player.removeAttribute('src');player.load()
  }
}"""
    bad = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        page = browser.new_page()
        page.set_content('<video muted playsinline></video><canvas hidden></canvas>')
        out = dest / ('browser-seek.csv' if len(rows) == 421 else 'browser-seek-subset.csv')
        with out.open('w', newline='') as stream:
            log = csv.writer(stream)
            log.writerow(['code', 'index', 'seconds', 'actualSeconds', 'pts', 'chromePTS', 'rgbMAE',
                          'ratioOver32', 'width', 'height', 'naturalWidth', 'naturalHeight', 'browser',
                          'sha256', 'sourceSHA256', 'timingMatched'])
            try:
                for i, code in enumerate(rows, 1):
                    data = load(dest / (code+'.json'))
                    path = cache / 'grid' / rows[code]['source']['g']
                    frames = [dict(f, jpeg=b64(dest/f['file'])) for f in data['frames']]
                    clips = page.evaluate(js, dict(video=b64(path), frames=frames,
                                                   width=data['width'], height=data['height']))
                    assert len(clips) == len(frames) == 2
                    for frame, clip in zip(frames, clips):
                        match = (abs(clip.get('pts', -1) - frame['pts']) < 0.0001 and
                                 abs(clip['actual'] - frame['seconds']) < 0.0001)
                        if not match:
                            bad.append((code, frame['index']))
                        log.writerow([code, frame['index'], frame['seconds'], clip['actual'], frame['pts'],
                                      clip.get('pts'), round(clip['mae'], 6), round(clip['over32'], 7),
                                      data['width'], data['height'], clip['naturalWidth'], clip['naturalHeight'],
                                      browser.version, frame['sha256'], data['sourceSHA256'], match])
                    if i % 50 == 0:
                        print('Chrome', i, 'timing mismatches', len(bad), flush=True)
                        stream.flush()
            finally:
                browser.close()
    print('Chrome', len(rows), 'timing mismatches', bad)
    return int(bool(bad))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('codes', nargs='*')
    parser.add_argument('--jobs', type=int, default=3)
    parser.add_argument('--force', action='store_true')
    parser.add_argument('--check-chrome', action='store_true', help='Verify mediaTime and compare browser pixels to each JPEG')
    args = parser.parse_args()
    catalog = load(report / 'catalog.json')
    assert catalog['version'] == version
    rows = {k:v for k, v in catalog['rows'].items() if v['kind']=='grid'}
    assert len(rows)==421 and set(args.codes).issubset(rows)
    dest.mkdir(parents=True, exist_ok=True)
    assert dest.resolve() == dest
    summary = dict(verified=0, captured=0, pending=0, failed=0)
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        workers = {k:pool.submit(capture, rows[k], args.force) for k in (sorted(set(args.codes)) or rows)}
        for n, (code, job) in enumerate(workers.items(), 1):
            try:
                status = job.result()
            except Exception as err:
                status = 'failed'
                print(code, repr(err)[:340], flush=True)
            summary[status] += 1
            if n % 50 == 0:
                print(n, summary, flush=True)
    print(summary)
    if args.check_chrome and not summary['failed'] and not summary['pending']:
        return check_browser({k:rows[k] for k in workers})
    return int(summary['failed'] > 0 or summary['pending'] > 0)


if __name__ == '__main__':
    raise SystemExit(main())
