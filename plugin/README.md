# 会话标题建议 · Orca 插件

适用于 macOS 上 Orca 1.4.321 起的本机 Git 项目原生 Claude / Codex 聊天。普通文件夹、Bot/Home、远端、终端代理和无法唯一定位的聊天不在支持范围内。

## 安装与卸载

1. 从[仓库根目录](../)操作，不是 `plugin/` 子目录。使用未装 `node_modules` 的干净副本。先查看[插件清单](../orca-plugin.json)、[后台代码](../src/worker.ts)和[面板](../src/panel.tsx)。
2. 运行 `orca plugin inspect . --json`，确认名称和权限，再运行 `orca plugin install "$PWD" --json`。`trusted-worker` 以本机用户的身份运行，可启动本机 CLI；`settings:own` 和 `agent:read` 并不是完整的沙箱限制。
3. 如果返回 `approval_required`，这时尚未安装。仅在信任来源和权限时，使用 Orca 针对该副本给出的审批命令。文件变动后不要复用旧指纹。
4. 在有工作区的窗口打开「会话标题建议」面板。也可运行 `orca plugin list --json` 查出实际插件标识，将 `orca plugin open <插件标识> --panel session-title` 中的占位符换成该标识。
5. 不再需要时，先关掉「启用标题建议」，再从插件管理界面卸载，或使用 `orca plugin uninstall <插件标识>`。不会还原已采用的标题，也不会卸载独立 Skill。开发加载的副本应使用 `orca plugin dev unload <插件标识>`。

## 第一次使用

- **选择目标**：点击「选择本机聊天」才会请求列表。用标题、助手类型和 ID 前缀区分同名聊天。默认最多显示 30 条，也可以展开「手动输入 ID」，粘贴完整的 Orca 会话 UUID。切换已启用的目标时，记得点击「切换到所选聊天」。
- **选择风格**：启用后默认保留动作。打开「只保留主题」会尝试去掉「修复」「检查」等常见动作词；剩余不足 4 字则保留原短语。更改风格会清除旧建议，包括未采用的编辑。
- **生成建议**：点击「生成本地建议」，或等指定聊天回答结束。只提取最新用户请求的首个分句，不会归纳助手回答。没有建议时，请检查聊天是否仍打开、回答是否结束、近期问答是否过长或带有链接等敏感线索。缺少完整问答时会跳过。
- **确认改名**：对照原标题编辑建议，点击「采用标题」。即使原标题是手动设置的，点击采用也会替换它。写前复核身份、设置、原标题、更新时间和历史内容；写后读回同一聊天的标题。若提示结果未知，请先核对 Orca，插件不会自动重试。

## 数据与限制

点选列表时，`agent list` 的结果可能附带其他聊天的最近回复，面板只接收符合条件的标题、助手类型和 ID。生成与采用使用 `agent show/read` 定向查询；最多请求最近 100 条记录（含工具条目），检查其中最近 10 条用户和助手正文。只在本机处理，不打印正文，也不把完整对话写入插件设置。筛查不能识别全部隐私。

取消或关闭能阻止尚未提交的写入，但不能撤回已交给 CLI 的请求。Orca 没有原子条件改名，复核后仍可能发生并发手动改名。不要在两个地方同时修改标题。读回成功只说明 CLI 返回了新标题，不保证当前侧栏、置顶列表或外部标签即时刷新。

## 本地验证

在 macOS 的干净副本根目录按顺序运行。先做打包检查，再装开发依赖，避免 `node_modules` 中的软链接导致 `inspect` 拒绝。已有依赖时可从当前提交用 `git archive HEAD` 导出干净副本，不必删除依赖。

```sh
orca plugin validate . --json
orca plugin inspect . --json
orca plugin check . --json
orca plugin test .
orca plugin types . --json
npm ci --ignore-scripts
npm run typecheck
npm test --prefix skills/wild-session-renamer
```

`plugin test` 包含独立 Skill 测试，最后一条是单独复跑，不重复计数。以上命令无需加载常驻插件。自动化测试使用模拟聊天；做真实写回验收时只使用专门创建的测试聊天。GitHub 直装、升级和市场收录需单独验证。
