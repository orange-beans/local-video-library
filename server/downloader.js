const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const { spawn, spawnSync } = require('child_process');
const { db, stmts, THUMB_DIR } = require('./db');
const { probe, makeThumbnail, FFMPEG } = require('./ffmpeg');
const { sanitizeFolderName } = require('./crawler/sites');

const ROOT = path.join(__dirname, '..');
const BIN_DIR = path.join(__dirname, 'bin');
const IS_WIN = os.platform() === 'win32';
const YTDLP_BIN = path.join(BIN_DIR, IS_WIN ? 'yt-dlp.exe' : 'yt-dlp');

// 下载源（镜像优先，GitHub 直连兜底；如镜像失效可在此更新）
const DL_SOURCES = IS_WIN
  ? [
      'https://gh-proxy.com/https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
      'https://ghproxy.net/https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
    ]
  : [
      'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp',
    ];

let engineReady = null; // null=未检查 'preparing' 'ok' 'failed'
let engineMsg = '';
const running = new Map(); // taskId -> child
let timer = null;

function log(...a) { console.log('[下载]', ...a); }

function works(bin) {
  try {
    const r = spawnSync(bin, ['--version'], { stdio: 'pipe', timeout: 15000 });
    return r.status === 0;
  } catch { return false; }
}

let cachedBin = null; // 校验过的引擎路径：yt-dlp 是打包二进制，启动较慢，不能每秒重复 spawnSync 校验
function resolveYtdlp() {
  if (cachedBin) return cachedBin;
  if (fs.existsSync(YTDLP_BIN) && works(YTDLP_BIN)) return (cachedBin = YTDLP_BIN);
  const sys = IS_WIN ? 'yt-dlp.exe' : 'yt-dlp';
  if (works(sys)) return (cachedBin = sys);
  return null;
}

function downloadFile(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'local-video-library' },
      timeout: 300000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects > 5) return reject(new Error('重定向次数过多'));
        return resolve(downloadFile(res.headers.location, dest, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const out = fs.createWriteStream(dest);
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve()));
      out.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('下载超时（5分钟）')));
    req.on('error', reject);
  });
}

async function ensureEngine() {
  const bin = resolveYtdlp();
  if (bin) { engineReady = 'ok'; engineMsg = ''; return bin; }
  if (engineReady === 'preparing') return null;
  engineReady = 'preparing';
  engineMsg = '正在下载 yt-dlp 引擎（约 15MB，仅首次需要）…';
  log(engineMsg);
  try { fs.mkdirSync(BIN_DIR, { recursive: true }); } catch {}
  let lastErr = null;
  for (const src of DL_SOURCES) {
    try {
      log('尝试下载源：', src);
      await downloadFile(src, YTDLP_BIN + '.tmp');
      fs.renameSync(YTDLP_BIN + '.tmp', YTDLP_BIN);
      try { fs.chmodSync(YTDLP_BIN, 0o755); } catch {}
      if (works(YTDLP_BIN)) {
        cachedBin = YTDLP_BIN;
        engineReady = 'ok'; engineMsg = '';
        log('yt-dlp 引擎就绪');
        return YTDLP_BIN;
      }
      lastErr = new Error('下载的文件无法运行');
    } catch (e) { lastErr = e; log('该源失败：', e.message); }
  }
  try { fs.unlinkSync(YTDLP_BIN + '.tmp'); } catch {}
  cachedBin = null;
  engineReady = 'failed';
  engineMsg = 'yt-dlp 引擎下载失败：' + (lastErr ? lastErr.message : '未知错误') + '。可手动下载 yt-dlp 放入 server/bin/ 目录后重试。';
  log(engineMsg);
  return null;
}

// ---------- 设置 ----------
function defaultDir() { return path.join(ROOT, 'downloads'); }

