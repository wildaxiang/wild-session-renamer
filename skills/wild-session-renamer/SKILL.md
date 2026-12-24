---
name: wild-session-renamer
description: 为 Claude Code 或 Codex CLI 一次性配置多轮自动命名，检查、调整或停用命名 Hook；也可按需为当前对话拟题或手动改名。不在普通聊天中反复调用。
---

# 会话自动命名

先区分用户是在询问、配置自动命名，还是只想给这一条会话起名。只询问时不改配置。**Skill 管理配置，三个 Hook 在后台执行命名**。配置完成后不用逐轮调用 Skill、发送 `/rename` 或要求采纳。

## 启用自动命名

1. 确定宿主及授权范围。仅处理用户要求的工具。Orca 原生聊天使用独立插件，不能再为同一聊天安装 CLI 命名机制。不要自动安装到所有 CLI 或批量改旧会话。
2. 核对来源、Node.js、宿主版本与目标目录。下表为默认路径；Claude 设置了 `CLAUDE_CONFIG_DIR` 时替换 `~/.claude`，Codex 设置了 `CODEX_HOME` 时替换 `~/.codex`，不改变 `~/.agents`。从设置中只提取是否存在命名冲突等必要结论，不打印原始命令、配置、凭据或会话正文。

   | 宿主参数 | 独立 Skill 目录 | 要修改的用户配置 |
   | --- | --- | --- |
   | `claude` | `~/.claude/skills/wild-session-renamer` | `~/.claude/settings.json` |
   | `codex` | `~/.agents/skills/wild-session-renamer` | `~/.codex/hooks.json` |

3. 安装 Skill 不等于授权修改用户级 Hook。用户明确要求自动命名后，说明对应配置、需要的依赖和作用范围。先确认目标没有冲突的命名 Hook，给已有配置做用户私有的本地备份。遇到来源不明的同名目录、其他命名机制、符号链接或损坏配置就停，不覆盖、不绕过宿主信任、不删除其他 Hook。
4. 从源码安装时，将 `skills/wild-session-renamer` **整个目录**复制到选定的新目录。已安装则核对实际路径与内容，不重复复制。以下命令中的 `$skill` 代表已核实的独立 Skill 绝对路径，执行前在同一 Shell 赋值，不要假设存在这个环境变量。不要在插件包或用户当前项目里装依赖。
5. 按宿主执行其中一组。默认使用本地规则，不额外调用模型。Claude 使用官方 SDK 读写本地会话，Codex 通过 `codex app-server` 读写持久化线程，无须 Claude SDK。

**Claude Code**

```sh
skill="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/wild-session-renamer"
npm ci --ignore-scripts --prefix "$skill" &&
  node "$skill/scripts/setup.mjs" install claude &&
  node "$skill/scripts/setup.mjs" status claude
```

**Codex CLI**

```sh
skill="$HOME/.agents/skills/wild-session-renamer"
node "$skill/scripts/setup.mjs" install codex &&
  node "$skill/scripts/setup.mjs" status codex
```

安装后请用户重新打开宿主。Codex 还需要用户在 `/hooks` 核对并信任 `SessionStart`、`UserPromptSubmit`、`Stop` 三个命令；命令变化后可能需要重新授信。`status` 检查的是配置，不是宿主加载或写回结果。不要替用户批准，也不要将安装报告为实际改名成功。

## 调整与核验

先运行 `node "$skill/scripts/setup.mjs" status claude` 或 `status codex`。将用户偏好翻译为下表的 JSON 选项。`preview` 只用示例，不调用模型；`install` 替换本工具的整个偏好，未指定项恢复默认，不要误清用户希望保留的设置。以独立 Skill 目录为 `$skill`，示例：

```sh
node "$skill/scripts/setup.mjs" preview codex '{"method":"smart","provider":"follow","language":"zh","template":"custom","pattern":"[{category}] {object} · {summary}","length":"long","guidance":"保留产品名"}'
```

