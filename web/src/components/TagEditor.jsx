import React, { useEffect, useMemo, useRef, useState } from 'react';
import api from '../api';
import { tagColor } from '../format';

// 单字联想用的停用字：常见虚词 / 数量字 / 极高频通用字，不参与匹配，避免满屏误推
const STOP_CHARS = new Set('的了是在有和与或不我你他她它们这那之其一二三四五六七八九十年月日时分秒大小上下前后里外中把被让给对向从到就都很也还又再只等吧呢啊哦嗯呀将并且或及以及个条张部集季期次第');

const isCJK = ch => ch >= '\u4e00' && ch <= '\u9fff';

/** 抽取字符串中"有区分度的中文字"（去停用字），用于关键单字联想 */
function contentChars(s) {
  const set = new Set();
  for (const ch of String(s || '')) if (isCJK(ch) && !STOP_CHARS.has(ch)) set.add(ch);
  return set;
}

/** 标签编辑：已挂标签展示/移除 + 输入框自动补全（支持键盘上下选择/回车/ESC） */
export default function TagEditor({ video, onChange }) {
  const [input, setInput] = useState('');
  const [allTags, setAllTags] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // {text, type}
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [width, setWidth] = useState(160);
  const measRef = useRef(null);

  const loadAll = () => api.getTags().then(setAllTags).catch(() => {});
  useEffect(() => { loadAll(); }, []);

  const flash = (text, type = 'ok') => setMsg({ text, type });
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 2500);
    return () => clearTimeout(t);
  }, [msg]);

  const mine = new Set((video.tags || []).map(t => t.name.toLowerCase()));
  const suggestions = allTags.filter(t => !mine.has(t.name.toLowerCase()));
  const kw = input.trim().toLowerCase();
  const filtered = kw ? suggestions.filter(t => t.name.toLowerCase().includes(kw)) : suggestions;

  // 依据视频名称、所在文件夹名（含上一级）以及已挂标签，推测最可能匹配的既有标签（排除已挂标签），最多 10 个
  // 评分：精确匹配(100/50/20) 优先；均未命中时再用"关键单字联想"(最多 16) 并标记为宽泛(loose)
  const suggested = useMemo(() => {
    const mineTags = video.tags || [];
    const mineSet = new Set(mineTags.map(t => t.name.toLowerCase()));
    const hayParts = [video.filename, video.dir_name, video.dir_parent, ...mineTags.map(t => t.name)].filter(Boolean);
    if (!hayParts.length) return [];
    const hay = hayParts.join(' ').toLowerCase();
    const tokens = new Set(hay.split(/[^a-zA-Z0-9\u4e00-\u9fff]+/).filter(w => w.length >= 2));
    const hayChars = contentChars(hayParts.join(' ')); // 名称/文件夹/已挂标签中的"关键内容字"
    const ranked = allTags
      .filter(t => !mineSet.has(t.name.toLowerCase()))
      .map(t => {
        const n = t.name.toLowerCase();
        let score = 0;
        let loose = false;
        if (hay.includes(n)) score += 100; // 标签名整体出现在名称/文件夹中
        if (tokens.has(n)) score += 50; // 与某个分词完全一致
        else if ([...tokens].some(tok => tok.includes(n) || n.includes(tok))) score += 20; // 分词部分重合
        if (score === 0) {
          // 关键单字联想：如名称含"香车"→ 标签"美车""好车"（共享内容字"车"）
          let shared = 0;
          for (const ch of contentChars(t.name)) if (hayChars.has(ch)) shared++;
          if (shared > 0) { score = Math.min(shared, 2) * 8; loose = true; }
        }
        return { t, score, loose };
      })
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score || b.t.video_count - a.t.video_count);
    // 宽泛联想最多保留 5 个，避免挤占精确匹配
    const out = [];
    let looseCount = 0;
    for (const x of ranked) {
      if (x.loose && ++looseCount > 5) continue;
      out.push(x);
      if (out.length >= 10) break;
    }
    return out;
  }, [allTags, video.filename, video.dir_name, video.dir_parent, video.tags]);

  // 输入框宽度自适应：用隐藏元素测量文本宽度
  useEffect(() => {
    if (measRef.current) setWidth(Math.max(160, measRef.current.offsetWidth + 4));
  }, [input]);

  // 高亮项越界时夹紧
  useEffect(() => { setActiveIdx(i => Math.min(i, Math.max(0, filtered.length - 1))); }, [filtered.length]);

  const add = async (name) => {
    name = (name ?? input).trim();
    if (!name || busy) return;
    const dup = (video.tags || []).find(t => t.name.toLowerCase() === name.toLowerCase());
    if (dup) { flash(`「${dup.name}」已在标签中`, 'warn'); setOpen(false); return; }
    setBusy(true);
    try {
      const r = await api.addTag(video.id, name);
      if (!(video.tags || []).some(t => t.id === r.tag.id)) {
        onChange({ ...video, tags: [...(video.tags || []), r.tag] });
      }
      setInput(''); setOpen(false);
      loadAll();
    } catch (e) {
      flash(e.message || '添加失败', 'err');
    } finally { setBusy(false); }
  };

  const remove = async t => {
    if (!window.confirm(`移除标签「${t.name}」？`)) return;
    const prev = video.tags || [];
    onChange({ ...video, tags: prev.filter(x => x.id !== t.id) }); // 乐观更新
    try { await api.removeTag(video.id, t.id); loadAll(); }
    catch (e) { onChange({ ...video, tags: prev }); flash(e.message || '移除失败', 'err'); } // 失败回滚
  };

  const onKeyDown = e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault(); setOpen(true);
      setActiveIdx(i => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault(); setActiveIdx(i => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && filtered[activeIdx]) add(filtered[activeIdx].name);
      else add();
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {(video.tags || []).map(t => {
          const c = tagColor(t);
          return (
            <span
              key={t.id}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1 text-sm"
              style={{ color: c, backgroundColor: c + '22', boxShadow: `inset 0 0 0 1px ${c}66` }}
            >
              {t.name}
              <button onClick={() => remove(t)} className="opacity-70 hover:text-rose-400 hover:opacity-100" title="移除标签">×</button>
            </span>
          );
        })}

        <div className="relative flex items-center gap-1">
          <input
            value={input}
            onChange={e => { setInput(e.target.value); setOpen(true); setActiveIdx(0); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 120)}
            onKeyDown={onKeyDown}
            placeholder="输入或搜索标签，回车添加"
            style={{ width }}
            className="rounded-full bg-zinc-800 px-3 py-1 text-sm outline-none placeholder:text-zinc-500 focus:ring-1 focus:ring-sky-500"
          />
          <button onClick={() => add()} disabled={busy} className="rounded-full bg-zinc-800 px-2.5 py-1 text-sm text-zinc-300 hover:bg-zinc-700 disabled:opacity-50">
            ＋
          </button>

          {/* 隐藏的宽度测量元素，不参与布局 */}
          <span ref={measRef} aria-hidden className="invisible absolute left-0 top-0 whitespace-pre px-3 py-1 text-sm">
            {input}
          </span>

          {/* 自动补全下拉 */}
          {open && filtered.length > 0 && (
            <div className="absolute left-0 top-full z-30 mt-1 max-h-60 w-64 overflow-y-auto rounded-xl bg-zinc-800 py-1 shadow-xl ring-1 ring-zinc-700">
              {filtered.map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  onMouseDown={e => { e.preventDefault(); add(t.name); }}
                  onMouseEnter={() => setActiveIdx(i)}
                  className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${i === activeIdx ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-300 hover:bg-zinc-700/60'}`}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: tagColor(t) }} />
                  <span className="flex-1 truncate">{t.name}</span>
                  <span className="text-xs text-zinc-500">{t.video_count}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {suggested.length > 0 && (
          <>
            <span className="ml-1 text-xs text-zinc-600">推测</span>
            {suggested.map(({ t, loose }) => {
              const c = tagColor(t);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => add(t.name)}
                  disabled={busy}
                  title={loose ? `弱关联（共享关键字）「${t.name}」` : `关联标签「${t.name}」`}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-sm transition hover:brightness-125 disabled:opacity-50 ${loose ? 'opacity-60' : ''}`}
                  style={{ color: c, backgroundColor: c + (loose ? '0d' : '1a'), boxShadow: `inset 0 0 0 1px ${c}${loose ? '33' : '55'}` }}
                >
                  {loose ? '≈' : '＋'}{t.name}
                </button>
              );
            })}
          </>
        )}
      </div>

      {msg && (
        <p className={`mt-2 text-sm ${msg.type === 'err' ? 'text-rose-400' : msg.type === 'warn' ? 'text-amber-400' : 'text-emerald-400'}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
