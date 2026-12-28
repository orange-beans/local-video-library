import React, { useEffect, useRef, useState } from 'react';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api';
import Player from '../components/Player';
import TagEditor from '../components/TagEditor';
import VideoCard from '../components/VideoCard';
import PlaylistPicker from '../components/PlaylistPicker';
import { fmtDuration, fmtSize, stripExt } from '../format';

const PLAYABLE_TEXT = {
  remux: '该视频容器格式浏览器不支持，但内部编码没问题，一键快速转封装（秒级完成，无画质损失）后即可在线播放。',
  audio_transcode: '该视频的画面编码可播放，但音频编码浏览器不支持，转换音频（较快，无画质损失）后即可在线播放。',
  transcode: '当前浏览器不支持该视频的编码（如 H.265 / RealVideo / 老 FLV），转码为 H.264 后即可在线播放，转码耗时约与视频时长相当。',
};

// 浏览器能否直接解 HEVC（H.265）：Chrome/Edge 在系统装有 HEVC 解码能力时可播 hvc1 封装的 HEVC，
// Safari 原生支持。服务端无法得知客户端能力，所以这项判断放在浏览器端做。
let hevcSupportCache = null;
function browserSupportsHevc() {
  if (hevcSupportCache !== null) return hevcSupportCache;
  const types = [
    'video/mp4; codecs="hvc1.1.6.L93.B0"',
    'video/mp4; codecs="hvc1.1.6.L120.90"',
    'video/mp4; codecs="hvc1"',
  ];
  try {
    const v = document.createElement('video');
    // canPlayType 与 MediaSource 任一认为支持就按支持处理（部分 Chromium 只在其中一处暴露）
    hevcSupportCache = types.some(t => v.canPlayType(t) !== ''
      || !!window.MediaSource?.isTypeSupported?.(t));
  } catch (_) {
    hevcSupportCache = false;
  }
  return hevcSupportCache;
}

// mp4 系容器 + 浏览器认识的音频编码 + 浏览器支持 HEVC，才允许原文件直接播放。
// 注意：Chrome/Edge 只认 hvc1 标记，hev1 标记即使系统支持 HEVC 也解不出来，
// 这类文件播放失败后会自动退回「需转码」提示。
const MP4_LIKE_EXTS = new Set(['mp4', 'm4v', 'mov']);
const SAFE_ACODECS = new Set(['aac', 'mp3', '']);
function canPlayHevcDirect(video) {
  if (api.demo || video.has_transcoded) return false;
  if (String(video.vcodec || '').toLowerCase() !== 'hevc') return false;
  if (!MP4_LIKE_EXTS.has(String(video.ext || '').toLowerCase())) return false;
  if (!SAFE_ACODECS.has(String(video.acodec || '').toLowerCase())) return false;
  return browserSupportsHevc();
}

/* ---------- 移动端判定 & 手机本机播放器 ---------- */
function detectMobileDevice() {
  if (typeof navigator === 'undefined') return { android: false, ios: false };
  const ua = navigator.userAgent || '';
  const android = /Android/i.test(ua);
  // iPadOS 13+ 默认 UA 是 Macintosh，用触点数区分（否则会被当成 PC 去调用电脑端播放器）
  const ios = /iPhone|iPad|iPod/i.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return { android, ios };
}
const MOBILE_DEVICE = detectMobileDevice();
const IS_ANDROID = MOBILE_DEVICE.android;
const IS_IOS = MOBILE_DEVICE.ios;
const IS_MOBILE = IS_ANDROID || IS_IOS;

/** 当前视频原始文件的绝对地址：手机端播放器直接从这里拉流（必须用 location.origin，手机访问的是局域网 IP） */
function rawFileAbsUrl(video) {
  return `${window.location.origin}${api.rawFileUrl(video)}`;
}

