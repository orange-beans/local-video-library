/**
 * 本地视频库服务端入口。
 * 启动：node index.js  （默认端口 8321，可用环境变量 PORT 修改）
 */
const path = require('path');
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');
const express = require('express');
const { db, stmts, ensureTag, mergeTags, duplicateGroups, duplicatesOfVideo, queryVideos, historyList, continueWatching, relatedVideos, stats, THUMB_DIR, TRANSCODED_DIR } = require('./db');
const { scanAll, state: scanState, removeVideoFiles } = require('./scanner');
const {
  probe, classifyPlayable, startTranscode, transcodeStatus,
  liveStreamArgs, cacheUsage, CACHE_MAX_BYTES, FFMPEG,
} = require('./ffmpeg');
const downloader = require('./downloader');
const extractor = require('./extractor');
const sitesEngine = require('./crawler/sites');

const app = express();
const PORT = process.env.PORT || 8321;
const APP_VERSION = '2.10.3'; // 顶栏展示用，发版时同步 README
app.use(express.json());

/* 进程级防护：任何未捕获异常只记录、不退出，避免磁盘离线等突发错误打挂整个服务 */
process.on('uncaughtException', err => console.error('未捕获异常（已忽略，服务继续运行）：', err.message));
process.on('unhandledRejection', err => console.error('未处理的Promise异常（已忽略）：', err && err.message));

const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', mov: 'video/quicktime',
  wmv: 'video/x-ms-wmv', flv: 'video/x-flv', ts: 'video/mp2t', m2ts: 'video/mp2t',
  mpg: 'video/mpeg', mpeg: 'video/mpeg', rmvb: 'application/vnd.rn-realmedia-vbr',
  rm: 'application/vnd.rn-realmedia', '3gp': 'video/3gpp', vob: 'video/dvd', dat: 'video/mpeg',
};

const transcodedPath = id => path.join(TRANSCODED_DIR, `${id}.mp4`);
const hasTranscoded = id => fs.existsSync(transcodedPath(id));

/** 给视频对象补充可播放性信息 */
function withPlayable(v) {
  const playable = classifyPlayable(v.ext, v.vcodec || 'h264', v.acodec || 'aac');
  // vfr: 1 表示可变帧率（浏览器播放会抖动，可一键修复）；未知(-1)按 0 处理，不打扰用户
  return { ...v, playable, has_transcoded: hasTranscoded(v.id), vfr: v.vfr > 0 ? 1 : 0 };
}

/**
 * 懒探测 VFR：旧库记录升级后 vfr 为 -1（未探测），为避免整库重扫，
 * 改为打开播放页时才探测一次并落库；已有值或文件离线则直接返回。
 * 探测失败不写库，留待下次再试（本地文件探测失败很少见）。
 */
async function ensureVfr(v) {
  if (!v || v.vfr >= 0 || v.missing || !fs.existsSync(v.path)) return v;
  const meta = await probe(v.path);
  if (!meta) return v;
  // 用探测值补全元数据，已有有效值优先保留，避免探测异常时覆盖好数据
  const merged = {
    duration: meta.duration || v.duration || 0,
    width: meta.width || v.width || 0,
    height: meta.height || v.height || 0,
    vcodec: meta.vcodec || v.vcodec || '',
    acodec: meta.acodec || v.acodec || '',
    vfr: meta.vfr,
    fps: meta.fps,
  };
  stmts.setMeta.run(merged.duration, merged.width, merged.height, merged.vcodec, merged.acodec, merged.vfr, merged.fps, v.id);
  return { ...v, ...merged };
}

/* ---------- 文件夹管理 ---------- */
app.get('/api/folders', (req, res) => {
  const counts = new Map(
    db.prepare('SELECT folder_id, COUNT(*) c FROM videos WHERE missing = 0 GROUP BY folder_id')
      .all().map(r => [r.folder_id, r.c])
  );
  const folders = stmts.allFolders.all().map(f => ({ ...f, video_count: counts.get(f.id) || 0 }));
  res.json(folders);
});

app.post('/api/folders', (req, res) => {
  const p = String(req.body.path || '').trim();
  if (!p) return res.status(400).json({ error: '路径不能为空' });
  const abs = path.resolve(p);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    return res.status(400).json({ error: '路径不存在或不是文件夹：' + abs });
  }
  stmts.addFolder.run(abs, Date.now());
  res.json({ ok: true, path: abs });
});

app.delete('/api/folders/:id', (req, res) => {
  db.prepare('UPDATE videos SET missing = 1 WHERE folder_id = ?').run(req.params.id);
  stmts.removeFolder.run(req.params.id);
  res.json({ ok: true });
});

