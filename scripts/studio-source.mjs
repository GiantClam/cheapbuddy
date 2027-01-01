import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(root, 'public/studio-source.tar.gz');
const maxBytes = 1024 * 1024;
const files = (dir, names) => names.trim().split(/\s+/).map(name => dir + '/' + name);

// Vite builds all pages together. Never walk the checkout or copy public/ wholesale.
const sources = [
  'package.json', 'package-lock.json', 'vite.config.js', 'index.html',
  'api-docs/index.html', 'comfyui/index.html', 'hypit/index.html',
  ...files('scripts', 'generate-llms-txt.mjs public-pages.mjs start.mjs studio-source.mjs'),
  ...files('chat', 'index.html entry.css entry.jsx middleware.mjs direct.mjs'),
  ...files('new-year', 'index.html entry.jsx style.css art.js config.mjs client.js server.mjs store.mjs'),
  ...files('create', `
    LICENSE NOTICE README.md index.html main.jsx editor.jsx gallery.jsx
    studio.css studio.js templates.js templates.jsx ui.jsx workspace.jsx
    assets/README.md assets/landscape.webp assets/product.webp assets/portrait.webp assets/city.webp
  `),
  ...files('create/server', `
    media-store.mjs media-validation.mjs payload.mjs route.mjs
    studio-account.mjs studio-image.mjs studio-index.mjs studio.mjs
  `),
  ...files('src', `
    BlogPage.jsx DocsPages.jsx LaunchNotice.jsx SiteLayout.jsx affiliate.js announcements.js
    api.js auth-registration.js chat-api.js chat-entry.js creation-entry.js customer-session.js home-offers.css i18n.js
    key-groups.js launch-notice.css main-customer.js main.jsx models.js payment.js paywall.css
    platform-config.js pricing.js PricingPage.jsx pricing-page.css public-copy.js public-page.js site-layout.css styles.css
    stripe-payment.js subscription-entry.js usage.js WalletStripeCheckout.jsx wallet-stripe-checkout.css
    fonts/dm-mono-400.woff2 fonts/dm-mono-500.woff2 fonts/manrope-latin.woff2
    home/gemini-banner.webp home/network.webp home/sale-banner.webp
  `),
  ...files('topup', `
    index.html checkout/index.html orders/index.html pro/index.html
    demo/index.html demo/checkout/index.html demo/pro/index.html demo/layout.css
    account.js checkout.css checkout.jsx intro.css intro.jsx plans.js pro.css pro.jsx
    selection.css selection.jsx sessionField.jsx sessionSource.css sessionSource.jsx
    shared.css shared.jsx simulation.js tiers.js ui.jsx
    assets/checkout-passes.webp assets/four-passes.webp assets/pro-passes.webp assets/pro500-pass.svg
  `),
  ...files('topup/live', `
    cashier.jsx catalog.js checkout.jsx content.js inbox.jsx live.css order-ui.jsx orders.css
    orders.jsx plan-emblem.css plan-emblem.jsx plan-pass.css plan-pass.jsx redeem-code.jsx store.css store.jsx
    target-account.jsx target-email.js ui.jsx
  `),
  ...files('content/blog', `
    cheapbuddy-media-api-guide.md claude-5-6.md claude-stable-channel-guide.md
    cli-base-url-templates.md comfyui-cheapbuddy-workflows.md deepseek-harness-cheapbuddy.md
    gemini-helium.md gpt-image-2-6-guide.md one-balance-model-routing.md
  `),
  ...files('public', `
    404.html _redirects cheapbuddy-mark.svg gpt-image-2-6-sample.webp gpt-image-model.css
    model-pages.css og-cover.svg robots.txt sitemap.xml wechat-contact-qr.png wechat-group-qr.png
    fonts/dmmono-OFL.txt fonts/manrope-OFL.txt
    model/claude-opus-5-5/index.html model/deepseek-v4-1-flash-1017/index.html model/gpt-image-2-6/index.html
    en/model/claude-opus-5-5/index.html en/model/deepseek-v4-1-flash-1017/index.html en/model/gpt-image-2-6/index.html
  `),
];

function readSource(name) {
  if (name.length > 100 || !/^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*$/.test(name)) {
    throw new Error('Unsafe source path: ' + name);
  }
  const parts = name.split('/');
  const file = parts.pop();
  let dir = root;
  for (const part of parts) {
    dir = resolve(dir, part);
    // lstat rejects symlinks and Windows junctions at every level.
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('Unsafe source directory: ' + name);
  }
  const path = resolve(dir, file);
  const stat = fs.lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes) throw new Error('Unsafe source file: ' + name);
  return fs.readFileSync(path);
}

// POSIX ustar, short ASCII paths and regular files only. Omit host user, group and timestamps.
function header(name, size) {
  const block = Buffer.alloc(512);
  block.write(name);
  block.write('0000644\0' + '0000000\0' + '0000000\0', 100);
  block.write(size.toString(8).padStart(11, '0'), 124);
  block.write('00000000000', 136);
  block.fill(0x20, 148, 156);
  block.write('0', 156);
  block.write('ustar\0' + '00', 257);
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return block;
}

export function studioSourceArchive() {
  const blocks = [];
  for (const name of sources) {
    const data = readSource(name);
    blocks.push(header(name, data.length), data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const archive = studioSourceArchive();
  const temp = output + '.' + randomUUID();
  fs.writeFileSync(temp, archive, { flag: 'wx' });
  try {
    fs.renameSync(temp, output);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
  console.log('Wrote public/studio-source.tar.gz (' + sources.length + ' files)');
}
