import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';
import { fmtDuration, fmtSize, tagColor } from '../format';

/** 标签管理：预建 / 改名 / 删除 / 合并 */
function TagManager() {
  const [tags, setTags] = useState([]);
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState(null); // {id, name}
  const [mergeFrom, setMergeFrom] = useState('');
  const [mergeInto, setMergeInto] = useState('');
  const [msg, setMsg] = useState('');

  const load = () => api.getTags().then(setTags).catch(() => {});
  useEffect(() => { load(); }, []);
  const flash = t => { setMsg(t); setTimeout(() => setMsg(''), 3000); };

  const create = async () => {
    const name = newName.trim();
    if (!name) return;
    if (tags.some(t => t.name.toLowerCase() === name.toLowerCase())) return flash('已存在同名标签');
    try {
      await api.createTag(name);
      setNewName('');
      load();
    } catch (e) { flash(e.message || '创建失败'); }
  };

  const saveRename = async () => {
    const name = editing.name.trim();
    if (!name) return;
    try {
      await api.renameTag(editing.id, name);
      setEditing(null);
      load();
    } catch (e) { flash(e.message); }
  };

  const remove = async t => {
    if (!window.confirm(`删除标签「${t.name}」？将从 ${t.video_count} 个视频上移除该标签。`)) return;
    try { await api.deleteTag(t.id); load(); }
    catch (e) { flash(e.message || '删除失败'); }
  };

  const doMerge = async () => {
    const from = tags.find(t => t.id === +mergeFrom);
    const into = tags.find(t => t.id === +mergeInto);
    if (!from || !into || from.id === into.id) return;
    if (!window.confirm(`把「${from.name}」合并到「${into.name}」？\n源标签将被删除，其视频改用「${into.name}」。`)) return;
    try {
      await api.mergeTag(from.id, into.id);
      setMergeFrom(''); setMergeInto('');
      load();
      flash('已合并');
    } catch (e) { flash(e.message || '合并失败'); }
  };

  return (
    <div className="rounded-2xl bg-zinc-900 p-4 ring-1 ring-zinc-800">
      <h2 className="mb-3 font-semibold">标签管理</h2>
      <div className="mb-3 flex gap-2">
        <input
          value={newName}
          onChange={e => setNewName(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && create()}
          placeholder="预建标签，例如：电影、演唱会、教程"
          className="flex-1 rounded-xl bg-zinc-800 px-4 py-2 text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-sky-500"
        />
        <button onClick={create} className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium hover:bg-sky-500">新建</button>
      </div>
      {msg && <p className="mb-2 text-sm text-rose-400">{msg}</p>}
      {tags.length >= 2 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-3 text-sm">
          <span className="text-zinc-500">合并标签：把</span>
          <select value={mergeFrom} onChange={e => setMergeFrom(e.target.value)} className="rounded-lg bg-zinc-800 px-2 py-1 outline-none">
            <option value="">选择…</option>
            {tags.map(t => <option key={t.id} value={t.id}>{t.name}（{t.video_count}）</option>)}
          </select>
          <span className="text-zinc-500">合并到</span>
          <select value={mergeInto} onChange={e => setMergeInto(e.target.value)} className="rounded-lg bg-zinc-800 px-2 py-1 outline-none">
            <option value="">选择…</option>
            {tags.filter(t => String(t.id) !== mergeFrom).map(t => <option key={t.id} value={t.id}>{t.name}（{t.video_count}）</option>)}
          </select>
          <button
            onClick={doMerge}
            disabled={!mergeFrom || !mergeInto || mergeFrom === mergeInto}
            className="rounded-lg bg-zinc-800 px-3 py-1 text-zinc-300 hover:bg-zinc-700 disabled:opacity-40"
          >合并</button>
        </div>
      )}
      {tags.length === 0 ? (
        <p className="py-3 text-sm text-zinc-500">还没有标签。预建标签后，在视频播放页可以直接点选，不用每次手输。</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          {tags.map(t => (
            <span key={t.id} className="inline-flex items-center gap-1.5 rounded-full bg-zinc-800 px-3 py-1.5 text-sm">
              {editing?.id === t.id ? (
                <>
                  <input
                    autoFocus
                    value={editing.name}
                    onChange={e => setEditing({ ...editing, name: e.target.value })}
                    onKeyDown={e => { if (e.key === 'Enter') saveRename(); if (e.key === 'Escape') setEditing(null); }}
                    className="w-24 rounded bg-zinc-700 px-2 py-0.5 outline-none"
                  />
                  <button onClick={saveRename} className="text-emerald-400 hover:text-emerald-300">✓</button>
                  <button onClick={() => setEditing(null)} className="text-zinc-500">×</button>
                </>
              ) : (
                <>
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: tagColor(t) }} />
                  <span className="text-zinc-200">{t.name}</span>
                  <span className="text-xs text-zinc-500">{t.video_count}</span>
                  <button onClick={() => setEditing({ id: t.id, name: t.name })} className="text-zinc-500 hover:text-sky-400" title="改名">✎</button>
                  <button onClick={() => remove(t)} className="text-zinc-500 hover:text-rose-400" title="删除标签">×</button>
                </>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** 库统计条 */
function StatsBar() {
  const [s, setS] = useState(null);
  useEffect(() => { api.getStats().then(setS).catch(() => {}); }, []);
  if (!s) return null;
  const item = (label, value) => (
    <div className="flex-1 rounded-xl bg-zinc-900 px-4 py-3 ring-1 ring-zinc-800">
      <div className="text-lg font-semibold">{value}</div>
      <div className="text-xs text-zinc-500">{label}</div>
    </div>
  );
  return (
    <div className="flex gap-3">
      {item('视频总数', s.count)}
      {item('总时长', fmtDuration(s.duration))}
      {item('总大小', fmtSize(s.size))}
      {item('收藏', s.favorites)}
      {item('离线', s.missing)}
    </div>
  );
}

/** 转码缓存管理：显示占用 + 一键清理 */
function CacheManager() {
  const [c, setC] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.getTranscodeCache().then(setC).catch(() => {});
  useEffect(() => { load(); }, []);

  const clear = async () => {
    if (!window.confirm('清空所有转码缓存？后续播放需重新转码（不影响原始视频文件）。')) return;
    setBusy(true);
    try { await api.clearTranscodeCache(); await load(); } finally { setBusy(false); }
  };

  const pct = c && c.max > 0 ? Math.min(100, Math.round((c.bytes / c.max) * 100)) : 0;
  return (
    <div className="rounded-2xl bg-zinc-900 p-4 ring-1 ring-zinc-800">
      <h2 className="mb-3 font-semibold">转码缓存</h2>
      <p className="text-sm text-zinc-400">
        已缓存 <span className="font-medium text-zinc-200">{c?.count ?? '—'}</span> 个视频，占用{' '}
        <span className="font-medium text-zinc-200">{c ? fmtSize(c.bytes) : '—'}</span>
        {c && c.max > 0 && <> / 上限 {fmtSize(c.max)}</>}
      </p>
      {c && c.max > 0 && (
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-zinc-800">
          <div className="h-full bg-sky-500 transition-all" style={{ width: pct + '%' }} />
        </div>
      )}
      <div className="mt-3 flex items-center gap-3">
        <button
          onClick={clear}
          disabled={busy || !c?.count}
          className="rounded-xl bg-zinc-800 px-4 py-2 text-sm text-zinc-300 hover:bg-zinc-700 disabled:opacity-50"
        >
          清空缓存
        </button>
        <button onClick={load} className="rounded-xl px-3 py-2 text-sm text-zinc-400 hover:bg-zinc-800">刷新</button>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-zinc-500">
        只有「需完整转码」的视频会占用缓存；转封装/转音频已改为边转边播、不占磁盘。超出上限时自动清理最早使用的缓存。
      </p>
    </div>
  );
}

/** 重复视频管理：同一盘符 + 大小相同 + 时长相同的疑似重复，可保留一个、其余删除到回收站 */
function DuplicateManager() {
  const [data, setData] = useState(null);
  const [keep, setKeep] = useState({}); // 组key -> 保留的视频 id
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // {type, text}
  const [expanded, setExpanded] = useState(false); // 默认收起，仅预览前几组

  const load = () => {
    api.getDuplicates().then(d => {
      setData(d);
      const k = {};
      for (const g of d.groups) k[g.key] = g.items[0].id; // 默认保留路径最短者
      setKeep(k);
    }).catch(e => setMsg({ type: 'err', text: e.message || '加载失败' }));
  };
  useEffect(() => { load(); }, []);

  const pending = g => g.items.filter(it => it.id !== keep[g.key]);

  const remove = async (targets, label) => {
    if (!targets.length) return;
    const list = targets.map(t => `· ${t.path}`).join('\n');
    if (!window.confirm(`将以下 ${targets.length} 个文件删除到系统回收站（可在回收站还原）？\n\n${list}`)) return;
    setBusy(true);
    try {
      const r = await api.deleteVideos(targets.map(t => t.id));
      if (r.failed?.length) {
        setMsg({ type: 'err', text: `${label}：成功 ${r.deleted.length}，失败 ${r.failed.length}（${r.failed.map(f => f.error).join('；')}）` });
      } else {
        setMsg({ type: 'ok', text: `${label}：已将 ${r.deleted.length} 个文件删除到回收站` });
      }
      load();
    } catch (e) { setMsg({ type: 'err', text: e.message || '删除失败' }); }
    finally { setBusy(false); }
  };

  const totalPending = data ? data.groups.flatMap(g => pending(g)) : [];

  const PREVIEW = 3; // 收起时预览的组数
  const groups = data ? data.groups : [];
  const visibleGroups = expanded ? groups : groups.slice(0, PREVIEW);
  const hiddenCount = groups.length - visibleGroups.length;

  return (
    <div className="rounded-2xl bg-zinc-900 p-4 ring-1 ring-zinc-800">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-semibold">重复视频</h2>
        <button onClick={load} className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800">刷新</button>
      </div>

      {msg && <p className={`mb-2 text-sm ${msg.type === 'err' ? 'text-rose-400' : 'text-emerald-400'}`}>{msg.text}</p>}

      {!data ? (
        <p className="text-sm text-zinc-500">加载中…</p>
      ) : data.groupCount === 0 ? (
        <p className="py-3 text-sm text-zinc-500">没有发现重复视频。</p>
      ) : (
        <>
          <p className="text-sm text-zinc-400">
            发现 <span className="font-medium text-zinc-200">{data.groupCount}</span> 组疑似重复，共{' '}
            <span className="font-medium text-zinc-200">{data.fileCount}</span> 个文件，最多可释放{' '}
            <span className="font-medium text-amber-300">{fmtSize(data.wasted)}</span>
            <span className="ml-1 text-zinc-500">（已按可释放空间从大到小排列）</span>
          </p>
          <div className={`mt-3 space-y-3 ${expanded ? 'max-h-[65vh] overflow-y-auto pr-1' : ''}`}>
            {visibleGroups.map(g => {
              const del = pending(g);
              return (
                <div key={g.key} className="rounded-xl bg-zinc-950/40 p-3 ring-1 ring-zinc-800">
                  <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                    <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">{g.drive || '同盘'}</span>
                    <span>大小 {fmtSize(g.size)}</span>
                    <span>时长 {fmtDuration(g.duration)}</span>
                    <span>{g.items.length} 个文件</span>
                    <span className="text-amber-400/80">可释放 {fmtSize(g.wasted)}</span>
                  </div>
                  <div className="space-y-1.5">
                    {g.items.map(it => {
                      const kept = keep[g.key] === it.id;
                      return (
                        <label
                          key={it.id}
                          className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${kept ? 'bg-emerald-500/10 ring-1 ring-emerald-500/30' : 'hover:bg-zinc-800/60'}`}
                        >
                          <input
                            type="radio"
                            name={g.key}
                            checked={kept}
                            onChange={() => setKeep(k => ({ ...k, [g.key]: it.id }))}
                            className="accent-emerald-500"
                          />
                          <img
                            src={api.thumbUrl(it)}
                            alt=""
                            loading="lazy"
                            className="h-8 w-14 shrink-0 rounded object-cover"
                            onError={e => { e.currentTarget.style.visibility = 'hidden'; }}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-zinc-200" title={it.filename}>{it.filename}</div>
                            <div className="truncate text-xs text-zinc-500" title={it.path}>{it.path}</div>
                          </div>
                          <span className={`shrink-0 text-xs ${kept ? 'text-emerald-400' : 'text-zinc-500'}`}>{kept ? '保留' : '将删除'}</span>
                        </label>
                      );
                    })}
                  </div>
                  <div className="mt-2 flex justify-end">
                    <button
                      onClick={() => remove(del, '本组清理')}
                      disabled={busy || !del.length}
                      className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm text-zinc-300 hover:bg-rose-600/80 hover:text-white disabled:opacity-50"
                    >
                      删除本组多余的 {del.length} 个
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {(hiddenCount > 0 || expanded) && (
            <div className="mt-3 text-center">
              <button
                onClick={() => setExpanded(e => !e)}
                className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800"
              >
                {expanded ? `收起，只看前 ${PREVIEW} 组` : `展开全部 ${groups.length} 组（还有 ${hiddenCount} 组）`}
              </button>
            </div>
          )}
          <div className="mt-4 border-t border-zinc-800 pt-3">
            <button
              onClick={() => remove(totalPending, '一键清理')}
              disabled={busy || !totalPending.length}
              className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-50"
            >
              一键清理所有组（{totalPending.length} 个）
            </button>
          </div>
        </>
      )}

      <p className="mt-3 text-xs leading-relaxed text-zinc-500">
        判定标准：同一盘符 + 文件字节大小完全相同 + 时长相同（用时长排除「巧合同大小」的误报）。删除会送入 Windows 回收站，可还原；每组至少保留一个文件。
      </p>
    </div>
  );
}

/** 系统：关闭运行本服务的电脑（10 秒倒计时，期间可取消） */
function ShutdownManager() {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [countdown, setCountdown] = useState(0); // >0 表示已发出关机指令、正在倒计时
  const [runningDownloads, setRunningDownloads] = useState(0);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (countdown <= 0) return;
    const t = setTimeout(() => setCountdown(c => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [countdown]);

  // 打开确认条时顺便查一下是否有正在进行的下载，用于提示
  const arm = async () => {
    setMsg('');
    setArmed(true);
    try {
      const d = await api.getDownloads();
      setRunningDownloads(d?.tasks?.filter(t => t.status === 'running' || t.status === 'pending').length || 0);
    } catch (_) { setRunningDownloads(0); }
  };

  const doShutdown = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await api.shutdownSystem();
      setArmed(false);
      setCountdown(r.seconds || 10);
    } catch (e) {
      setMsg(e.message || '关机失败');
    } finally {
      setBusy(false);
    }
  };

  const cancelShutdown = async () => {
    setMsg('');
    try {
      await api.cancelShutdown();
      setCountdown(0);
      setMsg('已取消关机');
    } catch (e) {
      setMsg(e.message || '取消失败');
    }
  };

  return (
    <div className="rounded-2xl bg-zinc-900 p-4 ring-1 ring-zinc-800">
      <h2 className="mb-1 font-semibold">服务器电源</h2>
      {countdown > 0 ? (
        <div className="mt-3 rounded-xl bg-rose-950/50 p-3 ring-1 ring-rose-700/50">
          <p className="text-sm text-rose-200">
            已发出关机指令，服务器电脑将在 <b>{countdown}</b> 秒后关闭…（关机后手机与网页都会断开）
          </p>
          <button
            onClick={cancelShutdown}
            className="mt-2.5 rounded-lg bg-zinc-800 px-4 py-2 text-sm text-zinc-200 transition hover:bg-zinc-700"
          >
            取消关机
          </button>
        </div>
      ) : !armed ? (
        <>
          <p className="text-xs leading-relaxed text-zinc-500">
            关闭运行本服务的电脑：Web 服务会一起停止，手机和电脑都会断开连接。点击后会先要求二次确认，再倒计时 10 秒关机，期间可以取消。
          </p>
          <button
            onClick={arm}
            className="mt-3 rounded-xl bg-zinc-800 px-4 py-2.5 text-sm text-rose-300 transition hover:bg-rose-950/60 hover:text-rose-200"
          >
            关闭服务器电脑
          </button>
        </>
      ) : (
        <div className="mt-3 rounded-xl bg-rose-950/50 p-3 ring-1 ring-rose-700/50">
          <p className="text-sm font-medium text-rose-200">确定要关闭运行本服务的电脑吗？</p>
          <p className="mt-1 text-xs text-rose-300/70">发出指令后倒计时 10 秒关机，期间可点「取消关机」。</p>
          {runningDownloads > 0 && (
            <p className="mt-1.5 text-xs text-amber-300">
              当前有 {runningDownloads} 个下载任务未完成，关机将中断它们；下次启动服务后会自动续传。
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <button
              onClick={doShutdown}
              disabled={busy}
              className="flex-1 rounded-lg bg-rose-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-rose-500 disabled:opacity-50"
            >
              {busy ? '执行中…' : '确认关机'}
            </button>
            <button
              onClick={() => setArmed(false)}
              disabled={busy}
              className="flex-1 rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-300 transition hover:bg-zinc-700 disabled:opacity-50"
            >
              取消
            </button>
          </div>
        </div>
      )}
      {msg && <p className="mt-2 text-xs text-emerald-400">{msg}</p>}
    </div>
  );
}

export default function Manage() {
  const [folders, setFolders] = useState([]);
  const [newPath, setNewPath] = useState('');
  const [msg, setMsg] = useState(null); // {type, text}
  const [scan, setScan] = useState(null);
  const timer = useRef(null);

  const loadFolders = () => api.getFolders().then(setFolders).catch(() => {});
  useEffect(() => { loadFolders(); }, []);

  const say = (text, type = 'ok') => { setMsg({ text, type }); setTimeout(() => setMsg(null), 4000); };

  const addFolder = async () => {
    const p = newPath.trim();
    if (!p) return;
    try {
      await api.addFolder(p);
      setNewPath('');
      say('已添加：' + p);
      loadFolders();
    } catch (e) { say(e.message, 'err'); }
  };

  const removeFolder = async f => {
    if (!window.confirm(`移除文件夹「${f.path}」？\n其中的视频将标记为离线（标签和收藏保留）。`)) return;
    await api.removeFolder(f.id);
    loadFolders();
  };

  const startScan = async () => {
    await api.scan();
    clearInterval(timer.current);
    timer.current = setInterval(async () => {
      const s = await api.scanStatus();
      setScan(s);
      if (!s.running) {
        clearInterval(timer.current);
        loadFolders();
        if (s.phase === 'done') say(`扫描完成：新增 ${s.added}，更新 ${s.updated}，离线 ${s.missing}${s.relinked ? `，搬迁重连 ${s.relinked}` : ''}`);
        if (s.phase === 'error') say('扫描出错：' + s.error, 'err');
      }
    }, 500);
  };
  useEffect(() => () => clearInterval(timer.current), []);

  const purge = async () => {
    if (!window.confirm('清除所有「离线」视频记录？（不会删除磁盘文件，但会丢失这些条目的标签和收藏）')) return;
    const r = await api.purgeMissing();
    say(`已清除 ${r.removed} 条离线记录`);
  };

  const pct = scan && scan.total ? Math.round((scan.processed / scan.total) * 100) : 0;

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-6 text-xl font-semibold">视频路径管理</h1>

      <div className="mb-6"><StatsBar /></div>

      <div className="mb-6"><TagManager /></div>

      <div className="mb-6"><DuplicateManager /></div>

      <div className="mb-6"><CacheManager /></div>

      {/* 添加路径 */}
      <div className="rounded-2xl bg-zinc-900 p-4 ring-1 ring-zinc-800">
        <div className="flex gap-2">
          <input
            value={newPath}
            onChange={e => setNewPath(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addFolder()}
            placeholder="输入视频文件夹完整路径，例如 D:\Videos 或 E:\电影\合集"
            className="flex-1 rounded-xl bg-zinc-800 px-4 py-2.5 text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-sky-500"
          />
          <button onClick={addFolder} className="rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-medium hover:bg-sky-500">
            添加
          </button>
        </div>
        {msg && (
          <p className={`mt-2 text-sm ${msg.type === 'err' ? 'text-rose-400' : 'text-emerald-400'}`}>{msg.text}</p>
        )}
      </div>

      {/* 文件夹列表 */}
      <div className="mt-4 space-y-2">
        {folders.length === 0 && <p className="py-6 text-center text-sm text-zinc-500">还没有添加任何路径</p>}
        {folders.map(f => (
          <div key={f.id} className="flex items-center gap-3 rounded-xl bg-zinc-900 px-4 py-3 ring-1 ring-zinc-800">
            <svg viewBox="0 0 24 24" fill="currentColor" className="h-5 w-5 shrink-0 text-amber-400">
              <path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-8l-2-2z" />
            </svg>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm">{f.path}</div>
              <div className="text-xs text-zinc-500">{f.video_count} 个视频</div>
            </div>
            <Link
              to={`/folder?dir=${encodeURIComponent(f.path)}`}
              title="按文件夹浏览该路径下的视频"
              className="rounded-lg px-3 py-1.5 text-sm text-sky-300 hover:bg-sky-500/10"
            >
              查看视频
            </Link>
            <button onClick={() => removeFolder(f)} className="rounded-lg px-3 py-1.5 text-sm text-zinc-400 hover:bg-zinc-800 hover:text-rose-400">
              移除
            </button>
          </div>
        ))}
      </div>

      {/* 扫描 */}
      <div className="mt-6 rounded-2xl bg-zinc-900 p-4 ring-1 ring-zinc-800">
        <div className="flex items-center gap-3">
          <button
            onClick={startScan}
            disabled={scan?.running}
            className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-medium hover:bg-emerald-500 disabled:opacity-50"
          >
            {scan?.running ? '扫描中…' : '开始扫描'}
          </button>
          <button onClick={purge} className="rounded-xl bg-zinc-800 px-4 py-2.5 text-sm text-zinc-300 hover:bg-zinc-700">
            清除离线记录
          </button>
          {scan?.running && <span className="text-sm text-zinc-400">{scan.processed} / {scan.total}（{pct}%）</span>}
        </div>
        {scan?.running && (
          <div className="mt-3">
            <div className="h-2 overflow-hidden rounded-full bg-zinc-800">
              <div className="h-full bg-emerald-500 transition-all" style={{ width: pct + '%' }} />
            </div>
            <p className="mt-1.5 truncate text-xs text-zinc-500">{scan.current}</p>
          </div>
        )}
        <p className="mt-3 text-xs leading-relaxed text-zinc-500">
          首次扫描会为每个视频生成缩略图，耗时取决于视频数量（约每秒处理 2~5 个）。
          之后点击「开始扫描」只会增量处理新增和变动的文件。
        </p>
      </div>

      {/* 系统：关闭服务器电脑 */}
      <div className="mt-6"><ShutdownManager /></div>
    </div>
  );
}
