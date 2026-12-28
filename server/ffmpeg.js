/**
 * FFmpeg 封装：二进制解析、元数据探测、可播放性分级、转码/转封装。
 * 优先使用项目自带的 ffmpeg-static / ffprobe-static，找不到时回退系统 PATH。
 */
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

/** 试运行 -version，确认二进制真的可用（防止下载中断导致的残缺文件被误用） */
function works(bin) {
  try {
    const r = spawnSync(bin, ['-version'], { timeout: 8000, windowsHide: true });
    return !r.error && r.status === 0;
  } catch (_) {
    return false;
  }
}

function resolveBin(kind) {
  const candidates = [];
  try {
    const p = kind === 'ffmpeg' ? require('ffmpeg-static') : require('ffprobe-static').path;
    if (p && fs.existsSync(p)) candidates.push(p);
  } catch (_) { /* 未安装 npm 二进制 */ }
  candidates.push(kind); // 系统 PATH 兜底
  for (const c of candidates) {
    if (works(c)) return c;
  }
  console.warn(`[警告] 未找到可用的 ${kind}，缩略图/转码功能不可用。请重新运行「首次安装.bat」`);
  return kind;
}

const FFMPEG = resolveBin('ffmpeg');
const FFPROBE = resolveBin('ffprobe');

function run(cmd, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { windowsHide: true });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { proc.kill('SIGKILL'); reject(new Error('timeout')); }, timeoutMs);
    proc.stdout.on('data', d => (out += d));
    proc.stderr.on('data', d => (err += d));
    proc.on('error', e => { clearTimeout(timer); reject(e); });
    proc.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(out);
      else reject(new Error(err.slice(-400) || `exit code ${code}`));
    });
  });
}

/** 把 ffprobe 的帧率分数（如 "30000/1001"）转成小数 */
function parseRate(s) {
  const [n, d] = String(s || '').split('/').map(Number);
  return d ? n / d : (n || 0);
}

/**
 * 读取元数据：时长、分辨率、视频/音频编码名、帧率与 VFR 判定。
 * VFR（可变帧率）判定：r_frame_rate 是"能精确表示所有时间戳的最小帧率"，
 * VFR 时该值会明显大于 avg_frame_rate，二者差异超过 5% 即判定为 VFR。
 * 失败返回 null，不阻断扫描。
 */
async function probe(filePath) {
  try {
    const out = await run(FFPROBE, [
      '-v', 'error',
      '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate',
      '-of', 'json', filePath,
    ], 30000);
    const info = JSON.parse(out);
    const streams = info.streams || [];
    const v = streams.find(s => s.codec_type === 'video') || {};
    const a = streams.find(s => s.codec_type === 'audio') || {};
    const rRate = parseRate(v.r_frame_rate);
    const avgRate = parseRate(v.avg_frame_rate);
    const vfr = rRate > 0 && avgRate > 0 && Math.abs(rRate - avgRate) / avgRate > 0.05 ? 1 : 0;
    return {
      duration: parseFloat(info.format?.duration) || 0,
      width: v.width || 0,
      height: v.height || 0,
      vcodec: (v.codec_name || '').toLowerCase(),
      acodec: (a.codec_name || '').toLowerCase(),
      vfr,
      fps: avgRate > 0 ? Math.round(avgRate * 1000) / 1000 : 0,
    };
  } catch (_) {
    return null;
  }
}

/* ---------- 可播放性分级 ---------- */
const BROWSER_VCODECS = new Set(['h264', 'vp8', 'vp9', 'av1', 'theora']);
const BROWSER_ACODECS = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', '']);
const BROWSER_CONTAINERS = new Set(['mp4', 'm4v', 'webm', 'ogv', 'ogg', 'mov', 'mkv']);

/**
 * direct          浏览器直接可播
 * remux           编码没问题，换个 mp4 外壳即可（flv/ts 等，秒级完成，无画质损失）
 * audio_transcode 视频可播但音频编码不支持（如 mp4+ac3），只转音频，较快
 * transcode       视频编码不支持（hevc/realvideo/wmv1/10bit 等），需完整转码
 */
function classifyPlayable(ext, vcodec, acodec) {
  const vOk = BROWSER_VCODECS.has(vcodec);
  const aOk = BROWSER_ACODECS.has(acodec);
  const cOk = BROWSER_CONTAINERS.has(ext);
  if (vOk && aOk && cOk) return 'direct';
  if (vOk && aOk) return 'remux';
  if (vOk) return 'audio_transcode';
  return 'transcode';
}

/** 生成转码参数。mode 为 classifyPlayable 的结果；cfrFps>0 时强制恒定帧率重编码。 */
function transcodeArgs(input, output, mode, cfrFps = 0) {
  const base = ['-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-y', '-movflags', '+faststart'];
  if (mode === 'remux') return [...base, '-c', 'copy', output];
  if (mode === 'audio_transcode') return [...base, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', output];
  const cfr = cfrFps > 0 ? ['-fps_mode', 'cfr', '-r', String(cfrFps)] : [];
  return [
    ...base,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    ...cfr, // 强制恒定帧率，把 VFR 时间戳摊平成均匀帧，消除浏览器抖动
    '-pix_fmt', 'yuv420p', // 10bit/HDR 源降到 8bit，保证浏览器可解
    '-c:a', 'aac', '-b:a', '160k',
    output,
  ];
}

/** 在 10% 处截帧生成 480px 宽 JPEG 缩略图；失败回退到第 1 秒。 */
async function makeThumbnail(filePath, outPath, duration) {
  const offsets = [Math.max(1, (duration || 10) * 0.1), 1];
  for (const ss of offsets) {
    try {
      await run(FFMPEG, [
        '-ss', String(ss), '-i', filePath,
        '-frames:v', '1', '-vf', 'scale=480:-2',
        '-q:v', '4', '-y', outPath,
      ], 60000);
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) return true;
    } catch (_) { /* 尝试下一个时间点 */ }
  }
  return false;
}

