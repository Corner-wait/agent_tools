# agent_tools

Corner-wait 的 AI Agent 技能（Skills）与桌面端换肤插件合集，遵循开放 **Agent Skills** 目录规范（`skills/<name>/SKILL.md`），支持直接把仓库地址发给任意 AI Agent 一键安装与使用。

---

## 目录一览

| 名称 | 类型 | 适用平台 | 上游出处 / 协议 | 目录入口 |
| :--- | :--- | :--- | :--- | :--- |
| **hzau-thesis-format** | 文档排版 Skill | 跨平台（Word / Python OOXML） | 原创整理（含标准 `.dotx` 模板与导出脚本） | [`skills/hzau-thesis-format`](skills/hzau-thesis-format) |
| **hzau-thesis-guidance** | 科研写作指导 Skill | 跨平台 | 原创整理（课程写作方法论） | [`skills/hzau-thesis-guidance`](skills/hzau-thesis-guidance) |
| **codex-dream-skin** | 桌面换肤插件 + Skill | Windows（Store 版 Codex） | 二开自 [`Fei-Away/Codex-Dream-Skin`](https://github.com/Fei-Away/Codex-Dream-Skin) `v1.5.21`（MIT） | [`skills/codex-dream-skin`](skills/codex-dream-skin) |
| **anonbuddy-skin** | 桌面换肤插件 + Skill | Windows（WorkBuddy 国内版 / 国际版） | 二开自 [`2939332182/anonbuddy-skin`](https://github.com/2939332182/anonbuddy-skin) `v1.0.6`（MIT） | [`skills/anonbuddy-skin`](skills/anonbuddy-skin) |

---

## 一键安装

### 方式 1：直接发给你的 AI Agent（最省事）

把下面整段提示词发给 **Codex / Claude Code / Antigravity / WorkBuddy / Cursor** 等任意 Agent，按你的需要保留或删减目标项即可：

```text
请读取 https://github.com/Corner-wait/agent_tools 仓库的 AGENTS.md 和 README.md，帮我一键安装其中的技能/插件：
- 若我需要全部项目，按 AGENTS.md 流程安装所有技能，并按需执行桌面换肤插件配置；
- 若我只需要其中某一项（如 hzau-thesis-format / hzau-thesis-guidance / codex-dream-skin / anonbuddy-skin），则只安装对应目录并按该目录下的 SKILL.md 完成配置与验证。
```

### 方式 2：使用通用 `skills` CLI（Vercel Labs）

```bash
# 安装全部技能到当前/全局 Agent 目录
npx skills add Corner-wait/agent_tools

# 仅安装指定技能
npx skills add Corner-wait/agent_tools --skill hzau-thesis-format
npx skills add Corner-wait/agent_tools --skill hzau-thesis-guidance
npx skills add Corner-wait/agent_tools --skill codex-dream-skin
npx skills add Corner-wait/agent_tools --skill anonbuddy-skin
```

### 方式 3：Codex `$skill-installer`

在 Codex 对话中直接贴入子目录链接即可单独安装某个 Skill：

- `https://github.com/Corner-wait/agent_tools/tree/main/skills/hzau-thesis-format`
- `https://github.com/Corner-wait/agent_tools/tree/main/skills/hzau-thesis-guidance`
- `https://github.com/Corner-wait/agent_tools/tree/main/skills/codex-dream-skin`
- `https://github.com/Corner-wait/agent_tools/tree/main/skills/anonbuddy-skin`

### 方式 4：Windows PowerShell 一键复制脚本

克隆仓库后运行 [`scripts/install.ps1`](scripts/install.ps1)（支持 `-Target codex | claude | antigravity | workbuddy | agents`）：

```powershell
git clone https://github.com/Corner-wait/agent_tools.git
cd agent_tools

# 默认安装两个论文写作/排版 Skill 到 ~/.codex/skills
powershell -ExecutionPolicy Bypass -File scripts\install.ps1

# 安装全部 4 个目录到指定 Agent（例如 claude / antigravity / workbuddy）
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Target codex -AllSkills
```

> **提示**：对于 `codex-dream-skin` 与 `anonbuddy-skin`，复制进 skills 目录仅注册能力；实际给桌面客户端换肤/打补丁请继续按各自目录下的 `SKILL.md` 或 `README.md` 运行对应安装脚本。

---

## 各项目简介

### 1. [`hzau-thesis-format`](skills/hzau-thesis-format)
华中农业大学自然科学类学位（毕业）论文 Word 排版与检查 Skill（`v2.7.0`）：
- 内置标准模板 [`assets/华农毕业论文Word模版.dotx`](skills/hzau-thesis-format/assets/华农毕业论文Word模版.dotx) 与撰写规范文档。
- 约束正文首行缩进两字符（`w:firstLineChars="200"`，禁用固定厘米缩进）、Word 原生 OMML 公式及 `(章节-序号)` 编号、`SEQ`/`REF` 动态交叉引用与双语图表题注、作者—年份/方括号数字引用与文末参考文献排序/去尾点规则。
- 附带 [`scripts/export_reference_links_and_ris.py`](skills/hzau-thesis-format/scripts/export_reference_links_and_ris.py)，用于导出已核验文献原文链接 Word 与逐条 EndNote RIS 压缩包。

### 2. [`hzau-thesis-guidance`](skills/hzau-thesis-guidance)
基于《07 科技论文写作》的华中农业大学学位论文内容写作指导 Skill：
- 辅助提炼科研问题、梳理证据链、规划绪论与各章 IMRaD 逻辑、完善摘要/关键词/讨论边界。
- 建议与 `hzau-thesis-format` 协同使用（内容写作与版式排版分离）。

### 3. [`codex-dream-skin`](skills/codex-dream-skin)（二开自 `Fei-Away/Codex-Dream-Skin`）
- **原项目**：[`Fei-Away/Codex-Dream-Skin`](https://github.com/Fei-Away/Codex-Dream-Skin) `v1.5.21`（MIT License）
- **二开主要改动**：
  - **Bug 修复（Codex `26.1111`）**：修复项目切换下拉框选项高度塌陷导致的文字重叠。
  - **Bug 修复（Codex `26.1117`）**：更新 `header-tint` 顶栏选择器防止 L1 校验失败自动回滚到默认界面；修复新外壳顶部 8px 台阶接缝与左上角圆角缺口。
  - **界面与可读性增强**：对话栏宽度加宽 50%（`72rem`）；新增正文独立磨砂玻璃层与 Shadow DOM 悬浮调节按钮（「正文背景」0–100% 不透明度滑块，支持拖拽定位与持久化）。
  - **分发适配**：剔除超限大文件（`DreamSkin.ThemeManager.exe` 与内嵌 `node.exe`），新增 [`scripts/apply-patches.ps1`](skills/codex-dream-skin/scripts/apply-patches.ps1) 支持对官方原版一键覆盖补丁并自动备份回退，同时适配纯源码模式运行。

### 4. [`anonbuddy-skin`](skills/anonbuddy-skin)（二开自 `2939332182/anonbuddy-skin`）
- **原项目**：[`2939332182/anonbuddy-skin`](https://github.com/2939332182/anonbuddy-skin) `v1.0.6`（MIT License，原作者 `cdredfox`）
- **二开主要改动**：
  - **跨源积分面板适配**：通过守护进程辅助目标通道为跨域「套餐与积分」iframe 注入玻璃样式与同步取景壁纸（新增 `src/credits-glass.mjs`、`src/inject/12-credits-glass.js`）。
  - **性能优化**：设置窗口开启耗时由 **4.3s 降至 0.15s**，单窗注入载荷由 **4.09 MB 降至 0.69 MB**。
  - **稳定性与新版兼容**：修复 Windows PID 复用误判守护状态、WorkBuddy `5.9.0` 底部 30px 溢出遮挡头像、`5.9.2` 设置窗口新增外壳导致黑底、液态玻璃 4 滑块失灵以及视频壁纸 `play()` 失败重试。
  - **个人风格定制**：主窗 10% 高透无磨砂 + 弹层 50% 磨砂 + 设置窗 20% 磨砂 + 主页 10% 薄纱，隐藏侧边栏版本号并把侧边栏品牌名定制为 `Codex`（可在 `src/inject/08-copy-typewriter.js` 改回）。

---

## 二开声明与开源致谢

- **`codex-dream-skin`** 的核心 CDP 注入机制、Windows Store 包校验、Safe CSS 校验、托盘与主题生态架构归功于 **[Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin)**。
- **`anonbuddy-skin`** 的注入骨架、Wallpaper Engine 实时渲染桥接（WebWallGL）、RePKG 解包链路与主题系统归功于 **[2939332182/anonbuddy-skin](https://github.com/2939332182/anonbuddy-skin)**（`cdredfox`）。
- 两个换肤插件在原仓库的基础上由 **Corner-wait** 针对个人使用场景和上游新版本客户端做了兼容性修复与样式定制，均延续原项目 **MIT License** 开源协议，并保留完整原始 `LICENSE` 与 `NOTICE.md`。
- 本仓库与 OpenAI / Codex、腾讯 / WorkBuddy 官方均无任何隶属或授权关系。
