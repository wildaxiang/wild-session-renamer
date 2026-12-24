<h1 align="center">Wild Session Renamer</h1>

<p align="center"><strong>AI 会话自动命名 · 给聊过的事起个好找的名字</strong></p>

<p align="center">
  <a href="https://github.com/wildaxiang/wild-session-renamer"><img src="docs/badges/star.svg" alt="Star on GitHub"></a>
  <a href="#快速开始"><img src="docs/badges/preview.svg" alt="开发预览"></a>
  <a href="LICENSE"><img src="docs/badges/license.svg" alt="MIT 许可证"></a>
</p>

<p align="center">Claude Code、Codex CLI 和 Orca 原生聊天。一次启用，之后正常聊天，不用逐条确认。</p>

<p align="center"><a href="#快速开始">快速开始</a>　·　<a href="#命名偏好">命名偏好</a>　·　<a href="#常见问题">常见问题</a>　·　<a href="https://github.com/wildaxiang/wild-session-renamer/issues">反馈建议</a></p>

## 可以帮你做什么？

第一句只说了「你好」，后来花了半小时排查登录页。下次想接着做，搜「登录页」却找不到那段对话。

启用后，每次回答结束，Wild Session Renamer 会判断标题是否需要更新。比如，同一条新会话用默认的本地规则聊天：

| 你说的话 | 回答结束后 |
| --- | --- |
| 你好 | 保留原标题，等你聊到正题 |
| 请帮我检查登录页布局，只列出最重要的问题 | 自动改为 **登录页布局 · 检查** |
| 继续 | 仍是 **登录页布局 · 检查** |
| 修复微信登录回调 | 自动改为 **微信登录回调 · 修复** |
| 你自己把标题改成「登录改版复盘」 | 检测到改名后，停止管理这条会话 |

