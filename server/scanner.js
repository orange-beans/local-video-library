/**
 * 扫描器：递归遍历已添加的文件夹，索引视频文件，
 * 提取元数据与编码信息（ffprobe）并生成缩略图（ffmpeg）。
 * 文件被移动/删除时标记为 missing，而不是直接删除记录（保留标签/收藏）。
 */
const fs = require('fs');
const path = require('path');
const { stmts, THUMB_DIR, TRANSCODED_DIR } = require('./db');
const { probe, makeThumbnail } = require('./ffmpeg');

const VIDEO_EXTS = new Set([
  '.mp4', '.mkv', '.avi', '.mov', '.wmv', '.flv', '.ts', '.m2ts',
  '.webm', '.mpg', '.mpeg', '.m4v', '.rmvb', '.rm', '.3gp', '.vob',
  '.dat',
]);

// 歧义扩展名：.dat 既可能是 VCD 视频（MPEG-PS），也可能是任意程序的普通数据文件，
// 因此这类文件必须先探测确认含视频流才纳入库，避免把无关 .dat 当成视频。
const AMBIGUOUS_EXTS = new Set(['.dat']);

const state = {
  running: false,
  phase: 'idle', // idle | walking | processing | done | error
  total: 0,
  processed: 0,
  current: '',
  added: 0,
  updated: 0,
  missing: 0,
  relinked: 0,
  error: '',
};

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return; // 无权限/不存在/移动硬盘断开，跳过
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(full, out);
    } else if (e.isFile() && VIDEO_EXTS.has(path.extname(e.name).toLowerCase())) {
      out.push(full);
    }
  }
}

