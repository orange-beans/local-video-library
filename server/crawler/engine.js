'use strict';

/**
 * 通用爬取引擎（真实浏览器版），移植自 up-crawler 工具。
 *
 * 翻页终止（三重保护）：
 *   1. buildPageUrl 返回 null
 *   2. 连续 N 页（默认 2）无新增视频链接或抓取失败
 *   3. pageNum 超过 maxPages
 * 整个抓取过程共用一个浏览器上下文，Cloudflare 通过后的 cf_clearance
 * cookie 可在后续分页复用，避免每页都重新挑战。
 *
 * 与原版工具的差异：全部参数化（供 Web 服务端调用），并通过回调实时上报进度：
 *   opts.delayMs        每页间隔（毫秒）
 *   opts.maxPages       翻页上限（默认 100）
 *   opts.maxEmptyStreak 连续无新增/失败页数上限（默认 2）
 *   opts.proxy          ''=跟随系统代理，'none'/'-'=直连，否则 http://host:port
 *   opts.headless       是否无头（默认 false，有头更稳）
 *   opts.cookie         整串 Cookie（携带登录身份）
 *   opts.shouldStop()   返回 true 时尽快停止（用户点了「停止提取」）
 *   opts.onLog(msg)     过程日志（面向用户的一行式中文）
 *   opts.onPage(n, added, total)  每页完成后的进度回调
 *   opts.onBrowser(browser)       暴露 browser 实例，便于停止时立即关闭
 */
const { launch, applyCookie, fetchHtml } = require('./browser');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function crawl(startUrl, site, opts = {}) {
  const delayMs        = opts.delayMs        ?? 800;
  const maxPages       = opts.maxPages       ?? 100;
  const maxEmptyStreak = opts.maxEmptyStreak ?? 2;
  const shouldStop     = opts.shouldStop     || (() => false);
  const onLog          = opts.onLog          || (() => {});
  const onPage         = opts.onPage         || (() => {});

  const all = new Set();
  let emptyStreak = 0;
  let lastError = '';
  let stopped = false;

  const { browser, context } = await launch({ proxy: opts.proxy, headless: opts.headless });
  if (opts.onBrowser) opts.onBrowser(browser);
  try {
    if (opts.cookie) {
      const n = await applyCookie(context, opts.cookie, startUrl);
      if (n) onLog(`已携带 ${n} 个 Cookie（登录身份）`);
    }
    for (let page = 1; page <= maxPages; page++) {
      if (shouldStop()) { stopped = true; break; }
      const pageUrl = site.buildPageUrl(startUrl, page);
      if (!pageUrl) {
        onLog(`第 ${page} 页地址无法构造，停止翻页`);
        break;
      }

      const r = await fetchHtml(context, pageUrl);
      if (shouldStop()) { stopped = true; break; }

      if (r.html === null) {
        lastError = r.error || '页面加载失败';
        onLog(`第 ${page} 页抓取失败：${lastError}`);
        emptyStreak++;
        if (emptyStreak >= maxEmptyStreak) break;
        await sleep(delayMs);
        continue;
      }
      if (r.challenged) onLog(`第 ${page} 页：人机挑战等待超时，按当前页面内容解析`);
      if (r.status === 403 || r.status === 503) {
        lastError = `HTTP ${r.status}：被网站反爬机制拦截（可在「高级」中粘贴浏览器 Cookie 后重试）`;
        onLog(`第 ${page} 页抓取失败：${lastError}`);
        emptyStreak++;
        if (emptyStreak >= maxEmptyStreak) break;
        await sleep(delayMs);
        continue;
      }
      if (r.status === 429) {
        lastError = 'HTTP 429：请求过于频繁被限流（请稍后重试，或调大翻页间隔）';
        onLog(`第 ${page} 页抓取失败：${lastError}`);
        emptyStreak++;
        if (emptyStreak >= maxEmptyStreak) break;
        await sleep(delayMs);
        continue;
      }

      const links = site.extractVideos(r.html, pageUrl);
      const fresh = [];
      for (const l of links) if (!all.has(l)) { all.add(l); fresh.push(l); }
      const added = fresh.length;
      if (opts.onLinks && fresh.length) opts.onLinks(fresh);
      onPage(page, added, all.size);

      if (added === 0) {
        emptyStreak++;
        onLog(`第 ${page} 页无新链接（页面共 ${links.length} 个）`);
        if (emptyStreak >= maxEmptyStreak) {
          onLog(`连续 ${maxEmptyStreak} 页无新链接，自动停止`);
          break;
        }
      } else {
        emptyStreak = 0;
        onLog(`第 ${page} 页：新增 ${added} 个链接`);
      }

      if (page < maxPages) await sleep(delayMs);
    }
  } finally {
    await browser.close().catch(() => {});
  }

  return { links: [...all], stopped, lastError };
}

module.exports = { crawl };
