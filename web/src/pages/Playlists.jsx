import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';

export default function Playlists() {
  const [items, setItems] = useState(null);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState(0); // 正在重命名的收藏夹 id
  const [editName, setEditName] = useState('');

  const load = () => api.getPlaylists().then(setItems).catch(() => setItems([]));
  useEffect(() => { load(); }, []);

  const create = async () => {
    const n = name.trim();
    if (!n) return;
    await api.createPlaylist(n).catch(() => {});
    setName('');
    load();
  };
  const startRename = pl => { setEditing(pl.id); setEditName(pl.name); };
  const rename = async () => {
    const n = editName.trim();
    if (n) await api.renamePlaylist(editing, n).catch(() => {});
    setEditing(0);
    load();
  };
  const remove = async pl => {
    if (!window.confirm(`删除收藏夹「${pl.name}」？\n（只解散收藏夹，不会删除视频本身）`)) return;
    await api.deletePlaylist(pl.id).catch(() => {});
    load();
  };

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">收藏夹</h1>
        <div className="ml-auto flex gap-2">
          <input
            value={name}
            onChange={e => setName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && create()}
            placeholder="新收藏夹名称…"
            className="w-52 rounded-lg bg-zinc-800 px-3 py-2 text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-rose-500"
          />
          <button onClick={create} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium hover:bg-rose-500">
            新建收藏夹
          </button>
        </div>
      </div>

      {!items ? (
        <div className="py-20 text-center text-zinc-500">加载中…</div>
      ) : items.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center gap-2 text-zinc-500">
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-14 w-14 opacity-40"><path d="M4 6H2v14a2 2 0 0 0 2 2h14v-2H4V6zm16-4H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-8 12.5v-9l6 4.5-6 4.5z" /></svg>
          <p>还没有收藏夹，新建一个，或在视频卡片/播放页点「＋收藏夹」</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {items.map(pl => (
            <div key={pl.id} className="group relative">
              <Link to={`/playlists/${pl.id}`} className="block">
                <div className="relative aspect-video overflow-hidden rounded-xl bg-zinc-800 ring-1 ring-zinc-800 transition group-hover:ring-zinc-600">
                  {pl.cover_id ? (
                    <img src={api.thumbUrl({ id: pl.cover_id })} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-700">
                      <svg viewBox="0 0 24 24" fill="currentColor" className="h-12 w-12"><path d="M4 6H2v14a2 2 0 0 0 2 2h14v-2H4V6zm16-4H8a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-8 12.5v-9l6 4.5-6 4.5z" /></svg>
                    </div>
                  )}
                  <span className="absolute bottom-2 right-2 rounded bg-black/75 px-1.5 py-0.5 text-xs">
                    {pl.video_count} 个视频
                  </span>
                </div>
              </Link>
              <div className="mt-2 flex items-center gap-1.5">
                {editing === pl.id ? (
                  <>
                    <input
                      autoFocus
                      value={editName}
                      onChange={e => setEditName(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') setEditing(0); }}
                      onBlur={rename}
                      className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1 text-sm outline-none ring-1 ring-rose-500"
                    />
                  </>
                ) : (
                  <Link to={`/playlists/${pl.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:text-sky-400">
                    {pl.name}
                  </Link>
                )}
                <button onClick={() => startRename(pl)} title="重命名"
                  className="shrink-0 rounded p-1 text-zinc-500 opacity-0 transition hover:bg-zinc-800 hover:text-white group-hover:opacity-100">
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" /></svg>
                </button>
                <button onClick={() => remove(pl)} title="删除收藏夹"
                  className="shrink-0 rounded p-1 text-zinc-500 opacity-0 transition hover:bg-red-500/20 hover:text-red-300 group-hover:opacity-100">
                  <svg viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" /></svg>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
