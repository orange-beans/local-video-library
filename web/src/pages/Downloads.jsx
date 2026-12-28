import React, { useEffect, useRef, useState } from 'react';
import api from '../api';

const STATUS = {
  pending: { text: '排队中', cls: 'bg-zinc-700 text-zinc-300' },
  running: { text: '下载中', cls: 'bg-sky-600/30 text-sky-300' },
  done: { text: '已完成', cls: 'bg-emerald-600/30 text-emerald-300' },
  failed: { text: '失败', cls: 'bg-rose-600/30 text-rose-300' },
  canceled: { text: '已取消', cls: 'bg-zinc-700 text-zinc-400' },
};

export default function Downloads() {
  const [data, setData] = useState(null);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [conc, setConc] = useState(3);
  const [cookies, setCookies] = useState(false);
  const [authorSub, setAuthorSub] = useState(true);
  const [dir, setDir] = useState('');
  const [dirMsg, setDirMsg] = useState(null); // {text, type}
  const settingsLoaded = useRef(false);

  // UP主链接提取
  const [exUrl, setExUrl] = useState('');
  const [exCookie, setExCookie] = useState('');
  const [exProxy, setExProxy] = useState('');
  const [exShowCookie, setExShowCookie] = useState(false);
  const [exSess, setExSess] = useState(null); // {id,status,pages,links,log,error}
  const [exChecked, setExChecked] = useState(new Set());
  const [exMsg, setExMsg] = useState('');
  const exPolling = useRef(null);
  const exUnchecked = useRef(new Set()); // 用户手动取消勾选的链接，轮询时不再自动勾回

  // 提取设置（持久化在服务端）
  const [exDelay, setExDelay] = useState(800);
  const [exHeadless, setExHeadless] = useState(false);
  const [exDefProxy, setExDefProxy] = useState('');
  const [exBrowser, setExBrowser] = useState(true); // 服务端浏览器引擎是否可用
  const [exSetMsg, setExSetMsg] = useState(null); // {text, type}

  // 站点规则管理
  const [exSites, setExSites] = useState([]);
  const [exShowSites, setExShowSites] = useState(false);
  const [siteForm, setSiteForm] = useState(null); // null | {id?, name, hosts, ...}
  const [siteMsg, setSiteMsg] = useState(null); // {text, type}

  const load = () => api.getDownloads().then(d => {
    setData(d);
    if (!settingsLoaded.current) {
      settingsLoaded.current = true;
      setConc(d.settings.max_concurrent);
      setCookies(d.settings.cookies === 'firefox');
      setAuthorSub(d.settings.author_subdir !== false);
      setDir(d.settings.dir);
    }
    return d;
  }).catch(() => null);

  useEffect(() => {
    let stopped = false;
    let timer = null;
    // 有排队/下载中的任务时 1.5 秒刷新一次，全部空闲时降到 10 秒，减少空转
    const loop = async () => {
      const d = await load();
      if (stopped) return;
      const active = !!d?.tasks?.some(t => t.status === 'pending' || t.status === 'running');
      timer = setTimeout(loop, active ? 1500 : 10000);
    };
    loop();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  // 提取设置与站点规则（进入页面时加载一次）
  useEffect(() => {
    api.getExtractSettings().then(cfg => {
      setExDelay(cfg.delay_ms);
      setExHeadless(!!cfg.headless);
      setExDefProxy(cfg.proxy || '');
      setExBrowser(cfg.browser !== false);
    }).catch(() => {});
    loadSites();
  }, []);

  const loadSites = () => api.getExtractSites().then(setExSites).catch(() => {});

  const saveExSettings = async () => {
    setExSetMsg(null);
    try {
      await api.saveExtractSettings({ delay_ms: Number(exDelay) || 0, proxy: exDefProxy.trim(), headless: exHeadless });
      setExSetMsg({ text: '提取设置已保存', type: 'ok' });
    } catch (e) { setExSetMsg({ text: e.message, type: 'err' }); }
  };

  // ---------- 站点规则管理 ----------
  const blankSite = () => ({
    name: '', hosts: '', page_style: 'auto', page_param: 'page',
    first_path: '', paged_path: '', author_param: 'author',
    link_pattern: '', delay_ms: 0, max_pages: 100, enabled: 1,
  });

  const saveSite = async () => {
    setSiteMsg(null);
    try {
      if (siteForm.id) await api.updateExtractSite(siteForm.id, siteForm);
      else await api.createExtractSite(siteForm);
      setSiteForm(null);
      setSiteMsg({ text: '站点规则已保存', type: 'ok' });
      loadSites();
    } catch (e) { setSiteMsg({ text: e.message, type: 'err' }); }
  };

  const toggleSite = async site => {
    try { await api.updateExtractSite(site.id, { ...site, enabled: site.enabled ? 0 : 1 }); loadSites(); }
    catch (e) { setSiteMsg({ text: e.message, type: 'err' }); }
  };

  const removeSite = async site => {
    if (!window.confirm(`确定删除站点规则「${site.name}」？删除后该域名的UP主提取将无法进行。`)) return;
    try { await api.deleteExtractSite(site.id); loadSites(); }
    catch (e) { setSiteMsg({ text: e.message, type: 'err' }); }
  };

  const submit = async () => {
    const urls = text.split(/\s+/).map(s => s.trim()).filter(Boolean);
    if (!urls.length) return;
    try {
      const r = await api.addDownloads(urls);
      setMsg(`已加入 ${r.added} 个任务${r.dup ? `，${r.dup} 个链接已存在被跳过` : ''}`);
      setText('');
    } catch (e) { setMsg(e.message); }
    load();
  };

  const changeConc = async v => {
    setConc(v);
    await api.saveDownloadSettings({ max_concurrent: v }).catch(() => {});
  };
  const changeCookies = async on => {
    setCookies(on);
    await api.saveDownloadSettings({ cookies: on ? 'firefox' : '' }).catch(() => {});
  };
  const changeAuthorSub = async on => {
    setAuthorSub(on);
    await api.saveDownloadSettings({ author_subdir: on }).catch(() => {});
  };
  const saveDir = async () => {
    const d = dir.trim();
    if (!d) return;
    setDirMsg(null);
    try {
      await api.saveDownloadSettings({ dir: d });
      setDirMsg({ text: '下载目录已保存，新任务将下载到该目录', type: 'ok' });
    } catch (e) { setDirMsg({ text: e.message, type: 'err' }); }
    load();
  };

  const act = async (fn, ...a) => { await fn(...a).catch(() => {}); load(); };

  // ---------- UP主链接提取 ----------
  const startExtract = async () => {
    const url = exUrl.trim();
    if (!/^https?:\/\//i.test(url)) { setExMsg('请输入以 http:// 或 https:// 开头的UP主页面链接'); return; }
    setExMsg('');
    try {
      const r = await api.startExtract(url, exCookie.trim(), exProxy.trim());
      setExSess({ id: r.id, status: 'running', pages: 0, links: [], log: [] });
      setExChecked(new Set());
      exUnchecked.current = new Set();
    } catch (e) { setExMsg(e.message); }
  };

  // 轮询提取进度
  useEffect(() => {
    if (!exSess || exSess.status !== 'running') { clearInterval(exPolling.current); return; }
    exPolling.current = setInterval(async () => {
      try {
        const s = await api.getExtract(exSess.id);
        setExSess(s);
        // 新提取到的链接默认勾选（不覆盖用户手动取消的）
        setExChecked(prev => {
          const next = new Set(prev);
          for (const l of s.links) if (!next.has(l) && !exUnchecked.current.has(l)) next.add(l);
          return next;
        });
      } catch { setExSess(prev => prev ? { ...prev, status: 'error', error: '提取状态查询失败' } : prev); }
    }, 1000);
    return () => clearInterval(exPolling.current);
  }, [exSess?.id, exSess?.status]);

  const stopExtract = () => { if (exSess) api.stopExtract(exSess.id).catch(() => {}); };

  const discardExtract = () => {
    if (exSess) api.removeExtract(exSess.id).catch(() => {});
    setExSess(null); setExChecked(new Set()); setExMsg('');
  };

  const importExtracted = async () => {
    const urls = [...exChecked];
    if (!urls.length) return;
    try {
      const r = await api.addDownloads(urls, exSess?.author || '');
      setExMsg(`已加入下载队列 ${r.added} 个${r.dup ? `，${r.dup} 个已在队列中被跳过` : ''}`);
      discardExtractKeepMsg();
      load();
    } catch (e) { setExMsg(e.message); }
  };
  const discardExtractKeepMsg = () => {
    if (exSess) api.removeExtract(exSess.id).catch(() => {});
    setExSess(null); setExChecked(new Set());
  };

  const toggleEx = (l, on) => setExChecked(prev => {
    const next = new Set(prev);
    if (on) { next.add(l); exUnchecked.current.delete(l); }
    else { next.delete(l); exUnchecked.current.add(l); }
    return next;
  });

  const exSelectAll = on => {
    if (!exSess) return;
    if (on) { setExChecked(new Set(exSess.links)); exUnchecked.current = new Set(); }
    else { setExChecked(new Set()); exUnchecked.current = new Set(exSess.links); }
  };

  const exRunning = exSess?.status === 'running';

  // 删除已入库的『本次下载』视频（删除到回收站，与管理页重复清理同一接口）
  const deleteDownloaded = async t => {
    if (!window.confirm(`确定把本次下载的文件删除到系统回收站（可还原）？\n· ${t.file_path}`)) return;
    try {
      const r = await api.deleteVideos([t.video_id]);
      if (r.failed?.length) window.alert('删除失败：' + r.failed.map(f => f.error).join('；'));
    } catch (e) { window.alert(e.message || '删除失败'); }
    load();
  };

  // 删除『视频库中已有的重复视频』（删除到回收站，可还原）
  const deleteExistingDup = async d => {
    if (!window.confirm(`确定把视频库中的该视频删除到系统回收站（可还原）？\n· ${d.path}`)) return;
    try {
      const r = await api.deleteVideos([d.id]);
      if (r.failed?.length) window.alert('删除失败：' + r.failed.map(f => f.error).join('；'));
    } catch (e) { window.alert(e.message || '删除失败'); }
    load();
  };

  const tasks = data?.tasks || [];
  const active = tasks.filter(t => t.status === 'pending' || t.status === 'running').length;
  const failedN = tasks.filter(t => t.status === 'failed').length;
  const finishedN = tasks.filter(t => ['done', 'failed', 'canceled'].includes(t.status)).length;

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-4 text-xl font-semibold">批量下载</h1>

      {/* 引擎状态提示 */}
      {data && data.engine === 'preparing' && (
        <div className="mb-4 rounded-lg border border-sky-700/50 bg-sky-900/20 px-4 py-3 text-sm text-sky-200">
          ⏳ {data.engineMsg || '正在准备下载引擎…'}
        </div>
      )}
      {data && data.engine === 'failed' && (
        <div className="mb-4 rounded-lg border border-rose-700/50 bg-rose-900/20 px-4 py-3 text-sm text-rose-200">
          ⚠ {data.engineMsg}
        </div>
      )}

      {/* UP主视频批量提取 */}
      <div className="mb-4 rounded-xl bg-zinc-900 p-4">
        <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
          <h2 className="text-sm font-semibold">UP主视频批量提取</h2>
          <span className="text-xs text-zinc-500">粘贴UP主主页链接，自动翻页提取全部视频链接</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={exUrl}
            onChange={e => setExUrl(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && !exRunning && startExtract()}
            disabled={exRunning}
            placeholder="如 https://xxx.tv/user.htm?author=… 或 https://yyy.com/author/…"
            className="min-w-0 flex-1 rounded-lg bg-zinc-800 px-3 py-2 font-mono text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-rose-500 disabled:opacity-50"
          />
          {exRunning ? (
            <button onClick={stopExtract} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium hover:bg-amber-500">
              停止提取
            </button>
          ) : (
            <button onClick={startExtract} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium hover:bg-rose-500">
              开始提取
            </button>
          )}
        </div>
        <div className="mt-2">
          <button onClick={() => setExShowCookie(v => !v)} className="text-xs text-zinc-500 hover:text-zinc-300">
            {exShowCookie ? '▾' : '▸'} 高级：被网站拦截（403/503）或需要登录时，粘贴浏览器 Cookie / 指定代理
          </button>
          {exShowCookie && (
            <div className="mt-1.5 space-y-1.5">
              <input
                value={exCookie}
                onChange={e => setExCookie(e.target.value)}
                placeholder="Cookie：在浏览器打开该UP主页面 → 按 F12 → 网络 → 刷新页面 → 点击任意请求 → 复制「请求标头」中 Cookie 的完整值"
                className="w-full rounded-lg bg-zinc-800 px-3 py-1.5 font-mono text-xs outline-none placeholder:text-zinc-600 focus:ring-1 focus:ring-rose-500"
              />
              <input
                value={exProxy}
                onChange={e => setExProxy(e.target.value)}
                placeholder="代理（一般留空，会自动使用系统代理）：如 127.0.0.1:7890"
                className="w-full rounded-lg bg-zinc-800 px-3 py-1.5 font-mono text-xs outline-none placeholder:text-zinc-600 focus:ring-1 focus:ring-rose-500"
              />
              <p className="text-xs text-zinc-600">
                浏览器能打开但提取失败：被反爬拦截就粘贴 Cookie；连接超时就确认代理（浏览器通常走系统代理，本工具已自动跟随，特殊代理软件可手动填端口）
              </p>
            </div>
          )}
        </div>

        {/* 提取设置（持久化） */}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-zinc-800 pt-2.5 text-xs text-zinc-400">
          <span className="font-medium text-zinc-300">提取设置</span>
          <label className="flex items-center gap-1.5">
            翻页间隔
            <input
              type="number" min="0" max="60000" step="100" value={exDelay}
              onChange={e => setExDelay(e.target.value)}
              className="w-20 rounded bg-zinc-800 px-2 py-1 text-xs outline-none focus:ring-1 focus:ring-rose-500"
            />
            毫秒
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={exHeadless} onChange={e => setExHeadless(e.target.checked)} className="accent-rose-500" />
            无头模式（不弹出浏览器窗口；带人机挑战的站点可能失败）
          </label>
          <label className="flex min-w-0 flex-1 items-center gap-1.5">
            默认代理
            <input
              value={exDefProxy}
              onChange={e => setExDefProxy(e.target.value)}
              placeholder="留空跟随系统代理；填 none 强制直连；或如 127.0.0.1:1080"
              className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1 font-mono text-xs outline-none placeholder:text-zinc-600 focus:ring-1 focus:ring-rose-500"
            />
          </label>
          <button onClick={saveExSettings} className="rounded bg-zinc-800 px-3 py-1 hover:bg-zinc-700">保存设置</button>
          {exSetMsg && <span className={exSetMsg.type === 'err' ? 'text-rose-400' : 'text-emerald-400'}>{exSetMsg.text}</span>}
        </div>
        {!exBrowser && (
          <div className="mt-1.5 text-xs text-amber-400/90">
            ⚠ 服务端未检测到浏览器引擎（playwright-core），本次将使用兼容模式提取，可能被人机挑战拦截；重新运行「首次安装.bat」可补齐依赖
          </div>
        )}

        {/* 提取状态与结果 */}
        {exSess && (
          <div className="mt-3 border-t border-zinc-800 pt-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {exRunning && <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-zinc-600 border-t-sky-400" />}
              <span className="text-zinc-300">
                {exRunning ? '提取中…' : exSess.status === 'done' ? '提取完成' : exSess.status === 'stopped' ? '已手动停止' : '提取失败'}
              </span>
              <span className="text-xs text-zinc-500">已扫描 {exSess.pages} 页 · 提取到 {exSess.links.length} 个链接</span>
              {exSess.status === 'error' && exSess.error && <span className="text-xs text-rose-400">{exSess.error}</span>}
            </div>
            {exSess.log?.length > 0 && (
              <div className="mt-1.5 space-y-0.5 text-xs text-zinc-600">
                {exSess.log.slice(-3).map((l, i) => <div key={i}>{l}</div>)}
              </div>
            )}
            {exSess.links.length > 0 && (
              <>
                <div className="mt-2 max-h-56 space-y-1 overflow-y-auto rounded-lg bg-zinc-950/60 p-2">
                  {exSess.links.map(l => (
                    <label key={l} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-0.5 text-xs hover:bg-zinc-800/60">
                      <input
                        type="checkbox"
                        checked={exChecked.has(l)}
                        onChange={e => toggleEx(l, e.target.checked)}
                        className="shrink-0 accent-rose-500"
                      />
                      <span className="truncate font-mono text-zinc-300">{l}</span>
                    </label>
                  ))}
                </div>
                {exSess.author && (
                  <div className="mt-2 text-xs text-zinc-500">
                    加入下载后，视频将自动保存到「下载目录 / {exSess.author}」子文件夹
                  </div>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    onClick={importExtracted}
                    disabled={exChecked.size === 0}
                    className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium hover:bg-emerald-500 disabled:opacity-40"
                  >
                    加入下载队列（{exChecked.size}）
                  </button>
                  <button onClick={() => exSelectAll(true)} className="rounded-lg bg-zinc-800 px-3 py-1.5 text-xs hover:bg-zinc-700">全选</button>
                  <button onClick={() => exSelectAll(false)} className="rounded-lg bg-zinc-800 px-3 py-1.5 text-xs hover:bg-zinc-700">全不选</button>
                  <button onClick={discardExtract} className="ml-auto rounded-lg bg-zinc-800 px-3 py-1.5 text-xs text-zinc-400 hover:bg-zinc-700 hover:text-rose-300">丢弃结果</button>
                </div>
              </>
            )}
            {!exRunning && exSess.links.length === 0 && exSess.status !== 'error' && (
              <div className="mt-2 flex items-center gap-3 text-xs text-zinc-500">
                <span>没有提取到视频链接——该站点的页面结构可能不在支持范围内</span>
                <button onClick={discardExtract} className="rounded bg-zinc-800 px-2 py-1 hover:bg-zinc-700">关闭</button>
              </div>
            )}
          </div>
        )}
        {exMsg && <div className="mt-2 text-sm text-zinc-400">{exMsg}</div>}
      </div>

      {/* 站点规则管理 */}
      <div className="mb-4 rounded-xl bg-zinc-900 p-4">
        <div className="flex flex-wrap items-center gap-x-2">
          <button onClick={() => setExShowSites(v => !v)} className="flex items-center gap-1.5 text-sm font-semibold hover:text-zinc-200">
            <span className="text-xs text-zinc-500">{exShowSites ? '▾' : '▸'}</span> 站点规则
          </button>
          <span className="text-xs text-zinc-500">UP主提取按域名匹配规则；新增站点只需添加一条规则，无需改代码</span>
          <button
            onClick={() => { setSiteForm(blankSite()); setSiteMsg(null); }}
            className="ml-auto rounded-lg bg-zinc-800 px-3 py-1 text-xs hover:bg-zinc-700"
          >
            + 新增站点
          </button>
        </div>
        {exShowSites && (
          <div className="mt-3">
            {siteMsg && <div className={`mb-2 text-xs ${siteMsg.type === 'err' ? 'text-rose-400' : 'text-emerald-400'}`}>{siteMsg.text}</div>}
            <div className="space-y-1.5">
              {exSites.map(site => (
                <div key={site.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-zinc-950/60 px-3 py-2 text-xs">
                  <input
                    type="checkbox" checked={!!site.enabled} onChange={() => toggleSite(site)}
                    title="启用/停用该规则" className="accent-rose-500"
                  />
                  <span className="font-medium text-zinc-200">{site.name}</span>
                  <span className="font-mono text-zinc-500">{site.hosts}</span>
                  <span className="text-zinc-600">
                    {{ auto: '自动识别', path: '路径页码', query: '参数页码' }[site.page_style] || site.page_style}
                    {site.delay_ms > 0 ? ` · ${site.delay_ms}ms` : ''}
                    {site.max_pages > 0 ? ` · 上限${site.max_pages}页` : ''}
                  </span>
                  <span className="ml-auto flex gap-1.5">
                    <button onClick={() => { setSiteForm({ ...site }); setSiteMsg(null); }} className="rounded bg-zinc-800 px-2 py-0.5 hover:bg-zinc-700">编辑</button>
                    <button onClick={() => removeSite(site)} className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-rose-300">删除</button>
                  </span>
                </div>
              ))}
              {exSites.length === 0 && <div className="text-xs text-zinc-500">暂无规则</div>}
            </div>

            {/* 新增 / 编辑表单 */}
            {siteForm && (
              <div className="mt-3 space-y-2 rounded-lg border border-zinc-800 p-3 text-xs">
                <div className="font-medium text-zinc-300">{siteForm.id ? '编辑站点规则' : '新增站点规则'}</div>
                <div className="grid gap-2 md:grid-cols-2">
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">名称</span>
                    <input value={siteForm.name} onChange={e => setSiteForm({ ...siteForm, name: e.target.value })}
                      placeholder="如：某某站" className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1.5 outline-none focus:ring-1 focus:ring-rose-500" />
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">适用域名</span>
                    <input value={siteForm.hosts} onChange={e => setSiteForm({ ...siteForm, hosts: e.target.value })}
                      placeholder="如 aaa.tv，多个用逗号分隔；* 为兜底" className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1.5 font-mono outline-none focus:ring-1 focus:ring-rose-500" />
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">翻页方式</span>
                    <select value={siteForm.page_style} onChange={e => setSiteForm({ ...siteForm, page_style: e.target.value })}
                      className="rounded bg-zinc-800 px-2 py-1.5 outline-none focus:ring-1 focus:ring-rose-500">
                      <option value="auto">自动识别（user-N.htm 或 ?page=N）</option>
                      <option value="path">路径页码（user-{'{n}'}.htm）</option>
                      <option value="query">参数页码（?page=N）</option>
                    </select>
                  </label>
                  {siteForm.page_style === 'query' && (
                    <label className="flex items-center gap-2">
                      <span className="w-20 shrink-0 text-zinc-500">页码参数名</span>
                      <input value={siteForm.page_param} onChange={e => setSiteForm({ ...siteForm, page_param: e.target.value })}
                        placeholder="page" className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1.5 font-mono outline-none focus:ring-1 focus:ring-rose-500" />
                    </label>
                  )}
                  {siteForm.page_style === 'path' && (<>
                    <label className="flex items-center gap-2">
                      <span className="w-20 shrink-0 text-zinc-500">首页路径</span>
                      <input value={siteForm.first_path} onChange={e => setSiteForm({ ...siteForm, first_path: e.target.value })}
                        placeholder="/user.htm" className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1.5 font-mono outline-none focus:ring-1 focus:ring-rose-500" />
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-20 shrink-0 text-zinc-500">分页路径模板</span>
                      <input value={siteForm.paged_path} onChange={e => setSiteForm({ ...siteForm, paged_path: e.target.value })}
                        placeholder="/user-{n}.htm（{n} 为页码）" className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1.5 font-mono outline-none focus:ring-1 focus:ring-rose-500" />
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="w-20 shrink-0 text-zinc-500">作者参数名</span>
                      <input value={siteForm.author_param} onChange={e => setSiteForm({ ...siteForm, author_param: e.target.value })}
                        placeholder="author" className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1.5 font-mono outline-none focus:ring-1 focus:ring-rose-500" />
                    </label>
                  </>)}
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">翻页间隔</span>
                    <input type="number" min="0" step="100" value={siteForm.delay_ms} onChange={e => setSiteForm({ ...siteForm, delay_ms: e.target.value })}
                      className="w-24 rounded bg-zinc-800 px-2 py-1.5 outline-none focus:ring-1 focus:ring-rose-500" />
                    <span className="text-zinc-600">毫秒，0 = 跟随全局设置</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">翻页上限</span>
                    <input type="number" min="0" step="10" value={siteForm.max_pages} onChange={e => setSiteForm({ ...siteForm, max_pages: e.target.value })}
                      className="w-24 rounded bg-zinc-800 px-2 py-1.5 outline-none focus:ring-1 focus:ring-rose-500" />
                    <span className="text-zinc-600">页，0 = 默认 100</span>
                  </label>
                </div>
                <label className="flex items-start gap-2">
                  <span className="w-20 shrink-0 pt-1.5 text-zinc-500">视频链接正则</span>
                  <textarea value={siteForm.link_pattern} onChange={e => setSiteForm({ ...siteForm, link_pattern: e.target.value })}
                    rows={2} placeholder={"每行一个正则，第 1 个括号为链接地址，如：\nhref=[\"'](video-\\d+\\.htm)[\"']"}
                    className="min-w-0 flex-1 resize-y rounded bg-zinc-800 px-2 py-1.5 font-mono outline-none focus:ring-1 focus:ring-rose-500" />
                </label>
                <div className="text-zinc-600">
                  提示：先用浏览器打开该站某个UP主的「首页」和「第 2 页」，对比地址规律选翻页方式；视频链接正则可从页面源码中视频卡片的 href 总结。
                </div>
                <div className="flex gap-2">
                  <button onClick={saveSite} className="rounded-lg bg-rose-600 px-4 py-1.5 font-medium hover:bg-rose-500">保存规则</button>
                  <button onClick={() => setSiteForm(null)} className="rounded-lg bg-zinc-800 px-3 py-1.5 hover:bg-zinc-700">取消</button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 粘贴链接区 */}
      <div className="mb-4 rounded-xl bg-zinc-900 p-4">
        <textarea
          value={text}
          onChange={e => setText(e.target.value)}
          rows={5}
          placeholder={'把视频链接粘贴到这里，每行一个（或用空格分隔），支持一次粘贴几十上百个：\nhttps://…\nhttps://…'}
          className="w-full resize-y rounded-lg bg-zinc-800 px-3 py-2 font-mono text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-rose-500"
        />
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <button onClick={submit} className="rounded-lg bg-rose-600 px-5 py-2 text-sm font-medium hover:bg-rose-500">
            开始下载
          </button>
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            同时下载
            <input
              type="range" min="1" max="10" step="1" value={conc}
              onChange={e => changeConc(Number(e.target.value))}
              className="w-32 accent-rose-500"
            />
            <span className="w-6 text-center font-medium text-rose-400">{conc}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" checked={cookies} onChange={e => changeCookies(e.target.checked)} className="accent-rose-500" />
            使用 Firefox 登录状态（需要登录的网站勾选）
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-zinc-300" title="下载完成后自动识别UP主，把视频移入以作者命名的子文件夹；识别不到则留在母目录">
            <input type="checkbox" checked={authorSub} onChange={e => changeAuthorSub(e.target.checked)} className="accent-rose-500" />
            按作者分文件夹（自动识别UP主）
          </label>
          {msg && <span className="text-sm text-zinc-400">{msg}</span>}
        </div>
        {/* 下载目录设置 */}
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-3">
          <span className="text-sm text-zinc-400">下载到</span>
          <input
            value={dir}
            onChange={e => setDir(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && saveDir()}
            placeholder="留空为项目目录 downloads\ 文件夹"
            className="min-w-0 flex-1 rounded-lg bg-zinc-800 px-3 py-1.5 font-mono text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-rose-500"
          />
          <button onClick={saveDir} className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">
            保存目录
          </button>
          {dirMsg && <span className={`text-xs ${dirMsg.type === 'err' ? 'text-rose-400' : 'text-emerald-400'}`}>{dirMsg.text}</span>}
        </div>
        <div className="mt-1.5 text-xs text-zinc-600">
          该目录为母目录：从「UP主提取」加入的任务会自动按作者名建子文件夹（如 下载目录\作者名\）；勾选「按作者分文件夹」后，手动粘贴的链接也会在下载完成后自动识别UP主并归档，识别不到则留在母目录
        </div>
      </div>

      {/* 统计与批量操作 */}
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm text-zinc-400">
        <span>进行中/排队 {active} 个</span>
        <span>·</span>
        <span>失败 {failedN} 个</span>
        <div className="ml-auto flex gap-2">
          {failedN > 0 && (
            <button onClick={() => act(api.retryFailedDownloads)} className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">
              重试全部失败
            </button>
          )}
          {finishedN > 0 && (
            <button onClick={() => act(api.clearFinishedDownloads)} className="rounded-lg bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">
              清除已完成记录
            </button>
          )}
        </div>
      </div>

      {/* 任务列表 */}
      {!data ? (
        <div className="py-20 text-center text-zinc-500">加载中…</div>
      ) : tasks.length === 0 ? (
        <div className="flex h-56 flex-col items-center justify-center gap-2 text-zinc-500">
          <svg viewBox="0 0 24 24" fill="currentColor" className="h-14 w-14 opacity-40"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" /></svg>
          <p>还没有下载任务，把链接粘贴到上方开始批量下载</p>
          <p className="text-xs">下载完成的视频会自动加入视频库</p>
        </div>
      ) : (
        <div className="space-y-2">
          {tasks.map(t => {
            const st = STATUS[t.status] || STATUS.pending;
            return (
              <div key={t.id} className="rounded-xl bg-zinc-900 px-4 py-3">
                <div className="flex items-center gap-3">
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${st.cls}`}>{st.text}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{t.title || t.url}</div>
                    {t.title && <div className="truncate text-xs text-zinc-500">{t.url}</div>}
                  </div>
                  {t.status === 'running' && (
                    <span className="shrink-0 text-xs text-zinc-400">{t.percent.toFixed(1)}%{t.speed ? ` · ${t.speed}` : ''}</span>
                  )}
                  <div className="flex shrink-0 gap-1.5">
                    {(t.status === 'pending' || t.status === 'running') && (
                      <button onClick={() => act(api.cancelDownload, t.id)} className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs hover:bg-zinc-700">取消</button>
                    )}
                    {(t.status === 'failed' || t.status === 'canceled') && (
                      <button onClick={() => act(api.retryDownload, t.id)} className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-sky-300 hover:bg-zinc-700">重试</button>
                    )}
                    <button onClick={() => act(api.deleteDownload, t.id)} className="rounded-md bg-zinc-800 px-2.5 py-1 text-xs text-zinc-400 hover:bg-zinc-700 hover:text-rose-300">删除</button>
                  </div>
                </div>
                {t.status === 'running' && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-800">
                    <div className="h-full rounded-full bg-sky-500 transition-all" style={{ width: `${Math.min(100, t.percent)}%` }} />
                  </div>
                )}
                {t.status === 'failed' && t.error && (
                  <div className="mt-2 rounded-md bg-rose-950/40 px-2.5 py-1.5 text-xs text-rose-300">⚠ {t.error}</div>
                )}
                {t.status === 'done' && (
                  <div className="mt-1.5 space-y-1">
                    {t.file_exists ? (
                      <>
                        <div className="truncate text-xs text-zinc-500">已保存：{t.file_path}（已加入视频库）</div>
                        {t.dups?.length > 0 ? (
                          <div className="rounded-md bg-amber-950/40 px-2.5 py-1.5 text-xs">
                            {/* 本次下载的操作放最上方，避免和下方的「删除库中此视频」混淆 */}
                            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
                              <div className="text-amber-300">⚠ 视频库中已有 {t.dups.length} 个相同视频</div>
                              <button
                                onClick={() => deleteDownloaded(t)}
                                className="shrink-0 rounded bg-rose-600/80 px-2 py-0.5 text-white hover:bg-rose-500"
                              >
                                删除本次下载
                              </button>
                            </div>
                            <div className="mt-1.5 space-y-1.5 border-t border-amber-900/40 pt-1.5">
                              <div className="text-amber-200/60">库中已有的相同视频（删除后库中会减少）</div>
                              {t.dups.map(d => (
                                <div key={d.id} className="flex items-start gap-2 rounded bg-amber-900/20 px-2 py-1.5">
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-amber-100/90" title={d.filename}>{d.filename}</div>
                                    <div className="truncate text-zinc-400" title={d.path}>{d.path}</div>
                                  </div>
                                  <button
                                    onClick={() => deleteExistingDup(d)}
                                    className="shrink-0 rounded bg-amber-900/60 px-2 py-0.5 text-amber-200 hover:bg-amber-800/80"
                                  >
                                    删除库中此视频
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="text-emerald-500">✓ 库中无重复</span>
                            <button
                              onClick={() => deleteDownloaded(t)}
                              className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-rose-300"
                            >
                              删除本次下载
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-xs text-zinc-500">文件已被删除或移出视频库</div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