// Android intent:// 地址：不带 package 时由系统弹出「打开方式」选择器；装了没装都能由 browser_fallback_url 兜底
function androidIntentUrl(video, pkg) {
  const url = rawFileAbsUrl(video);
  const scheme = /^https:/i.test(url) ? 'https' : 'http';
  const hostAndPath = url.replace(/^https?:\/\//i, '');
  return [
    `intent://${hostAndPath}#Intent`,
    `scheme=${scheme}`,
    'type=video/*',
    'action=android.intent.action.VIEW',
    'category=android.intent.category.BROWSABLE',
    pkg ? `package=${pkg}` : '',
    `S.browser_fallback_url=${encodeURIComponent(url)}`,
    'end',
  ].filter(Boolean).join(';');
}

// iOS 常见播放器的 URL Scheme
const IOS_SCHEMES = {
  vlc: url => `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(url)}`,
  nplayer: url => url.replace(/^http/i, 'nplayer-http'),
  infuse: url => `infuse://x-callback-url/play?url=${encodeURIComponent(url)}`,
};

/** 复制文本：局域网是 http 非安全上下文，navigator.clipboard 不可用，退回 execCommand */
async function copyToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* 走兜底 */ }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

// 手机端播放器预设：选过一次后记住，下次点「手机播放器」直接打开，不用每次选
const MOBILE_PLAYER_KEY = 'lv_mobile_player';
const MOBILE_PLAYER_OPTIONS = [
  ...(IS_ANDROID ? [
    { id: 'chooser', label: '系统选择器' },
    { id: 'vlc', label: 'VLC' },
    { id: 'mx', label: 'MX Player' },
  ] : []),
  ...(IS_IOS ? [
    { id: 'vlc', label: 'VLC' },
    { id: 'nplayer', label: 'nPlayer' },
    { id: 'infuse', label: 'Infuse' },
  ] : []),
  { id: 'browser', label: IS_IOS ? 'Safari 播放' : '浏览器播放' },
];
const MOBILE_PLAYER_IDS = new Set(MOBILE_PLAYER_OPTIONS.map(o => o.id));
function readPreferredPlayer() {
  try {
    const v = localStorage.getItem(MOBILE_PLAYER_KEY) || 'ask';
    return v === 'ask' || MOBILE_PLAYER_IDS.has(v) ? v : 'ask';
  } catch (_) { return 'ask'; }
}
function playerLabel(id) {
  const o = MOBILE_PLAYER_OPTIONS.find(x => x.id === id);
  return o ? o.label : '手机播放器';
}

const PLAYER_MENU_ITEM = 'w-full rounded-xl bg-zinc-800 px-4 py-2.5 text-left text-sm text-zinc-200 transition hover:bg-zinc-700';

const VFR_TEXT = '该视频是可变帧率（VFR）编码，浏览器播放时会出现抖动/迟滞。修复为恒定帧率后即可平滑播放（需完整转码，耗时约与视频时长相当）。';

/** 删除视频按钮：两步确认防误触——先点“删除视频”，出现红色确认条（显示完整路径，15 秒不操作自动取消），再点“确认删除”才会删除到回收站 */
function DeleteButton({ video, onDone, onError }) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const timer = useRef(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  const arm = () => {
    setConfirming(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setConfirming(false), 15000); // 15 秒未确认自动取消
  };

  const doDelete = async () => {
    setDeleting(true);
    clearTimeout(timer.current);
    try {
      const r = await api.deleteVideos([video.id]);
      if (r.failed?.length) {
        onError('删除失败：' + r.failed.map(f => f.error).join('；'));
        setDeleting(false); setConfirming(false);
        return;
      }
      onDone();
    } catch (e) {
      onError(e.message || '删除失败');
      setDeleting(false); setConfirming(false);
    }
  };

  if (!confirming) {
    return (
      <button
        onClick={arm}
        title="把该视频文件删除到系统回收站（可还原）"
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-zinc-800 px-3 py-2.5 text-sm text-zinc-400 transition hover:bg-rose-950/60 hover:text-rose-300"
      >
        <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0">
          <path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
        </svg>
        删除视频
      </button>
    );
  }
  return (
    <div className="mt-2 rounded-xl bg-rose-950/50 p-3 ring-1 ring-rose-700/50">
      <p className="text-xs font-medium text-rose-200">将把该文件删除到系统回收站（可还原）：</p>
      <p className="mt-1 break-all text-xs text-rose-300/70">{video.path}</p>
      <div className="mt-2.5 flex gap-2">
        <button
          onClick={doDelete}
          disabled={deleting}
          className="flex-1 rounded-lg bg-rose-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
        >
          {deleting ? '删除中…' : '确认删除'}
        </button>
        <button
          onClick={() => { clearTimeout(timer.current); setConfirming(false); }}
          disabled={deleting}
          className="flex-1 rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-300 transition hover:bg-zinc-700 disabled:opacity-50"
        >
          取消
        </button>
      </div>
    </div>
  );
}