async function scanAll() {
  if (state.running) return;
  Object.assign(state, { running: true, phase: 'walking', total: 0, processed: 0, added: 0, updated: 0, missing: 0, relinked: 0, error: '' });
  const scanStart = Date.now();

  try {
    const folders = stmts.allFolders.all();
    const found = [];
    for (const f of folders) {
      const files = [];
      walk(f.path, files);
      for (const p of files) found.push({ folderId: f.id, path: p });
    }
    state.total = found.length;
    state.phase = 'processing';

    // —— 搬迁自动重连：文件被移到新位置后，新路径会被当成新视频入库，
    //    导致标签/收藏/原链接留在旧的“离线”记录上。这里先做一轮匹配：
    //    新文件 与 离线记录 按「文件名 + 大小 + 时长」比对，新旧两侧都唯一匹配时，
    //    直接把旧记录改挂到新路径（视频 ID 不变，所有数据随之保留）。 ——
    try {
      const foundPaths = new Set(found.map(f => f.path));
      const fresh = [];
      for (const item of found) {
        if (stmts.getVideoByPath.get(item.path)) continue; // 已有记录的不是新文件
        let st;
        try { st = fs.statSync(item.path); } catch (_) { continue; }
        fresh.push({ ...item, size: st.size, mtime: Math.floor(st.mtimeMs), filename: path.basename(item.path) });
      }
      // 新侧按 文件名|大小 分组，同组多于 1 个则无法确定对应关系，整组跳过
      const byKey = new Map();
      for (const f of fresh) {
        const k = f.filename + '|' + f.size;
        (byKey.get(k) || byKey.set(k, []).get(k)).push(f);
      }
      for (const group of byKey.values()) {
        if (group.length !== 1) continue; // 新侧不唯一
        const f = group[0];
        // 候选旧记录 = 同名同大小、且其路径本次没有扫到（即将被标记为离线的 + 已经离线的）
        const cands = stmts.byNameSize.all(f.filename, f.size).filter(v => !foundPaths.has(v.path));
        if (cands.length !== 1) continue; // 旧侧不唯一或没有候选
        const old = cands[0];
        if (!old.duration || old.duration <= 0) continue; // 旧记录缺时长，无法比对
        const meta = await probe(f.path);
        if (!meta || !meta.duration || Math.abs(meta.duration - old.duration) > 0.5) continue;
        const dir = path.dirname(f.path);
        stmts.relinkVideo.run({
          id: old.id, folder_id: f.folderId, path: f.path,
          dir, dir_name: path.basename(dir), dir_parent: path.basename(path.dirname(dir)),
          size: f.size, mtime: f.mtime, now: scanStart,
        });
        stmts.relinkDownloadPath.run(f.path, old.id);
        state.relinked++;
        console.log(`[扫描] 搬迁重连：${old.path} → ${f.path}`);
      }
    } catch (e) {
      console.error('搬迁重连检查出错（不影响正常扫描）：', e.message);
    }

    // 单文件处理：stat → upsert → probe / 缩略图
    const processOne = async item => {
      state.current = item.path;
      let stat;
      try { stat = fs.statSync(item.path); } catch (_) { state.processed++; return; }

      const ext = path.extname(item.path).toLowerCase();
      const existing = stmts.getVideoByPath.get(item.path);
      const changed = !existing || existing.size !== stat.size || existing.mtime !== Math.floor(stat.mtimeMs);

      // 歧义扩展名（.dat）：先探测，确认是视频才入库，否则跳过（避免误收录普通数据文件）
      let meta = null;
      if (AMBIGUOUS_EXTS.has(ext)) {
        meta = await probe(item.path);
        if (!meta || !meta.vcodec) { state.processed++; return; }
      }

      const dir = path.dirname(item.path);
      stmts.upsertVideo.run({
        folder_id: item.folderId,
        path: item.path,
        filename: path.basename(item.path),
        ext: path.extname(item.path).toLowerCase().slice(1),
        size: stat.size,
        mtime: Math.floor(stat.mtimeMs),
        dir,
        dir_name: path.basename(dir),
        dir_parent: path.basename(path.dirname(dir)),
        now: scanStart,
      });
      if (!existing) state.added++; else if (changed) state.updated++;

      const video = stmts.getVideoByPath.get(item.path);
      // 源文件被替换过 → 旧的转码缓存已失效，删掉以便重新转码
      if (existing && changed) {
        const staleTrans = path.join(TRANSCODED_DIR, `${video.id}.mp4`);
        if (fs.existsSync(staleTrans)) { try { fs.unlinkSync(staleTrans); } catch (_) {} }
      }
      const thumbPath = path.join(THUMB_DIR, `${video.id}.jpg`);
      const needThumb = !fs.existsSync(thumbPath);
      // 缺时长或缺编码信息（含从旧版迁移来的记录）都需要探测
      const needMeta = !video.duration || video.duration <= 0 || !video.vcodec;

      if (needMeta || needThumb) {
        if (!meta) meta = await probe(item.path);
        if (meta) {
          stmts.setMeta.run(meta.duration, meta.width, meta.height, meta.vcodec, meta.acodec, meta.vfr, meta.fps, video.id);
          video.duration = meta.duration;
        }
        if (needThumb) await makeThumbnail(item.path, thumbPath, video.duration);
      }
      state.processed++;
    };

    // 并发处理：probe / 缩略图都要等待外部 ffmpeg 进程，串行会明显拖慢首次扫描
    const CONCURRENCY = 4;
    let cursor = 0;
    const runWorker = async () => {
      while (true) {
        const i = cursor++;
        if (i >= found.length) return;
        try { await processOne(found[i]); }
        catch (e) { console.error('处理文件出错（已跳过）：', found[i].path, e.message); state.processed++; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, found.length) }, runWorker));

    // 本次扫描没见到的文件 → 标记离线（保留标签/收藏数据；移动硬盘重连后再次扫描即可恢复）
    state.missing = stmts.markMissingSince.run(scanStart).changes;
    state.phase = 'done';
  } catch (e) {
    state.phase = 'error';
    state.error = String(e.message || e);
  } finally {
    state.running = false;
    state.current = '';
  }
}

function removeVideoFiles(videoId) {
  const thumb = path.join(THUMB_DIR, `${videoId}.jpg`);
  const trans = path.join(TRANSCODED_DIR, `${videoId}.mp4`);
  if (fs.existsSync(thumb)) fs.unlinkSync(thumb);
  if (fs.existsSync(trans)) fs.unlinkSync(trans);
}

module.exports = { scanAll, state, removeVideoFiles };
