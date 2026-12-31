import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { clearSession, getAuthToken } from '../src/api.js';
import {
  ATTEMPT_LIMIT,
  CAMPAIGN_END,
  CAMPAIGN_LOGIN,
  CAMPAIGN_PATH,
  LEGACY_COUNT,
  LEGACY_TIERS,
  PRIZE_TIERS,
  REDEEM_LIMIT,
  REDEEM_LOGIN,
  WALLET_PATH,
  WIN_PERCENT,
} from './config.mjs';
import { campaignRequest, fingerprints, redemptionUrl } from './client.js';
import { paintCampaign, paintResult, REVEAL_MS, startRain } from './art.js';
import './style.css';

const initial = { state: 'loading', remaining: null, attemptsLeft: null, prizes: [] };
const messages = {
  BROWSER: '请允许本站使用 Cookie 后重试。',
  FINGERPRINT: '浏览器或设备验证失败，请重新验证。',
  LOGIN: '登录状态已失效，请重新登录。',
  UNAVAILABLE: '暂时无法连接活动服务，请稍后重试。',
  USED: '这封红包已经兑换过了。',
  LIMIT: '每个账号最多兑换 3 封红包，本账号已达上限。',
  INVALID_LINK: '红包链接无效，请检查链接是否完整。',
  PENDING: '正在确认钱包到账情况，请在 30 秒后重试。',
};

function ResultIcon({ kind }) {
  const ref = useRef(null);
  useLayoutEffect(() => paintResult(ref.current, kind), [kind]);
  return <canvas ref={ref} aria-hidden="true" />;
}

function Artwork() {
  return (
    <div className="art" role="img" aria-label="小羊送来一封烫金的新年利是">
      <canvas className="halo" />
      <canvas className="scatter" />
      <div className="character">
        <canvas id="ram" />
        <canvas className="wink" />
      </div>
      <div className="packet">
        <canvas className="reverse" />
        <canvas className="face" />
      </div>
      <canvas className="twinkle" />
    </div>
  );
}

function Rain({ startedAt }) {
  const ref = useRef(null);
  const [seconds, setSeconds] = useState(3);
  useLayoutEffect(() => {
    const stop = startRain(ref.current, startedAt);
    const interval = setInterval(() => {
      const remaining = Math.ceil((startedAt + REVEAL_MS - performance.now()) / 1000);
      setSeconds(Math.max(0, remaining));
      if (remaining <= 0) clearInterval(interval);
    }, 100);
    return () => {
      stop();
      clearInterval(interval);
    };
  }, [startedAt]);
  return (
    <>
      <canvas ref={ref} aria-hidden="true" />
      <h2 id="modal-title">红包雨来啦</h2>
      <p className="clock" role="status">
        {seconds ? '小羊接红包 · ' + seconds : '正在确认抽奖结果…'}
      </p>
    </>
  );
}

function PrizeLink({ prize, compact = false }) {
  const [copied, setCopied] = useState('');
  if (prize.redeemed) return <span>已兑换</span>;
  const href = redemptionUrl(prize.link);
  async function copy() {
    try {
      await navigator.clipboard.writeText(href);
      setCopied('已复制兑换链接');
    } catch {
      setCopied('请长按或右键复制兑换链接');
    }
  }
  return (
    <>
      <a className={compact ? '' : 'cta redeem'} href={href}>
        兑换到我的钱包
      </a>
      {!compact && (
        <button className="copy-link" onClick={copy}>
          {copied || '复制兑换链接'}
        </button>
      )}
    </>
  );
}

function Result({ data, campaign }) {
  if (data.outcome === 'list')
    return (
      <>
        <h2 id="modal-title">我的红包</h2>
        {!campaign.prizes.length && <p>还没有红包，先去试试手气吧。</p>}
        {campaign.prizes.map((prize) => (
          <div key={prize.drawId} className="prize-row">
            <b>${prize.value}</b>
            <PrizeLink prize={prize} compact />
          </div>
        ))}
      </>
    );
  const won = data.outcome === 'win';
  const titles = { win: '恭喜发财', limited: '三次机会已用完', closed: '红包已派完', miss: '这次没抽中' };
  return (
    <div className="open-result">
      <ResultIcon kind={data.outcome} />
      <h2 id="modal-title">{titles[data.outcome]}</h2>
      {won ? (
        <>
          <strong>${data.value}</strong>
          <p>打开链接后，红包将存入当前登录账号。</p>
          <PrizeLink prize={data} />
        </>
      ) : campaign.guaranteed ? (
        <p>下一次必得红包，派完即止。</p>
      ) : (
        <p>
          {campaign.attemptsLeft && campaign.state === 'active'
            ? '还剩 ' + campaign.attemptsLeft + ' 次机会，再试试手气吧。'
            : '祝你新年快乐，万事如意！'}
        </p>
      )}
    </div>
  );
}

