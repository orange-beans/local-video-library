/**
 * API 客户端。VITE_DEMO=1 构建时启用演示模式（内存模拟数据，用于界面预览）。
 */
import { hashColor } from './format';

export const DEMO = import.meta.env.VITE_DEMO === '1';

/* ---------------- 演示数据 ---------------- */
const DEMO_TITLES = [
  '冰岛环岛自驾纪录片', '周杰伦 2024 演唱会全程', 'Python 入门到放弃 第1讲',
  '京都红叶狩 4K 延时摄影', '厨房毁灭者：红烧肉实验', '诺兰电影配乐合集',
  '健身环大冒险 第30天', '赛博朋克2077 实况录像', '猫咖探店 vlog.12',
  '大疆无人机 川西航拍', '三体广播剧 第一季', '手工耿发明合集',
  '巴黎奥运会开幕式回放', '深夜食堂 治愈向剪辑', 'switch 游戏开箱',
  '环球影城 万圣节夜场', '极简主义房间改造', '海钓金枪鱼全记录',
];
const DEMO_DIRS = ['D:\\Videos\\纪录片', 'D:\\Videos\\纪录片', 'E:\\教程\\Python',
  'D:\\Videos\\旅行', 'D:\\Videos\\美食', 'D:\\Videos\\音乐',
  'E:\\游戏', 'E:\\游戏', 'D:\\Videos\\vlog',
  'D:\\Videos\\旅行', 'E:\\有声书', 'D:\\Videos\\搞笑',
  'D:\\Videos\\体育', 'D:\\Videos\\影视', 'E:\\游戏',
  'D:\\Videos\\vlog', 'D:\\Videos\\vlog', 'D:\\Videos\\旅行'];
const demoState = (() => {
  const tags = ['纪录片', '音乐', '教程', '旅行', '美食', '游戏', 'vlog', '4K', '治愈', '搞笑']
    .map((n, i) => ({ id: i + 1, name: n, color: hashColor(n) }));
  const videos = DEMO_TITLES.map((t, i) => {
    const dur = 180 + ((i * 613) % 3600);
    return {
      id: i + 1,
      filename: t + '.mp4',
      path: DEMO_DIRS[i] + '\\' + t + '.mp4',
      dir: DEMO_DIRS[i],
      ext: 'mp4',
      size: 300_000_000 + i * 87_654_321,
      duration: dur,
      width: 1920, height: 1080,
      added_at: Date.now() - i * 86_400_000 * 2.3,
      favorite: i % 5 === 0 ? 1 : 0,
      note: '',
      missing: 0,
      playable: 'direct',
      has_transcoded: false,
      tags: [tags[i % tags.length], tags[(i + 3) % tags.length]],
      prog_position: i % 4 === 0 ? dur * 0.3 : 0,
      prog_duration: dur,
    };
  });
  return {
    videos, tags, history: [],
    playlists: [{ id: 1, name: '周末看单', created_at: Date.now(), items: [2, 4, 6, 10] }],
    dlId: 100,
    extractSites: [
      { id: 1, name: 'TypeA（user-N.htm 翻页）', hosts: 'aaa.tv', page_style: 'path', page_param: 'page', first_path: '/user.htm', paged_path: '/user-{n}.htm', author_param: 'author', link_pattern: "href=[\"'](video-\\d+\\.htm)[\"']", delay_ms: 800, max_pages: 100, enabled: 1, created_at: Date.now() },
      { id: 2, name: '通用兜底（自动识别，任意站点）', hosts: '*', page_style: 'auto', page_param: 'page', first_path: '', paged_path: '', author_param: 'author', link_pattern: "href=[\"'](video-[\\w-]+\\.htm)[\"']\nhref=[\"'](/video/view/[\\w-]+)[\"']", delay_ms: 0, max_pages: 100, enabled: 1, created_at: Date.now() },
    ],
    downloads: [
      { id: 3, url: 'https://example-site.com/watch?v=abc123', title: '【纪录片】蓝色星球 第3集', status: 'done', percent: 100, speed: '', error: '', file_path: 'D:\\Videos\\downloads\\蓝色星球 [abc123].mp4', video_id: 4, file_exists: true, dups: [{ id: 7, filename: '蓝色星球E03.mp4', path: 'E:\\电影\\蓝色星球E03.mp4' }], created_at: Date.now() - 3600000, updated_at: Date.now() - 3000000 },
      { id: 2, url: 'https://example-site.com/watch?v=def456', title: '烹饪教程：家常红烧肉', status: 'running', percent: 46.5, speed: '2.30MiB/s', error: '', file_path: '', video_id: 0, dups: [], created_at: Date.now() - 600000, updated_at: Date.now() - 5000 },
      { id: 1, url: 'https://example-site.com/watch?v=ghi789', title: '', status: 'failed', percent: 12, speed: '', error: 'HTTP Error 403: Forbidden（可能需要登录，试试勾选 Firefox 登录状态）', file_path: '', video_id: 0, dups: [], created_at: Date.now() - 900000, updated_at: Date.now() - 590000 },
    ],
  };
})();

