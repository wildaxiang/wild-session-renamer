import { constants, accessSync } from 'node:fs';
import { join, isAbsolute, delimiter } from 'node:path';
import { homedir } from 'node:os';

// 桌面应用不一定加载交互式 Shell 的 PATH。只从绝对目录解析，不从项目目录启动同名程序。
export function executable(name) {
  const dirs = [...(process.env.PATH || '').split(delimiter), join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  if (name === 'orca' && process.platform === 'darwin') dirs.push('/Applications/Orca.app/Contents/Resources/bin');
  for (const dir of dirs) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, name);
    try { accessSync(file, constants.X_OK); return file; } catch { /* 检查下一个目录 */ }
  }
  throw new Error('未找到可执行程序');
}
