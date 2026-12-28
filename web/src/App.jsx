import React from 'react';
import { Routes, Route, Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import Home from './pages/Home';
import Watch from './pages/Watch';
import Manage from './pages/Manage';
import History from './pages/History';
import Folder from './pages/Folder';
import Playlists from './pages/Playlists';
import PlaylistDetail from './pages/PlaylistDetail';
import Downloads from './pages/Downloads';
import Duplicates from './pages/Duplicates';
import api from './api';

const SEARCH_HISTORY_KEY = 'lv_search_history';
const SEARCH_HISTORY_MAX = 10;

function loadSearchHistory() {
  try {
    const arr = JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]');
    if (!Array.isArray(arr)) return [];
    return arr.filter(x => typeof x === 'string' && x.trim()).slice(0, SEARCH_HISTORY_MAX);
  } catch (_) {
    return [];
  }
}

function pushSearchHistory(kw) {
  const k = String(kw || '').trim();
  if (!k) return loadSearchHistory();
  const next = [k, ...loadSearchHistory().filter(x => x !== k)].slice(0, SEARCH_HISTORY_MAX);
  try { localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next)); } catch (_) { /* 忽略 */ }
  return next;
}

function SearchBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const [value, setValue] = React.useState(params.get('q') || '');
  const [history, setHistory] = React.useState(loadSearchHistory);
  const [open, setOpen] = React.useState(false);

  React.useEffect(() => {
    if (location.pathname !== '/') setValue('');
    else setValue(new URLSearchParams(location.search).get('q') || '');
  }, [location]);

  // 输入中按包含关系过滤历史；空输入时展示最近全部（最多 10 条）
  const kw = value.trim();
  const shownHistory = kw
    ? history.filter(h => h.toLowerCase().includes(kw.toLowerCase()))
    : history;

  const submitSearch = raw => {
    const k = String(raw || '').trim();
    setOpen(false);
    if (k) setHistory(pushSearchHistory(k));
    navigate(k ? `/?q=${encodeURIComponent(k)}` : '/');
  };

  return (
    <form
      className="relative w-full max-w-xl"
      onSubmit={e => {
        e.preventDefault();
        submitSearch(value);
      }}
    >
      <input
        value={value}
        onChange={e => { setValue(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={e => { if (e.key === 'Escape') setOpen(false); }}
        placeholder="搜索名称、文件夹、标签、备注（空格分隔多个关键词）"
        className="w-full rounded-full bg-zinc-800 py-2.5 pl-11 pr-4 text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-sky-500"
      />
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500">
        <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
      </svg>
      {open && shownHistory.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1.5 overflow-hidden rounded-xl bg-zinc-900 shadow-xl ring-1 ring-zinc-700">
          <div className="px-3 pb-1 pt-2 text-xs text-zinc-500">最近搜索</div>
          <div className="max-h-72 overflow-y-auto pb-1">
            {shownHistory.map(k => (
              <button
                key={k}
                type="button"
                // 阻止输入框失焦，否则下拉会在点击生效前被 onBlur 关掉（触屏同样生效）
                onMouseDown={e => e.preventDefault()}
                onClick={() => { setValue(k); submitSearch(k); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-zinc-200 transition hover:bg-zinc-800"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-3.5 w-3.5 shrink-0 text-zinc-500">
                  <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
                </svg>
                <span className="truncate">{k}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </form>
  );
}

function RandomButton() {
  const navigate = useNavigate();
  return (
    <button
      onClick={async () => {
        try {
          const r = await api.getRandom();
          navigate(`/watch/${r.id}`);
        } catch (_) { /* 库为空 */ }
      }}
      title="手气不错：随机播放一个视频"
      className="shrink-0 rounded-full bg-zinc-800 px-3 py-2 text-sm text-zinc-300 transition hover:bg-zinc-700 hover:text-white"
    >
      <span className="md:hidden">🎲</span><span className="hidden md:inline">🎲 手气不错</span>
    </button>
  );
}

export default function App() {
  const navCls = ({ isActive }) =>
    `rounded-lg px-3 py-2 text-sm transition ${isActive ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white'}`;
  const [version, setVersion] = React.useState('');
  React.useEffect(() => { api.getVersion().then(r => setVersion(r.version)).catch(() => {}); }, []);

  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-20 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 md:flex-nowrap md:gap-4 md:px-4 md:py-3">
          <Link to="/" className="order-1 flex shrink-0 items-center gap-2 text-lg font-bold">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-violet-600">
              <svg viewBox="0 0 24 24" fill="white" className="h-4 w-4"><path d="M8 5v14l11-7z" /></svg>
            </span>
            本地视频库
            {version && <span className="self-end pb-0.5 text-xs font-normal text-zinc-500" title="当前版本">v{version}</span>}
          </Link>
          <div className="order-2 ml-auto flex shrink-0 items-center gap-2 md:order-4 md:ml-0">
            <RandomButton />
            {api.demo && (
              <span className="shrink-0 rounded-full bg-amber-500/15 px-3 py-1 text-xs text-amber-300 ring-1 ring-amber-500/40">
                界面演示
              </span>
            )}
          </div>
          <div className="order-3 flex w-full justify-center md:w-auto md:flex-1"><SearchBar /></div>
          <nav className="order-4 flex w-full gap-1 overflow-x-auto whitespace-nowrap md:order-2 md:w-auto md:overflow-visible">
            <NavLink to="/" end className={navCls}>首页</NavLink>
            <NavLink to="/folder" className={navCls}>文件夹</NavLink>
            <NavLink to="/history" className={navCls}>历史</NavLink>
            <NavLink to="/playlists" className={navCls}>收藏夹</NavLink>
            <NavLink to="/downloads" className={navCls}>下载</NavLink>
            <NavLink to="/manage" className={navCls}>管理</NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-[1600px] px-4 py-5">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/watch/:id" element={<Watch />} />
          <Route path="/folder" element={<Folder />} />
          <Route path="/duplicates/:id" element={<Duplicates />} />
          <Route path="/history" element={<History />} />
          <Route path="/playlists" element={<Playlists />} />
          <Route path="/playlists/:id" element={<PlaylistDetail />} />
          <Route path="/downloads" element={<Downloads />} />
          <Route path="/manage" element={<Manage />} />
        </Routes>
      </main>
    </div>
  );
}
