// Apply only when compiling the CheapBuddy Studio. Keep the vendor source intact.
export function adaptMarketSkills(source) {
  const center = '/chat/api/market/creator/earnings';
  function replace(from, to) {
    const result=source.replace(from,to);
    if (result===source) throw new Error('Unknown upstream market template at '+String(from).slice(0,70));
    source=result;
  }
  replace(/"\/creator\/earnings"/g, JSON.stringify(center));

  // A local preset isn't a public HTTPS URL. Keep the preset in the editor
  // and let the listing fall back to its category cover on this local host.
  replace(/    const marketCover = savedCover &&[\s\S]+?cover-drama\.webp"\);/, '    const marketCover = savedCover.startsWith("https://") ? savedCover : "";');
  // Deep links may initially have only an ID. Never present the placeholder's
  // price, subscriber count or share control as real while waiting or on error.
  replace('  const existing = allExploreCards.value.find(c => c.id === listingId);',
    '  quoteError.value = "";\n  activeQuote.value = undefined;\n  shareCopied.value = false;\n$&');
  replace('<div class="skDetailPage">', `<section v-if="!activeQuote && quoteError" class="skQuoteUnavailable">
        <h2>{{ words('暂时无法获取技能报价', 'Skill quote unavailable', 'Cotação indisponível') }}</h2>
        <p role="alert" class="skModalError">{{ /Skill or record not found/i.test(quoteError)
          ? words('未找到这项技能，请核对链接或返回目录。', 'Skill not found. Check the link or return to the catalog.', 'Skill não encontrada.')
          : /Quote expired|SKILL_QUOTE_EXPIRED/i.test(quoteError)
            ? words('报价已失效或版本已变更。请重新获取并确认价格。', 'The quote expired or the version changed. Get a fresh quote and confirm its price.', 'Obtenha outra cotação e confirme o preço.')
            : quoteError }}</p>
        <button class="skDarkCta" type="button" @click="openListingById(selectedCard.id)">{{ words('重新获取报价', 'Get a fresh quote', 'Nova cotação') }}</button>
      </section>
      <p v-else-if="quoteBusy && !activeQuote" class="skModalHint" role="status">{{ words('正在获取技能报价…', 'Loading the skill quote…', 'Obtendo cotação…') }}</p>
      <div v-else class="skDetailPage">`);
  replace(/(async function confirmUnlock\(\)[\s\S]*?quoteError\.value = failure\(cause\);)/,
    '$1\n    if (/Quote expired|SKILL_QUOTE_EXPIRED/i.test(quoteError.value)) activeQuote.value = undefined;');
  // Go emits pending_review, needs_changes, stopped and restricted. Avoid
  // mistaking these or an unknown status for an editable draft.
  replace('    case "in_review":', '    case "pending_review": case "in_review":');
  replace('    case "rejected":', '    case "needs_changes": case "rejected":');
  replace('    case "paused":', '    case "stopped": case "paused":');
  replace('    default: return words.value("草稿", "Draft", "Rascunho");',
    '    case "restricted": return words.value("已限制", "Restricted", "Restrita");\n    case "draft": return words.value("草稿", "Draft", "Rascunho");\n    default: return words.value("状态待核实", "Status unavailable", "Estado indisponível");');
  replace(/item\.status === 'rejected'/g, "(item.status === 'rejected' || item.status === 'needs_changes')");
  // Do not share the iframe's origin, project, token or arbitrary query.
  replace(/  const url = selectedCard\.value\.official \|\| selectedCard\.value\.catalogShowcase[\s\S]+?;\n  try \{/, `
  const card = selectedCard.value;
  const share = new URL('/chat/', assetOrigin.value || window.location.origin);
  share.searchParams.set("listingId",
    !card.official && !card.catalogShowcase && /^mkt\\.[a-f0-9]{24}$/.test(card.id) ? card.id : "skills");
  const url = share.href;
  try {`);
  // Clipboard access can be denied by a browser, especially when embedded.
  replace('const shareCopied = ref(false);', '$&\nconst shareFallback = ref("");');
  replace('  shareCopied.value = false;', '$&\n  shareFallback.value = "";');
  replace('    shareCopied.value = true;', '$&\n    shareFallback.value = "";');
  replace('    bannerNotice.value = url;', '    shareCopied.value = false;\n    shareFallback.value = url;');
  replace('<dl class="skDetailMetaBar">', `
        <p v-if="shareFallback" class="skNoticeBanner" role="status">
          <span style="user-select:all;overflow-wrap:anywhere">{{ shareFallback }}</span>
          <button type="button" :aria-label="words('关闭', 'Close', 'Fechar')" @click="shareFallback = ''">×</button>
        </p>
        $&`);

  replace('提交后将自动执行阿里云内容安全审核并进入管理后台人工审核，审核通过后即在「技能 · 探索」公开上架。', '本地模拟安全检查后提交后台，管理员审核通过才在「技能 · 探索」展示。未连接云端审核。');
  replace('Submissions pass automated Aliyun Content Safety screening and admin review before appearing in Explore.', 'Submissions use a simulated local safety check. An administrator must approve each listing before it appears in Explore.');
  replace('阿里云安全初检 + 管理后台审核上线', '本地模拟初检与后台审核');
  replace('Aliyun Content Safety + Admin review before launch', 'Local safety simulation and admin review');
  replace('所有上架技能均经过阿里云内容安全自动检测与人工复核，审核通过后即展示在「技能 · 探索」广场并持续计入你的收益账本。', '当前使用本地模拟审核服务。管理员批准后，技能会展示在「技能 · 探索」，模拟收益将计入本地账本。');
  replace('Every listing passes Aliyun Content Safety and admin review before going live in Explore and accruing revenue to your ledger.', 'The local simulation does not contact a cloud review service. Approved listings appear in Explore and accrue simulated revenue.');
  replace(/Todas as habilidades passam pela verificação[^']+/, 'Verificação local simulada, seguida de aprovação administrativa.');
  replace('「{0}」已通过阿里云内容安全初检并提交后台人工审核，审核通过后即在「探索」公开上架！', '「{0}」已通过本地模拟初检，等待管理员审核。');
  replace('“{0}” passed Aliyun safety screening and was submitted for admin review.', '“{0}” passed the local simulation and is pending admin review.');
  replace(/const creditsUrl = computed\(\(\) => \{[\s\S]*?\n\}\);/, '');
  replace(/<a :href="creditsUrl" class="([^"]+)">[^<]*<\/a>/g,
    '<a :href="creatorCenterUrl" target="_blank" rel="noopener noreferrer" class="$1">{{ words(\'查看市场订单\', \'View market orders\', \'Ver pedidos\') }} ↗</a>');
  replace('推荐补齐：{0} × {1} 积分包（到账 {2} 分，${3}），或订阅付费会员使用订阅积分解锁。','模拟补足方案为 {0} × {1} 积分包（{2} 分，${3}）。当前未开通充值。');
  replace('Recommended: {0} × {1} pack ({2} cr, ${3}), or subscribe.', 'Simulated option of {0} × {1} pack ({2} credits, ${3}). Top-ups are unavailable.');
  replace("同意单账号站内使用许可（14 天内未产生有效交付物支持自助原批次退回积分；解锁不自动发起付费生成）。","同意单账号使用许可。首条技能消息受理即视为交付。14 天内未交付可自助原路退回测试积分。解锁不会自动生成作品。");
  replace("Accept single-account FariVideo license (14-day self-serve refund if unused; unlocking never auto-runs paid renders).","Accept the single-account license. Your first accepted skill message counts as delivery. Refund unused skills within 14 days. Unlocking never starts a render.");
  replace("账户积分', 'Your credits", "市场测试积分', 'Market test credits");
  replace('单次运行预估', '作者估算（非制作报价）');
  replace('Est. run cost', 'Creator estimate, not a quote');
  replace('单次运行生成预估消耗约 {0} 积分', '作者估算单次约 {0} 积分。实际制作按本站另行报价。');
  replace('Est. ~{0} credits per full media run', 'Creator estimate of {0} credits per run. Production is quoted separately.');
  replace('<div v-if="activeQuote" class="skQuoteStack">', `$&
                <p class="skModalHint">{{ activeQuote.is_free
                  ? words('免费获取，不扣积分。本站钱包和会员额度尚未接通技能市场。制作费用和缺口需在选定工具后另行核算。', 'Free installation uses no credits. Site wallet and membership credits are not connected. Select a tool to check production costs and any shortfall.', 'Instalação grátis. Produção cobrada separadamente.')
                  : words('本站钱包和会员额度尚未接通技能市场。仅限有凭证的测试积分解锁。制作费用和缺口需在选定工具后另行核算。', 'Site wallet and membership credits are not connected. Only verified test credits can unlock paid skills. Select a tool to check production costs and any shortfall.', 'Simulação local. Produção cobrada separadamente.') }}</p>`);
  replace('确认该技能为本人原创且不含违规或绕过系统限制的指令，同意《FariVideo 创作者技能市场协议 v1.0》。','确认原创与安全要求，按本机模拟创作者协议 v1.0 测试发布，不签订真实协议。');
  replace('I confirm this skill is my original work, complies with safety rules, and accept the Creator Skill Marketplace Agreement v1.0.', 'I confirm originality and safety for the local simulation of creator terms v1.0. No real agreement is made.');
  replace(/使用 FariVideo 创建/g,'使用 CheapBuddy 创建');
  replace(/Create with FariVideo/g,'Create with CheapBuddy');
  replace('FariVideo 技能：将一次好作品转化为可复用能力','CheapBuddy 技能创作指南');
  replace('FariVideo Skills: Turn one great creation into a reusable capability','CheapBuddy skill creator guide');
  replace('FariVideo 技能创作者实操指南','CheapBuddy 技能创作者实操指南');
  replace('FariVideo Skill Creator Playbook','CheapBuddy Skill Creator Playbook');
  // Showcase cards only remember interest locally. They never create an order.
  replace(/'立即解锁', 'Unlock now', 'Desbloquear'/g, "'开启上线提醒', 'Set reminder', 'Lembrar depois'");
  replace("'一次解锁', 'One-time unlock'", "'展示价格，不扣积分', 'Preview price, no charge'");
  replace('<div class="skUnlockSummaryBox">', '<p class="skShowcaseHint">{{ words("仅开启本机提醒，不创建订单或扣分。", "Local reminder only. No order or charge.", "Lembrete local, sem cobrança.") }}</p>$&');
  replace("创作者入驻上架后将第一时间通知你，本次未扣除积分。","已在本机记录上线提醒。本次未下单或扣除积分。");
  replace("We will notify you as soon as the creator launches this skill. No credits were deducted.", "Reminder saved locally. No purchase or deduction was made.");
  replace('平台 0 抽成，仅在提现时代扣法定税点。','模拟平台抽成 0%，按测试配置在入账或提现时扣税一次。');
  replace('Platform takes 0% commission; only statutory tax applies at payout.', 'The simulated platform commission is 0%. Taxes are applied once according to local test settings.');
  replace('</style>',`
/* The overlay is teleported outside #app, so it carries its own theme. */
.fariSkillsPage{--sk-gold-ink:#ffca88;--sk-gold-glass:#33291f;--sk-gold-line:#70502e}
.skPricePill.owned,.skDetailStatusPill.ready{color:#76e8bc}
.skPricePill.paid,.skLiquidDock .skFilterPill.paidTab.active,.skShowcasePriceVal strong,.skSubFilterChip.active,.skGoldText{color:#ffca88}
.skSubChipCount{opacity:1}
.skUnlockBackdrop{--sk-u-ink:#edf5fb;--sk-u-sub:#b5c8d5;--sk-u-cta-bg:#50e3a4;--sk-u-cta-ink:#07111f;--sk-u-gold:#ffca88;--sk-u-line:#34516a}
.skUnlockSheet{background:#0b1b2a;color:#edf5fb;border-color:#34516a;box-shadow:0 14px 50px #020a1373}
.skUnlockSummaryBox{background:#10273c;color:#edf5fb}
.skUnlockGhostBtn,.skUnlockCloseBtn{color:#d7e7e5}
.skUnlockGhostBtn:hover,.skUnlockCloseBtn:hover{background:#18334a;color:#fff}
.skUnlockSheet .skDarkCta{color:#07111f;background:#50e3a4}
.skGuideStep{background:#10273c!important;border-color:#34516a!important}
.skGuideStep strong{color:#edf5fb!important}
.skGuideStep p{color:#bfd3df!important}
.skQuoteUnavailable{display:grid;justify-items:start;gap:16px;padding:24px;background:#102238;border:1px solid #334c63;border-radius:16px}
.skQuoteUnavailable h2{margin:0;color:#edf5fb;font-size:20px}
.skModalError{color:#ffa5b1}
.skStatusTag.published,.skCreatorGatePill.paid{color:#8aefbf;background:#16382f}
.skStatusTag.pending_review{color:#b4d7ff;background:#18344f}
.skStatusTag.stopped,.skStatusTag.restricted{color:#ffdfa6;background:#402c1d}
.skStatusTag.needs_changes,.skStatusTag.rejected{color:#ffb4bd;background:#321e2a}
.skDangerBtn{color:#ffbdc4;border-color:#914458;background:#361f2e}
.skDangerBtn.solid{color:white;border-color:#df5062;background:#ad283e}
.skShowcaseHint{margin:0;color:#9febc7;text-align:center;line-height:1.55}
@media (max-width: 560px) {
  .skSubCanvas{grid-template-columns:minmax(0,1fr)}
  .skSubTopBar,.skSubTopRight,.skImportBadge{min-width:0}
  .skSubTopBar .skBackNav,.skSubTopRight .skIconCloseBtn{flex:none}
  .skSubTopRight:has(.skImportBadge) .skImportBadge{overflow-wrap:anywhere;white-space:normal;border-radius:10px}
  .skBody,.skBentoGrid,.skBentoLeft,.skFeaturedSection,.skExploreGrid,.skMineGrid{grid-template-columns:minmax(0,1fr);min-width:0}
  .skBody > *,.skBentoGrid > *,.skSectionBar > *,.skFilterDockScroll{min-width:0;max-width:100%;box-sizing:border-box}
  .skSectionBarLeft,.skSectionBarRight{width:100%}
  .skWalletBadge{flex-wrap:wrap}
  .skArticleCard{flex-direction:column;align-items:flex-start}
  .skCreatorMeta,.skCreatorMeta strong,.skCreatorMeta small{max-width:100%;overflow-wrap:anywhere}
  .skDetailIdentity { flex-basis: 100%; }
  .skDetailTitleBlock { overflow-wrap: anywhere; }
  .skDetailHeroBtns { justify-content: flex-end; width:100%; }
  .skQuoteRow { gap: 6px; flex-wrap: wrap; }
}
</style>`);
  return source;
}