function TranscodeBanner({ video, cfr = false, onDone }) {
  const [status, setStatus] = useState(null);
  const timer = useRef(null);

  const start = async () => {
    try {
      await api.transcodeStart(video.id, cfr);
      timer.current = setInterval(async () => {
        const s = await api.transcodeStatus(video.id);
        setStatus(s);
        if (!s.running) {
          clearInterval(timer.current);
          if (s.done) onDone();
        }
      }, 1000);
      setStatus({ running: true, percent: 0 });
    } catch (e) {
      setStatus({ running: false, error: e.message });
    }
  };
  useEffect(() => () => clearInterval(timer.current), []);

  return (
    <div className="mb-3 rounded-xl bg-amber-500/10 px-4 py-3 text-sm ring-1 ring-amber-500/30">
      {status?.running ? (
        <div>
          <div className="mb-2 flex items-center justify-between text-amber-200">
            <span>正在{status.phase === 'remux' ? '转封装' : '转码'}，请稍候…</span>
            <span>{status.percent}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
            <div className="h-full bg-amber-400 transition-all" style={{ width: status.percent + '%' }} />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-amber-200/90">{cfr ? VFR_TEXT : PLAYABLE_TEXT[video.playable]}</span>
          <button onClick={start} className="shrink-0 rounded-lg bg-amber-500 px-4 py-1.5 font-medium text-black hover:bg-amber-400">
            {cfr ? '立即修复抖动' : `立即${video.playable === 'remux' ? '转封装' : '转码'}`}
          </button>
          {status?.error && <span className="text-rose-400">失败：{status.error}</span>}
        </div>
      )}
    </div>
  );
}

