# Codex Dream Skin (Corner-wait 二开版)

> **上游项目致谢与声明**：本项目基于 **[Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin)**（`v1.5.21`，[MIT License](LICENSE)）进行二次开发与兼容性修复。核心注入架构、Store 包校验、安全 CSS 校验、托盘与主题管理机制均来自原项目。

面向 **Windows 版官方 Codex Desktop（Microsoft Store `OpenAI.Codex`）** 的非侵入式换肤工具：通过本地回环 CDP（Chromium DevTools Protocol）注入主题与控件，**不修改 `WindowsApps` 安装目录、`app.asar` 与应用签名**。

---

## 二开改动清单（基于上游 `v1.5.21`）

| 文件 | 改动类型 | 具体修复与适配内容 |
| :--- | :--- | :--- |
| [`assets/dream-skin.css`](assets/dream-skin.css) | 样式增强 + Bug 修复 | 1. 新增 `@layer dreamskin-accessibility` 正文独立磨砂玻璃层（由 `--ds-message-alpha` / `--ds-message-filter` 控制）<br>2. 对话主栏宽度由原生 `48rem` 加宽 50% 至 `72rem`<br>3. 适配新版 Composer 容器选择器（`[data-composer-body]`）<br>4. **修复 Codex `26.1111` 项目切换下拉列表文字重叠**：为 `[data-slot="popover-content"] [role="option"]` 注入 `--app-menu-item-height`，避免选项行高退化为 `10px`<br>5. **修复 Codex `26.1117` 顶部 8px 接缝与圆角缺口**：侧边栏展开时向上延展 `--app-shell-titlebar-height` 并直角对齐主区左上角 |
| [`assets/renderer-inject.js`](assets/renderer-inject.js) | 功能增强 + Bug 修复 | 1. **新增可拖动悬浮控件「正文背景」**：基于 Shadow DOM 隔离样式，支持 0%–100% 正文磨砂不透明度滑块、自由拖拽、`Alt+方向键` 微调、恢复默认与 `localStorage` 持久化<br>2. **修复 Codex `26.1117` 换肤后校验失败自动回滚默认界面**：内嵌 `SELECTOR_CONTRACT` 的 `header-tint` 补充 `[data-app-shell-titlebar]` 与 `[data-pip-obstacle="app-shell-header"]` |
| [`assets/selectors.json`](assets/selectors.json) | Bug 修复 | 同步更新 `header-tint` 选择器以适配 Codex `26.1117+` 顶栏外壳 |
| [`scripts/apply-patches.ps1`](scripts/apply-patches.ps1) | 新增脚本 | 一键将本二开补丁覆盖到已安装的 `%LOCALAPPDATA%\CodexDreamSkin\engine\assets`（首次自动备份原版至 `.backup-upstream/`，支持 `-Restore` 一键回退） |
| [`scripts/common-windows.ps1`](scripts/common-windows.ps1)<br>[`scripts/tray-dream-skin.ps1`](scripts/tray-dream-skin.ps1) | 源码分发适配 | 使 `DreamSkin.ThemeManager.exe` 在纯源码模式下变为可选项（仅当存在时校验/拉起） |

> **说明**：原版 Windows 安装包内的 `DreamSkin.ThemeManager.exe`（约 155 MB）和内嵌 `node.exe`（约 83 MB）均超过或接近 GitHub 单文件限制，因此本仓库仅保留可审计的脚本、样式与预设资源。如需完整图形化主题管理器界面，请按下方「方式 A」先安装官方 `v1.5.21` 再打补丁。

---

## 让 AI Agent 帮你一键安装 / 打补丁

直接复制下面整段话发给任意 AI 助手（Codex、Claude Code、Antigravity、WorkBuddy、Cursor 等）：

```text
请读取 https://github.com/Corner-wait/agent_tools 仓库下的 skills/codex-dream-skin/SKILL.md 并按其说明为我安装或更新二开版 Codex Dream Skin：
1. 检查 %LOCALAPPDATA%\CodexDreamSkin\engine\assets 是否存在；
2. 若已安装原版，先提醒我退出 Codex 和托盘程序，然后运行 scripts/apply-patches.ps1 覆盖二开补丁；
3. 若尚未安装原版，引导我安装上游 v1.5.21（或在我同意且本机有 Node 22+ 时走源码模式 scripts/install-dream-skin.ps1）；
4. 最后重启带皮肤的 Codex 并确认验证通过。不要修改 WindowsApps 或 app.asar。
```

---

## 手动使用说明

### 方式 A：已装（或先装）官方 `v1.5.21`，一键应用二开补丁（推荐）

1. 若未安装过原版，先从上游 Releases 下载并安装 [`CodexDreamSkin-Setup-v1.5.21.exe`](https://github.com/Fei-Away/Codex-Dream-Skin/releases/tag/v1.5.21)。
2. 退出 Codex 与托盘图标，在本目录执行：
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\apply-patches.ps1
   ```
3. 重新打开桌面或开始菜单中的 `Codex Dream Skin`。
4. 如需撤销补丁恢复上游原版文件：
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\apply-patches.ps1 -Restore
   ```

### 方式 B：纯源码命令行 / 托盘模式（无需安装 `ThemeManager.exe`，需本机 Node.js 22+）

```powershell
# 1. 关闭 Codex 后执行一次安装
powershell -ExecutionPolicy Bypass -File scripts\install-dream-skin.ps1

# 2. 启动带皮肤的 Codex
powershell -ExecutionPolicy Bypass -File scripts\start-dream-skin.ps1

# 3. 还原官方界面
powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\CodexDreamSkin\engine\scripts\restore-dream-skin.ps1" -RestoreBaseTheme
```

---

## 许可与免责声明

- 代码与预设遵循上游 [MIT License](LICENSE) 及 [NOTICE.md](NOTICE.md)。
- 本项目与 OpenAI / Codex 官方无任何隶属、背书或赞助关系；OpenAI、ChatGPT、Codex 商标归其各自权利人所有。
- 皮肤运行时仅监听本机回环 `127.0.0.1` CDP 端口，使用期间请勿运行不受信任的本地程序。
