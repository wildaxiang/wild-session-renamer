<h1 align="center">Wild Session Renamer</h1>

<p align="center"><strong>自动给 AI 对话起名，下次按主题就能找回来</strong></p>

<p align="center">
  <a href="https://github.com/wildaxiang/wild-session-renamer"><img src="docs/badges/star.svg" alt="Star on GitHub"></a>
  <a href="CHANGELOG.md"><img src="docs/badges/preview.svg" alt="0.7.6 预览版"></a>
  <a href="LICENSE"><img src="docs/badges/license.svg" alt="MIT 许可证"></a>
</p>
<p align="center"><a href="#在-orca-里使用">安装 Orca 插件</a>　·　<a href="#在-claude-code-或-codex-里使用">安装独立 Skill</a>　·　<a href="#命名偏好">标题样式</a>　·　<a href="https://github.com/wildaxiang/wild-session-renamer/issues">反馈</a></p>

<p align="center"><img src="assets/marketplace/cover.webp" width="560" alt="会话自动命名示例：把 New Chat、Terminal 2 和 Terminal 3 换成登录修复、仪表盘开发和 SQL 优化等具体任务名"></p>

第一句只说了「你好」，后来却聊了半小时登录页。下次打开历史记录，你想搜的是「登录页」，不是「你好」。

**Orca 插件和独立 Skill 均已发布。** 配置一次，之后正常聊天。每轮回答结束后按需更新标题，不需要反复调用 Skill 或逐次确认。检测到你手动改名后，就停止管理这条会话。

## 快速开始

当前版本面向 **macOS 本机**。普通文件夹也能用，聊天目录不必是 Git 仓库。