/** 归一化路径用于比较（Windows 下大小写不敏感） */
function normPath(p) {
  const r = path.resolve(p);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

function getSettings() {
  let maxc = parseInt(stmts.getSetting.get('dl_concurrent')?.value || '3', 10);
  if (!Number.isFinite(maxc)) maxc = 3;
  maxc = Math.min(10, Math.max(1, maxc));
  const cookies = stmts.getSetting.get('dl_cookies')?.value || '';
  const dir = stmts.getSetting.get('dl_dir')?.value || defaultDir();
  // 手动粘贴的链接也按作者名建子文件夹（默认开启；下载后从视频元数据识别UP主）
  const authorSubdir = stmts.getSetting.get('dl_author_subdir')?.value !== '0';
  return { max_concurrent: maxc, cookies, dir, author_subdir: authorSubdir };
}

/** 校验下载目录可用（不存在则尝试创建，并做写入测试）。
 *  注意：先检查最近的已存在祖先目录是否可写，再递归创建——
 *  直接 mkdirSync(recursive) 遇到 /proc 这类特殊文件系统可能死循环卡死进程。 */
function validateDir(dir) {
  try {
    if (!fs.existsSync(dir)) {
      let anc = dir;
      while (!fs.existsSync(anc)) {
        const p = path.dirname(anc);
        if (p === anc) return '目录不存在且无法创建';
        anc = p;
      }
      fs.accessSync(anc, fs.constants.W_OK); // 祖先不可写（如 /proc）→ 直接报错，不尝试创建
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return null;
  } catch (e) {
    return '目录不可用：' + e.message;
  }
}

function saveSettings({ max_concurrent, cookies, dir, author_subdir }) {
  if (max_concurrent != null) {
    const n = Math.min(10, Math.max(1, parseInt(max_concurrent, 10) || 3));
    stmts.setSetting.run('dl_concurrent', String(n));
  }
  if (cookies != null) stmts.setSetting.run('dl_cookies', cookies === 'firefox' ? 'firefox' : '');
  if (author_subdir != null) stmts.setSetting.run('dl_author_subdir', author_subdir ? '1' : '0');
  if (dir != null && String(dir).trim()) {
    const d = String(dir).trim();
    const err = validateDir(d);
    if (err) throw new Error(err);
    stmts.setSetting.run('dl_dir', d);
  }
}

// ---------- 任务调度 ----------
function addTasks(urls, author) {
  const now = Date.now();
  // 作者名转安全文件夹名（中文保留明文，仅替换文件系统非法字符）
  const authorDir = sanitizeFolderName(author || '');
  const existing = new Set(stmts.allDownloads.all().map(t => t.url));
  let added = 0, dup = 0;
  const tx = db.transaction((list) => {
    for (const u of list) {
      if (existing.has(u)) { dup++; continue; }
      stmts.addDownload.run(u, authorDir, now, now);
      existing.add(u);
      added++;
    }
  });
  tx(urls);
  return { added, dup, author: authorDir };
}

function tick() {
  const s = getSettings();
  if (running.size >= s.max_concurrent) return;
  if (engineReady !== 'ok') {
    if (stmts.nextPendingDownload.get()) ensureEngine();
    return;
  }
  const bin = resolveYtdlp();
  if (!bin) { engineReady = null; return; }
  while (running.size < s.max_concurrent) {
    const t = stmts.nextPendingDownload.get();
    if (!t) break;
    startTask(t, bin, s);
  }
}

const RE_PCT = /\[download\]\s+([\d.]+)%/;
const RE_SPEED = /\bat\s+([\d.]+\s*[KMG]?i?B\/s)/;

function startTask(task, bin, settings) {
  const dir = settings.dir;
  // UP主提取加入的任务：下载目录作为母目录，视频自动存入以作者命名的子文件夹
  const outDir = task.author ? path.join(dir, task.author) : dir;
  const dirErr = validateDir(outDir);
  if (dirErr) {
    stmts.setDownloadState.run('failed', 0, '', '下载目录不可写（' + dirErr + '），请在下载页修改目录', task.title || '', Date.now(), task.id);
    return;
  }
  const args = [
    '--newline', '--no-playlist', '--no-warnings',
    '--ffmpeg-location', FFMPEG,
    // 通用提取器启用浏览器指纹伪装，绕过 Cloudflare 等反爬挑战（否则报 403 anti-bot challenge）
    '--extractor-args', 'generic:impersonate',
    '-f', 'bv*+ba/b',
    '--merge-output-format', 'mp4',
    '-o', path.join(outDir, '%(title).100s.%(ext)s'),
    '--print', 'after_move:filepath',
    task.url,
  ];
  // 手动粘贴的链接（无作者信息）：让 yt-dlp 顺带输出 UP 主名，下载完成后按作者归档子文件夹
  const autoAuthor = !task.author && settings.author_subdir;
  if (autoAuthor) args.splice(args.length - 1, 0,
    '--print', 'video:KIMI_UPLOADER=%(uploader)s',
    '--print', 'after_move:KIMI_UPLOADER=%(uploader)s');
  if (settings.cookies === 'firefox') args.push('--cookies-from-browser', 'firefox');

  stmts.setDownloadState.run('running', 0, '', '', task.title || '', Date.now(), task.id);
  let child;
  try {
    child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) {
    stmts.setDownloadState.run('failed', 0, '', '启动 yt-dlp 失败：' + e.message, task.title || '', Date.now(), task.id);
    return;
  }
  running.set(task.id, child);

  let errTail = '';
  let outPath = '';
  let uploader = '';
  let title = task.title || '';
  let lastErr = '';

  let outBuf = ''; // 行缓冲：跨 chunk 的半行留到下次拼接，避免长输出时丢行
  child.stdout.on('data', (buf) => {
    const parts = (outBuf + buf.toString('utf8')).split(/\r?\n/);
    outBuf = parts.pop(); // 最后一段可能是半行
    const lines = parts;
    for (const line of lines) {
      if (!line) continue;
      const mp = RE_PCT.exec(line);
      if (mp) {
        const ms = RE_SPEED.exec(line);
        stmts.setDownloadState.run('running', parseFloat(mp[1]) || 0, ms ? ms[1] : '', '', title, Date.now(), task.id);
        continue;
      }
      if (line.startsWith('[download] Destination:')) {
        const f = line.replace('[download] Destination:', '').trim();
        title = path.basename(f).replace(/\.[^.]+$/, '');
        continue;
      }
      if (/^\[Merger\]/.test(line) || /^\[FixupM3u8\]/.test(line) || /^\[ExtractAudio\]/.test(line)) {
        stmts.setDownloadState.run('running', 99, '正在合并/转封装', '', title, Date.now(), task.id);
        continue;
      }
      // --print 输出的 UP 主名（手动链接自动归档用）
      if (line.startsWith('KIMI_UPLOADER=')) {
        const u = line.slice('KIMI_UPLOADER='.length).trim();
        if (u && u !== uploader) { uploader = u; if (!/^(NA|none|null)$/i.test(u)) log(`任务 #${task.id} 识别到UP主：${u}`); }
        continue;
      }
      // 非 [xxx] 前缀的裸行：多半是 --print 输出的最终文件路径
      if (!line.startsWith('[') && line.includes(path.sep)) outPath = line.trim();
    }
  });
  child.stderr.on('data', (buf) => {
    const s = buf.toString('utf8');
    errTail = (errTail + s).slice(-2000);
    const m = /ERROR:\s*(.+)/.exec(s);
    if (m) lastErr = m[1].trim();
  });
  child.on('error', (e) => {
    running.delete(task.id);
    stmts.setDownloadState.run('failed', 0, '', '进程错误：' + e.message, title, Date.now(), task.id);
  });
  child.on('close', (code) => {
    running.delete(task.id);
    const cur = stmts.getDownload.get(task.id);
    if (!cur || cur.status === 'canceled') return; // 已被用户取消
    if (code === 0) {
      const fp = outPath && fs.existsSync(outPath) ? outPath : '';
      finishOk(task.id, fp, title, outDir, autoAuthor ? uploader : '');
    } else {
      const msg = lastErr || ('yt-dlp 退出码 ' + code);
      stmts.setDownloadState.run('failed', 0, '', msg, title, Date.now(), task.id);
      log(`任务 #${task.id} 失败：`, msg, errTail.slice(-400));
    }
  });
  log(`任务 #${task.id} 开始：${task.url}`);
}

async function finishOk(id, filePath, title, dir, uploader) {
  // 找不到输出路径时，回退：扫描本次输出目录（含作者子文件夹）里最新修改的视频文件
  if (!filePath) {
    try {
      const files = fs.readdirSync(dir)
        .filter(f => /\.(mp4|mkv|webm|avi|mov|flv|ts|m4v)$/i.test(f))
        .map(f => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs }))
        .sort((a, b) => b.m - a.m);
      if (files[0] && Date.now() - files[0].m < 10 * 60 * 1000) filePath = path.join(dir, files[0].f);
    } catch {}
  }
  // 手动粘贴的链接：下载完成后按 yt-dlp 识别到的 UP 主名移入作者子文件夹
  // （移动失败/重名/识别不到时留在母目录，不影响下载本身）
  if (filePath && uploader && !/^(NA|none|null)$/i.test(uploader)) {
    const sub = sanitizeFolderName(uploader);
    if (sub) {
      const targetDir = path.join(dir, sub);
      const target = path.join(targetDir, path.basename(filePath));
      if (!fs.existsSync(target) && !stmts.getVideoByPath.get(target)) {
        try {
          fs.mkdirSync(targetDir, { recursive: true });
          fs.renameSync(filePath, target);
          log('按作者归档：', sub, '←', path.basename(filePath));
          filePath = target;
        } catch (e) { log('按作者归档失败（保留在母目录）：', e.message); }
      }
    }
  }
  let videoId = 0;
  if (filePath && fs.existsSync(filePath)) {
    filePath = renameToClean(filePath); // 去掉站点标题自带的「 (1)」尾巴等
    try { videoId = await ingestFile(filePath) || 0; } catch (e) { log('入库失败：', e.message); }
    // 原始链接持久化到视频记录：即使之后「清除已完成记录」，播放页仍能跳回源网页
    if (videoId) {
      try {
        const task = stmts.getDownload.get(id);
        if (task?.url) stmts.setSourceUrl.run(task.url, videoId);
      } catch {}
    }
  }
  let t = title || (filePath ? path.basename(filePath).replace(/\.[^.]+$/, '') : '');
  t = cleanStem(t) || t;
  stmts.setDownloadState.run('done', 100, '', '', t, Date.now(), id);
  if (filePath) stmts.setDownloadFile.run(filePath, videoId, Date.now(), id);
  log(`任务 #${id} 完成：${t}${videoId ? '（已入库 #' + videoId + '）' : ''}`);
}