/* ---------- 边转边播（实时转封装/转音频，不落盘） ---------- */
/**
 * 实时流式参数：输出 fragmented MP4 到 stdout，未生成完整文件即可播放。
 * remux / audio_transcode 都不重编码视频，CPU 占用很低，因此无需缓存副本。
 * startSec > 0 时用 -ss 快速定位（copy 模式对齐到最近关键帧，做近似 seek）。
 */
function liveStreamArgs(input, mode, startSec = 0) {
  const args = [];
  if (startSec > 0) args.push('-ss', String(startSec));
  // +genpts 让缺少 PTS 的容器（如部分 AVI）重新生成时间戳，避免 copy 时
  // 出现「pts has no value」并导致后续音频包时间戳错乱、播放卡死
  args.push('-fflags', '+genpts', '-i', input, '-map', '0:v:0', '-map', '0:a:0?');
  if (mode === 'audio_transcode') args.push('-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k');
  else args.push('-c', 'copy');
  // 输出到 stdout：只能有一个输出目标（pipe:1 与 - 等价，同时写会导致 ffmpeg 报错）
  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1');
  return args;
}

/* ---------- 转码缓存容量管理 ---------- */
// 缓存占用上限，默认 30GB（可用环境变量 LV_CACHE_MAX_GB 调整；设为 0 表示不限制）
const CACHE_MAX_BYTES = Math.max(0, parseFloat(process.env.LV_CACHE_MAX_GB || '30')) * 1024 ** 3;

/** 目录内（不含 .part.mp4 临时文件）的总字节数 */
function cacheUsage(dir) {
  try {
    return fs.readdirSync(dir).reduce((sum, f) => {
      if (f.endsWith('.part.mp4')) return sum;
      try { return sum + fs.statSync(path.join(dir, f)).size; } catch (_) { return sum; }
    }, 0);
  } catch (_) { return 0; }
}

/** 超出上限时按最近使用时间（mtime）从旧到新删除；keep 指定的文件不删 */
function enforceCacheCap(dir, keep, maxBytes = CACHE_MAX_BYTES) {
  if (!(maxBytes > 0)) return;
  let files;
  try {
    files = fs.readdirSync(dir)
      .filter(f => f.endsWith('.mp4') && !f.endsWith('.part.mp4'))
      .map(f => { const p = path.join(dir, f); const st = fs.statSync(p); return { p, size: st.size, mtime: st.mtimeMs }; });
  } catch (_) { return; }
  let total = files.reduce((s, f) => s + f.size, 0);
  if (total <= maxBytes) return;
  files.sort((a, b) => a.mtime - b.mtime);
  const keepAbs = keep && path.resolve(keep);
  for (const f of files) {
    if (total <= maxBytes) break;
    if (keepAbs && path.resolve(f.p) === keepAbs) continue;
    try { fs.unlinkSync(f.p); total -= f.size; } catch (_) { /* 忽略单个删除失败 */ }
  }
}

/* ---------- 后台转码任务 ---------- */
const jobs = new Map(); // videoId -> {running, percent, phase, error}

/**
 * 后台执行转码/转封装，输出到 output。
 * 通过 stderr 中的 time= 估算进度百分比。
 */
function startTranscode(videoId, input, output, mode, duration, cfrFps = 0) {
  if (jobs.get(videoId)?.running) return;
  const tmp = output + '.part.mp4';
  const args = transcodeArgs(input, tmp, mode === 'direct' ? 'transcode' : mode, cfrFps);
  const job = { running: true, percent: 0, phase: mode, error: '' };
  jobs.set(videoId, job);

  const proc = spawn(FFMPEG, args, { windowsHide: true });
  let errTail = '';
  proc.stderr.on('data', d => {
    const s = d.toString();
    errTail = (errTail + s).slice(-800);
    const m = /time=(\d+):(\d+):([\d.]+)/.exec(s);
    if (m && duration > 0) {
      const t = (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
      job.percent = Math.min(99, Math.round((t / duration) * 100));
    }
  });
  proc.on('error', e => {
    job.running = false; job.error = String(e.message || e);
  });
  proc.on('close', code => {
    job.running = false;
    if (code === 0 && fs.existsSync(tmp) && fs.statSync(tmp).size > 0) {
      fs.renameSync(tmp, output);
      job.percent = 100;
      enforceCacheCap(path.dirname(output), output);
    } else {
      job.error = errTail.slice(-300) || `exit code ${code}`;
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  });
}

function transcodeStatus(videoId) {
  return jobs.get(videoId) || { running: false, percent: 0, phase: '', error: '' };
}

module.exports = {
  probe, classifyPlayable, makeThumbnail, startTranscode, transcodeStatus,
  liveStreamArgs, enforceCacheCap, cacheUsage, CACHE_MAX_BYTES,
  FFMPEG, FFPROBE,
};
