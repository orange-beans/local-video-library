import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';
import PlaylistPicker from './PlaylistPicker';
import { fmtDuration, stripExt, tagColor } from '../format';

export default function VideoCard({ video, onFavChange }) {
  const [imgError, setImgError] = useState(false);
  const [fav, setFav] = useState(!!video.favorite);
  const pct = video.prog_duration > 0 ? Math.min(100, (video.prog_position / video.prog_duration) * 100) : 0;

  const toggleFav = async e => {
    e.preventDefault();
    e.stopPropagation();
    const next = !fav;
    setFav(next);
    try { await api.patchVideo(video.id, { favorite: next }); onFavChange?.(video.id, next); }
    catch { setFav(!next); }
  };

  return (
    <Link to={`/watch/${video.id}`} className="group relative block">
      <div className="relative aspect-video overflow-hidden rounded-xl bg-zinc-800 ring-1 ring-zinc-800 group-hover:ring-zinc-600 transition">
        {!imgError ? (
          <img
            src={api.thumbUrl(video)}
            alt={video.filename}
            loading="lazy"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-zinc-600">
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-12 w-12"><path d="M8 5v14l11-7z" /></svg>
          </div>
        )}
        <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-xs font-medium">
          {fmtDuration(video.duration)}
        </span>
        {video.width >= 1920 && (
          <span className="absolute top-2 left-2 rounded bg-black/75 px-1.5 py-0.5 text-xs text-amber-300">
            {video.height >= 2160 ? '4K' : '1080P'}
          </span>
        )}
        <button
          onClick={toggleFav}
          title={fav ? '取消收藏' : '收藏'}
          className={`absolute top-2 right-2 rounded-full p-1.5 backdrop-blur transition ${
            fav ? 'bg-black/60 text-rose-400' : 'bg-black/40 text-white/70 opacity-0 group-hover:opacity-100 max-md:opacity-100'
          }`}
        >
          <svg viewBox="0 0 24 24" fill={fav ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" className="h-4 w-4">
            <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z" />
          </svg>
        </button>
        {pct > 1 && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/50">
            <div className="h-full bg-rose-500" style={{ width: pct + '%' }} />
          </div>
        )}
      </div>
      {/* 收藏夹选择器放在缩略图容器外，避免下拉菜单被 overflow-hidden 裁掉；手机上悬浮按钮常驻可见（无 hover） */}
      <PlaylistPicker videoId={video.id} className="absolute top-10 right-2">
        <button
          title="加入收藏夹"
          className="block rounded-full bg-black/40 p-1.5 text-white/70 opacity-0 backdrop-blur transition hover:text-white group-hover:opacity-100 max-md:opacity-100"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      </PlaylistPicker>
      <div className="mt-2">
        <div className="line-clamp-2 text-sm font-medium leading-snug group-hover:text-sky-400 transition">
          {stripExt(video.filename)}
        </div>
        {video.tags?.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {video.tags.slice(0, 3).map(t => {
              const c = tagColor(t);
              return (
                <span key={t.id} className="rounded px-1.5 py-0.5 text-xs"
                  style={{ color: c, backgroundColor: c + '22' }}>
                  {t.name}
                </span>
              );
            })}
            {video.tags.length > 3 && (
              <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-400"
                title={video.tags.slice(3).map(t => t.name).join('、')}>
                +{video.tags.length - 3}
              </span>
            )}
          </div>
        )}
      </div>
    </Link>
  );
}