async function ingestFile(absPath) {
  // 视频实际所在目录（用于展示，保留 UP主子文件夹名，如 下载目录\作者名）
  const dir = path.dirname(absPath);
  // 1) 文件夹登记统一用『下载母目录』：UP主子文件夹不再单独登记为文件夹，
  //    避免管理页文件夹列表被大量下载子文件夹占满（母目录已递归包含它们）
  const base = path.resolve(getSettings().dir);
  const baseN = normPath(base);
  const pN = normPath(absPath);
  const topDir = (pN === baseN || pN.startsWith(baseN + path.sep)) ? base : dir;
  const topN = normPath(topDir);
  if (!stmts.allFolders.all().some(f => normPath(f.path) === topN)) stmts.addFolder.run(topDir, Date.now());
  // 2) 已存在则直接返回
  const existed = stmts.getVideoByPath.get(absPath);
  if (existed) return existed.id;
  // 3) 复用扫描器的入库逻辑（探测+缩略图）
  const folder = stmts.allFolders.all().find(f => normPath(f.path) === topN);
  const st = fs.statSync(absPath);
  const now = Date.now();
  stmts.upsertVideo.run({
    folder_id: folder ? folder.id : null,
    path: absPath,
    filename: path.basename(absPath),
    ext: path.extname(absPath).toLowerCase().slice(1),
    size: st.size,
    mtime: Math.floor(st.mtimeMs),
    dir,
    dir_name: path.basename(dir),
    dir_parent: path.basename(path.dirname(dir)),
    now,
  });
  const row = stmts.getVideoByPath.get(absPath);
  if (!row) return null;
  const meta = await probe(absPath);
  let duration = 0;
  if (meta) {
    stmts.setMeta.run(meta.duration, meta.width, meta.height, meta.vcodec, meta.acodec, meta.vfr, meta.fps, row.id);
    duration = meta.duration;
  }
  await makeThumbnail(absPath, path.join(THUMB_DIR, row.id + '.jpg'), duration);
  return row.id;
}