/* ---------- 文件夹浏览：仅限已添加路径，仅展示库内视频 ---------- */
/** 规范化为绝对路径并去掉末尾分隔符（盘符根 E:\ 保留） */
function normPath(p) {
  const abs = path.resolve(String(p || ''));
  return abs.length > 3 ? abs.replace(/[\\/]+$/, '') : abs;
}
/** child 是否位于 parent 之内（含自身）；path.relative 在 Windows 下大小写不敏感 */
function isInside(parent, child) {
  const rel = path.relative(normPath(parent), normPath(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

app.get('/api/browse', (req, res) => {
  const folders = stmts.allFolders.all();
  const counts = new Map(
    db.prepare('SELECT folder_id, COUNT(*) c FROM videos WHERE missing = 0 GROUP BY folder_id')
      .all().map(r => [r.folder_id, r.c])
  );
  const roots = folders.map(f => ({ ...f, path: normPath(f.path), video_count: counts.get(f.id) || 0 }));

  const raw = String(req.query.path || '').trim();
  // 根路径模式：只返回管理页已添加的路径
  if (!raw) {
    return res.json({ roots, root: '', path: '', crumbs: [], dirs: [], total: 0, page: 1, pageSize: 60, items: [] });
  }

  const reqPath = normPath(raw);
  // 越界拦截：请求路径必须落在某个已添加路径之内
  const root = folders.find(f => isInside(f.path, reqPath));
  if (!root) return res.status(403).json({ error: '该路径不在已添加的文件夹范围内' });
  const rootPath = normPath(root.path);

  // 从库内视频的目录分布还原文件夹结构：不读文件系统，所以只会出现视频（及其所在文件夹）
  const rows = db.prepare(
    'SELECT folder_id, dir, COUNT(*) c FROM videos WHERE missing = 0 GROUP BY folder_id, dir'
  ).all();

  // 对齐到数据库中的真实路径（大小写/末尾斜杠差异）
  const canonRow = rows.find(r => path.relative(reqPath, r.dir) === '');
  const canonical = canonRow ? canonRow.dir : reqPath;

  // 当前层：直属视频数 + 直接子文件夹（计数为该子文件夹下所有层级的视频总数）
  let ownCount = 0;
  const childMap = new Map();
  for (const r of rows) {
    const rel = path.relative(canonical, r.dir);
    if (rel === '') { ownCount += r.c; continue; }
    if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const name = rel.split(path.sep)[0];
    childMap.set(name, (childMap.get(name) || 0) + r.c);
  }
  const dirs = [...childMap.entries()]
    .map(([name, count]) => ({ name, path: path.join(canonical, name), count }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

  // 面包屑：根路径 → 当前路径
  const crumbs = [{ name: path.basename(rootPath) || rootPath, path: rootPath }];
  const relRoot = path.relative(rootPath, canonical);
  if (relRoot && !relRoot.startsWith('..') && !path.isAbsolute(relRoot)) {
    let acc = rootPath;
    for (const seg of relRoot.split(path.sep)) {
      acc = path.join(acc, seg);
      crumbs.push({ name: seg, path: acc });
    }
  }

  const sort = ['filename', 'added_at', 'mtime', 'duration', 'size'].includes(String(req.query.sort))
    ? String(req.query.sort) : 'filename';
  const order = req.query.order === 'desc' ? 'desc' : 'asc';
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(req.query.pageSize) || 60));
  const list = queryVideos({ dir: canonical, sort, order, page, pageSize });

  res.json({
    roots, root: rootPath, path: canonical, crumbs, dirs,
    ownCount, ...list,
  });
});

/* ---------- 扫描 ---------- */
app.post('/api/scan', (req, res) => { scanAll(); res.json({ ok: true }); });
app.get('/api/scan/status', (req, res) => res.json(scanState));

app.post('/api/videos/purge-missing', (req, res) => {
  const rows = db.prepare('SELECT id FROM videos WHERE missing = 1').all();
  rows.forEach(r => removeVideoFiles(r.id));
  const n = stmts.deleteMissing.run().changes;
  res.json({ ok: true, removed: n });
});

/* ---------- 版本号 ---------- */
app.get('/api/version', (req, res) => res.json({ version: APP_VERSION }));

/* ---------- 统计 / 随机 ---------- */
app.get('/api/stats', (req, res) => res.json(stats()));

app.get('/api/random', (req, res) => {
  const row = stmts.randomVideo.get();
  if (!row) return res.status(404).json({ error: '视频库为空' });
  res.json({ id: row.id });
});

/* ---------- 视频列表 / 详情 ---------- */
app.get('/api/videos', (req, res) => {
  const { q, tag, dir, sort, order } = req.query;
  const r = queryVideos({
    q, tag, dir, sort, order,
    favorite: req.query.favorite === '1',
    page: Math.max(1, parseInt(req.query.page) || 1),
    pageSize: Math.min(200, parseInt(req.query.pageSize) || 60),
  });
  r.items = r.items.map(withPlayable);
  res.json(r);
});

app.get('/api/videos/:id', async (req, res) => {
  const v0 = stmts.getVideo.get(req.params.id);
  if (!v0) return res.status(404).json({ error: '视频不存在' });
  let v = v0;
  try { v = await ensureVfr(v0); } catch (_) { /* 探测失败按原值返回，不影响播放 */ }
  // 下载入库的视频：附带原始链接，供播放页「原始页面」跳转。
  // 优先视频记录上的 source_url（清除下载记录后仍保留），下载任务表兜底（兼容早期数据）
  try {
    const dl = (v.source_url ? { url: v.source_url } : null)
      || stmts.getDownloadByVideo.get(v.id) || stmts.getDownloadByPath.get(v.path);
    if (dl) v = { ...v, download_url: dl.url };
  } catch (_) { /* 不影响播放 */ }
  const prog = stmts.getProgress.get(v.id);
  res.json({ ...withPlayable(v), tags: stmts.tagsForVideo.all(v.id), progress: prog || null });
});

app.get('/api/videos/:id/related', (req, res) => {
  const v = stmts.getVideo.get(req.params.id);
  if (!v) return res.status(404).json({ error: '视频不存在' });
  res.json(relatedVideos(v, 40).map(withPlayable));
});

app.get('/api/continue-watching', (req, res) => res.json(continueWatching(12).map(withPlayable)));

app.patch('/api/videos/:id', (req, res) => {
  const v = stmts.getVideo.get(req.params.id);
  if (!v) return res.status(404).json({ error: '视频不存在' });
  stmts.patchVideo.run({
    id: v.id,
    favorite: req.body.favorite === undefined ? null : (req.body.favorite ? 1 : 0),
    note: req.body.note === undefined ? null : String(req.body.note),
  });
  res.json({ ok: true });
});

app.delete('/api/videos/:id', (req, res) => {
  removeVideoFiles(req.params.id);
  db.prepare('DELETE FROM videos WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/* ---------- 重复视频：检测 + 删除到回收站 ---------- */
/** 把单个文件删除到 Windows 回收站（可在系统回收站还原）；失败时 reject 并带回错误信息 */
function recycleFile(filePath) {
  return new Promise((resolve, reject) => {
    const escaped = filePath.replace(/'/g, "''");
    const ps = `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${escaped}','OnlyErrorDialogs','SendToRecycleBin')`;
    const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true });
    let err = '';
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('error', reject);
    child.on('close', code => (code === 0 ? resolve() : reject(new Error(err.trim() || `删除失败（退出码 ${code}）`))));
  });
}

app.get('/api/duplicates', (req, res) => {
  const groups = duplicateGroups();
  res.json({
    groups,
    groupCount: groups.length,
    fileCount: groups.reduce((n, g) => n + g.items.length, 0),
    wasted: groups.reduce((n, g) => n + g.wasted, 0),
  });
});

/** 某个视频的全部相同视频（含自身），用于播放页重复提醒与重复详情页 */
app.get('/api/videos/:id/duplicates', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: '无效的视频 ID' });
  const r = duplicatesOfVideo(id);
  if (!r) return res.status(404).json({ error: '视频不存在' });
  res.json(r);
});

/** 批量把重复文件删除到回收站，并同步移除库记录 / 缩略图 / 转码缓存 */
app.post('/api/videos/delete', async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
  if (!ids.length) return res.status(400).json({ error: '未指定要删除的视频' });
  if (process.platform !== 'win32') return res.status(400).json({ error: '删除到回收站仅支持 Windows' });

  const deleted = [];
  const failed = [];
  for (const id of ids) {
    const v = stmts.getVideo.get(id);
    if (!v) { failed.push({ id, error: '视频记录不存在' }); continue; }
    if (v.missing || !fs.existsSync(v.path)) { failed.push({ id, error: '文件不存在或已离线' }); continue; }
    let stat;
    try { stat = fs.statSync(v.path); } catch (e) { failed.push({ id, error: '无法读取文件：' + e.message }); continue; }
    if (stat.size !== v.size) { failed.push({ id, error: '文件大小已变化，已跳过以防误删' }); continue; }
    try {
      await recycleFile(v.path);
      removeVideoFiles(id);
      db.prepare('DELETE FROM videos WHERE id = ?').run(id);
      deleted.push(id);
    } catch (e) {
      failed.push({ id, error: e.message || '删除失败' });
    }
  }
  res.json({ ok: true, deleted, failed });
});

/* ---------- 标签 ---------- */
app.get('/api/tags', (req, res) => res.json(stmts.allTags.all()));

app.post('/api/tags', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: '标签名不能为空' });
  const existed = !!stmts.getTagByName.get(name);
  res.json({ ok: true, tag: ensureTag(name, req.body.color), existed });
});

