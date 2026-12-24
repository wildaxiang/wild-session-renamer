<h1 align="center">Wild Session Renamer</h1>

<p align="center"><strong>AI 会话命名助手 · 给聊过的事起个好找的名字</strong></p>

<p align="center">
  <a href="https://github.com/wildaxiang/wild-session-renamer"><img src="docs/badges/star.svg" alt="Star on GitHub"></a>
  <a href="https://github.com/wildaxiang/wild-session-renamer/releases/tag/v0.1.0"><img src="docs/badges/preview.svg" alt="v0.1.0 预览版"></a>
  <a href="LICENSE"><img src="docs/badges/license.svg" alt="MIT 许可证"></a>
</p>

<p align="center">在 Orca 里预览和调整标题，也可以在 Claude Code、Codex 里直接请 AI 拟题。</p>

<p align="center"><a href="#快速开始">快速开始</a>　·　<a href="#使用示例">使用示例</a>　·　<a href="#常见问题">常见问题</a>　·　<a href="https://github.com/wildaxiang/wild-session-renamer/issues">反馈建议</a></p>

## 可以帮你做什么？

第一句只说了「你好」，后来聊了半天，终于搞清楚为什么登录按钮在小屏手机上会被遮住。下次想找回这段对话，你会搜「登录按钮」，可标题还是「你好」。

假设你当时问的是「请帮我检查登录页布局，只列出最重要的问题」，可以这样给这段对话起名：

| 想记住什么 | 怎么做 | 标题示例 |
| --- | --- | --- |
| 当时在做的事 | Orca 插件默认保留动作 | **检查登录页布局** |
| 只记一个主题 | 在面板打开「只保留主题」 | **登录页布局** |
| 最后定位到的问题 | 让 Skill 结合整段对话拟题，或在面板手动改写 | **小屏手机登录按钮遮挡排查** |

Orca 插件按本地规则提取最近一次请求的首个分句。想把后面讨论出的结论也写进标题，选 **Skill**，由当前 AI 助手结合上下文拟题。

## 快速开始

**选你正在用的工具即可，不用两边都装。** Orca 里的终端请按终端中运行的 Claude Code 或 Codex 操作。

### Claude Code / Codex：安装 Skill

**1. 把下面这段话发给支持安装 Skill 的 AI 助手。**

```text
请从 https://github.com/wildaxiang/wild-session-renamer 的 v0.1.0 标签安装完整的 skills/wild-session-renamer 目录。
只为当前工具安装 Skill，先告诉我安装位置。已有同名版本请停下来问我，不要覆盖或重复安装。
不要安装 Orca 插件、Hook 或 SDK。安装后告诉我怎样确认 Skill 已加载。
```

<details>
<summary>也可以手动安装或卸载</summary>