function cancelTask(id) {
  const child = running.get(id);
  const t = stmts.getDownload.get(id);
  if (!t) return false;
  if (child) { try { child.kill(); } catch {} running.delete(id); }
  if (t.status === 'running' || t.status === 'pending') {
    stmts.setDownloadState.run('canceled', 0, '', '', t.title || '', Date.now(), id);
  }
  return true;
}

/** 清理文件名片段：去掉早期版本附加的「 [id]」后缀，
 *  以及部分站点给所有视频标题统一带的「 (1)」「（1）」尾巴（站点标记，不是剧集号） */
function cleanStem(stem) {
  return String(stem || '')
    .trim()                                // 先去掉首尾空白，保证下面的 $ 匹配
    .replace(/\s+\[[^\[\]]+\]$/, '')   // 标题 [id]
    .replace(/[\s　]*[（(]1[）)]$/, '')     // 标题 (1) / 标题（1）
    .trim();
}

/** 尝试把文件重命名为清理后的名称；成功返回新路径，冲突/失败返回原路径 */
function renameToClean(filePath) {
  const dir = path.dirname(filePath);
  const ext = path.extname(filePath);
  const stem = path.basename(filePath, ext);
  const clean = cleanStem(stem);
  if (!clean || clean === stem) return filePath;
  const newPath = path.join(dir, clean + ext);
  if (fs.existsSync(newPath) || stmts.getVideoByPath.get(newPath)) return filePath; // 防重名覆盖
  try {
    fs.renameSync(filePath, newPath);
    log('文件名清理：', stem + ext, '→', clean + ext);
    return newPath;
  } catch (e) { log('文件名清理失败（已跳过）：', e.message); return filePath; }
}