app.patch('/api/tags/:id', (req, res) => {
  const tag = stmts.getTag.get(req.params.id);
  if (!tag) return res.status(404).json({ error: '标签不存在' });
  const name = req.body.name !== undefined ? String(req.body.name).trim() : tag.name;
  if (!name) return res.status(400).json({ error: '标签名不能为空' });
  const dup = stmts.getTagByName.get(name);
  if (dup && dup.id !== tag.id) return res.status(400).json({ error: '已存在同名标签' });
  stmts.updateTag.run(name, req.body.color || tag.color, tag.id);
  res.json({ ok: true, tag: stmts.getTag.get(tag.id) });
});

app.delete('/api/tags/:id', (req, res) => {
  stmts.deleteTag.run(req.params.id);
  res.json({ ok: true });
});

/* 合并标签：把 :id 合并进 body.into，源标签被删除 */
app.post('/api/tags/:id/merge', (req, res) => {
  const fromId = Number(req.params.id);
  const intoId = Number(req.body.into);
  if (!intoId || intoId === fromId) return res.status(400).json({ error: '请选择不同的目标标签' });
  const from = stmts.getTag.get(fromId);
  const into = stmts.getTag.get(intoId);
  if (!from || !into) return res.status(404).json({ error: '标签不存在' });
  mergeTags(fromId, intoId);
  res.json({ ok: true, tag: stmts.getTag.get(intoId), removed: from.name });
});

