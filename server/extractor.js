// UP主页面视频链接批量提取（会话编排层）
// v2.10 起默认使用真实浏览器引擎（Playwright + 系统 Chrome/Edge），
// 可绕过 DNS 污染 / 直连阻断与 Cloudflare 人机挑战；
// 未安装 playwright-core 或本机无 Chrome/Edge 时自动回退到旧版 HTTP 引擎。
//
// 站点规则存于 extract_sites 表，可在下载页增删改（见 crawler/sites.js）。
// 提取设置存于 settings 表：ex_delay_ms（翻页间隔）、ex_proxy（默认代理）、ex_headless（无头模式）。

const browser = require('./crawler/browser');
const engine = require('./crawler/engine');
const sites = require('./crawler/sites');
const legacy = require('./crawler/legacy-http');
const { stmts } = require('./db');

const sessions = new Map();
let nextId = 1;

/* ---------- 提取设置（下载页可改，持久化到 settings 表） ---------- */
const DEFAULTS = { delay_ms: 800, proxy: '', headless: false };

function getSettings() {
  const d = +(stmts.getSetting.get('ex_delay_ms')?.value ?? DEFAULTS.delay_ms);
  return {
    delay_ms: Number.isFinite(d) && d >= 0 ? d : DEFAULTS.delay_ms,
    proxy: stmts.getSetting.get('ex_proxy')?.value ?? DEFAULTS.proxy,
    headless: stmts.getSetting.get('ex_headless')?.value === '1',
    browser: browser.available(),
  };
}

function saveSettings({ delay_ms, proxy, headless }) {
  if (delay_ms != null && delay_ms !== '') {
    const n = Number(delay_ms);
    if (!Number.isFinite(n) || n < 0 || n > 60000) throw new Error('翻页间隔必须是 0~60000 之间的数字（毫秒）');
    stmts.setSetting.run('ex_delay_ms', String(Math.round(n)));
  }
  if (proxy != null) {
    let p = String(proxy).trim();
    if (p && !/^(none|-)$/i.test(p) && !/^https?:\/\//i.test(p)) p = 'http://' + p;
    stmts.setSetting.run('ex_proxy', p);
  }
  if (headless != null) stmts.setSetting.run('ex_headless', headless ? '1' : '0');
}

/* ---------- 浏览器引擎运行 ---------- */
async function runBrowser(sess, site, { cookie, proxy }) {
  const gs = getSettings();
  const delayMs = site.delayMs > 0 ? site.delayMs : gs.delay_ms;
  const maxPages = site.maxPages > 0 ? site.maxPages : 100;
  // 代理优先级：本次任务「高级」里填的 > 下载页设置的默认 > 跟随系统代理
  const effProxy = proxy || gs.proxy || '';

  sess.log.push(`使用真实浏览器提取（${gs.headless ? '无头' : '有头'}模式${effProxy ? '，代理 ' + effProxy : '，跟随系统代理'}，每页间隔 ${delayMs}ms，规则「${site.name}」）`);

  const r = await engine.crawl(sess.url, site, {
    delayMs,
    maxPages,
    proxy: effProxy,
    headless: gs.headless,
    cookie,
    shouldStop: () => sess.stopRequested,
    onLog: msg => sess.log.push(msg),
    onBrowser: b => { sess._browser = b; },
    onLinks: fresh => { for (const l of fresh) sess.links.push(l); }, // 实时增量，前端轮询可见
    onPage: (page, added) => { sess.pages = page; },
  });

  // 结束时合并兜底（正常情况 onLinks 已同步，这里保证不丢）
  for (const l of r.links) if (!sess.links.includes(l)) sess.links.push(l);
  if (r.stopped) {
    sess.status = 'stopped';
  } else if (!r.links.length && r.lastError) {
    sess.status = 'error';
    sess.error = r.lastError;
  } else {
    sess.status = 'done';
  }
}

async function run(sess, cookie, proxy) {
  const rules = stmts.allExtractSites.all();
  const site = sites.resolveSite(sess.url, rules);
  if (!site) {
    sess.status = 'error';
    sess.error = '没有可用的站点规则（请在下载页「站点规则」中添加或恢复通用兜底规则）';
    return;
  }
  if (!browser.available()) {
    sess.log.push('未安装 playwright-core，回退到直接请求模式（可能被反爬拦截）');
    return legacy.runLegacy(sess, cookie, proxy);
  }
  try {
    await runBrowser(sess, site, { cookie, proxy });
  } catch (e) {
    const msg = e.message || String(e);
    // 浏览器不可用（没装 Chrome/Edge）时回退旧引擎；其它错误直接报错
    if (/未能启动浏览器|playwright-core 未安装/.test(msg)) {
      sess.log.push(msg + '，回退到直接请求模式');
      sess.status = 'running';
      await legacy.runLegacy(sess, cookie, proxy);
    } else {
      sess.status = sess.links.length ? 'done' : 'error';
      sess.error = sess.links.length ? '' : msg;
    }
  }
}

function start(url, cookie, proxy) {
  const id = nextId++;
  const sess = {
    id, url,
    author: sites.parseAuthor(url), // 供「加入下载队列」时按作者建子文件夹
    status: 'running', pages: 0, links: [], log: [], error: '',
    stopRequested: false, started_at: Date.now(), finished_at: 0, _browser: null,
  };
  sessions.set(id, sess);
  run(sess, cookie || '', proxy || '')
    .catch(e => { sess.status = 'error'; sess.error = e.message || String(e); })
    .finally(() => { sess.finished_at = Date.now(); sess._browser = null; });
  // 简单清理：完成 30 分钟后丢弃
  setTimeout(() => sessions.delete(id), 30 * 60 * 1000).unref?.();
  return sess;
}

function get(id) { return sessions.get(Number(id)); }

function stop(id) {
  const s = get(id);
  if (s && s.status === 'running') {
    s.stopRequested = true;
    // 立即关闭浏览器，让正在进行的页面加载尽快中断
    if (s._browser) s._browser.close().catch(() => {});
  }
  return s;
}

function remove(id) { return sessions.delete(Number(id)); }

module.exports = { start, get, stop, remove, getSettings, saveSettings };