export default function Watch() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [sp] = useSearchParams();
  const plId = sp.get('pl');
  const [video, setVideo] = useState(null);
  const [related, setRelated] = useState([]);
  const [inPlaylists, setInPlaylists] = useState([]); // 收录了本视频的收藏夹
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [plData, setPlData] = useState(null); // 收藏夹连续播放上下文
  const [toolMsg, setToolMsg] = useState(''); // 系统集成操作的失败提示
  const [dup, setDup] = useState(null); // 库中与本视频大小、时长一致的视频（含自身）
  const [nativeFail, setNativeFail] = useState(false); // 直接播放 HEVC 时解码失败，退回转码提示
  const [playerMenu, setPlayerMenu] = useState(false); // 手机端「本机播放器」选择菜单
  const [preferredPlayer, setPreferredPlayer] = useState(readPreferredPlayer); // 手机端预设播放器

  useEffect(() => {
    window.scrollTo(0, 0);
    setVideo(null);
    setRelated([]);
    setDup(null);
    setNativeFail(false);
    setPlayerMenu(false);
    api.getVideo(id).then(v => { setVideo(v); setNote(v.note || ''); }).catch(e => setError(e.message));
    api.getRelated(id).then(setRelated).catch(() => {});
    api.getVideoPlaylistsFull(id).then(setInPlaylists).catch(() => {});
    api.getVideoDuplicates(id).then(setDup).catch(() => setDup(null));
  }, [id]);

  // 从收藏夹进入时加载收藏夹，用于上一个/下一个连续播放
  useEffect(() => {
    if (!plId) { setPlData(null); return; }
    api.getPlaylist(plId).then(setPlData).catch(() => setPlData(null));
  }, [plId]);

  if (error) return <div className="py-20 text-center text-zinc-500">{error}</div>;
  if (!video) return <div className="aspect-video animate-pulse rounded-xl bg-zinc-800" />;

  // 收藏夹导航：循环切换（到末尾后回到第一个）
  let plNav = null;
  if (plData && plData.items.length > 0) {
    const idx = plData.items.findIndex(v => v.id === Number(id));
    if (idx >= 0) {
      const total = plData.items.length;
      const prev = plData.items[(idx - 1 + total) % total];
      const next = plData.items[(idx + 1) % total];
      plNav = {
        name: plData.name, index: idx, total,
        onPrev: () => navigate(`/watch/${prev.id}?pl=${plId}`),
        onNext: () => navigate(`/watch/${next.id}?pl=${plId}`),
      };
    }
  };

  const dirName = video.dir ? video.dir.split(/[\\/]/).pop() : '';
  // 除自身外的疑似重复项（含离线副本）：大小、时长一致即提示，是否重复由用户判断
  const dupOthers = dup ? dup.items.filter(v => v.id !== video.id) : [];
  // 浏览器本身支持 HEVC（H.265）时，服务端判定的 transcode 其实可以直接播放：
  // 原始 mp4 由流式接口原样输出，无需转码。解码失败会由 nativeFail 退回转码提示。
  const hevcNative = !nativeFail && canPlayHevcDirect(video);
  // 仅 transcode（画面编码不支持）才需要先转码；remux / audio_transcode 由服务端边转边播
  const needFix = !api.demo && video.playable === 'transcode' && !video.has_transcoded && !hevcNative;
  // 画面编码没问题、但为 VFR 的视频：浏览器播放会抖动，提供一键「恒定帧率修复」
  const needVfrFix = !api.demo && !needFix && !!video.vfr && !video.has_transcoded;

  // 转码/修复完成后重新拉取视频信息（has_transcoded 变为 true），并重挂载播放器使用新缓存
  const reloadVideo = () => api.getVideo(video.id)
    .then(v => { setVideo(v); setNote(v.note || ''); })
    .catch(() => setVideo({ ...video, has_transcoded: true }));

  // 调用本地服务端的系统集成接口（打开文件夹 / 系统播放器）
  const runTool = fn => {
    setToolMsg('');
    fn(video.id).catch(e => setToolMsg(e.message));
  };

  // 用 URL Scheme / intent 唤起手机上的播放器；iOS 没有回调，1.5 秒后页面还在就提示未安装
  const openOnPhone = (url, appName) => {
    setPlayerMenu(false);
    setToolMsg('');
    window.location.href = url;
    if (IS_IOS && appName) {
      setTimeout(() => {
        if (document.visibilityState === 'visible') {
          setToolMsg(`未检测到「${appName}」或浏览器已拦截，可改用「Safari 播放」或复制链接`);
        }
      }, 1500);
    }
  };

  // 根据预设 id 构造唤起动作（不可用/已失效返回 null）
  const buildMobileLaunch = id => {
    const url = rawFileAbsUrl(video);
    if (id === 'browser') return { kind: 'open', url };
    if (id === 'chooser' && IS_ANDROID) return { kind: 'phone', url: androidIntentUrl(video), app: null };
    if (id === 'vlc') {
      return IS_ANDROID
        ? { kind: 'phone', url: androidIntentUrl(video, 'org.videolan.vlc'), app: null }
        : { kind: 'phone', url: IOS_SCHEMES.vlc(url), app: 'VLC' };
    }
    if (id === 'mx' && IS_ANDROID) return { kind: 'phone', url: androidIntentUrl(video, 'com.mxtech.videoplayer.ad'), app: null };
    if (id === 'nplayer' && IS_IOS) return { kind: 'phone', url: IOS_SCHEMES.nplayer(url), app: 'nPlayer' };
    if (id === 'infuse' && IS_IOS) return { kind: 'phone', url: IOS_SCHEMES.infuse(url), app: 'Infuse' };
    return null;
  };

  const launchMobilePlayer = id => {
    const act = buildMobileLaunch(id);
    if (!act) { setToolMsg(''); setPlayerMenu(true); return; } // 预设不可用 → 退回菜单重选
    if (act.kind === 'open') { openRawInBrowser(); return; }
    openOnPhone(act.url, act.app);
  };

  // 在菜单里选播放器：记住为默认并立即打开；选「每次都让我选」则清除默认
  const pickMobilePlayer = id => {
    setPreferredPlayer(id);
    try { localStorage.setItem(MOBILE_PLAYER_KEY, id); } catch (_) { /* 忽略 */ }
    if (id === 'ask') { setPlayerMenu(false); setToolMsg(''); return; }
    launchMobilePlayer(id);
  };

  // 「手机播放器」按钮：有预设直接打开；未设置或选了“每次询问”则弹菜单
  // PC 端不受影响：仍然调用服务端在电脑上打开
  const onOpenPlayer = () => {
    if (!IS_MOBILE) { runTool(api.openExternal); return; }
    if (preferredPlayer === 'ask') { setToolMsg(''); setPlayerMenu(true); return; }
    launchMobilePlayer(preferredPlayer);
  };

  // 浏览器新标签打开原始文件（走浏览器原生播放器，保底方案）
  const openRawInBrowser = () => {
    setPlayerMenu(false);
    setToolMsg('');
    window.open(rawFileAbsUrl(video), '_blank');
  };

  const copyRawLink = async () => {
    setPlayerMenu(false);
    const url = rawFileAbsUrl(video);
    const ok = await copyToClipboard(url);
    if (ok) setToolMsg('已复制播放链接，可粘贴到手机上的 VLC / MX / nPlayer 等播放器');
    else window.prompt('复制下面的播放链接：', url);
  };

  return (
    <div className="mx-auto max-w-6xl">
      {needFix && <TranscodeBanner video={video} onDone={reloadVideo} />}
      {needVfrFix && <TranscodeBanner video={video} cfr onDone={reloadVideo} />}

      {api.demo ? (
        <div className="flex aspect-video flex-col items-center justify-center gap-2 rounded-xl bg-black text-zinc-500 ring-1 ring-zinc-800">
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-16 w-16 opacity-40"><path d="M8 5v14l11-7z" /></svg>
          <p className="text-sm">演示模式：本地运行后此处为自研播放器（倍速 / 比例 / 画中画 / 快捷键）</p>
        </div>
      ) : video.missing && !video.has_transcoded ? (
        <div className="flex aspect-video flex-col items-center justify-center gap-3 rounded-xl bg-black ring-1 ring-amber-500/40">
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-14 w-14 text-amber-400 opacity-80">
            <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
          </svg>
          <p className="text-amber-200">该视频所在磁盘已离线，暂时无法播放</p>
          <p className="text-xs text-zinc-500">连接硬盘后，到「管理」页点击「开始扫描」即可恢复；标签、收藏、播放进度都还在</p>
          <p className="max-w-xl truncate px-4 text-xs text-zinc-600">{video.path}</p>
        </div>
      ) : video.playable !== 'transcode' || video.has_transcoded || hevcNative ? (
        <Player
          key={video.has_transcoded ? 'transcoded' : 'source'}
          video={video}
          pl={plNav}
          onPlayError={() => setNativeFail(true)}
        />
      ) : (
        <div className="flex aspect-video flex-col items-center justify-center gap-3 rounded-xl bg-black text-zinc-400 ring-1 ring-zinc-800">
          <p>此视频需先转码才能在线播放</p>
          <p className="text-xs text-zinc-600">编码：{video.vcodec || '未知'} / {video.acodec || '无音频'} · 容器：{video.ext}</p>
          {IS_MOBILE && (
            <button
              onClick={onOpenPlayer}
              className="rounded-xl bg-sky-500/20 px-4 py-2 text-sm text-sky-300 ring-1 ring-sky-500/40 transition hover:bg-sky-500/30"
            >
              {preferredPlayer === 'ask' ? '用手机播放器打开' : `用 ${playerLabel(preferredPlayer)} 打开`}
            </button>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-col gap-4 lg:flex-row">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold leading-snug">{stripExt(video.filename)}</h1>
          {plNav && (
            <Link
              to={`/playlists/${plId}`}
              className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-sky-500/10 px-3 py-1 text-xs text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/20"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-3 w-3"><path d="M4 6H2v14a2 2 0 0 0 2 2h14v-2H4V6zm16-4H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-8 12.5v-9l6 4.5-6 4.5z" /></svg>
              来自收藏夹：{plNav.name}（{plNav.index + 1}/{plNav.total}）
            </Link>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-zinc-400">
            <span>{fmtDuration(video.duration)}</span>
            <span>{video.width}×{video.height}</span>
            <span>{fmtSize(video.size)}</span>
            {video.dir && (
              <Link
                to={`/folder?dir=${encodeURIComponent(video.dir)}`}
                title={video.dir}
                className="inline-flex max-w-xs items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-amber-300 ring-1 ring-amber-500/30 transition hover:bg-amber-500/20"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 shrink-0">
                  <path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z" />
                </svg>
                <span className="truncate">{dirName}</span>
              </Link>
            )}
            {dupOthers.length > 0 && (
              <Link
                to={`/duplicates/${video.id}`}
                title="库中有容量（MB 保留一位小数，如 8.0M）、时长（如 2:29）和宽高均一致的视频（含已离线副本），请自行确认是否重复"
                className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2.5 py-0.5 text-rose-300 ring-1 ring-rose-500/30 transition hover:bg-rose-500/20"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5 shrink-0">
                  <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
                </svg>
                <span>库中疑似有 {dupOthers.length} 个相同视频</span>
              </Link>
            )}
          </div>
          <div className="mt-1 truncate text-xs text-zinc-600" title={video.path}>{video.path}</div>
          <div className="mt-4">
            <TagEditor video={video} onChange={setVideo} />
          </div>
          <textarea
            value={note}
            onChange={e => setNote(e.target.value)}
            onBlur={() => api.patchVideo(video.id, { note })}
            placeholder="备注…（自动保存）"
            rows={3}
            className="mt-4 w-full rounded-xl bg-zinc-900 p-3 text-sm outline-none ring-1 ring-zinc-800 placeholder:text-zinc-600 focus:ring-sky-500/50"
          />
        </div>
        <div className="w-full shrink-0 lg:w-64">
          <button
            onClick={async () => {
              await api.patchVideo(video.id, { favorite: !video.favorite });
              setVideo({ ...video, favorite: video.favorite ? 0 : 1 });
            }}
            className={`w-full rounded-xl px-4 py-2.5 text-sm font-medium transition ${
              video.favorite ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/50' : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
            }`}
          >
            {video.favorite ? '♥ 已收藏' : '♡ 收藏'}
          </button>
          {!api.demo && !video.missing && (
            <div className="mt-2 flex gap-2">
              {!IS_MOBILE && (
                <button
                  onClick={() => runTool(api.revealInFolder)}
                  title="在资源管理器中打开并选中该文件"
                  className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-zinc-800 px-3 py-2.5 text-sm text-zinc-200 transition hover:bg-zinc-700"
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0">
                    <path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z" />
                  </svg>
                  打开文件夹
                </button>
              )}
              {IS_MOBILE ? (
                <div className="flex flex-1 overflow-hidden rounded-xl bg-zinc-800">
                  <button
                    onClick={onOpenPlayer}
                    title="用手机上的播放器打开原文件（不会在电脑上弹窗）"
                    className="flex flex-1 items-center justify-center gap-1 px-3 py-2.5 text-sm text-zinc-200 transition hover:bg-zinc-700"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0">
                      <path d="M8 5v14l11-7z" />
                    </svg>
                    {preferredPlayer === 'ask' ? '手机播放器' : playerLabel(preferredPlayer)}
                  </button>
                  <button
                    onClick={() => { setToolMsg(''); setPlayerMenu(true); }}
                    title="更换手机播放器 / 清除默认"
                    aria-label="更换手机播放器"
                    className="border-l border-zinc-700 px-2.5 text-zinc-400 transition hover:bg-zinc-700 hover:text-white"
                  >
                    <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5">
                      <path d="M7 10l5 5 5-5z" />
                    </svg>
                  </button>
                </div>
              ) : (
                <button
                  onClick={onOpenPlayer}
                  title="用系统默认播放器打开原文件（无需转码）"
                  className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-zinc-800 px-3 py-2.5 text-sm text-zinc-200 transition hover:bg-zinc-700"
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                  系统播放器
                </button>
              )}
            </div>
          )}
          {video.download_url && (
            <a
              href={video.download_url}
              target="_blank"
              rel="noreferrer"
              title={'打开该视频的原始页面：' + video.download_url}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl bg-sky-900/40 px-3 py-2.5 text-sm text-sky-300 ring-1 ring-sky-700/40 transition hover:bg-sky-800/50"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4 shrink-0">
                <path d="M14 3h7v7h-2V6.41l-9.29 9.3-1.42-1.42L17.59 5H14V3zM5 5h6v2H7v10h10v-4h2v6H5V5z" />
              </svg>
              原始页面
              <span className="max-w-[45%] truncate text-xs text-sky-400/70">{video.download_url}</span>
            </a>
          )}
          {toolMsg && <p className="mt-2 text-xs text-rose-400">{toolMsg}</p>}
          {!api.demo && !video.missing && (
            <DeleteButton video={video} onDone={() => navigate('/')} onError={setToolMsg} />
          )}
          <PlaylistPicker videoId={video.id} className="relative mt-2 block">
            <button className="w-full rounded-xl bg-zinc-800 px-4 py-2.5 text-sm text-zinc-200 transition hover:bg-zinc-700">
              ＋ 收藏夹
            </button>
          </PlaylistPicker>
          <Link
            to={'/' + (sessionStorage.getItem('lv_home_qs') || '')}
            className="mt-2 block rounded-xl bg-zinc-800 px-4 py-2.5 text-center text-sm text-zinc-200 hover:bg-zinc-700"
          >
            ← 返回视频库
          </Link>
        </div>
      </div>

      {/* 推荐收藏夹：收录了本视频的收藏夹 */}
      {inPlaylists.length > 0 && (
        <div className="mt-10">
          <h2 className="mb-3 text-lg font-semibold">推荐收藏夹</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {inPlaylists.map(p => (
              <Link
                key={p.id}
                to={`/playlists/${p.id}`}
                className="group overflow-hidden rounded-xl bg-zinc-900 ring-1 ring-zinc-800 transition hover:ring-zinc-600"
              >
                <div className="relative aspect-video w-full overflow-hidden bg-zinc-800">
                  {p.cover_id ? (
                    <img
                      src={api.thumbUrl({ id: p.cover_id })}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover transition group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-zinc-700">
                      <svg viewBox="0 0 24 24" fill="currentColor" className="h-10 w-10"><path d="M4 6H2v14a2 2 0 0 0 2 2h14v-2H4V6zm16-4H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-8 12.5v-9l6 4.5-6 4.5z" /></svg>
                    </div>
                  )}
                  <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 text-xs text-zinc-200">
                    {p.video_count} 个视频
                  </span>
                </div>
                <div className="truncate px-3 py-2.5 text-sm text-zinc-200 group-hover:text-white" title={p.name}>
                  {p.name}
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* 相关推荐 */}
      {related.length > 0 && (
        <div className="mt-10">
          <h2 className="mb-3 text-lg font-semibold">相关推荐</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {related.map(v => <VideoCard key={v.id} video={v} />)}
          </div>
        </div>
      )}

      {/* 手机端「手机播放器」菜单：只在手机上出现，全部在手机本地唤起，不会在电脑上弹窗 */}
      {playerMenu && IS_MOBILE && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center"
          onClick={() => setPlayerMenu(false)}
        >
          <div
            className="w-full max-w-sm rounded-t-2xl bg-zinc-900 p-4 ring-1 ring-zinc-700 sm:rounded-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="mb-1 text-base font-semibold">用手机上的播放器打开</div>
            <div className="mb-3 truncate text-xs text-zinc-500" title={video.filename}>{video.filename}</div>
            <div className="space-y-2">
              <button
                className={`${PLAYER_MENU_ITEM} flex items-center justify-between`}
                onClick={() => pickMobilePlayer('ask')}
              >
                <span>每次都让我选（不记住）</span>
                {preferredPlayer === 'ask' && <span className="text-rose-400">✓</span>}
              </button>
              {MOBILE_PLAYER_OPTIONS.map(o => (
                <button
                  key={o.id}
                  className={`${PLAYER_MENU_ITEM} flex items-center justify-between`}
                  onClick={() => pickMobilePlayer(o.id)}
                >
                  <span>{o.label}</span>
                  {preferredPlayer === o.id && <span className="text-rose-400">✓</span>}
                </button>
              ))}
              <button className={PLAYER_MENU_ITEM} onClick={copyRawLink}>
                复制播放链接
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-zinc-500">
              选过的播放器会被记住，下次点「手机播放器」直接打开；随时可点按钮右侧 ▾ 更换。视频直接从电脑的局域网地址流式播放，不会在电脑上打开播放器。
            </p>
            <button
              onClick={() => setPlayerMenu(false)}
              className="mt-3 w-full rounded-xl bg-zinc-800 py-2.5 text-sm text-zinc-300 hover:bg-zinc-700"
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