/** 一次性清理：早期版本下载的文件名带「 [id]」后缀，重命名为干净名称并同步库记录 */
function cleanLegacyNames() {
  let rows;
  try {
    rows = db.prepare("SELECT id, file_path FROM download_tasks WHERE file_path != ''").all();
  } catch { return; }
  const updVideo = db.prepare('UPDATE videos SET path = ?, filename = ? WHERE path = ?');
  const updTask = db.prepare('UPDATE download_tasks SET file_path = ? WHERE id = ?');
  for (const t of rows) {
    try {
      const oldPath = t.file_path;
      if (!oldPath || !fs.existsSync(oldPath)) continue;
      const newPath = renameToClean(oldPath);
      if (newPath === oldPath) continue;
      updVideo.run(newPath, path.basename(newPath), oldPath);
      updTask.run(newPath, t.id);
    } catch (e) { log('文件名清理失败（已跳过）：', e.message); }
  }
}

/** 一次性迁移（幂等）：
 *  1) 把下载母目录下以 UP主 命名的子文件夹各自登记的记录合并回母目录，
 *     避免管理页文件夹列表被大量子文件夹占满（母目录已递归包含它们）；
 *  2) 修正「所在文件夹」被误记为下载母目录的记录，保证播放页仍显示真实子文件夹名。 */
function migrateDownloadFolders() {
  try {
    const base = path.resolve(getSettings().dir);
    const baseN = normPath(base);
    const baseName = path.basename(base);
    const folders = stmts.allFolders.all();

    // 1) 子文件夹合并回母目录
    const subs = folders.filter(f => {
      const p = normPath(f.path);
      return p !== baseN && p.startsWith(baseN + path.sep);
    });
    if (subs.length) {
      let baseFolder = folders.find(f => normPath(f.path) === baseN);
      if (!baseFolder) {
        stmts.addFolder.run(base, Date.now());
        baseFolder = stmts.allFolders.all().find(f => normPath(f.path) === baseN);
      }
      if (baseFolder) {
        const reattach = db.prepare('UPDATE videos SET folder_id = ? WHERE folder_id = ?');
        for (const f of subs) {
          reattach.run(baseFolder.id, f.id);
          stmts.removeFolder.run(f.id);
        }
        log(`已合并 ${subs.length} 个下载子文件夹到母目录：${base}`);
      }
    }

    // 2) 修正视频「所在文件夹」显示（早前版本误把母目录写成了视频所在目录）
    const bad = db.prepare('SELECT id, path FROM videos WHERE dir_name = ?').all(baseName);
    const upd = db.prepare('UPDATE videos SET dir = ?, dir_name = ?, dir_parent = ? WHERE id = ?');
    let fixed = 0;
    for (const r of bad) {
      const d = path.dirname(r.path);
      if (path.basename(d) === baseName) continue; // 确实位于母目录，无需修正
      upd.run(d, path.basename(d), path.basename(path.dirname(d)), r.id);
      fixed++;
    }
    if (fixed) log(`已修正 ${fixed} 个下载视频的所在文件夹显示`);
  } catch (e) { log('下载文件夹迁移失败（已跳过）：', e.message); }
}