const thumbCache = new Map();
export function demoThumb(v) {
  if (thumbCache.has(v.id)) return thumbCache.get(v.id);
  const c = document.createElement('canvas');
  c.width = 480; c.height = 270;
  const ctx = c.getContext('2d');
  const hue = (v.id * 47) % 360;
  const g = ctx.createLinearGradient(0, 0, 480, 270);
  g.addColorStop(0, `hsl(${hue}, 55%, 32%)`);
  g.addColorStop(1, `hsl(${(hue + 60) % 360}, 60%, 18%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 480, 270);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  for (let i = 0; i < 5; i++) ctx.fillRect(40 + i * 90, 200 - ((v.id * 37 + i * 53) % 120), 40, 120);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.moveTo(222, 115); ctx.lineTo(222, 155); ctx.lineTo(262, 135);
  ctx.fill();
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText((v.filename || '').replace('.mp4', ''), 24, 248, 432);
  const url = c.toDataURL('image/jpeg', 0.8);
  thumbCache.set(v.id, url);
  return url;
}

function delay(x) { return new Promise(r => setTimeout(() => r(x), 120)); }

const demoApi = {
  demo: true,
  getVideos: ({ q, tag, dir, favorite, sort, order, page = 1, pageSize = 60 }) => {
    let items = [...demoState.videos];
    if (q) items = items.filter(v => v.filename.includes(q) || v.tags.some(t => t.name.includes(q)));
    if (tag) items = items.filter(v => v.tags.some(t => t.name === tag));
    if (dir) items = items.filter(v => v.dir === dir);
    if (favorite) items = items.filter(v => v.favorite);
    const key = { added_at: 'added_at', size: 'size', duration: 'duration', filename: 'filename' }[sort] || 'added_at';
    items.sort((a, b) => (order === 'asc' ? 1 : -1) * (a[key] > b[key] ? 1 : -1));
    return delay({ total: items.length, page, pageSize, items });
  },
  getVideo: id => delay({
    ...demoState.videos.find(v => v.id === +id),
    progress: { position: 120, duration: 600 },
    // 演示：id 为偶数的视频假装是下载入库的，带原始链接
    ...(+id % 2 === 0 ? { download_url: 'https://example-site.com/watch?v=abc123' } : {}),
  }),
  // 演示：按文件夹浏览（仅库内视频）
  browseFolder: ({ path: dir = '', sort = 'filename', order = 'asc', page = 1, pageSize = 60 } = {}) => {
    const norm = p => String(p).replace(/[\\/]+$/, '');
    const roots = [
      { id: 1, path: 'D:\\Videos', video_count: demoState.videos.filter(v => v.dir.startsWith('D:\\Videos')).length, added_at: Date.now() },
      { id: 2, path: 'E:', video_count: demoState.videos.filter(v => v.dir.startsWith('E:')).length, added_at: Date.now() },
    ];
    if (!dir) return delay({ roots, root: '', path: '', crumbs: [], dirs: [], total: 0, page: 1, pageSize, items: [] });
    const base = norm(dir).toLowerCase().replace(/\//g, '\\');
    const key = p => norm(p).toLowerCase().replace(/\//g, '\\');
    const inTree = demoState.videos.filter(v => key(v.dir) === base || key(v.dir).startsWith(base + '\\'));
    const own = inTree.filter(v => key(v.dir) === base);
    const childMap = new Map();
    for (const v of inTree) {
      const rel = key(v.dir).slice(base.length).replace(/^\\/, '');
      if (!rel) continue;
      const name = rel.split('\\')[0];
      childMap.set(name, (childMap.get(name) || 0) + 1);
    }
    const dirs = [...childMap.entries()]
      .map(([name, count]) => ({ name, path: norm(dir) + '\\' + name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    const sortKey = { added_at: 'added_at', mtime: 'added_at', size: 'size', duration: 'duration', filename: 'filename' }[sort] || 'filename';
    const items = [...own].sort((a, b) => (order === 'asc' ? 1 : -1) * (a[sortKey] > b[sortKey] ? 1 : -1));
    return delay({
      roots, root: '', path: dir,
      crumbs: [{ name: norm(dir).split(/[\\/]/).filter(Boolean).pop() || dir, path: dir }],
      dirs, total: items.length, page, pageSize, items,
    });
  },
  // 演示数据没有真实重复，仅返回自身
  getVideoDuplicates: id => {
    const v = demoState.videos.find(v => v.id === +id);
    return delay(v ? { size: v.size, duration: v.duration, items: [v] } : { items: [] });
  },
  getRelated: id => {
    const cur = demoState.videos.find(v => v.id === +id);
    const myTags = new Set(cur.tags.map(t => t.id));
    const scored = demoState.videos
      .filter(v => v.id !== +id)
      .map(v => ({ v, s: (v.dir === cur.dir ? 5 : 0) + v.tags.filter(t => myTags.has(t.id)).length * 3 }))
      .filter(e => e.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40);
    for (let i = scored.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [scored[i], scored[j]] = [scored[j], scored[i]];
    }
    return delay(scored.slice(0, 40).map(e => e.v));
  },
  getContinueWatching: () => delay(demoState.videos.filter(v => v.prog_duration > 0 && v.prog_position / v.prog_duration > 0.02 && v.prog_position / v.prog_duration < 0.95).slice(0, 12)),
  getVersion: () => delay({ version: '2.10.3' }),
  getStats: () => delay({
    count: demoState.videos.length,
    size: demoState.videos.reduce((s, v) => s + v.size, 0),
    duration: demoState.videos.reduce((s, v) => s + v.duration, 0),
    missing: 0,
    favorites: demoState.videos.filter(v => v.favorite).length,
    tags: demoState.tags.length,
  }),
  getRandom: () => delay({ id: demoState.videos[Math.floor(Math.random() * demoState.videos.length)].id }),
  patchVideo: (id, body) => {
    const v = demoState.videos.find(v => v.id === +id);
    if (v && body.favorite !== undefined) v.favorite = body.favorite ? 1 : 0;
    if (v && body.note !== undefined) v.note = body.note;
    return delay({ ok: true });
  },
  addTag: (id, name) => {
    const v = demoState.videos.find(v => v.id === +id);
    let tag = demoState.tags.find(t => t.name === name);
    if (!tag) { tag = { id: Date.now(), name, color: hashColor(name) }; demoState.tags.push(tag); }
    const existed = !!v && v.tags.some(t => t.id === tag.id);
    if (v && !existed) v.tags.push(tag);
    return delay({ ok: true, tag, existed });
  },
  removeTag: (id, tagId) => {
    const v = demoState.videos.find(v => v.id === +id);
    if (v) v.tags = v.tags.filter(t => t.id !== +tagId);
    return delay({ ok: true });
  },
  getTags: () => delay(demoState.tags.map(t => ({ ...t, video_count: demoState.videos.filter(v => v.tags.some(x => x.id === t.id)).length }))),
  createTag: (name, color) => {
    const existed = demoState.tags.find(t => t.name.toLowerCase() === String(name).toLowerCase());
    if (existed) return delay({ ok: true, tag: existed, existed: true });
    const tag = { id: Date.now(), name, color: color || hashColor(name) };
    demoState.tags.push(tag);
    return delay({ ok: true, tag, existed: false });
  },
  renameTag: (id, name) => {
    const t = demoState.tags.find(t => t.id === +id);
    if (t) { t.name = name; demoState.videos.forEach(v => v.tags.forEach(x => { if (x.id === +id) x.name = name; })); }
    return delay({ ok: true });
  },
  mergeTag: (id, intoId) => {
    const from = demoState.tags.find(t => t.id === +id);
    const into = demoState.tags.find(t => t.id === +intoId);
    if (!from || !into) return Promise.reject(new Error('标签不存在'));
    demoState.videos.forEach(v => {
      if (v.tags.some(t => t.id === +intoId)) v.tags = v.tags.filter(t => t.id !== +id);
      else v.tags = v.tags.map(t => (t.id === +id ? into : t));
    });
    demoState.tags = demoState.tags.filter(t => t.id !== +id);
    return delay({ ok: true, tag: into, removed: from.name });
  },
  deleteTag: id => {
    demoState.tags = demoState.tags.filter(t => t.id !== +id);
    demoState.videos.forEach(v => { v.tags = v.tags.filter(t => t.id !== +id); });
    return delay({ ok: true });
  },
  transcodeStart: () => delay({ ok: true, mode: 'transcode' }),
  transcodeStatus: () => delay({ running: false, percent: 100, done: true }),
  revealInFolder: () => delay({ ok: true }),
  openExternal: () => delay({ ok: true }),
  shutdownSystem: () => delay({ ok: true, seconds: 10 }),
  cancelShutdown: () => delay({ ok: true }),
  getFolders: () => delay([{ id: 1, path: 'D:\\Videos', video_count: 10, added_at: Date.now() }, { id: 2, path: 'E:\\', video_count: 8, added_at: Date.now() }]),
  addFolder: () => delay({ ok: true }),
  removeFolder: () => delay({ ok: true }),
  scan: () => delay({ ok: true }),
  scanStatus: () => delay({ running: false, phase: 'done', total: 18, processed: 18, added: 18, updated: 0, missing: 0 }),
  purgeMissing: () => delay({ ok: true, removed: 0 }),
  getDuplicates: () => delay({ groups: [], groupCount: 0, fileCount: 0, wasted: 0 }),
  deleteVideos: () => delay({ ok: true, deleted: [], failed: [] }),
  getTranscodeCache: () => delay({ bytes: 0, max: 30 * 1024 ** 3, count: 0 }),
  clearTranscodeCache: () => delay({ ok: true, removed: 0 }),
  getDownloads: () => {
    // 演示模式：让进行中的任务缓慢推进
    for (const t of demoState.downloads) {
      if (t.status === 'running') {
        t.percent = Math.min(100, t.percent + Math.random() * 3);
        if (t.percent >= 100) { t.status = 'done'; t.percent = 100; t.speed = ''; t.file_exists = true; }
      }
    }
    return delay({
      engine: 'ok', engineMsg: '', running: 1,
      settings: { max_concurrent: 3, cookies: '', dir: 'D:\\Videos\\downloads', author_subdir: true },
      tasks: demoState.downloads,
    });
  },
  addDownloads: (urls, author) => {
    const now = Date.now();
    let added = 0;
    for (const u of urls) {
      if (demoState.downloads.some(t => t.url === u)) continue;
      demoState.downloads.unshift({ id: demoState.dlId++, url: u, title: '', status: 'pending', percent: 0, speed: '', error: '', file_path: '', video_id: 0, dups: [], created_at: now, updated_at: now });
      added++;
    }
    return delay({ ok: true, added, dup: urls.length - added });
  },
  saveDownloadSettings: () => delay({ ok: true }),
  retryDownload: id => {
    const t = demoState.downloads.find(t => t.id === Number(id));
    if (t) { t.status = 'pending'; t.percent = 0; t.error = ''; }
    return delay({ ok: true });
  },
  retryFailedDownloads: () => {
    let n = 0;
    for (const t of demoState.downloads) if (t.status === 'failed') { t.status = 'pending'; t.percent = 0; t.error = ''; n++; }
    return delay({ ok: true, count: n });
  },
  cancelDownload: id => {
    const t = demoState.downloads.find(t => t.id === Number(id));
    if (t && (t.status === 'running' || t.status === 'pending')) t.status = 'canceled';
    return delay({ ok: true });
  },
  deleteDownload: id => {
    demoState.downloads = demoState.downloads.filter(t => t.id !== Number(id));
    return delay({ ok: true });
  },
  clearFinishedDownloads: () => {
    const before = demoState.downloads.length;
    demoState.downloads = demoState.downloads.filter(t => !['done', 'failed', 'canceled'].includes(t.status));
    return delay({ ok: true, count: before - demoState.downloads.length });
  },
  startExtract: (url) => {
    // 演示模式：模拟逐页抓取出 14 个链接
    const id = 1;
    const base = url.replace(/\/$/, '');
    demoState.extract = { id, url, author: (url.match(/[?&]author=([^&#]+)/) || url.match(/\/author\/([^/?#]+)/) || [])[1] || '', status: 'running', pages: 0, links: [], log: ['开始抓取第 1 页…'], error: '' };
    let page = 0;
    const timer = setInterval(() => {
      page++;
      const fresh = [];
      for (let i = 0; i < 5 && demoState.extract.links.length < 14; i++) {
        const n = demoState.extract.links.length + 1;
        fresh.push(`${base}/video-${639600 + n}.htm`);
      }
      demoState.extract.pages = page;
      demoState.extract.links.push(...fresh);
      demoState.extract.log.push(`第 ${page} 页：新增 ${fresh.length} 个链接`);
      if (page >= 3) {
        demoState.extract.status = 'done';
        demoState.extract.log.push('连续 2 页无新链接，自动停止');
        clearInterval(timer);
      }
    }, 700);
    return delay({ ok: true, id });
  },
  getExtract: () => delay(demoState.extract || { status: 'error', error: '提取任务不存在' }),
  getExtractSettings: () => delay({ delay_ms: 800, proxy: '', headless: false, browser: true }),
  saveExtractSettings: () => delay({ ok: true }),
  getExtractSites: () => delay(demoState.extractSites),
  createExtractSite: body => {
    const site = { id: Date.now(), enabled: 1, delay_ms: 0, max_pages: 100, created_at: Date.now(), ...body };
    demoState.extractSites.push(site);
    return delay({ ok: true, site });
  },
  updateExtractSite: (id, body) => {
    const i = demoState.extractSites.findIndex(x => x.id === Number(id));
    if (i >= 0) demoState.extractSites[i] = { ...demoState.extractSites[i], ...body };
    return delay({ ok: true, site: demoState.extractSites[i] });
  },
  deleteExtractSite: id => {
    demoState.extractSites = demoState.extractSites.filter(x => x.id !== Number(id));
    return delay({ ok: true });
  },
  stopExtract: () => { if (demoState.extract) demoState.extract.status = 'stopped'; return delay({ ok: true }); },
  removeExtract: () => { demoState.extract = null; return delay({ ok: true }); },
  saveProgress: () => delay({ ok: true }),
  getHistory: () => {
    if (!demoState.historyInited) {
      demoState.historyInited = true;
      demoState.history = demoState.videos.slice(0, 6).map(v => ({ ...v, history_id: v.id, watched_at: Date.now() - v.id * 3600_000 }));
    }
    return delay(demoState.history.slice());
  },
  deleteHistory: id => { demoState.history = demoState.history.filter(h => h.history_id !== id); return delay({ ok: true }); },
  clearHistory: () => { demoState.history = []; return delay({ ok: true }); },

  /* 收藏夹（演示内存实现） */
  getPlaylists: () => delay(demoState.playlists.map(p => ({
    ...p, video_count: p.items.length, cover_id: p.items[0] ?? null,
  }))),
  createPlaylist: name => {
    const id = Math.max(0, ...demoState.playlists.map(p => p.id)) + 1;
    demoState.playlists.unshift({ id, name, created_at: Date.now(), items: [] });
    return delay({ ok: true, id, name });
  },
  renamePlaylist: (id, name) => { const p = demoState.playlists.find(p => p.id === Number(id)); if (p) p.name = name; return delay({ ok: true }); },
  deletePlaylist: id => { demoState.playlists = demoState.playlists.filter(p => p.id !== Number(id)); return delay({ ok: true }); },
  getPlaylist: id => {
    const p = demoState.playlists.find(p => p.id === Number(id));
    if (!p) return Promise.reject(new Error('收藏夹不存在'));
    const items = p.items.map(vid => demoState.videos.find(v => v.id === vid)).filter(Boolean);
    return delay({ ...p, items });
  },
  getVideoPlaylists: videoId => delay(demoState.playlists.filter(p => p.items.includes(Number(videoId))).map(p => p.id)),
  getVideoPlaylistsFull: videoId => delay(demoState.playlists
    .filter(p => p.items.includes(Number(videoId)))
    .map(p => ({ ...p, video_count: p.items.length, cover_id: p.items[0] || 0 }))),
  playlistAddVideo: (id, videoId) => {
    const p = demoState.playlists.find(p => p.id === Number(id));
    videoId = Number(videoId);
    if (p && !p.items.includes(videoId)) p.items.push(videoId);
    return delay({ ok: true });
  },
  playlistRemoveVideo: (id, videoId) => {
    const p = demoState.playlists.find(p => p.id === Number(id));
    if (p) p.items = p.items.filter(v => v !== Number(videoId));
    return delay({ ok: true });
  },
  playlistSetOrder: (id, videoIds) => {
    const p = demoState.playlists.find(p => p.id === Number(id));
    if (p) p.items = videoIds.map(Number);
    return delay({ ok: true });
  },
  thumbUrl: v => demoThumb(v),
  streamUrl: () => '',
  rawFileUrl: () => '',
};

/* ---------------- 真实 API ---------------- */
const req = async (url, opts = {}) => {
  const r = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  return r.json();
};

const realApi = {
  demo: false,
  getVideos: p => req('/api/videos?' + new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== ''))),
  browseFolder: p => req('/api/browse?' + new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== ''))),
  getVideo: id => req(`/api/videos/${id}`),
  getVideoDuplicates: id => req(`/api/videos/${id}/duplicates`),
  getRelated: id => req(`/api/videos/${id}/related`),
  getContinueWatching: () => req('/api/continue-watching'),
  getStats: () => req('/api/stats'),
  getVersion: () => req('/api/version'),
  getRandom: () => req('/api/random'),
  patchVideo: (id, body) => req(`/api/videos/${id}`, { method: 'PATCH', body }),
  addTag: (id, name) => req(`/api/videos/${id}/tags`, { method: 'POST', body: { name } }),
  removeTag: (id, tagId) => req(`/api/videos/${id}/tags/${tagId}`, { method: 'DELETE' }),
  getTags: () => req('/api/tags'),
  createTag: (name, color) => req('/api/tags', { method: 'POST', body: { name, color } }),
  renameTag: (id, name) => req(`/api/tags/${id}`, { method: 'PATCH', body: { name } }),
  mergeTag: (id, intoId) => req(`/api/tags/${id}/merge`, { method: 'POST', body: { into: intoId } }),
  deleteTag: id => req(`/api/tags/${id}`, { method: 'DELETE' }),
  transcodeStart: (id, cfr) => req(`/api/videos/${id}/transcode`, { method: 'POST', body: cfr ? { cfr: true } : undefined }),
  transcodeStatus: id => req(`/api/videos/${id}/transcode/status`),
  revealInFolder: id => req(`/api/videos/${id}/reveal`, { method: 'POST' }),
  openExternal: id => req(`/api/videos/${id}/open-external`, { method: 'POST' }),
  shutdownSystem: () => req('/api/system/shutdown', { method: 'POST' }),
  cancelShutdown: () => req('/api/system/shutdown-cancel', { method: 'POST' }),
  getFolders: () => req('/api/folders'),
  addFolder: path => req('/api/folders', { method: 'POST', body: { path } }),
  removeFolder: id => req(`/api/folders/${id}`, { method: 'DELETE' }),
  scan: () => req('/api/scan', { method: 'POST' }),
  scanStatus: () => req('/api/scan/status'),
  purgeMissing: () => req('/api/videos/purge-missing', { method: 'POST' }),
  getDuplicates: () => req('/api/duplicates'),
  deleteVideos: ids => req('/api/videos/delete', { method: 'POST', body: { ids } }),
  getTranscodeCache: () => req('/api/transcode-cache'),
  clearTranscodeCache: () => req('/api/transcode-cache', { method: 'DELETE' }),
  getDownloads: () => req('/api/downloads'),
  addDownloads: (urls, author) => req('/api/downloads', { method: 'POST', body: { urls, author } }),
  saveDownloadSettings: body => req('/api/downloads/settings', { method: 'POST', body }),
  retryDownload: id => req(`/api/downloads/${id}/retry`, { method: 'POST' }),
  retryFailedDownloads: () => req('/api/downloads/retry-failed', { method: 'POST' }),
  cancelDownload: id => req(`/api/downloads/${id}/cancel`, { method: 'POST' }),
  deleteDownload: id => req(`/api/downloads/${id}`, { method: 'DELETE' }),
  clearFinishedDownloads: () => req('/api/downloads/clear-finished', { method: 'POST' }),
  startExtract: (url, cookie, proxy) => req('/api/extract', { method: 'POST', body: { url, cookie, proxy } }),
  getExtractSettings: () => req('/api/extract/settings'),
  saveExtractSettings: body => req('/api/extract/settings', { method: 'POST', body }),
  getExtractSites: () => req('/api/extract/sites'),
  createExtractSite: body => req('/api/extract/sites', { method: 'POST', body }),
  updateExtractSite: (id, body) => req(`/api/extract/sites/${id}`, { method: 'PUT', body }),
  deleteExtractSite: id => req(`/api/extract/sites/${id}`, { method: 'DELETE' }),
  getExtract: id => req(`/api/extract/${id}`),
  stopExtract: id => req(`/api/extract/${id}/stop`, { method: 'POST' }),
  removeExtract: id => req(`/api/extract/${id}`, { method: 'DELETE' }),
  saveProgress: (id, position, duration, played) =>
    req(`/api/videos/${id}/progress`, { method: 'POST', body: { position, duration, played } }),
  getHistory: () => req('/api/history'),
  deleteHistory: id => req(`/api/history/${id}`, { method: 'DELETE' }),
  clearHistory: () => req('/api/history', { method: 'DELETE' }),
  getPlaylists: () => req('/api/playlists'),
  createPlaylist: name => req('/api/playlists', { method: 'POST', body: { name } }),
  renamePlaylist: (id, name) => req(`/api/playlists/${id}`, { method: 'PATCH', body: { name } }),
  deletePlaylist: id => req(`/api/playlists/${id}`, { method: 'DELETE' }),
  getPlaylist: id => req(`/api/playlists/${id}`),
  getVideoPlaylists: videoId => req(`/api/videos/${videoId}/playlists`),
  getVideoPlaylistsFull: videoId => req(`/api/videos/${videoId}/playlists?full=1`),
  playlistAddVideo: (id, videoId) => req(`/api/playlists/${id}/items`, { method: 'POST', body: { video_id: videoId } }),
  playlistRemoveVideo: (id, videoId) => req(`/api/playlists/${id}/items/${videoId}`, { method: 'DELETE' }),
  playlistSetOrder: (id, videoIds) => req(`/api/playlists/${id}/order`, { method: 'PUT', body: { video_ids: videoIds } }),
  thumbUrl: v => `/api/videos/${v.id}/thumbnail`,
  streamUrl: v => `/api/videos/${v.id}/stream`,
  rawFileUrl: v => `/api/videos/${v.id}/file`,
};

export default DEMO ? demoApi : realApi;
