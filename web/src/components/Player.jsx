import React, { useEffect, useRef, useState } from 'react';
import api from '../api';
import { fmtDuration } from '../format';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const ASPECTS = [
  { id: 'original', label: '原始' },
  { id: '16:9', label: '16:9' },
  { id: '4:3', label: '4:3' },
  { id: 'fill', label: '填满' },
];

// 黑白上色（色调渲染）：把灰阶画面渲染成单色调，近似老电影上色效果
const TINTS = [
  { id: 'off', label: '关闭', filter: '' },
  { id: 'warm', label: '暖黄', filter: 'sepia(0.9) hue-rotate(-15deg) saturate(2.4)' },
  { id: 'sepia', label: '怀旧棕', filter: 'sepia(1) saturate(1.5)' },
  { id: 'blue', label: '蓝调', filter: 'sepia(1) hue-rotate(175deg) saturate(2.8)' },
  { id: 'green', label: '绿调', filter: 'sepia(1) hue-rotate(80deg) saturate(2.6)' },
  { id: 'purple', label: '紫调', filter: 'sepia(1) hue-rotate(255deg) saturate(2.6)' },
  { id: 'red', label: '红调', filter: 'sepia(1) hue-rotate(-50deg) saturate(3)' },
];

/**
 * 自研播放器：倍速 / 画面比例 / 循环 / 画中画 / 快进快退 / 音量 / 全屏。
 * 键盘：空格或K 播放暂停，←→ ±5秒，↑↓ 音量，F 全屏，M 静音，L 循环。
 * 自动保存播放进度（demo 模式除外）。
 */
