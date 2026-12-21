// Shared by the two independently built CheapBuddy clients. Keep this file
// identical to src/customer-session.js when regenerating the Sub2API patch.
export function customerSites(origin, local = false) {
  if (['https://cheapbuddy.cc', 'https://www.cheapbuddy.cc', 'https://console.cheapbuddy.cc'].includes(origin)) {
    return { main: 'https://cheapbuddy.cc', console: 'https://console.cheapbuddy.cc', api: 'https://console.cheapbuddy.cc' }
  }
  if (local) {
    for (const [shop, dashboard] of [[5174, 5175], [5184, 5187]]) {
      const host = 'http://127.0.0.1:'
      if (origin === host + shop || origin === host + dashboard) {
        return { main: host + shop, console: host + dashboard, api: host + 18082 }
      }
    }
  }
  return null
}

// Hints are used to avoid touching administrator sessions and to detect local
// account changes. Only the API authenticates the token and authorizes access.
function hints(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(part))
  } catch {
    return {}
  }
}

async function proof(refresh) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(refresh))
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}

function chooseAccount(english, dashboard, ended, resume) {
  const dialog = document.createElement('dialog')
  dialog.dataset.customerConflict = ''
  dialog.setAttribute('aria-labelledby', 'cb-account-title')
  dialog.setAttribute('aria-describedby', 'cb-account-reason')
  dialog.style.cssText = 'width:min(420px,calc(100% - 32px));margin:auto;padding:25px;border:1px solid #326354;border-radius:20px;background:#091725;color:#eaf6fb;box-shadow:0 22px 90px #0007;font:15px/1.7 system-ui;text-align:left'
  const title = document.createElement('h2')
  title.id = 'cb-account-title'
  title.style.cssText = 'font-size:21px;font-weight:750;margin:0'
  title.textContent = ended
    ? (english ? 'Your sign-in has changed' : '登录状态已更改')
    : (english ? 'Different accounts detected' : '两站登录的账号不同')
  const body = document.createElement('p')
  body.id = 'cb-account-reason'
  body.style.cssText = 'color:#b7cbd7;margin:12px 0 20px'
  body.textContent = ended
    ? (english ? 'The previous sign-in has ended. Use the account now signed in on the other site?' : '本站的登录已失效。是否使用另一站当前登录的账号？')
    : (english ? 'CheapBuddy and your console are signed in to different accounts. Choose an account to continue. Orders stay separate.'
      : '主站和控制台使用了不同的 CheapBuddy 账号。请先选择要使用的账号，两边的订单会分别保留。')
  const main = english ? 'main site' : '主站'
  const consoleName = english ? 'console' : '控制台'
  const here = dashboard ? consoleName : main
  const there = dashboard ? main : consoleName
  const keep = ended ? (english ? 'Stay signed out' : '保持未登录')
    : (english ? 'Keep the ' + here + ' account' : '保留' + here + '账号')
  dialog.append(title, body)
  return new Promise(resolve => {
    let pending = false
    const finish = account => {
      dialog.close()
      dialog.remove()
      resolve(account)
    }
    const unavailable = document.createElement('p')
    unavailable.setAttribute('role', 'alert')
    unavailable.style.cssText = 'margin:0;color:#ffd379'
    dialog.append(unavailable)
    const buttons = []
    for (const other of [false, true]) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = other
        ? (english ? 'Use the ' + there + ' account' : '使用' + there + '账号')
        : keep
      button.style.cssText = 'cursor:pointer;display:block;width:100%;font-weight:650;border-radius:10px;border:1px solid #407063;padding:12px;margin-top:10px;' +
        (other ? 'background:transparent;color:#cfebf7' : 'background:#49e4b0;color:#041e22')
      button.onclick = async () => {
        if (pending) return
        if (!other) return finish(null)
        pending = true
        const label = button.textContent
        buttons.forEach(item => { item.disabled = true })
        button.textContent = english ? 'Checking account…' : '正在核对账号…'
        unavailable.textContent = ''
        const result = await resume().catch(() => null)
        if (result?.data) return finish(result.data)
        // Never render the previous account as if a requested switch worked.
        unavailable.textContent = english
          ? 'Could not switch accounts. Try again or choose the first option.'
          : '暂时无法切换账号。请重试或选择“' + keep + '”。'
        pending = false
        buttons.forEach(item => { item.disabled = false })
        button.textContent = label
        button.focus()
      }
      buttons.push(button)
      dialog.append(button)
    }
    dialog.oncancel = event => { event.preventDefault(); if (!pending) finish(null) }
    document.body.append(dialog)
    dialog.showModal()
  })
}

