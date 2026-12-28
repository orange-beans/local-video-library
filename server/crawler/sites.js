'use strict';

/**
 * 站点规则引擎：把数据库里的「站点规则」编译成抓取适配器。
 *
 * 规则字段（extract_sites 表）：
 *   name        规则名称
 *   hosts       适用域名，逗号分隔；'*' 表示通配（未匹配到具体规则时的兜底）
 *   page_style  翻页方式：'auto'（自动识别，兼容旧版行为）| 'path'（user-{n}.htm 路径页码）| 'query'（?page=N 参数页码）
 *   page_param  query 方式的页码参数名（默认 page）
 *   first_path  path 方式的无编号首页路径（如 /user.htm）
 *   paged_path  path 方式的带页码路径模板，{n} 为页码（如 /user-{n}.htm）
 *   author_param 作者名所在的查询参数名（默认 author）
 *   link_pattern 视频链接正则，可多行（每行一个），第 1 个捕获组为 href
 *   delay_ms    该站点专用翻页间隔（0 = 跟随全局设置）
 *   max_pages   翻页上限（0 = 默认 100）
 *   enabled     1 启用 / 0 停用
 */

/** 校验规则字段，返回错误信息（null 表示合法） */
function validateRule(f) {
  if (!String(f.name || '').trim()) return '规则名称不能为空';
  if (!String(f.hosts || '').trim()) return '适用域名不能为空（可填 * 表示任意站点）';
  const style = f.page_style || 'auto';
  if (!['auto', 'path', 'query'].includes(style)) return '翻页方式必须是 auto / path / query';
  if (style === 'path') {
    if (!String(f.first_path || '').trim()) return '路径翻页方式需要填写「首页路径」（如 /user.htm）';
    if (!String(f.paged_path || '').includes('{n}')) return '「分页路径模板」必须包含 {n} 页码占位符（如 /user-{n}.htm）';
  }
  const patterns = splitPatterns(f.link_pattern);
  if (!patterns.length) return '视频链接正则不能为空';
  for (const p of patterns) {
    try {
      const re = new RegExp(p, 'i');
      // 必须至少有 1 个捕获组，组 1 为 href
      if (!/(^|[^\\])\((?!\?)/.test(p)) return `链接正则「${p}」需要包含捕获组，第 1 个括号内容应为链接地址`;
      void re;
    } catch (e) {
      return `链接正则「${p}」无法编译：${e.message}`;
    }
  }
  if (f.delay_ms != null && f.delay_ms !== '' && (isNaN(+f.delay_ms) || +f.delay_ms < 0)) return '翻页间隔必须是不小于 0 的数字';
  if (f.max_pages != null && f.max_pages !== '' && (isNaN(+f.max_pages) || +f.max_pages < 0)) return '翻页上限必须是不小于 0 的数字（0 = 默认 100 页）';
  return null;
}

function splitPatterns(s) {
  return String(s || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
}

function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 从入口 URL 解析起始页码与「是否带编号」（path 翻页方式用） */
function parsePathStart(startUrl, rule) {
  const u = new URL(startUrl);
  const tpl = String(rule.paged_path || '');
  // 把 /user-{n}.htm 模板转成正则 /user-(\d+).htm，匹配入口路径
  const re = new RegExp('^' + escRe(tpl).replace(escRe('{n}'), '(\\d+)') + '$', 'i');
  const m = u.pathname.match(re);
  if (m) return { startPage: Number(m[1]), numbered: true };
  return { startPage: 1, numbered: false };
}

/** 从入口 URL 中提取作者查询参数的「原始」（未解码）值，保持站点原有编码 */
function rawQueryParam(startUrl, name) {
  const m = String(startUrl).match(new RegExp('[?&]' + escRe(name) + '=([^&#]*)'));
  return m ? m[1] : null;
}

/**
 * 编译规则为站点适配器：{ name, hosts, delayMs, maxPages, buildPageUrl, extractVideos }
 * buildPageUrl(startUrl, pageNum)：以入口 URL 中体现的真实页码为起点向后翻页；
 * 无法构造时返回 null（引擎据此停止）。
 */
function compileRule(row) {
  const rule = {
    ...row,
    hosts: String(row.hosts || '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean),
  };
  const patterns = splitPatterns(rule.link_pattern).map(p => new RegExp(p, 'gi'));
  const style = rule.page_style || 'auto';
  const pageParam = String(rule.page_param || 'page').trim() || 'page';
  const authorParam = String(rule.author_param || 'author').trim() || 'author';

  function buildPageUrl(startUrl, pageNum) {
    let u;
    try { u = new URL(startUrl); } catch { return null; }

    if (style === 'query') {
      const startRaw = u.searchParams.get(pageParam);
      const startPage = Number(startRaw) || 1;
      const n = startPage + pageNum - 1;
      const q = new URLSearchParams(u.searchParams);
      if (n === 1 && startRaw == null) q.delete(pageParam);
      else q.set(pageParam, String(n));
      const qs = q.toString();
      return u.origin + u.pathname + (qs ? '?' + qs : '');
    }

    if (style === 'path') {
      const author = rawQueryParam(startUrl, authorParam);
      if (author == null) return null;
      const { startPage, numbered } = parsePathStart(startUrl, rule);
      const n = startPage + pageNum - 1;
      // 无编号入口且仍是第 1 页时，沿用站点的无编号首页写法
      const p = (!numbered && n === 1)
        ? String(rule.first_path)
        : String(rule.paged_path).replace(/\{n\}/g, String(n));
      return `${u.origin}${p}?${authorParam}=${author}`;
    }

    // auto：兼容旧版行为——第 1 页就是入口 URL 本身；之后按入口形态二选一
    if (pageNum === 1) return u.href;
    const m = u.pathname.match(/^(.*\/)?user(?:-(\d+))?\.htm$/i);
    if (m) {
      const startPage = m[2] ? Number(m[2]) : 1;
      u.pathname = (m[1] || '/') + 'user-' + (startPage + pageNum - 1) + '.htm';
      return u.href;
    }
    const startRaw = u.searchParams.get(pageParam);
    const startPage = Number(startRaw) || 1;
    u.searchParams.set(pageParam, String(startPage + pageNum - 1));
    return u.href;
  }

  function extractVideos(html, pageUrlStr) {
    const found = new Set();
    for (const re of patterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(html)) !== null) {
        try {
          const abs = new URL(m[1], pageUrlStr);
          abs.hash = '';
          found.add(abs.href);
        } catch { /* 忽略坏链接 */ }
      }
    }
    return [...found];
  }

  return {
    id: rule.id,
    name: rule.name,
    hosts: rule.hosts,
    wildcard: rule.hosts.includes('*'),
    delayMs: +rule.delay_ms > 0 ? +rule.delay_ms : 0, // 0 = 跟随全局
    maxPages: +rule.max_pages > 0 ? +rule.max_pages : 0, // 0 = 默认
    buildPageUrl,
    extractVideos,
  };
}

/** 按 hostname 匹配规则：精确域名优先，通配规则兜底；未匹配返回 null */
function resolveSite(url, rules) {
  let hostname;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const compiled = rules
    .filter(r => r.enabled)
    .map(compileRule);
  return compiled.find(s => !s.wildcard && s.hosts.includes(hostname))
      || compiled.find(s => s.wildcard)
      || null;
}

/**
 * 从UP主页面 URL 解析作者名（自动解码百分号编码，中文恢复为明文）。
 * 支持 ?author=xxx 查询参数与 /author/xxx 路径段两种形式；解析不到返回 ''。
 */
function parseAuthor(url) {
  try {
    const u = new URL(url);
    const q = u.searchParams.get('author');
    if (q) return q.trim();
    const m = u.pathname.match(/\/author\/([^/?#]+)/i);
    if (m) {
      try { return decodeURIComponent(m[1]).trim(); } catch { return m[1].trim(); }
    }
  } catch { /* 忽略 */ }
  return '';
}

/**
 * 把作者名转成安全的文件夹名：
 * 保留中文等 Unicode 字符（不做百分号编码），仅替换 Windows 文件系统非法字符，
 * 去掉首尾空格与点（Windows 不允许），限制长度。
 */
function sanitizeFolderName(name) {
  return String(name || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')  // 文件系统非法字符 + 控制字符
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')   // 去掉首尾空格和点
    .slice(0, 60)
    .trim();
}

module.exports = { validateRule, compileRule, resolveSite, parseAuthor, sanitizeFolderName, splitPatterns };
