# AGENTS.md — Agent Discovery & Installation Protocol

This repository (`https://github.com/Corner-wait/agent_tools`) packages four tools under `skills/` following the open **Agent Skills** layout (`skills/<skill-name>/SKILL.md`).

When a user pastes this repository URL (or a subdirectory URL) and asks you to install one or more tools, follow this protocol:

## 1. Identify Requested Tools

| Skill Folder | Type | Platform | Action Required |
| :--- | :--- | :--- | :--- |
| `skills/hzau-thesis-format` | Pure Skill | Cross-platform | Copy directory into the active agent's skills directory |
| `skills/hzau-thesis-guidance` | Pure Skill | Cross-platform | Copy directory into the active agent's skills directory |
| `skills/codex-dream-skin` | Windows Desktop Plugin + Skill | Windows only (`OpenAI.Codex` Store app) | Copy skill folder (optional/recommended) **AND** follow `skills/codex-dream-skin/SKILL.md` to patch or install |
| `skills/anonbuddy-skin` | Windows Desktop Plugin + Skill | Windows only (`WorkBuddy.exe` / `WorkBuddyAI.exe`) | Copy skill folder (optional/recommended) **AND** follow `skills/anonbuddy-skin/SKILL.md` to launch & inject |

If the user does not specify which tool they want, ask briefly or inspect their workspace/OS:
- Always install the two cross-platform thesis skills if they asked for all tools.
- For Windows skin plugins, confirm they are on Windows and have the target desktop app installed (`OpenAI.Codex` or `WorkBuddy`) before applying.

## 2. Where to Install Skill Directories

Copy `skills/<name>` into the user's active agent skills directory:
- **Codex**: `~/.codex/skills/<name>` (or `$CODEX_HOME/skills/<name>`)
- **Claude Code**: `~/.claude/skills/<name>`
- **Antigravity**: `~/.gemini/antigravity/skills/<name>`
- **WorkBuddy**: `~/.workbuddy/skills/<name>`
- **Universal / Project-local**: `.agents/skills/<name>` (or run `npx skills add Corner-wait/agent_tools`)

On Windows, you can also run `scripts/install.ps1 -Target <codex|claude|antigravity|workbuddy|agents> [-AllSkills]`.

## 3. Desktop Skin Plugin Rules (Safety First)

Before applying either `skills/codex-dream-skin` or `skills/anonbuddy-skin`:
1. **Warn the user to save unsaved work** — applying or restoring restarts the target desktop client (Codex or WorkBuddy).
2. **Never modify `WindowsApps` or `app.asar`** — both plugins inject reversibly at runtime over local loopback (`127.0.0.1`) CDP only.
3. **Preserve fork attribution and behavior**:
   - `codex-dream-skin` is a fork of `Fei-Away/Codex-Dream-Skin` v1.5.21 (MIT). Prefer **Path A** in `skills/codex-dream-skin/SKILL.md` (`scripts/apply-patches.ps1` on top of official v1.5.21) if the user wants the ThemeManager GUI, or **Path B** (`scripts/install-dream-skin.ps1`) if they have Node 22+ and want pure script/tray mode.
   - `anonbuddy-skin` is a fork of `2939332182/anonbuddy-skin` v1.0.6 (MIT). Check China (`WorkBuddy.exe`, port `9334`) vs International (`WorkBuddyAI.exe`, port `9333`) before running `scripts/launch-and-skin.mjs`, and pass `--port 9334` to `src/cli.mjs` for the China edition. Do **not** trigger the in-app upstream self-update button unless the user intentionally wants to overwrite fork edits with upstream releases.
4. **Verify after applying**:
   - `codex-dream-skin`: run `scripts/verify-dream-skin.ps1`.
   - `anonbuddy-skin`: run `node src/cli.mjs status --port <9333|9334>` and confirm `installed: true` and `menu: true`.
