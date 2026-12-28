/**
 * 数据库层：SQLite（better-sqlite3），单文件存储，无需安装数据库服务。
 * 数据文件位于项目 data/library.db，缩略图缓存位于 data/thumbnails/，
 * 转码缓存位于 data/transcoded/。
 */
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const THUMB_DIR = path.join(DATA_DIR, 'thumbnails');
const TRANSCODED_DIR = path.join(DATA_DIR, 'transcoded');
fs.mkdirSync(THUMB_DIR, { recursive: true });
fs.mkdirSync(TRANSCODED_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'library.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  added_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
  path TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL,
  ext TEXT NOT NULL,
  size INTEGER DEFAULT 0,
  duration REAL DEFAULT 0,
  width INTEGER DEFAULT 0,
  height INTEGER DEFAULT 0,
  mtime INTEGER DEFAULT 0,
  added_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  missing INTEGER DEFAULT 0,
  favorite INTEGER DEFAULT 0,
  note TEXT DEFAULT '',
  dir TEXT DEFAULT '',
  dir_name TEXT DEFAULT '',
  dir_parent TEXT DEFAULT '',
  vcodec TEXT DEFAULT '',
  acodec TEXT DEFAULT '',
  vfr INTEGER DEFAULT -1,
  fps REAL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_videos_filename ON videos(filename);
CREATE INDEX IF NOT EXISTS idx_videos_favorite ON videos(favorite);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  color TEXT DEFAULT '#3b82f6'
);

CREATE TABLE IF NOT EXISTS video_tags (
  video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  UNIQUE(video_id, tag_id)
);