本地规则从明确的任务里提取关键词，不另调模型。如果希望把回答里发现的「小屏登录按钮遮挡」也写进标题，可以单独开启[智能概括](#命名偏好)。

## 快速开始

> **开发预览**：以下步骤适用于 0.3.0 源码及其[配置脚本](skills/wild-session-renamer/scripts/setup.mjs)，旧版不含完整的模板和模型选项。请先检查来源和权限。已有其他自动命名工具时，不要让两套程序同时改名。

| 你在哪里聊天 | 一次性设置 |
| --- | --- |
| [Claude Code](#claude-code) | 安装独立 Skill、Claude SDK 和三个 Hook |
| [Codex CLI](#codex-cli) | 安装独立 Skill 和三个 Hook，在 Codex 中信任它们；本地模式不需要 Claude |
| [Orca 里的 Claude / Codex 原生聊天](#orca) | 安装插件，打开「自动命名新聊天」 |

只装你需要的入口。Orca 内嵌终端按终端中运行的 CLI 设置。不同工具分别管理自己的会话，不互相复制标题。

### 让 AI 帮你配置

已经有这份源码？在仓库里把下面的话发给 Claude Code 或 Codex 即可：

```text
请按这个仓库的 skills/wild-session-renamer/SKILL.md，为当前 CLI 安装独立 Skill，启用本地规则自动命名。
先检查现有命名 Hook 和同名目录，遇到冲突不要覆盖。备份将修改的配置，只安装当前工具需要的依赖。
不要启用智能模式或修改历史聊天。完成后检查配置，告诉我是否还需要在宿主里授权。
```

### Claude Code

以下命令以 macOS、Node.js 22+ 和默认 Skill 目录为例，在**仓库根目录**执行。先备份已有的 `~/.claude/settings.json`。如果设置了 `CLAUDE_CONFIG_DIR`，以该目录为准。

```sh
skill="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/wild-session-renamer"
mkdir -p "$(dirname "$skill")" && mkdir "$skill" &&
  cp -R skills/wild-session-renamer/. "$skill/" &&
  npm ci --ignore-scripts --prefix "$skill" &&
  node "$skill/scripts/setup.mjs" install claude
```

重新打开 Claude Code，新建一条会话即可。回答后在后台通过 SDK 更新历史；界面可能到下一次提交或恢复会话时才刷新。

### Codex CLI

先备份已有的 `~/.codex/hooks.json`（自定义目录用 `$CODEX_HOME/hooks.json`）。从**仓库根目录**执行：

```sh
skill="$HOME/.agents/skills/wild-session-renamer"
mkdir -p "$(dirname "$skill")" && mkdir "$skill" &&
  cp -R skills/wild-session-renamer/. "$skill/" &&
  node "$skill/scripts/setup.mjs" install codex
```

重新打开 Codex，在交互界面输入 `/hooks`，核对并信任本工具的 `SessionStart`、`UserPromptSubmit`、`Stop` 三条命令，再新建持久化会话。命令变更后可能需要重新信任。**这是安装授权，不是每次改名都要确认。**

### Orca

适用于 macOS 上 Orca 1.4.321 起的本机 Git 项目原生聊天。使用不含 `node_modules` 的源码根目录：

```sh
orca plugin inspect . --json
orca plugin install "$PWD" --json
```

看到 `approval_required` 说明尚未安装。插件以本机用户权限运行，请先[核对代码和权限](plugin/README.md#安装与卸载)，再按 Orca 提示审批。

打开「会话自动命名」面板，打开 **自动命名新聊天**，之后正常新建聊天即可。不用选聊天，不用点「采用」。已有的单条建议设置不会自动升级为全局改名。

## 命名偏好

默认使用 **对象 · 核心事项**。例如，围绕一次插件换版，智能概括可以生成以下不同风格的标题（示例，不是实测模型输出）：

| 标题模板 | 示例 |
| --- | --- |
| 对象 · 核心事项 | **Orca 会话自动命名插件 · 新版安装与旧版移除** |
| 自然概括 | Orca 自动命名插件新旧版本切换 |
| 动作 + 主题 | 安装新版 Orca 命名插件 |
| 极简主题 | Orca 会话自动命名 |
| 成果导向 | 已完成 Orca 命名插件升级 |
| 分类标签 | [开发] Orca 命名插件升级 |
| 日期 + 主题 | 12-25 Orca 命名插件升级 |
| 自定义 | `[{category}] {object} · {summary}` |

在 Orca 侧栏切换模板、长度和语言即可预览，示例不读取会话，不消耗额度。自定义模板可以点击变量追加；编辑完文本后点击保存。「高级设置」可填写自然语言要求，例如「保留产品名，突出最终解决的问题」。

- **本地规则（默认）**：只提取明确的任务，不翻译。可套用模板，但不会推断复杂成果，缺少字段时保留原标题。
- **智能概括**：默认跟随工具，Claude 聊天使用 Claude CLI，Codex 聊天使用 Codex CLI，不保证与当前会话的模型版本或参数相同。也可显式指定统一来源。某个 CLI 不可用或 Codex 未确认隔离时，只回退到本地规则，不再调用另一个模型。模型判断保留或输出格式不合格时不改名。
- **语言与长度**：智能模式可跟随对话、使用简体中文、繁体中文、英文、日文、韩文或自定义语言。简短、适中、详细、不限偏好的上限分别为 12、25、36、36 字。下限是写作偏好，不为凑字数补词，超长时跳过。

开启智能概括后，原标题、可见的最初任务、最近最多 5 轮问答的原文片段和命名要求会交给所选 CLI 配置的模型，可能外发并消耗额度。固定来源会跨工具发送内容。敏感筛查不能保证识别全部隐私，保密对话请勿启用智能模式。

CLI 可直接让 Skill 调整，也可先在本地预览。以下命令不安装、不发送对话：

```sh
node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/wild-session-renamer/scripts/setup.mjs" preview claude '{"method":"smart","provider":"follow","language":"zh","template":"object","length":"medium"}'
```

确认接受上述数据处理后，把 `preview` 换为 `install` 并重开会话。重新安装会替换偏好，不叠加本工具的命令。[查看完整选项和升级步骤](skills/wild-session-renamer/SKILL.md#调整与核验)

## 常见问题

**为什么有些聊天没改名？**

不会批量接管旧会话。问候、简短确认、含敏感线索的请求、标题过长、身份不明或历史不完整时可能跳过。本地规则偏向「检查」「修复」「设计」等明确任务，不理解所有自然说法。Orca 还要求观察到完整首轮，原标题为空或恰好等于用户完整首句；不处理 Bot、Home、普通文件夹、远端或终端代理。[查看 Orca 限制](plugin/README.md#数据与限制)

**如何检查或停用？**

Orca 关闭面板里的自动开关。CLI 执行对应的检查命令；将 `status` 换成 `uninstall` 可移除自动命名，重新打开工具后生效。卸载 Hook 后再移除 Skill 目录。

```sh
node "${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/wild-session-renamer/scripts/setup.mjs" status claude
node "$HOME/.agents/skills/wild-session-renamer/scripts/setup.mjs" status codex
```

`3/3` 只表示配置齐全，不表示宿主已加载或信任。可用开头的例子在新会话验证。卸载不还原标题，也不删除宿主配置目录中 `wild-session-renamer/` 下的会话状态（包括已管理标题、轮次标识和校验摘要，不保存问答正文）。

**装过旧版怎么办？**

安装命令遇到同名目录会停止。若曾启用 v0.1.0 的首轮 Hook，先按 [Skill 迁移说明](skills/wild-session-renamer/SKILL.md#升级与停用)卸载。备份并移走旧副本后再安装新版。安装器会重新格式化配置 JSON，保留其他设置和 Hook。

**我自己起的名字会被覆盖吗？**

检测到和上次记录不一致的标题后会停止管理这条会话。宿主不总能提供标题来源，恰好同名或在写入瞬间同时改名可能无法识别。请避免两个工具同时改名。已提交的写入不能撤回，读回历史也不等于外部终端标签已刷新。

## 参与项目

[插件验证步骤](plugin/README.md#本地验证) · [Skill 使用说明](skills/wild-session-renamer/SKILL.md) · [MIT 许可证](LICENSE)

欢迎在 [Issues](https://github.com/wildaxiang/wild-session-renamer/issues) 留下工具版本、虚构的对话示例和你期望的标题。请勿贴出私人聊天、配置全文或凭据。
