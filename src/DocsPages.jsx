import { useEffect, useState } from 'react';
import { Icon, LanguageToggle, Logo } from './SiteLayout.jsx';
import { getInitialLanguage, setStoredLanguage, translate } from './i18n.js';
import { baseUrl, imageLaunchModel, updateSeoMetadata, writeClipboard } from './public-page.js';

function ApiCodeBlock({ label, code, codeId, copied, onCopy, t }) {
  return <div className="api-code-block">
    <div className="api-code-toolbar"><span>{label}</span><button type="button" onClick={() => onCopy(codeId, code)}><Icon name="copy" size={14} /> {copied === codeId ? t('apiDocsCopied') : t('apiDocsCopy')}</button></div>
    <pre><code>{code}</code></pre>
  </div>;
}

export function ApiDocsPage() {
  const [language, setLanguage] = useState(getInitialLanguage);
  const [copied, setCopied] = useState('');
  const t = (key, variables) => translate(language, key, variables);

  useEffect(() => {
    setStoredLanguage(language);
    updateSeoMetadata({
      title: language === 'en' ? 'CheapBuddy OpenAI-compatible image and video API docs' : 'CheapBuddy OpenAI 兼容图片与视频 API 文档',
      description: language === 'en' ? 'CheapBuddy OpenAI-compatible image and video API reference with authentication, async task polling, and download examples.' : 'CheapBuddy OpenAI 兼容图片与视频 API 文档，包含认证、请求参数、异步任务查询和结果下载示例。',
      path: '/api-docs',
      type: 'article',
    });
    let active = true;
    let firstFrame = 0;
    let secondFrame = 0;
    const scrollToHash = () => {
      if (!active || !window.location.hash) return;
      const target = document.getElementById(decodeURIComponent(window.location.hash.slice(1)));
      target?.scrollIntoView({ behavior: 'instant', block: 'start' });
    };
    firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(scrollToHash);
    });
    document.fonts?.ready.then(scrollToHash);
    return () => {
      active = false;
      cancelAnimationFrame(firstFrame);
      cancelAnimationFrame(secondFrame);
    };
  }, [language]);

  const videoRequest = [
    'curl -X POST ' + baseUrl + '/videos \\',
    '  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \\',
    '  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \\',
    '  -F "model=MiniMax-H3" \\',
    '  -F "prompt=A paper boat floats on a blue pond." \\',
    '  -F "seconds=8" \\',
    '  -F "ratio=16:9" \\',
    '  -F "resolution=768P"',
  ].join('\n');
  const videoImageRequest = [
    'curl -X POST ' + baseUrl + '/videos \\',
    '  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    "  -d '{\"model\":\"MiniMax-H3\",\"prompt\":\"Create a smooth transition between these frames.\",\"first_frame\":\"https://example.com/start.png\",\"last_frame\":\"https://example.com/end.png\",\"seconds\":8,\"ratio\":\"adaptive\",\"resolution\":\"768P\"}'",
  ].join('\n');
  const videoReferenceRequest = [
    'curl -X POST ' + baseUrl + '/videos \\',
    '  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \\',
    '  -H "Idempotency-Key: $IDEMPOTENCY_KEY" \\',
    '  -F "model=MiniMax-H3" \\',
    '  -F "prompt=Use the reference motion to create a cinematic dawn scene" \\',
    '  -F "seconds=8" \\',
    '  -F "ratio=adaptive" \\',
    '  -F "resolution=768P" \\',
    '  -F "reference_video=@reference.mp4"',
  ].join('\n');
  const videoPoll = 'curl ' + baseUrl + '/videos/{id} \\\n  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY"';
  const videoDownload = 'curl ' + baseUrl + '/videos/{id}/content \\\n  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \\\n  -o output.mp4';
  const imageRequest = [
    'curl ' + baseUrl + '/images/generations \\',
    '  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    "  -d '{\"model\":\"gpt-image-2.6\",\"prompt\":\"a cinematic city at night\",\"size\":\"1024x1024\",\"response_format\":\"b64_json\"}'",
  ].join('\n');
  const pricingRequest = [
    'curl -G ' + baseUrl + '/pricing \\',
    '  --data-urlencode "model=MiniMax-H3" \\',
    '  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY"',
  ].join('\n');
  const pricingResponse = JSON.stringify({
    object: 'cheapbuddy.pricing',
    model: 'MiniMax-H3',
    data: { model_name: 'MiniMax-H3', note: 'current NewAPI rate-card fields and original units' },
    group_ratio: { default: '<current ratio>' },
    cheapbuddy: { billing_mode: 'paid', media_multiplier: '<current multiplier>', quota_per_usd: '<current conversion>', settlement: 'actual successful usage' },
  }, null, 2);

  const queuedResponse = JSON.stringify({ id: 'task_redacted_01', object: 'video', model: 'MiniMax-H3', status: 'queued', progress: 0, created_at: 1760000000 }, null, 2);
  const completedResponse = JSON.stringify({ id: 'task_redacted_01', object: 'video', model: 'MiniMax-H3', status: 'completed', progress: 100, created_at: 1760000000, completed_at: 1760000068 }, null, 2);
  const failedResponse = JSON.stringify({ id: 'task_redacted_02', object: 'video', model: 'MiniMax-H3', status: 'failed', progress: 0, created_at: 1760000100, error: { code: 'video_generation_failed', message: 'video generation failed' } }, null, 2);

  const copyCode = async (codeId, value) => {
    try {
      await writeClipboard(value);
      setCopied(codeId);
      window.setTimeout(() => setCopied((current) => current === codeId ? '' : current), 1800);
    } catch {
      setCopied('');
    }
  };

  return <div className="api-docs-shell">
    <header className="site-header api-docs-header">
      <div className="site-header-inner section-wrap">
        <Logo t={t} homeHref="/" />
        <div className="api-docs-top-actions"><a className="api-home-link" href="/">{t('apiDocsBackHome')} <Icon name="arrow" size={15} /></a><a className="api-home-link" href="/comfyui">{t('navComfyUI')} <Icon name="arrow" size={15} /></a><LanguageToggle language={language} onChange={setLanguage} /></div>
      </div>
    </header>

    <main>
      <section className="api-docs-hero section-wrap">
        <div className="api-docs-hero-copy"><span className="section-index">API / 01</span><h1>{t('apiDocsTitle')}<br /><em>{t('apiDocsTitleAccent')}</em></h1><p>{t('apiDocsLead')}</p><div className="api-docs-hero-tags"><span>OPENAI COMPATIBLE</span><span>ASYNC VIDEO</span><span>JSON + MULTIPART</span></div></div>
        <div className="api-docs-route-board"><div className="api-route-board-head"><span className="live-line" /> <span>{t('apiDocsRouteMap')}</span><span>v1</span></div><div className="api-route-line"><b>POST</b><code>/v1/videos</code><span>{t('apiDocsRouteCreate')}</span></div><div className="api-route-line"><b>GET</b><code>/v1/videos/{'{id}'}</code><span>{t('apiDocsRoutePoll')}</span></div><div className="api-route-line"><b>GET</b><code>/v1/videos/{'{id}'}/content</code><span>{t('apiDocsRouteDownload')}</span></div></div>
      </section>

      <div className="api-docs-layout section-wrap">
        <aside className="api-docs-sidebar"><span>{t('apiDocsOnThisPage')}</span><a href="#api-auth">{t('apiDocsAuthTitle')}</a><a href="#api-create">{t('apiDocsCreateTitle')}</a><a href="#api-poll">{t('apiDocsPollTitle')}</a><a href="#api-download">{t('apiDocsDownloadTitle')}</a><a href="#api-image">{t('apiDocsImagesTitle')}</a><a href="#api-pricing">{t('apiDocsPricingTitle')}</a></aside>
        <article className="api-docs-content">
          <section id="api-auth" className="api-doc-section api-auth-section"><div className="api-doc-section-heading"><span className="api-doc-number">01</span><div><h2>{t('apiDocsAuthTitle')}</h2><p>{t('apiDocsAuthText')}</p></div></div><div className="api-auth-card"><div><Icon name="shield" size={20} /><strong>Authorization: Bearer $CHEAPBUDDY_API_KEY</strong></div><p>{t('apiDocsAuthNote')}</p></div>
            <a className="text-link" href="/blog/claude-5-6">Claude Opus 5.6 · Claude Sonnet 5.6 — {t('claudeGuideLink')} ↗</a>
          </section>

          <section id="api-create" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">02</span><div><div className="api-method-badge post">POST</div><h2>{t('apiDocsCreateTitle')}</h2><p>{t('apiDocsCreateText')}</p></div></div><div className="api-endpoint"><span>POST</span><code>/v1/videos</code><small>JSON or multipart/form-data</small></div><ApiCodeBlock label="Text-to-video · multipart" code={videoRequest} codeId="video-request" copied={copied} onCopy={copyCode} t={t} /><div className="api-field-grid"><div className="api-field-card"><code>model</code><strong>MiniMax-H3</strong><p>{t('apiDocsFieldModel')}</p></div><div className="api-field-card"><code>prompt</code><strong>string</strong><p>{t('apiDocsFieldPrompt')}</p></div><div className="api-field-card"><code>seconds / duration</code><strong>4–15 integer</strong><p>{t('apiDocsFieldSeconds')}</p></div><div className="api-field-card"><code>ratio</code><strong>16:9 / adaptive</strong><p>{t('apiDocsFieldRatio')}</p></div><div className="api-field-card"><code>resolution / size</code><strong>768P</strong><p>{t('apiDocsFieldResolution')}</p></div></div><div className="api-callout"><strong>{t('apiDocsImportant')}</strong><p>{t('apiDocsCreateNote')}</p></div><div className="api-video-modes"><div className="api-video-modes-heading"><h3>{t('apiDocsModesTitle')}</h3><p>{t('apiDocsModesText')}</p></div><article className="api-video-mode-card"><div><span className="api-video-mode-label">01</span><h4>{t('apiDocsModeTextTitle')}</h4><p>{t('apiDocsModeTextText')}</p></div><ApiCodeBlock label="multipart/form-data" code={videoRequest} codeId="video-mode-text" copied={copied} onCopy={copyCode} t={t} /></article><article className="api-video-mode-card"><div><span className="api-video-mode-label">02</span><h4>{t('apiDocsModeImageTitle')}</h4><p>{t('apiDocsModeImageText')}</p></div><ApiCodeBlock label="application/json" code={videoImageRequest} codeId="video-mode-image" copied={copied} onCopy={copyCode} t={t} /></article><article className="api-video-mode-card"><div><span className="api-video-mode-label">03</span><h4>{t('apiDocsModeReferenceTitle')}</h4><p>{t('apiDocsModeReferenceText')}</p></div><ApiCodeBlock label="multipart/form-data" code={videoReferenceRequest} codeId="video-mode-reference" copied={copied} onCopy={copyCode} t={t} /></article></div></section>

          <section id="api-poll" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">03</span><div><div className="api-method-badge get">GET</div><h2>{t('apiDocsPollTitle')}</h2><p>{t('apiDocsPollText')}</p></div></div><div className="api-endpoint"><span>GET</span><code>/v1/videos/{'{id}'}</code><small>application/json</small></div><ApiCodeBlock label="cURL" code={videoPoll} codeId="video-poll" copied={copied} onCopy={copyCode} t={t} /><div className="api-response-grid"><article className="api-response-card"><div className="api-response-label"><span className="api-status-dot queued" /> {t('apiDocsQueued')}</div><pre>{queuedResponse}</pre></article><article className="api-response-card success"><div className="api-response-label"><span className="api-status-dot completed" /> {t('apiDocsCompleted')}</div><pre>{completedResponse}</pre></article><article className="api-response-card failure"><div className="api-response-label"><span className="api-status-dot failed" /> {t('apiDocsFailed')}</div><pre>{failedResponse}</pre></article></div><div className="api-callout"><strong>{t('apiDocsResponseImportant')}</strong><p>{t('apiDocsResponseNote')}</p></div></section>

          <section id="api-download" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">04</span><div><div className="api-method-badge get">GET</div><h2>{t('apiDocsDownloadTitle')}</h2><p>{t('apiDocsDownloadText')}</p></div></div><div className="api-endpoint"><span>GET</span><code>/v1/videos/{'{id}'}/content</code><small>video/mp4</small></div><ApiCodeBlock label="cURL" code={videoDownload} codeId="video-download" copied={copied} onCopy={copyCode} t={t} /><div className="api-download-note"><Icon name="download" size={19} /><p>{t('apiDocsDownloadNote')}</p></div></section>

          <section id="api-image" className="api-doc-section api-image-section"><div className="api-doc-section-heading"><span className="api-doc-number">05</span><div><h2>{t('apiDocsImagesTitle')}</h2><p>{t('apiDocsImagesText')}</p></div></div><div className="api-endpoint"><span>POST</span><code>/v1/images/generations</code><small>application/json</small></div><ApiCodeBlock label="cURL" code={imageRequest} codeId="image-request" copied={copied} onCopy={copyCode} t={t} /><p className="api-image-model-link"><a className="text-link" href={language === 'en' ? imageLaunchModel.seoPathEn : imageLaunchModel.seoPath}>{t('imageModelDetails')} <Icon name="arrow" size={14} /></a></p><div className="api-image-note"><strong>{t('apiDocsImageNoteTitle')}</strong><p>{t('apiDocsImageNote')}</p></div></section>

          <section id="api-pricing" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">06</span><div><div className="api-method-badge get">GET</div><h2>{t('apiDocsPricingTitle')}</h2><p>{t('apiDocsPricingText')}</p></div></div><div className="api-endpoint"><span>GET</span><code>/v1/pricing?model={'{model}'}</code><small>application/json · read-only</small></div><ApiCodeBlock label="cURL" code={pricingRequest} codeId="pricing-request" copied={copied} onCopy={copyCode} t={t} /><div className="api-response-grid"><article className="api-response-card"><div className="api-response-label">{t('apiDocsPricingTitle')}</div><pre>{pricingResponse}</pre></article></div><div className="api-callout"><strong>{t('apiDocsImportant')}</strong><p>{t('apiDocsPricingNote')}</p></div></section>
        </article>
      </div>
    </main>
    <footer className="footer api-docs-footer section-wrap"><Logo t={t} homeHref="/" /><div className="footer-note">{t('footerNote')}<br /><span>{t('poweredBy')}</span></div><p>{t('apiDocsSideNote')}</p></footer>
  </div>;
}

export function ComfyUIDocsPage() {
  const [language, setLanguage] = useState(getInitialLanguage);
  const t = (key, variables) => translate(language, key, variables);
  const installSteps = [
    ['01', 'comfyStepDownloadTitle', 'comfyStepDownloadText'],
    ['02', 'comfyStepInstallTitle', 'comfyStepInstallText'],
    ['03', 'comfyStepRestartTitle', 'comfyStepRestartText'],
    ['04', 'comfyStepConfigureTitle', 'comfyStepConfigureText'],
  ];
  const nodeCards = [
    ['TXT', 'comfyTextNodeTitle', 'comfyTextNodeText', 'prompt → text / optional image input'],
    ['IMG', 'comfyImageNodeTitle', 'comfyImageNodeText', 'prompt + images → IMAGE'],
    ['VID', 'comfyVideoNodeTitle', 'comfyVideoNodeText', 'prompt + media → VIDEO'],
  ];
  const scenarios = [
    ['comfyScenarioTextImage', 'comfyScenarioTextImageDetail'],
    ['comfyScenarioImageImage', 'comfyScenarioImageImageDetail'],
    ['comfyScenarioMultiImage', 'comfyScenarioMultiImageDetail'],
    ['comfyScenarioTextVideo', 'comfyScenarioTextVideoDetail'],
    ['comfyScenarioImageVideo', 'comfyScenarioImageVideoDetail'],
    ['comfyScenarioFramesVideo', 'comfyScenarioFramesVideoDetail'],
    ['comfyScenarioReferenceVideo', 'comfyScenarioReferenceVideoDetail'],
  ];

  useEffect(() => {
    setStoredLanguage(language);
    updateSeoMetadata({
      title: language === 'en' ? 'CheapBuddy ComfyUI nodes | Use cheapbuddy.cc in ComfyUI' : 'CheapBuddy ComfyUI 节点｜在 ComfyUI 中使用 cheapbuddy.cc',
      description: language === 'en' ? 'Install the CheapBuddy ComfyUI nodes and use text, image, and video models from cheapbuddy.cc in one workflow.' : '安装 CheapBuddy ComfyUI 节点，在同一工作流中使用 cheapbuddy.cc 的文本、图片和视频模型。',
      path: '/comfyui',
      type: 'article',
    });
  }, [language]);

  return <div className="api-docs-shell comfy-docs-shell">
    <header className="site-header api-docs-header">
      <div className="site-header-inner section-wrap">
        <Logo t={t} homeHref="/" />
        <div className="api-docs-top-actions"><a className="api-home-link" href="/">{t('apiDocsBackHome')} <Icon name="arrow" size={15} /></a><a className="api-home-link" href="/api-docs">{t('navMediaDocs')} <Icon name="arrow" size={15} /></a><LanguageToggle language={language} onChange={setLanguage} /></div>
      </div>
    </header>
    <main>
      <section className="api-docs-hero section-wrap comfy-docs-hero">
        <div className="api-docs-hero-copy"><span className="section-index">COMFYUI / 01</span><h1>{t('comfyTitle')}<br /><em>{t('comfyTitleAccent')}</em></h1><p>{t('comfyLead')}</p><div className="api-docs-hero-tags"><span>TEXT + IMAGE + VIDEO</span><span>DYNAMIC MODELS</span><span>COMFYUI WORKFLOWS</span></div><div className="comfy-hero-actions"><a className="button button-primary" href="/downloads/ComfyUI-CheapBuddy-0.1.1.zip" download>{t('comfyDownloadZip')} <Icon name="download" size={15} /></a><a className="button button-ghost" href="#comfy-install">{t('comfyStartInstall')} <Icon name="arrow" size={15} /></a></div></div>
        <div className="comfy-hero-board"><div className="api-route-board-head"><span className="live-line" /> <span>{t('comfyBoardTitle')}</span><span>0.1.1</span></div><div className="comfy-flow-row"><span>01</span><b>{t('comfyFlowPrompt')}</b><code>CheapBuddy Text</code></div><div className="comfy-flow-row"><span>02</span><b>{t('comfyFlowImage')}</b><code>CheapBuddy Image</code></div><div className="comfy-flow-row"><span>03</span><b>{t('comfyFlowVideo')}</b><code>CheapBuddy Video</code></div><div className="comfy-board-foot">{t('comfyBoardFoot')}</div></div>
      </section>

      <div className="comfy-docs-layout section-wrap">
        <aside className="api-docs-sidebar"><span>{t('comfyOnThisPage')}</span><a href="#comfy-install">{t('comfyInstallTitle')}</a><a href="#comfy-nodes">{t('comfyNodesTitle')}</a><a href="#comfy-scenarios">{t('comfyScenariosTitle')}</a><a href="#comfy-publish">{t('comfyPublishTitle')}</a><a href="#comfy-security">{t('comfySecurityTitle')}</a></aside>
        <article className="api-docs-content">
          <section id="comfy-install" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">01</span><div><h2>{t('comfyInstallTitle')}</h2><p>{t('comfyInstallLead')}</p></div></div><div className="comfy-install-grid">{installSteps.map(([number, titleKey, textKey]) => <article className="comfy-step-card" key={number}><span>{number}</span><div><h3>{t(titleKey)}</h3><p>{t(textKey)}</p></div></article>)}</div><div className="comfy-command-card"><div className="api-code-toolbar"><span>{t('comfyInstallPathLabel')}</span><code>ComfyUI/custom_nodes/ComfyUI-CheapBuddy</code></div><pre><code>{`# unzip the release into ComfyUI/custom_nodes\n# restart ComfyUI completely\n# search for CheapBuddy in the node menu`}</code></pre></div></section>

          <div className="api-callout comfy-callout"><strong>{t('comfyReleaseTitle')}</strong><p>{t('comfyReleaseText')}</p><p>{t('comfyReleaseUpgrade')}</p><a href="https://github.com/GiantClam/cheapbuddy/releases/tag/comfyui-v0.1.1" target="_blank" rel="noopener noreferrer">{t('comfyReleaseNotes')}</a></div>
          <section id="comfy-nodes" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">02</span><div><h2>{t('comfyNodesTitle')}</h2><p>{t('comfyNodesLead')}</p></div></div><div className="comfy-node-grid">{nodeCards.map(([mark, titleKey, textKey, io]) => <article className="comfy-node-card" key={titleKey}><span className="comfy-node-mark">{mark}</span><div><h3>{t(titleKey)}</h3><p>{t(textKey)}</p><code>{io}</code></div></article>)}</div><div className="api-callout comfy-callout"><strong>{t('comfyModelCalloutTitle')}</strong><p>{t('comfyModelCalloutText')}</p></div></section>

          <section id="comfy-scenarios" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">03</span><div><h2>{t('comfyScenariosTitle')}</h2><p>{t('comfyScenariosLead')}</p></div></div><div className="comfy-scenario-table"><div className="comfy-scenario-head"><span>{t('comfyScenarioColumn')}</span><span>{t('comfyInputColumn')}</span><span>{t('comfyOutputColumn')}</span></div>{scenarios.map(([titleKey, detailKey]) => <div className="comfy-scenario-row" key={titleKey}><strong>{t(titleKey)}</strong><p>{t(detailKey)}</p><span>{titleKey === 'comfyScenarioTextVideo' || titleKey === 'comfyScenarioImageVideo' || titleKey === 'comfyScenarioFramesVideo' || titleKey === 'comfyScenarioReferenceVideo' ? 'VIDEO' : 'IMAGE'}</span></div>)}</div></section>

          <section id="comfy-publish" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">04</span><div><h2>{t('comfyPublishTitle')}</h2><p>{t('comfyPublishLead')}</p></div></div><div className="comfy-publish-grid"><article className="comfy-publish-card featured"><span className="comfy-publish-badge">01 / {t('comfyPublishRecommended')}</span><h3>{t('comfyPublishGithubTitle')}</h3><p>{t('comfyPublishGithubText')}</p><a href="/downloads/ComfyUI-CheapBuddy-0.1.1.zip" download>{t('comfyDownloadZip')} <Icon name="download" size={14} /></a></article><article className="comfy-publish-card"><span className="comfy-publish-badge">02 / {t('comfyPublishDiscovery')}</span><h3>{t('comfyPublishManagerTitle')}</h3><p>{t('comfyPublishManagerText')}</p><a href="https://github.com/ltdrdata/ComfyUI-Manager" target="_blank" rel="noopener noreferrer">{t('comfyManagerDocs')} <Icon name="arrow" size={14} /></a></article><article className="comfy-publish-card"><span className="comfy-publish-badge">03 / {t('comfyPublishMirror')}</span><h3>{t('comfyPublishPlatformTitle')}</h3><p>{t('comfyPublishPlatformText')}</p><span className="comfy-publish-muted">RunningHub · Comfy.icu</span></article></div><div className="comfy-publish-note"><strong>{t('comfyPublishDecision')}</strong><p>{t('comfyPublishDecisionText')}</p></div></section>

          <section id="comfy-security" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">05</span><div><h2>{t('comfySecurityTitle')}</h2><p>{t('comfySecurityLead')}</p></div></div><div className="api-auth-card comfy-security-card"><div><Icon name="shield" size={20} /><strong>{t('comfySecurityKeyTitle')}</strong></div><p>{t('comfySecurityKeyText')}</p></div><div className="comfy-security-list"><span>{t('comfySecurityItemOne')}</span><span>{t('comfySecurityItemTwo')}</span><span>{t('comfySecurityItemThree')}</span></div></section>
        </article>
      </div>
    </main>
    <footer className="footer api-docs-footer section-wrap"><Logo t={t} homeHref="/" /><div className="footer-note">{t('footerNote')}<br /><span>{t('poweredBy')}</span></div><p>{t('comfyFooterNote')}</p></footer>
  </div>;
}

export function HypitDocsPage() {
  const [language, setLanguage] = useState(getInitialLanguage);
  const [copied, setCopied] = useState('');
  const t = (key, variables) => translate(language, key, variables);

  useEffect(() => {
    setStoredLanguage(language);
    updateSeoMetadata({
      title: language === 'en' ? 'CheapBuddy Hypit provider | Install and use MiniMax-H3' : 'CheapBuddy Hypit Provider｜安装并使用 MiniMax-H3',
      description: language === 'en' ? 'Install the published @cheapbuddy/provider package in Hypit, configure credentials, and build MiniMax-H3 videos at 768P.' : '在 Hypit 中安装 npm 已发布的 @cheapbuddy/provider，配置凭证，并生成 768P MiniMax-H3 视频。',
      path: '/hypit',
      type: 'article',
    });
  }, [language]);

  const installCommand = `# In your Hypit project (Node.js >= 22.15.0)
# If package.json does not exist yet: npm init -y
npm install @hypit/hypit@0.2.18 @cheapbuddy/provider@0.1.2`;
  const runtimeConfig = `{
  "format": "hypit.runtime-local@1",
  "dataRoot": ".hypit/execution",
  "credentials": {
    "platform": { "use": "@hypit/credential-store-platform" }
  },
  "endpoints": {
    "cheapbuddy.media": {
      "use": "@cheapbuddy/provider",
      "pool": "cheapbuddy-media",
      "config": {
        "baseUrl": "https://api.cheapbuddy.cc",
        "apiKey": { "store": "platform", "key": "cheapbuddy.api" },
        "concurrency": 1,
        "pollIntervalMs": 5000
      }
    }
  },
  "bindings": {
    "@hypit/minimax-h3@1#minimax-h3": "cheapbuddy.media"
  }
}`;
  const authorExample = `<?svml using="@hypit/markup@1"?>
<svml>
  <import as="text" from="@hypit/text@1"/>
  <import as="h3" from="@hypit/minimax-h3@1"/>
  <text:Value id="prompt">A calm product close-up in a bright studio, slow camera move, no captions.</text:Value>
  <h3:TextVideo id="shot" prompt={prompt} duration="8" resolution="768P" aspect-ratio="16:9"/>
</svml>`;
  const runExample = `<?svml using="@hypit/run-markup@1"?>
<svrun version="1">
  <author source="../authors/generate.svml"/>
  <target output="shot.video"/>
</svrun>`;
  const buildCommands = `npx hypit runtime use hypit.runtime.json
npx hypit auth login cheapbuddy.media
npx hypit auth status cheapbuddy.media
npx hypit doctor --endpoint cheapbuddy.media
npx hypit check authors/generate.svml
npx hypit check runs/generate.svrun
npx hypit plan runs/generate.svrun
npx hypit build runs/generate.svrun --title "CheapBuddy video build" --follow
npx hypit get <build-id> --output shot.video --to assets/generated-shot.mp4`;

  const copyCode = async (codeId, value) => {
    try {
      await writeClipboard(value);
      setCopied(codeId);
      window.setTimeout(() => setCopied((current) => current === codeId ? '' : current), 1800);
    } catch {
      setCopied('');
    }
  };

  const steps = [
    ['01', 'hypitInstallStepTitle', 'hypitInstallStepText'],
    ['02', 'hypitRuntimeStepTitle', 'hypitRuntimeStepText'],
    ['03', 'hypitCredentialStepTitle', 'hypitCredentialStepText'],
    ['04', 'hypitBindStepTitle', 'hypitBindStepText'],
  ];

  return <div className="api-docs-shell hypit-docs-shell">
    <header className="site-header api-docs-header">
      <div className="site-header-inner section-wrap">
        <Logo t={t} homeHref="/" />
        <div className="api-docs-top-actions"><a className="api-home-link" href="/">{t('apiDocsBackHome')} <Icon name="arrow" size={15} /></a><a className="api-home-link" href="/api-docs">{t('navMediaApi')} <Icon name="arrow" size={15} /></a><LanguageToggle language={language} onChange={setLanguage} /></div>
      </div>
    </header>
    <main>
      <section className="api-docs-hero section-wrap hypit-docs-hero">
        <div className="api-docs-hero-copy"><span className="section-index">HYPIT / 01</span><h1>{t('hypitTitle')}<br /><em>{t('hypitTitleAccent')}</em></h1><p>{t('hypitLead')}</p><div className="api-docs-hero-tags"><span>INSTALL PROVIDER</span><span>CHEAPBUDDY.CC</span><span>CHECK → BUILD</span></div></div>
        <div className="hypit-hero-board"><div className="api-route-board-head"><span className="live-line" /> <span>{t('hypitBoardTitle')}</span><span>provider</span></div><div className="hypit-flow-row"><span>01</span><b>{t('hypitFlowInstall')}</b><code>npm install</code></div><div className="hypit-flow-row"><span>02</span><b>{t('hypitFlowRuntime')}</b><code>cheapbuddy.media</code></div><div className="hypit-flow-row"><span>03</span><b>{t('hypitFlowBuild')}</b><code>check → plan → build</code></div><div className="hypit-board-foot">{t('hypitBoardFoot')}</div></div>
      </section>

      <div className="comfy-docs-layout section-wrap">
        <aside className="api-docs-sidebar"><span>{t('hypitOnThisPage')}</span><a href="#hypit-install">{t('hypitInstallTitle')}</a><a href="#hypit-runtime">{t('hypitRuntimeTitle')}</a><a href="#hypit-author">{t('hypitAuthorTitle')}</a><a href="#hypit-build">{t('hypitBuildTitle')}</a><a href="#hypit-safety">{t('hypitSafetyTitle')}</a></aside>
        <article className="api-docs-content">
          <section id="hypit-install" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">01</span><div><h2>{t('hypitInstallTitle')}</h2><p>{t('hypitInstallLead')}</p></div></div><div className="comfy-install-grid">{steps.map(([number, titleKey, textKey]) => <article className="comfy-step-card" key={number}><span>{number}</span><div><h3>{t(titleKey)}</h3><p>{t(textKey)}</p></div></article>)}</div><ApiCodeBlock label="npm" code={installCommand} codeId="hypit-install" copied={copied} onCopy={copyCode} t={t} /></section>

          <section id="hypit-runtime" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">02</span><div><h2>{t('hypitRuntimeTitle')}</h2><p>{t('hypitRuntimeLead')}</p></div></div><ApiCodeBlock label="hypit.runtime.json" code={runtimeConfig} codeId="hypit-runtime" copied={copied} onCopy={copyCode} t={t} /><div className="api-callout"><strong>{t('hypitRuntimeNoteTitle')}</strong><p>{t('hypitRuntimeNote')}</p></div></section>

          <section id="hypit-author" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">03</span><div><h2>{t('hypitAuthorTitle')}</h2><p>{t('hypitAuthorLead')}</p></div></div><div className="hypit-code-grid"><ApiCodeBlock label="authors/generate.svml" code={authorExample} codeId="hypit-author" copied={copied} onCopy={copyCode} t={t} /><ApiCodeBlock label="runs/generate.svrun" code={runExample} codeId="hypit-run" copied={copied} onCopy={copyCode} t={t} /></div><div className="api-field-grid hypit-capability-grid"><div className="api-field-card"><code>@hypit/minimax-h3@1#minimax-h3</code><strong>MiniMax-H3</strong><p>{t('hypitVideoCapability')}</p></div></div></section>

          <section id="hypit-build" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">04</span><div><h2>{t('hypitBuildTitle')}</h2><p>{t('hypitBuildLead')}</p></div></div><ApiCodeBlock label="Hypit CLI" code={buildCommands} codeId="hypit-build" copied={copied} onCopy={copyCode} t={t} /><div className="api-callout"><strong>{t('hypitBuildNoteTitle')}</strong><p>{t('hypitBuildNote')}</p></div></section>

          <section id="hypit-safety" className="api-doc-section"><div className="api-doc-section-heading"><span className="api-doc-number">05</span><div><h2>{t('hypitSafetyTitle')}</h2><p>{t('hypitSafetyLead')}</p></div></div><div className="comfy-security-list hypit-safety-list"><span>{t('hypitSafetyItemOne')}</span><span>{t('hypitSafetyItemTwo')}</span><span>{t('hypitSafetyItemThree')}</span></div><div className="api-callout"><strong>{t('hypitSafetyWarningTitle')}</strong><p>{t('hypitSafetyWarning')}</p></div></section>
        </article>
      </div>
    </main>
    <footer className="footer api-docs-footer section-wrap"><Logo t={t} homeHref="/" /><div className="footer-note">{t('footerNote')}<br /><span>{t('poweredBy')}</span></div><p>{t('hypitFooterNote')}</p></footer>
  </div>;
}
