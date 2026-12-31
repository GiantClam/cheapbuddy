// Only route selectors round-trip through login. Messages, URLs and credentials never do.
export function chatProject(params) {
  const ids = params.getAll('project');
  return ids.length === 1 && /^[A-Za-z0-9_-]{1,80}$/.test(ids[0]) ? ids[0] : '';
}

function validListing(value) {
  return typeof value === 'string' && /^(?:skills|mkt\.[a-f0-9]{24})$/.test(value);
}

export function chatListing(params) {
  const ids = params.getAll('listingId');
  return ids.length === 1 && validListing(ids[0]) ? ids[0] : '';
}

export function chatPath(lang, projectId = '', listingId = '') {
  const query = new URLSearchParams({ lang: lang === 'en' ? 'en' : 'zh' });
  if (projectId) query.set('project', projectId);
  else if (validListing(listingId)) query.set('listingId', listingId);
  return '/chat/?' + query;
}

export function chatLogin(hash) {
  const prefix = '#chat-login?';
  if (!hash.startsWith(prefix)) return null;
  const params = new URLSearchParams(hash.slice(prefix.length));
  const mode = params.get('mode');
  const lang = params.get('lang');
  if (![...params.keys()].every((key) => ['lang', 'mode', 'project', 'listingId'].includes(key) && params.getAll(key).length === 1)
      || !['login', 'register'].includes(mode) || !['zh', 'en'].includes(lang)) return null;
  const project = chatProject(params);
  if (params.has('project') && !project) return null;
  const listing = chatListing(params);
  if (params.has('listingId') && !listing) return null;
  return { chat: true, lang, mode, href: chatPath(lang, project, listing) };
}

// Recovery uses a same-tab draft owned by the embedded workbench. The
// parent is only allowed to navigate to a project on this site.
export function chatRecoveryPath(language, message) {
  if (message?.type !== 'cheapbuddy:recover' || typeof message.projectId !== 'string') return null;
  if (message.projectId && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(message.projectId)) return null;
  return chatPath(language, message.projectId);
}

export function studioPath(lang, project, session, listing = '') {
  let target = '/home';
  if (project && String(session?.projectId) === project) target = '/p/' + encodeURIComponent(project) + '/chat';
  else if (!project && validListing(listing)) {
    target += '?fariSection=skills';
    if (listing !== 'skills') target += '&listingId=' + listing;
  }
  return '/chat/studio/?lang=' + (lang === 'en' ? 'en' : 'zh') + '#' + target;
}
