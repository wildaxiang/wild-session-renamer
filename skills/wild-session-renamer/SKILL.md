---
name: wild-session-renamer
description: 用户希望给当前 Claude Code 或 Codex 会话建议标题、整理会话名或确认改名时使用。仅按需执行，不自动安装 Hook。
---

# 为当前会话命名

## 先区分拟题和改名

- **只要建议**：根据最初目标、后续转题和实际成果，给一个便于搜索的中文标题，通常 10～25 字。保留具体对象和必要的工具名，去掉问候、客套及临时插话，不把计划说成已完成。不要执行脚本或改名。
- **要求改名但没给标题**：先给出建议，确认后再写。已有明确标题且用户要求采用时，授权只覆盖当前会话。不能覆盖用户已有的固定命名规则；不要同时操作外部终端标签或 Orca 聊天。
- 不把路径、人名、邮箱、凭据或私密细节写进建议。只使用用户同意使用的上下文，不另调模型，不直接编辑历史文件，不用最近修改时间或 `resume --last` 猜测会话身份。

## Claude Code

最简单的做法是给用户一条可复制的 `/rename 标题`，由用户在交互界面执行。不要把它当作 Shell 命令，也不要替用户向输入框发送命令。

如需代为写回，且用户已同意，使用 Skill 目录中的 Node.js 脚本：

1. 确认当前会话 ID、Skill 目录与项目目录。`${CLAUDE_SESSION_ID}`、`${CLAUDE_SKILL_DIR}` 是 Claude Code 加载 Skill 时的替换值，不要假设它们是 Shell 环境变量。若没有替换、目录不符、宿主不明确或有其他命名机制接管，停止并提供手动路径。
2. 仅 SDK 写回需要安装依赖。先确认用户同意安装，在独立的 Skill 副本执行 `npm ci --ignore-scripts --prefix "${CLAUDE_SKILL_DIR}"`，不要切换当前项目目录，不要在 Orca 插件包内装依赖。
3. 确认 `$PWD` 是当前会话所属项目，运行 `node "${CLAUDE_SKILL_DIR}/scripts/claude-rename.mjs" --session-id "${CLAUDE_SESSION_ID}" --directory "$PWD" --title '标题'`。示例中的标题是占位符；实际传参须安全引用，不能把标题拼成 Shell 代码。
4. 已有 `customTitle` 时无法区分手动、自动或 Hook 设置的标题。遇到拒绝覆盖，先确认用户同意替换当前完整标题，再传入 `--replace-title '当前完整标题'`。若标题已经变化，停止并重新确认。只有 SDK 写后读回相同标题时才说已改名；不要声称外部标签同步。

## Codex CLI

给用户一条可复制的 `/rename 标题`，请用户在当前交互会话执行。不要运行 Claude 脚本、猜测线程 ID 或编辑 Codex 历史。未核实写回时只能说给出了建议。

## 可选 Claude Code Hook

安装 Skill 不等于授权修改配置。仅在单独要求安装时，检查是否已有命名 Hook，先向用户说明目标配置和备份方式。如已存在自动命名机制，不要重复安装。

- 安装：`node "${CLAUDE_SKILL_DIR}/scripts/claude-hook-config.mjs" install --config /绝对路径/settings.json`。卸载把 `install` 换成 `uninstall`，应在移动或删除 Skill 之前执行。仅适用于普通 JSON 文件，重启会话生效。
- 安装器管理自己的 `SessionStart` 和 `UserPromptSubmit` 命令。新会话启动时在 Claude 配置目录的 `wild-session-renamer/` 下写一次性空标记，首次提交即消费；恢复、已有自定义标题、附件和无法核实的情况跳过。仅首条明确的中文短任务会直接命名，不跟踪后续话题，不需要 SDK 或额外 API Key。
