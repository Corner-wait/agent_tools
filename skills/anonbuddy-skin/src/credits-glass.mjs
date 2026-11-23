// 「套餐与积分」面板的磨砂玻璃注入。
//
// 它不是一个普通的元素 —— 设置 → 套餐与积分 的正文是一个**跨域 iframe**
// （https://www.workbuddy.cn/profile/credits-usage?embed=1&theme=light）。
// 跨域意味着皮肤脚本（跑在设置窗口这个 renderer 里）根本碰不到它内部：
//   · 改不了它的 DOM / 样式；
//   · 唯一能改的是 iframe 的 src 和给它发 postMessage（见 src/inject/12-credits-glass.js）。
// 所以"磨砂玻璃"这件事只能由 Node 侧绕过同源限制去做：把这个 iframe 当成
// 一个独立的 CDP target，直接往它的文档里塞一段样式。
//
// 为什么它自己就是一个 target：Chromium 的站点隔离会把跨域 iframe 放进独立渲染
// 进程（OOPIF），Target.getTargets 里它 type=iframe 且带自己的 webSocketDebuggerUrl，
// 和主窗口平级，Runtime.evaluate / addScriptToEvaluateOnNewDocument 都能用。
//
// ⚠️ 最关键的一条实测结论（2026-10-23）：**透明是做不到的**。
//   Chromium 给这个 frame 铺了一层不透明的白底，文档里写 background:transparent
//   只会被合成到那层白底上 —— 于是卡片越透明越白（半透明红实测出 rgb(255,127,127)，
//   就是红 50% 压在白底上）。Emulation.setDefaultBackgroundColorOverride 对这个
//   OOPIF 也不生效。所以正确做法是**给一层不透明、且与背后玻璃同色的底**，
//   让面板在观感上"化"进设置弹窗的玻璃里 —— 颜色由父窗口算好后 postMessage 过来，
//   比在这里写死一个值靠谱得多（换主题时颜色会跟着变）。

// 命中条件：URL 里含这段路径。写路径而不是域名 —— 域名会随产品线变（cn / ai），
// 而这条内嵌路径是设置面板里固定拼出来的。
export const CREDITS_URL_HINT = "/profile/credits-usage";

export const CREDITS_STYLE_ID = "anonbuddy-credits-glass";

// 父窗口 → iframe 的消息名；反向（iframe → 父窗口）的就绪信号。
// 两边都走 postMessage：跨域下这是唯一的双向通道。
export const CREDITS_GLASS_MESSAGE = "__anonbuddyCreditsGlass";
export const CREDITS_READY_MESSAGE = "__anonbuddyCreditsReady";

// 卡片等前景色：深色/浅色各一套。底色由父窗口实时给（--ab-glass-base），
// 这里只给"压在底色之上的那一层"，所以一律用半透明：深色上提亮、浅色上压白。
const PRESETS = {
  dark: {
    base: "#303235",                 // 兜底：设置弹窗玻璃的常见合成色
    card: "rgba(255,255,255,.055)",
    border: "rgba(255,255,255,.10)",
    raised: "rgba(255,255,255,.06)",
    active: "rgba(255,255,255,.14)",
    track: "rgba(255,255,255,.12)",
    divider: "rgba(255,255,255,.12)",
    primary: "rgba(255,255,255,.90)",
  },
  light: {
    base: "#f2f4f7",
    card: "rgba(255,255,255,.72)",
    border: "rgba(0,0,0,.06)",
    raised: "rgba(0,0,0,.04)",
    active: "rgba(255,255,255,.95)",
    track: "rgba(0,0,0,.08)",
    divider: "rgba(0,0,0,.08)",
    primary: "rgba(0,0,0,.86)",
  },
};

/**
 * 组装要写进 iframe 的 CSS。
 * 深色/浅色两套，底色 base 由调用方给（父窗口算好的合成色）。
 */
