/**
 * 浏览器抓取层：用真实 Chrome/Edge 打开页面，绕过 DNS 污染 / 直连阻断与 Cloudflare 挑战。
 * 移植自独立的 up-crawler 工具（实测稳定），改为完全参数化（不再依赖 process.env）。
 *
 * 关键点：
 *  - 浏览器必须能访问目标站点（默认跟随系统代理，可在下载页设置里指定代理）
 *  - 默认有头模式（弹出浏览器窗口）：实测无头模式过不了部分站点的 Cloudflare 挑战；
 *    第一次通过挑战后 cf_clearance cookie 会在同一浏览器上下文中复用，后续分页无需重复挑战
 */
const fs = require('fs');

// Cloudflare "Just a moment..." 等挑战页的标题特征
const CHALLENGE_RE =
  /just a moment|attention required|请稍候|verifying you are|checking your browser/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let chromium = null;
let playwrightErr = null;
function loadPlaywright() {
  if (chromium || playwrightErr) return chromium;
  try {
    chromium = require('playwright-core').chromium;
  } catch (e) {
    playwrightErr = e;
  }
  return chromium;
}

/** playwright-core 是否可用（不可用时上层回退到直接 HTTP 请求模式） */
function available() {
  return !!loadPlaywright();
}

// Linux 下常见的系统浏览器路径（Windows 走 channel: chrome/msedge 自动发现）
const LINUX_BROWSERS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/microsoft-edge',
];

/**
 * 启动浏览器 + 上下文。优先复用系统 Chrome，其次 Edge，再次常见路径。
 * opts: { proxy, headless }
 *   proxy: ''/undefined = 跟随系统代理（浏览器不开代理参数时的默认行为）；
 *          '-'/'none' = 强制直连；否则为 http://host:port
 */
async function launch(opts = {}) {
  const pw = loadPlaywright();
  if (!pw) throw new Error('playwright-core 未安装：请在 server 目录运行 npm install');

  const proxyRaw = opts.proxy == null ? '' : String(opts.proxy).trim();
  const direct = proxyRaw === '-' || /^none$/i.test(proxyRaw);
  const proxy = proxyRaw && !direct ? proxyRaw : null;
  const headless = !!opts.headless;

  const args = ['--disable-blink-features=AutomationControlled'];
  // Linux 上以 root 运行（如部分 NAS/容器）必须加 --no-sandbox，否则浏览器起不来
  if (process.platform === 'linux' && process.getuid && process.getuid() === 0) {
    args.push('--no-sandbox');
  }
  const baseOpts = {
    headless,
    // 不指定 proxy 参数时 Chromium 自动跟随操作系统代理
    proxy: direct ? { server: 'direct://' } : proxy ? { server: proxy } : undefined,
    args,
  };

  const attempts = [{ channel: 'chrome' }, { channel: 'msedge' }];
  const envPath = process.env.EXTRACT_BROWSER_PATH || process.env.CHROME_PATH || '';
  if (envPath && fs.existsSync(envPath)) attempts.push({ executablePath: envPath });
  if (process.platform !== 'win32') {
    for (const p of LINUX_BROWSERS) {
      if (fs.existsSync(p)) attempts.push({ executablePath: p });
    }
  }
  attempts.push({}); // playwright 自带路径（playwright-core 默认不下载，多半会失败，兜底用）

  let browser = null;
  let lastErr = null;
  for (const a of attempts) {
    try {
      browser = await pw.launch({ ...baseOpts, ...a });
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!browser) {
    throw new Error(
      '未能启动浏览器（需要本机安装 Chrome 或 Edge）：' + (lastErr ? lastErr.message : '未知错误')
    );
  }

  // 不覆盖 User-Agent：直接用真实浏览器的 UA，指纹更自然
  const context = await browser.newContext({
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    viewport: { width: 1366, height: 900 },
  });

  // 抹掉 navigator.webdriver，降低被识别为自动化的概率
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });

  return { browser, context };
}

/** 把 "k1=v1; k2=v2" 形式的 Cookie 串写入浏览器上下文（携带登录身份） */
async function applyCookie(context, cookieStr, url) {
  const raw = String(cookieStr || '').trim();
  if (!raw) return 0;
  let u;
  try { u = new URL(url); } catch { return 0; }
  const cookies = [];
  for (const pair of raw.split(';')) {
    const i = pair.indexOf('=');
    if (i <= 0) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (!name) continue;
    cookies.push({ name, value, domain: u.hostname, path: '/' });
  }
  if (cookies.length) await context.addCookies(cookies);
  return cookies.length;
}

// 轮询等待 Cloudflare 挑战自行通过（标题不再是挑战页即视为通过）
async function passChallenge(page, budgetMs) {
  const deadline = Date.now() + Math.min(budgetMs, 30000);
  while (Date.now() < deadline) {
    let title = '';
    try {
      title = await page.title();
    } catch {
      // 页面正在跳转，忽略后重试
    }
    if (!CHALLENGE_RE.test(title)) return true;
    await sleep(1000);
  }
  return false;
}

/**
 * 用浏览器打开 URL，返回渲染后的 HTML。
 * 返回 { html, status, challenged }；抓取失败返回 { html: null, error }
 */
async function fetchHtml(context, url, timeoutMs = 45000) {
  const page = await context.newPage();
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    const challenged = !(await passChallenge(page, timeoutMs));
    const status = res ? res.status() : 0;
    return { html: await page.content(), status, challenged };
  } catch (err) {
    return { html: null, error: err.message || String(err) };
  } finally {
    await page.close().catch(() => {});
  }
}

module.exports = { available, launch, applyCookie, fetchHtml };
