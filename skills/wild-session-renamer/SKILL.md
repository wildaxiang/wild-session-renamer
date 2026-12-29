---
name: wild-session-renamer
description: 安装、调整、检查或停用 Claude Code 和 Codex 的自动命名，或同步 Orca 终端标签和 CLI 历史；也可按需给当前会话拟题。不要每轮调用。
---

# 会话自动命名

询问使用方式时先解释，不改配置。明确要求安装本 Skill 时，默认目标是为当前工具开启自动命名，不要只复制文件，也不要求用户再说一次「开启」。若仅要求下载或查看，则不注册 Hook。用户用自己的语言提出需求即可，不要求写 JSON。Skill 负责一次配置，不需要每次采纳或反复执行命令。

## 安装

先区分当前入口。仅安装用户要求的宿主，不自动给所有工具安装。不要猜测最近会话，不批量修改历史，不向交互输入框代打命令。

- 仅使用 Orca 原生聊天或标签：用 Orca 插件。核对来源和权限，让用户亲自批准受信任的代码。升级会让已开启的自动命名应用到本机普通文件夹与单窗格终端；AI 模式需事先告知新增场景也会发送问答片段。不要同时给原生聊天装命名 Hook。
- 独立 Claude Code 或 Codex：不需要 Orca。对应参数为 `claude` 或 `codex`。独立安装检测到已连接的 Orca 面板后，Orca 内跟随插件偏好。
- 只需要同步 Orca 终端的 CLI 历史与标签：插件面板开启自动命名后，为对应宿主运行 `install claude orca` 或 `install codex orca`，不接管独立终端。

先说明用户级配置范围；已有明确授权就继续，否则先确认。Claude 使用 `~/.claude/settings.json`（或 `CLAUDE_CONFIG_DIR`）及其 `skills/wild-session-renamer`，需要 npm 安装锁定版本的 SDK。Codex 使用 `~/.codex/hooks.json`（或 `CODEX_HOME`）和 `~/.agents/skills/wild-session-renamer`。需要 Node.js 22+。先核对仓库来源和安装脚本，勿在源码目录中直接安装依赖。

从 https://github.com/wildaxiang/wild-session-renamer 获取源码。已有干净副本就复用，否则克隆到新的临时目录，不覆盖同名目录。进入仓库的 `skills/wild-session-renamer` 目录，确认有本文件和 `install.mjs`。不要预先复制到用户的技能目录。

先设置 `skill`，再按当前工具只选一条安装命令：

```sh
skill="$PWD"
node "$skill/install.mjs" claude
node "$skill/install.mjs" codex
```

首次默认本地提取、自动语言、结构化、适中长度，不额外请求模型。安装器准备独立副本，检查命名冲突，修改已有配置前创建私有 `.bak` 备份。提示目录冲突、文件损坏、权限或依赖错误时停下，不强制覆盖或删除。备份可能含隐私，不上传、不进仓库。

安装后自动执行下方 `status` 检查并报告配置结果，提示用户重新打开宿主。Codex 由用户在 `/hooks` 核对并信任 `SessionStart`、`UserPromptSubmit` 和 `Stop`，不要代为授信。命令变更后可能需要重新信任。安装成功不等于实际改名成功。

## 共享命名偏好

用户要求「独立终端跟随 Orca」「共享命名偏好」时，先用 `status` 确认已启用独立模式，再用新版安装器 `node "$skill/install.mjs" share claude` 或 `share codex`；取消用 `unshare`。只处理指定宿主，不改面板，不把仅 Orca 或停用状态擅自切为全局。切换后检查 `status`、重开工具，提醒 Codex 用户核对信任。后续面板调整下一轮生效，不改 Hook。

