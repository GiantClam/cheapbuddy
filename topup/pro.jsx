import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Header, Footer, Icon } from './shared.jsx';
import { Faq, Purchase, Steps, officialPro, useInitialAnchor } from './selection.jsx';
import { proPlans, priceText } from './plans.js';
import { proLabels } from './tiers.js';
import artwork from './assets/pro-passes.webp';
import './pro.css';

const steps = [
  ['选择 Pro 档位', '比较每周用量和适用场景。核对演示合计后，点「立即购买」。'],
  ['核对示例信息', '点「去复制」获取示例 Session，复制后返回并点「粘贴」。验证账号信息后，核对弹窗并点「确认此账号」。'],
  ['模拟扫码支付', '同意购买须知，点「立即购买」创建模拟订单。进入支付宝模拟收银台后，选择模拟结果或取消本单。'],
  ['查看订单详情', '支付成功后可点「查看订单」，5 秒后自动进入详情。演示不会扣款或升级会员，刷新后订单会清空。'],
];

const questions = [
  ['已有 Plus，什么时候值得考虑 Pro？', '如果日常写作、问答和轻量开发还够用，可以继续使用 Plus。如果频繁遇到用量限制，或希望使用 Pro 模型，可以先比较最近一周的工作量和三档差异。'],
  ['Pro 100、200、500 的核心功能有区别吗？', '三档均提供 Pro 模型、深度研究、文件上传和图像生成。主要区别在于每周可用量与超高速模式支持的模型。'],
  ['Pro 100 和 Pro 200 怎么选？', '日常开发、写作和研究可以先看 Pro 100。若常做大范围重构、需要连续处理多份资料，且现有用量不足，可考虑 Pro 200。'],
  ['为什么没有标明固定的 Codex 倍数？', '使用不同模型、推理强度和速度，或一次处理更多文件，消耗的用量都会不同。每周用量无法直接换算成固定的任务次数。'],
  ['在哪里看剩余用量和重置时间？', '打开 ChatGPT 的设置，查看「用量」里的剩余比例与重置时间。具体入口和可用模型以你的账号界面为准。'],
  ['Pro 500 怎么办理？', '选中 Pro 500，核对合计后点击「立即购买」进入模拟结账。全程使用内置示例，不扣款、不开通会员。'],
  ['已有会员能补差价升级吗？', '这里不读取你的会员状态，也不计算剩余天数或补差价。变更实际套餐前，请在订阅账号的官方管理页面核对生效时间、费用与续订条件。'],
  ['验证示例账号时需要登录吗？', '不用。验证只会在本页标记内置的演示账号，不会访问你的 ChatGPT 账号。请勿提供密码、验证码或登录凭据。'],
  ['如何体验支付宝付款？', '本页仅模拟支付宝付款，手续费为 ¥0。页面中的扫码示意图无法付款，无需打开支付应用。'],
  ['支付成功后，在哪里查看订阅和订单？', '点「查看订单」或等 5 秒自动进入详情，核对本单和充值进度。进入详情 8 秒后可预览通知。模拟成功不会开通会员，刷新后订单清空。实际订阅状态请在 ChatGPT 中查看。'],
  ['会自动续费或给 CheapBuddy API 钱包充值吗？', '不会。这里演示一次月度订阅，不扣费、不自动续费。ChatGPT 的用量或官方权益不会增加 CheapBuddy API 余额。'],
];

const audiences = [
  ['code', '软件开发', '改一个模块、补几组测试，先看 Pro 100。经常需要跨仓库改动、反复跑长任务，再比较 Pro 200。'],
  ['search', '科研与数据分析', '少量论文精读可从 Pro 100 开始。每周都要比对大量文献、分析多份文件时，重点看 Pro 200 的用量。'],
  ['pen', '专业内容创作', '写提纲、润色短稿可以先用 Plus。需要反复处理长篇素材、做深度调研时，再评估 Pro 100。'],
  ['flow', '自动化与智能体开发', '多个项目持续运行 Codex 任务时，先核对 Pro 200 的实际消耗。若仍频繁见底，可考虑 Pro 500。'],
];