function creditsCss(base, mode) {
  const p = PRESETS[mode] ?? PRESETS.dark;
  return [
    ":root{--ab-glass-base:" + base + ";}",
    // 页面底：整条链都换成**不透明**的玻璃同色（透明会漏出白底，见文件头注释）。
    // body > div 是 React 挂载点（没类名，只能按结构取），它自带一层实底。
    "html, body, body > div { background-color: " + base + " !important; }",
    // 卡片：只在底色之上压一层极淡的白，配一道发丝亮边 —— 这就是"磨砂"的观感来源
    ".credits-usage__card { background-color: " + p.card + " !important;" +
      "border: 1px solid " + p.border + " !important;" +
      "box-shadow: 0 6px 22px rgba(0,0,0,.18) !important; }",
    ".credits-usage__tabs { background-color: " + p.raised + " !important; }",
    ".credits-usage__tab--active { background-color: " + p.active + " !important; }",
    ".credits-usage__quota-item-track { background-color: " + p.track + " !important; }",
    ".credits-usage__plan-divider { background-color: " + p.divider + " !important; }",
    // 主按钮保留实底：它是这屏唯一的主操作，再透明就找不着了
    ".credits-usage__primary-btn { background-color: " + p.primary + " !important; }",
  ].join("\n");
}

/**
 * 生成要灌进 iframe 的脚本。
 *
 * 幂等：样式表按 id 去重，但每次都重写内容（换主题后重注入能立刻生效）。
 * 两处入口共用：
 *   · 常驻守护 —— addScriptToEvaluateOnNewDocument（文档一创建就跑，早于任何绘制）
 *   · cli apply —— Runtime.evaluate（面板已经开着时补一次）
 */
