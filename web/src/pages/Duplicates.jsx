import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import api from '../api';
import { fmtDuration, fmtSize, stripExt } from '../format';

/** 疑似重复视频详情页：列出容量（MB 保留一位小数）、时长（显示到秒）与宽高均一致的候选文件，由用户确认后逐个删除 */
export default function Duplicates() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState(null); // { type, text }
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(null); // 待二次确认的视频 id

  useEffect(() => {
    let alive = true;
    setData(null); setError(''); setMsg(null); setConfirming(null);
    api.getVideoDuplicates(id)
      .then(d => { if (alive) setData(d); })
      .catch(e => { if (alive) setError(e.message || '加载失败'); });
    return () => { alive = false; };
  }, [id]);

  const remove = async v => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.deleteVideos([v.id]);
      if (r.failed?.length) {
        setMsg({ type: 'err', text: '删除失败：' + r.failed.map(f => f.error).join('；') });
        return;
      }
      const left = data.items.filter(it => it.id !== v.id);
      setConfirming(null);
      setMsg({ type: 'ok', text: '已删除到系统回收站（可在回收站还原）' });
      if (v.id === Number(id)) {
        // 当前参考视频被删除：切到剩余的第一个；全部删完则回视频库
        navigate(left.length ? `/duplicates/${left[0].id}` : '/', { replace: true });
      } else {
        setData({ ...data, items: left });
      }
    } catch (e) {
      setMsg({ type: 'err', text: e.message || '删除失败' });
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="py-20 text-center text-zinc-500">{error}</div>;
  if (!data) return <div className="py-20 text-center text-zinc-500">加载中…</div>;

  const isLast = data.items.length <= 1;
  // 当前视频还在列表里时返回播放页，否则回视频库
  const backTo = data.items.some(v => v.id === Number(id)) ? `/watch/${id}` : '/';
  const current = data.items.find(v => v.id === Number(id));
  const currentRes = current && current.width > 0 && current.height > 0 ? `、${current.width}×${current.height}` : '';

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm text-zinc-400">
        <Link to={backTo} className="hover:text-white">{backTo === '/' ? '视频库' : '播放页'}</Link>
        <span>/</span>
        <span className="inline-flex items-center gap-1.5 text-rose-300">
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-4 w-4">
            <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
          </svg>
          疑似重复视频
        </span>
        <span className="text-zinc-500">（{data.items.length} 个）</span>
      </div>

      <h1 className="text-xl font-semibold">疑似重复视频</h1>
      {data.items.length > 0 && (
        <p className="mt-1 text-sm text-zinc-400">
          以下文件的容量（MB 保留一位小数）、时长（显示到秒）与宽高均与当前视频相同（当前 {fmtSize(data.size)}、{fmtDuration(data.duration)}{currentRes}），可能重复；大小不一致的已单独标注，请自行确认后再删除。删除会移到系统回收站。
        </p>
      )}

      {isLast && data.items.length === 1 && (
        <p className="mt-3 rounded-xl bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300 ring-1 ring-emerald-500/30">
          现在只剩 1 个视频，已不能再删除。
        </p>
      )}
      {msg && (
        <p className={`mt-3 text-sm ${msg.type === 'err' ? 'text-rose-400' : 'text-emerald-400'}`}>{msg.text}</p>
      )}

      {data.items.length === 0 ? (
        <div className="mt-6 py-16 text-center text-zinc-500">
          <p>该视频已不存在，或没有可展示的相同视频。</p>
          <Link to="/" className="mt-3 inline-block rounded-lg bg-zinc-800 px-4 py-2 text-sm text-zinc-200 hover:bg-zinc-700">
            返回视频库
          </Link>
        </div>
      ) : (
        <div className="mt-4 space-y-2">
          {data.items.map(v => {
            const isCurrent = v.id === Number(id);
            const isConfirming = confirming === v.id;
            const offline = !!v.missing;
            // 容量显示到 0.1M、时长显示到秒；不一致或未知时标注出来，交给用户判断
            const sizeDiff = v.size - data.size;
            const durDiff = v.duration > 0 && data.duration > 0 ? Math.abs(v.duration - data.duration) : null;
            const durMismatch = !isCurrent && (durDiff === null || Math.round(v.duration) !== Math.round(data.duration));
            return (
              <div
                key={v.id}
                className={`rounded-xl p-3 ring-1 ${isCurrent ? 'bg-sky-500/5 ring-sky-500/30' : 'bg-zinc-900 ring-zinc-800'}`}
              >
                <div className="flex gap-3">
                  <Link to={`/watch/${v.id}`} className="relative block w-40 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                    <img
                      src={api.thumbUrl(v)}
                      alt=""
                      loading="lazy"
                      className="aspect-video w-full object-cover"
                      onError={e => { e.currentTarget.style.visibility = 'hidden'; }}
                    />
                    <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-xs text-zinc-200">
                      {fmtDuration(v.duration)}
                    </span>
                  </Link>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/watch/${v.id}`}
                        title={v.filename}
                        className="min-w-0 truncate font-medium text-zinc-100 hover:text-sky-300"
                      >
                        {stripExt(v.filename)}
                      </Link>
                      {isCurrent && (
                        <span className="shrink-0 rounded-full bg-sky-500/15 px-2 py-0.5 text-xs text-sky-300">当前播放</span>
                      )}
                      {offline && (
                        <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300">已离线</span>
                      )}
                      {!isCurrent && sizeDiff !== 0 && (
                        <span
                          className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300"
                          title="字节大小与当前视频不完全一致，请自行确认"
                        >
                          大小相差 {fmtSize(Math.abs(sizeDiff))}
                        </span>
                      )}
                      {durMismatch && (
                        <span
                          className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300"
                          title="时长与当前视频不一致或未知，可能不是同一视频，请自行确认"
                        >
                          {durDiff === null ? '时长未知' : `时长相差 ${durDiff.toFixed(1)} 秒`}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-zinc-500">
                      <span>{v.width}×{v.height}</span>
                      <span>{fmtSize(v.size)}</span>
                      {v.ext && <span>{v.ext.toUpperCase()}</span>}
                    </div>
                    <div className="mt-1 break-all text-xs text-zinc-500" title={v.path}>{v.path}</div>

                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {!isConfirming ? (
                        <button
                          onClick={() => { setMsg(null); setConfirming(v.id); }}
                          disabled={busy || isLast || offline}
                          title={offline ? '文件已离线，无法删除' : isLast ? '只剩这一个视频，无法删除' : '删除到系统回收站（可还原）'}
                          className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 transition hover:bg-rose-600/80 hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-zinc-800 disabled:hover:text-zinc-300"
                        >
                          删除…
                        </button>
                      ) : (
                        <>
                          <span className="text-xs text-rose-300">删除到回收站？</span>
                          <button
                            onClick={() => remove(v)}
                            disabled={busy}
                            className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm text-white transition hover:bg-rose-500 disabled:opacity-50"
                          >
                            {busy ? '删除中…' : '确认删除'}
                          </button>
                          <button
                            onClick={() => setConfirming(null)}
                            disabled={busy}
                            className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 transition hover:bg-zinc-700 disabled:opacity-50"
                          >
                            取消
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