function Picker() {
  const [plan, setPlan] = useState(proPlans[0]);
  return <section className="pro-picker" aria-labelledby="picker-title" data-plan={plan.id}>
    <div className="picker-title">
      <h2 id="picker-title">选择 Pro 套餐</h2>
      <span>单次 1 个月</span>
    </div>
    <div className="tiers" role="radiogroup" aria-label="选择 Pro 档位">
      {proPlans.map(item => <label data-plan={item.id} key={item.id}>
        <input type="radio" name="tier" value={item.id} aria-label={item.name}
          checked={item === plan} onChange={() => setPlan(item)} />
        <strong>{item.name}</strong>
        <small className="tier-tag">{proLabels[item.id]}</small>
        <span>{item.pro.workload}</span>
        <b>{priceText(item)}</b>
      </label>)}
    </div>
    <div className="use-case" aria-live="polite">
      <h3><Icon name="bolt" size={17} />{plan.name} · 选购示例</h3>
      <p>{plan.pro.example}</p>
    </div>
    <Purchase plan={plan} />
    <p className="note"><Icon name="shield" size={16} />人民币演示价 · 不扣款，不开通会员</p>
  </section>;
}

const rows = [
  ['演示月价', priceText],
  ['工作场景', plan => plan.pro.workload],
  ['每周用量', plan => plan.pro.usage],
  ['超高速', plan => plan.pro.speed],
  ['办理方式', () => '模拟支付'],
];

function Comparison() {
  return <section className="comparison wrap" id="compare">
    <div className="section-heading">
      <h2>三档 Pro 怎么选？</h2>
      <a className="source" href={officialPro} target="_blank" rel="noopener noreferrer">
        查看 OpenAI 档位说明 <Icon name="external" size={16} />
      </a>
    </div>
    <p className="comparison-intro">5x、20x、50x 为本站档位标识。可用模型和实际额度请以 ChatGPT 账号显示为准。</p>
    <div className="comparison-table">
      <table aria-label="Pro 100、Pro 200、Pro 500 套餐对比">
        <thead>
          <tr><th scope="col">对比项</th>{proPlans.map(plan =>
            <th key={plan.id} scope="col" data-plan={plan.id}>{plan.name} <small>{proLabels[plan.id]}</small></th>)}</tr>
        </thead>
        <tbody>{rows.map(([label, value]) =>
          <tr key={label}><th scope="row">{label}</th>{proPlans.map(plan =>
            <td key={plan.id}>{value(plan)}</td>)}</tr>
        )}</tbody>
      </table>
    </div>
    <p className="note">ChatGPT 与 Codex 共享每周用量。模型、推理强度和任务规模都会影响消耗，剩余额度与重置时间请在 ChatGPT 的「设置 → 用量」中查看。</p>
  </section>;
}

function ProPage() {
  useInitialAnchor();
  return <>
    <Header pro />
    <main className="pro-page">
      <section id="choose" className="wrap pro-hero">
        <div className="pro-headline">
          <h1>ChatGPT <em>Pro</em></h1>
          <p>从日常编程到多项目并行，按工作量选择订阅档位。</p>
          <img src={artwork} alt="" width="1672" height="941" fetchPriority="high" />
        </div>
        <Picker />
      </section>
      <Comparison />
      <section className="audiences wrap">
        <div className="section-heading"><h2>哪些人适合用 Pro？</h2><a href="#choose" className="source">选择套餐 <Icon name="arrow" size={16} /></a></div>
        <div className="use-grid">
          {audiences.map(([icon, name, body]) => <article key={name}>
            <Icon name={icon} size={25} /><div><h3>{name}</h3><p>{body}</p></div>
          </article>)}
        </div>
      </section>
      <Steps title="Pro 升级流程" items={steps} />
      <Faq title="Pro 常见问题" back="#choose" questions={questions} />
    </main>
    <Footer />
  </>;
}

createRoot(document.getElementById('root')).render(<ProPage />);