export function buildCreditsGlassExpression() {
  const presets = JSON.stringify(PRESETS);
  return [
    "(function () {",
    "  if (window.__anonbuddyCreditsGlassRefresh) { window.__anonbuddyCreditsGlassRefresh(); return; }",
    "  var STYLE_ID = " + JSON.stringify(CREDITS_STYLE_ID) + ";",
    "  var IN_MSG = " + JSON.stringify(CREDITS_GLASS_MESSAGE) + ";",
    "  var OUT_MSG = " + JSON.stringify(CREDITS_READY_MESSAGE) + ";",
    "  var PRESETS = " + presets + ";",
    "  var HEX = /^#[0-9a-fA-F]{6}$/;",
    // 当前模式：URL 上的 theme 是权威（父窗口在挂 iframe 前就按皮肤深浅改写过它）
    "  var search = location.search;",
    "  try { search = decodeURIComponent(search); } catch (e) {}",
    "  var mode = /theme=dark/i.test(search) ? 'dark' : 'light';",
    // 父窗口送进来的壁纸：{ url, size:[w,h], offset:[x,y], filter }。
    // 有了它，面板不再是"一块平色"，而是把父窗口那张壁纸**按同一取景接过来**，
    // 卡片压在壁纸上做 30% 玻璃 —— 接缝消失，观感和外面那层玻璃完全一致。
    // 没有它（图还没算好 / 跨域）就退回平色底，不会把面板搞坏。
    "  var wall = null;",
    // 壁纸层向四周各多铺 70px：模糊要从画面外取样，否则边缘会有一圈向内收的暗晕。
    "  var WALL_PAD = 70;",
    "  var wallCssFor = function (baseColor) {",
    "    if (!wall || !wall.url) return '';",
    "    return [",
    // html 留一层不透明兜底色（Chromium 给这个 frame 铺了白底，见文件头注释）；
    // body 及以下必须透明 —— body 的背景画在负 z-index 的壁纸层**之后**，不透明就把它盖死了。
    "      'html { background-color: ' + baseColor + ' !important; }',",
    "      'body, body > div, body > div > div, .credits-usage, .credits-usage__page, .credits-usage__container, .credits-usage__content, .credits-usage__list { background-color: transparent !important; }',",
    "      'html::before { content: \"\"; position: fixed;',",
    "      'left: -' + WALL_PAD + 'px; top: -' + WALL_PAD + 'px;',",
    "      'right: -' + WALL_PAD + 'px; bottom: -' + WALL_PAD + 'px;',",
    "      'background-image: url(' + wall.url + ');',",
    "      'background-size: ' + wall.size[0] + 'px ' + wall.size[1] + 'px;',",
    "      'background-position: ' + (wall.offset[0] + WALL_PAD) + 'px ' + (wall.offset[1] + WALL_PAD) + 'px;',",
    "      'background-repeat: no-repeat;',",
    "      'filter: ' + (wall.filter || 'blur(30px) saturate(1.2) brightness(0.72)') + ';',",
    "      'z-index: -1; pointer-events: none; }',",
    "    ].join('\\n');",
    "  };",
    // 页面**本身**渲染在浅色还是深色。和 mode（皮肤想要的）不一定一致：
    //   内嵌地址是 console/client-login?...target=…theme%3Dlight 这种"登录桥"时，
    //   父窗口**不能**改 src 换主题 —— 那个 code 是一次性的，换 src 等于重载，
    //   直接返回 {"error":"invalid or expired login credential"}（2026-10-23 实测踩到）。
    //   于是页面只能以浅色跑起来，深色皮肤下就得靠反色把它掰过来。
    "  var pageIsLight = !/theme=dark/i.test(search);",
    "  var base = PRESETS[mode].base;",
    // ---- 反色方案 ----
    // body 整体 invert(1) hue-rotate(180deg)：白底→黑底、深字→浅字，
    // 而彩色（绿色进度条、橙色角标）经 hue-rotate(180) 后基本保持原色相 —— 实测确实如此。
    // 底色交给 html：body 自身背景设透明，反色对透明不起作用，于是 html 的底色原样透出来，
    // 想给多深的底就给多深，不用去反推"反色前该填什么颜色"（第一版按反向色算，
    // 被 hue-rotate 转成了暖棕，实测图见 my-edits/shot-credits-dark2.png）。
    "  var invertCssFor = function (baseColor) {",
    "    return [",
    "      ':root{--ab-glass-base:' + baseColor + ';}',",
    "      wallCssFor(baseColor) || ('html { background-color: ' + baseColor + ' !important; } body, body > div { background-color: transparent !important; }'),",
    "      'body > div > div, .credits-usage, .credits-usage__page, .credits-usage__container, .credits-usage__content, .credits-usage__list { background-color: transparent !important; }',",
    "      'body { filter: invert(1) hue-rotate(180deg) !important; }',",
    // 卡片要在反色后变成"比底亮一档"，反色前就得是"比底暗一档"（黑 alpha）。
    "      '.credits-usage__card { background-color: rgba(0,0,0,.05) !important; border: 1px solid rgba(0,0,0,.09) !important; box-shadow: none !important; }',",
    "      '.credits-pkg-page__card { background-color: rgba(255,255,255,.22) !important; border: 1px solid rgba(0,0,0,.13) !important; box-shadow: inset 0 1px 0 rgba(0,0,0,.16) !important; }',",
    "      '.usage-list__item-title, .usage-list__remain-value { color: #111b1e !important; font-weight: 600 !important; }',",
    "      '.usage-list__item-meta, .usage-list__item-reason, .usage-list__remain-label { color: #26373a !important; opacity: 1 !important; }',",
    "      '.credits-usage__tabs { background-color: rgba(0,0,0,.04) !important; }',",
    "      '.credits-usage__tab--active { background-color: rgba(0,0,0,.10) !important; }',",
    "      '.credits-usage__quota-item-track { background-color: rgba(0,0,0,.10) !important; }',",
    "      '.credits-usage__plan-divider { background-color: rgba(0,0,0,.10) !important; }',",
    "      '.credits-usage__quota-item-track { height: 6px !important; opacity: 1 !important; }',",
    "      '.anonbuddy-credit-progress { margin: 8px 0 4px; color: #17272a; font: 500 12.5px/1.5 system-ui; opacity: 1 !important; }',",
    "      '.anonbuddy-credit-progress__track { height: 6px; margin-top: 4px; border-radius: 6px; overflow: hidden; background: rgba(255,255,255,.18); }',",
    "      '.anonbuddy-credit-progress__fill { height: 100%; border-radius: inherit; background: #38b6ac; }',",
    "    ].join('\\n');",
    "  };",
    "  var cssFor = function (baseColor, which) {",
    "    if (which === 'dark' && pageIsLight) return invertCssFor(baseColor);",
    "    var p = PRESETS[which] || PRESETS.dark;",
    "    return [",
    "      ':root{--ab-glass-base:' + baseColor + ';}',",
    "      wallCssFor(baseColor) || ('html, body, body > div { background-color: ' + baseColor + ' !important; }'),",
    "      'body > div > div, .credits-usage, .credits-usage__page, .credits-usage__container, .credits-usage__content, .credits-usage__list { background-color: transparent !important; }',",
    "      '.credits-usage__card { background-color: ' + p.card + ' !important; border: 1px solid ' + p.border + ' !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.13), 0 6px 22px rgba(0,0,0,.18) !important; }',",
    "      '.credits-pkg-page__card { background-color: ' + (which === 'dark' ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.40)') + ' !important; border: 1px solid ' + p.border + ' !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.15) !important; }',",
    "      '.credits-usage__tabs { background-color: ' + p.raised + ' !important; }',",
    "      '.credits-usage__tab--active { background-color: ' + p.active + ' !important; }',",
    "      '.credits-usage__quota-item-track { background-color: ' + p.track + ' !important; }',",
    "      '.credits-usage__plan-divider { background-color: ' + p.divider + ' !important; }',",
    "      '.credits-usage__quota-item-track { height: 6px !important; opacity: 1 !important; }',",
    "      '.anonbuddy-credit-progress { margin: 8px 0 4px; color: ' + (which === 'dark' ? '#e9f3f5' : '#243039') + '; font: 12px/1.5 system-ui; }',",
    "      '.anonbuddy-credit-progress__track { height: 6px; margin-top: 4px; border-radius: 6px; overflow: hidden; background: ' + p.track + '; }',",
    "      '.anonbuddy-credit-progress__fill { height: 100%; border-radius: inherit; background: #38b6ac; }',",
    "      '.credits-usage__primary-btn { background-color: ' + p.primary + ' !important; }',",
    "    ].join('\\n');",
    "  };",
    "  var apply = function (baseColor, which) {",
    "    var style = document.getElementById(STYLE_ID);",
    "    if (!style) {",
    "      style = document.createElement('style');",
    "      style.id = STYLE_ID;",
    "      (document.head || document.documentElement).appendChild(style);",
    "    }",
    // ⚠️ 每次都重写 textContent，不能"已存在就 return"：
    //    换主题后父窗口会重新发消息，那时必须能覆盖旧颜色。
    "    style.textContent = cssFor(HEX.test(baseColor) ? baseColor : PRESETS[which].base, which);",
    "  };",
    "  var paint = function () { apply(base, mode); };",
    "  if (document.body) paint();",
    "  else document.addEventListener('DOMContentLoaded', paint);",
    // 明细列表只给出「已使用 / 剩余」文字时，按这两个原生数字补一条进度。
    // 概览页已有原生进度条，检测到就不重复添加。
    "  var progressQueued = false;",
    "  var progressTimer = null;",
    "  var progressFor = function () {",
    "    progressQueued = false;",
    "    progressTimer = null;",
    "    if (!document.body) return;",
    "    for (var stale of document.querySelectorAll('.anonbuddy-credit-progress')) if (!stale.closest('.usage-list__item')) stale.remove();",
    "    for (var card of document.querySelectorAll('.usage-list__item')) {",
    "      var usedText = card.querySelector('.usage-list__item-meta')?.textContent || '';",
    "      var remainingText = card.querySelector('.usage-list__remain-value')?.textContent || '';",
    "      var usedMatch = /已使用\\s*([\\d,.]+)/.exec(usedText);",
    "      if (!usedMatch || !/^[\\d,.]+$/.test(remainingText.trim())) continue;",
    "      var used = Number(usedMatch[1].replace(/,/g, ''));",
    "      var remaining = Number(remainingText.replace(/,/g, ''));",
    "      if (!Number.isFinite(used) || !Number.isFinite(remaining) || used + remaining <= 0) continue;",
    "      if (card.querySelector('progress,.credits-usage__quota-item-track')) continue;",
    "      var labelText = '已使用 ' + used + ' / ' + (used + remaining) + ' · 剩余 ' + remaining;",
    "      var fillWidth = Math.min(100, 100 * used / (used + remaining)) + '%';",
    "      var existing = card.querySelector('.anonbuddy-credit-progress');",
    "      if (existing) {",
    "        if (existing.firstChild.textContent !== labelText) existing.firstChild.textContent = labelText;",
    "        var oldTrack = existing.querySelector('[role=progressbar]');",
    "        if (oldTrack.getAttribute('aria-valuemax') !== String(used + remaining)) oldTrack.setAttribute('aria-valuemax', String(used + remaining));",
    "        if (oldTrack.getAttribute('aria-valuenow') !== String(used)) oldTrack.setAttribute('aria-valuenow', String(used));",
    "        if (oldTrack.firstChild.style.width !== fillWidth) oldTrack.firstChild.style.width = fillWidth;",
    "        continue;",
    "      }",
    "      var bar = document.createElement('div');",
    "      bar.className = 'anonbuddy-credit-progress';",
    "      var label = document.createElement('div');",
    "      label.textContent = labelText;",
    "      var track = document.createElement('div');",
    "      track.className = 'anonbuddy-credit-progress__track';",
    "      track.setAttribute('role', 'progressbar');",
    "      track.setAttribute('aria-label', '积分使用进度');",
    "      track.setAttribute('aria-valuemin', '0');",
    "      track.setAttribute('aria-valuemax', String(used + remaining));",
    "      track.setAttribute('aria-valuenow', String(used));",
    "      var fill = document.createElement('div');",
    "      fill.className = 'anonbuddy-credit-progress__fill';",
    "      fill.style.width = fillWidth;",
    "      track.appendChild(fill); bar.append(label, track); card.appendChild(bar);",
    "    }",
    "  };",
    "  var queueProgress = function () {",
    "    if (progressQueued) return;",
    "    progressQueued = true;",
    "    progressTimer = setTimeout(progressFor, 80);",
    "  };",
    "  var progressObserver = null;",
    "  var startProgress = function () {",
    "    queueProgress();",
    "    progressObserver = new MutationObserver(queueProgress);",
    "    progressObserver.observe(document.body, { childList: true, characterData: true, subtree: true });",
    "  };",
    "  if (document.body) startProgress();",
    "  else document.addEventListener('DOMContentLoaded', startProgress, { once: true });",
    "  window.__anonbuddyCreditsGlassRefresh = function () { paint(); queueProgress(); };",
    "  window.__anonbuddyCreditsGlassStop = function () { if (progressObserver) progressObserver.disconnect(); if (progressTimer) clearTimeout(progressTimer); window.removeEventListener('message', onMessage); delete window.__anonbuddyCreditsGlassRefresh; delete window.__anonbuddyCreditsGlassStop; };",
    // 父窗口算好的玻璃同色：跨域下唯一能给到这里的通道
    "  var onMessage = function (event) {",
    "    var data = event && event.data;",
    "    if (!data || typeof data !== 'object') return;",
    "    var payload = data[IN_MSG];",
    "    if (!payload || typeof payload !== 'object') return;",
    "    if (payload.mode === 'dark' || payload.mode === 'light') mode = payload.mode;",
    "    if (typeof payload.base === 'string' && HEX.test(payload.base)) base = payload.base;",
    "    if (payload.wall && payload.wall.url) wall = payload.wall;",
    "    paint();",
    "  };",
    "  window.addEventListener('message', onMessage);",
    // 就绪信号：父窗口收到后回一份当前配色，避免"父窗口先发、监听还没挂上"丢消息
    "  try { window.parent.postMessage((function () { var m = {}; m[OUT_MSG] = 1; return m; })(), '*'); } catch (e) {}",
    "})();",
  ].join("\n");
}

/** 卸载：把塞进去的样式摘掉（cli pause 用）。 */
export function buildCreditsGlassRemovalExpression() {
  return [
    "(function () {",
    "  if (window.__anonbuddyCreditsGlassStop) window.__anonbuddyCreditsGlassStop();",
    "  var node = document.getElementById(" + JSON.stringify(CREDITS_STYLE_ID) + ");",
    "  if (node) node.remove();",
    "  return true;",
    "})();",
  ].join("\n");
}