export function customerSession(site) {
  const sites = typeof window !== 'undefined'
    ? customerSites(window.location.origin, import.meta.env?.VITE_CHEAPBUDDY_SSO_LOCAL === '1') : null
  const dashboard = site === 'console'
  const enabled = sites && (location.origin === sites.console) === dashboard
  const prefix = dashboard ? '' : 'cheapbuddy_'
  const tokenKey = prefix + 'auth_token'
  const refreshKey = prefix + 'refresh_token'
  const userKey = prefix + 'auth_user'
  const pendingKey = 'cb_pending_signout'
  const pausedKey = 'cb_declined_resume'
  const token = () => localStorage.getItem(tokenKey)
  let busy = false
  let stopped = false
  let keep = ''
  let started = false

  function english() {
    const language = dashboard ? localStorage.getItem('sub2api_locale') :
      new URLSearchParams(location.search || location.hash.split('?')[1]).get('lang') || localStorage.getItem('cheapbuddy_language')
    return (language || document.documentElement.lang || navigator.language).startsWith('en')
  }

  async function send(operation, headers = {}) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 4500)
    try {
      const response = await fetch(sites.api + '/api/v1/auth/console-session/' + operation, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
        credentials: 'include', cache: 'no-store', redirect: 'error', referrerPolicy: 'strict-origin',
        keepalive: operation === 'logout', signal: controller.signal
      })
      if (response.status !== 200) return { status: response.status }
      const { data } = await response.json()
      if (data?.user?.role !== 'user' || !data.access_token || !data.refresh_token || !data.expires_in) {
        throw new Error('Invalid customer response')
      }
      return { status: 200, data }
    } finally {
      clearTimeout(timeout)
    }
  }

  function store(login) {
    if (!login) {
      for (const key of [tokenKey, refreshKey, userKey]) localStorage.removeItem(key)
      if (dashboard) localStorage.removeItem('token_expires_at')
      return
    }
    localStorage.setItem(userKey, JSON.stringify(login.user))
    localStorage.setItem(refreshKey, login.refresh_token)
    if (dashboard) localStorage.setItem('token_expires_at', String(Date.now() + login.expires_in * 1000))
    localStorage.setItem(tokenKey, login.access_token)
  }

  async function finishLogout() {
    const pending = localStorage.getItem(pendingKey)
    if (!pending) return true
    const { status } = await send('logout', { 'X-CB-Session': pending })
    if (status !== 204 && status !== 409) return false
    if (localStorage.getItem(pendingKey) === pending) localStorage.removeItem(pendingKey)
    return true
  }

  async function logout() {
    if (!enabled) return
    const { sid, role } = hints(token())
    stopped = true
    if (role !== 'user' || !sid?.startsWith('cb1_')) return
    // This ID is not a login secret. Retain only the logout intent when offline.
    localStorage.setItem(pendingKey, sid)
    try { await finishLogout() } catch { /* retry before the next restore */ }
  }

  // undefined leaves the existing login alone. Only an ended shared session
  // clears the local customer credentials. No fallback from errors to a new user.
  async function resolve(access, refresh) {
    const current = hints(access)
    if (access && current.role !== 'user') return
    if (!(await finishLogout())) return
    if (!access) return sessionStorage.getItem(pausedKey) ? undefined : (await send('resume')).data
    if (keep && keep === current.sid) return
    const linked = current.sid?.startsWith('cb1_')
    const headers = { Authorization: 'Bearer ' + access }
    if (!linked && refresh) headers['X-CB-Proof'] = await proof(refresh)
    let result = await send('link', headers)
    const ended = result.status === 401 && linked
    if (ended) {
      result = await send('resume', { 'X-CB-Session': current.sid })
      if (result.status === 204) return null
    }
    if (result.status === 409) {
      const replacement = await chooseAccount(english(), dashboard, ended, () => send('resume'))
      if (replacement) return replacement
      if (ended) {
        // A different login may have replaced the cookie while this tab was
        // idle. Do not sign into it on the reload that clears the old UI.
        sessionStorage.setItem(pausedKey, '1')
        return null
      }
      keep = current.sid
      return
    }
    if (result.data?.user.id === current.user_id) return result.data
  }

  async function login(original) {
    if (!enabled || original?.user?.role !== 'user') return original
    sessionStorage.removeItem(pausedKey)
    stopped = false
    keep = ''
    busy = true
    try {
      const result = await resolve(original.access_token, original.refresh_token)
      return result || original
    } catch {
      return original
    } finally {
      busy = false
    }
  }

  function excluded() {
    if (!enabled) return true
    if (!dashboard) return false
    return /^\/(admin|payment|auth|oauth|setup)(\/|$)/.test(location.pathname) ||
      new URLSearchParams(location.search).get('redirect')?.startsWith('/admin') ||
      !!localStorage.getItem('pending_auth_session')
  }

  async function reconcile(first = false) {
    if (busy || excluded()) return
    if (stopped) { await finishLogout().catch(() => {}); return }
    const before = token()
    busy = true
    try {
      const next = await resolve(before, localStorage.getItem(refreshKey))
      if (stopped || before !== token() || next === undefined) return
      store(next)
      if (!first) location.reload()
    } catch {
      // A network error is not an instruction to replace a local identity.
    } finally {
      busy = false
    }
  }

  async function start() {
    if (started || !enabled) return
    started = true
    // Avoid a blank page on a slow connection without mounting order views
    // before an account conflict has been resolved.
    /** @type {HTMLDivElement | undefined} */
    let notice
    const timer = setTimeout(() => {
      if (document.querySelector('[data-customer-conflict]')) return
      notice = document.createElement('div')
      notice.setAttribute('role', 'status')
      notice.style.cssText = 'padding:15vh 12px;text-align:center;font:15px/1.6 system-ui'
      notice.textContent = english() ? 'Checking your sign-in…' : '正在确认登录状态…'
      document.body.append(notice)
    }, 300)
    try {
      await reconcile(true)
    } finally {
      clearTimeout(timer)
      notice?.remove()
    }
    const check = () => { if (!document.hidden) void reconcile() }
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    window.addEventListener('pageshow', e => { if (e.persisted) check() })
    document.addEventListener('visibilitychange', check)
    window.addEventListener('storage', e => {
      if (e.key !== tokenKey || excluded()) return
      const old = hints(e.oldValue)
      const next = hints(e.newValue)
      if (old.role === 'admin' || next.role === 'admin') return
      if (old.sid !== next.sid) location.reload()
    })
    setInterval(() => {
      if (hints(token()).sid?.startsWith('cb1_') || localStorage.getItem(pendingKey)) check()
    }, 8000)
  }

  return { sites: enabled ? sites : null, start, login, logout }
}
