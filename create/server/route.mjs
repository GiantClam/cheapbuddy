import { createStudioHandler } from './studio.mjs';

export function studioRoute() {
  const { SUB2API_URL: accountBase, CHEAPBUDDY_RELAY_URL: relayBase } = process.env;
  const demo = process.env.VITE_STUDIO_MOCK === 'true';
  const loopback = /^http:\/\/127\.0\.0\.1:\d+$/;
  const safeMode = !demo || (loopback.test(accountBase) && loopback.test(relayBase));
  const handle = safeMode && accountBase && relayBase
    ? createStudioHandler({ accountBase, relayBase }) : null;
  const route = async (req, res) => {
    if (handle) return handle(req, res);
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ code: 'UNAVAILABLE' }));
  };
  route.close = () => handle?.close();
  return route;
}