function Redemption({ ticket, auth }) {
  const [status, setStatus] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!/^[a-f0-9]{64}$/.test(ticket)) {
      setStatus({ error: 'INVALID_LINK' });
      return;
    }
    const login = () => window.location.replace('/' + REDEEM_LOGIN + ticket);
    if (!auth) {
      login();
      return;
    }
    let active = true;
    setStatus(null);
    campaignRequest('redeem', auth, { token: ticket })
      .then((result) => {
        if (!active || getAuthToken() !== auth) return;
        setStatus(result);
      })
      .catch((error) => {
        if (!active || getAuthToken() !== auth) return;
        if (error.message === 'LOGIN') {
          clearSession();
          login();
          return;
        }
        setStatus({ error: error.message });
      });
    return () => {
      active = false;
    };
  }, [ticket, auth, retry]);

  if (!status)
    return (
      <h2 id="modal-title" role="status">
        正在兑换红包…
      </h2>
    );
  if (status.error)
    return (
      <>
        <ResultIcon kind="empty" />
        <h2 id="modal-title">红包兑换</h2>
        <p role="status">{messages[status.error] || messages.UNAVAILABLE}</p>
        {!['LIMIT', 'USED', 'INVALID_LINK'].includes(status.error) && (
          <button className="cta" onClick={() => setRetry((i) => i + 1)}>
            重新确认
          </button>
        )}
      </>
    );
  return (
    <div className="open-result">
      <ResultIcon kind="success" />
      <h2 id="modal-title">{status.alreadyRedeemed ? '这封红包已到账' : '红包已到账'}</h2>
      <strong>${status.value}</strong>
      <p>已存入当前账号的钱包。</p>
      <a className="cta" href="/#account">
        查看我的钱包
      </a>
    </div>
  );
}

function readTicket() {
  return location.hash.startsWith('#redeem=') ? location.hash.slice('#redeem='.length) : null;
}