export default function Player({ video, pl, onPlayError }) {
  const wrapRef = useRef(null);
  const vRef = useRef(null);
  const hideTimer = useRef(null);
  const lastSave = useRef(0);
  const playedRef = useRef(false);   // 本次是否已写入观看历史（避免重复）
  const watchedRef = useRef(0);      // 本次累计实际观看秒数
  const lastTRef = useRef(0);        // 上一次 timeupdate 的时间点
  const gestureRef = useRef(false);  // 是否已发生用户手势（用于安全地建音频图）
  // 最近一次交互的指针类型：'mouse' / 'touch' / 'pen'。用于区分电脑点击与手机轻点，
  // 默认值按设备能力判断，兼容不支持 PointerEvent 的老浏览器
  const pointerTypeRef = useRef(
    typeof window !== 'undefined' && window.matchMedia
      && window.matchMedia('(hover: none) and (pointer: coarse)').matches ? 'touch' : 'mouse'
  );

  // 边转边播（remux / audio_transcode 且无转码缓存）：服务端推的是 fragmented MP4，
  // 浏览器拿不到正确时长、也没有索引，原生 seek 不可靠。改为「前端驱动跳转」：
  // 拖动后按 ?t=<秒> 重载 src，时间轴一律用数据库时长 video.duration。
  const isLive = !api.demo && !video.has_transcoded
    && (video.playable === 'remux' || video.playable === 'audio_transcode');

  // 上次观看位置（>5s 且未接近结尾）——live 流起流时直接从该点开始
  const initialPos = (() => {
    const p = video.progress;
    if (p && p.position > 5 && p.duration > 0 && p.position / p.duration < 0.95) return p.position;
    return 0;
  })();

  // live 流本次起流的时间偏移（秒）。非 live 恒为 0。
  const [liveBase, setLiveBase] = useState(isLive ? initialPos : 0);
  const liveBaseRef = useRef(liveBase);
  const [reload, setReload] = useState(0); // 自增即触发 src 变化 → 重载新流

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(isLive ? initialPos : 0);
  // 时间轴总长：live 用数据库时长，其他用元素实际时长
  const [dur, setDur] = useState(() => (isLive ? (video.duration || 0) : 0));
  const durRef = useRef(dur);
  // 供事件/卸载回调读取最新值，避免闭包陈旧（save / flush 在卸载时才执行）
  useEffect(() => { liveBaseRef.current = liveBase; }, [liveBase]);
  useEffect(() => { durRef.current = dur; }, [dur]);
  const [volume, setVolume] = useState(() => Math.min(2, parseFloat(localStorage.getItem('lv_vol')) || 1)); // 上限 200%（>100% 部分为增益放大）
  const volumeRef = useRef(volume); // 供事件/手势回调读取最新音量，避免闭包陈旧
  useEffect(() => { volumeRef.current = volume; }, [volume]);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(() => parseFloat(localStorage.getItem('lv_speed')) || 1);
  // 画面比例按视频记忆（与旋转/亮度一致，各视频互不干扰）
  const [aspect, setAspect] = useState(() => localStorage.getItem('lv_aspect_' + video.id) || 'original');
  const [rot, setRot] = useState(0); // 0/90/180/270，按视频记忆
  const [loop, setLoop] = useState(false);
  const [customW, setCustomW] = useState(() => (localStorage.getItem('lv_aspect_' + video.id) || '').startsWith('c:') ? localStorage.getItem('lv_aspect_' + video.id).split(':')[1] : '21');
  const [customH, setCustomH] = useState(() => (localStorage.getItem('lv_aspect_' + video.id) || '').startsWith('c:') ? localStorage.getItem('lv_aspect_' + video.id).split(':')[2] : '9');

  // 亮度 / 黑白上色：按视频记忆（暗视频调亮、黑白视频选色调，下次打开自动恢复）
  const [bri, setBri] = useState(1);      // 0.5 ~ 5.0，1 为原始
  const [tint, setTint] = useState('off');
  // 当前点开的菜单：'sp' 倍速 | 'as' 比例 | 'bri' 亮度 | 'tint' 上色 | null
  // 触屏没有可靠 hover，菜单统一支持点击开关（桌面悬停仍可展开）
  const [openMenu, setOpenMenu] = useState(null);
  const toggleMenu = id => setOpenMenu(m => (m === id ? null : id));
  const [playError, setPlayError] = useState(false); // 文件离线/读取失败
  const [isFs, setIsFs] = useState(false); // 全屏状态（全屏时改用内层比例盒子）
  useEffect(() => {
    const h = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);
  useEffect(() => {
    setBri(parseFloat(localStorage.getItem('lv_bri_' + video.id)) || 1);
    setTint(localStorage.getItem('lv_tint_' + video.id) || 'off');
    // 比例同样按视频恢复（含自定义比例的宽高输入框）
    const a = localStorage.getItem('lv_aspect_' + video.id) || 'original';
    setAspect(a);
    if (a.startsWith('c:')) { setCustomW(a.split(':')[1] || '21'); setCustomH(a.split(':')[2] || '9'); }
    setPlayError(false);
    // 切换视频时重置本次观看统计（历史只在真实观看后写入一次）
    playedRef.current = false;
    watchedRef.current = 0;
    lastTRef.current = 0;
  }, [video.id]);
  const applyBri = v => {
    setBri(v);
    localStorage.setItem('lv_bri_' + video.id, String(v));
  };
  const applyTint = t => {
    setTint(t);
    localStorage.setItem('lv_tint_' + video.id, t);
  };

  // 旋转角度按视频记忆（横过来的视频下次打开自动保持旋转）
  useEffect(() => {
    setRot(parseInt(localStorage.getItem('lv_rot_' + video.id)) || 0);
  }, [video.id]);
  const cycleRot = () => setRot(r => {
    const n = (r + 90) % 360;
    localStorage.setItem('lv_rot_' + video.id, String(n));
    return n;
  });
  const quarter = rot === 90 || rot === 270; // 90/270 度时宽高互换
  const [showUi, setShowUi] = useState(true);
  const lastTouchRef = useRef(0); // 最近一次触摸时间，用于区分触屏轻点与鼠标点击
  const openMenuRef = useRef(null);
  useEffect(() => { openMenuRef.current = openMenu; }, [openMenu]);
  const [dragging, setDragging] = useState(false);
  const [dragRatio, setDragRatio] = useState(0);

  // 当前绝对播放位置（秒）：live 流的元素时间从 0 起算，需加上本次起流偏移
  const absPos = el => (isLive ? liveBaseRef.current + el.currentTime : el.currentTime);

  const save = (played = false) => {
    const el = vRef.current;
    if (!el || api.demo) return;
    api.saveProgress(video.id, absPos(el), durRef.current || el.duration || 0, played).catch(() => {});
  };

  // 达到观看阈值后写入一次观看历史（played=true），避免每次播放都重复写
  const markPlayed = () => {
    if (playedRef.current) return;
    playedRef.current = true;
    save(true);
  };

  // 卸载 / 切换视频时只保存进度，不写历史（历史由 markPlayed 负责）
  useEffect(() => () => save(false), [video.id]);

  const poke = () => {
    setShowUi(true);
    clearTimeout(hideTimer.current);
    // 菜单打开时不自动隐藏，避免调倍速/音量到一半控制条消失
    hideTimer.current = setTimeout(() => {
      if (!vRef.current?.paused && !openMenuRef.current) setShowUi(false);
    }, 2500);
  };
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  const toggle = () => {
    const el = vRef.current;
    if (!el) return;
    if (audioCtxRef.current?.state === 'suspended') audioCtxRef.current.resume().catch(() => {});
    if (el.paused) { el.play(); } else { el.pause(); }
    poke();
  };
  /* 点击画面：
     鼠标 —— 播放/暂停（原有行为）。
     触屏 —— 正在播放时轻点只唤出控制栏（调音量/亮度/进度用），不打断播放；
             已暂停时轻点才恢复播放。避免手指一碰画面就暂停。 */
  const onSurfaceClick = () => {
    const el = vRef.current;
    if (!el) return;
    if (pointerTypeRef.current === 'mouse') { toggle(); return; }
    if (openMenu) { setOpenMenu(null); return; } // 菜单打开时轻点画面先关菜单
    if (el.paused) { toggle(); return; }
    poke();
  };
  // 跳转到绝对时间点：live 流重载新流（?t=），其余走原生 currentTime
  const seekToAbs = sec => {
    const el = vRef.current;
    const total = durRef.current || video.duration || 0;
    const maxSec = isLive ? Math.max(0, (video.duration || total) - 0.5) : total;
    const target = Math.max(0, maxSec > 0 ? Math.min(maxSec, sec) : 0);
    if (isLive) {
      liveBaseRef.current = target;
      setLiveBase(target);
      setTime(target);
      setReload(r => r + 1); // src 变化 → 浏览器重新拉一条从 target 开始的流
      return;
    }
    if (el) el.currentTime = target;
    setTime(target);
  };
  const skip = sec => {
    const el = vRef.current;
    if (!el) return;
    seekToAbs(absPos(el) + sec);
    poke();
  };
  /* 音量支持到 200%：浏览器 video.volume 上限是 1，
     超过 100% 时通过 Web Audio 的 GainNode 放大音量 */
  const audioCtxRef = useRef(null);
  const gainRef = useRef(null);
  const ensureAudioGraph = () => {
    const el = vRef.current;
    if (!el || gainRef.current) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtxRef.current = audioCtxRef.current || new Ctx();
      const src = audioCtxRef.current.createMediaElementSource(el);
      gainRef.current = audioCtxRef.current.createGain();
      src.connect(gainRef.current);
      gainRef.current.connect(audioCtxRef.current.destination);
      gainRef.current.gain.value = volume;
      el.volume = 1; // 接入增益节点后由 GainNode 统一控制
    } catch (_) { /* 浏览器不支持 Web Audio 时退回 100% 上限 */ }
  };
  const changeVolume = v => {
    const el = vRef.current;
    if (!el) return;
    v = Math.max(0, Math.min(2, v)); // 上限 200%
    // 仅在需要放大（>100%）时才建立音频图；否则直接用原生音量，避免 AudioContext 未激活导致静音
    if (v > 1) ensureAudioGraph();
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') audioCtxRef.current.resume().catch(() => {});
    if (gainRef.current) {
      gainRef.current.gain.value = v;
      el.volume = 1;
    } else {
      el.volume = Math.min(1, v);
    }
    el.muted = v === 0 ? true : false;
    setVolume(v);
    setMuted(el.muted);
    localStorage.setItem('lv_vol', String(v));
  };
  const fullscreen = () => {
    const w = wrapRef.current;
    if (!w) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else w.requestFullscreen?.();
  };
  const pip = async () => {
    const el = vRef.current;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await el.requestPictureInPicture();
    } catch (_) { /* 浏览器不支持或正在转场 */ }
  };

  // 键盘快捷键
  useEffect(() => {
    const onKey = e => {
      const t = e.target.tagName;
      if (t === 'INPUT' || t === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'k') { e.preventDefault(); toggle(); }
      else if (k === 'arrowleft') skip(-5);
      else if (k === 'arrowright') skip(5);
      else if (k === 'arrowup') { e.preventDefault(); changeVolume(Math.min(2, volume + 0.1)); }
      else if (k === 'arrowdown') { e.preventDefault(); changeVolume(Math.max(0, volume - 0.1)); }
      else if (k === 'f') fullscreen();
      else if (k === 'm') { const el = vRef.current; el.muted = !el.muted; setMuted(el.muted); }
      else if (k === 'l') setLoop(l => { if (vRef.current) vRef.current.loop = !l; return !l; });
      else if (k === 'r') cycleRot();
      else if (k === 'pageup') { e.preventDefault(); pl?.onPrev?.(); }
      else if (k === 'pagedown') { e.preventDefault(); pl?.onNext?.(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onLoaded = () => {
    const el = vRef.current;
    el.playbackRate = speed;
    // live 流时长不可信（fMP4 的 mvhd duration 为 0），一律用数据库时长做时间轴
    setDur(isLive ? (video.duration || el.duration || 0) : (el.duration || 0));
    // 恢复上次记住的音量：>100% 且已有用户手势时才建增益图，否则用原生音量
    if (volume > 1 && gestureRef.current) changeVolume(volume);
    else { el.volume = Math.min(1, volume); el.muted = volume === 0; setMuted(el.muted); }
    // live 流的续播已由起流偏移(?t=)实现，这里不能再改 currentTime（会触发无效的原生 seek）
    if (!isLive) {
      const p = video.progress;
      if (p && p.position > 5 && p.duration > 0 && p.position / p.duration < 0.95) {
        el.currentTime = p.position;
      }
    }
  };

  const onTime = () => {
    const el = vRef.current;
    const t = absPos(el); // 绝对时间（live 需加起流偏移），用于时间轴与观看统计
    if (!dragging) setTime(t);
    const dt = t - lastTRef.current;
    if (dt > 0 && dt < 2) watchedRef.current += dt; // 忽略拖动/循环造成的跳变
    lastTRef.current = t;
    if (!playedRef.current && watchedRef.current >= 10) markPlayed(); // 观看满 10 秒才记入历史
    const now = Date.now();
    if (now - lastSave.current > 5000) { lastSave.current = now; save(false); }
  };

  // 用户手势后才安全地建立音频图（AudioContext 需在手势中激活，否则会处于 suspended 导致无声）
  useEffect(() => {
    let done = false;
    const onGesture = () => {
      gestureRef.current = true;
      if (audioCtxRef.current?.state === 'suspended') audioCtxRef.current.resume().catch(() => {});
      if (volumeRef.current > 1 && !gainRef.current) changeVolume(volumeRef.current);
      if (done) return;
      done = true;
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
    window.addEventListener('pointerdown', onGesture);
    window.addEventListener('keydown', onGesture);
    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, [video.id]);

  // 页面隐藏 / 卸载时用 sendBeacon 兜底刷新进度（不写历史）
  useEffect(() => {
    const flush = () => {
      const el = vRef.current;
      if (!el || api.demo) return;
      try {
        const body = JSON.stringify({ position: absPos(el), duration: durRef.current || el.duration || 0 });
        navigator.sendBeacon?.(`/api/videos/${video.id}/progress`, new Blob([body], { type: 'application/json' }));
      } catch (_) { /* 忽略 */ }
    };
    const onVis = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [video.id]);

  const applySpeed = s => {
    setSpeed(s);
    localStorage.setItem('lv_speed', String(s));
    if (vRef.current) vRef.current.playbackRate = s;
  };
  const applyAspect = a => {
    setAspect(a);
    localStorage.setItem('lv_aspect_' + video.id, a);
  };

  const ratio = dragging ? dragRatio : (dur > 0 ? time / dur : 0);
  // live 流地址：带上起流偏移 ?t=<秒>，reload 自增保证每次跳转 src 都变化从而重新拉流
  const src = isLive
    ? `${api.streamUrl(video)}?n=${reload}${liveBase > 0 ? `&t=${liveBase.toFixed(2)}` : ''}`
    : api.streamUrl(video);
  const barRef = useRef(null);
  const seekTo = e => {
    const rect = barRef.current.getBoundingClientRect();
    const r = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setDragRatio(r);
    return r;
  };
  const onBarDown = e => {
    setDragging(true);
    seekTo(e);
    const move = ev => seekTo(ev);
    const up = ev => {
      const r = seekTo(ev);
      seekToAbs(r * (durRef.current || video.duration || 0));
      setDragging(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // 比例解析：original=视频真实宽高（旋转90/270时互换）；fill=16:9容器拉伸填满；c:宽:高=自定义
  const vw = video.width || 16;
  const vh = video.height || 9;
  const [aw, ah] = quarter ? [vh, vw] : [vw, vh];
  const parseAspect = a => {
    if (a === 'original') return [aw, ah];
    if (a === 'fill') return [16, 9];
    const m = (a.startsWith('c:') ? a.slice(2) : a).split(':').map(Number);
    return m[0] > 0 && m[1] > 0 ? [m[0], m[1]] : [16, 9];
  };
  const [sw, sh] = parseAspect(aspect);
  const ratioNum = sw / sh;
  // 宽度取「占满可用宽度」与「视口高度可容纳」的较小值：竖屏视频不再超高需要滚动
  const aspectStyle = {
    aspectRatio: `${sw}/${sh}`,
    width: `min(100%, calc((100dvh - 210px) * ${ratioNum.toFixed(4)}))`,
    margin: '0 auto',
  };
  /* 全屏时浏览器会强制外层容器铺满屏幕（CSS 无法覆盖），画面比例改由内层盒子承载：
     非全屏时内层填满外层；全屏时内层按所选比例取屏幕能放下的最大尺寸并居中 */
  const innerStyle = isFs ? {
    width: `min(100dvw, calc(100dvh * ${ratioNum.toFixed(4)}))`,
    height: `min(100dvh, calc(100dvw / ${ratioNum.toFixed(4)}))`,
  } : { width: '100%', height: '100%' };
  const aspectLabel =
    aspect === 'original' ? '比例' :
    aspect === 'fill' ? '填满' :
    aspect.startsWith('c:') ? aspect.slice(2) : aspect;

  // 亮度 + 黑白上色的组合滤镜，直接作用于视频画面（GPU 实时渲染，零转码）
  const tintFilter = (TINTS.find(t => t.id === tint) || TINTS[0]).filter;
  const videoFilter = `brightness(${bri})${tintFilter ? ' ' + tintFilter : ''}`;

  // 旋转 90/270：用容器查询单位把视频宽高互换后居中旋转，画面始终完整
  const videoStyle = quarter ? {
    position: 'absolute', top: '50%', left: '50%',
    width: '100cqh', height: '100cqw',
    transform: `translate(-50%, -50%) rotate(${rot}deg)`,
    objectFit: aspect === 'original' ? 'contain' : 'fill',
    filter: videoFilter,
  } : {
    transform: rot ? `rotate(${rot}deg)` : undefined,
    objectFit: aspect === 'original' ? 'contain' : 'fill',
    filter: videoFilter,
  };

  const iconBtn = 'p-2 text-white/85 hover:text-white transition';

  return (
    <div
      ref={wrapRef}
      className={`player-wrap relative select-none overflow-hidden rounded-xl bg-black ring-1 ring-zinc-800 [container-type:size] ${showUi ? '' : 'cursor-none'}`}
      style={aspectStyle}
      onMouseMove={poke}
      onPointerDown={e => { pointerTypeRef.current = e.pointerType || 'mouse'; }}
      onTouchStart={() => { lastTouchRef.current = Date.now(); poke(); }}
      onMouseLeave={() => {
        // 触屏轻点后浏览器会补发 mouseleave，忽略它，否则控制条刚显示就被隐藏
        if (Date.now() - lastTouchRef.current < 800) return;
        if (!vRef.current?.paused) setShowUi(false);
      }}
    >
      {/* 内层比例盒子：全屏时承载画面比例（浏览器强制外层铺满屏幕，只能内层实现） */}
      <div
        className="absolute inset-0 flex items-center justify-center"
        onClick={onSurfaceClick}
        onDoubleClick={() => { if (pointerTypeRef.current === 'mouse') fullscreen(); }}
      >
        <div className="relative [container-type:size]" style={innerStyle}>
          <video
            ref={vRef}
            src={src}
            autoPlay
            loop={loop}
            onLoadedMetadata={onLoaded}
            onTimeUpdate={onTime}
            onPlay={() => { setPlaying(true); poke(); }}
            onPause={() => { setPlaying(false); save(false); setShowUi(true); }}
            onEnded={() => {
          setPlaying(false); markPlayed(); setShowUi(true);
          // 收藏夹连续播放：播完自动进入下一个（循环到最后回到第一个）
          if (pl?.onNext) setTimeout(() => pl.onNext(), 600);
        }}
            onError={() => { setPlayError(true); onPlayError?.(); }}
            className={quarter ? 'max-w-none max-h-none' : 'h-full w-full'}
            style={videoStyle}
          />
        </div>
      </div>

      {/* 文件离线/读取失败提示（磁盘断开时显示，不影响其他功能） */}
      {playError && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black/90 px-6 text-center">
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-12 w-12 text-amber-400 opacity-80">
            <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
          </svg>
          <p className="text-amber-200">视频文件读取失败：所在磁盘可能已离线</p>
          <p className="text-xs text-zinc-500">请检查硬盘连接，然后到「管理」页点击「开始扫描」刷新状态</p>
          <p className="max-w-full truncate text-xs text-zinc-600">{video.path}</p>
        </div>
      )}

      {/* 控制条 */}
      <div
        className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent px-3 pb-2 pt-10 transition-opacity duration-300 ${showUi ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      >
        {/* 进度条 */}
        <div
          ref={barRef}
          onPointerDown={onBarDown}
          className="group/bar relative mb-1 h-4 cursor-pointer"
        >
          <div className="absolute top-1/2 h-1 w-full -translate-y-1/2 rounded-full bg-white/25 transition-all group-hover/bar:h-1.5">
            <div className="h-full rounded-full bg-rose-500" style={{ width: `${ratio * 100}%` }} />
          </div>
          <div
            className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-500 opacity-0 transition group-hover/bar:opacity-100"
            style={{ left: `${ratio * 100}%` }}
          />
        </div>

        <div className="relative flex flex-wrap items-center gap-x-1 gap-y-0.5 text-sm">
          {/* 菜单打开时点任意处关闭（触屏没有悬停，必须有这个兜底） */}
          {openMenu && <div className="fixed inset-0 z-30" onClick={() => setOpenMenu(null)} />}
          {pl && (
            <button className={iconBtn} onClick={pl.onPrev} title={`上一个（收藏夹 ${pl.index + 1}/${pl.total}，PgUp）`}>
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
            </button>
          )}
          <button className={iconBtn} onClick={() => skip(-10)} title="后退 10 秒">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5"><path d="M11 17l-5-5 5-5M18 17l-5-5 5-5" /></svg>
          </button>
          <button className={iconBtn} onClick={toggle} title="播放/暂停（空格）">
            {playing ? (
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-6 w-6"><path d="M6 4h4v16H6zM14 4h4v16h-4z" /></svg>
            ) : (
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-6 w-6"><path d="M8 5v14l11-7z" /></svg>
            )}
          </button>
          <button className={iconBtn} onClick={() => skip(10)} title="前进 10 秒">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5"><path d="M13 17l5-5-5-5M6 17l5-5-5-5" /></svg>
          </button>
          {pl && (
            <button className={iconBtn} onClick={pl.onNext} title={`下一个（收藏夹 ${pl.index + 1}/${pl.total}，PgDn）`}>
              <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5"><path d="M6 18l8.5-6L6 6zM16 6h2v12h-2z" /></svg>
            </button>
          )}

          <span className="ml-1 text-xs text-white/80">
            {fmtDuration(dragging ? dragRatio * dur : time)} / {fmtDuration(dur)}
          </span>

          {/* 音量（最大 200%） */}
          <div className="group/vol ml-2 flex items-center">
            <button
              className={iconBtn}
              onClick={() => { const el = vRef.current; el.muted = !el.muted; setMuted(el.muted); }}
              title={muted ? '已静音（M）' : `音量 ${Math.round(volume * 100)}%（M 静音，↑↓ 调节）`}
            >
              {muted || volume === 0 ? (
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5"><path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12a9 9 0 0 0-7-8.77v2.06A7 7 0 0 1 19 12zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5"><path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06A7 7 0 0 1 19 12a7 7 0 0 1-5 6.71v2.06A9 9 0 0 0 21 12a9 9 0 0 0-7-8.77z" /></svg>
              )}
            </button>
            {/* 触屏没有 hover，音量条常显，直接拖动调节 */}
            <input
              type="range" min="0" max="2" step="0.05"
              value={muted ? 0 : volume}
              onChange={e => changeVolume(parseFloat(e.target.value))}
              className="w-0 opacity-0 transition-all group-hover/vol:w-20 group-hover/vol:opacity-100 [@media(hover:none)]:w-20 [@media(hover:none)]:opacity-100 accent-rose-500"
              title="音量（最大 200%）"
            />
            <span className={`w-0 overflow-hidden text-xs text-white/70 transition-all group-hover/vol:w-9 [@media(hover:none)]:w-9 ${volume > 1 ? 'text-rose-400' : ''}`}>
              {Math.round((muted ? 0 : volume) * 100)}%
            </span>
          </div>

          <div className="flex-1" />

          {/* 倍速 */}
          <div className="group/sp">
            <button className={`${iconBtn} min-w-12 text-xs font-bold`} title="倍速" onClick={() => toggleMenu('sp')}>
              {speed === 1 ? '倍速' : speed + 'x'}
            </button>
            {/* pb-2 桥接按钮与菜单间的空隙，鼠标移过去不会消失；菜单锚定整条控制栏右缘（而非按钮），手机上换行后也不会溢出屏幕 */}
            <div className={`${openMenu === 'sp' ? 'block' : 'hidden'} [@media(hover:hover)]:group-hover/sp:block absolute bottom-full right-0 z-40 pb-2`}>
              <div className="rounded-lg bg-zinc-900/95 py-1 ring-1 ring-zinc-700">
                {SPEEDS.map(s => (
                  <button
                    key={s}
                    onClick={() => { applySpeed(s); setOpenMenu(null); }}
                    className={`block w-full px-4 py-1 text-left text-xs hover:bg-zinc-700 ${s === speed ? 'text-rose-400 font-bold' : ''}`}
                  >
                    {s}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 画面比例 */}
          <div className="group/as">
            <button className={`${iconBtn} text-xs ${aspect !== 'original' ? 'text-rose-400' : ''}`} title="画面比例" onClick={() => toggleMenu('as')}>{aspectLabel}</button>
            {/* pb-2 桥接按钮与菜单间的空隙，鼠标移过去不会消失 */}
            <div className={`${openMenu === 'as' ? 'block' : 'hidden'} [@media(hover:hover)]:group-hover/as:block absolute bottom-full right-0 z-40 pb-2`}>
              <div className="rounded-lg bg-zinc-900/95 py-1 ring-1 ring-zinc-700">
                {ASPECTS.map(a => (
                  <button
                    key={a.id}
                    onClick={() => { applyAspect(a.id); setOpenMenu(null); }}
                    className={`block w-full whitespace-nowrap px-4 py-1 text-left text-xs hover:bg-zinc-700 ${a.id === aspect ? 'text-rose-400 font-bold' : ''}`}
                  >
                    {a.label}
                  </button>
                ))}
                <div className="mt-1 flex items-center gap-1 border-t border-zinc-700 px-3 pt-2 pb-1">
                  <input
                    type="text" inputMode="numeric" placeholder="宽" defaultValue={customW}
                    onChange={e => setCustomW(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-10 rounded bg-zinc-800 px-1 py-0.5 text-center text-xs outline-none ring-1 ring-zinc-700 focus:ring-rose-500"
                  />
                  <span className="text-xs text-white/60">:</span>
                  <input
                    type="text" inputMode="numeric" placeholder="高" defaultValue={customH}
                    onChange={e => setCustomH(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-10 rounded bg-zinc-800 px-1 py-0.5 text-center text-xs outline-none ring-1 ring-zinc-700 focus:ring-rose-500"
                  />
                  <button
                    onClick={() => {
                      const w = parseInt(customW), h = parseInt(customH);
                      if (w > 0 && h > 0) { applyAspect(`c:${w}:${h}`); setOpenMenu(null); }
                    }}
                    className="rounded bg-rose-600 px-2 py-0.5 text-xs hover:bg-rose-500"
                  >自定义</button>
                </div>
              </div>
            </div>
          </div>

          {/* 亮度调节 */}
          <div className="group/bri">
            <button className={`${iconBtn} text-xs ${bri !== 1 ? 'text-rose-400' : ''}`} title="视频亮度（调视频画面，非屏幕亮度）" onClick={() => toggleMenu('bri')}>
              {bri === 1 ? '亮度' : Math.round(bri * 100) + '%'}
            </button>
            {/* pb-2 桥接按钮与菜单间的空隙 */}
            <div className={`${openMenu === 'bri' ? 'block' : 'hidden'} [@media(hover:hover)]:group-hover/bri:block absolute bottom-full right-0 z-40 pb-2`}>
              <div className="w-44 rounded-lg bg-zinc-900/95 px-3 py-2 ring-1 ring-zinc-700">
                <div className="mb-1 flex items-center justify-between text-xs text-white/70">
                  <span>视频亮度</span>
                  <button onClick={() => applyBri(1)} className="text-rose-400 hover:text-rose-300" title="重置为 100%">
                    {Math.round(bri * 100)}% ⟲
                  </button>
                </div>
                <input
                  type="range" min="0.5" max="5" step="0.05" value={bri}
                  onChange={e => applyBri(parseFloat(e.target.value))}
                  className="w-full accent-rose-500"
                />
                <div className="flex justify-between text-[10px] text-white/40"><span>50%</span><span>100%</span><span>500%</span></div>
              </div>
            </div>
          </div>

          {/* 黑白上色（色调渲染） */}
          <div className="group/tint">
            <button className={`${iconBtn} text-xs ${tint !== 'off' ? 'text-rose-400' : ''}`} title="黑白视频上色（色调渲染）" onClick={() => toggleMenu('tint')}>
              {tint === 'off' ? '上色' : (TINTS.find(t => t.id === tint) || {}).label}
            </button>
            {/* pb-2 桥接按钮与菜单间的空隙 */}
            <div className={`${openMenu === 'tint' ? 'block' : 'hidden'} [@media(hover:hover)]:group-hover/tint:block absolute bottom-full right-0 z-40 pb-2`}>
              <div className="rounded-lg bg-zinc-900/95 py-1 ring-1 ring-zinc-700">
                <div className="px-3 py-1 text-[10px] text-white/40">黑白视频色调渲染</div>
                {TINTS.map(t => (
                  <button
                    key={t.id}
                    onClick={() => { applyTint(t.id); setOpenMenu(null); }}
                    className={`block w-full whitespace-nowrap px-4 py-1 text-left text-xs hover:bg-zinc-700 ${t.id === tint ? 'text-rose-400 font-bold' : ''}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            className={`${iconBtn} flex items-center gap-0.5 ${rot ? 'text-rose-400' : ''}`}
            onClick={cycleRot}
            title="旋转画面（R），按视频记忆"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5">
              <path d="M15.55 5.55 11 1v3.07C7.06 4.56 4 7.92 4 12s3.06 7.44 7 7.93v-2.02c-2.84-.48-5-2.94-5-5.91s2.16-5.43 5-5.91V10l4.55-4.45zM19.93 11h-1.1c-.47-2.81-2.35-5.07-4.83-5.91V3.07A8.004 8.004 0 0 1 19.93 11z" />
            </svg>
            {rot > 0 && <span className="text-xs">{rot}°</span>}
          </button>
          <button
            className={`${iconBtn} ${loop ? 'text-rose-400' : ''}`}
            onClick={() => setLoop(l => { if (vRef.current) vRef.current.loop = !l; return !l; })}
            title="循环播放（L）"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5"><path d="M12 4V1L8 5l4 4V6a6 6 0 0 1 6 6 6 6 0 0 1-.7 2.8l1.5 1.5A8 8 0 0 0 20 12a8 8 0 0 0-8-8zm6 10a6 6 0 0 1-6 6v3l4-4-4-4v3a6 6 0 0 1-6-6c0-1 .2-1.9.7-2.8l-1.5-1.5A8 8 0 0 0 4 12a8 8 0 0 0 8 8v-3l4 4 4-4-4-4z" transform="scale(0.9) translate(1.3,1.3)"/></svg>
          </button>
          <button className={iconBtn} onClick={pip} title="画中画">
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5"><path d="M19 7h-8v6h8V7zm2-4H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H3V5h18v14z" /></svg>
          </button>
          <button className={iconBtn} onClick={fullscreen} title="全屏（F）">
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" /></svg>
          </button>
        </div>
      </div>
    </div>
  );
}