下载 [v0.1.0 源码](https://github.com/wildaxiang/wild-session-renamer/archive/refs/tags/v0.1.0.zip)，解压后把 [`skills/wild-session-renamer/`](skills/wild-session-renamer/) 整个目录复制到对应位置。已有同名目录时先检查，不要直接覆盖。

| 工具 | 安装后的入口文件 |
| --- | --- |
| Claude Code | `~/.claude/skills/wild-session-renamer/SKILL.md` |
| Codex CLI | `~/.agents/skills/wild-session-renamer/SKILL.md` |

卸载时，先移除另行安装的自动命名 Hook，再移除当初复制的 Skill 目录。

</details>

**2. 重新开启会话，聊完一件事后试试。**

> 用 wild-session-renamer 给这段对话起个标题。保留我以后可能会搜的关键词，先别改名。

**3. 选好标题后再改名。** 例如，在当前会话的交互输入框里输入：

```text
/rename 小屏手机登录按钮遮挡排查
```

这不是终端命令。Codex CLI 需要你自己执行；Claude Code 也可以在你确认后，通过[可选的 SDK 脚本](skills/wild-session-renamer/SKILL.md#claude-code)写回。只要标题建议，不需要装 SDK。

### Orca：安装会话标题建议插件

适用于 macOS 上 Orca 1.4.321 及以上版本，支持本机 Git 项目中的原生 Claude / Codex 聊天。预览版一次只处理你选中的一条聊天，不处理 Bot、Home、普通文件夹、远端或终端代理。

**1. 通过 Orca CLI 安装指定版本。**

```sh
orca plugin install wildaxiang/wild-session-renamer@v0.1.0 --json
```

看到 `approval_required` 表示正在等待授权，尚未安装。插件以本机用户权限运行，请先[核对权限和源码](plugin/README.md#安装与卸载)，信任后再执行 Orca 返回的审批命令。也可以[从本地文件夹安装](plugin/README.md#安装与卸载)。

**2. 打开「会话标题建议」面板。** 点击「选择本机聊天」，选中目标，打开「启用标题建议」。可以立即点击「生成本地建议」，也可以等这条聊天的下一次回答结束。

**3. 对照原标题，改到满意再采用。** 不点「采用标题」就不会改名。切换聊天、调整风格或关闭开关会清除旧建议和未采用的编辑。

## 使用示例

装好 Skill 后，可以直接说你想怎么找回这段对话：

| 场景 | 可以这样说 |
| --- | --- |
| 聊到一半换了主题 | 前面只是在选框架，后面才是重点。用最后确定的迁移方案给这段对话起名。 |
| 好几条聊天都叫「修复登录」 | 这次处理的是微信登录回调，标题里保留「微信」和「回调」，方便和密码登录区分。 |
| 同一件事分几次做 | 标题以「周报」开头，加上这次讨论的选题，别把还没写的内容说成已完成。 |
| 标题会出现在共享屏幕上 | 只保留问题类型和处理方法，去掉客户名、账号和项目路径。先给我看一下。 |

## 常见问题

**能自动给每条聊天改名吗？**<br>
不能。Skill 按需使用，Orca 插件自动给建议、手动采用。如果你用 Claude Code，且通常第一句话就说清任务，可以单独开启首轮自动命名。

<details>
<summary>Claude Code 首轮自动命名：安装与卸载</summary>

新会话第一句是「请帮我修复会话命名工具」，本地规则会直接把标题设为「修复会话命名工具」。如果第一句是「你好」，这条会话就跳过，后续不会补改。安装 Skill 不会启用该功能。

需要 Node.js。以下命令适用于默认 Claude 配置和上面的个人 Skill 目录，已在 macOS、Node.js 26、Claude Code 2.1.357 上验证。**已有自动命名 Hook 时不要重复安装。** 先备份 `settings.json`；脚本会重新格式化 JSON，保留其他设置和 Hook。

安装后重新开启会话：

```sh
node "$HOME/.claude/skills/wild-session-renamer/scripts/claude-hook-config.mjs" install --config "$HOME/.claude/settings.json"
```

卸载后重新开启会话：

```sh
node "$HOME/.claude/skills/wild-session-renamer/scripts/claude-hook-config.mjs" uninstall --config "$HOME/.claude/settings.json"
```

Hook 不读聊天历史。它在 Claude 配置目录的 `wild-session-renamer/` 下用空文件标记新会话，首次提交后删除。启动后未提交就退出可能留下空文件。

</details>

**我手动起的标题会被覆盖吗？**<br>
Orca 只有在你点击「采用标题」时才会替换原标题，包括手动标题。Claude Code 首轮 Hook 会跳过已有自定义标题的会话，SDK 脚本默认拒绝覆盖。请避免同时在两个地方改名。不同工具的会话名和终端标签不会自动同步。

**需要额外的 API Key 吗？对话会发到哪里？**<br>
不需要另配密钥。Skill 使用当前 AI 助手，沿用它的数据处理和计费方式。Orca 插件和 Claude Code 首轮 Hook 不额外调用模型。Orca 只在点选列表时枚举聊天，生成与采用时按目标 ID 核对。敏感词过滤不能识别全部隐私，请勿在保密对话中启用自动命名。[查看插件的数据处理方式](plugin/README.md#数据与限制)

## 参与项目

遇到不够好找的标题？欢迎在 [Issues](https://github.com/wildaxiang/wild-session-renamer/issues) 留下你用的工具、一句虚构的请求、得到的标题和你更希望看到的标题。请勿贴出真实聊天记录或凭据。

[插件验证步骤](plugin/README.md#本地验证) · [Skill 使用说明](skills/wild-session-renamer/SKILL.md) · [MIT 许可证](LICENSE)
