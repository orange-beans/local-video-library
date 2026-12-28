import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';
import { fmtDuration, fmtTime, stripExt } from '../format';

export default function History() {
  const [items, setItems] = useState(null);

  useEffect(() => { api.getHistory().then(setItems).catch(() => setItems([])); }, []);

  // 只删 history 表记录，不影响收藏/标签/播放进度
  const removeOne = async (e, historyId) => {
    e.preventDefault();
    e.stopPropagation();
    await api.deleteHistory(historyId).catch(() => {});
    setItems(list => list.filter(v => v.history_id !== historyId));
  };

  const clearAll = async () => {
    if (!window.confirm(`确定清空全部 ${items.length} 条观看历史吗？\n（不影响收藏、标签和播放进度）`)) return;
    await api.clearHistory().catch(() => {});
    setItems([]);
  };

  if (!items) return <div className="py-20 text-center text-zinc-500">加载中…</div>;

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-xl font-semibold">观看历史</h1>
        {items.length > 0 && (
          <button
            onClick={clearAll}
            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-red-500/20 hover:text-red-300 transition"
          >
            清空历史
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="py-20 text-center text-zinc-500">还没有观看记录</p>
      ) : (
        <div className="space-y-2">
          {items.map(v => {
            const pct = v.prog_duration > 0 ? Math.min(100, Math.round((v.prog_position / v.prog_duration) * 100)) : 0;
            return (
              <Link
                key={v.history_id}
                to={`/watch/${v.id}`}
                className="group/item flex items-center gap-4 rounded-xl bg-zinc-900 p-3 ring-1 ring-zinc-800 hover:ring-zinc-600 transition"
              >
                <div className="relative h-20 w-36 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                  <img src={api.thumbUrl(v)} alt="" loading="lazy" className="h-full w-full object-cover" />
                  <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1 text-xs">{fmtDuration(v.duration)}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{stripExt(v.filename)}</div>
                  <div className="mt-1 text-xs text-zinc-500">{fmtTime(v.watched_at)}</div>
                  {pct > 1 && (
                    <div className="mt-2 h-1 w-48 overflow-hidden rounded-full bg-zinc-800">
                      <div className="h-full bg-rose-500" style={{ width: pct + '%' }} />
                    </div>
                  )}
                </div>
                <span className="shrink-0 text-xs text-zinc-500">{pct > 1 && pct < 95 ? `看到 ${pct}%` : pct >= 95 ? '已看完' : ''}</span>
                <button
                  onClick={e => removeOne(e, v.history_id)}
                  title="删除这条观看记录（不影响收藏/标签/进度）"
                  className="shrink-0 rounded-lg p-2 text-zinc-500 opacity-0 transition hover:bg-red-500/20 hover:text-red-300 group-hover/item:opacity-100"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4"><path d="M18 6 6 18M6 6l12 12" /></svg>
                </button>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
