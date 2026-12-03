
  // ==================== 积分面板（跨域 iframe）跟随皮肤 ====================
  // 设置 → 套餐与积分 的正文是跨域 iframe（workbuddy.cn），WorkBuddy 按自己的外观
  // 参数给它拼了 theme=light，于是深色皮肤下整块是**白的** —— 就是"没适配"的观感来源。
  //
  // 跨域的两条边界要分清：
  //   · 读不到也改不了 iframe **内部**（DOM / 样式都不行）；
  //   · 但 iframe **元素本身**在自己文档里 —— 能改它的 src，也能给它 postMessage。
  // 于是分两步：
  //   ① 按当前皮肤的深浅，把 URL 上的 theme 改成 dark / light（页面原生支持这个参数）；
  //   ② 把"背后那块玻璃"算出来的实际颜色 postMessage 进去，让面板铺一层同色底，
  //      观感上就化进设置弹窗里了（透明做不到，见 src/credits-glass.mjs 文件头注释）。
  //
  // 为什么用 MutationObserver 而不是去 patch HTMLIFrameElement.prototype.src：
  //   React 把 iframe 建好、设上 src 再插进 DOM，整个过程在同一个 task 里；
  //   MutationObserver 的回调是紧随其后的 microtask，而**绘制发生在 microtask 之后**。
  //   所以白页有机会画出来之前地址就已经被换掉了 —— 不会闪一下白。

  const CREDITS_GLASS_MESSAGE = "__anonbuddyCreditsGlass";
  const CREDITS_READY_MESSAGE = "__anonbuddyCreditsReady";

  // theme=light 在 src 里可能是字面量，也可能被 URL 编码成 theme%3Dlight
  // （登录跳转那一段把它塞在 target= 参数里，就必然是编码形态），两种都要认。
  const creditsGlassSwapTheme = (raw, mode) => String(raw)
    .replace(/theme%3D(?:light|dark)/gi, "theme%3D" + mode)
    .replace(/theme=(?:light|dark)/gi, "theme=" + mode);

  // ---- 背后那块玻璃到底是什么颜色 ----
  // 设置内容区（.settings-modal__content）的底色是"带 alpha 的玻璃"，直接读出来是
  // rgba 而不是最终观感色，得自己跟祖先的实底做一次 alpha 合成。
  const creditsParseColor = (value) => {
    const text = String(value || "").trim();
    // 主题变量（--wb-surface）是 #rrggbb 字面量，先认这个
    const hex = /^#([0-9a-f]{6})$/i.exec(text);
    if (hex) {
      const n = parseInt(hex[1], 16);
      return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
    }
    let match = /^color\(srgb\s+([^)]+)\)/i.exec(text);
    if (match) {
      const parts = match[1].split(/[\s/]+/).filter(Boolean).map(Number);
      if (parts.length >= 3) {
        return {
          r: Math.round(parts[0] * 255),
          g: Math.round(parts[1] * 255),
          b: Math.round(parts[2] * 255),
          a: parts.length > 3 ? parts[3] : 1,
        };
      }
      return null;
    }
    match = /^rgba?\(([^)]+)\)/i.exec(text);
    if (!match) return null;
    const parts = match[1].split(/[,/\s]+/).filter(Boolean).map(Number);
    if (parts.length < 3) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };

  const creditsOpaqueBackdrop = (from) => {
    let node = from ? from.parentElement : null;
    while (node) {
      const color = creditsParseColor(getComputedStyle(node).backgroundColor);
      if (color && color.a >= 0.999) return color;
      node = node.parentElement;
    }
    return { r: 20, g: 20, b: 20, a: 1 };   // 设置窗口根容器的实测底色
  };

  const creditsHex = (r, g, b) => "#" + [r, g, b]
    .map((channel) => Math.max(0, Math.min(255, Math.round(channel))).toString(16).padStart(2, "0"))
    .join("");

  // ---- 壁纸的平均色（比"窗口底色"准得多）----
  // 2026-10-23 实测：积分面板铺的底一直是 #171c20，而它四周的弹层玻璃实测在
  // (16,31,33) ~ (103,103,101) 之间（壁纸的亮斑），平均约 (43,53,53)。
  // 差出来的那一截，就是"面板看着比四周黑一圈"的接缝 —— 用户截图里那块"灰板"。
  //
  // 根因：creditsOpaqueBackdrop 只往上找**不透明的 background-color**，
  // 拿到的永远是 body 的 #0a0e13；可弹层真正的观感来自它背后的**壁纸**，
  // 再经过 .settings-modal--window 的 backdrop-filter（blur/saturate/brightness）。
  // 所以这里把壁纸那张图算个平均值，按同一条滤镜链走一遍，当作真正的"背底"。
  //
  // ⚠️ 平均值只在**主窗口/设置窗口的 renderer** 里算得出（data: URL 的图不污染画布）；
  //    算不出来（跨域图、还没铺好）就退回老办法，不会因为这一项把面板搞坏。

  // 从 CSS 里把壁纸地址抠出来。皮肤把图铺在 body 与 #anonbuddy-skin-bg 上，两处都认。
  const creditsHeroUrl = () => {
    const sources = [document.body, document.getElementById("anonbuddy-skin-bg")].filter(Boolean);
    for (const node of sources) {
      const match = /url\((["']?)([^"')]+)\1\)/.exec(getComputedStyle(node).backgroundImage || "");
      if (match && match[2]) return match[2];
    }
    return "";
  };

  // cover 裁切之后窗口里**真正看得见**的那块图的平均色（不是整张图的平均）。
  // 24×24 足够 —— 后面还要过 backdrop-filter 的 30px 模糊，细节全是多余的。
  const creditsHeroAverage = (url) => new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      try {
        if (!image.naturalWidth || !image.naturalHeight) return resolve(null);
        const box = document.createElement("canvas");
        box.width = 24;
        box.height = 24;
        const pen = box.getContext("2d", { willReadFrequently: true });
        // body 上写的是 background-size: cover / center center，这里复算同一套取景
        const scale = Math.max(innerWidth / image.naturalWidth, innerHeight / image.naturalHeight);
        const offsetX = (innerWidth - image.naturalWidth * scale) / 2;
        const offsetY = (innerHeight - image.naturalHeight * scale) / 2;
        const fromX = Math.max(0, -offsetX / scale);
        const fromY = Math.max(0, -offsetY / scale);
        const fromW = Math.min(image.naturalWidth - fromX, innerWidth / scale);
        const fromH = Math.min(image.naturalHeight - fromY, innerHeight / scale);
        // 记下原图尺寸：铺壁纸进 iframe 时要靠它复算 cover 取景
        creditsHeroMeta = { w: image.naturalWidth, h: image.naturalHeight };
        // file:// 壁纸必须转成 data URL，https 的 iframe 才加载得出来。
        // 用原尺寸画布（不是 24×24 那张），webp 0.82 实测 ~130KB，postMessage 无压力。
        creditsHeroDataUrl = /^file:/i.test(url) ? (() => {
          try {
            const full = document.createElement("canvas");
            full.width = image.naturalWidth;
            full.height = image.naturalHeight;
            full.getContext("2d").drawImage(image, 0, 0);
            return full.toDataURL("image/webp", 0.82);
          } catch (error) {
            return url;   // 转不出来就退回原地址（data: 主题走这条路也不受影响）
          }
        })() : url;
        pen.drawImage(image, fromX, fromY, fromW, fromH, 0, 0, 24, 24);
        const data = pen.getImageData(0, 0, 24, 24).data;
        let r = 0;
        let g = 0;
        let b = 0;
        for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; }
        const count = 24 * 24;
        resolve({ r: r / count, g: g / count, b: b / count });
      } catch (error) {
        resolve(null);      // 画布被跨域图污染了：放弃这条路，退回老办法
      }
    };
    image.onerror = () => resolve(null);
    image.src = url;
  });

  // 弹层的 backdrop-filter 里那两个会改颜色的函数（blur 不改变平均色，忽略）。
  // 直接从 computed style 读，改了 CSS 也会跟着变，不用在这里写死数值。
  const creditsFilterChain = (element) => {
    const raw = element ? getComputedStyle(element).backdropFilter : "";
    const text = String(raw || "");
    const read = (name) => {
      const match = new RegExp(name + "\\(([\\d.]+)\\)").exec(text);
      return match ? Number(match[1]) : 1;
    };
    return { saturate: read("saturate"), brightness: read("brightness") };
  };

  const creditsApplyFilter = (color, chain) => {
    const luma = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
    const stretch = (value) => luma + chain.saturate * (value - luma);
    return {
      r: stretch(color.r) * chain.brightness,
      g: stretch(color.g) * chain.brightness,
      b: stretch(color.b) * chain.brightness,
    };
  };

  // 设置窗口 body 上还压着一条 linear-gradient(160deg, rgba(8,12,18,.10), rgba(8,12,18,.22))
  // 的暗色遮罩，它在**壁纸之上、玻璃之下**。取中段 0.16 就够准，不必为两个色阶做积分。
  const CREDITS_SCRIM_ALPHA = 0.16;
  const CREDITS_SCRIM = { r: 8, g: 12, b: 18 };

  let creditsHeroTint = null;        // 算好之后一直复用（同一主题下不会变）
  let creditsHeroMeta = null;        // { w, h }：原图像素尺寸，铺进 iframe 时要用到
  let creditsHeroBusy = false;
  // 2026-12-03：Promise 主题（哲风/科幻）的壁纸是 file:// 本地文件；
  // 积分面板是 https 跨域 iframe，浏览器禁止它加载 file:// 图片 —— wall 传进去了
  // 也加载不出来，只剩纯色底。父窗口把图 draw 到 canvas 转成 data URL 再送进去。
  // data URL 的壁纸本来就是内嵌的，不必重复编码。
  let creditsHeroDataUrl = null;

  // ---- 把壁纸"接"进 iframe ----
  // 只把底色调准是不够的：弹层玻璃的观感色沿着壁纸的亮斑从 (16,31,33) 变到
  // (103,103,101)，一个平色永远只能对上平均值，边缘还是一圈能看出来的接缝。
  //
  // 所以干脆把同一张壁纸按**同一套取景**铺到 iframe 里：父窗口 body 是
  // background-size:cover / center center，这里把它换算成 iframe 自己的
  // background-size + background-position，两边就严丝合缝 —— 看不出接缝，
  // 卡片再做成 30% 玻璃压在这层壁纸上，就是真正的"液态玻璃"。
  //
  // 换算：父窗口里的点 (px,py) 对应图上 ((px-ox)/s, (py-oy)/s)；
  // iframe 里的点 (lx,ly) 就是父窗口的 (frameX+lx, frameY+ly)。
  // 令背景图左上角落在 (X,Y)，则图上某点 = (lx-X, ly-Y)，要它等于
  // (frameX+lx-ox)/s * s = frameX+lx-ox → X = ox - frameX（Y 同理）。
  const creditsWallpaperFor = (frame) => {
    // 优先用转好的 data URL：https 的 iframe 不能加载 file:// 图片（2026-12-03）
    const url = creditsHeroDataUrl || creditsHeroUrl();
    if (!url || !creditsHeroMeta || !frame) return null;
    const scale = Math.max(innerWidth / creditsHeroMeta.w, innerHeight / creditsHeroMeta.h);
    const width = creditsHeroMeta.w * scale;
    const height = creditsHeroMeta.h * scale;
    const offsetX = (innerWidth - width) / 2;
    const offsetY = (innerHeight - height) / 2;
    const rect = frame.getBoundingClientRect();
    const shellEl = document.querySelector(".settings-modal--window");
    // 弹层背后那层是"模糊 + 提饱和 + 压暗"，壁纸要吃同一条滤镜才对得上。
    // ⚠️ "none" 要当成没给：否则 iframe 里会把 filter:none 原样用上，
    //    壁纸不压暗，面板直接比四周亮一大截。
    const chain = shellEl ? String(getComputedStyle(shellEl).backdropFilter || "") : "";
    return {
      url,
      size: [Math.round(width), Math.round(height)],
      offset: [Math.round(offsetX - rect.x), Math.round(offsetY - rect.y)],
      filter: chain && chain !== "none" ? chain : "",
    };
  };

  const creditsFrameOf = (win) => {
    for (const frame of document.querySelectorAll("iframe")) {
      if (frame.contentWindow === win) return frame;
    }
    return null;
  };

  const creditsPrefetchHero = () => {
    if (creditsHeroTint || creditsHeroBusy) return;
    const url = creditsHeroUrl();
    if (!url) return;
    creditsHeroBusy = true;
    creditsHeroAverage(url).then((avg) => {
      if (!avg) return;
      creditsHeroTint = avg;
      creditsGlassScan();            // 颜色更准了，给已经在跑的面板补发一次
    }).catch(() => { /* 算不出来就维持旧配色 */ });
  };

  // 返回 { mode, base }：玻璃的合成色 + 它是深还是浅
  const creditsGlassProbe = () => {
    const fallbackDark = { mode: "dark", base: "#303235" };
    // 取"实际托着 iframe 的那层玻璃"：内容区自己带底就用它，
    // 否则（2026-10-23 起内容区是透明的）退回弹层外壳。
    const host = document.querySelector(".settings-modal__content");
    const shell = document.querySelector(".settings-modal--window");
    const alphaOf = (el) => {
      const c = el ? creditsParseColor(getComputedStyle(el).backgroundColor) : null;
      return c ? c.a : 0;
    };
    const content = alphaOf(host) >= 0.05 ? host : (shell || host);
    if (!content) return fallbackDark;
    const glass = creditsParseColor(getComputedStyle(content).backgroundColor);
    if (!glass) return fallbackDark;
    // 背底优先用"壁纸走完弹层滤镜链"的结果 —— 它才是弹层真正的观感色。
    // 拿不到（图还没解码 / 画布被污染）就退回"往上找不透明 background-color"的老办法。
    const shellEl = shell || content;
    let backdrop;
    if (creditsHeroTint) {
      // 顺序不能反：遮罩画在 body 的壁纸**之上**，而 backdrop-filter 是弹层对
      // "已经画好的背景"再做的后处理 —— 所以先压遮罩，再过滤镜。
      const scrimmed = {
        r: creditsHeroTint.r * (1 - CREDITS_SCRIM_ALPHA) + CREDITS_SCRIM.r * CREDITS_SCRIM_ALPHA,
        g: creditsHeroTint.g * (1 - CREDITS_SCRIM_ALPHA) + CREDITS_SCRIM.g * CREDITS_SCRIM_ALPHA,
        b: creditsHeroTint.b * (1 - CREDITS_SCRIM_ALPHA) + CREDITS_SCRIM.b * CREDITS_SCRIM_ALPHA,
      };
      backdrop = creditsApplyFilter(scrimmed, creditsFilterChain(shellEl));
      backdrop.a = 1;
    } else {
      backdrop = creditsOpaqueBackdrop(content);
    }
    const alpha = glass.a;
    // 合成之后还要补一层"白釉"：玻璃面上还有一条 rgba(255,255,255,.16 → .02) 的
    // 高光渐变，直接拿合成值会偏暗一截（实测差 6 个色阶，肉眼能看出来）。
    // 0.04 是那条渐变沿高度的粗略平均，够用，不必为几个色阶再做积分。
    const sheen = 0.04;
    const blended = (channel) => channel * (1 - sheen) + 255 * sheen;
    const mixed = {
      r: blended(glass.r * alpha + backdrop.r * (1 - alpha)),
      g: blended(glass.g * alpha + backdrop.g * (1 - alpha)),
      b: blended(glass.b * alpha + backdrop.b * (1 - alpha)),
    };
    // 深/浅的判断改看主题表面色（--wb-surface），不再看合成色：2026-10-23 起
    // .settings-modal__content 是透明的（玻璃交给弹层外壳），合成色会退化成
    // 窗口底色，跟着一起漂。--wb-surface 是皮肤的唯一真源，换主题也不会走样。
    const surface = creditsParseColor(getComputedStyle(document.body).getPropertyValue("--wb-surface").trim());
    const lumaOf = (c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    const mode = surface ? (lumaOf(surface) < 140 ? "dark" : "light") : (lumaOf(mixed) < 140 ? "dark" : "light");
    return { mode, base: creditsHex(mixed.r, mixed.g, mixed.b) };
  };

  // ---- 把配色（和壁纸）送进 iframe ----
  // frame 可以省略：从 contentWindow 反查一次就行（"iframe 就绪"那条消息只带 source）。
  const creditsGlassSend = (target, frame) => {
    if (!target || typeof target.postMessage !== "function") return;
    try {
      const info = creditsGlassProbe();
      const wall = creditsWallpaperFor(frame || creditsFrameOf(target));
      if (wall) info.wall = wall;
      const payload = {};
      payload[CREDITS_GLASS_MESSAGE] = info;
      target.postMessage(payload, "*");
    } catch (error) { /* iframe 正在销毁 */ }
  };

  const creditsGlassFix = (frame) => {
    if (!frame || frame.tagName !== "IFRAME") return;
    const src = frame.getAttribute("src") || "";
    if (!src || !src.includes("credits-usage")) return;
    frame.dataset.anonbuddyCreditsMode = creditsGlassProbe().mode;
    // ⚠️ 登录桥地址**绝对不能**换：console/client-login?code=… 里的 code 是一次性的，
    //    改 src 等于让 iframe 重载，页面上直接抛 {"error":"invalid or expired login credential"}
    //    （2026-10-23 实测踩到，整块面板就废了，只能关掉设置窗口重开拿新 code）。
    //    这种地址下主题只能靠 iframe 里的反色方案（见 src/credits-glass.mjs 的 invertCssFor）。
    const isLoginBridge = /client-login|[?&]code=/.test(src);
    if (!isLoginBridge) {
      const mode = creditsGlassProbe().mode;
      const next = creditsGlassSwapTheme(src, mode);
      if (next !== src) frame.setAttribute("src", next);  // 已经在跑的面板：换一次地址就等于重载
    }
    // 内容窗口可能已经就绪（没换地址的情况），直接补发一次配色
    creditsGlassSend(frame.contentWindow, frame);
  };

  const creditsGlassScan = () => {
    for (const frame of document.querySelectorAll("iframe")) creditsGlassFix(frame);
  };

  {
    // 调试/自检入口：设置窗口里 `__anonbuddyCredits.get()` 能看到它算出来的配色与命中情况
    window.__anonbuddyCredits = {
      probe: creditsGlassProbe,
      frames: () => [...document.querySelectorAll("iframe")].map((f) => f.getAttribute("src")),
      resend: () => creditsGlassScan(),
      // 调试用：看壁纸平均色算出来没有（null = 退回了老办法）
      heroTint: () => creditsHeroTint,
      // 调试用：送进 iframe 的壁纸是不是 data URL（file: 开头 = 没转，iframe 会加载失败）
      heroData: () => creditsHeroDataUrl ? creditsHeroDataUrl.slice(0, 32) : null,
    };

    // 先发一次（此时壁纸平均色多半还没算好，先用老办法顶上），
    // 再后台算平均色；算完 creditsPrefetchHero 会自己重发一遍。
    creditsPrefetchHero();
    creditsGlassScan();

    // iframe 自己会发一个就绪信号（它的监听挂好之后），收到就回一份配色 ——
    // 否则"父窗口先发、那边监听还没挂上"这条时序会把消息丢掉。
    window.addEventListener("message", (event) => {
      const data = event && event.data;
      if (!data || typeof data !== "object" || !data[CREDITS_READY_MESSAGE]) return;
      creditsGlassSend(event.source);
    });

    // 换主题后玻璃颜色会变：盯住根元素上的皮肤标记，变了就重新广播。
    // （data-anonbuddy-skin 是皮肤脚本自己写的当前主题 id，见 01-bootstrap.js）
    // 壁纸也跟着换了，之前缓存的平均色必须作废重算 —— 否则新壁纸下还是旧底色。
    const creditsThemeWatch = new MutationObserver(() => {
      creditsHeroTint = null;
      creditsHeroDataUrl = null;   // 换壁纸了，旧的 data URL 必须作废
      creditsHeroBusy = false;
      creditsPrefetchHero();
      creditsGlassScan();
    });
    creditsThemeWatch.observe(document.documentElement || document, {
      attributes: true,
      attributeFilter: ["data-anonbuddy-skin"],
    });

    const creditsGlassObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          creditsGlassFix(record.target);
          continue;
        }
        for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.tagName === "IFRAME") creditsGlassFix(node);
          else if (node.querySelector) {
            for (const frame of node.querySelectorAll("iframe")) creditsGlassFix(frame);
          }
        }
      }
    });
    // 整棵子树都要盯：iframe 是 React 在深层组件里建的，挂在很下面的节点上。
    creditsGlassObserver.observe(document.documentElement || document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src"],
    });

    // 加载完成后再补发一次：地址换过的话，旧的 contentWindow 已经随文档一起作废了
    document.addEventListener("load", (event) => {
      if (event.target && event.target.tagName === "IFRAME") creditsGlassSend(event.target.contentWindow);
    }, true);
  }
