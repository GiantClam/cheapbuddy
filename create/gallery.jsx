// Adapted from Tokvi's GenerationPanel. Private results are requested through
// the checked session, never via a credential or an account ID in the URL.
import { useEffect, useState } from 'react';
import { busyTask, message, modelName } from './studio.js';
import { Icon, Landscape } from './ui.jsx';

const labels = {
  pending: ['排队中', 'Queued'], running: ['生成中', 'Generating'], unknown: ['待核对', 'Unconfirmed'],
  succeeded: ['已完成', 'Ready'], failed: ['生成失败', 'Failed'], expired: ['已过期', 'Expired'],
};
const time = (date, lang, options = {}) => new Intl.DateTimeFormat(lang === 'zh' ? 'zh-CN' : 'en-US',
  { hour: '2-digit', minute: '2-digit', ...options }).format(new Date(date));

export function History({ t, tasks, loaded, lang, listError, selected, choose, startNew, locked, historyOpen, setHistoryOpen, refresh }) {
  const [filter, setFilter] = useState('all');
  const shown = tasks.filter(item => filter === 'all' || item.kind === filter);
  return <aside className={'history' + (historyOpen ? ' open' : '')}>
    <div className="history-head">
      <h2><Icon name="history" size={19}/>{t('最近作品', 'Recent works')}</h2>
      <button type="button" title={t('刷新作品和余额', 'Refresh works and balance')} onClick={refresh}><Icon name="refresh" size={15}/></button>
      <button type="button" className="expand" aria-expanded={historyOpen} aria-controls="history-content"
        onClick={() => setHistoryOpen(!historyOpen)}>{historyOpen ? t('收起', 'Hide') : t('展开', 'Show')} <Icon name="down" size={14}/></button>
      <button type="button" className="new" disabled={locked} onClick={startNew}><Icon name="plus" size={16}/>{t('新建', 'New')}</button>
    </div>
    <div id="history-content">
      <div className="history-tabs">
        {['all', 'image', 'video'].map((key, index) => <button type="button" key={key} aria-pressed={filter === key}
          onClick={() => setFilter(key)}>{t(['全部', '图片', '视频'][index], ['All', 'Images', 'Video'][index])}</button>)}
      </div>
      <div className="history-list">
        {!loaded && !listError && <p className="muted">{t('正在加载…', 'Loading…')}</p>}
        {loaded && !shown.length && <div className="empty-list">
          <span><Icon name="layers" size={25}/></span>
          <strong>{t('暂无作品', 'No creations yet')}</strong>
          <p>{tasks.length ? t('试试其他分类', 'Try another filter.') : t('生成后会在这里显示', 'Your creations will appear here.')}</p>
        </div>}
        {shown.map(item => <button key={item.id} type="button" className="history-item" aria-pressed={item.id === selected}
          onClick={() => choose(item.id)}>
          <span className="tile"><Icon name={item.kind === 'image' ? 'image' : 'film'} size={19}/></span>
          <span><strong>{item.prompt}</strong><small><b data-state={item.status}>{t(...labels[item.status])}</b>
            {time(item.createdAt, lang, { month: '2-digit', day: '2-digit' })}</small></span>
        </button>)}
      </div>
      <p className="history-limit">{t('仅保存最近 50 条记录', 'Last 50 records only')}</p>
    </div>
    {listError && <button className="list-error" onClick={refresh}>{t('作品加载失败，点击重试', 'Failed to load. Retry')}</button>}
  </aside>;
}