app.post('/api/videos/:id/tags', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: '标签名不能为空' });
  if (!stmts.getVideo.get(req.params.id)) return res.status(404).json({ error: '视频不存在' });
  const tag = ensureTag(name, req.body.color);
  const existed = stmts.tagsForVideo.all(req.params.id).some(t => t.id === tag.id);
  stmts.linkTag.run(req.params.id, tag.id);
  res.json({ ok: true, tag, existed });
});

app.delete('/api/videos/:id/tags/:tagId', (req, res) => {
  stmts.unlinkTag.run(req.params.id, req.params.tagId);
  res.json({ ok: true });
});

/* ---------- 进度 / 历史 ---------- */
app.post('/api/videos/:id/progress', (req, res) => {
  const { position = 0, duration = 0, played } = req.body;
  const pos = duration > 0 && position / duration > 0.95 ? 0 : position;
  stmts.setProgress.run(req.params.id, pos, duration, Date.now());
  if (played) stmts.addHistory.run(req.params.id, Date.now());
  res.json({ ok: true });
});

app.get('/api/history', (req, res) => res.json(historyList(200).map(withPlayable)));

// 删除单条历史记录（只删 history 表，不影响收藏/标签/进度）
app.delete('/api/history/:id', (req, res) => {
  const n = stmts.deleteHistory.run(req.params.id).changes;
  res.json({ ok: true, removed: n });
});

// 清空全部历史记录
app.delete('/api/history', (req, res) => {
  const n = stmts.clearHistory.run().changes;
  res.json({ ok: true, removed: n });
});

/* ---------- 收藏夹 ---------- */
app.get('/api/playlists', (req, res) => res.json(stmts.allPlaylists.all()));

app.post('/api/playlists', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: '收藏夹名称不能为空' });
  if (name.length > 50) return res.status(400).json({ error: '名称太长（最多 50 字）' });
  const r = stmts.addPlaylist.run(name, Date.now());
  res.json({ ok: true, id: r.lastInsertRowid, name });
});

app.patch('/api/playlists/:id', (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: '收藏夹名称不能为空' });
  const r = stmts.renamePlaylist.run(name, req.params.id);
  if (!r.changes) return res.status(404).json({ error: '收藏夹不存在' });
  res.json({ ok: true });
});

app.delete('/api/playlists/:id', (req, res) => {
  stmts.deletePlaylist.run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/playlists/:id', (req, res) => {
  const pl = stmts.getPlaylist.get(req.params.id);
  if (!pl) return res.status(404).json({ error: '收藏夹不存在' });
  res.json({ ...pl, items: stmts.playlistItems.all(pl.id).map(withPlayable) });
});

// 视频加入了哪些收藏夹（选择器的勾选状态）
app.get('/api/videos/:id/playlists', (req, res) => {
  if (req.query.full) return res.json(stmts.playlistsOfVideoFull.all(req.params.id));
  res.json(stmts.playlistsOfVideo.all(req.params.id).map(r => r.playlist_id));
});

app.post('/api/playlists/:id/items', (req, res) => {
  const pl = stmts.getPlaylist.get(req.params.id);
  if (!pl) return res.status(404).json({ error: '收藏夹不存在' });
  const videoId = parseInt(req.body.video_id);
  if (!stmts.getVideo.get(videoId)) return res.status(404).json({ error: '视频不存在' });
  try {
    stmts.addToPlaylist.run(pl.id, videoId, pl.id, Date.now());
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.json({ ok: true, already: true });
    throw e;
  }
  res.json({ ok: true });
});

app.delete('/api/playlists/:id/items/:videoId', (req, res) => {
  stmts.removeFromPlaylist.run(req.params.id, req.params.videoId);
  res.json({ ok: true });
});

// 拖拽排序后保存顺序：按提交的 video_ids 顺序重排 position
app.put('/api/playlists/:id/order', (req, res) => {
  const ids = Array.isArray(req.body.video_ids) ? req.body.video_ids : [];
  const tx = db.transaction(() => {
    ids.forEach((vid, i) => stmts.setItemPosition.run(i + 1, req.params.id, vid));
  });
  tx();
  res.json({ ok: true });
});

/* ---------- 缩略图 ---------- */
app.get('/api/videos/:id/thumbnail', (req, res) => {
  const p = path.join(THUMB_DIR, `${req.params.id}.jpg`);
  if (!fs.existsSync(p)) return res.status(404).end();
  res.setHeader('Cache-Control', 'max-age=86400');
  res.sendFile(p);
});

