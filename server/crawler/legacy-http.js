// 旧版提取引擎（纯 HTTP 请求，无浏览器依赖）。
// 自 v2.10 起默认走真实浏览器引擎（crawler/engine.js），本模块仅在
// 未安装 playwright-core 或本机没有 Chrome/Edge 时自动回退使用。
// 多通道兜底：手动代理 → 系统代理 → 强制 IPv4 → 强制 IPv6 → 系统默认。
const http = require('http');
const https = require('https');
const net = require('net');
const tls = require('tls');
const { execSync } = require('child_process');

const LINK_RULES = [
  /href\s*=\s*"(video-[\w-]+\.htm)"/gi,          // A 类型
  /href\s*=\s*'(\/video\/view\/[\w-]+)'/gi,      // B 类型（单引号）
  /href\s*=\s*"(\/video\/view\/[\w-]+)"/gi,      // B 类型（双引号）
  /href\s*=\s*'(video-[\w-]+\.htm)'/gi,          // A 类型（单引号）
];

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MAX_PAGES = 100;
const ATTEMPT_TIMEOUT_MS = 8000; // 每种连接方式 8 秒超时，多种方式依次兜底

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
// 每页间隔 1.2s ~ 2s 随机，避免触发站点限流
function pageDelay() { return 1200 + Math.floor(Math.random() * 800); }

