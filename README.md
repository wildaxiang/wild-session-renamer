<h1 align="center">Wild Session Renamer</h1>

<p align="center"><strong>给 AI 对话起个好找的名字</strong></p>
<p align="center">
  <a href="https://github.com/wildaxiang/wild-session-renamer"><img src="docs/badges/star.svg" alt="Star on GitHub"></a>
  <a href="https://github.com/wildaxiang/wild-session-renamer/releases"><img src="docs/badges/preview.svg" alt="0.7.3 预览版"></a>
  <a href="LICENSE"><img src="docs/badges/license.svg" alt="MIT 许可证"></a>
</p>
<p align="center">Claude Code · Codex CLI · Orca 原生聊天与终端标签</p>
<p align="center"><a href="#快速开始">快速开始</a>　·　<a href="#命名偏好">命名偏好</a>　·　<a href="#没有改名怎么办">排查问题</a>　·　<a href="https://github.com/wildaxiang/wild-session-renamer/issues">反馈</a></p>

第一句只是「你好」，后来却聊了半小时登录页。下次你想搜的是「登录页」，不是「你好」。

启用一次，之后正常聊天。回答结束后按需更新标题，检测到你手动改名后就停止管理那条会话。**不需要每轮调用 Skill、选择聊天或点击采用。**

| 同一条新会话 | 使用本地提取时的标题 |
| --- | --- |
| 你好 | 暂不改名 |
| 请帮我检查登录页布局 | **登录页布局 · 检查** |
| 继续 | 登录页布局 · 检查 |
| 修复微信登录回调 | **微信登录回调 · 修复** |
| 自己改成「登录改版复盘」 | 保留你的名字 |

## 快速开始

[下载预览版本](https://github.com/wildaxiang/wild-session-renamer/releases) 或使用 0.7.3 源码。只选你在用的入口。当前面向 macOS 本机，普通文件夹也可以用，不需要 Git。

### 在 Orca 里使用

下载完整插件包，解压后进入含 `orca-plugin.json` 的目录，运行：

```sh
orca plugin install "$PWD" --json
```

看到 `approval_required` 说明**还没装好**。插件能以你的本机用户权限运行程序，请先核对[源码与权限](plugin/README.md#安装与卸载)，信任后执行 Orca 返回的本次审批命令。

打开右侧「会话自动命名」面板，首次选择 **AI 智能命名** 或 **本地提取**，新建聊天即可。一个总开关管理所有符合条件的本机新会话，无需按文件夹或终端另行启用。**升级提示：** 若原先开启了 AI 命名，升级后它也会处理新范围的问答片段，可能外发并消耗额度。不希望如此请先切换为本地提取或关闭总开关。

- **原生聊天**：直接由插件处理。
- **内嵌终端**：插件可以更新新会话的单窗格标签。还要在 Claude 或 Codex 的历史里搜到相同标题？打开总开关后，按下节安装配套 Hook。两处共用一次命名结果，分别校验。既有命名工具会被避让。

### 在 Claude Code 或 Codex 里使用

不用安装 Orca。下载独立 Skill 包，解压后进入含 `install.mjs` 的目录。使用源码时，先进入 [`skills/wild-session-renamer`](skills/wild-session-renamer/)。需要 Node.js 22+，Claude 还需要 npm。安装器会准备独立副本和所需依赖，并在改动已有配置前保存私有备份。

**可以把这段话发给当前 AI 助手：**

```text
请按当前目录中 Wild Session Renamer 的 SKILL.md，为当前工具安装并启用自动命名。
使用结构化标题，先用本地提取，不另调模型。已有其他命名工具时先停下来，不改历史。
完成后检查接入状态，并告诉我是否还有需要我确认的宿主权限。
```

**也可以自己运行一条命令**，按需选一行：

```sh
node install.mjs install claude
node install.mjs install codex
```

重新打开工具。Codex 还需在交互界面输入 `/hooks`，核对并信任本工具的 `SessionStart`、`UserPromptSubmit` 和 `Stop`。这是宿主对本地命令的授权，不是逐次确认标题。命令变化后可能需重新信任。

只想同步 Orca 里的终端历史，不改变独立终端？用 `node install.mjs install claude orca` 或 `node install.mjs install codex orca` **代替**上面的命令。不要重复安装。详见[终端历史同步](plugin/README.md#终端历史同步)。

## 命名偏好

**本地提取**从明确任务中提取关键词，不额外调用模型。**AI 智能命名**结合问题和回答，例如把「检查登录页」概括为「登录页 · 小屏按钮遮挡排查」。它沿用本机对应 CLI 的模型配置，不需要为插件再登录一套账号，也不保证与主对话的具体模型参数完全相同。

AI 模式会把标题、最初可见目标、最近最多五轮问答片段和命名要求交给所选模型，可能外发并消耗额度。回复仅因本机路径触发筛查时，整条回复不会发给命名模型，只使用安全的提问及其他合格轮次。敏感筛查不能识别所有隐私。保密对话请勿使用 AI 模式。接受后，可在 Orca 面板选择 AI，或给独立安装命令追加 `smart`，例如 `node install.mjs install claude smart`。

| 标题样式 | 示例 |
| --- | --- |
| 结构化 | **Orca 插件 · 新版安装与旧版移除** |
| 自然简洁 | 升级 Orca 自动命名插件 |
| 极简主题 | Orca 自动命名插件 |
| 分类标签 | [开发] 升级 Orca 自动命名插件 |
| 日期记录 | 12-25 升级 Orca 自动命名插件 |
| 自定义格式 | Orca 插件（新版安装与旧版移除） |

选「自定义格式」可直接选括号、中点、倒序、主题、分类、日期或成果组合。程序负责拼接格式，不用编辑变量。示例不消耗额度。调整样式、标题语言或长度后，已自动管理的会话从下一轮有效问答开始按新偏好评估，不会批量改旧标题。长度针对正文，日期前缀、分类标签和模板分隔符另计。界面语言和标题语言独立；长度、模型来源和界面语言在「更多设置」中。固定模型来源会把两种工具的聊天片段发给同一服务。服务不可用时不调用另一家模型。

## 没有改名怎么办？

1. **用新会话试**：先说「你好」，再发「请帮我检查登录页布局」。仅问候、普通确认、敏感内容或已有手动标题时不改。不会批量接管旧历史。
2. **看对位置**：Orca 标签不等于 CLI 历史。原生聊天与单窗格终端都支持；机器人主聊天、分屏共享标签、远端、无法确认标题归属的会话跳过。插件独立处理时需要完整首轮。打开「更多设置」看最近处理结果。
3. **检查安装**：在 Skill 包目录运行 `node install.mjs status claude` 或 `node install.mjs status codex`。检查区分配置、Orca 联动和 Codex 信任。配置齐全不等于宿主已执行；Claude 的界面可能到下次提交或恢复时才刷新。

## 停用和升级

Orca 关闭总开关。CLI 在安装包目录运行 `node install.mjs uninstall claude` 或 `node install.mjs uninstall codex`，然后重开工具。只移除命名 Hook，保留已有标题、保护记录和 Skill 文件。卸载插件前先停用对应的 Orca 专用 Hook。

升级用新版安装包重跑对应安装命令，传入需要保留的偏好。安装器拒绝覆盖陌生或手动改动过的同名副本。旧版迁移、隐私、并发限制及验证范围见[插件说明](plugin/README.md)和 [Skill 指南](skills/wild-session-renamer/SKILL.md)。

[版本说明与验证范围](CHANGELOG.md) · [反馈问题](https://github.com/wildaxiang/wild-session-renamer/issues) · [MIT 许可证](LICENSE)
