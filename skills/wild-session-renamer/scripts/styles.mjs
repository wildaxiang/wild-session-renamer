// 纯格式化逻辑，面板预览、Hook 和插件后台共用，不读取聊天或调用模型。
export const choices = {
  method: { smart: 'AI 智能命名', local: '本地提取' },
  provider: { follow: '跟随当前会话', claude: 'Claude', codex: 'Codex' },
  language: { auto: '跟随对话语言', zh: '简体中文', 'zh-Hant': '繁體中文', en: 'English', ja: '日本語', ko: '한국어', custom: '其他语言…' },
  template: { object: '结构化', natural: '自然简洁', topic: '极简主题', category: '分类标签', date: '日期记录', format: '自定义格式' },
  length: { short: '简短', medium: '适中', long: '详细' },
};
export const defaults = { method: 'local', provider: 'follow', language: 'auto', customLanguage: '', template: 'object',
  pattern: '{object} · {summary}', length: 'medium', guidance: '', styleText: '', format: 'middle' };
// 旧选项继续解析，不再让新用户学习变量或选择语义相近的样式。
export const legacy = { action: '动作 + 主题', result: '成果导向', custom: '旧版固定格式', free: '旧版自定义' };
export const formats = {
  middle: { label: '对象 · 核心事项', pattern: '{object} · {summary}' },
  bracket: { label: '对象（核心事项）', pattern: '{object}（{summary}）' },
  dash: { label: '核心事项 — 对象', pattern: '{summary} — {object}' },
  simple: { label: '仅主题', pattern: '{topic}' },
  category: { label: '分类 · 对象 · 核心事项', pattern: '{category} · {object} · {summary}' },
  dated: { label: '日期 · 主题', pattern: '{date} · {topic}' },
  outcome: { label: '对象 · 实际成果', pattern: '{object} · {result}' },
};
export const styleName = key => choices.template[key] ?? legacy[key];
export const variables = { object: '对象', summary: '核心事项', topic: '主题', action: '动作', result: '成果', category: '分类', project: '项目', date: '日期' };
const patterns = { object: defaults.pattern, natural: '{natural}', action: '{task}', topic: '{topic}', result: '{result}', category: '[{category}] {natural}', date: '{date} {natural}', free: '{title}' };
const token = /\{([a-z]+)\}/g;
export const limits = { short: [6, 12], medium: [10, 25], long: [20, 36], auto: [4, 36] };
const ranges = {
  zh: limits,
  en: { short: [2, 4], medium: [4, 8], long: [8, 12], auto: [1, 12] },
  ja: { short: [6, 14], medium: [12, 26], long: [20, 36], auto: [4, 36] },
  ko: { short: [5, 14], medium: [10, 24], long: [18, 36], auto: [4, 36] },
};
export function titleLanguage(lang, text = '') {
  if (lang === 'zh' || lang === 'zh-Hant') return 'zh';
  if (['en','ko','ja'].includes(lang)) return lang;
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  if (/\p{Script=Han}/u.test(text)) return 'zh';
  return /\p{Script=Latin}/u.test(text) ? 'en' : 'zh';
}
export function lengthRange(lang, length) { return ranges[titleLanguage(lang)][length]; }
export const sensitiveText = /密码|口令|密钥|验证码|身份证|手机号|隐私|私密|保密|机密|token|secret|password|api[ _-]?key|bearer|sk-[a-z0-9]{8,}|gh[pousr]_|https?:\/\/|[\w.+-]+@[\w.-]+|\d{6,}/iu;
export const localPath = /(?:\/Users\/|\/home\/|\/Volumes\/|~\/|[a-z]:\\)[^\s]+/iu;
export const privateText = new RegExp(`${sensitiveText.source}|${localPath.source}`, 'iu');