共享读取面板最近保存的偏好。面板关闭或无记录时使用原独立配置（包括已授权的 AI）；记录损坏或不兼容时仅本地提取。独立端未授权 AI 或实际模型来源不同，只使用本地样式。不要因为共享就授予 AI 权限。调整共享模式的独立备用偏好时，在完整 JSON 参数前加 `shared:`，作为单个参数传入；普通显式安装参数会切回独立配置。无参数升级保留共享状态。

## 调整与核验

- `node "$skill/install.mjs" status claude` 或 `status codex`。检查配置、Orca 联动与适用的 Codex 信任；如果只有配置证据，不声称宿主已执行。不要显示配置原文、凭据或聊天正文。
- 让用户给出喜欢的标题即可。默认结构化；「对象（操作）」选固定括号格式，不用模型猜分隔符。`preview` 不读聊天、不调用模型。例如：

```sh
node "$skill/scripts/setup.mjs" preview codex '{"method":"smart","language":"zh","template":"format","format":"bracket"}'
```

- AI 模式会将原标题、可见目标、命名要求及最近最多五轮问答的原文片段发送到本机对应 CLI 配置的模型，可能外发、产生用量。固定来源会跨工具发送。必须先说明并获得明确同意。模型不可用只回退本地，不调用另一服务。敏感筛查不保证识别全部隐私。
- 无选项升级保留现有偏好和范围；已安装但没有命名 Hook 时保持停用。明确要求重新开启或重置独立模式时运行 `node "$skill/install.mjs" install claude '{}'`（Codex 换为 `codex`）。指定偏好时传入所有要保留的选项，未指定的字段恢复默认。如果当前是 `orca` 专用联动，不改装成独立模式，在 Orca 面板调整即可。参数使用可靠的数组方式传递，不把用户文字拼成 Shell 代码。

| 字段 | 取值 |
| --- | --- |
| `method` | `local` 本地提取，`smart` AI 智能命名（同意后才用） |
| `provider` | `follow` 跟随当前工具、`claude`、`codex` |
| `language` | `auto`、`zh`、`zh-Hant`、`en`、`ja`、`ko`、`custom`（另填 `customLanguage`） |
| `template` | `object` 结构化、`natural` 自然简洁、`topic` 极简、`category` 分类、`date` 日期、`format` 自定义固定格式 |
| `format` | `middle` 中点、`bracket` 括号、`dash` 倒序、`simple` 仅主题、`category` 分类、`dated` 日期、`outcome` 成果 |
| `length` | `short` 简短、`medium` 适中、`long` 详细；按正文语言调整，日期、分类和分隔符另计，不截词、不二次调用 |

检验时新建专用测试聊天：「你好」保留 →「请帮我检查登录页布局」本地提取为「登录页布局 · 检查」→「继续」不改 → 手动改名后不再干预。分别核对原生历史、标签；不要在日常聊天中代做改名测试。

## 升级与停用

- 从同一仓库获取新版源码，在新版 Skill 目录重新运行对应安装命令。已识别的旧副本会另行保留。旧首轮 Hook 须先核对并卸载，旧版自由输入和变量格式仅兼容，不作为新用户入口。
- 仅在用户明确同意、确认备份且原脚本命令精确匹配时，才使用 `node "$skill/install.mjs" install claude orca --route-legacy` 分流。旧 Claude 个人脚本在 Orca 外继续运行。0.6.0 迁移空档可原地修复；首次联动前保留旧方案，已明确停用后不重新唤醒旧方案。
- 运行 `node "$skill/install.mjs" uninstall claude` 或 `uninstall codex` 并重开宿主。会还原识别出的旧分流命令，保留无关配置、原有标题及手动保护状态。0.6.0 的手工安装副本可使用其 `scripts/setup.mjs` 停用。不要删除未经确认的文件。

## 只要当前标题

只要求拟题时，按实际主线给一个简短、便于检索的标题，不安装、不另调模型、不写回。手动命名优先。只有明确授权且宿主允许时才用官方方式改当前会话，无法核验会话身份或已有其他机制时停止；不直接编辑历史文件。
