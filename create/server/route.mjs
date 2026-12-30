import { resolve, sep } from 'node:path';
import { createStudioHandler } from './studio.mjs';

export function studioRoute() {
  const { SUB2API_URL: accountBase, CHEAPBUDDY_RELAY_URL: relayBase, CHEAPBUDDY_STUDIO_DIR } = process.env;
  const dir = CHEAPBUDDY_STUDIO_DIR && resolve(CHEAPBUDDY_STUDIO_DIR);
  const demo = process.env.VITE_STUDIO_MOCK === 'true';
  const loopback = /^http:\/\/127\.0\.0\.1:\d+$/;
  const safeMode = !demo || (loopback.test(accountBase) && loopback.test(relayBase));
  // Nothing stored in public, built assets or served source directories.
  const inside = (root) => dir === root || dir?.startsWith(root + sep);
  const privateDir = dir && (!inside(resolve('.')) || inside(resolve('test-results/creation/private')));
  const handle = safeMode && privateDir && accountBase && relayBase
    ? createStudioHandler({ accountBase, relayBase, dir }) : null;
  const route = async (req, res) => {
    if (handle) return handle(req, res);
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ code: 'UNAVAILABLE' }));
  };
  route.close = () => handle?.close();
  return route;
}
