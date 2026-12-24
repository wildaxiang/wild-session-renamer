---
name: wild-session-renamer
description: 手动为当前 Claude Code 或 Codex 会话拟定和确认标题；用户明确提出改名时使用。可选 Claude Code 本地 Hook 须由用户另行安装，不随 Skill 自动启用。
---

# 为当前会话命名

## 边界

仅在用户要求当前会话改名时使用。不要以 `codex resume --last`、`claude --resume` 或“最近的历史文件”猜当前会话，不直接改动 JSONL 历史原文件，不调用外部模型，不需要 API key。只把用户当前请求和用户同意使用的上下文用于拟题；不要把私人会话全文发给第三方。每次只提出一个具体、可检索的中文标题（通常 10～25 字），避免邮箱、路径、密钥、人名等敏感信息。用户提供准确标题时直接采用。

自动 Hook 与此 Skill 独立：此 Skill 本身不会监听会话。切勿在未获明确安装授权时修改全局配置；仓库脚本自带 `install/uninstall` 仅在用户单独请求时使用。Hook 仅在能从会话历史确认首轮且尚无自定义标题时对单行短任务提供局部规则标题；历史未及时写入或无法核实则跳过。它不会理解后续话题变化，不要宣传为智能持续改名。

## Claude Code 手动路径

1. 从当前 Skill 上下文取得 `${CLAUDE_SESSION_ID}`，无法取得时请用户在会话内直接输入 `/rename 标题`，**不要**猜测 ID。确认项目工作目录准确且 SDK 可用；在 Skill 的目录执行 `npm install` 安装本地依赖（不需 API key），不得修改全局 Hook 或现有 SDK 环境。
2. 若用户已明确请求改名并给出标题，授权只覆盖本次当前会话。使用项目内 `scripts/claude-rename.mjs --session-id "${CLAUDE_SESSION_ID}" --directory "$PWD" --title '标题'`；运行前须确保 shell 的 `PWD` 确为当前会话项目目录。建议使用绝对脚本路径，避免改变工作目录。
3. SDK 发现当前存在 `customTitle`（含人为、Hook 和 AI 自动命名，无法可靠区分来源）时，脚本默认拒绝覆盖；展示当前名称，询问用户是否覆盖。用户明确同意后原样传 `--replace-title '当前完整标题'`，脚本会重新检查标题未变化。若用户只要保留手动名称，直接停止。
4. 只有脚本返回写后校验成功时才说已改名。若 SDK 未安装或不适用，也可指导用户自行输入 Claude Code 内置 `/rename 标题`，不代替用户往会话输入框发送斜杠命令。

## Codex 手动路径

Codex 当前对话可由用户在交互界面输入 `/rename 标题`；这是最稳妥的官方路径。若代理在宿主提供了**明确且已验证**的当前线程命名工具，可在用户确认覆盖既有名称后调用并核对返回。不要把 `/rename` 当作可在普通 shell 中执行的命令；不要从 CODEX_THREAD_ID 缺失时猜会话，也不要写 Codex 历史原文件。没有可用工具时给出可直接复制的 `/rename 标题`，如实告知需用户执行，不能说已完成。

## 可选 Claude Code Hook

仅在用户明确要求安装后，按仓库 `scripts/claude-hook-config.mjs install --config /绝对路径/settings.json` 安装；卸载使用同路径的 `uninstall`。安装器只增删其自身的 UserPromptSubmit 命令组，保留已有 Hook；动手前展示配置目标与备份方案，不能以本 Skill 调用视为授权。想得到分析会话后续内容的自动命名，需要另行设计并验证，当前 Hook 不提供此功能。
