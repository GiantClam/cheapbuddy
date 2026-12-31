"""Validate local media and write one evidence row for each online template."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import csv, json, hashlib, subprocess, collections, re
root=Path(__file__).resolve().parents[2]
work=root/'.local/remix'
output=root/'test-results/remix'
source=root/'studio/fari/services'
version='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
ffprobe=root/'.local/bin/ffprobe'
ffmpeg=root/'.local/bin/ffmpeg'
def read(file):return json.loads(file.read_bytes())
def digest(file):return hashlib.sha256(file.read_bytes()).hexdigest()
def identify(url,decode=True):
    assert re.fullmatch(r'/chat/remix/media/[a-z0-9-]+\.(jpg|mp4|png|webp)',url)
    path=work/'media'/url.split('/')[-1]
    assert not path.is_symlink()
    streams=json.loads(subprocess.check_output([ffprobe,'-v','error','-protocol_whitelist','file',
        '-show_entries','stream=codec_type,codec_name,duration,nb_frames,width,height','-of','json',path]))['streams']
    track,=streams
    assert track['codec_type']=='video' and track['height']>0 and track['width']>0
    info={'file':path.name,'sha256':digest(path),'bytes':path.stat().st_size,**track}
    if decode:
        command=[ffmpeg,'-v','error','-xerror','-threads','1','-protocol_whitelist','file','-i',path,'-an']
        if url.endswith('.mp4'):
            assert track['codec_name']=='h264' and 0<float(track['duration'])<120
            frames=int(track['nb_frames'])
            assert frames>3
            first,last=frames//6,(frames*5)//6
            data=subprocess.check_output(command+['-vf',f'select=eq(n\\,{first})+eq(n\\,{last})','-fps_mode','vfr',
                '-threads','1','-f','framehash','-hash','sha256','-']).decode()
            hashes=[i.rsplit(',',1)[-1].strip() for i in data.splitlines() if not i.startswith('#')]
            assert len(hashes)==2 and len(set(hashes))==2, (path.name,hashes)
            info.update(samples=[{'frame':k,'sha256':v} for k,v in zip([first,last],hashes)])
        else:subprocess.check_call(command+['-f','null','-'])
    return info
def seeds():
    data={}
    for path in sorted((source/'gateway/migrations').glob('*.up.sql')):
        for m in re.finditer(r'\$(catalog|replication|payload)\$(.*?)\$\1\$',path.read_text(),re.S):
            item=json.loads(m[2])
            for row in item if type(item)==list else [item]:
                data[row['slug']]=path.name
    return data

catalog=read(work/'catalog.json')
manifest=read(source/'web/src/lib/template-preview-manifest.json')
sql=seeds()
def inspect(row):
    slug=row['slug']
    p=json.loads(row['default_params'])
    r=p.get('replication',{})
    recipe=row['workflow']
    entry=manifest.get(slug)
    sourceType='source-grid' if entry else 'public-video-track'
    original=sql.get(slug,'public-quick' if r else 'public-legacy')
    sources={k:identify(url) for k,url in [('poster',row['preview_url']),('full',row['detail_url']),('video',row['driving_video_url']),
        ('first',r.get('scene_image_url')),('last',r.get('last_scene_image_url'))] if url}
    if 'video' not in sources:sourceType='missing'
    return {'id':row['id'],'slug':slug,'position':row['position']+1,
        'zh':row['localized_names']['zh-CN'],'en':row['localized_names']['en'],
        'category':row.get('category',{}).get('slug',''),'seed':original,'workflow':recipe['kind'],
        'version':recipe.get('version'),'slot_source':recipe['slotSource'],'slots':recipe['slots'],
        'slot_ids':','.join(str(i['slot_index']) for i in row['structure']['character_slots']),
        'slot_types':','.join(i.get('kind') or i.get('slot_type') or 'unknown' for i in row['structure']['character_slots']),
        'image_model':row['models']['image'],'video_model':row['models']['video'],'policy':row['models']['policy'],
        'fixed_soundtrack':recipe['fixed_soundtrack'],'needs_source_video':recipe.get('sourceVideoRequired',False),
        'unpublished_last':recipe.get('privateLastFrame',False),'rate_available':False,
        'media':sourceType,'seconds':sources.get('video',{}).get('duration'),'original_target_ms':row['target_duration_ms'],
        'poster_sha256':sources['poster']['sha256'],'video_sha256':sources.get('video',{}).get('sha256'),
        'resources':sources}

if __name__=='__main__':
    assert len(catalog)==len({row['id'] for row in catalog})==len({row['slug'] for row in catalog})==161
    with ThreadPoolExecutor(max_workers=3) as pool:rows=list(pool.map(inspect,catalog))
    special=[identify('/chat/remix/media/amor-a-primeira-vista-'+name+'.webp') for name in
        ['first','last']+['shot-'+str(n) for n in range(1,9)]]
    summary={k:dict(collections.Counter(row[k] for row in rows)) for k in
        ['media','slot_source','slots','image_model','video_model','workflow','category','fixed_soundtrack','unpublished_last']}
    report={'commit':version,'public_api':'https://web.farivideo.com/api/v1/templates?view=studio&limit=24&offset=0',
        'web_list_sha256':digest(work/'publicWeb.json'),'studio_list_sha256':digest(work/'publicCards.json'),
        'catalog_sha256':digest(work/'catalog.json'),'summary':summary,'rows':rows,'storyboard':special}
    output.mkdir(parents=True,exist_ok=True)
    (output/'catalog.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    with (output/'catalog.csv').open('w',encoding='utf-8-sig',newline='') as out:
        writer=csv.DictWriter(out,fieldnames=[k for k in rows[0] if k!='resources'],extrasaction='ignore')
        writer.writeheader();writer.writerows(rows)
    print(json.dumps(summary,ensure_ascii=False))
    assert 'missing' not in summary['media'],'Some videos are not yet available'
