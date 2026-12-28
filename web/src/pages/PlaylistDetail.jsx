import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import api from '../api';
import { fmtDuration, stripExt } from '../format';

export default function PlaylistDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [pl, setPl] = useState(null);
  const [error, setError] = useState('');
  const dragIdx = useRef(null);
  const [overIdx, setOverIdx] = useState(null);

  const load = () => api.getPlaylist(id).then(setPl).catch(e => setError(e.message));
  useEffect(() => { setPl(null); load(); }, [id]);

  /* 拖拽排序：拖动行换位，松手后立即保存新顺序 */
  const onDragStart = i => e => {
    dragIdx.current = i;
    e.dataTransfer.effectAllowed = 'move';
  };
  const onDragOver = i => e => {
    e.preventDefault();
    if (dragIdx.current !== null && i !== overIdx) setOverIdx(i);
  };
  const applyOrder = (from, to) => {
    if (from === null || from === to) return;
    const items = [...pl.items];
    const [moved] = items.splice(from, 1);
    items.splice(to, 0, moved);
    setPl({ ...pl, items });
    api.playlistSetOrder(pl.id, items.map(v => v.id)).catch(() => {});
  };
  const onDrop = i => e => {
    e.preventDefault();
    applyOrder(dragIdx.current, i);
    dragIdx.current = null;
    setOverIdx(null);
  };
  const onDragEnd = () => { dragIdx.current = null; setOverIdx(null); };

  const removeVideo = async videoId => {
    setPl(p => ({ ...p, items: p.items.filter(v => v.id !== videoId) }));
    await api.playlistRemoveVideo(pl.id, videoId).catch(() => {});
  };

  if (error) return <div className="py-20 text-center text-zinc-500">{error}</div>;
  if (!pl) return <div className="py-20 text-center text-zinc-500">加载中…</div>;

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <Link to="/playlists" className="text-sm text-zinc-400 hover:text-white">← 收藏夹</Link>
        <h1 className="text-xl font-semibold">{pl.name}</h1>
        <span className="text-sm text-zinc-500">{pl.items.length} 个视频</span>
        {pl.items.length > 0 && (
          <button
            onClick={() => navigate(`/watch/${pl.items[0].id}?pl=${pl.id}`)}
            className="ml-auto flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium hover:bg-rose-500"
          >
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><path d="M8 5v14l11-7z" /></svg>
            顺序播放全部
          </button>
        )}
      </div>
      {pl.items.length > 1 && <p className="mb-4 text-xs text-zinc-600">拖动左侧手柄可调整播放顺序</p>}

      {pl.items.length === 0 ? (
        <p className="py-20 text-center text-zinc-500">收藏夹是空的，去视频卡片或播放页点「＋收藏夹」添加</p>
      ) : (
        <div className="space-y-2">
          {pl.items.map((v, i) => {
            const pct = v.prog_duration > 0 ? Math.min(100, Math.round((v.prog_position / v.prog_duration) * 100)) : 0;
            return (
              <div
                key={v.id}
                draggable
                onDragStart={onDragStart(i)}
                onDragOver={onDragOver(i)}
                onDrop={onDrop(i)}
                onDragEnd={onDragEnd}
                className={`flex items-center gap-3 rounded-xl bg-zinc-900 p-3 ring-1 transition ${
                  overIdx === i && dragIdx.current !== null && dragIdx.current !== i
                    ? 'ring-rose-500' : 'ring-zinc-800'
                }`}
              >
                <span className="cursor-grab shrink-0 p-1 text-zinc-600 hover:text-zinc-300 active:cursor-grabbing" title="拖动排序">
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4"><path d="M8 5h2v2H8V5zm6 0h2v2h-2V5zM8 11h2v2H8v-2zm6 0h2v2h-2v-2zm-6 6h2v2H8v-2zm6 0h2v2h-2v-2z" /></svg>
                </span>
                <span className="w-6 shrink-0 text-center text-sm text-zinc-500">{i + 1}</span>
                <Link to={`/watch/${v.id}?pl=${pl.id}`} className="flex min-w-0 flex-1 items-center gap-4">
                  <div className="relative h-20 w-36 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                    <img src={api.thumbUrl(v)} alt="" loading="lazy" className="h-full w-full object-cover" />
                    <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-xs">{fmtDuration(v.duration)}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{stripExt(v.filename)}</div>
                    {pct > 1 && (
                      <div className="mt-2 h-1 w-48 overflow-hidden rounded-full bg-zinc-800">
                        <div className="h-full bg-rose-500" style={{ width: pct + '%' }} />
                      </div>
                    )}
                  </div>
                  <span className="shrink-0 text-xs text-zinc-500">{pct > 1 && pct < 95 ? `看到 ${pct}%` : pct >= 95 ? '已看完' : ''}</span>
                </Link>
                <button
                  onClick={() => removeVideo(v.id)}
                  title="从收藏夹移除（不删除视频）"
                  className="shrink-0 rounded-lg p-2 text-zinc-500 transition hover:bg-red-500/20 hover:text-red-300"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4"><path d="M18 6 6 18M6 6l12 12" /></svg>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
