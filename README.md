<h1 align="center">Wild Session Renamer</h1>

<p align="center"><strong>自动给 AI 对话起名，下次按主题就能找回来</strong></p>

<p align="center">
  <a href="https://github.com/wildaxiang/wild-session-renamer"><img src="docs/badges/star.svg" alt="Star on GitHub"></a>
  <a href="CHANGELOG.md"><img src="docs/badges/preview.svg" alt="0.7.4 预览版"></a>
  <a href="LICENSE"><img src="docs/badges/license.svg" alt="MIT 许可证"></a>
</p>
<p align="center">Claude Code · Codex CLI · Orca 原生聊天与终端</p>
<p align="center"><a href="#快速开始">快速开始</a>　·　<a href="#命名偏好">标题样式</a>　·　<a href="#没有改名怎么办">排查问题</a>　·　<a href="https://github.com/wildaxiang/wild-session-renamer/issues">反馈</a></p>

第一句只说了「你好」，后来却聊了半小时登录页。下次打开历史记录，你想搜的是「登录页」，不是「你好」。

**配置一次，之后正常聊天。** 每轮回答结束后按需更新标题。普通确认不反复改名，检测到你手动改名后就停止管理这条会话。不需要每轮调用 Skill，也不用逐次确认。

| 同一条新会话 | 本地提取的效果 |
| --- | --- |
| 你好 | 暂不改名 |
| 请帮我检查登录页布局 | **登录页布局 · 检查** |
| 继续 | 登录页布局 · 检查 |
| 修复微信登录回调 | **微信登录回调 · 修复** |
| 手动改成「登录改版复盘」 | 保留「登录改版复盘」 |

## 快速开始