// 把底层错误翻译成用户能看懂的原因
function friendlyError(e) {
  const m = e.message || String(e);
  const code = e.code || e.cause?.code || '';
  if (m.startsWith('HTTP ')) {
    const s = m.slice(5);
    if (s === '403' || s === '503') return `HTTP ${s}：被网站反爬机制拦截（可在「高级」中粘贴浏览器 Cookie 后重试）`;
    if (s === '429') return 'HTTP 429：请求过于频繁被限流（请稍后重试）';
    if (s === '404') return 'HTTP 404：页面不存在（请检查链接）';
    return `HTTP ${s}：网站拒绝了请求`;
  }
  if (m === 'timeout' || code === 'ETIMEDOUT') return '连接超时（直连与代理均超时，网站可能只对部分地区开放）';
  if (code === 'ENOTFOUND') return '域名无法解析（请检查链接是否完整）';
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET') return '连接被拒绝/中断（网站可能屏蔽了非常规访问）';
  if (code === 'CERT_HAS_EXPIRED' || code.includes('CERT') || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') return '网站证书异常';
  return m;
}

// 生成第 n 页的地址
function pageUrl(baseUrl, n) {
  const u = new URL(baseUrl);
  if (n === 1) return u.href;
  // A 类型：user.htm → user-N.htm（保留 query，如 ?author=xxx，中文作者名保持编码）
  const m = u.pathname.match(/^(.*\/)?user(?:-\d+)?\.htm$/i);
  if (m) {
    u.pathname = (m[1] || '/') + 'user-' + n + '.htm';
    return u.href;
  }
  // B 类型 / 通用：?page=N
  u.searchParams.set('page', String(n));
  return u.href;
}

// 完整模拟 Chrome 浏览器请求头（缺这些头容易被反爬规则直接拒绝）
function browserHeaders(pageUrlStr, cookie) {
  const origin = new URL(pageUrlStr).origin;
  const h = {
    'User-Agent': UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Upgrade-Insecure-Requests': '1',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-User': '?1',
    'sec-ch-ua': '"Chromium";v="126", "Google Chrome";v="126", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'Referer': origin + '/',
  };
  if (cookie) h['Cookie'] = cookie;
  return h;
}

// ---- 系统代理探测（Windows 注册表；浏览器走系统代理所以“浏览器能开、程序超时”很常见）----
let sysProxy; // undefined=未探测，null=无，否则为 'http://host:port'
function detectSystemProxy() {
  if (sysProxy !== undefined) return sysProxy;
  sysProxy = null;
  if (process.platform === 'win32') {
    try {
      const out = execSync('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable',
        { encoding: 'utf8', timeout: 3000, windowsHide: true });
      if (/0x1/.test(out)) {
        const s = execSync('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer',
          { encoding: 'utf8', timeout: 3000, windowsHide: true });
        const m = s.match(/ProxyServer\s+REG_SZ\s+(\S+)/);
        if (m) {
          let server = m[1];
          // 形如 http=127.0.0.1:7890;https=127.0.0.1:7890 的分协议配置，取 http 项
          if (server.includes('=')) {
            const mm = server.match(/(?:^|;)https?=([^;]+)/);
            if (mm) server = mm[1];
          }
          if (!/^https?:\/\//.test(server)) server = 'http://' + server;
          sysProxy = server;
        }
      }
    } catch { /* 读不到就当没有 */ }
  }
  if (sysProxy) console.log('[提取] 检测到系统代理：', sysProxy);
  return sysProxy;
}

// ---- 原始 HTTP 请求（绕开 undici fetch：fetch 对 IPv6 黑洞没有快速回退，容易整页超时）----
function rawRequest(targetUrl, { headers, family, proxy, timeout }) {
  return new Promise((resolve, reject) => {
    const t = new URL(targetUrl);
    const isTls = t.protocol === 'https:';
    const mod = isTls ? https : http;
    const opts = { headers, timeout, agent: false };
    if (proxy) {
      const p = new URL(proxy);
      opts.createConnection = (o, cb) => {
        const sock = net.connect(Number(p.port) || 80, p.hostname, () => {
          if (!isTls) return cb(null, sock); // 明文 http：直接连代理，下面 path 发完整 URL
          // https：先发 CONNECT 建隧道，再在隧道上起 TLS
          const onData = d => {
            sock.off('data', onData);
            if (/^HTTP\/\d(?:\.\d)? 200/.test(d.toString('latin1'))) {
              const ts = tls.connect({ socket: sock, servername: t.hostname }, () => cb(null, ts));
              ts.on('error', cb);
            } else {
              cb(new Error('代理隧道建立失败'));
            }
          };
          sock.on('data', onData);
          sock.write(`CONNECT ${t.hostname}:${t.port || 443} HTTP/1.1\r\nHost: ${t.hostname}:${t.port || 443}\r\n\r\n`);
        });
        sock.on('error', cb);
        sock.setTimeout(timeout, () => { sock.destroy(); cb(new Error('timeout')); });
      };
      if (!isTls) opts.path = targetUrl;
    } else if (family) {
      opts.family = family;
    }
    const req = mod.request(targetUrl, opts, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

// 单页抓取：跟随重定向（≤5 次），每种传输方式依次兜底：
//   手动指定代理 → 系统代理（如检测到）→ 强制 IPv4 → 强制 IPv6 → 系统默认
// “浏览器秒开但程序超时”几乎都是 IPv6 黑洞或浏览器走了系统代理导致的，两条路都覆盖。
async function fetchHtml(url, cookie, manualProxy) {
  const attempts = [];
  const sys = detectSystemProxy();
  if (manualProxy && manualProxy !== sys) attempts.push({ proxy: manualProxy });
  if (sys) attempts.push({ proxy: sys });
  attempts.push({ family: 4 }, { family: 6 }, {});
  let lastErr = null;
  for (const a of attempts) {
    try {
      let cur = url;
      for (let hops = 0; hops <= 5; hops++) {
        const r = await rawRequest(cur, { headers: browserHeaders(cur, cookie), timeout: ATTEMPT_TIMEOUT_MS, ...a });
        if (r.status >= 300 && r.status < 400 && r.headers.location) {
          cur = new URL(r.headers.location, cur).href;
          continue;
        }
        if (r.status < 200 || r.status >= 300) throw new Error('HTTP ' + r.status);
        // 链接本身都是 ASCII，href 提取不受正文编码影响，直接 utf8 解码即可
        return r.body.toString('utf8');
      }
      throw new Error('重定向次数过多');
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('抓取失败');
}

function extractLinks(html, pageUrlStr) {
  const found = new Set();
  for (const re of LINK_RULES) {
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

async function runLegacy(sess, cookie, proxy) {
  const seen = new Set();
  let emptyStreak = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (sess.stopRequested) { sess.status = 'stopped'; break; }
    const url = pageUrl(sess.url, page);
    let html;
    try {
      html = await fetchHtml(url, cookie, proxy);
    } catch (e) {
      const reason = friendlyError(e);
      sess.lastError = reason;
      sess.log.push(`第 ${page} 页抓取失败：${reason}`);
      emptyStreak++;
      if (emptyStreak >= 2) {
        sess.status = sess.links.length ? 'done' : 'error';
        sess.error = sess.links.length ? '' : reason;
        break;
      }
      continue;
    }
    sess.pages = page;
    const all = extractLinks(html, url);
    const fresh = all.filter(l => !seen.has(l));
    if (!fresh.length) {
      emptyStreak++;
      sess.log.push(`第 ${page} 页无新链接（页面共 ${all.length} 个）`);
      if (emptyStreak >= 2) { sess.status = 'done'; break; }
    } else {
      emptyStreak = 0;
      for (const l of fresh) { seen.add(l); sess.links.push(l); }
      sess.log.push(`第 ${page} 页：新增 ${fresh.length} 个链接`);
    }
    if (sess.status !== 'running') break;
    await sleep(pageDelay());
  }
  if (sess.status === 'running') sess.status = 'done';
  sess.finished_at = Date.now();
}

module.exports = { runLegacy, pageUrl, extractLinks, friendlyError };