function Result({ task, api, t, lang, refreshTasks }) {
  const [asset, setAsset] = useState(null);
  const [checking, setChecking] = useState(false);
  const [version, retry] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const scope = new AbortController();
    let url;
    setError('');
    setAsset(null);
    const expiry = Date.parse(task.expiresAt);
    const timer = Number.isFinite(expiry) && expiry - Date.now() < 2147483647 ? setTimeout(() => {
      scope.abort();
      if (url) URL.revokeObjectURL(url);
      setAsset(null);
      setError('EXPIRED');
      refreshTasks();
    }, Math.max(0, expiry - Date.now())) : null;
    api.request('tasks/' + task.id + '/content', { binary: true, signal: scope.signal }).then(blob => {
      if (scope.signal.aborted) return;
      const extension = ({ 'video/mp4': 'mp4', 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' })[blob.type];
      if (!extension || !blob.size) throw Error();
      url = URL.createObjectURL(blob);
      setAsset({ url, extension });
    }).catch(err => {
      if (scope.signal.aborted) return;
      setError(err.code || 'NETWORK');
      if (err.code === 'EXPIRED') refreshTasks();
    });
    return () => {
      scope.abort();
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [task.id, task.expiresAt, api, version, refreshTasks]);
  if (error) return <div className="preview-center" role="alert">{message(error, t)}
    {error !== 'EXPIRED' && <button onClick={() => retry(value => value + 1)}>{t('重新加载', 'Reload')}</button>}</div>;
  if (!asset) return <div role="status" className="preview-center">{t('正在加载作品…', 'Loading preview…')}</div>;
  async function download() {
    setChecking(true);
    try {
      // Recheck ownership and expiry before offering the already-previewed bytes.
      await api.request('tasks/' + task.id + '/content?download=1', { head: true });
      const link = document.createElement('a');
      link.href = asset.url;
      link.download = 'cheapbuddy-' + task.id + '.' + asset.extension;
      link.click();
    } catch (err) {
      setError(err.code || 'NETWORK');
      if (err.code === 'EXPIRED') refreshTasks();
    } finally {
      setChecking(false);
    }
  }
  return <div className="result">
    <div className="result-media">
      {task.kind === 'video' ? <video aria-label={task.prompt} src={asset.url} controls playsInline preload="metadata" />
        : <img alt={task.prompt} src={asset.url} />}
    </div>
    <div className="result-caption">
      <span><strong title={task.prompt}>{task.prompt}</strong>
        <small>{modelName(task.model)} · {task.expiresAt ? t('请在 ', 'Download by ') + time(task.expiresAt, lang) + t(' 前下载', '')
          : t('请及时下载，文件有时效', 'Download before the file expires')}</small></span>
      <button type="button" className="download" onClick={download} disabled={checking}>
        <Icon name="download"/>{t('下载', 'Download')}</button>
    </div>
  </div>;
}

export function Preview({ task, api, t, lang, video, saving, pending, refreshTasks }) {
  if (!saving && !pending && task?.status === 'succeeded') {
    return <section className="preview"><Result {...{ task, api, t, lang, refreshTasks }}/></section>;
  }
  const waiting = saving || pending || busyTask(task);
  const title = saving ? t('正在提交…', 'Submitting…') : pending ? t('正在核对结果', 'Checking submission')
    : task ? t(...labels[task.status]) : t('从一个想法开始', 'Start with an idea');
  let hint = video ? t('在下方描述画面，生成一段视频', 'Describe your scene below to create a video.')
    : t('在下方描述画面，生成一张图片', 'Describe your scene below to create an image.');
  if (waiting) hint = task?.blocking === false ? t('结果暂未确认。请核对用量，避免重复生成。', 'Check usage before starting a new task.')
    : t('任务状态会自动更新，请勿重复提交。', 'Status updates automatically. Do not submit again.');
  if (task?.status === 'expired') hint = message('EXPIRED', t);
  if (task?.status === 'failed') hint = t('可修改下方内容再生成，新的请求将单独计费。', 'Review your inputs before starting a new billable request.');
  return <section className="preview idle">
    <Landscape/>
    <span className="preview-label"><i />{t('作品预览', 'PREVIEW')}</span>
    <div className="preview-center" role="status">
      <div className="preview-emblem"><Icon name={waiting ? 'refresh' : task ? 'info' : video ? 'film' : 'image'} size={27}
        className={waiting ? 'spin' : ''}/></div>
      <h2>{title}</h2><p>{hint}</p>
      {waiting && !saving && <button type="button" onClick={refreshTasks}>{t('刷新状态', 'Refresh status')}</button>}
    </div>
  </section>;
}
