export function fmtDuration(sec) {
  if (!sec || sec <= 0) return '--:--';
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}

export function fmtSize(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return n.toFixed(n >= 100 ? 0 : 1) + ' ' + units[i];
}

export function fmtTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export function stripExt(name) {
  return name.replace(/\.[^.]+$/, '');
}

/* 标签自动配色：与服务端同名标签保持一致（同名同色），仅作前端兜底 */
const TAG_PALETTE = [
  '#f43f5e', '#ec4899', '#d946ef', '#a855f7', '#8b5cf6', '#6366f1',
  '#0ea5e9', '#14b8a6', '#22c55e', '#eab308', '#f59e0b', '#f97316',
];
export function hashColor(name = '') {
  let h = 5381;
  for (let i = 0; i < name.length; i++) h = ((h << 5) + h + name.charCodeAt(i)) >>> 0;
  return TAG_PALETTE[h % TAG_PALETTE.length];
}
export function tagColor(tag) {
  return (tag && tag.color) || hashColor(tag?.name || '');
}
