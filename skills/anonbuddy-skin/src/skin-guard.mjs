// 常驻皮肤守护 —— 用 CDP 事件代替轮询来补注入新窗口。
//
// 为什么要有它：皮肤活在渲染进程里，而注入发生在启动那一刻 —— 那一刻只有主窗口。
// 此后 WorkBuddy 再开的窗口（最典型的是 5.6.x 的「设置」独立窗口）是全新的
// renderer，不在任何注入名单里。旧的解法是 scripts/watch-targets.mjs：每 2 秒
// 拉一次 /json/list，发现新 target 就 spawn 一个 cli apply 子进程。
//
// 这里的做法：连 browser 级端点 → Target.setAutoAttach → 每个新渲染进程一出生就
// 被我们接管 → 立刻注入。
//
// ⚠️ 2026-11-01 的重要订正：**不要**再用 waitForDebuggerOnStart。
//    旧版用「出生即暂停 + 趁暂停期注册首屏脚本」来消除首屏裸奔的一闪。实测（国内版
//    5.6.x，设置窗口）这个交换是彻底亏本的：
//      · 暂停期里 Runtime.enable / Page.enable 这类**渲染进程侧**的命令根本回不了包，
//        它们会在队列里睡到放行之后 —— 实测卡满 attachTimeout(4000ms)；
//      · 于是窗口被按住 4 秒才放行（打点：`放行 xxx（暂停 4008ms，注入未完成）`），
//        而首屏脚本注册完已经是 +4227ms，照样错过了那次导航，最后还是靠放行后的
//        即时注入兜底 —— 暂停一点好处没拿到，用户看到的就是"点设置四秒没反应"。
//    所以现在：不暂停，窗口先出画，注入紧随其后（实测窗口 50~140ms 可响应、
//    皮肤 ~400ms 到位）。代价只是新窗口有极短的一瞬原生底色，比四秒白屏划算得多。
//
//    如果哪天必须重新暂停（例如某版本强制 pause），handleAttached 里的顺序也保证
//    先放行再注入：暂停期间不跑任何渲染进程侧的命令。
//
// 另一道保险：CDP 断开连接时 Chromium 会自行 resume 被暂停的 target。

import { CdpSession, waitForBrowserEndpoint } from "./cdp-client.mjs";
import { RENDERER_URL_HINT, REPORT_BINDING } from "./constants.mjs";
import { rememberActiveId } from "./active-state.mjs";

const DEFAULT_ATTACH_TIMEOUT_MS = 4000;
const DEFAULT_RECONNECT_DELAY_MS = 1000;
const DEFAULT_MAX_RECONNECT_FAILURES = 6;
const DEFAULT_CONNECT_TIMEOUT_MS = 60_000;
// 跨域 iframe 不会被 browser 级 autoAttach 报上来（实测：切 tab 重建 iframe 时
// 只有两个 page target 有 attachedToTarget 事件，iframe 一个都没有），
// 只能定时捞一次 Target.getTargets。1.5s 是"用户几乎察觉不到"和"不空转"的折中。
const DEFAULT_AUX_SCAN_INTERVAL_MS = 1500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function shortId(value) {
  return typeof value === "string" && value.length > 8 ? value.slice(0, 8) : String(value ?? "?");
}