当前预览版面向 **macOS 本机**，普通文件夹也能用。选你正在使用的入口：[Claude Code / Codex CLI](#在-claude-code-或-codex-里使用) · [Orca 插件](#在-orca-里使用) · [Orca 终端历史同步](#同步-orca-终端和会话历史)。

### 在 Claude Code 或 Codex 里使用

**首次安装即开启，不需要 Orca，也不用再调用 Skill。** 默认在本地提取主题，语言自动，标题采用「对象 · 操作」，长度适中。独立终端不额外调用模型；已连接 Orca 的终端跟随插件偏好。

**让 AI 安装（推荐）**。在要使用的工具里发送这一句：

```text
请从 https://github.com/wildaxiang/wild-session-renamer 按 README 为当前工具安装会话自动命名，允许配置用户级 Hook。
```

**或直接用命令行安装**。需要 Git、Node.js 22+ 和 npm。按当前工具选一条，确认来源后运行：

```sh
# Claude Code
npx github:wildaxiang/wild-session-renamer#v0.7.4 claude

# Codex CLI
npx github:wildaxiang/wild-session-renamer#v0.7.4 codex
```

安装器只为指定工具安装 Skill、准备依赖并注册三个用户级 Hook。修改已有配置前先备份，发现其他命名工具冲突时停止，不批量修改历史。

**安装后重开工具。** Codex 用户还需本人在 `/hooks` 核对并信任 `SessionStart`、`UserPromptSubmit` 和 `Stop`，命令变更后可能需要重新信任。无需每轮确认。

**验证**：新建会话，发送「请帮我检查登录页布局」。回答结束后，在 Claude Code 的 `/resume` 或 Codex 会话历史中查看，默认应显示 **登录页布局 · 检查**。

<details>
<summary>从源码安装 / 给 AI 助手的安装步骤</summary>

先核对来源与已有配置，按[安装指南](skills/wild-session-renamer/SKILL.md)操作。使用新的临时目录，不覆盖已有文件。以下两条安装命令只选一条：

```sh
git clone --depth 1 https://github.com/wildaxiang/wild-session-renamer.git
cd wild-session-renamer/skills/wild-session-renamer
node install.mjs claude
node install.mjs codex
```

安装后用 `node install.mjs status claude` 或 `node install.mjs status codex` 检查，说明还需用户完成的步骤。仅复制文件或使用 `npx skills add` 不会注册 Hook，还可能占用安装目录，请勿先执行。遇到同名目录冲突时先核对来源，不直接删除或覆盖。

</details>

### 在 Orca 里使用

**原生聊天和单窗格终端标签**用 Orca 插件。如果你还想在 Claude 或 Codex 的历史里搜到相同标题，再接入[终端历史同步](#同步-orca-终端和会话历史)。

可以让能运行 Orca CLI 的 AI 助手安装：

```text
请从 https://github.com/wildaxiang/wild-session-renamer 安装 Orca 插件。
先检查已有安装，再按 plugin/README.md 核对仓库根目录的插件清单和权限。
由我确认 Orca 的安装授权。安装后打开「会话自动命名」面板，不改其他工具的配置。
```

<details>
<summary>自己用命令行安装 Orca 插件</summary>

使用 Orca 1.4.321 或更高版本。已克隆时直接进入含 `orca-plugin.json` 的仓库根目录，不是 `plugin/` 子目录。

```sh
git clone --depth 1 https://github.com/wildaxiang/wild-session-renamer.git
cd wild-session-renamer
orca plugin inspect . --json
orca plugin install "$PWD" --json
```

</details>

看到 `approval_required` 说明还没装好。插件能以你的本机用户身份启动程序，先核对[源码与权限](plugin/README.md#安装与卸载)，信任后执行 Orca 返回的本次审批命令。打开右侧「会话自动命名」面板，选择 **本地提取** 或 **AI 智能命名**。

### 同步 Orca 终端和会话历史

**只装插件，终端标签变了不代表 CLI 历史也变了。** 已经启用独立 Skill 的用户无需重复安装，在 Orca 终端内会跟随插件面板设置。

如果只想在 Orca 终端里同步，不改变独立终端，请先打开插件总开关，再从仓库的 [Skill 目录](skills/wild-session-renamer/) 按工具选一行，**代替**独立安装命令：

```sh
node install.mjs install claude orca
node install.mjs install codex orca
```

需要与独立 Skill 相同的 Node.js 环境，Codex 仍须在 `/hooks` 信任命令。重开工具后新建会话，标签和历史共用一次命名结果。详见[终端历史同步](plugin/README.md#终端历史同步)。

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

**启用 AI 前请注意：** 原标题、最初可见目标、最近最多五轮问答片段和命名要求可能发送到所选模型并消耗额度。固定模型来源可能跨工具发送内容。若回复仅因本机路径触发筛查，会排除整条回复。筛查不能识别所有隐私，保密对话请使用本地提取。模型不可用时只回退到本地，不切换服务。

在 Orca 面板直接选择样式，长度、模型来源和界面语言在「更多设置」中。界面语言不影响标题语言。更改样式、标题语言或长度后，**已自动管理的会话从下一轮有效问答开始重新评估**，不会批量改写旧历史。长度针对正文，日期、分类和模板分隔符另计。

独立使用时，可让 AI 按 [Skill 指南](skills/wild-session-renamer/SKILL.md)调整偏好。接受上述用量和数据处理后，也可以在独立安装命令后加 `smart`，例如 `node install.mjs install claude smart`。

## 没有改名怎么办？

1. **用新会话试。** 在安装后新建的会话里提出具体任务，等回答结束。只说「你好」、普通确认、敏感输入或已有手动标题时会跳过。
2. **看对位置。** Claude Code 的原生会话名就是 `/rename` 修改的名字，可在 `/resume` 中核对。运行中的界面可能到下次提交或恢复时才刷新。只装 Orca 插件，不能据此判断 CLI 历史已改名。
3. **检查是否启用。** 在[Skill 目录](skills/wild-session-renamer/)运行 `node install.mjs status claude` 或 `node install.mjs status codex`。已配置不等于已触发。Orca 面板的「更多设置」可查看最近处理信息。
4. **核对范围。** 插件独立处理时需要完整首轮。机器人主聊天、分屏共享标签、远端及无法确认归属的会话会跳过。检测到其他命名工具时会避让。

## 停用和升级

- **停用**：Orca 关闭总开关。独立使用时，在[Skill 目录](skills/wild-session-renamer/)运行 `node install.mjs uninstall claude` 或 `node install.mjs uninstall codex`，然后重开工具。会移除命名 Hook，保留历史标题、保护记录和 Skill 文件。卸载插件前先停用对应的 Orca 专用 Hook。
- **升级**：让 AI 从同一仓库获取新版，先检查当前安装方式和偏好，再按原范围升级。使用新版安装命令时不追加偏好，会保留已有配置和 Orca 专用范围。已停用且保留安装副本的用户不会自动重新开启。要重新开启独立本地命名，在新版 Skill 目录运行 `node install.mjs install claude '{}'` 或 `node install.mjs install codex '{}'`。安装器拒绝覆盖陌生或手动改动过的同名副本。旧版 Orca 用户若已启用 AI，升级后新增覆盖的文件夹和终端也会处理问答片段；不希望扩大范围时请先切换为本地提取或关闭总开关。

[版本说明与验证范围](CHANGELOG.md) · [Orca 详细说明](plugin/README.md) · [反馈问题](https://github.com/wildaxiang/wild-session-renamer/issues) · [MIT 许可证](LICENSE)
