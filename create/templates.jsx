import { useEffect, useRef, useState } from 'react';
import { applyTemplate, builtInTemplates, readTemplates, saveTemplates, templateParameters } from './templates.js';
import { Icon } from './ui.jsx';

export function Templates({ owner, lang, t, draft, models, update, locked, dialogOpen, setDialogOpen }) {
  const [tab, setTab] = useState('recommended');
  const [saved, setSaved] = useState(() => {
    try { return readTemplates(localStorage, owner); } catch { return []; }
  });
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef(null);
  const presets = builtInTemplates(lang);
  const rows = tab === 'recommended' ? presets : saved;
  useEffect(() => {
    if (dialogOpen) {
      setName('');
      setError('');
      dialog.current.showModal();
    } else dialog.current.close();
  }, [dialogOpen]);
  function persist(next) {
    try {
      saveTemplates(localStorage, owner, next);
      setSaved(next);
      setError('');
      return true;
    } catch {
      setError(t('浏览器无法保存模板，请检查存储权限或可用空间。', 'Could not save templates. Check browser storage permissions and space.'));
      return false;
    }
  }
  function save(event) {
    event.preventDefault();
    if (!name.trim() || locked) return;
    if (saved.length >= 30) {
      setError(t('最多保存 30 个模板，请先移除一个。', 'You can save up to 30 templates. Remove one first.'));
      return;
    }
    const next = [{ id: crypto.randomUUID(), name: name.trim(), parameters: templateParameters(draft) }, ...saved];
    if (persist(next)) {
      setDialogOpen(false);
      setTab('saved');
      setNotice(t('模板已保存到当前浏览器。', 'Template saved in this browser.'));
    }
  }
  return <section className="templates" aria-labelledby="templates-title">
    <div className="section-heading">
      <div><h2 id="templates-title">{t('模板', 'Templates')}</h2><span>{t('一键填入参数，快速开始', 'Start with reusable parameters')}</span></div>
      <button className="text-action" type="button" disabled={locked} onClick={() => setDialogOpen(true)}>
        <Icon name="plus" size={16}/>{t('保存当前参数', 'Save parameters')}</button>
    </div>
    <div className="template-tabs" role="group" aria-label={t('模板分类', 'Template category')}>
      <button type="button" aria-pressed={tab === 'recommended'} onClick={() => setTab('recommended')}>{t('推荐模板', 'Recommended')}</button>
      <button type="button" aria-pressed={tab === 'saved'} onClick={() => setTab('saved')}>{t('我的模板', 'My templates')}</button>
    </div>
    <div className="template-grid">
      {rows.map(item => {
        const video = item.parameters.kind === 'video';
        return <article className="template-card" key={item.id}>
          <div className="template-photo"><img src={item.thumbnail || presets[video ? 0 : 2].thumbnail} alt="" loading="lazy"/>
            <span><Icon name={video ? 'film' : 'image'} size={13}/>{video ? t('视频', 'Video') : t('图片', 'Image')}</span></div>
          <div className="template-caption"><strong title={item.name}>{item.name}</strong>
            <button type="button" disabled={locked} onClick={() => {
              update(applyTemplate(item, models));
              setNotice(t('已填入模板参数，素材需重新上传。', 'Template applied. Upload any required references.'));
            }}>{t('使用模板', 'Use template')} <Icon name="arrow" size={12}/></button></div>
          {tab === 'saved' && <button type="button" className="template-delete" disabled={locked}
            aria-label={t('删除模板 ', 'Delete template ') + item.name} onClick={() => persist(saved.filter(row => row.id !== item.id))}>
            <Icon name="trash" size={14}/></button>}
        </article>;
      })}
    </div>
    {!rows.length && <p className="template-empty">{t('还没有模板。将常用提示词和参数保存到这里，下次一键使用。', 'Save a prompt and its parameters here to reuse them next time.')}</p>}
    {notice && <p className="template-notice" role="status">{notice}</p>}
    {error && !dialogOpen && <p className="template-error" role="alert">{error}</p>}
    <dialog ref={dialog} className="template-dialog" onCancel={() => setDialogOpen(false)} onClose={() => setDialogOpen(false)}>
      <form onSubmit={save}>
        <div className="section-heading"><h2>{t('保存为模板', 'Save as template')}</h2>
          <button type="button" aria-label={t('关闭', 'Close')} onClick={() => setDialogOpen(false)}><Icon name="close"/></button></div>
        <p>{t('仅保存提示词和参数到当前浏览器，不包含素材、生成结果或密钥。', 'Save only the prompt and parameters in this browser, without media, results or credentials.')}</p>
        <label>{t('模板名称', 'Template name')}<input autoFocus required maxLength={60} value={name} onChange={event => setName(event.target.value)}/></label>
        {error && <p className="template-error" role="alert">{error}</p>}
        <div className="dialog-actions"><button type="button" onClick={() => setDialogOpen(false)}>{t('取消', 'Cancel')}</button>
          <button className="generate" type="submit" disabled={!name.trim() || locked}>{t('保存模板', 'Save template')}</button></div>
      </form>
    </dialog>
  </section>;
}
