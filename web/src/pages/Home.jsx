import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams, useLocation } from 'react-router-dom';
import api from '../api';
import VideoCard from '../components/VideoCard';
import { tagColor } from '../format';

const SORTS = [
  { value: 'added_at', label: '收录时间' },
  { value: 'mtime', label: '文件日期' },
  { value: 'filename', label: '名称' },
  { value: 'duration', label: '时长' },
  { value: 'size', label: '大小' },
];

export default function Home() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') || '';
  const tag = params.get('tag') || '';
  const fav = params.get('fav') === '1';
  const sort = params.get('sort') || 'added_at';
  const order = params.get('order') || 'desc';
  const page = parseInt(params.get('page')) || 1;

  const location = useLocation();
  // 记住首页的搜索/筛选/页码状态，从播放页「返回视频库」时原样恢复；
  // 修改搜索或点导航「首页」时 URL 变了，这里也会自动覆盖为新状态
  useEffect(() => {
    sessionStorage.setItem('lv_home_qs', location.search);
  }, [location.search]);

  const [data, setData] = useState(null);
  const [tags, setTags] = useState([]);
  const [continueList, setContinueList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tagQuery, setTagQuery] = useState('');
  const [showAllTags, setShowAllTags] = useState(false);
  const isDefaultView = !q && !tag && !fav && page === 1;

  // 筛选栏标签：只显示有视频的，支持搜索 + 折叠；当前选中的标签始终显示
  const usableTags = tags.filter(t => t.video_count > 0);
  const tagKw = tagQuery.trim().toLowerCase();
  const matchedTags = tagKw ? usableTags.filter(t => t.name.toLowerCase().includes(tagKw)) : usableTags;
  const TAG_LIMIT = 8;
  let visibleTags = tagKw || showAllTags ? matchedTags : matchedTags.slice(0, TAG_LIMIT);
  if (tag && !visibleTags.some(t => t.name === tag)) {
    const active = usableTags.find(t => t.name === tag);
    if (active) visibleTags = [active, ...visibleTags];
  }

  const patchParams = obj => {
    const next = new URLSearchParams(params);
    Object.entries(obj).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.getVideos({ q, tag, favorite: fav ? '1' : '', sort, order, page, pageSize: 60 }));
    } finally { setLoading(false); }
  }, [q, tag, fav, sort, order, page]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.getTags().then(setTags).catch(() => {}); }, []);
  useEffect(() => {
    if (isDefaultView) api.getContinueWatching().then(setContinueList).catch(() => {});
  }, [isDefaultView]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  // 页码输入框：跟随实际页码同步；回车或点「跳转」生效，失焦则还原
  const [pageInput, setPageInput] = useState('1');
  useEffect(() => { setPageInput(String(page)); }, [page]);

  const gotoPage = () => {
    const n = parseInt(pageInput, 10);
    if (!Number.isFinite(n)) { setPageInput(String(page)); return; }
    const target = Math.min(totalPages, Math.max(1, n));
    setPageInput(String(target));
    if (target !== page) patchParams({ page: target === 1 ? '' : String(target) });
  };

  return (
    <div>
      {/* 继续观看 */}
      {isDefaultView && continueList.length > 0 && (
        <div className="mb-6">
          <h2 className="mb-3 text-lg font-semibold">继续观看</h2>
          <div className="flex gap-4 overflow-x-auto pb-2">
            {continueList.map(v => (
              <div key={v.id} className="w-56 shrink-0">
                <VideoCard video={v} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 筛选栏 */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          onClick={() => patchParams({ fav: fav ? '' : '1', page: '' })}
          className={`rounded-full px-3 py-1.5 text-sm transition ${
            fav ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/50' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
          }`}
        >
          ♥ 收藏
        </button>
        {usableTags.length > 5 && (
          <div className="relative">
            <input
              value={tagQuery}
              onChange={e => setTagQuery(e.target.value)}
              placeholder="筛选标签"
              className="w-28 rounded-full bg-zinc-800 py-1.5 pl-7 pr-3 text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-sky-500"
            />
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500">
              <circle cx="11" cy="11" r="7" /><path d="M21 21l-3.5-3.5" />
            </svg>
          </div>
        )}
        {visibleTags.map(t => {
          const active = tag === t.name;
          const c = tagColor(t);
          return (
            <button
              key={t.id}
              onClick={() => patchParams({ tag: active ? '' : t.name, page: '' })}
              className={`rounded-full px-3 py-1.5 text-sm transition ${active ? '' : 'bg-zinc-800 text-zinc-400 hover:bg-zinc-700'}`}
              style={active ? { color: c, backgroundColor: c + '22', boxShadow: `inset 0 0 0 1px ${c}80` } : undefined}
            >
              {t.name}
              <span className="ml-1 text-xs opacity-60">{t.video_count}</span>
            </button>
          );
        })}
        {!tagKw && matchedTags.length > TAG_LIMIT && (
          <button
            onClick={() => setShowAllTags(v => !v)}
            className="rounded-full px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800"
          >
            {showAllTags ? '收起' : `更多 +${matchedTags.length - TAG_LIMIT}`}
          </button>
        )}
        <div className="ml-auto flex items-center gap-2 text-sm text-zinc-400">
          <select
            value={sort}
            onChange={e => patchParams({ sort: e.target.value, page: '' })}
            className="rounded-lg bg-zinc-800 px-2 py-1.5 outline-none"
          >
            {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <button
            onClick={() => patchParams({ order: order === 'desc' ? 'asc' : 'desc' })}
            className="rounded-lg bg-zinc-800 px-2.5 py-1.5 hover:bg-zinc-700"
            title={order === 'desc' ? '降序' : '升序'}
          >
            {order === 'desc' ? '↓' : '↑'}
          </button>
        </div>
      </div>

      {/* 网格 */}
      {loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="animate-pulse">
              <div className="aspect-video rounded-xl bg-zinc-800" />
              <div className="mt-2 h-4 w-3/4 rounded bg-zinc-800" />
            </div>
          ))}
        </div>
      ) : !data || data.items.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center gap-2 text-zinc-500">
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-14 w-14 opacity-40"><path d="M21 3H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM8 8.5v7l6-3.5z" /></svg>
          <p>{q || tag || fav ? '没有符合条件的视频' : '视频库为空，请到「管理」页添加视频文件夹并扫描'}</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {data.items.map(v => (
              <VideoCard key={v.id} video={v} onFavChange={() => { if (fav) load(); }} />
            ))}
          </div>
          {totalPages > 1 && (
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-sm">
              <button disabled={page <= 1} onClick={() => patchParams({ page: '' })}
                className="rounded-lg bg-zinc-800 px-3 py-1.5 disabled:opacity-40 hover:bg-zinc-700">首页</button>
              <button disabled={page <= 1} onClick={() => patchParams({ page: String(page - 1) })}
                className="rounded-lg bg-zinc-800 px-3 py-1.5 disabled:opacity-40 hover:bg-zinc-700">上一页</button>
              <span className="flex items-center gap-1.5 text-zinc-400">
                第
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={pageInput}
                  onChange={e => setPageInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') gotoPage(); }}
                  onBlur={() => setPageInput(String(page))}
                  aria-label="输入页码"
                  className="w-16 rounded-lg bg-zinc-800 px-2 py-1.5 text-center text-zinc-100 outline-none focus:ring-1 focus:ring-sky-500"
                />
                / {totalPages} 页（共 {data.total} 个）
              </span>
              <button
                onMouseDown={e => e.preventDefault()}
                onClick={gotoPage}
                className="rounded-lg bg-zinc-800 px-3 py-1.5 hover:bg-zinc-700"
              >跳转</button>
              <button disabled={page >= totalPages} onClick={() => patchParams({ page: String(page + 1) })}
                className="rounded-lg bg-zinc-800 px-3 py-1.5 disabled:opacity-40 hover:bg-zinc-700">下一页</button>
              <button disabled={page >= totalPages} onClick={() => patchParams({ page: String(totalPages) })}
                className="rounded-lg bg-zinc-800 px-3 py-1.5 disabled:opacity-40 hover:bg-zinc-700">尾页</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
