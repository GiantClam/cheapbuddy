// CheapBuddy adaptation of Tokvi's composer, media upload and H3 usage help.
import { useEffect, useRef, useState } from 'react';
import { fields, fileMime, formats, media, message, modelName, modes, money, ratios } from './studio.js';
import { Icon } from './ui.jsx';

// Original files live only in this page and are released with their draft.
const originals = new WeakMap();
function Attachment({ api, item, kind, t }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let src;
    async function show() {
      const file = originals.get(item) || await api.request('uploads/' + kind + '/' + encodeURIComponent(item.id) + '/content',
        { binary: true, signal: controller.signal });
      if (!controller.signal.aborted) {
        src = URL.createObjectURL(file);
        setUrl(src);
      }
    }
    show().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [api, item, kind]);
  if (failed) return <small>{t('无法预览此素材', 'Preview unavailable')}</small>;
  if (!url) return null;
  const props = { src: url, onError: () => setFailed(true) };
  if (kind === 'image') return <img alt={item.name} {...props} />;
  const Player = kind;
  return <Player controls preload="metadata" playsInline aria-label={item.name} {...props} />;
}

function Uploads({ api, draft, locked, t, update, setUploading }) {
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const busy = useRef(null);
  useEffect(() => () => busy.current?.abort(), []);
  const { uploads } = draft;
  async function add(key, files) {
    if (busy.current || locked || !files.length) return;
    const [, , kind, limit] = media[key];
    const [accept, max] = formats[kind];
    if (files.length + uploads[key].length > limit) {
      setError(t('请按剩余可用数量选择文件。', 'Too many files for this input.'));
      return;
    }
    if (files.some(file => !file.size || file.size > max * 1e6 ||
      !accept.split(',').includes(fileMime(file)))) {
      setError(message('INVALID_MEDIA', t));
      return;
    }
    setError('');
    setUploading(true);
    const controller = new AbortController();
    busy.current = controller;
    const items = [...uploads[key]];
    try {
      for (const file of files) {
        setProgress(t('正在检查并上传', 'Checking and uploading') + ' · ' + file.name);
        const item = await api.request('uploads?kind=' + kind, { file, signal: controller.signal });
        if (controller.signal.aborted) break;
        const saved = { id: item.id, name: file.name, expiresAt: item.expiresAt };
        originals.set(saved, file);
        items.push(saved);
        update({ uploads: { ...uploads, [key]: [...items] } });
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(message(err.code || 'MEDIA_UPLOAD_FAILED', t));
    } finally {
      setProgress('');
      busy.current = null;
      setUploading(false);
    }
  }
  return <div className="attachments">
    <div className="drop-grid">
      {fields[draft.mode].map(key => {
        const [zh, en, kind, limit] = media[key];
        const [accept, max, extensions] = formats[kind];
        const items = uploads[key];
        return <div key={key}>
          <label className="drop-area" onDragOver={e => e.preventDefault()}
            onDrop={e => { e.preventDefault(); add(key, Array.from(e.dataTransfer.files)); }}>
            <input type="file" accept={accept} multiple={limit > 1} disabled={locked || items.length === limit}
              aria-label={t(zh, en)} onChange={e => { add(key, Array.from(e.target.files)); e.target.value = ''; }} />
            <span><Icon name="upload" size={15}/>{t(zh, en)} <small>{items.length}/{limit}</small></span>
            <small>{extensions} · {max} MB</small>
          </label>
          {items.map((item, index) => <div key={item.id} className="attachment">
            {Date.parse(item.expiresAt) > Date.now() && <Attachment {...{ api, item, kind, t }}/>}
            <div className="upload-item">
            <span title={item.name}>{index + 1}. {Date.parse(item.expiresAt) <= Date.now() && t('已过期 · ', 'Expired · ')}{item.name}</span>
            <button type="button" disabled={locked} aria-label={t('移除 ', 'Remove ') + item.name} onClick={() => {
              setError('');
              update({ uploads: { ...uploads, [key]: items.filter(other => other.id !== item.id) } });
            }}><Icon name="close" size={14} /></button>
            </div>
          </div>)}
        </div>;
      })}
    </div>
    {progress && <div className="upload-item"><span role="status">{progress}</span>
      <button type="button" onClick={() => busy.current?.abort()}>{t('取消上传', 'Cancel upload')}</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    <details>
      <summary>{t('素材要求与提示词写法', 'File requirements and prompt tips')}</summary>
      <p>{t('图片与视频宽高为 256–5760 像素，宽高比 0.4–2.5。音频、视频每段 2–15 秒，各类合计最多 15 秒。临时素材 30 分钟后需重新上传。',
        'Use 256–5760 px per side and aspect ratios of 0.4–2.5. Each audio or video clip must run 2–15s, with a 15s total per type. Uploads expire after 30 minutes.')}</p>
      <p>{t('只提交当前模式的素材。参考模式中请按编号说明画面、动作和声音，例如「参考图 1 中的主角走向窗边，用音频 1 的声音轻声说早安」。',
        'Only media in the selected mode is sent. Refer to numbered files, e.g. “The person in image 1 walks to the window and says good morning in the voice from audio 1.”')}</p>
    </details>
  </div>;
}

export function Editor({ api, t, draft, update, inputs, models, hasKey, estimate, available, locked, retry, submit, uploading, setUploading, balance, disabled, onSaveTemplate }) {
  const { kind, mode, uploads } = draft;
  const video = kind === 'video';
  const limit = video ? 7000 : 10000;
  const count = Array.from(inputs.prompt).length;
  const items = video ? fields[mode].flatMap(key => uploads[key]) : [];
  const [now, setNow] = useState(Date.now);
  const expiry = Math.min(...items.map(item => Date.parse(item.expiresAt)));
  useEffect(() => {
    if (!Number.isFinite(expiry)) return;
    const clock = setTimeout(() => setNow(Date.now()), Math.max(0, expiry - Date.now() + 50));
    return () => clearTimeout(clock);
  }, [expiry]);
  const needsMedia = video && mode !== 'text' && !items.length;
  const problem = balance <= 0 || estimate.amount > balance ? 'INSUFFICIENT_BALANCE'
    : !hasKey ? 'NO_KEY' : !available ? 'MODEL_UNAVAILABLE' : estimate.error ||
      (expiry <= now ? 'MEDIA_UNAVAILABLE' : null);
  const allowed = !disabled && !locked && !problem && Number.isFinite(estimate.amount)
    && inputs.prompt.trim() && count <= limit && !needsMedia;
  return <form className="composer" onSubmit={event => {
    if (allowed && expiry > Date.now()) submit(event);
    else event.preventDefault();
  }}>
    <h2>{t('生成参数', 'Generation parameters')}</h2>
    <div className="kind-tabs" role="group" aria-label={t('创作类型', 'Creation type')}>
      {['image', 'video'].map(id => <button key={id} type="button" disabled={locked}
        aria-pressed={kind === id} onClick={() => update({ kind: id })}>
        {id === 'image' ? t('图片', 'Image') : t('视频', 'Video')}
      </button>)}
    </div>
    <label className="panel-field">{t('模型', 'Model')}
      <span className="select-wrap"><select id="studio-model" aria-label={t('生成模型', 'Generation model')} disabled={locked || video || !available}
        value={inputs.model || ''} onChange={event => update({ imageModel: event.target.value })}>
        {video ? <option value="MiniMax-H3">MiniMax-H3</option> : <>
          {!inputs.model && <option value="">GPT Image</option>}
          {models.filter(id => id.startsWith('gpt-image-')).map(id => <option value={id} key={id}>{modelName(id)}</option>)}
        </>}
      </select><Icon name="down" size={15}/></span>
    </label>
    {video && <div className="mode-tabs" role="group" aria-label={t('视频模式', 'Video mode')}>
      {modes.map((id, i) => <button key={id} type="button" disabled={locked}
        aria-pressed={mode === id} onClick={() => update({ mode: id, ratio: id === 'text' && draft.ratio === 'adaptive' ? '16:9' : draft.ratio })}>
        {t(['文生视频', '首尾帧', '混合参考'][i], ['Text to video', 'Frames', 'References'][i])}
      </button>)}
    </div>}
    {video && mode !== 'text' && <Uploads key={mode} {...{ api, draft, locked: locked || !available, t, update, setUploading }}/>}
    <div className="prompt-field">
      <div className="field-heading"><label htmlFor="prompt">{t('提示词', 'Prompt')}</label>
        <button type="button" disabled={locked} onClick={() => update({ [video ? 'prompt' : 'imagePrompt']: '' })}>{t('清空', 'Clear')}</button></div>
      <div className="prompt-box">
        <textarea id="prompt" value={inputs.prompt} rows="4" readOnly={locked && !uploading}
          placeholder={video ? t('描述主体、动作、场景和镜头运动…', 'Describe your subject, motion, scene and camera…')
            : t('描述你想生成的画面、构图和光线…', 'Describe your image, composition and lighting…')}
          onChange={event => update({ [video ? 'prompt' : 'imagePrompt']: event.target.value })}/>
        <small className={count > limit ? 'over' : ''}>{count} / {limit}</small>
      </div>
    </div>
    {video ? <>
      <div className="parameter-grid">
        <label className="panel-field">{t('时长', 'Duration')}<span className="select-wrap">
          <select id="duration" disabled={locked} value={inputs.seconds} onChange={event => update({ seconds: Number(event.target.value) })}>
            {Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 4}>{i + 4}{t(' 秒', 's')}</option>)}
          </select><Icon name="down" size={15}/></span></label>
        <label className="panel-field">{t('画幅', 'Aspect ratio')}<span className="select-wrap">
          <select id="ratio" disabled={locked} value={inputs.ratio} onChange={event => update({ ratio: event.target.value })}>
            {[...ratios, ...(mode === 'text' ? [] : ['adaptive'])].map(value => <option value={value} key={value}>
              {value === 'adaptive' ? t('自适应', 'Auto') : value}</option>)}
          </select><Icon name="down" size={15}/></span></label>
      </div>
      <div className="parameter-readout"><span>{t('分辨率', 'Resolution')}</span><span>768P</span></div>
    </> : <div className="parameter-readout"><span>{t('请求尺寸 / 数量', 'Requested size / count')}</span><span>1024 × 1024 · {t('1 张', '1 image')}</span></div>}
    <details className="advanced-settings"><summary>{t('参数说明', 'Parameter details')}<Icon name="down" size={14}/></summary>
      <p>{video ? t('视频为 768P，支持 4–15 秒。首尾帧和混合参考模式需上传对应素材。', 'Video is 768P and 4–15 seconds long. Frames and references require uploads.')
        : t('每次请求一张 1024 × 1024 图片，模型可能返回不同尺寸，预览显示原图实际尺寸。', 'Request one 1024 × 1024 image. Models may return different dimensions; the preview shows the original size.')}</p></details>
    <button className="save-template" type="button" disabled={locked} onClick={onSaveTemplate}><Icon name="bookmark"/>{t('保存为模板', 'Save as template')}</button>
    {problem && <div className="editor-note" role="alert">{message(problem, t)}
      {['NO_KEY', 'MODEL_UNAVAILABLE'].includes(problem) && <a href="https://console.cheapbuddy.cc/keys" target="_blank" rel="noreferrer">{t('管理 API Key', 'Manage API keys')} ↗</a>}
      {problem === 'INSUFFICIENT_BALANCE' && <a href="/#account">{t('账户充值', 'Top up')}</a>}
      {problem !== 'MEDIA_UNAVAILABLE' && <button type="button" onClick={retry}>{t('刷新', 'Refresh')}</button>}
    </div>}
    <div className="composer-bottom">
      {available && !estimate.error && <div className="quote" aria-live="polite">
        <span>{import.meta.env.VITE_STUDIO_MOCK === 'true' ? t('模拟费用（不扣款）', 'Demo · no charge') : t('预计费用', 'Estimated charge')}</span>
        <strong>{estimate.amount != null ? money(estimate.amount) : '…'}</strong>
      </div>}
      <button className="generate" type="submit" disabled={!allowed} title={needsMedia ? t('请先上传素材', 'Upload your files first') : undefined}>
        <Icon name="sparkle" size={18}/>{video ? t('生成视频', 'Generate video') : t('生成图片', 'Generate image')}
      </button>
      <small>{t('按实际用量扣费', 'Billed by actual usage')}</small>
    </div>
  </form>;
}
