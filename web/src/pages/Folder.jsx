import React, { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import api from '../api';
import VideoCard from '../components/VideoCard';

const SORTS = [
  { value: 'filename', label: '名称' },
  { value: 'added_at', label: '收录时间' },
  { value: 'mtime', label: '文件日期' },
  { value: 'duration', label: '时长' },
  { value: 'size', label: '大小' },
];

function FolderIcon({ className }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z" />
    </svg>
  );
}

/**
 * 文件夹浏览：只展示「管理」页已添加路径范围内的视频。
 * 数据全部来自库内视频记录（不读文件系统目录），因此不会出现图片、文档等其它类型文件。
 * 无 dir 参数时展示已添加的根路径；有 dir 时展示面包屑 + 子文件夹 + 当前层视频。
 */
export default function Folder() {
  const [params, setParams] = useSearchParams();
  const dir = params.get('dir') || '';
  const sort = params.get('sort') || 'filename';
  const order = params.get('order') || 'asc';
  const page = parseInt(params.get('page')) || 1;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setData(null);
    setError('');
    api.browseFolder({ path: dir, sort, order, page, pageSize: 60 })
      .then(setData)
      .catch(e => setError(e.message || '加载失败'));
  }, [dir, sort, order, page]);

  useEffect(() => { window.scrollTo(0, 0); }, [dir]);

  const patchParams = obj => {
    const next = new URLSearchParams(params);
    Object.entries(obj).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    setParams(next, { replace: true });
  };
  const folderHref = p => `/folder?dir=${encodeURIComponent(p)}`;

  if (error) return <div className="py-20 text-center text-rose-400">{error}</div>;
  if (!data) return <div className="py-20 text-center text-zinc-500">加载中…</div>;

  // 根路径列表：只能从管理页已添加的路径进入
  if (!dir) {
    return (
      <div>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold">文件夹</h1>
          <span className="text-xs text-zinc-500">仅显示「管理」页已添加路径中的视频</span>
          <Link to="/manage" className="ml-auto rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-700">
            管理路径
          </Link>
        </div>
        {data.roots.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-zinc-500">
            <FolderIcon className="h-14 w-14 opacity-30" />
            <p>还没有添加任何视频路径</p>
            <Link to="/manage" className="text-sky-400 hover:text-sky-300">去「管理」页添加路径并扫描</Link>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.roots.map(r => (
              <Link
                key={r.id}
                to={folderHref(r.path)}
                className="group flex items-center gap-3 rounded-xl bg-zinc-900 p-4 ring-1 ring-zinc-800 transition hover:ring-zinc-600"
              >
                <FolderIcon className="h-6 w-6 shrink-0 text-amber-400" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm text-zinc-200" title={r.path}>{r.path}</div>
                  <div className="text-xs text-zinc-500">{r.video_count} 个视频</div>
                </div>
                <span className="text-zinc-600 group-hover:text-zinc-400">›</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(data.total / (data.pageSize || 60)));
  const lastCrumb = data.crumbs.length - 1;

  return (
    <div>
      {/* 面包屑 + 排序 */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-zinc-400">
        <Link to="/" className="hover:text-white">首页</Link>
        {data.crumbs.map((c, i) => (
          <React.Fragment key={c.path}>
            <span className="text-zinc-600">/</span>
            {i === lastCrumb ? (
              <span className="inline-flex items-center gap-1.5 text-amber-300" title={c.path}>
                <FolderIcon className="h-4 w-4" />{c.name}
              </span>
            ) : (
              <Link to={folderHref(c.path)} className="hover:text-white" title={c.path}>{c.name}</Link>
            )}
          </React.Fragment>
        ))}
        <span className="text-zinc-500">（{data.total} 个视频{data.dirs.length > 0 ? `，${data.dirs.length} 个子文件夹` : ''}）</span>

        <div className="ml-auto flex items-center gap-2">
          <select
            value={sort}
            onChange={e => patchParams({ sort: e.target.value, page: '' })}
            className="rounded-lg bg-zinc-800 px-2 py-1.5 text-zinc-300 outline-none"
          >
            {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <button
            onClick={() => patchParams({ order: order === 'desc' ? 'asc' : 'desc', page: '' })}
            className="rounded-lg bg-zinc-800 px-2.5 py-1.5 text-zinc-300 hover:bg-zinc-700"
            title={order === 'desc' ? '降序' : '升序'}
          >
            {order === 'desc' ? '↓' : '↑'}
          </button>
        </div>
      </div>
      <p className="mb-4 truncate text-xs text-zinc-600" title={data.path}>{data.path}</p>

      {/* 子文件夹（点击进入下一层） */}
      {data.dirs.length > 0 && (
        <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {data.dirs.map(d => (
            <Link
              key={d.path}
              to={folderHref(d.path)}
              title={d.path}
              className="group flex items-center gap-2 rounded-xl bg-zinc-900 px-3 py-2.5 ring-1 ring-zinc-800 transition hover:ring-zinc-600"
            >
              <FolderIcon className="h-5 w-5 shrink-0 text-amber-400" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-zinc-200">{d.name}</div>
                <div className="text-xs text-zinc-500">{d.count} 个视频</div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {/* 当前层的视频 */}
      {data.items.length === 0 ? (
        <div className="flex h-48 flex-col items-center justify-center gap-1 text-zinc-500">
          <p>该文件夹下没有已收录的视频</p>
          {data.dirs.length > 0 && <p className="text-xs">视频都在子文件夹中，点上面的文件夹继续查看</p>}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {data.items.map(v => <VideoCard key={v.id} video={v} />)}
          </div>
          {totalPages > 1 && (
            <div className="mt-6 flex items-center justify-center gap-2 text-sm">
              <button
                disabled={page <= 1}
                onClick={() => patchParams({ page: page <= 2 ? '' : String(page - 1) })}
                className="rounded-lg bg-zinc-800 px-3 py-1.5 text-zinc-300 hover:bg-zinc-700 disabled:opacity-40"
              >上一页</button>
              <span className="text-zinc-400">第 {page} / {totalPages} 页（共 {data.total} 个）</span>
              <button
                disabled={page >= totalPages}
                onClick={() => patchParams({ page: String(page + 1) })}
                className="rounded-lg bg-zinc-800 px-3 py-1.5 text-zinc-300 hover:bg-zinc-700 disabled:opacity-40"
              >下一页</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