CREATE TABLE IF NOT EXISTS progress (
  video_id INTEGER PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
  position REAL DEFAULT 0,
  duration REAL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id INTEGER REFERENCES videos(id) ON DELETE CASCADE,
  watched_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history_time ON history(watched_at DESC);

/* 收藏夹（与单开关的「收藏」并存互不影响） */
CREATE TABLE IF NOT EXISTS playlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS playlist_items (
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  position REAL NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  UNIQUE(playlist_id, video_id)
);
CREATE INDEX IF NOT EXISTS idx_playlist_items ON playlist_items(playlist_id, position);
CREATE TABLE IF NOT EXISTS download_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  title TEXT DEFAULT '',
  status TEXT DEFAULT 'pending',
  percent REAL DEFAULT 0,
  speed TEXT DEFAULT '',
  error TEXT DEFAULT '',
  file_path TEXT DEFAULT '',
  video_id INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_download_tasks ON download_tasks(status, id);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
/* v2.10：UP主提取的站点规则（可在下载页增删改） */
CREATE TABLE IF NOT EXISTS extract_sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  hosts TEXT NOT NULL,
  page_style TEXT NOT NULL DEFAULT 'auto',
  page_param TEXT DEFAULT 'page',
  first_path TEXT DEFAULT '',
  paged_path TEXT DEFAULT '',
  author_param TEXT DEFAULT 'author',
  link_pattern TEXT NOT NULL,
  delay_ms INTEGER DEFAULT 0,
  max_pages INTEGER DEFAULT 0,
  enabled INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL
);
`);

/* ---------- 旧版本数据库自动迁移：补齐 v2 新增字段 ---------- */
{
  const cols = db.pragma('table_info(videos)').map(c => c.name);
  if (!cols.includes('dir')) db.exec("ALTER TABLE videos ADD COLUMN dir TEXT DEFAULT ''");
  if (!cols.includes('dir_name')) db.exec("ALTER TABLE videos ADD COLUMN dir_name TEXT DEFAULT ''");
  if (!cols.includes('dir_parent')) db.exec("ALTER TABLE videos ADD COLUMN dir_parent TEXT DEFAULT ''");
  if (!cols.includes('vcodec')) db.exec("ALTER TABLE videos ADD COLUMN vcodec TEXT DEFAULT ''");
  if (!cols.includes('acodec')) db.exec("ALTER TABLE videos ADD COLUMN acodec TEXT DEFAULT ''");
  // vfr: 1=可变帧率(需要恒定帧率修复) 0=恒定帧率 -1=未探测(旧库触发重探测)
  if (!cols.includes('vfr')) db.exec('ALTER TABLE videos ADD COLUMN vfr INTEGER DEFAULT -1');
  if (!cols.includes('fps')) db.exec('ALTER TABLE videos ADD COLUMN fps REAL DEFAULT 0');
  // 回填 dir（取文件所在目录）
  const rows = db.prepare("SELECT id, path FROM videos WHERE dir = '' OR dir IS NULL").all();
  const upd = db.prepare('UPDATE videos SET dir = ? WHERE id = ?');
  const fill = db.transaction(rs => { for (const r of rs) upd.run(path.dirname(r.path), r.id); });
  if (rows.length) fill(rows);

  // 回填 dir_name（所在文件夹名）/ dir_parent（上一级文件夹名），用于按文件夹名搜索
  const nameRows = db.prepare("SELECT id, path FROM videos WHERE dir_name = '' OR dir_name IS NULL").all();
  const updName = db.prepare('UPDATE videos SET dir_name = ?, dir_parent = ? WHERE id = ?');
  const fillNames = db.transaction(rs => {
    for (const r of rs) {
      const d = path.dirname(r.path);
      updName.run(path.basename(d), path.basename(path.dirname(d)), r.id);
    }
  });
  if (nameRows.length) fillNames(nameRows);
}

/* v2.7.1：videos 增加 source_url（下载入库视频的原始链接，独立于下载任务记录，清除记录后仍保留） */
{
  const vcols = db.pragma('table_info(videos)').map(c => c.name);
  if (!vcols.includes('source_url')) db.exec("ALTER TABLE videos ADD COLUMN source_url TEXT DEFAULT ''");
  // 回填：把下载任务表里的链接抄到视频记录上
  db.exec(`UPDATE videos SET source_url = (
    SELECT url FROM download_tasks WHERE download_tasks.video_id = videos.id AND url != '' ORDER BY id DESC LIMIT 1
  ) WHERE source_url = '' AND EXISTS (
    SELECT 1 FROM download_tasks WHERE download_tasks.video_id = videos.id AND url != ''
  )`);
}

/* v2.7：download_tasks 增加 video_id（下载完成入库后的视频 id，用于「已在库中」判断） */
{
  const dcols = db.pragma('table_info(download_tasks)').map(c => c.name);
  if (dcols.length && !dcols.includes('video_id')) db.exec('ALTER TABLE download_tasks ADD COLUMN video_id INTEGER DEFAULT 0');
}

/* v2.10：download_tasks 增加 author（UP主提取加入的任务记录作者名，下载时按作者建子文件夹） */
{
  const dcols = db.pragma('table_info(download_tasks)').map(c => c.name);
  if (dcols.length && !dcols.includes('author')) db.exec("ALTER TABLE download_tasks ADD COLUMN author TEXT DEFAULT ''");
}

/* v2.10：站点规则首次运行播种（两条内置规则 + 一条通用兜底，均可在下载页修改/删除） */
{
  const n = db.prepare('SELECT COUNT(*) c FROM extract_sites').get().c;
  if (n === 0) {
    const now = Date.now();
    const ins = db.prepare(`INSERT INTO extract_sites
      (name, hosts, page_style, page_param, first_path, paged_path, author_param, link_pattern, delay_ms, max_pages, enabled, created_at)
      VALUES (@name, @hosts, @page_style, @page_param, @first_path, @paged_path, @author_param, @link_pattern, @delay_ms, @max_pages, 1, @now)`);
    ins.run({ name: 'TypeA（user-N.htm 翻页）', hosts: 'aaa.tv', page_style: 'path', page_param: 'page',
      first_path: '/user.htm', paged_path: '/user-{n}.htm', author_param: 'author',
      link_pattern: 'href=["\'](video-\\d+\\.htm)["\']', delay_ms: 800, max_pages: 100, now });
    ins.run({ name: 'TypeB（?page=N 翻页）', hosts: 'bbb.com', page_style: 'query', page_param: 'page',
      first_path: '', paged_path: '', author_param: 'author',
      link_pattern: 'href=["\'](/video/view/[a-f0-9]+)["\']', delay_ms: 800, max_pages: 100, now });
    ins.run({ name: '通用兜底（自动识别，任意站点）', hosts: '*', page_style: 'auto', page_param: 'page',
      first_path: '', paged_path: '', author_param: 'author',
      link_pattern: 'href=["\'](video-[\\w-]+\\.htm)["\']\nhref=["\'](/video/view/[\\w-]+)["\']',
      delay_ms: 0, max_pages: 100, now });
  }
}

/* 索引必须在迁移（补列）之后创建，否则老库会因列不存在而启动失败 */
db.exec('CREATE INDEX IF NOT EXISTS idx_videos_dir ON videos(dir)');

/* 历史去重：同一视频只保留最近一条（修复反复写入导致的历史刷屏），
   并建立唯一索引，使 write 走 UPSERT 而不是无限插入 */
db.exec('DELETE FROM history WHERE id NOT IN (SELECT MAX(id) FROM history GROUP BY video_id)');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_history_video ON history(video_id)');

/* 标签自动配色：按名称哈希从调色板取色，同名标签颜色稳定 */
const TAG_PALETTE = [
  '#f43f5e', '#ec4899', '#d946ef', '#a855f7', '#8b5cf6', '#6366f1',
  '#0ea5e9', '#14b8a6', '#22c55e', '#eab308', '#f59e0b', '#f97316',
];
function hashColor(name) {
  let h = 5381;
  for (let i = 0; i < name.length; i++) h = ((h << 5) + h + name.charCodeAt(i)) >>> 0;
  return TAG_PALETTE[h % TAG_PALETTE.length];
}

/* 一次性配色迁移：把仍是默认蓝（或空）的旧标签按名称重新配色 */
{
  const legacy = db.prepare("SELECT id, name FROM tags WHERE color IS NULL OR color = '' OR color = '#3b82f6'").all();
  if (legacy.length) {
    const setColor = db.prepare('UPDATE tags SET color = ? WHERE id = ?');
    db.transaction(rows => { for (const r of rows) setColor.run(hashColor(r.name), r.id); })(legacy);
  }
}

const stmts = {
  allFolders: db.prepare('SELECT * FROM folders ORDER BY added_at'),
  addFolder: db.prepare('INSERT OR IGNORE INTO folders (path, added_at) VALUES (?, ?)'),
  removeFolder: db.prepare('DELETE FROM folders WHERE id = ?'),

  upsertVideo: db.prepare(`
    INSERT INTO videos (folder_id, path, filename, ext, size, mtime, added_at, last_seen_at, missing, dir, dir_name, dir_parent)
    VALUES (@folder_id, @path, @filename, @ext, @size, @mtime, @now, @now, 0, @dir, @dir_name, @dir_parent)
    ON CONFLICT(path) DO UPDATE SET
      folder_id = @folder_id, size = @size, mtime = @mtime,
      last_seen_at = @now, missing = 0, dir = @dir, dir_name = @dir_name, dir_parent = @dir_parent
  `),
  getVideoByPath: db.prepare('SELECT * FROM videos WHERE path = ?'),
  // 搬迁重连：按 文件名+大小 找候选记录（扫描器里再过滤掉本次已扫到的路径、比对时长）
  byNameSize: db.prepare('SELECT * FROM videos WHERE filename = ? AND size = ?'),
  relinkVideo: db.prepare(`
    UPDATE videos SET folder_id = @folder_id, path = @path, dir = @dir, dir_name = @dir_name,
      dir_parent = @dir_parent, size = @size, mtime = @mtime, last_seen_at = @now, missing = 0
    WHERE id = @id
  `),
  relinkDownloadPath: db.prepare('UPDATE download_tasks SET file_path = ? WHERE video_id = ?'),
  getVideo: db.prepare('SELECT * FROM videos WHERE id = ?'),
  markMissingSince: db.prepare('UPDATE videos SET missing = 1 WHERE last_seen_at < ? AND missing = 0'),
  deleteMissing: db.prepare('DELETE FROM videos WHERE missing = 1'),
  setMeta: db.prepare('UPDATE videos SET duration = ?, width = ?, height = ?, vcodec = ?, acodec = ?, vfr = ?, fps = ? WHERE id = ?'),
  patchVideo: db.prepare(`
    UPDATE videos SET
      favorite = COALESCE(@favorite, favorite),
      note = COALESCE(@note, note)
    WHERE id = @id
  `),

  allTags: db.prepare(`
    SELECT t.*, COUNT(vt.video_id) AS video_count
    FROM tags t LEFT JOIN video_tags vt ON vt.tag_id = t.id
    GROUP BY t.id ORDER BY video_count DESC, t.name COLLATE NOCASE
  `),
  getTag: db.prepare('SELECT * FROM tags WHERE id = ?'),
  getTagByName: db.prepare('SELECT * FROM tags WHERE name = ?'),
  addTag: db.prepare('INSERT OR IGNORE INTO tags (name, color) VALUES (?, ?)'),
  renameTag: db.prepare('UPDATE tags SET name = ? WHERE id = ?'),
  updateTag: db.prepare('UPDATE tags SET name = ?, color = ? WHERE id = ?'),
  linkTag: db.prepare('INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)'),
  unlinkTag: db.prepare('DELETE FROM video_tags WHERE video_id = ? AND tag_id = ?'),
  tagsForVideo: db.prepare(`
    SELECT t.id, t.name, t.color FROM tags t
    JOIN video_tags vt ON vt.tag_id = t.id WHERE vt.video_id = ? ORDER BY t.name
  `),
  deleteTag: db.prepare('DELETE FROM tags WHERE id = ?'),

  getProgress: db.prepare('SELECT * FROM progress WHERE video_id = ?'),
  setProgress: db.prepare(`
    INSERT INTO progress (video_id, position, duration, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(video_id) DO UPDATE SET position = excluded.position,
      duration = excluded.duration, updated_at = excluded.updated_at
  `),
  addHistory: db.prepare(`
    INSERT INTO history (video_id, watched_at) VALUES (?, ?)
    ON CONFLICT(video_id) DO UPDATE SET watched_at = excluded.watched_at
  `),
  deleteHistory: db.prepare('DELETE FROM history WHERE id = ?'),
  clearHistory: db.prepare('DELETE FROM history'),

  /* 收藏夹 */
  addPlaylist: db.prepare('INSERT INTO playlists (name, created_at) VALUES (?, ?)'),
  renamePlaylist: db.prepare('UPDATE playlists SET name = ? WHERE id = ?'),
  deletePlaylist: db.prepare('DELETE FROM playlists WHERE id = ?'),
  getPlaylist: db.prepare('SELECT * FROM playlists WHERE id = ?'),
  allPlaylists: db.prepare(`
    SELECT p.*, COUNT(pi.video_id) AS video_count,
      (SELECT pi2.video_id FROM playlist_items pi2 WHERE pi2.playlist_id = p.id ORDER BY pi2.position LIMIT 1) AS cover_id
    FROM playlists p LEFT JOIN playlist_items pi ON pi.playlist_id = p.id
    GROUP BY p.id ORDER BY p.created_at DESC
  `),
  playlistItems: db.prepare(`
    SELECT v.*, pi.position AS pl_position, p2.position AS prog_position, p2.duration AS prog_duration
    FROM playlist_items pi
    JOIN videos v ON v.id = pi.video_id
    LEFT JOIN progress p2 ON p2.video_id = v.id
    WHERE pi.playlist_id = ? ORDER BY pi.position
  `),
  addToPlaylist: db.prepare(`
    INSERT INTO playlist_items (playlist_id, video_id, position, added_at)
    VALUES (?, ?, COALESCE((SELECT MAX(position) FROM playlist_items WHERE playlist_id = ?), 0) + 1, ?)
  `),
  removeFromPlaylist: db.prepare('DELETE FROM playlist_items WHERE playlist_id = ? AND video_id = ?'),
  setItemPosition: db.prepare('UPDATE playlist_items SET position = ? WHERE playlist_id = ? AND video_id = ?'),
  playlistsOfVideo: db.prepare('SELECT playlist_id FROM playlist_items WHERE video_id = ?'),

  randomVideo: db.prepare('SELECT id FROM videos WHERE missing = 0 ORDER BY RANDOM() LIMIT 1'),
};

/* ---------- v2.7 批量下载 ---------- */
Object.assign(stmts, {
  addDownload: db.prepare("INSERT INTO download_tasks (url, author, status, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)"),
  allDownloads: db.prepare('SELECT * FROM download_tasks ORDER BY id DESC LIMIT 1000'),
  getDownload: db.prepare('SELECT * FROM download_tasks WHERE id = ?'),
  nextPendingDownload: db.prepare("SELECT * FROM download_tasks WHERE status = 'pending' ORDER BY id LIMIT 1"),
  setDownloadState: db.prepare('UPDATE download_tasks SET status = ?, percent = ?, speed = ?, error = ?, title = ?, updated_at = ? WHERE id = ?'),
  setDownloadFile: db.prepare('UPDATE download_tasks SET file_path = ?, video_id = ?, updated_at = ? WHERE id = ?'),
  deleteDownload: db.prepare('DELETE FROM download_tasks WHERE id = ?'),
  clearFinishedDownloads: db.prepare("DELETE FROM download_tasks WHERE status IN ('done', 'failed', 'canceled')"),
  retryFailedDownloads: db.prepare("UPDATE download_tasks SET status = 'pending', percent = 0, speed = '', error = '', updated_at = ? WHERE status = 'failed'"),
  getSetting: db.prepare('SELECT value FROM settings WHERE key = ?'),
  getDownloadByVideo: db.prepare("SELECT url FROM download_tasks WHERE video_id = ? AND url != '' ORDER BY id DESC LIMIT 1"),
  setSourceUrl: db.prepare('UPDATE videos SET source_url = ? WHERE id = ?'),
  playlistsOfVideoFull: db.prepare(`
    SELECT p.*,
      (SELECT COUNT(*) FROM playlist_items pi WHERE pi.playlist_id = p.id) AS video_count,
      (SELECT pi2.video_id FROM playlist_items pi2 WHERE pi2.playlist_id = p.id ORDER BY pi2.position LIMIT 1) AS cover_id
    FROM playlists p WHERE p.id IN (SELECT playlist_id FROM playlist_items WHERE video_id = ?)
    ORDER BY p.created_at DESC
  `),
  getDownloadByPath: db.prepare("SELECT url FROM download_tasks WHERE file_path = ? AND url != '' ORDER BY id DESC LIMIT 1"),
  setSetting: db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  /* v2.10：UP主提取站点规则 */
  allExtractSites: db.prepare('SELECT * FROM extract_sites ORDER BY id'),
  getExtractSite: db.prepare('SELECT * FROM extract_sites WHERE id = ?'),
  addExtractSite: db.prepare(`INSERT INTO extract_sites
    (name, hosts, page_style, page_param, first_path, paged_path, author_param, link_pattern, delay_ms, max_pages, enabled, created_at)
    VALUES (@name, @hosts, @page_style, @page_param, @first_path, @paged_path, @author_param, @link_pattern, @delay_ms, @max_pages, @enabled, @created_at)`),
  updateExtractSite: db.prepare(`UPDATE extract_sites SET
    name=@name, hosts=@hosts, page_style=@page_style, page_param=@page_param, first_path=@first_path,
    paged_path=@paged_path, author_param=@author_param, link_pattern=@link_pattern,
    delay_ms=@delay_ms, max_pages=@max_pages, enabled=@enabled WHERE id=@id`),
  deleteExtractSite: db.prepare('DELETE FROM extract_sites WHERE id = ?'),
});

/** 取标签（存在则返回，不存在则创建）；未指定颜色时按名称自动配色 */
function ensureTag(name, color) {
  stmts.addTag.run(name, color || hashColor(name));
  return stmts.getTagByName.get(name);
}

/** 合并标签：把 from 的所有关联转移到 into，再删除 from（同事务，避免中途失败留下孤儿） */
function mergeTags(fromId, intoId) {
  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO video_tags (video_id, tag_id) SELECT video_id, ? FROM video_tags WHERE tag_id = ?').run(intoId, fromId);
    db.prepare('DELETE FROM video_tags WHERE tag_id = ?').run(fromId);
    db.prepare('DELETE FROM tags WHERE id = ?').run(fromId);
  })();
}

/** 批量取标签：一次查询取回多个视频的标签，避免逐行查询（N+1） */
function tagsForVideos(ids) {
  const map = new Map();
  if (!ids.length) return map;
  const rows = db.prepare(`
    SELECT vt.video_id, t.id, t.name, t.color
    FROM video_tags vt JOIN tags t ON t.id = vt.tag_id
    WHERE vt.video_id IN (${ids.map(() => '?').join(',')})
    ORDER BY t.name
  `).all(...ids);
  for (const r of rows) {
    if (!map.has(r.video_id)) map.set(r.video_id, []);
    map.get(r.video_id).push({ id: r.id, name: r.name, color: r.color });
  }
  return map;
}

/** 给一批视频行补充 tags 字段（批量查询，替代逐行 tagsForVideo） */
function attachTags(rows) {
  const map = tagsForVideos(rows.map(r => r.id));
  return rows.map(v => ({ ...v, tags: map.get(v.id) || [] }));
}

/** 视频列表：关键词 / 标签 / 收藏 / 文件夹筛选 + 排序 + 分页 */
function queryVideos({ q, tag, dir, favorite, sort = 'added_at', order = 'desc', page = 1, pageSize = 60, includeMissing = false }) {
  const where = [];
  const params = {};
  if (!includeMissing) where.push('v.missing = 0');
  if (favorite) where.push('v.favorite = 1');
  if (dir) { where.push('v.dir = @dir'); params.dir = dir; }
  if (q) {
    // 关键词匹配：空格分隔多个关键词，全部命中（AND）；
    // 每个关键词可命中文件名 / 备注 / 所在文件夹名 / 上一级文件夹名 / 标签
    const kws = [...new Set(String(q).trim().split(/\s+/).filter(Boolean))].slice(0, 8);
    kws.forEach((kw, i) => {
      const key = `kw${i}`;
      params[key] = `%${kw.replace(/[\\%_]/g, m => '\\' + m)}%`;
      where.push(`(v.filename LIKE @${key} ESCAPE '\\' OR v.note LIKE @${key} ESCAPE '\\'
        OR v.dir_name LIKE @${key} ESCAPE '\\' OR v.dir_parent LIKE @${key} ESCAPE '\\' OR EXISTS (
        SELECT 1 FROM video_tags vt JOIN tags t ON t.id = vt.tag_id
        WHERE vt.video_id = v.id AND t.name LIKE @${key} ESCAPE '\\'))`);
    });
  }
  if (tag) {
    where.push(`EXISTS (
      SELECT 1 FROM video_tags vt JOIN tags t ON t.id = vt.tag_id
      WHERE vt.video_id = v.id AND t.name = @tag)`);
    params.tag = tag;
  }
  const sortCol = { added_at: 'v.added_at', mtime: 'v.mtime', size: 'v.size', duration: 'v.duration', filename: 'v.filename COLLATE NOCASE' }[sort] || 'v.added_at';
  const dirSql = order === 'asc' ? 'ASC' : 'DESC';
  const whereSql = where.length ? 'WHERE ' + where.join(' AND ') : '';

  const total = db.prepare(`SELECT COUNT(*) AS c FROM videos v ${whereSql}`).get(params).c;
  const rows = db.prepare(`
    SELECT v.*, p.position AS prog_position, p.duration AS prog_duration
    FROM videos v LEFT JOIN progress p ON p.video_id = v.id
    ${whereSql}
    ORDER BY ${sortCol} ${dirSql}
    LIMIT @limit OFFSET @offset
  `).all({ ...params, limit: pageSize, offset: (page - 1) * pageSize });

  const items = attachTags(rows);
  return { total, page, pageSize, items };
}

function historyList(limit = 100) {
  return attachTags(db.prepare(`
    SELECT h.id AS history_id, h.watched_at, v.*, p.position AS prog_position, p.duration AS prog_duration
    FROM history h
    JOIN videos v ON v.id = h.video_id AND v.missing = 0
    LEFT JOIN progress p ON p.video_id = v.id
    ORDER BY h.watched_at DESC LIMIT ?
  `).all(limit));
}

/** 继续观看：进度在 2%~95% 之间的视频，按最近观看排序 */
function continueWatching(limit = 12) {
  return attachTags(db.prepare(`
    SELECT v.*, p.position AS prog_position, p.duration AS prog_duration, p.updated_at AS prog_updated
    FROM progress p JOIN videos v ON v.id = p.video_id AND v.missing = 0
    WHERE p.duration > 0 AND p.position / p.duration BETWEEN 0.02 AND 0.95
    ORDER BY p.updated_at DESC LIMIT ?
  `).all(limit));
}

/** 提取文件名关键词：拉丁词 + 中文连续段的二字/三字滑窗 */
function extractTokens(filename) {
  const base = filename.replace(/\.[^.]+$/, '');
  const tokens = new Set();
  const words = base.split(/[^a-zA-Z0-9一-鿿]+/).filter(w => w.length >= 2);
  for (const w of words) {
    if (/^[a-zA-Z0-9]+$/.test(w)) { tokens.add(w.toLowerCase()); continue; }
    for (let i = 0; i + 2 <= w.length; i++) {
      tokens.add(w.slice(i, i + 2));
      if (i + 3 <= w.length) tokens.add(w.slice(i, i + 3));
    }
  }
  return tokens;
}

/**
 * 相关推荐：同文件夹(5分) > 共同标签(每个3分) > 文件名关键词重合(每个1分)，
 * 从得分 Top 20 中随机抽取，保证每次刷新的随机性。
 */
function relatedVideos(video, limit = 20) {
  const sameDir = db.prepare('SELECT * FROM videos WHERE missing = 0 AND id != ? AND dir = ?').all(video.id, video.dir || '');
  const myTags = db.prepare('SELECT tag_id FROM video_tags WHERE video_id = ?').all(video.id).map(r => r.tag_id);
  let sharedTagVideos = [];
  if (myTags.length) {
    sharedTagVideos = db.prepare(`
      SELECT v.*, COUNT(*) AS shared
      FROM videos v JOIN video_tags vt ON vt.video_id = v.id
      WHERE v.missing = 0 AND v.id != ? AND vt.tag_id IN (${myTags.map(() => '?').join(',')})
      GROUP BY v.id
    `).all(video.id, ...myTags);
  }
  // 相同备注的视频互相加权（备注非空且完全一致，如「合集-夏日」这类系列标记）
  const noteKey = String(video.note || '').trim();
  const sameNote = noteKey
    ? db.prepare("SELECT * FROM videos WHERE missing = 0 AND id != ? AND TRIM(note) != '' AND TRIM(note) = ?").all(video.id, noteKey)
    : [];
  const myTokens = extractTokens(video.filename);
  const scores = new Map(); // id -> {v, score}
  for (const v of sameDir) scores.set(v.id, { v, score: 5 });
  for (const v of sameNote) {
    const e = scores.get(v.id) || { v, score: 0 };
    e.score += 4; // 权重介于「同文件夹 5」与「每个共同标签 3」之间
    scores.set(v.id, e);
  }
  for (const v of sharedTagVideos) {
    const e = scores.get(v.id) || { v, score: 0 };
    e.score += 3 * v.shared;
    scores.set(v.id, e);
  }
  // 关键词匹配只在已入围的候选上算，控制开销
  for (const e of scores.values()) {
    const t = extractTokens(e.v.filename);
    let hit = 0;
    for (const tok of t) if (myTokens.has(tok)) hit++;
    e.score += Math.min(hit, 4);
  }
  const ranked = [...scores.values()].sort((a, b) => b.score - a.score).slice(0, 40);
  // Fisher-Yates 洗牌后取前 limit 个 → 同分候选间每次顺序不同
  for (let i = ranked.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [ranked[i], ranked[j]] = [ranked[j], ranked[i]];
  }
  const picked = ranked.slice(0, limit);
  const tagMap = tagsForVideos(picked.map(e => e.v.id));
  return picked.map(e => {
    const v = e.v;
    const prog = stmts.getProgress.get(v.id);
    return { ...v, tags: tagMap.get(v.id) || [], prog_position: prog?.position || 0, prog_duration: prog?.duration || 0 };
  });
}

function stats() {
  const r = db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size),0) AS size, COALESCE(SUM(duration),0) AS duration FROM videos WHERE missing = 0').get();
  const missing = db.prepare('SELECT COUNT(*) AS c FROM videos WHERE missing = 1').get().c;
  const favs = db.prepare('SELECT COUNT(*) AS c FROM videos WHERE favorite = 1 AND missing = 0').get().c;
  const tags = db.prepare('SELECT COUNT(*) AS c FROM tags').get().c;
  return { ...r, missing, favorites: favs, tags };
}

/**
 * 查找疑似重复视频：同一盘符 + 字节大小相同 + 时长相同（四舍五入到 0.1 秒）。
 * 时长用于排除「巧合同大小」的误报；未探测到时长（0）的条目直接跳过以保证判定可靠。
 * 仅返回组内 >=2 的组，组内按路径长度升序（便于默认保留路径较短者），组间按可释放空间降序。
 */
function duplicateGroups() {
  const rows = db.prepare(`
    SELECT id, path, filename, ext, size, duration, width, height, dir, dir_name
    FROM videos WHERE missing = 0 AND size > 0 AND duration > 0
  `).all();
  const buckets = new Map();
  for (const r of rows) {
    const drive = (path.parse(r.path).root || '').toLowerCase();
    const key = `${drive}|${r.size}|${Math.round(r.duration * 10)}`;
    if (!buckets.has(key)) buckets.set(key, { key, drive, size: r.size, duration: r.duration, items: [] });
    buckets.get(key).items.push(r);
  }
  const groups = [];
  for (const g of buckets.values()) {
    if (g.items.length < 2) continue;
    g.items.sort((a, b) => a.path.length - b.path.length);
    g.wasted = g.size * (g.items.length - 1);
    groups.push(g);
  }
  groups.sort((a, b) => b.wasted - a.wasted);
  return groups;
}

/**
 * 查找与指定视频疑似相同的全部视频（含自身）。
 * 判定标准（三个条件必须同时满足）：
 *   1) 按 MB 保留一位小数后大小相同（如 8.0M 与 8.0M，即界面显示的容量一致）；
 *   2) 时长四舍五入到整秒后相同（如都显示 2:29，实际时长差可接近 1 秒）；
 *   3) 宽和高分别相同（width 相等且 height 相等，如都是 1920 和 1080，不比较面积）。
 * 不做盘符、在线状态限制，离线副本同样返回（missing 字段标记）。
 * 自身时长或宽高未知（<= 0）时无法满足条件，只返回自身。
 * 只要视频存在就返回自身（可能只有 1 项），便于详情页在删到只剩一个时仍能展示。
 */
function duplicatesOfVideo(id) {
  const self = db.prepare('SELECT id, size, duration, width, height FROM videos WHERE id = ?').get(id);
  if (!self) return null;
  if (!self.size) return { size: self.size, duration: self.duration, items: [] };

  const metaKnown = self.duration > 0 && self.width > 0 && self.height > 0;
  const select = `
    SELECT id, path, filename, ext, size, duration, width, height, dir, dir_name, added_at, missing
    FROM videos WHERE `;
  const items = metaKnown
    ? db.prepare(`${select}
        ROUND(size / 1048576.0, 1) = ROUND(@size / 1048576.0, 1)
        AND duration > 0 AND ROUND(duration) = ROUND(@duration)
        AND width = @width AND height = @height
      `).all({
        size: self.size,
        duration: self.duration,
        width: self.width,
        height: self.height,
      })
    : db.prepare(`${select} id = @id`).all({ id: self.id });

  // 当前视频排在最前，其次字节大小完全一致的，再其次同档大小的；同档按路径长度升序
  const exactSize = v => v.size === self.size;
  const rank = v => (exactSize(v) ? 0 : 1);
  items.sort((a, b) => {
    if (a.id === self.id) return -1;
    if (b.id === self.id) return 1;
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    return a.path.length - b.path.length;
  });
  return { size: self.size, duration: self.duration, items };
}

module.exports = { db, stmts, ensureTag, mergeTags, hashColor, queryVideos, historyList, continueWatching, relatedVideos, stats, duplicateGroups, duplicatesOfVideo, DATA_DIR, THUMB_DIR, TRANSCODED_DIR };
