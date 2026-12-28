# 0.7.0 · 公开预览

第一次只说「你好」也没关系。等聊到正题后，自动为会话生成更好找的标题。安装一次，不需要每轮手动确认。

## 选择下载包

- `wild-session-renamer-0.7.0.zip`：完整源码和 Orca 插件，解压后按 README 操作。
- `wild-session-renamer-skill-0.7.0.zip`：只用 Claude Code 或 Codex 的用户选这个。解压后进入含 `install.mjs` 的目录，运行 `node install.mjs install claude` 或 `node install.mjs install codex`。默认本地提取，不额外调用模型。Codex 需要在 `/hooks` 确认信任。
- `SHA256SUMS.txt`：两个压缩包的校验值。

## 这一版做了什么

- 将安装、检查和停用收进一个入口。已有配置先备份，识别已有命名机制，拒绝覆盖未知同名目录。
- 修复旧 Claude 方案提前退出的问题。接入 Orca 历史联动前检查插件与授权，未就绪不改旧配置；升级 0.6.0 的旧分流可恢复待接入状态。明确停用则停止处理。
- Orca 面板区分仅原生聊天和已启用范围。状态命令检查 Codex 命令是否实际受信任，不把发现了配置当成已经运行。
- 本地提取也能处理先介绍背景、再提出具体任务的请求。支持五种界面语言和固定括号等组合格式。

## 验证和边界

主要验证环境：macOS、Node.js 26、Orca 1.4.324、Claude Code 2.1.358、Codex CLI 0.180.0。Claude 使用真实 CLI、官方 SDK 与隔离的本地模拟模型；Codex 使用真实持久化线程和模拟 Hook 输入。未以真实付费模型衡量标题质量，未将 Codex 未授信的 Hook 算作自动触发成功。其他平台和版本未经完整验证。

只处理能核实身份和标题归属的新会话。机器人 Home、远端、分屏共享标签、已有手动标题及部分截断历史会跳过。历史和标签两次写入不是原子操作。详情见 [Orca 说明](plugin/README.md) 和 [Skill 说明](skills/wild-session-renamer/SKILL.md)。
