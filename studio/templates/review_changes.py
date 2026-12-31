"""Verify the full history and publish a local before/after index over all revised shots."""
import json,hashlib,re
from pathlib import Path
src=Path(__file__).resolve().parent
films=src.parents[1]/'test-results/studio/films'
proof=films/'quality'
def read(p):return json.loads(p.read_text())
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def save(p,d):p.write_text(json.dumps(d,ensure_ascii=False,indent=1)+'\n')
current={r['code']:r for r in read(films/'manifest.json') if r['film']}
first=read(proof/'updated.json')
second=read(proof/'second/changed.json')
third=read(proof/'third/changed.json')
assert len(first)==7 and len(second)==19 and len(third)==53
merged=dict(sorted({**second,**third}.items()))
assert len(merged)==72 and set(merged).isdisjoint(first)
initial=read(proof/'before/manifest-hashes.json')
full={**first,**merged}
assert {k for k,v in initial.items() if v!=current[k]['sha256']}==set(full)
assert {file.stem for file in (src/'shots').glob('T*.mjs')}==set(full)
for k,r in full.items():
    assert sha(films/k/'film.mp4')==r['after']==current[k]['sha256']==read(films/k/'receipt.json')['sha256']
    assert r['before']==initial[k]
    assert (src/f'shots/{k}.mjs').read_text() in (films/k/'index.html').read_text()
    if k in merged:
        previous='second' if k in second else 'third'
        assert sha(proof/previous/'before'/k/'film.mp4')==r['before']
save(proof/'changed.json',merged)
raw=read(proof/'second/before/overlap.json')
mid=read(proof/'second/overlap.json')
latest=read(proof/'third/overlap.json')
assert [sum(r['large'] for r in rows) for rows in (raw,mid,latest)]==[61,41,0]
doc=['# 62 组共享预览与 72 条新样片','',
'第一次重画 7 条后，1,610 张预览中有 62 组跨模板完全相同。对命中的每个镜头，在镜头内部 15% 至 85% 的范围内，每隔 5% 取一帧，共 15 帧。从 MP4 解码为 96 × 54 RGB 后，逐对比较不同项目，按各自分镜相对位置对齐。重画后时长、镜头数量和画幅可能变化，原预览位置只作查找新分镜的索引。竖屏对比会被缩放到同样的采样栅格，实际长宽比以样片为准。','',
'本地筛查阈值为每通道平均绝对差小于 4 的样本至少 12 帧，且 15 帧中至少 90% 的像素各通道差均不超过 8，通道范围 0 到 255。一组中只要一对命中，就保留整组。各阶段表格记录同组中相似帧最多的一对，含每个时点和各对差值的原始数据见[初查](second/before/overlap.json)、[第二轮](second/overlap.json)和[第三轮](third/overlap.json)。该阈值用于定位大面积复用，不是风格通过标准。调色、裁切和镜头错位都会影响差值，已另按条目说明检查实际画面。','',
'初查有 59 组主画面持续重复，另有第 1 和第 62 组促销条带持续重复，两组都按主画面处理。第 16 组是 T049 手表和 T121 山脊进入第二个镜头时共用的起始过渡，后续 15 个时点没有一帧命中。没有为改变哈希改掉这处共用切换。第 47、49、58 组虽然预览时间也落在切换处，之后仍重复，已重画。','',
'第二轮改了 19 条，持续重复的 61 组降至 41 组。第三轮改了 53 条，原 62 组中没有再命中持续重复的画面。[最终预览扫描](shared.json)仍有一组共用起帧。这里只跟踪此前相同的预览，不覆盖全库所有任意片段配对。不同编码、不同文件哈希和本机交付回执均不能证明全部风格独立合格。','',
'[第二、三轮合并变更](changed.json) · [此前七项](updated.json) · [镜头比对脚本](../../../../studio/templates/shared_shots.py) · [本地交付核验](../verification.md)','',
'## 逐组结果','',
'| 组号 | 初查文件及画面 | 初查类别 | 初查相似帧 | 第二轮 | 第三轮 |',
'| --- | --- | --- | --- | --- | --- |']
for a,b,c in zip(raw,mid,latest):
    assert a['group']==b['group']==c['group']
    files='、'.join(x['file'][:6]+' '+x['shot'] for x in a['inputs'])
    results=[str(max(p['similarFrames'] for p in r['pairs']))+'/15' for r in (a,b,c)]
    doc.append('| '+' | '.join([str(a['group']),files,a['category'],*results])+' |')
doc.extend(['','## 逐片复核','','第二、三轮仅重新编码表内 72 项，保留旧 MP4、源码、分镜和原回执。另 472 条视频与上一轮一致，包含已改过的 7 条。所有演示均使用本地原创图形和旁白。未复用或验证外部片源、受限人物和品牌、原版音乐、付费上游、真实通话或真实发布。','',
'- T066 缺原说明要求的实景合成素材，改用兔形遮罩内的自绘山村。T096 统计为本地计数练习，T122 使用解析球面和光照示意。T061 只有视觉节拍和朗读，未制作节奏配乐。',
'- T245、T321 为虚构数据。T248、T344 等只演示界面，费率不明的选项未开放。T351 的区分存储、T378 的发送和 T380 的听写均只发生在画面中。',
'- T386、T466、T470、T501 使用自绘插图或服装人台，未验实拍和品牌一致性。T487 的挂签在入画时有过渡裁切，落定后可读。T527 为虚构剪报。',
'- T505、T512、T552 使用 270 × 480 竖版。T551 按 12 秒展示包装、价格、清单和尾卡。T552 按 15 秒展示两版音箱轮廓与横向比较，商家参数标记待核。两条均缺商家实拍、规范报价和商业验收，促销价签及日期只作演示。','',
'| 编号 | 样片 | 本次分镜 | 前后抽帧 | 证据 |','|---|---|---|---|---|'])
for k in merged:
    phase='second' if k in second else 'third'
    r=current[k]
    cuts=' → '.join(r['cuts'])
    doc.append(f"| {k} | [{r['title']}](../{k}/film.mp4) | {cuts} | [前]({phase}/before/{k}.jpg) · [后]({phase}/{k}.jpg) | [旧片]({phase}/before/{k}/film.mp4) · [说明](../{k}/TIMELINE.md) · [回执](../{k}/receipt.json) |")
doc+=['','## 第三轮动作抽帧','','每条在片长的 12.5%、37.5%、62.5% 和 87.5% 各取一帧。以下各行按从上到下的顺序列出编号。','']
for row in (proof/'third/strips.log').read_text().splitlines():
    file,*names=row.split()
    doc.append('- ['+'、'.join(names)+'](third/'+file+')')
target=proof/'review.md'
target.write_text('\n'.join(doc)+'\n')
links=re.findall(r'\]\(([^)]+)\)',target.read_text())
for link in links:assert (proof/link).is_file(),link
print('checked links',len(links),'revised after first round',len(merged),'unchanged',len(current)-len(merged))
print(' '.join(merged))
