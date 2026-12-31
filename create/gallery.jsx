// Only the current response is previewed; no result list or server image cache.
import { useEffect, useState } from 'react';
import { busyTask, imageBlob, message, modelName } from './studio.js';
import { Icon, Landscape } from './ui.jsx';

const labels = {
  pending: ['排队中', 'Queued'], running: ['生成中', 'Generating'], unknown: ['结果待核对', 'Submission unconfirmed'],
  succeeded: ['已完成', 'Ready'], failed: ['生成失败', 'Failed'], expired: ['已过期', 'Expired'],
};

export function Preview({ task, api, t, video, saving, locked, clear, refreshTask }) {
  const [asset, setAsset] = useState(null);
  const [imageSize, setImageSize] = useState(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [version, retry] = useState(0);
  const isVideo = task ? task.kind === 'video' : video;
  useEffect(() => {
    setAsset(null);
    setImageSize(null);
    setError('');
    if (task?.status !== 'succeeded') return;
    const scope = new AbortController();
    let url;
    const expiry = Date.parse(task.expiresAt);
    const timer = Number.isFinite(expiry) && expiry - Date.now() < 2147483647 ? setTimeout(() => {
      scope.abort();
      if (url) URL.revokeObjectURL(url);
      setAsset(null);
      setError('EXPIRED');
    }, Math.max(0, expiry - Date.now())) : null;
    async function show() {
      if (task.kind === 'image' && !task.image) throw Object.assign(Error(), { code: 'RESULT_UNAVAILABLE' });
      const blob = task.kind === 'image' ? imageBlob(task.image)
        : await api.request('tasks/' + task.id + '/content', { binary: true, signal: scope.signal });
      if (scope.signal.aborted) return;
      const extension = ({ 'video/mp4': 'mp4', 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' })[blob.type];
      if (!extension || !blob.size) throw Error();
      url = URL.createObjectURL(blob);
      setAsset({ url, extension });
    }
    show().catch(err => { if (!scope.signal.aborted) setError(err.code || 'NETWORK'); });
    return () => {
      scope.abort();
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [task?.id, task?.status, task?.image, task?.expiresAt, api, version]);

  async function download() {
    setChecking(true);
    try {
      if (isVideo) await api.request('tasks/' + task.id + '/content?download=1', { head: true });
      const link = document.createElement('a');
      link.href = asset.url;
      link.download = 'cheapbuddy-' + task.id + '.' + asset.extension;
      link.click();
    } catch (err) { setError(err.code || 'NETWORK'); }
    finally { setChecking(false); }
  }

  const waiting = saving || (busyTask(task) && !task.missing);
  const title = saving ? t('正在提交…', 'Submitting…') : task ? t(...labels[task.status]) : t('从一个想法开始', 'Start with an idea');
  let hint = t('填写左侧参数，或使用下方模板', 'Set your parameters or choose a template below.');
  if (waiting) hint = task?.blocking === false ? t('请先核对账户用量，再开始新的生成。', 'Check usage before starting another generation.')
    : t('状态会自动更新，请勿重复提交。', 'Status updates automatically. Do not submit again.');
  if (task?.missing) hint = message('RECEIPT_UNAVAILABLE', t);
  if (task?.status === 'expired') hint = message('EXPIRED', t);
  if (task?.status === 'failed') hint = t('请检查参数后重新生成，新的请求将单独计费。', 'Check the parameters before starting a new billable request.');
  return <section className="result-panel" aria-labelledby="result-title">
    <div className="section-heading result-heading"><h2 id="result-title">{t('本次结果', 'Current result')}</h2>
      <div className="result-actions">
        <button type="button" disabled={locked || !task} onClick={clear}><Icon name="trash" size={16}/>{t('清空', 'Clear')}</button>
        <button type="button" className="download" onClick={download} disabled={!asset || checking || !!error}>
          <Icon name="download" size={17}/>{isVideo ? t('下载视频', 'Download video') : t('下载图片', 'Download image')}</button>
      </div>
    </div>
    <div className={'preview' + (!asset ? ' idle' : '')}>
      {asset && !error ? <>
        <div className="result-media">{isVideo ? <video aria-label={task.prompt} src={asset.url} controls playsInline preload="metadata"/>
          : <img alt={task.prompt} src={asset.url} onLoad={event => {
            const image = event.currentTarget;
            setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
          }}/>}</div>
        <span className="result-metadata">{modelName(task.model)}{isVideo ? ' · ' + task.seconds + t(' 秒', 's') + ' · ' + task.ratio
          : imageSize ? ' · ' + imageSize.width + ' × ' + imageSize.height : ''}</span>
      </> : <>
        <Landscape/>
        <div className="preview-center" role={error ? 'alert' : 'status'}>
          <div className="preview-emblem"><Icon name={waiting ? 'refresh' : task ? 'info' : isVideo ? 'film' : 'image'} size={27} className={waiting ? 'spin' : ''}/></div>
          <h3>{error ? t('结果暂不可用', 'Result unavailable') : task?.status === 'succeeded' ? t('正在加载…', 'Loading…') : title}</h3>
          <p>{error ? message(error, t) : hint}</p>
          {error && !['EXPIRED', 'RESULT_UNAVAILABLE'].includes(error) && <button type="button" onClick={() => retry(value => value + 1)}>{t('重新加载', 'Reload')}</button>}
          {waiting && !saving && <button type="button" onClick={refreshTask}>{t('刷新状态', 'Refresh status')}</button>}
        </div>
      </>}
    </div>
    <p className="result-note"><Icon name="info" size={14}/>{t('仅展示本次结果，刷新后清空，请及时下载。', 'Only this result is shown. Refreshing clears it. Download before leaving.')}</p>
  </section>;
}
