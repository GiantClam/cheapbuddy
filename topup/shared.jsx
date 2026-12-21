import { useRef } from 'react';
import { Dialog, Icon } from './ui.jsx';
import './demo/layout.css';
export { Dialog, Icon };

function OrderHelp() {
  const dialog = useRef(null);
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => dialog.current.showModal()}>
      <Icon name="bill" size={16} />订单说明
    </button>
    <Dialog dialogRef={dialog} title="在哪里查看订单？">
      <ol className="guide-list">
        <li>弹窗点「确认此账号」只会确认示例账号。回到结账页，同意购买须知后点「立即购买」，收银台会显示以 DEMO 开头的模拟订单号。</li>
        <li>支付宝模拟付款期限为 2 小时，重试不会延长期限。到期需重新下单。</li>
        <li>模拟付款成功后可点「查看订单」，5 秒后会自动进入详情。进入详情 8 秒后显示通知预览。</li>
        <li>刷新或关闭页面后订单会清空，不支持历史查询。模拟订单不会扣款、开通会员或发送邮件。</li>
      </ol>
      <button className="btn primary" type="button" onClick={() => dialog.current.close()}>我知道了</button>
    </Dialog>
  </>;
}

export function Header({ checkout = false, pro = false }) {
  return <header className="topbar">
    <div className="wrap head-inner">
      <a href="/" className="brand" aria-label="CheapBuddy 首页">
        <span className="brand-mark"><i /><i /><i /></span>
        <span>cheap<b>buddy</b><small>.cc</small></span>
      </a>
      {!checkout && <nav aria-label="订阅代充">
        <a href={pro ? '/topup/demo/#plans' : '#plans'} aria-current={!pro ? 'page' : undefined}>全部套餐</a>
        <a href={pro ? '#choose' : '/topup/demo/pro/'} aria-current={pro ? 'page' : undefined}>Pro 专区</a>
        <a href="#steps">办理流程</a>
        <a href="#faq">常见问题</a>
        <OrderHelp />
      </nav>}
      <a className="home-link" href={checkout ? '/topup/demo/#plans' : '/'}>
        <Icon name="back" size={16} />{checkout ? '返回套餐页' : '返回首页'}
      </a>
    </div>
  </header>;
}

export function Footer() {
  return <footer className="wrap">
    <p>CheapBuddy 为独立第三方平台，与 OpenAI 无隶属关系。本页仅供体验，未提供实际代充服务。</p>
    <a href="/">返回 CheapBuddy 首页</a>
  </footer>;
}