export class SkinGuard {
  constructor({
    port,
    expression,
    urlHint = RENDERER_URL_HINT,
    // 辅助注入：给「不是 WorkBuddy 主渲染页、但又需要被打扮一下」的 target 用。
    // 目前只有「套餐与积分」那个跨域 iframe（详见 src/credits-glass.mjs）。
    // 形如 [{ hint: "/profile/credits-usage", expression: "..." }]：
    // URL 命中 hint 的 target，注入它自己的 expression，而不是主皮肤脚本。
    aux = [],
    auxScanIntervalMs = DEFAULT_AUX_SCAN_INTERVAL_MS,
    log = () => {},
    // 仅保留参数位：暂停期间什么都不该做（见文件头），所以这个上限已经用不上了。
    // 留着是为了不破坏老的调用方，传了也不会有任何效果。
    attachTimeoutMs = DEFAULT_ATTACH_TIMEOUT_MS,
    reconnectDelayMs = DEFAULT_RECONNECT_DELAY_MS,
    maxReconnectFailures = DEFAULT_MAX_RECONNECT_FAILURES,
    connectTimeoutMs = DEFAULT_CONNECT_TIMEOUT_MS,
    deps = {},
  } = {}) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      throw new TypeError("port must be an integer from 1024 through 65535");
    }
    if (typeof expression !== "string" || expression.length === 0) {
      throw new TypeError("expression must be a non-empty string");
    }
    if (typeof log !== "function") {
      throw new TypeError("log must be a function");
    }

    this.port = port;
    this.expression = expression;
    this.urlHint = urlHint;
    this.aux = Array.isArray(aux)
      ? aux.filter((rule) => rule && typeof rule.hint === "string" && typeof rule.expression === "string")
      : [];
    this.auxScanIntervalMs = auxScanIntervalMs;
    this.log = log;
    this.attachTimeoutMs = attachTimeoutMs;
    this.reconnectDelayMs = reconnectDelayMs;
    this.maxReconnectFailures = maxReconnectFailures;
    this.connectTimeoutMs = connectTimeoutMs;
    this.waitForBrowser = deps.waitForBrowserEndpoint ?? waitForBrowserEndpoint;
    this.Session = deps.Session ?? CdpSession;
    this.rememberActive = deps.rememberActiveId ?? rememberActiveId;

    this.session = null;
    this.stopped = false;
    this.reconnectFailures = 0;
    // 按 sessionId 去重：同一会话的事件不会处理两遍
    this.handledSessions = new Set();
    // 按 targetId 去重：一个窗口可能有多个会话，但只注入一次（targetId 是 UUID，不复用，不需要清理）
    this.handledTargets = new Set();
    this.injectedTargets = new Set();
    // 2026-11-30：重连瞬间 attach 出来的会话可能立刻失效（Session with given id not found），
    // 注入失败后必须留痕，让巡检能重试；否则窗口被标记 handled 却永远没皮肤。
    this.failedTargets = new Set();
    this.retryAt = new Map();
    // attach 后会话立刻失效的窗口：清掉去重记录后排队，交给辅助扫描周期补注入
    this.pendingRetry = new Map();
    // 并发重连保护：CDP 断开时多个旧会话的 onClose 会同时触发，不去重就会开出
    // 多条 browser 会话互相覆盖，先开的那条的 sessionId 全部失效。
    this.connectPromise = null;
    this.reconnecting = false;
    this.auxTimer = null;
    this.stats = { attached: 0, injected: 0, resumed: 0, errors: 0 };
  }

  /** URL 命中哪条辅助注入规则；没命中返回 null。 */
  auxRuleFor(url) {
    if (typeof url !== "string" || url.length === 0) return null;
    for (const rule of this.aux) if (url.includes(rule.hint)) return rule;
    return null;
  }

  /** 连上 browser 端点并开始自动附加。返回时已经挂好，后续由事件驱动。 */
  async start() {
    if (this.stopped) throw new Error("skin guard has been stopped");
    await this.connect();
  }

  async connect() {
    // 只允许一条连接流程在跑。多个旧会话的 onClose 同时触发时，后来的复用同一个
    // Promise，而不是各自 new Session 互相覆盖（2026-11-30 背景丢失的根因）。
    if (this.connectPromise) return this.connectPromise;
    this.connectPromise = this.doConnect();
    try {
      await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  async doConnect() {
    const endpoint = await this.waitForBrowser(this.port, {
      timeoutMs: this.connectTimeoutMs,
      pollMs: 250,
    });
    if (this.stopped) return;

    const session = new this.Session(endpoint.webSocketDebuggerUrl, {
      // browser 级会话没有 Runtime/Page 域，一个都不能开
      domains: [],
    });
    const previous = this.session;
    this.session = session;
    // 旧会话被取代后，它的 onClose / 事件回调都必须失效，否则会在新会话刚挂上时
    // 又触发一次重连、或拿旧 sessionId 往新会话发命令（Session with given id not found）。
    if (previous && previous !== session) {
      previous.superseded = true;
      try { previous.close(); } catch { /* 已经关了 */ }
    }

    session.on("Target.attachedToTarget", (params) => {
      if (this.session !== session) return; // 已被新会话取代的迟到事件
      void this.handleAttached(params).catch((error) => this.reportError("附加处理", error));
    });
    session.on("Target.detachedFromTarget", ({ sessionId, targetId }) => {
      if (this.session !== session) return;
      if (typeof sessionId === "string") this.handledSessions.delete(sessionId);
      if (typeof targetId === "string") this.injectedTargets.delete(targetId);
    });
    // 渲染进程里切换皮肤时，注入脚本调用我们挂上去的绑定函数，这里收到就落盘。
    // sessionId 在消息顶层（flatten 模式），不在 params 里。
    session.on("Runtime.bindingCalled", (params, message) => {
      if (this.session !== session) return;
      this.handleBindingCalled(params, message?.sessionId);
    });
    session.onClose((error) => {
      if (this.session !== session || session.superseded) return; // 旧会话，不触发重连
      // 轮询也要停：它还捏着旧会话，继续跑只会每 1.5s 报一次错。
      // 重连成功时 connect() 会再 startAuxScan() 一次。
      this.clearAuxScan();
      if (this.stopped) return;
      this.log(`CDP 连接断开（${error?.message ?? "unknown"}），准备重连`);
      void this.scheduleReconnect();
    });

    await session.open();
    if (this.stopped) return;

    await session.send("Target.setAutoAttach", {
      autoAttach: true,
      // false = 新窗口不被暂停。原因见文件头的订正：暂停期间渲染进程侧的 CDP 命令
      // 回不了包，只能干等超时，等于把窗口按住几秒。窗口先出画、注入随后赶上，
      // 用户体感差着两个数量级。
      waitForDebuggerOnStart: false,
      // 扁平化：子会话命令直接带 sessionId 发，不用嵌一层 sendMessageToTarget
      flatten: true,
    });

    this.reconnectFailures = 0;
    this.log(`已挂上 browser 端点（${endpoint.browser ?? "unknown"}），等待渲染进程`);

    // setAutoAttach 只管"之后新出现的" target —— 已经在跑的主窗口不会触发事件，
    // 必须主动把它捞出来 attach，否则启动时就漏掉主窗口（只剩新窗口有皮肤）。
    await this.attachExistingTargets();
    this.startAuxScan();
  }

  /**
   * 定时捞辅助 target（跨域 iframe）。
   *
   * 为什么必须轮询：browser 级 autoAttach **不报** iframe（实测切 tab 重建积分
   * iframe 时，事件里只有两个 page target），而它又是用户点开某一页才临时创建的，
   * 启动时根本不存在。所以这里每 1.5s 问一次 Target.getTargets。
   * 代价可控：一次 CDP 往返，命中去重后只在**新** target 上注入一次。
   */
  startAuxScan() {
    if (this.aux.length === 0 || this.auxTimer !== null) return;
    const tick = async () => {
      if (this.stopped) return;
      try {
        const { targetInfos } = await this.session.send("Target.getTargets", {}, { timeoutMs: 3000 });
        for (const info of targetInfos ?? []) {
          if (typeof info?.targetId !== "string") continue;
          if (this.handledTargets.has(info.targetId)) continue;
          if (!this.auxRuleFor(info?.url)) continue;
          // 附加一次拿 sessionId；waitingForDebugger 一定是 false —— 这个 target
          // 早就在跑了，我们只是补一次注入，不会把它暂停。
          const result = await this.session.send(
            "Target.attachToTarget",
            { targetId: info.targetId, flatten: true },
            { timeoutMs: 3000 },
          );
          const sessionId = typeof result?.sessionId === "string" ? result.sessionId : null;
          // attachToTarget 通常还会顺带发一个 attachedToTarget 事件，那条路也会
          // 走到 handleAttached；handledSessions 保证只真正注入一次。
          if (sessionId && !this.handledSessions.has(sessionId)) {
            await this.handleAttached({
              sessionId,
              targetInfo: info,
              waitingForDebugger: false,
            });
          }
        }
      } catch (error) {
        // 轮询失败不该让守护退出（比如刚好在重连），记一笔继续
        this.reportError("辅助 target 扫描", error);
      }
    };
    this.auxTimer = setInterval(() => { void tick(); }, this.auxScanIntervalMs);
    void tick();
  }

  clearAuxScan() {
    if (this.auxTimer === null) return;
    clearInterval(this.auxTimer);
    this.auxTimer = null;
  }

  async attachExistingTargets() {
    // setAutoAttach 会把它启动时"已经在跑"的 target 一并附加上（实测会），
    // 而那种自动附加出来的会话才是能活过页面重载的一种。先给它一点时间把事件
    // 送过来，免得同一个窗口又被我们手动 attach 一次、平白多出一个短命会话。
    await sleep(300);
    const { targetInfos } = await this.session.send("Target.getTargets");
    let attached = 0;
    for (const info of targetInfos ?? []) {
      if (typeof info?.targetId !== "string") continue;
      // 只看 page，外加"命中辅助规则"的其它类型（跨域 iframe 是 type=iframe）。
      // 后者由 startAuxScan 的常驻轮询兜底，这里补的是守护启动那一刻就已经开着的。
      if (info.type !== "page" && !this.auxRuleFor(info?.url)) continue;
      if (this.handledTargets.has(info.targetId)) continue; // 自动附加已经接管了
      try {
        const result = await this.session.send("Target.attachToTarget", {
          targetId: info.targetId,
          flatten: true,
        });
        attached += 1;
        // 正常情况下 attachedToTarget 事件会带着同一个 sessionId 到达并由它处理；
        // 这里补一道：万一该 build 不发事件，也不会漏掉这个窗口。
        if (typeof result?.sessionId === "string" && !this.handledSessions.has(result.sessionId)) {
          await this.handleAttached({
            sessionId: result.sessionId,
            targetInfo: info,
            waitingForDebugger: false,
          });
        }
      } catch (error) {
        this.reportError(`附加已有窗口 ${shortId(info.targetId)}`, error);
      }
    }
    if (attached > 0) this.log(`补齐了 ${attached} 个已在运行的窗口`);
  }

  /**
   * 一个 target 被附加上了。
   *
   * 三种情况要分清：
   *   - 还没导航（about:blank / 空 url）：靠 addScriptToEvaluateOnNewDocument 等着它加载；
   *   - 已经是渲染页（我们的脚本注入晚了）：立刻 evaluate 补一次；
   *   - 别的页面（设置窗口之外的其它 webContents）：只装脚本，不立刻注入。
   */
  async handleAttached({ sessionId, targetInfo, waitingForDebugger }) {
    if (this.stopped) return;
    if (typeof sessionId !== "string" || sessionId.length === 0) return;
    if (this.handledSessions.has(sessionId)) return;
    this.handledSessions.add(sessionId);

    const url = typeof targetInfo?.url === "string" ? targetInfo.url : "";
    const auxRule = this.auxRuleFor(url);

    // 非页面 target（worker / service worker / 跨域 iframe …）不注入主皮肤，
    // 但**必须放行** —— 万一它被暂停着，卡住它一样会让应用出问题。
    // 唯一例外是命中辅助规则的（积分面板 iframe），它要注入自己的脚本。
    if (targetInfo?.type !== "page" && !auxRule) {
      await this.resumeIfWaiting(sessionId, waitingForDebugger);
      return;
    }

    this.stats.attached += 1;
    const isRendererPage = url.includes(this.urlHint);
    const targetId = typeof targetInfo?.targetId === "string" ? targetInfo.targetId : null;

    // 同一个窗口会拿到**两个会话**：setAutoAttach 自动附加一个，attachExistingTargets
    // 又显式附加了一个。首屏脚本必须**每个会话都注册**（原因见 inject 里的长注释）——
    // 这两种会话的寿命不一样，只挑一个注册就会栽在短命的那个上。
    // 即时注入与状态同步则只做一次，否则同一窗口会被注入两遍。
    const targetKey = targetId ?? sessionId;
    const firstSessionForTarget = !this.handledTargets.has(targetKey);
    if (firstSessionForTarget) this.handledTargets.add(targetKey);

    // 计时都从「这一帧被附加」开始算：新窗口曾经是**暂停**着等我们的，
    // 那段时间用户看到的是"点了没反应"，所以它必须能被日志复盘。
    const tAttach = Date.now();

    // 顺序很重要：先放行，再注入。
    // 被暂停的 target 上，Runtime.enable / Page.enable / Runtime.evaluate 全是渲染
    // 进程侧的命令 —— 它们不会失败，只会一直排队到放行之后才回包。旧代码在这里
    // 等着注入完成，结果整段卡满超时（实测 4008ms），窗口就一直不出画。
    if (waitingForDebugger) {
      await this.resumeIfWaiting(sessionId, waitingForDebugger, {
        label: shortId(targetId ?? sessionId),
        elapsedMs: Date.now() - tAttach,
      });
    }

    await this.inject(sessionId, targetId, { isRendererPage, url, firstSessionForTarget, auxRule, tAttach });
  }

  async inject(sessionId, targetId, { isRendererPage, url, firstSessionForTarget, auxRule = null, tAttach = Date.now() }) {
    const label = shortId(targetId ?? sessionId);
    // 每个阶段都留一条耗时：排查"窗口开得慢"时，缺的就永远是这一步的现场。
    const mark = (step) => this.log(`  · ${label} ${step} @+${Date.now() - tAttach}ms`);
    // 辅助 target 用的是它自己的那段脚本（跨域 iframe 里跑不了主皮肤脚本：
    // 那脚本要往 body 上挂悬浮按钮、读 localStorage 主题，塞进别人的网页只会添乱）。
    const expression = auxRule ? auxRule.expression : this.expression;

    // ⚠️ 上报通道（Runtime.enable + addBinding）**故意挪到注入之后**，见 ④。
    //    它是渲染进程侧的命令，新窗口还在起渲染进程时能吃掉 200~400ms ——
    //    而它只影响"主题变更回写 state.json"这条旁路，注入本身完全不需要它。
    //    放在关键路径上等于让用户多等小半秒，只为了一条可以晚点办的记录。

    // ② 首屏脚本：注册在**会话**上，而会话有两种来源、寿命不一样 ——
    //    - setAutoAttach 自动附加出来的：实测能活过页面重载；
    //    - Target.attachToTarget 显式附加出来的：实测**活不过重载**，注册的脚本随之失效
    //      （两个会话各注册一份探针，重载后只有前者还活着）。
    //    既然分不清谁先到，就每个会话都注册一份。重复注册的代价是脚本在新文档里多跑
    //    一次，而注入脚本本身幂等（旧实例会先被 dispose），这个代价可以接受。
    // 注册时刻（本机时钟）。稍后用它判断"页面上跑着的皮肤到底是这次注册带出来的，
    // 还是上个窗口/上一版脚本留下的"——两者必须分开处理，见 ②.5。
    let registeredAt = 0;
    const addFirstPaintScript = () => this.session.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: expression },
      { sessionId },
    );
    try {
      // 先不发 Page.enable，直接注册 —— 这条命令本身不依赖域开启，省一次往返
      // （新窗口上每个往返都是几十毫秒）。万一这版 Chromium 要求先 enable，
      // 再补一次就是了，代价只是这一个窗口多一跳。
      try {
        await addFirstPaintScript();
      } catch {
        await this.session.send("Page.enable", {}, { sessionId });
        await addFirstPaintScript();
      }
      registeredAt = Date.now();
      mark("首屏脚本已注册");
    } catch (error) {
      this.reportError(`挂载首屏脚本 ${label}`, error);
      this.queueRetry(targetId, url, "首屏脚本", error);
    }

    // ②.5 复检一次：target 从 about:blank 走到真实渲染页，可能就发生在我们注册
    //      首屏脚本的这几毫秒里。而 addScriptToEvaluateOnNewDocument 只对**之后**
    //      创建的文档生效 —— 已经建好的那个文档吃不到它，窗口会一直裸着。
    //      实测（2026-09-29）：国内版设置窗口的日志停在「已预置首屏脚本 10970EF6
    //      （等待导航）」，之后杳无音信，设置里也就看不到插件入口；手动 reload 一次
    //      皮肤立刻全好 —— 典型的"错过首次导航"。
    //      所以这里重新问一次当前 URL：窗口若仍被 waitForDebuggerOnStart 暂停着，
    //      Runtime.evaluate 会因没有执行上下文而失败，那就确实是"还没导航"，
    //      照旧等首屏脚本生效即可。
    // 辅助 target 不需要等 —— 它是按 URL 命中的，看到 URL 就已经是"到位了"，
    // 而且它不在 urlHint 那套判断里（urlHint 只认 WorkBuddy 的 renderer）。
    let ready = isRendererPage || Boolean(auxRule);
    // 顺手问一句"首屏脚本是不是已经自己跑起来了"：跑起来了就不用再 evaluate 一遍
    // 整份脚本。这份脚本现在还有 600KB+，在同一个窗口里白跑第二遍就是几百毫秒的
    // 主线程占用 —— 窗口刚开的时候正是最不该占它的时候。
    // 「这次注册的脚本已经自己跑起来了」才算数：拿文档的 timeOrigin 和注册时刻比。
    // 不这么区分会踩一个很隐蔽的坑 —— 主窗口里跑的是**上一版**注入的皮肤，
    // 只看 window.__anonbuddySkin 存在就跳过，等于改完代码永远不生效（实测踩到）。
    let booted = false;
    // 页面上有没有皮肤（不管哪一次注入带出来的）。重连后 timeOrigin 肯定早于
    // 本次注册时刻，booted 必然是 false，但主窗口的皮肤其实还在 —— 这时不能
    // 重复注入。判据：injectedTargets 记过它 + 页面上确实有皮肤。
    let hasSkin = false;
    const previouslyInjected = targetId ? this.injectedTargets.has(targetId) : false;
    const probeScript =
      "({ href: location.href, hasSkin: Boolean(window.__anonbuddySkin), origin: Math.round(performance.timeOrigin) })";
    if (!ready && !auxRule) {
      try {
        const current = await this.session.send(
          "Runtime.evaluate",
          { expression: probeScript, returnByValue: true },
          { sessionId },
        );
        const probe = current?.result?.value ?? {};
        ready = String(probe.href ?? "").includes(this.urlHint);
        hasSkin = probe.hasSkin === true;
        booted = hasSkin && probe.origin >= registeredAt - 100;
      } catch {
        /* 还没有执行上下文 = 真的还没导航 */
      }
    } else if (!auxRule && firstSessionForTarget) {
      // 已经在渲染页上（attach 迟到）：也先看一眼，可能这次注册的脚本刚跑完
      try {
        const current = await this.session.send(
          "Runtime.evaluate",
          { expression: probeScript, returnByValue: true },
          { sessionId },
        );
        const probe = current?.result?.value ?? {};
        hasSkin = probe.hasSkin === true;
        booted = hasSkin && probe.origin >= registeredAt - 100;
      } catch {
        /* 读不到就当没跑过，照常注入 */
      }
    }

    // 同一个窗口的第二个会话：既不用再注入，也不用再挂一遍通道。
    if (!firstSessionForTarget) return;

    if (!ready) {
      this.log(`已预置首屏脚本 ${label}（等待导航）`);
      // 通道照样挂（不阻塞）：这个文档稍后由首屏脚本接管，那时它需要通道回写状态。
      void this.registerReportChannel(sessionId, label, mark);
      return;
    }

    if (booted || (previouslyInjected && hasSkin)) {
      // 前一种：本次注册的首屏脚本已经跑完；后一种：CDP 重连后旧皮肤还在，
      // 只是页面时间早于本次注册 —— 两者都不该再跑一遍整份脚本。
      mark(booted ? "首屏脚本已自行完成，跳过重复注入" : "重连后皮肤仍在，跳过重复注入");
      if (targetId) this.injectedTargets.add(targetId);
      await this.registerReportChannel(sessionId, label, mark);
      await this.syncActiveFromRenderer(sessionId, label);
      return;
    }

    // ③ 即时注入只做一次：文档已经加载完了（attach 迟到的场合）补一次，
    //    同一窗口的第二个会话再注入一遍只会让界面白白重建一次。
    if (!isRendererPage) this.log(`补注入 ${label}（${auxRule ? "辅助面板" : "注册期间已完成导航"}）`);

    try {
      // 文档已经加载完了（attach 迟到的场合），补一次即时注入
      const response = await this.session.send(
        "Runtime.evaluate",
        { expression, awaitPromise: true, returnByValue: true },
        { sessionId },
      );
      // send 不检查业务层异常（那是 evaluate() 的职责），这里手动兜一道：
      // 注入脚本抛错必须可见，否则表现只是"没皮肤"，排查会很痛苦。
      if (response?.exceptionDetails) {
        const detail =
          response.exceptionDetails.exception?.description ??
          response.exceptionDetails.text ??
          "unknown JavaScript exception";
        throw new Error(detail);
      }
      this.stats.injected += 1;
      mark("即时注入完成");
      if (targetId) this.injectedTargets.add(targetId);
      this.log(`已注入 ${label}（${url.slice(0, 60)}${url.length > 60 ? "…" : ""}）`);
    } catch (error) {
      this.reportError(`即时注入 ${label}`, error);
      this.queueRetry(targetId, url, "即时注入", error);
    }

    // ④ 上报通道放在注入之后，不占首屏的路。
    await this.registerReportChannel(sessionId, label, mark);
    await this.syncActiveFromRenderer(sessionId, label);
  }

  /**
   * 挂「主题变更上报」通道（Runtime.addBinding）。
   *
   * 它只服务"用户换主题 → 回写 state.json"这条旁路，**不参与首屏**：
   * 这是渲染进程侧的命令，新窗口还在起渲染进程时能吃掉 200~400ms，
   * 放在注入之前等于让用户白等小半秒。代价是注入脚本启动时的那一次上报会落空，
   * 而脚本自己会判空跳过，紧接着的 syncActiveFromRenderer 会把真实值补上。
   */
  async registerReportChannel(sessionId, label, mark = () => {}) {
    try {
      await this.session.send("Runtime.enable", {}, { sessionId });
      await this.session.send("Runtime.addBinding", { name: REPORT_BINDING }, { sessionId });
      mark("上报通道就绪");
    } catch (error) {
      this.reportError(`挂载上报通道 ${label}`, error);
    }
  }

  /**
   * 把渲染进程里已经生效的那套皮肤补记进状态文档。
   *
   * 守护启动时状态文档可能落后于现实（比如上个会话是 cli apply 注入的、
   * 没走过上报通道）。以页面上的 data-* 为准补一次，文档才不会指着一套旧皮肤。
   */
  async syncActiveFromRenderer(sessionId, label) {
    const { result } = await this.session.send(
      "Runtime.evaluate",
      {
        expression: "document.documentElement.dataset.anonbuddySkin ?? null",
        returnByValue: true,
      },
      { sessionId },
    );
    const current = result?.value;
    if (typeof current !== "string" || current.length === 0) return;
    try {
      this.rememberActive(current, { source: "sync" });
      this.log(`状态已对齐：${current}`);
    } catch (error) {
      this.reportError(`同步状态文档 ${label}`, error);
    }
  }

  /** 渲染进程上报"现在用的是哪套皮肤"→ 写状态文档。 */
  handleBindingCalled(params, sessionId) {
    if (params?.name !== REPORT_BINDING) return;
    if (typeof params?.payload !== "string") return;
    let parsed;
    try {
      parsed = JSON.parse(params.payload);
    } catch {
      return;
    }
    if (parsed?.type !== "active") return;
    if (typeof parsed.id !== "string" || parsed.id.length === 0) return;
    try {
      const written = this.rememberActive(parsed.id, { source: "renderer" });
      if (written) this.log(`状态已记录：${parsed.id}（${shortId(sessionId)}）`);
    } catch (error) {
      this.reportError("写状态文档", error);
    }
  }

  async resumeIfWaiting(sessionId, waitingForDebugger, timing = null) {
    if (!waitingForDebugger) return;
    try {
      await this.session.send(
        "Runtime.runIfWaitingForDebugger",
        {},
        { sessionId, timeoutMs: 3000 },
      );
      this.stats.resumed += 1;
      // 这条是排查"窗口点了半天才出来"的唯一现场：暂停了多久。
      if (timing) {
        this.log(`放行 ${timing.label}（暂停 ${timing.elapsedMs}ms）`);
      }
    } catch (error) {
      // 放行失败 = 那个窗口会一直白屏。这条必须响。
      this.reportError(`放行 ${shortId(sessionId)}`, error);
    }
  }

  async scheduleReconnect() {
    if (this.stopped || this.reconnecting) return;
    this.reconnecting = true;
    try {
      // 重试循环代替原来的递归调用：递归会绕过上面的重入判断，
      // 2026-11-30 日志里「连接断开」在 1ms 内出现两次就是多个会话各自重连。
      while (!this.stopped) {
        // 会话级与目标级记录都要清。
        // ⚠️ 2026-11-28 翻车现场：以前只清 handledSessions，handledTargets 留着。
        // CDP 一断线重连，已经在跑的设置窗口再附加时就变成「第二个会话」，
        // inject() 里 `if (!firstSessionForTarget) return` 直接放过 —— 只注册了
        // 首屏脚本（对已经建好的文档无效），当前文档永远拿不到皮肤。
        // 不重复注入靠的是 injectedTargets + 页面实测（见 inject() 的 ②.5）。
        this.handledSessions.clear();
        this.handledTargets.clear();
        this.reconnectFailures += 1;
        if (this.reconnectFailures > this.maxReconnectFailures) {
          this.log(`连续 ${this.reconnectFailures} 次连接失败，守护退出（应用大概已经关了）`);
          this.stopped = true;
          return;
        }
        await sleep(this.reconnectDelayMs * this.reconnectFailures);
        if (this.stopped) return;
        try {
          await this.connect();
          return; // 连上了，退出重试循环
        } catch (error) {
          this.reportError("重连", error);
          // 继续下一轮；不递归，避免重入判断被绕过
        }
      }
    } finally {
      this.reconnecting = false;
    }
  }

  /**
   * 注入命令失败后留痕并安排重试（2026-11-30）。
   *
   * 触发场景：attach 拿到的 sessionId 立刻失效（"Session with given id not found"），
   * 或窗口在注册首屏脚本的那几毫秒里被重建。此时 handleAttached 已经把 target
   * 加进 handledTargets，若不清掉，重连后的 attachExistingTargets 也会跳过它 ——
   * 窗口永远拿不到皮肤。这里清掉去重记录，并自己排队补注入，不依赖辅助扫描
   * （aux 规则为空时那个扫描根本不启动）。
   */
  queueRetry(targetId, url, stage, error) {
    if (!targetId || this.stopped) return;
    // 只补"会话/目标失效"这一类：脚本本身抛异常重试也没用，反而刷屏
    const message = error instanceof Error ? error.message : String(error);
    if (!/Session with given id|Target closed|not found|Socket|WebSocket/i.test(message)) return;
    this.handledTargets.delete(targetId);
    this.injectedTargets.delete(targetId);
    const attempts = (this.retryAt.get(targetId)?.attempts ?? 0) + 1;
    if (attempts > 3) {
      this.log(`放弃重试 ${shortId(targetId)}（${stage} 连续失败 ${attempts} 次）`);
      this.retryAt.delete(targetId);
      return;
    }
    this.retryAt.set(targetId, { attempts, at: Date.now() });
    const delay = 700 * attempts;
    setTimeout(() => { void this.retryInject(targetId, url); }, delay);
  }

  async retryInject(targetId, url) {
    if (this.stopped || !this.session) return;
    try {
      const result = await this.session.send(
        "Target.attachToTarget",
        { targetId, flatten: true },
        { timeoutMs: 3000 },
      );
      const sessionId = typeof result?.sessionId === "string" ? result.sessionId : null;
      if (!sessionId) return;
      if (this.handledSessions.has(sessionId)) return;
      this.log(`补重试 ${shortId(targetId)}（第 ${this.retryAt.get(targetId)?.attempts ?? 1} 次）`);
      await this.handleAttached({
        sessionId,
        targetInfo: { targetId, type: "page", url },
        waitingForDebugger: false,
      });
    } catch (error) {
      this.reportError(`补重试 ${shortId(targetId)}`, error);
      // target 可能已经不存在（窗口关了），再排也只会失败；清掉留痕
      if (/No target with given id|not found/i.test(error.message ?? "")) {
        this.retryAt.delete(targetId);
      }
    }
  }

  reportError(what, error) {
    this.stats.errors += 1;
    this.log(`${what}失败：${error instanceof Error ? error.message : String(error)}`);
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.clearAuxScan();
    this.handledSessions.clear();
    try {
      this.session?.close();
    } catch {
      /* 关闭本身失败没有补救手段 */
    }
    this.session = null;
  }
}

export function createSkinGuard(options) {
  return new SkinGuard(options);
}