/* ---------- 转码 ---------- */
app.post('/api/videos/:id/transcode', async (req, res) => {
  const v0 = stmts.getVideo.get(req.params.id);
  if (!v0) return res.status(404).json({ error: '视频不存在' });
  if (v0.missing || !fs.existsSync(v0.path)) return res.status(400).json({ error: '文件离线，无法转码' });
  // 需要 vfr/fps 来决定是否强制恒定帧率：未探测过则先懒探测一次
  let v = v0;
  try { v = await ensureVfr(v0); } catch (_) { /* 探测失败按原值继续 */ }
  const mode = classifyPlayable(v.ext, v.vcodec || '', v.acodec || '');
  const wantCfr = req.body?.cfr === true;
  // direct 也要走 remux 规范化成 mp4；但若要求恒定帧率，必须重编码视频
  let finalMode = mode === 'direct' ? 'remux' : mode;
  if (wantCfr) finalMode = 'transcode';
  // 仅在完整转码时才能强制 CFR；用户显式要求或源为 VFR 时，用探测到的平均帧率
  const cfrFps = finalMode === 'transcode' && (wantCfr || v.vfr > 0) && v.fps > 0 ? v.fps : 0;
  startTranscode(v.id, v.path, transcodedPath(v.id), finalMode, v.duration, cfrFps);
  res.json({ ok: true, mode: finalMode, cfr: cfrFps > 0 });
});

app.get('/api/videos/:id/transcode/status', (req, res) => {
  const done = hasTranscoded(req.params.id);
  const s = transcodeStatus(Number(req.params.id));
  res.json({ ...s, done });
});

app.delete('/api/videos/:id/transcode', (req, res) => {
  // 删除转码缓存（例如想释放空间）
  const p = transcodedPath(req.params.id);
  if (fs.existsSync(p)) fs.unlinkSync(p);
  res.json({ ok: true });
});

/* ---------- 流式播放（支持 Range；有转码缓存时优先用缓存） ---------- */
/** 按 RFC 7233 分块发送一个已存在的文件（extraHeaders 用于追加响应头，如 Content-Disposition） */
function sendFileStream(req, res, filePath, ext, extraHeaders = {}) {
  let size;
  try {
    size = fs.statSync(filePath).size;
  } catch (_) {
    return res.status(404).json({ error: '文件读取失败（磁盘可能已离线）' });
  }
  const type = MIME[ext] || 'application/octet-stream';
  const range = req.headers.range;

  // 磁盘在播放中途断开时，流会异步报错——必须捕获，否则未处理的 error 事件会让整个服务崩溃
  const pipeStream = stream => {
    stream.on('error', err => {
      console.error('视频读取中断：', err.message);
      if (!res.headersSent) res.status(404).end();
      else res.destroy();
    });
    stream.pipe(res);
  };

  if (range) {
    // 按 RFC 7233 解析三种区间：start-end / start- / -suffix（后缀区间）
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    const bad = () => res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    if (!m || (m[1] === '' && m[2] === '')) return bad();
    let start, end;
    if (m[1] === '') {
      // bytes=-N：末尾 N 字节
      const n = parseInt(m[2], 10);
      if (isNaN(n) || n <= 0) return bad();
      start = Math.max(0, size - n);
      end = size - 1;
    } else {
      start = parseInt(m[1], 10);
      end = m[2] === '' ? size - 1 : parseInt(m[2], 10);
      if (isNaN(start) || start >= size) return bad();
      if (isNaN(end) || end >= size) end = size - 1;
      if (end < start) return bad();
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': type,
      ...extraHeaders,
    });
    pipeStream(fs.createReadStream(filePath, { start, end }));
  } else {
    res.writeHead(200, {
      'Content-Length': size,
      'Accept-Ranges': 'bytes',
      'Content-Type': type,
      ...extraHeaders,
    });
    pipeStream(fs.createReadStream(filePath));
  }
}

/**
 * 边转边播：把 remux / audio_transcode 用 fMP4 管道实时推给浏览器，不落盘、秒开。
 * 跳转有两种入口：1) 前端驱动 —— ?t=<秒> 精确从该时间点起流（推荐，最准）；
 * 2) 浏览器原生 seek —— Range 字节偏移 ÷ 原文件体积 × 时长 估算时间点后 -ss 重新起流。
 */
