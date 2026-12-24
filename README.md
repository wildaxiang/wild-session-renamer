# Wild Session Renamer · AI 会话标题建议

先说了一句「你好」，后来花了一下午排查登录问题。下次想找回这段对话，你大概会搜「登录」，而不是「你好」。

Wild Session Renamer 帮你给 AI 对话换个容易搜到的名字。**在 Orca 里可以先看建议、改几个字，再决定是否采用。** 单独使用 Claude Code 或 Codex，也可以让 Skill 根据当前对话拟题，不需要安装 Orca。

## 选一个入口

| 你在哪里聊天 | 怎么用 | 何时改名 |
| --- | --- | --- |
| Orca 原生 Claude / Codex 聊天 | [安装 Orca 插件](#orca-插件)，选一条本机 Git 项目聊天 | 回答结束后自动给建议，点击「采用标题」才写回 |
| Claude Code | [安装独立 Skill](#独立-skill)，按需拟题 | 确认后使用 SDK 或自行执行 `/rename` |
| Codex CLI | 使用同一个 Skill | 由你在交互界面执行建议的 `/rename 标题` |
| Claude Code 新会话 | 单独选择是否[启用首轮自动命名](#可选claude-code-首轮自动命名) | 新会话第一条消息是明确的中文短任务时，直接设置标题 |

**v0.1.0 预览版**。Orca 插件和 Claude Code 首轮自动命名都用本地规则，不额外调用模型。它们不会理解整段对话的成果，也不会在各工具间同步标题。Orca 里的终端请按终端内的工具选择入口，不要同时启用多个自动改名工具。

## Orca 插件

例如，聊天原名是「你好」，接下来你问：「请帮我检查登录页布局，只列出最重要的问题。」

| 面板设置 | 本地建议 |
| --- | --- |
| 默认，保留动作 | 检查登录页布局 |
| 打开「只保留主题」 | 登录页布局 |

建议取自最近一次用户请求的首个分句。你也可以把它改成「登录页布局与按钮间距」再采用。没有合适的建议时，原标题保持不变。

**安装**：在 macOS 上准备好 Orca 1.4.321 或更新版本及其 CLI。从下载或克隆的干净仓库根目录运行，无需先安装 npm 依赖：

```sh
orca plugin inspect . --json
orca plugin install "$PWD" --json
```

首次出现 `approval_required` 是在等你决定是否信任代码。审阅[权限和源码说明](plugin/README.md)后，若同意，再执行 Orca 返回的带本次审批指纹的命令。插件以本机用户权限运行；不信任时请停止。

**使用**：打开「会话标题建议」面板 → 选择本机聊天 → 启用标题建议 → 生成本地建议，或等待下一次回答。核对原标题和建议后再采用。切换目标、调整风格或关闭开关会清除旧建议。

只支持本机 Git 项目中的原生聊天，不支持 Bot/Home、普通文件夹、远端或终端代理。安装、卸载和排查见[插件指南](plugin/README.md)。

## 独立 Skill

下载仓库后，可以把以下内容交给你正在用的 AI 助手：

> 请检查这个仓库的 `skills/wild-session-renamer/`，只把该目录安装为当前工具的个人 Skill。先告诉我安装位置，已有同名目录时不要覆盖。不要安装 Orca 插件、修改 Hook 或额外安装 SDK。

也可以手动把 [`skills/wild-session-renamer/`](skills/wild-session-renamer/) 整个目录复制到 Claude Code 的 `~/.claude/skills/` 或 Codex 的 `~/.agents/skills/` 下。确保 `SKILL.md` 直接位于 `wild-session-renamer/` 里。重新开启会话试试：

> 用 wild-session-renamer 根据这段对话建议一个方便以后搜索的标题，先不要改名。

拟题由你当前使用的助手完成。确认后，Claude Code 可使用[可选的 SDK 脚本](skills/wild-session-renamer/SKILL.md)，Codex 由你执行 `/rename 标题`。只要建议或自己执行命令，不需要安装 SDK。卸载时先移除另行安装的 Hook，再移除当初复制的 Skill 目录。

### 可选：Claude Code 首轮自动命名

如果你通常开门见山，例如「请帮我修复会话命名工具」，可以让新会话直接叫「修复会话命名工具」。如果你常先打招呼、再谈正题，建议只用 Skill。首轮 Hook 跳过问候后不会在第二轮补命名。

需要 Node.js，已在 macOS、Node.js 26 和 Claude Code 2.1.357 上验证。**已有自动命名 Hook 时不要重复安装。** 以下示例假设 Skill 已按上文复制到个人目录，使用默认 Claude 配置。请先备份已有 `settings.json`；脚本会重新格式化 JSON，保留其他设置和 Hook。

```sh
node "$HOME/.claude/skills/wild-session-renamer/scripts/claude-hook-config.mjs" install --config "$HOME/.claude/settings.json"
```

卸载后重新开启会话：

```sh
node "$HOME/.claude/skills/wild-session-renamer/scripts/claude-hook-config.mjs" uninstall --config "$HOME/.claude/settings.json"
```

## 隐私与许可

- 聊天标题会出现在列表中，分享屏幕时也可能被看到。敏感词过滤不能识别所有隐私，不要在保密对话里启用自动命名。
- Orca 插件只在你点选列表时枚举聊天，生成和采用时按指定 ID 核对。Claude Code Hook 在配置目录的 `wild-session-renamer/` 下用空文件标记新会话，首次提交后删除；启动后未提交就退出可能留下空文件。它不读聊天历史。
- 本项目不要求另填 API Key。助手自身的数据处理方式和额度规则不变。反馈问题请用虚构对话，不上传真实聊天记录或凭据。

[插件验证步骤](plugin/README.md#本地验证) · [Skill 使用说明](skills/wild-session-renamer/SKILL.md) · [MIT 许可证](LICENSE)
