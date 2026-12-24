// 纯格式化逻辑，面板预览、Hook 和插件后台共用，不读取聊天或调用模型。
export const choices = {
  method: { local: '本地规则', smart: '智能概括' },
  provider: { follow: '跟随当前会话（推荐）', claude: 'Claude', codex: 'Codex' },
  language: { auto: '跟随对话语言', zh: '简体中文', 'zh-Hant': '繁體中文', en: 'English', ja: '日本語', ko: '한국어', custom: '自定义语言' },
  template: { object: '对象 · 核心事项（推荐）', natural: '自然概括', action: '动作 + 主题', topic: '极简主题', result: '成果导向', category: '分类标签', date: '日期 + 主题', custom: '自定义' },
  length: { short: '简短（6～12 字）', medium: '适中（10～25 字）', long: '详细（20～36 字）', auto: '不限偏好（最多 36 字）' },
};
export const defaults = { method: 'local', provider: 'follow', language: 'auto', customLanguage: '', template: 'object',
  pattern: '{object} · {summary}', length: 'medium', guidance: '' };
export const variables = { object: '对象', summary: '核心事项', topic: '主题', action: '动作', result: '成果', category: '分类', project: '项目', date: '日期' };
const patterns = { object: defaults.pattern, natural: '{natural}', action: '{task}', topic: '{topic}', result: '{result}', category: '[{category}] {natural}', date: '{date} {natural}' };
const token = /\{([a-z]+)\}/g;
export const limits = { short: [6, 12], medium: [10, 25], long: [20, 36], auto: [4, 36] };
export const privateText = /密码|口令|密钥|验证码|身份证|手机号|隐私|私密|保密|机密|token|secret|password|api[ _-]?key|bearer|sk-[a-z0-9]{8,}|gh[pousr]_|https?:\/\/|[\w.+-]+@[\w.-]+|(?:\/Users\/|\/home\/|\/Volumes\/|~\/|[a-z]:\\)[^\s]+|\d{6,}/iu;

export function validPreference(key, value) {
  if (typeof value !== 'string') return false;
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

export function patternFor(p) { return p.template === 'custom' ? p.pattern : patterns[p.template]; }
export function fieldNames(p) {
  return [...new Set([...patternFor(p).matchAll(token)].map(m => m[1]).filter(k => k !== 'date' && k !== 'project'))];
}
export function dateLabel(now = new Date()) {
  return [now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}
export function formatTitle(p, fields, project = '') {
  const parts = { ...fields, project, date: dateLabel() };
  let missing = false;
  const text = patternFor(p).replace(token, (_, key) => {
    const val = parts[key];
    if (typeof val !== 'string' || !val.trim() || /[\p{C}{}\[\]]/u.test(val)) missing = true;
    return typeof val === 'string' ? val.trim() : '';
  });
  return missing ? null : text.trim();
}

const sample = {
  zh: ['Orca 插件', '安装与迁移', '安装', '会话自动命名', '新版安装与旧版移除', '插件升级', '已安装新版插件', '开发'],
  'zh-Hant': ['Orca 外掛', '安裝與遷移', '安裝', '對話自動命名', '新版安裝與舊版移除', '外掛升級', '已安裝新版外掛', '開發'],
  en: ['Orca', 'Setup', 'Add', 'Title tool', 'Plugin migration', 'Title update', 'Tool added', 'Dev'],
  ja: ['Orca', '移行', '導入', '自動命名', 'プラグインの入れ替え', 'プラグイン更新', '新版を導入済み', '開発'],
  ko: ['Orca', '교체', '설치', '자동 제목', '플러그인 교체', '플러그인 업데이트', '새 버전 설치 완료', '개발'],
};
export function preview(p) {
  if (p.method === 'smart' && p.language === 'custom') return '自定义语言由模型生成，以下仅预览格式：' + patternFor(p);
  const lang = p.method === 'smart' && p.language !== 'auto' ? p.language : 'zh';
  const [name, brief, action, subject, detail, phrase, result, category] = sample[lang];
  const short = p.length === 'short', long = p.length === 'long', english = lang === 'en';
  const fullName = { zh: 'Orca 会话自动命名插件', 'zh-Hant': 'Orca 對話自動命名外掛' };
  const object = short ? 'Orca' : fullName[lang] || (long ? `${name} ${subject}` : name);
  const topic = short ? name : subject;
  const natural = short ? brief : long ? `${name} ${detail}` : `${name} ${phrase}`;
  const task = `${action}${english ? ' ' : ''}${topic}`;
  const data = p.method === 'local'
    ? { object: '登录页布局', summary: '检查', topic: '登录页布局', action: '检查', result: '已检查登录页布局', category: '开发', natural: '检查登录页布局', task: '检查登录页布局' }
    : { object, summary: short ? brief : detail, topic, action, result, category, natural, task };
  const value = formatTitle(p, data, 'Demo');
  return value && [...value].length > limits[p.length][1] ? `${value}（示例超长）` : value;
}