| 你想在哪里看到新标题？ | 安装方式 |
| --- | --- |
| Orca 原生聊天、单窗格终端标签 | [Orca 插件](#在-orca-里使用) |
| Claude Code 或 Codex CLI 的会话历史 | [独立 Skill](#在-claude-code-或-codex-里使用)，不需要 Orca |
| Orca 终端标签和工具历史，两处用同一个名字 | [插件 + 终端历史同步](#同步-orca-终端和会话历史) |
| 独立终端也跟随 Orca 面板的样式 | [共享命名偏好](#共享命名偏好) |

### 在 Orca 里使用

1. 打开 **设置 → 插件 → 添加插件 → 从 Git URL 添加**（Settings → Plugins → Add plugin → From a Git URL）。粘贴下面的地址：

   ```text
   https://github.com/wildaxiang/wild-session-renamer#v0.7.6
   ```

2. 核对发布者 `wildaxiang` 和[插件权限](plugin/README.md#安装与卸载)，确认信任后安装并启用。插件能以你的本机用户身份运行程序。
3. 打开右侧 **会话自动命名** 面板，选择「本地提取」或「AI 智能命名」，然后新建聊天。只需要原生聊天名称或终端标签，到这里就可以了。

[查看 Orca 插件页面](https://orca.dev/plugins/wildaxiang/wild-session-renamer) · [查看插件源码和使用说明](plugin/README.md)

<details>
<summary>用 Orca CLI 安装</summary>

需要 Orca 1.4.321 或更高版本。已有本地版或开发版时，先检查安装来源，避免同时启用两份。

```sh
orca plugin install wildaxiang/wild-session-renamer@v0.7.6 --json
```

看到 `approval_required` 表示尚未安装。确认信任后，执行 Orca 为这次安装返回的审批命令，不要复用旧指纹。

</details>

### 在 Claude Code 或 Codex 里使用

**让 AI 帮你安装**，把这句话发给要使用的工具：

```text
请从 https://github.com/wildaxiang/wild-session-renamer 按 README 为当前工具安装独立 Skill 并启用会话自动命名，允许配置用户级 Hook。遇到其他命名工具先停下，安装后检查状态并告诉我还需要确认什么。
```

**也可以自己安装。** 需要 Git、Node.js 22+ 和 npm。确认来源后，按工具选一条：

**Claude Code**

```sh
npx github:wildaxiang/wild-session-renamer#v0.7.6 claude
```

**Codex CLI**

```sh
npx github:wildaxiang/wild-session-renamer#v0.7.6 codex
```

首次安装会为指定工具准备 Skill 和依赖，注册三个用户级 Hook。默认在本地提取主题，使用「对象 · 操作」格式，不额外调用模型。修改已有配置前会先备份。仅复制 Skill 或运行 `npx skills add` 不会注册 Hook，请勿重复安装。

**安装后重开工具。** Codex 用户还需在 `/hooks` 中核对并信任本工具的 `SessionStart`、`UserPromptSubmit` 和 `Stop`，再新建会话。命令变化后可能需要重新信任，不是每次改名都要确认。

<details>
<summary>从源码安装 / 给 AI 助手的安装步骤</summary>

先核对来源与已有配置，按 [Skill 指南](skills/wild-session-renamer/SKILL.md)操作。在新的临时目录中获取源码，不覆盖已有文件：

```sh
git clone --depth 1 --branch v0.7.6 https://github.com/wildaxiang/wild-session-renamer.git
cd wild-session-renamer/skills/wild-session-renamer
```

按当前工具运行 `node install.mjs claude` 或 `node install.mjs codex`，再运行 `node install.mjs status claude` 或 `node install.mjs status codex` 检查。遇到同名目录或其他命名机制冲突时先停下，不直接删除、覆盖或代为授信。

</details>

### 同步 Orca 终端和会话历史

**只装 Orca 插件，终端标签改了不代表 CLI 历史也改了。** 已启用独立 Skill 的用户不必重复安装，在 Orca 终端里会跟随插件面板设置。

如果只想在 Orca 里同步、不改变独立终端，先打开插件的自动命名总开关，再按工具选择下面一条命令，**代替**上面的独立安装命令：

```sh
# Claude Code
npx github:wildaxiang/wild-session-renamer#v0.7.6 install claude orca

# Codex CLI
npx github:wildaxiang/wild-session-renamer#v0.7.6 install codex orca
```

重开工具，按需完成 Codex 授信。新会话的终端标签和工具历史共用一次命名结果。详见[终端历史同步](plugin/README.md#终端历史同步)。

## 怎么验证安装成功？

新建一条会话，先试试「本地提取」的默认结构化标题。每次等回答结束，再查看对应位置：

| 同一条会话里依次操作 | 预期效果 |
| --- | --- |
| 你好 | 暂不改名 |
| 请帮我检查登录页布局 | **登录页布局 · 检查** |
| 继续 | 保留「登录页布局 · 检查」 |
| 修复微信登录回调 | **微信登录回调 · 修复** |
| 手动改成「登录改版复盘」后继续聊天 | 保留「登录改版复盘」 |

Claude Code 在 `/resume` 里查看，那里显示的是 `/rename` 对应的会话名。Codex 查看会话历史。Orca 查看原生聊天名称或顶部终端标签。运行中的 Claude 界面可能到下次提交或恢复时才刷新。

## 命名偏好

| 标题样式 | 同一个任务的不同写法 |
| --- | --- |
| 结构化 | **Orca 插件 · 新版安装与旧版移除** |
| 自然简洁 | 升级 Orca 自动命名插件 |
| 极简主题 | Orca 自动命名插件 |
| 分类标签 | [开发] 升级 Orca 自动命名插件 |
| 日期记录 | 12-25 升级 Orca 自动命名插件 |
| 自定义格式 | Orca 插件（新版安装与旧版移除） |

自定义格式可选中点、括号、倒序、仅主题、分类、日期或实际成果。没有可核实的成果时，不会把计划写成已完成。

- **本地提取**从明确的任务里取词，不翻译，不额外请求模型。适合「检查登录页布局」这样的直接指令。
- **AI 智能命名**结合提问和回答，默认跟随当前工具，也能指定 Claude 或 Codex。使用本机对应 CLI 已配置的模型和认证，不保证与主会话的模型参数完全相同。

**启用 AI 前请注意：** 原标题、最初可见目标、最近最多五轮问答片段和命名要求可能发送到所选模型并消耗额度。固定模型来源可能跨工具发送内容。命名前先从问答与原标题中去除 HTTP(S) 链接，保留安全的 Markdown 显示文字；只有链接的提问不触发命名。裸链里的中文标点可能属于参数，链接后请用空格或换行隔开正文。若回复仅因本机路径触发筛查，会排除整条回复。筛查不能识别所有隐私，保密对话请使用本地提取。模型不可用时只回退到本地，不切换服务。

在 Orca 面板直接选择样式，长度、模型来源和界面语言在「更多设置」中。界面语言不影响标题语言。独立使用时，可以让 AI 按 [Skill 指南](skills/wild-session-renamer/SKILL.md)调整偏好，例如：

> 把标题改成「对象（核心事项）」，其他设置不变。

更改样式、标题语言或长度后，已自动管理的会话从下一轮有效问答开始重新评估，不会批量改写旧历史。长度针对正文，日期、分类和模板分隔符另计。

### 共享命名偏好

想在 Orca 面板改一次，独立终端也用同一种标题？先安装并启用上面的[独立 Skill](#在-claude-code-或-codex-里使用)，再按需为每个工具开启共享。**升级不会替你开启共享**。已使用 v0.7.4 独立模式的用户可直接运行以下命令升级并开启：

```sh
npx github:wildaxiang/wild-session-renamer#v0.7.6 share claude
npx github:wildaxiang/wild-session-renamer#v0.7.6 share codex
```

也可以告诉 AI：「让当前工具的独立终端跟随 Orca 命名偏好，保留原来的独立配置和模型授权。」

首次切换后重开工具，Codex 用户在 `/hooks` 核对新命令并信任。以后在 Orca 面板调整标题样式、格式、语言或长度，**下一轮有效问答生效**，不用再安装、重启或授信。例如把「结构化」改成「自定义格式 → 对象（核心事项）」，本地提取会从「登录页布局 · 检查」变成「登录页布局（检查）」。

| 使用方式 | 独立终端 | 已联动的 Orca 终端 |
| --- | --- | --- |
| 独立配置（默认） | 使用自己的偏好 | 跟随面板 |
| 共享偏好 | 读取面板最近保存的偏好 | 跟随面板 |
| 仅 Orca 联动 | 不接管 | 跟随面板 |

- **模型授权不共享。** 面板选择本地时，独立端也用本地。面板选择 AI 时，只有独立端已授权 AI 且实际模型来源一致才调用，否则只在本地套用样式，不翻译。要同时授权当前工具的 AI 并开启共享，请先阅读[数据与用量说明](#命名偏好)，确认后运行 `npx github:wildaxiang/wild-session-renamer#v0.7.6 install claude shared:smart`（Codex 换成 `codex`）。这会把备用配置设为 AI 跟随当前工具、其余默认；已有授权请优先用 `share` 保留原设置。
- **两端开关独立。** 退出 Orca 不清除最近保存的偏好。关闭面板总开关或没有面板记录时，独立端恢复自己的配置（可能包含已授权的 AI）；记录损坏或版本不兼容时，只用本地提取。建议同时升级 Orca 插件到 v0.7.6，避免面板保存过程中短暂回退到独立配置。共享不会启用已停用或仅 Orca 模式的独立终端。
- **查看或取消。** 用下方 `status` 查看偏好来源、实际模式和样式。把上述 `share` 换成 `unshare` 即可恢复原独立配置，不会修改 Orca 面板。切换时 Codex 可能需要重新授信。

## 没有改名怎么办？

1. **先看是否在处理范围内。** 用安装后新建的会话提出具体任务。问候、普通确认、敏感输入、手动标题和无法确认归属的会话会跳过。
2. **检查实际状态。** 按工具运行下方一条命令。已配置不等于已触发，Codex 还要核对信任状态。

   ```sh
   npx github:wildaxiang/wild-session-renamer#v0.7.6 status claude
   npx github:wildaxiang/wild-session-renamer#v0.7.6 status codex
   ```

3. **在 Orca 中**，打开「更多设置」查看最近处理结果。插件独立处理时需要完整首轮。机器人主聊天、分屏共享标签和远端会话会跳过。检测到其他命名工具时会避让。

## 停用和升级

- **暂停 Orca 自动命名**：关闭面板总开关。卸载插件前先停用对应的 Orca 专用 Hook。
- **停用 Skill 的自动命名**：按工具运行 `npx github:wildaxiang/wild-session-renamer#v0.7.6 uninstall claude` 或 `npx github:wildaxiang/wild-session-renamer#v0.7.6 uninstall codex`，再重开工具。保留已有标题、手动保护记录和 Skill 文件。
- **升级**：让 AI 从同一仓库获取新版，检查现有安装方式后按原范围升级。使用新版安装命令时不追加偏好，会保留已有设置和 Orca 专用范围。安装器拒绝覆盖陌生或手动改动过的同名副本。旧版 Orca 用户若已启用 AI，新增覆盖的文件夹和终端也会处理问答片段；不希望扩大范围时请先切换为本地提取或关闭总开关。
- **重新启用**：已停用且保留 Skill 副本的用户，升级不会自动重新开启。要恢复独立本地命名，按工具运行 `npx github:wildaxiang/wild-session-renamer#v0.7.6 install claude '{}'` 或 `npx github:wildaxiang/wild-session-renamer#v0.7.6 install codex '{}'`。

[版本说明与验证范围](CHANGELOG.md) · [Orca 详细说明](plugin/README.md) · [反馈问题](https://github.com/wildaxiang/wild-session-renamer/issues) · [MIT 许可证](LICENSE)