| 字段 | 可用值（首项为默认） |
| --- | --- |
| `method` | `local` 本地规则、`smart` 智能概括 |
| `provider` | `follow` 跟随宿主工具、`claude`、`codex`，仅智能模式 |
| `language` | `auto`、`zh`、`zh-Hant`、`en`、`ja`、`ko`、`custom`（另填 `customLanguage`），仅智能模式 |
| `template` | `object` 对象 · 核心事项、`natural` 自然概括、`action` 动作 + 主题、`topic` 极简主题、`result` 成果、`category` 分类、`date` 日期、`custom` 自定义 |
| `pattern` | 默认 `{object} · {summary}`，可用 `{object}`、`{summary}`、`{topic}`、`{action}`、`{result}`、`{category}`、`{project}`、`{date}`。至少一个对象、核心事项、主题或成果。项目为工作目录名，日期为本机月日 |
| `length` | `medium` 10～25、`short` 6～12、`long` 20～36、`auto` 最多 36 字。下限是偏好，超上限跳过 |
| `guidance` | 可选自然语言命名要求，最多 240 字，仅智能模式。偏好编码在本地 Hook 命令中，并非加密，不要填入敏感数据 |

- 智能模式会将原标题、可见目标、命名要求和最近最多五轮问答的**原文片段**发给所选 CLI 的模型，可能外发且产生费用。固定来源会跨工具发送内容。必须先说明并获得用户明确同意，再把 `preview` 换为 `install`。不复用当前线程或保证模型版本一致；服务不可用或 Codex 不支持无工具隔离时只回退本地，不切换提供方。敏感筛查不是隐私保证。
- 兼容 `smart,topic,short,zh` 等旧式简写，但 `smart` 现在默认跟随宿主，`short` 上限改为 12。升级旧版前先停用；如仅获授权使用 Claude，显式指定 `provider: "claude"`，不可自动改发 Codex。检测到其他自动命名脚本时不要强制安装。
- 新会话可用虚构例子核验：「你好」不改 →「请帮我检查登录页布局」改为「登录页布局 · 检查」→「继续」保留 →「修复微信登录回调」更新为「微信登录回调 · 修复」。用户自己改名后，检测到不同标题即停止管理该会话。普通恢复不会接管未登记的旧会话。不要在真实日常聊天中代做写入测试。
- 自动流程按会话 ID、目录、轮次和最新问答核对，写后读回。若没有变化，先看配置、宿主信任、新会话、持久化历史、输入是否符合规则，以及是否已有其他命名工具。不要通过编辑历史、猜最近会话、反复发命令或启动第二套命名进程来补救。历史已改不等于当前界面和外部标签已刷新。

## 升级与停用

- 若有本项目 v0.1.0 的 Claude 首轮 Hook，使用旧副本或新版兼容脚本先移除：`node "$skill/scripts/claude-hook-config.mjs" uninstall --config "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json"`。不要用旧脚本再装首轮模式。
- 停用持续自动命名：`node "$skill/scripts/setup.mjs" uninstall claude` 或 `node "$skill/scripts/setup.mjs" uninstall codex`。再用 `status` 确认 `0/3`，重开宿主。升级或搬迁前先停用，再备份旧副本、安装新副本、按原偏好重新配置。未经授权不移除用户文件。
- 安装器会重新格式化 JSON，仅管理本工具命令。卸载不还原标题，不清除宿主配置目录 `wild-session-renamer/` 下的本地状态（会话标识、已管理标题、轮次和校验摘要等），重新安装可能延续已有管理记录。不要擅自删除状态或手动锁定记录。

## 只处理当前会话

只要建议时，根据最初目标、转题和实际成果给一个可检索标题，通常 10～25 字。去掉临时插话、路径、账号、凭据和私人细节，不把计划说成已完成。不执行脚本或另调模型。

明确要求手动改名时，可给出交互命令 `/rename 标题` 供用户自己执行，不向输入框代打。Codex 不运行 Claude 脚本。Claude Code 如已授权代写，核对当前会话 ID、项目和独立 Skill 路径；`${CLAUDE_SESSION_ID}`、`${CLAUDE_SKILL_DIR}` 是宿主加载 Skill 时的替换值，不是普通 Shell 环境变量。身份不明、替换失败或已有规则禁止时不写。

已安装 SDK 时可用 `node "$skill/scripts/claude-rename.mjs" --session-id "${CLAUDE_SESSION_ID}" --directory "$PWD" --title '标题'`，实际标题用安全的参数传递。若已有自定义标题，只有用户明确同意替换当前完整名称时才加 `--replace-title '当前完整标题'`。读回一致才报告成功，不同时修改其他工具的标题。