export function validPreference(key, value) {
  if (typeof value !== 'string') return false;
  if (key === 'format') return Object.hasOwn(formats, value);
  if (key === 'template' && Object.hasOwn(legacy, value) || key === 'length' && value === 'auto') return true;
  if (key === 'styleText') return value.length <= 400 && !privateText.test(value) && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value.replace(/\r?\n/g, ''));
  if (Object.hasOwn(choices, key)) return Object.hasOwn(choices[key], value);
  if (key === 'customLanguage') return !value || /^[\p{L}\p{M} -]{1,32}$/u.test(value) && !!value.trim();
  if (key === 'guidance') return value.length <= 240 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value) && !privateText.test(value);
  if (key !== 'pattern' || value.length > 100 || privateText.test(value)) return false;
  const names = [...value.matchAll(token)].map(m => m[1]);
  return names.some(k => !['date', 'category', 'project', 'action'].includes(k)) && names.every(k => Object.hasOwn(variables, k)) &&
    !/[\[\]]/u.test(value.replace(/\[[^\[\]]+\]/gu, '')) && !value.trim().startsWith('-') &&
    !/[\p{C}\p{Zl}\p{Zp}<>`=$#{}|\\/@]/u.test(value.replace(token, ''));
}

export function preferences(values) {
  const out = { ...defaults };
  for (const key of Object.keys(defaults)) {
    if (values[key] === undefined) continue;
    if (!validPreference(key, values[key])) throw new Error(`命名选项 ${key} 无效`);
    out[key] = values[key];
  }
  return out;
}

export function patternFor(p) {
  return p.template === 'custom' ? p.pattern : p.template === 'format' ? formats[p.format]?.pattern : patterns[p.template];
}
export function fieldNames(p) {
  return [...new Set([...patternFor(p).matchAll(token)].map(m => m[1]).filter(k => k !== 'date' && k !== 'project'))];
}
export function dateLabel(now = new Date()) {
  return [now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}
export function formatTitle(p, fields, project = '') {
  if (p.template === 'free') return typeof fields.title === 'string' ? fields.title.trim() : null;
  const parts = { ...fields, project, date: dateLabel() };
  let missing = false;
  const text = patternFor(p).replace(token, (_, key) => {
    const val = parts[key];
    if (typeof val !== 'string' || !val.trim() || /[\p{C}{}\[\]]/u.test(val)) missing = true;
    return typeof val === 'string' ? val.trim() : '';
  });
  return missing ? null : text.trim();
}

// 单条虚构样例。未指定标题语言时仅示例跟随界面，真实命名仍跟随对话。
const samples = {
  zh: ['Orca 插件', '升级', '新版安装与旧版移除', '升级 Orca 自动命名插件', '开发', 'Orca 会话自动命名插件', 'Orca 自动命名插件', '升级 Orca', '升级 Orca 命名插件并迁移原有配置'],
  'zh-Hant': ['Orca 外掛', '升級', '新版安裝與舊版移除', '升級 Orca 自動命名外掛', '開發', 'Orca 對話自動命名外掛', 'Orca 自動命名外掛', '升級 Orca', '升級 Orca 命名外掛並遷移原有設定'],
  en: ['Orca', 'Upgrade', 'Plugin migration', 'Upgrade the Orca title plugin', 'Dev', 'Orca title plugin', 'Orca title plugin', 'Update Orca', 'Upgrade the Orca plugin and migrate existing settings'],
  ja: ['Orca', '移行', 'プラグインの入れ替え', 'Orca プラグインを更新', '開発', 'Orca 自動命名プラグイン', 'Orca 命名プラグイン', 'Orca 更新', 'Orca プラグインの更新と設定の移行'],
  ko: ['Orca', '교체', '플러그인 교체', 'Orca 플러그인 업데이트', '개발', 'Orca 자동 제목 플러그인', 'Orca 제목 플러그인', 'Orca 업데이트', 'Orca 플러그인 업데이트 및 기존 설정 이전'],
};
export function preview(p, locale = 'zh') {
  if (p.template === 'free') return '';
  // 本地提取不翻译。界面语言切换不能让示例暗示它会生成日文或韩文标题。
  const lang = p.method === 'local' ? 'zh' : samples[p.language] ? p.language : locale;
  const [name, action, summary, phrase, category, full, subject, brief, detail] = samples[lang] || samples.en;
  const short = p.length === 'short', long = p.length === 'long' || p.length === 'auto';
  const object = long ? full : name;
  const natural = short ? p.template === 'date' ? 'Orca' : brief : long ? detail : phrase;
  const fields = { object, summary: short || p.method === 'local' ? action : summary, topic: short ? name : long ? full : subject,
    action, category, natural, task: natural, result: short ? action : summary };
  return formatTitle(p, fields, 'Demo') || natural;
}