function Stock({ remaining }) {
  const [count, setCount] = useState(null);
  const initialized = useRef(false);
  useEffect(() => {
    if (remaining === null) return;
    if (initialized.current || remaining <= LEGACY_COUNT || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setCount(remaining);
      return;
    }
    initialized.current = true;
    const start = performance.now();
    let frame;
    function tick(now) {
      const fraction = Math.min(1, (now - start) / 1200);
      setCount(Math.round(remaining - (remaining - LEGACY_COUNT) * (1 - fraction) ** 3));
      if (fraction < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [remaining]);
  return (
    <span>
      剩余 <b id="stock">{count ?? '—'}</b> 封
    </span>
  );
}

function App() {
  const [auth, setAuth] = useState(getAuthToken);
  const [ticket, setTicket] = useState(readTicket);
  const [reload, setReload] = useState(0);
  const refresh = () => setReload((value) => value + 1);

  useEffect(() => {
    const sync = () => setAuth(getAuthToken());
    const navigate = () => setTicket(readTicket());
    const restore = (event) => {
      sync();
      if (event.persisted) refresh();
    };
    window.addEventListener('storage', sync);
    window.addEventListener('cheapbuddy:session-change', sync);
    window.addEventListener('pageshow', restore);
    window.addEventListener('hashchange', navigate);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('cheapbuddy:session-change', sync);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('hashchange', navigate);
    };
  }, []);

  if (location.pathname === WALLET_PATH || ticket !== null) {
    const active = Date.now() < CAMPAIGN_END;
    const back = () => location.replace(Date.now() < CAMPAIGN_END ? CAMPAIGN_PATH : '/');
    return (
      <dialog className="wallet" open aria-labelledby="modal-title">
        <button className="close" aria-label="关闭" onClick={back}>×</button>
        <Redemption key={ticket} auth={auth} ticket={ticket} />
        <div className="links">
          <button className="link" onClick={back}>{active ? '返回活动' : '返回首页'}</button>
        </div>
      </dialog>
    );
  }
  return <Campaign key={auth} auth={auth} reload={reload} refresh={refresh} />;
}

function Campaign({ auth, reload, refresh }) {
  const [campaign, setCampaign] = useState(initial);
  const [device, setDevice] = useState(null);
  const [problem, setProblem] = useState('');
  const [result, setResult] = useState(null);
  const [startedAt, setStartedAt] = useState(null);
  const pending = useRef(null);
  const dialog = useRef(null);
  const busy = startedAt !== null;
  const legacy = campaign.total === LEGACY_COUNT;
  const tiers = legacy ? LEGACY_TIERS : PRIZE_TIERS;
  const total = tiers.reduce((sum, item) => sum + item.value * item.count, 0);

  useLayoutEffect(paintCampaign, [legacy]);
  useEffect(() => {
    const checkDeadline = () => {
      if (Date.now() >= CAMPAIGN_END) location.replace('/');
    };
    const timer = setTimeout(checkDeadline, Math.max(0, CAMPAIGN_END - Date.now()));
    window.addEventListener('pageshow', checkDeadline);
    document.addEventListener('visibilitychange', checkDeadline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', checkDeadline);
      document.removeEventListener('visibilitychange', checkDeadline);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setProblem('');
    async function load() {
      try {
        const fields = auth ? await fingerprints() : {};
        const data = await campaignRequest('status', auth, fields, signal);
        if (!signal.aborted) {
          setDevice(fields);
          setCampaign(data);
        }
      } catch (error) {
        if (signal.aborted) return;
        const data = await campaignRequest('status', null, {}, signal).catch(() => null);
        if (signal.aborted) return;
        if (data) setCampaign(data);
        setDevice(null);
        setProblem(messages[error.message] ? error.message : 'UNAVAILABLE');
      }
    }
    load();
    return () => controller.abort();
  }, [auth, reload]);

  const open = busy || !!result;
  useLayoutEffect(() => {
    if (open && !dialog.current.open) dialog.current.showModal();
    if (!open && dialog.current.open) dialog.current.close();
  }, [open]);

  function close() {
    if (busy) return;
    setResult(null);
  }

  async function draw() {
    if (busy || pending.current?.running || !device || !auth || campaign.state !== 'active' || !campaign.attemptsLeft) return;
    const drawId = pending.current?.drawId || crypto.randomUUID();
    const request = { drawId, running: true };
    pending.current = request;
    const start = performance.now();
    setStartedAt(start);
    setProblem('');
    const fields = { ...device, drawId };
    try {
      // Start the server draw on the click. Only the reveal waits three seconds.
      const response = campaignRequest('draw', auth, fields).catch((error) => {
        if (error.message === 'BROWSER') return campaignRequest('draw', auth, fields);
        throw error;
      });
      const [data] = await Promise.all([response, new Promise((resolve) => setTimeout(resolve, REVEAL_MS))]);
      if (pending.current !== request || getAuthToken() !== auth) return;
      const { result: outcome, ...next } = data;
      pending.current = null;
      setCampaign(next);
      setResult(outcome);
    } catch (error) {
      if (pending.current !== request) return;
      pending.current = { drawId, running: false };
      setProblem(messages[error.message] ? error.message : 'UNAVAILABLE');
    } finally {
      if (getAuthToken() === auth) setStartedAt(null);
    }
  }

  const guest = !auth || problem === 'LOGIN';
  const active = campaign.state === 'active';
  const left = campaign.attemptsLeft;
  const showPrizes = () => setResult({ outcome: 'list' });
  const unclaimed = campaign.prizes.filter(prize => !prize.redeemed).length;
  const canCollect = !guest && unclaimed > 0 && (!left || !active);
  function action() {
    if (problem && !device && problem !== 'LOGIN')
      return (
        <button className="cta" onClick={refresh}>
          重新验证
        </button>
      );
    if (canCollect) {
      return <button className="cta" onClick={showPrizes}>查看我的红包</button>;
    }
    if (!active) {
      const labels = { 'sold-out': '红包已派完', upcoming: '活动待开启', loading: '正在加载…' };
      return (
        <button className="cta" disabled>
          {labels[campaign.state]}
        </button>
      );
    }
    if (guest)
      return (
        <a className="cta" href={'/' + CAMPAIGN_LOGIN}>
          登录抢红包
        </a>
      );
    return (
      <button id="draw" className="cta" onClick={draw} disabled={busy || !left || !device}>
        {busy ? '正在接红包…' : left ? (pending.current ? '重试本次抽奖' : '立即抢红包') : '抽奖次数已用完'}
      </button>
    );
  }

  return (
    <>
      <main>
        <div className="stage">
          <canvas id="backdrop" aria-hidden="true" />
          <header className="width">
            <a className="brand" href="/">
              <img src="/cheapbuddy-mark.svg" alt="" />
              CheapBuddy
            </a>
            <nav aria-label="活动导航">
              <a href="#rules">活动规则</a>
              <button className="mine" onClick={() => (guest ? location.assign('/' + CAMPAIGN_LOGIN) : showPrizes())}>
                <canvas id="purse" aria-hidden="true" />
                我的红包
              </button>
              <a href="/">
                返回首页 <span aria-hidden="true">↗</span>
              </a>
            </nav>
          </header>
          <section className="hero width" id="home">
            <div className="copy">
              <div className="identity">
                <canvas className="flower" aria-hidden="true" />
                <b>2027</b> 新春好礼
              </div>
              <h1 aria-label="新年利是">
                <canvas id="campaign-title" />
              </h1>
              <p className="description">
                {campaign.total > 0 && (
                  <>
                    瓜分 <b>${total.toLocaleString('en-US')}</b> 新年红包，
                  </>
                )}
                单封最高 <b>$50</b>
              </p>
            </div>
            <Artwork />
            <div className="action">
              {action()}
              {canCollect && <div className="draw-note"><span>待兑换 <b>{unclaimed}</b> 封</span></div>}
              {active && left !== 0 && (
                <div className="draw-note">
                  <span className="chance" aria-hidden="true">
                    {Array.from({ length: ATTEMPT_LIMIT }, (_, i) => (
                      <i className={i >= (left ?? ATTEMPT_LIMIT) ? 'spent' : ''} key={i} />
                    ))}
                  </span>
                  <span>
                    {campaign.guaranteed ? <b>本次必中</b> : (
                      <>{guest ? '每人可抽' : '还可抽'} <b>{left ?? ATTEMPT_LIMIT}</b> 次</>
                    )}
                  </span>
                </div>
              )}
              {problem && (
                <p className="problem" role="status">
                  {messages[problem]}
                </p>
              )}
            </div>
          </section>
        </div>
        <section className="pool width">
          <div className="pool-head">
            <h2>
              <canvas className="flower" aria-hidden="true" />
              红包奖池
            </h2>
            <p className="stats">
              <Stock remaining={campaign.remaining} />
              <span>派完即止</span>
            </p>
          </div>
          <ul className="tiers">
            {[...tiers].reverse().map(({ value, count }) => (
              <li className="tier" data-value={value} key={value}>
                <canvas aria-hidden="true" />
                <div>
                  <b>
                    <small>$</small>
                    {value}
                  </b>
                  <p>{campaign.total ? count + ' 封' : '—'}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section className="width" id="rules">
          <h2>
            <canvas className="flower" aria-hidden="true" />
            活动规则
          </h2>
          <dl>
            <div>
              <dt>每人 {ATTEMPT_LIMIT} 次机会</dt>
              <dd>北京时间 2027 年 1 月 3 日 00:00 截止。登录后可抽取，系统核验账号、浏览器和设备指纹，共用设备可能共用次数。</dd>
            </div>
            <div>
              <dt>前两次没中，第三次必中</dt>
              <dd>同一账号前两次都没中，第三次必得一封。其余每次中奖概率为 {WIN_PERCENT}%。面额随机，红包派完即止。</dd>
            </div>
            <div>
              <dt>一键兑换到钱包</dt>
              <dd>打开链接自动存入登录账号的钱包。每条链接限兑 1 次，每个账号最多兑 {REDEEM_LIMIT} 次。请保存链接，活动结束后仍可兑换。</dd>
            </div>
          </dl>
        </section>
      </main>
      <footer className="width">
        <span>© 2027 CheapBuddy</span>
        <a href="#home">回到顶部 ↑</a>
      </footer>
      <dialog
        ref={dialog}
        className={busy ? 'catching' : ''}
        aria-labelledby="modal-title"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        {busy ? (
          <Rain startedAt={startedAt} />
        ) : (
          open && (
            <>
              <button className="close" aria-label="关闭" onClick={close}>
                ×
              </button>
              <Result data={result} campaign={campaign} />
              <div className="links">
                <button className="link" onClick={close}>
                  返回活动
                </button>
              </div>
            </>
          )
        )}
      </dialog>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