function liveStream(req, res, v, playable) {
  // 虚拟总长度：把浏览器的字节区间请求换算成时间点。remux/audio_transcode 以视频流拷贝为主，
  // 输出体积约等于原文件，故用原文件大小近似；只要换算前后用同一比例，跳转就是自洽的。
  let total = 0;
  try { total = fs.statSync(v.path).size; } catch (_) { total = 0; }
  const dur = v.duration > 0 ? v.duration : 0;

  // ?t=<秒>：前端拖动进度条后按精确时间点重新起流（fMP4 无法提供正确时长/索引，原生 seek 不可靠）
  const tArg = parseFloat(req.query.t);
  const useT = Number.isFinite(tArg) && tArg > 0 && dur > 0;

  const range = req.headers.range;
  const m = range && /^bytes=(\d+)-(\d*)$/.exec(String(range).trim());
  let startByte = 0;
  let startSec = 0;
  if (useT) {
    startSec = Math.max(0, Math.min(dur - 0.5, tArg));
    startByte = total > 0 ? Math.min(total - 1, Math.round((startSec / dur) * total)) : 0;
  } else if (m && dur > 0 && total > 0) {
    startByte = Math.min(total - 1, Math.max(0, parseInt(m[1], 10)));
    startSec = Math.max(0, Math.min(dur - 0.5, (startByte / total) * dur));
  }

  const proc = spawn(FFMPEG, liveStreamArgs(v.path, playable, startSec), { windowsHide: true });
  let wroteHeader = false;
  proc.stdout.once('data', () => {
    if (res.headersSent) return;
    wroteHeader = true;
    // 必须声明支持 Range：否则浏览器会把这条流判定为「不可跳转」，拖动时 currentTime 被夹回 0。
    // ?t= 是前端主动重载 src（等价于换一条新流），按普通 200 返回即可，不做原生 seek；
    // 原生 Range 请求才回 206 + Content-Range。不设 Content-Length（本身是无限流），走分块传输。
    if (useT) {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    } else if (m && total > 0) {
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${startByte}-${Math.max(startByte, total - 1)}/${total}`,
        'Cache-Control': 'no-store',
      });
    } else {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    }
  });
  proc.stdout.pipe(res);
  proc.stderr.on('data', () => { /* 丢弃 ffmpeg 日志 */ });
  proc.on('error', err => {
    console.error('实时转封装启动失败：', err.message);
    if (!res.headersSent) res.status(500).json({ error: '无法启动实时转码' });
    else res.destroy();
  });
  proc.on('close', () => {
    if (!wroteHeader && !res.headersSent) res.status(500).json({ error: '实时转码未产生数据' });
    else if (!res.writableEnded) res.end();
  });
  // 客户端断开（seek/关闭）时终止 ffmpeg，避免进程泄漏
  res.on('close', () => { try { proc.kill('SIGKILL'); } catch (_) { /* 已退出 */ } });
}

app.get('/api/videos/:id/stream', (req, res) => {
  const v = stmts.getVideo.get(req.params.id);
  if (!v) return res.status(404).json({ error: '视频不存在' });

  // 1. 优先使用已有转码缓存；命中时刷新 mtime，供 LRU 清理判断最近使用时间
  if (hasTranscoded(v.id)) {
    const p = transcodedPath(v.id);
    try { const now = new Date(); fs.utimesSync(p, now, now); } catch (_) { /* 忽略 */ }
    return sendFileStream(req, res, p, 'mp4');
  }

  if (v.missing || !fs.existsSync(v.path)) {
    return res.status(404).json({ error: '文件不存在或已离线' });
  }

  // 2. remux / audio_transcode：边转边播，零占盘
  const playable = classifyPlayable(v.ext, v.vcodec || 'h264', v.acodec || 'aac');
  if (playable === 'remux' || playable === 'audio_transcode') {
    return liveStream(req, res, v, playable);
  }

  // 3. direct 及未缓存的 transcode：直接读原文件（后者由前端引导先转码）
  return sendFileStream(req, res, v.path, v.ext);
});

/* 供手机端外部播放器（VLC / MX / nPlayer 等）直接拉取：始终返回原始文件，不经过 ffmpeg 实时封装 */
app.get('/api/videos/:id/file', (req, res) => {
  const v = stmts.getVideo.get(req.params.id);
  if (!v) return res.status(404).json({ error: '视频不存在' });
  if (v.missing || !fs.existsSync(v.path)) return res.status(404).json({ error: '文件不存在或已离线' });
  const ext = String(v.ext || path.extname(v.path).replace(/^\./, '')).toLowerCase();
  // RFC 5987：filename* 用 UTF-8 百分号编码，并转义 encodeURIComponent 不会处理的分隔符
  const name = encodeURIComponent(v.filename || path.basename(v.path))
    .replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  sendFileStream(req, res, v.path, ext, {
    'Content-Disposition': `inline; filename*=UTF-8''${name}`,
    'Cache-Control': 'no-store',
  });
});

/* ---------- 转码缓存管理 ---------- */
app.get('/api/transcode-cache', (req, res) => {
  let count = 0;
  try { count = fs.readdirSync(TRANSCODED_DIR).filter(f => f.endsWith('.mp4') && !f.endsWith('.part.mp4')).length; } catch (_) { /* 目录不存在 */ }
  res.json({ bytes: cacheUsage(TRANSCODED_DIR), max: CACHE_MAX_BYTES, count });
});

app.delete('/api/transcode-cache', (req, res) => {
  let removed = 0;
  try {
    for (const f of fs.readdirSync(TRANSCODED_DIR)) {
      if (f.endsWith('.part.mp4')) continue;
      try { fs.unlinkSync(path.join(TRANSCODED_DIR, f)); removed++; } catch (_) { /* 忽略单个失败 */ }
    }
  } catch (_) { /* 目录不存在 */ }
  res.json({ ok: true, removed });
});

/* ---------- 系统集成：打开文件夹 / 用系统播放器打开 ---------- */
/** 从数据库解析视频并校验文件可用；返回 { v } 或 { status, error } */
function resolveVideoFile(id) {
  const v = stmts.getVideo.get(id);
  if (!v) return { status: 404, error: '视频不存在' };
  if (v.missing || !fs.existsSync(v.path)) return { status: 400, error: '文件不存在或已离线' };
  return { v };
}

// 在资源管理器中打开视频所在文件夹
// 只做「打开文件夹」，不再用 explorer /select 选中文件：
// /select 对含英文逗号、超长（>240）、目录名以空格/点结尾等路径会静默失败并错误打开
// “文档”文件夹；只打开所在文件夹没有任何路径限制，稳定可靠。
app.post('/api/videos/:id/reveal', (req, res) => {
  const { v, status, error } = resolveVideoFile(req.params.id);
  if (error) return res.status(status).json({ error });
  if (process.platform !== 'win32') return res.status(400).json({ error: '该功能仅支持 Windows' });
  // 注意：explorer 不能传 windowsHide，否则会以 SW_HIDE 创建窗口，资源管理器被隐藏（表现为点击无反应）
  const child = spawn('explorer.exe', [path.dirname(v.path)]);
  child.on('error', err => console.error('打开文件夹失败：', err.message));
  child.unref();
  res.json({ ok: true });
});

app.post('/api/videos/:id/open-external', (req, res) => {
  // 移动端不走这个接口：手机上应使用本机播放器，绝不能弹窗到电脑上
  if (/Android|iPhone|iPad|iPod/i.test(req.headers['user-agent'] || '')) {
    return res.status(400).json({ error: '移动端请使用手机本机播放器打开' });
  }
  const { v, status, error } = resolveVideoFile(req.params.id);
  if (error) return res.status(status).json({ error });
  if (process.platform !== 'win32') return res.status(400).json({ error: '该功能仅支持 Windows' });
  // start 是 cmd 内置命令；第一个空参数是窗口标题占位，路径含空格也不会被误解析
  const child = spawn('cmd.exe', ['/c', 'start', '', v.path], { windowsHide: true });
  child.on('error', err => console.error('调用系统播放器失败：', err.message));
  child.unref();
  res.json({ ok: true });
});

/* ---------- 系统操作：关闭服务器电脑（10 秒倒计时，可取消） ---------- */
const SHUTDOWN_SECONDS = 10;
// Windows 命令输出是 GBK，直接按 UTF-8 解码会乱码
function decodeWinText(buf) {
  if (!buf) return '';
  try { return new TextDecoder('gbk').decode(buf); } catch (_) { return buf.toString('utf8'); }
}
app.post('/api/system/shutdown', (req, res) => {
  if (process.platform !== 'win32') return res.status(400).json({ error: '该功能仅支持 Windows' });
  const r = spawnSync('shutdown', ['/s', '/t', String(SHUTDOWN_SECONDS), '/c', '由本地视频库发起的关机'], { windowsHide: true });
  if (r.error || r.status !== 0) {
    const detail = decodeWinText(r.stderr).trim() || decodeWinText(r.stdout).trim() || r.error?.message || '关机命令执行失败';
    return res.status(500).json({ error: '关机失败：' + detail });
  }
  res.json({ ok: true, seconds: SHUTDOWN_SECONDS });
});

app.post('/api/system/shutdown-cancel', (req, res) => {
  if (process.platform !== 'win32') return res.status(400).json({ error: '该功能仅支持 Windows' });
  const r = spawnSync('shutdown', ['/a'], { windowsHide: true });
  if (r.error || r.status !== 0) {
    const detail = decodeWinText(r.stderr).trim() || decodeWinText(r.stdout).trim() || r.error?.message || '没有待取消的关机';
    return res.status(500).json({ error: '取消失败：' + detail });
  }
  res.json({ ok: true });
});

/* ---------- 批量下载 ---------- */
app.get('/api/downloads', (req, res) => {
  res.json(downloader.status());
});

app.post('/api/downloads', (req, res) => {
  const urls = Array.isArray(req.body?.urls) ? req.body.urls : [];
  const list = [...new Set(urls.map(u => String(u).trim()).filter(u => /^https?:\/\//i.test(u)))];
  if (!list.length) return res.status(400).json({ error: '没有有效的链接（需以 http:// 或 https:// 开头）' });
  // author：UP主提取加入的任务带作者名，下载时自动按作者建子文件夹
  const author = String(req.body?.author || '').trim();
  const r = downloader.addTasks(list, author);
  res.json({ ok: true, ...r });
});

app.post('/api/downloads/settings', (req, res) => {
  try {
    downloader.saveSettings(req.body || {});
    res.json({ ok: true, settings: downloader.status().settings });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/downloads/:id/retry', (req, res) => {
  const t = stmts.getDownload.get(Number(req.params.id));
  if (!t) return res.status(404).json({ error: '任务不存在' });
  stmts.setDownloadState.run('pending', 0, '', '', t.title || '', Date.now(), t.id);
  res.json({ ok: true });
});

app.post('/api/downloads/retry-failed', (req, res) => {
  const r = stmts.retryFailedDownloads.run(Date.now());
  res.json({ ok: true, count: r.changes });
});

app.post('/api/downloads/:id/cancel', (req, res) => {
  const ok = downloader.cancelTask(Number(req.params.id));
  if (!ok) return res.status(404).json({ error: '任务不存在' });
  res.json({ ok: true });
});

app.delete('/api/downloads/:id', (req, res) => {
  downloader.cancelTask(Number(req.params.id));
  stmts.deleteDownload.run(Number(req.params.id));
  res.json({ ok: true });
});

app.post('/api/downloads/clear-finished', (req, res) => {
  const r = stmts.clearFinishedDownloads.run();
  res.json({ ok: true, count: r.changes });
});

/* ---------- UP主视频链接提取（真实浏览器引擎） ---------- */

/* 提取设置：翻页间隔 / 默认代理 / 无头模式（持久化保存） */
app.get('/api/extract/settings', (req, res) => res.json(extractor.getSettings()));
app.post('/api/extract/settings', (req, res) => {
  try {
    extractor.saveSettings(req.body || {});
    res.json({ ok: true, settings: extractor.getSettings() });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/* 站点规则：增删改查（规则内容见 crawler/sites.js 注释） */
app.get('/api/extract/sites', (req, res) => res.json(stmts.allExtractSites.all()));

app.post('/api/extract/sites', (req, res) => {
  const f = normalizeSiteRule(req.body || {});
  const err = sitesEngine.validateRule(f);
  if (err) return res.status(400).json({ error: err });
  const r = stmts.addExtractSite.run({ ...f, created_at: Date.now() });
  res.json({ ok: true, site: stmts.getExtractSite.get(r.lastInsertRowid) });
});

app.put('/api/extract/sites/:id', (req, res) => {
  const cur = stmts.getExtractSite.get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: '站点规则不存在' });
  const f = normalizeSiteRule({ ...cur, ...(req.body || {}) });
  const err = sitesEngine.validateRule(f);
  if (err) return res.status(400).json({ error: err });
  stmts.updateExtractSite.run({ ...f, id: cur.id });
  res.json({ ok: true, site: stmts.getExtractSite.get(cur.id) });
});

app.delete('/api/extract/sites/:id', (req, res) => {
  const n = stmts.deleteExtractSite.run(Number(req.params.id)).changes;
  if (!n) return res.status(404).json({ error: '站点规则不存在' });
  res.json({ ok: true });
});

/* 规范化站点规则提交字段（类型与默认值兜底） */
function normalizeSiteRule(b) {
  return {
    name: String(b.name || '').trim().slice(0, 50),
    hosts: String(b.hosts || '').trim().slice(0, 300),
    page_style: ['auto', 'path', 'query'].includes(b.page_style) ? b.page_style : 'auto',
    page_param: String(b.page_param || 'page').trim().slice(0, 30) || 'page',
    first_path: String(b.first_path || '').trim().slice(0, 200),
    paged_path: String(b.paged_path || '').trim().slice(0, 200),
    author_param: String(b.author_param || 'author').trim().slice(0, 30) || 'author',
    link_pattern: String(b.link_pattern || '').trim().slice(0, 2000),
    delay_ms: Math.max(0, Math.min(60000, parseInt(b.delay_ms, 10) || 0)),
    max_pages: Math.max(0, Math.min(1000, parseInt(b.max_pages, 10) || 0)),
    enabled: b.enabled === undefined || b.enabled === null ? 1 : (b.enabled ? 1 : 0), // 新建默认启用；显式传 0/false 才停用
  };
}

app.post('/api/extract', (req, res) => {
  const url = String(req.body?.url || '').trim();
  if (!/^https?:\/\//i.test(url)) return res.status(400).json({ error: '请输入以 http:// 或 https:// 开头的UP主页面链接' });
  const cookie = String(req.body?.cookie || '').trim();
  let proxy = String(req.body?.proxy || '').trim();
  if (proxy && !/^(none|-)$/i.test(proxy) && !/^https?:\/\//i.test(proxy)) proxy = 'http://' + proxy;
  const sess = extractor.start(url, cookie, proxy);
  res.json({ ok: true, id: sess.id });
});

app.get('/api/extract/:id', (req, res) => {
  const s = extractor.get(req.params.id);
  if (!s) return res.status(404).json({ error: '提取任务不存在或已过期' });
  res.json({ id: s.id, url: s.url, author: s.author || '', status: s.status, pages: s.pages, links: s.links, log: s.log.slice(-8), error: s.error });
});

app.post('/api/extract/:id/stop', (req, res) => {
  const s = extractor.stop(req.params.id);
  if (!s) return res.status(404).json({ error: '提取任务不存在或已过期' });
  res.json({ ok: true });
});

app.delete('/api/extract/:id', (req, res) => {
  extractor.remove(req.params.id);
  res.json({ ok: true });
});

/* ---------- 前端静态资源 + SPA 回退 ---------- */
// 未匹配的 /api 请求返回 JSON 404，避免被下面的 SPA 回退吞掉而返回 HTML
app.use('/api', (req, res) => res.status(404).json({ error: `接口不存在：${req.method} ${req.originalUrl}` }));

const distDir = path.join(__dirname, '..', 'web', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res) => res.sendFile(path.join(distDir, 'index.html')));
} else {
  app.get('/', (req, res) => res.send('前端尚未构建：请先在 web 目录运行 npm run build'));
}

/* 全局错误兜底：任何路由抛错都返回 JSON 而不是让进程崩溃 */
app.use((err, req, res, _next) => {
  console.error('请求处理出错：', err.message);
  if (!res.headersSent) res.status(500).json({ error: '服务器内部错误：' + err.message });
});

/* ---------- 首次运行：自动添加示例视频目录 ---------- */
if (stmts.allFolders.all().length === 0) {
  const sampleDir = path.join(__dirname, '..', 'sample-videos');
  if (fs.existsSync(sampleDir)) {
    stmts.addFolder.run(sampleDir, Date.now());
    console.log('已自动添加示例视频目录：' + sampleDir);
  }
}

downloader.start();

app.listen(PORT, () => {
  console.log(`本地视频库已启动：http://localhost:${PORT}`);
});
