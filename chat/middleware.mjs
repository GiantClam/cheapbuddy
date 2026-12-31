// The standalone pages and API docs must remain available if Studio is offline.
let pending;
export async function handleChat(request, response) {
  if (!/^\/chat\/(?:api|studio|remix)(?:[/?]|$)/.test(request.url)) return false;
  response.setHeader('Cache-Control', 'no-store');
  try {
    const entry = new URL('../studio/server.mjs', import.meta.url).href;
    pending ??= import(entry).then(({ createChatHandler }) => createChatHandler())
      .catch(error => { pending = undefined; throw error; });
    const handler = await pending;
    if (!await handler(request, response) && !response.headersSent) {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end('{"code":"CHAT_ROUTE_NOT_FOUND"}');
    }
  } catch {
    if (response.headersSent) response.destroy();
    else {
      response.writeHead(503, { 'Content-Type': 'application/json' });
      response.end('{"code":"CHAT_UNAVAILABLE"}');
    }
  }
  return true;
}
