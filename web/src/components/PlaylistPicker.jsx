import React, { useEffect, useRef, useState } from 'react';
import api from '../api';

/**
 * 「加入收藏夹」弹出选择器。
 * children 是触发按钮；列表中勾选/取消即加入/移出；底部可当场新建收藏夹。
 * className 用于外层定位（如在卡片右上角 absolute）。
 */
export default function PlaylistPicker({ videoId, className = 'relative', children }) {
  const [open, setOpen] = useState(false);
  const [lists, setLists] = useState([]);
  const [checked, setChecked] = useState(new Set());
  const [newName, setNewName] = useState('');
  const boxRef = useRef(null);

  const load = async () => {
    try {
      const [pls, mine] = await Promise.all([api.getPlaylists(), api.getVideoPlaylists(videoId)]);
      setLists(pls);
      setChecked(new Set(mine));
    } catch (_) { /* 忽略 */ }
  };
  useEffect(() => { if (open) load(); }, [open, videoId]);

  // 点击外部关闭
  useEffect(() => {
    if (!open) return;
    const h = e => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', h);
    return () => document.removeEventListener('pointerdown', h);
  }, [open]);

  const toggle = async pl => {
    const has = checked.has(pl.id);
    // 先乐观更新，失败回滚
    setChecked(s => { const n = new Set(s); has ? n.delete(pl.id) : n.add(pl.id); return n; });
    setLists(ls => ls.map(l => l.id === pl.id ? { ...l, video_count: l.video_count + (has ? -1 : 1) } : l));
    try {
      if (has) await api.playlistRemoveVideo(pl.id, videoId);
      else await api.playlistAddVideo(pl.id, videoId);
    } catch (_) { load(); }
  };

  const create = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const r = await api.createPlaylist(name);
      await api.playlistAddVideo(r.id, videoId);
      setNewName('');
      load();
    } catch (_) { /* 忽略 */ }
  };

  return (
    <div ref={boxRef} className={`${className} ${open ? 'z-40' : ''}`}>
      <span onClick={e => { e.preventDefault(); e.stopPropagation(); setOpen(o => !o); }}>
        {children}
      </span>
      {open && (
        <div
          className="absolute right-0 top-full z-30 mt-1 w-56 rounded-xl bg-zinc-900 p-2 shadow-xl ring-1 ring-zinc-700"
          onClick={e => { e.preventDefault(); e.stopPropagation(); }}
        >
          <div className="px-1 pb-1 text-xs text-zinc-500">加入收藏夹</div>
          <div className="max-h-48 overflow-y-auto">
            {lists.map(pl => (
              <button
                key={pl.id}
                onClick={() => toggle(pl)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-zinc-800"
              >
                <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${checked.has(pl.id) ? 'border-rose-500 bg-rose-500 text-white' : 'border-zinc-600'}`}>
                  {checked.has(pl.id) && (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="h-3 w-3"><path d="M5 13l4 4L19 7" /></svg>
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate">{pl.name}</span>
                <span className="shrink-0 text-xs text-zinc-500">{pl.video_count}</span>
              </button>
            ))}
            {lists.length === 0 && <p className="px-2 py-3 text-center text-xs text-zinc-500">还没有收藏夹，在下面新建一个</p>}
          </div>
          <div className="mt-1 flex gap-1 border-t border-zinc-800 pt-2">
            <input
              value={newName}
              onChange={e => setNewName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); create(); } }}
              placeholder="新建收藏夹…"
              className="min-w-0 flex-1 rounded-lg bg-zinc-800 px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-rose-500"
            />
            <button onClick={create} className="shrink-0 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs hover:bg-rose-500">新建</button>
          </div>
        </div>
      )}
    </div>
  );
}