function start() {
  if (timer) return;
  try { cleanLegacyNames(); } catch (e) { log('文件名清理异常：', e.message); }
  try { migrateDownloadFolders(); } catch (e) { log('下载文件夹迁移异常：', e.message); }
  // 上次进程退出时未完成的「下载中」子进程已不存在，重置为排队，避免任务永久卡住
  try {
    db.prepare("UPDATE download_tasks SET status = 'pending', percent = 0, speed = '', updated_at = ? WHERE status = 'running'").run(Date.now());
  } catch (e) { log('重置中断任务异常：', e.message); }
  ensureEngine();
  timer = setInterval(() => { try { tick(); } catch (e) { log('调度异常：', e.message); } }, 1000);
  timer.unref();
}

/** 文件是否存在：结果缓存 30 秒，避免每次轮询对上千条任务重复做磁盘 stat */
const existsCache = new Map();
function fileExistsCached(p) {
  const now = Date.now();
  const c = existsCache.get(p);
  if (c && now - c.at < 30000) return c.ok;
  const ok = fs.existsSync(p);
  existsCache.set(p, { ok, at: now });
  return ok;
}

/** 给任务列表补充「库中是否已存在相同视频」信息（大小+时长都相同的其他视频）
 *  批量查询：不论任务多少都只查 2 次数据库，避免每 1.5 秒上千次同步查询 */
function attachDupInfo(tasks) {
  const done = tasks.filter(t => t.status === 'done' && t.video_id);
  if (!done.length) return tasks.map(t => ({ ...t, file_exists: false, dups: [] }));

  const ids = [...new Set(done.map(t => t.video_id))];
  const ph = ids.map(() => '?').join(',');

  const vids = db.prepare(`SELECT id, size, duration, missing FROM videos WHERE id IN (${ph})`).all(...ids);
  const vmap = new Map(vids.map(v => [v.id, v]));

  const dupRows = db.prepare(`
    SELECT v.id AS self, d.id, d.filename, d.path
    FROM videos v JOIN videos d
      ON d.missing = 0 AND d.id != v.id AND d.size = v.size AND ABS(d.duration - v.duration) < 0.15
    WHERE v.id IN (${ph}) AND v.size > 0 AND v.duration > 0
  `).all(...ids);
  const dupMap = new Map();
  for (const r of dupRows) {
    if (!dupMap.has(r.self)) dupMap.set(r.self, []);
    dupMap.get(r.self).push({ id: r.id, filename: r.filename, path: r.path });
  }

  return tasks.map(t => {
    if (t.status !== 'done' || !t.video_id) return { ...t, file_exists: false, dups: [] };
    const v = vmap.get(t.video_id);
    const file_exists = !!(v && !v.missing && t.file_path && fileExistsCached(t.file_path));
    const dups = v && file_exists && v.size > 0 && v.duration > 0 ? (dupMap.get(v.id) || []) : [];
    return { ...t, file_exists, dups };
  });
}

function status() {
  return {
    engine: engineReady || (resolveYtdlp() ? 'ok' : 'none'),
    engineMsg,
    running: running.size,
    settings: getSettings(),
    tasks: attachDupInfo(stmts.allDownloads.all()),
  };
}

module.exports = { start, status, addTasks, saveSettings, cancelTask, ensureEngine };
