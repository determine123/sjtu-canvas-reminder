# -*- coding: utf-8 -*-
"""把 使用教程.md 构建为单文件交互式网页 index.html。"""
from pathlib import Path
import re
import html

import markdown

BASE = Path(__file__).resolve().parent
SOURCE = BASE / "使用教程.md"
OUTPUT = BASE / "guide" / "index.html"

md = markdown.Markdown(
    extensions=["extra", "fenced_code", "tables", "toc", "sane_lists", "attr_list"],
    extension_configs={"toc": {"permalink": False, "slugify": lambda value, sep: re.sub(r"[^\w\u4e00-\u9fff]+", "-", value).strip("-").lower()}},
)
body = md.convert(SOURCE.read_text(encoding="utf-8"))

# 第一个 h1 放到 hero 区域，正文里不再重复
first_h1 = re.search(r"<h1[^>]*>(.*?)</h1>", body, flags=re.S)
if first_h1:
    body = body[: first_h1.start()] + body[first_h1.end() :]

# 构造侧边导航：只取 h2 / h3
nav_items = []
for match in re.finditer(r'<h([23]) id="([^"]+)">(.*?)</h\1>', body, flags=re.S):
    level, anchor, raw = match.groups()
    text = html.unescape(re.sub(r"<[^>]+>", "", raw)).strip()
    nav_items.append((int(level), anchor, text))

nav_html = "\n".join(
    f'<a class="nav-link level-{level}" href="#{anchor}" data-target="{anchor}">{html.escape(text)}</a>'
    for level, anchor, text in nav_items
)
h2_anchors = [anchor for level, anchor, _ in nav_items if level == 2]
first_anchor = h2_anchors[0] if h2_anchors else ""
last_anchor = h2_anchors[-1] if h2_anchors else ""

TEMPLATE = r"""<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="SJTU Canvas 签到提醒 v2.10.0 全面中文教程：安装、扫码、直播追帧、语音字幕、自动签到、Canvas 表格监控、课前提醒、手机推送与开发维护。">
<title>SJTU Canvas 签到提醒 · 全面使用教程</title>
<style>
  :root {
    --bg: #f6f7fb;
    --bg-soft: #eef0f7;
    --surface: #ffffff;
    --surface-2: #f9fafd;
    --text: #242936;
    --text-soft: #5f6779;
    --text-faint: #8a91a3;
    --border: #e2e5ee;
    --accent: #635bff;
    --accent-soft: #eeecff;
    --accent-text: #4a42d6;
    --green: #1a8f68;
    --green-soft: #e7f7f0;
    --amber: #a86a10;
    --amber-soft: #fff5e3;
    --code-bg: #111827;
    --code-text: #e5e7eb;
    --shadow: 0 10px 32px rgba(31, 38, 76, 0.07);
    --sidebar-w: 288px;
    --radius: 14px;
  }
  html[data-theme="dark"] {
    --bg: #0d1119;
    --bg-soft: #131926;
    --surface: #151b27;
    --surface-2: #1a2130;
    --text: #e7eaf2;
    --text-soft: #aab3c5;
    --text-faint: #7d879b;
    --border: #2a3242;
    --accent: #a99dff;
    --accent-soft: #26234a;
    --accent-text: #c3baff;
    --green: #63d5a8;
    --green-soft: #17342b;
    --amber: #f0c274;
    --amber-soft: #3a2c18;
    --code-bg: #0a0f18;
    --code-text: #dbe3f0;
    --shadow: 0 12px 36px rgba(0, 0, 0, 0.28);
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; scroll-padding-top: 90px; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 15px;
    line-height: 1.75;
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--accent-text); text-decoration: none; }
  a:hover { text-decoration: underline; }
  button, input { font: inherit; }

  .progress { position: fixed; inset: 0 auto auto 0; height: 3px; width: 0; background: linear-gradient(90deg, var(--accent), #29b6a8); z-index: 120; transition: width .1s linear; }

  .topbar {
    position: sticky; top: 0; z-index: 90;
    height: 64px; display: flex; align-items: center; gap: 16px;
    padding: 0 26px; background: color-mix(in srgb, var(--surface) 92%, transparent);
    backdrop-filter: blur(14px); border-bottom: 1px solid var(--border);
  }
  .brand { display: flex; align-items: center; gap: 11px; min-width: 0; }
  .brand-mark { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; background: var(--accent-soft); color: var(--accent-text); flex: none; }
  .brand-mark svg { width: 21px; height: 21px; }
  .brand-name { font-weight: 750; letter-spacing: -0.02em; font-size: 16px; white-space: nowrap; }
  .brand-sub { color: var(--text-faint); font-size: 12px; white-space: nowrap; }
  .top-spacer { flex: 1; }
  .top-links { display: flex; align-items: center; gap: 8px; }
  .chip {
    display: inline-flex; align-items: center; gap: 6px; padding: 6px 11px;
    border-radius: 999px; border: 1px solid var(--border); background: var(--surface-2);
    color: var(--text-soft); font-size: 12px; line-height: 1.3; white-space: nowrap;
  }
  .chip:hover { border-color: var(--accent); color: var(--accent-text); text-decoration: none; }
  .chip-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--green); }
  .icon-btn {
    width: 36px; height: 36px; border-radius: 10px; border: 1px solid var(--border);
    background: var(--surface-2); color: var(--text-soft); cursor: pointer;
    display: grid; place-items: center; transition: .18s ease;
  }
  .icon-btn:hover { color: var(--accent-text); border-color: var(--accent); }
  .icon-btn svg { width: 17px; height: 17px; }
  .menu-btn { display: none; }

  .layout { display: grid; grid-template-columns: var(--sidebar-w) minmax(0, 1fr); max-width: 1480px; margin: 0 auto; }
  .sidebar {
    position: sticky; top: 64px; height: calc(100vh - 64px); overflow-y: auto;
    padding: 22px 16px 40px 24px; border-right: 1px solid var(--border);
    background: var(--surface); scrollbar-width: thin;
  }
  .search-wrap { position: relative; margin-bottom: 16px; }
  .search-wrap svg { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); width: 15px; height: 15px; color: var(--text-faint); }
  #search {
    width: 100%; padding: 9px 12px 9px 34px; border-radius: 10px;
    border: 1px solid var(--border); background: var(--surface-2); color: var(--text); outline: none; font-size: 13px;
  }
  #search:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
  .kbd-hint { position: absolute; right: 9px; top: 50%; transform: translateY(-50%); font-size: 10px; color: var(--text-faint); border: 1px solid var(--border); border-radius: 5px; padding: 1px 4px; }
  .nav-title { font-size: 11px; text-transform: uppercase; letter-spacing: .12em; color: var(--text-faint); margin: 0 0 8px 8px; font-weight: 700; }
  .nav-link {
    display: block; padding: 6px 10px; margin: 1px 0; border-radius: 8px;
    color: var(--text-soft); font-size: 13px; line-height: 1.5;
    border-left: 2px solid transparent; transition: .15s ease;
  }
  .nav-link.level-2 { font-weight: 650; margin-top: 8px; }
  .nav-link.level-3 { padding-left: 24px; font-size: 12.5px; }
  .nav-link:hover { background: var(--surface-2); color: var(--text); text-decoration: none; }
  .nav-link.active { background: var(--accent-soft); color: var(--accent-text); border-left-color: var(--accent); }
  .nav-empty { display: none; padding: 10px; color: var(--text-faint); font-size: 13px; }

  .main { min-width: 0; padding: 0 44px 100px; }
  .hero { padding: 54px 0 30px; border-bottom: 1px solid var(--border); margin-bottom: 30px; }
  .eyebrow { display: inline-flex; align-items: center; gap: 8px; color: var(--accent-text); background: var(--accent-soft); border-radius: 999px; padding: 5px 12px; font-size: 12px; font-weight: 650; }
  .hero h1 { font-size: clamp(28px, 4.2vw, 43px); line-height: 1.2; letter-spacing: -0.035em; margin: 18px 0 12px; }
  .hero p { color: var(--text-soft); max-width: 760px; margin: 0 0 22px; font-size: 15px; }
  .hero-actions { display: flex; flex-wrap: wrap; gap: 10px; }
  .btn {
    display: inline-flex; align-items: center; gap: 8px; padding: 9px 15px; border-radius: 10px;
    border: 1px solid var(--border); background: var(--surface); color: var(--text); font-size: 13px; font-weight: 600;
  }
  .btn:hover { border-color: var(--accent); color: var(--accent-text); text-decoration: none; }
  .btn.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
  html[data-theme="dark"] .btn.primary { color: #171329; }
  .btn.primary:hover { opacity: .9; color: #fff; }
  html[data-theme="dark"] .btn.primary:hover { color: #171329; }

  .article { max-width: 940px; }
  .article h2 {
    font-size: 24px; line-height: 1.35; letter-spacing: -0.02em;
    margin: 52px 0 16px; padding: 0 0 10px; border-bottom: 1px solid var(--border);
  }
  .article h3 { font-size: 18px; margin: 30px 0 10px; letter-spacing: -0.01em; }
  .article h4 { font-size: 15px; margin: 22px 0 8px; }
  .article p { margin: 10px 0; }
  .article ul, .article ol { padding-left: 24px; margin: 10px 0; }
  .article li { margin: 4px 0; }
  .article strong { font-weight: 700; }
  .article hr { border: 0; border-top: 1px solid var(--border); margin: 38px 0; }

  .article blockquote {
    margin: 18px 0; padding: 13px 18px; border-left: 3px solid var(--accent);
    background: var(--accent-soft); border-radius: 0 10px 10px 0; color: var(--text-soft);
  }
  .article blockquote p { margin: 4px 0; }

  .code-block { position: relative; margin: 16px 0 20px; }
  .code-head {
    display: flex; align-items: center; justify-content: space-between;
    padding: 7px 12px; border-radius: 10px 10px 0 0; background: #1e293b; color: #94a3b8;
    font-size: 11px; letter-spacing: .06em; text-transform: uppercase;
  }
  .copy-btn {
    border: 1px solid #475569; background: #334155; color: #e2e8f0; border-radius: 6px;
    padding: 3px 9px; font-size: 11px; cursor: pointer; text-transform: none; letter-spacing: 0;
  }
  .copy-btn:hover { background: #475569; }
  .article pre {
    margin: 0; padding: 16px 18px; overflow-x: auto; border-radius: 0 0 10px 10px;
    background: var(--code-bg); color: var(--code-text); font-size: 12.5px; line-height: 1.7;
    tab-size: 2; scrollbar-width: thin;
  }
  .article pre code { background: none; padding: 0; font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace; }
  .article :not(pre) > code {
    background: var(--surface-2); border: 1px solid var(--border); border-radius: 5px;
    padding: 1px 5px; font-size: .9em; color: var(--accent-text);
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  }

  .table-wrap { overflow-x: auto; margin: 18px 0 22px; border: 1px solid var(--border); border-radius: 10px; }
  .article table { width: 100%; border-collapse: collapse; font-size: 13px; min-width: 480px; }
  .article th, .article td { padding: 9px 13px; text-align: left; border-bottom: 1px solid var(--border); vertical-align: top; }
  .article th { background: var(--surface-2); font-weight: 700; color: var(--text); white-space: nowrap; }
  .article tr:last-child td { border-bottom: 0; }
  .article tbody tr:hover { background: var(--surface-2); }

  .anchor { opacity: 0; margin-left: 9px; font-size: .7em; color: var(--text-faint); }
  h2:hover .anchor, h3:hover .anchor { opacity: 1; }

  .footer { margin-top: 60px; padding-top: 22px; border-top: 1px solid var(--border); color: var(--text-faint); font-size: 12px; display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; }

  .back-top { position: fixed; right: 24px; bottom: 24px; z-index: 80; opacity: 0; pointer-events: none; transition: .2s ease; }
  .back-top.show { opacity: 1; pointer-events: auto; }
  .back-top button { width: 42px; height: 42px; border-radius: 50%; border: 1px solid var(--border); background: var(--surface); color: var(--text-soft); cursor: pointer; box-shadow: var(--shadow); }
  .back-top button:hover { color: var(--accent-text); border-color: var(--accent); }

  .backdrop { display: none; }

  @media (max-width: 1050px) {
    .layout { grid-template-columns: 1fr; }
    .menu-btn { display: grid; }
    .sidebar {
      position: fixed; z-index: 100; top: 64px; left: 0; width: min(320px, 86vw);
      transform: translateX(-105%); transition: transform .22s ease; box-shadow: var(--shadow);
    }
    body.nav-open .sidebar { transform: translateX(0); }
    body.nav-open .backdrop { display: block; position: fixed; inset: 64px 0 0; background: rgba(8, 12, 22, .45); z-index: 95; }
    .main { padding: 0 26px 80px; }
  }
  @media (max-width: 640px) {
    .topbar { padding: 0 14px; gap: 8px; height: 58px; }
    .brand-sub, .top-links .chip { display: none; }
    .sidebar { top: 58px; height: calc(100vh - 58px); }
    body.nav-open .backdrop { inset: 58px 0 0; }
    .main { padding: 0 18px 70px; }
    .hero { padding: 34px 0 22px; }
    .article h2 { font-size: 21px; margin-top: 40px; }
    .article pre { font-size: 12px; padding: 13px; }
  }
  @media print {
    .topbar, .sidebar, .back-top, .progress, .backdrop, .copy-btn, .code-head { display: none !important; }
    .layout { display: block; }
    .main { padding: 0; }
    body { background: #fff; color: #000; }
    .article pre { background: #f4f4f4; color: #000; white-space: pre-wrap; }
  }
</style>
</head>
<body>
<div class="progress" id="progress"></div>
<header class="topbar">
  <button class="icon-btn menu-btn" id="menuBtn" aria-label="打开目录">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
  </button>
  <div class="brand">
    <div class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/>
        <path d="M14 17.5l2 2 4-4"/>
      </svg>
    </div>
    <div>
      <div class="brand-name">SJTU 签到提醒 · 使用教程</div>
      <div class="brand-sub">从第一次扫码到开发维护的交互式指南</div>
    </div>
  </div>
  <div class="top-spacer"></div>
  <div class="top-links">
    <a class="chip" href="../index.html">官网首页 ↗</a>
    <a class="chip" href="https://github.com/determine123/sjtu-canvas-reminder" target="_blank" rel="noopener">源码仓库 ↗</a>
    <a class="chip" href="https://github.com/determine123/sjtu-canvas-reminder/blob/main/README.md" target="_blank" rel="noopener"><span class="chip-dot"></span>v2.10.0 · README ↗</a>
    <button class="icon-btn" id="themeBtn" aria-label="切换明暗主题" title="切换明暗主题">
      <svg id="themeIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"/></svg>
    </button>
  </div>
</header>

<div class="backdrop" id="backdrop"></div>
<div class="layout">
  <aside class="sidebar" id="sidebar">
    <div class="search-wrap">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input id="search" type="search" placeholder="搜索章节…" autocomplete="off" aria-label="搜索章节">
      <span class="kbd-hint">⌘K</span>
    </div>
    <p class="nav-title">目录</p>
    <nav id="nav">__NAV__</nav>
    <p class="nav-empty" id="navEmpty">没有匹配的章节</p>
  </aside>

  <main class="main">
    <section class="hero" id="top">
      <span class="eyebrow">SJTU CANVAS REMINDER 2.10.0 · 中文完整指南</span>
      <h1>SJTU Canvas 签到提醒 · 全面使用教程</h1>
      <p>一份从第一次扫码到工程维护的实战手册：掌握屏幕扫描、直播追帧、语音字幕触发、自动签到判定、Canvas 表格监控、课前提醒与手机推送，并理解隐私边界和问题排查方法。</p>
      <div class="hero-actions">
        <a class="btn primary" href="#__FIRST__">开始阅读 ↓</a>
        <a class="btn" href="#__LAST__">速查与路线</a>
        <a class="btn" href="https://github.com/determine123/sjtu-canvas-reminder" target="_blank" rel="noopener">源码仓库 ↗</a>
      </div>
    </section>

    <article class="article" id="article">__CONTENT__

      <div class="footer">
        <span>根据 determine123/sjtu-canvas-reminder v2.10.0 源码与 README 整理 · 2026-12-08</span>
        <a href="#top">回到顶部 ↑</a>
      </div>
    </article>
  </main>
</div>

<div class="back-top" id="backTop"><button aria-label="回到顶部">↑</button></div>

<script>
(function () {
  const root = document.documentElement;
  const body = document.body;

  // 主题
  const saved = localStorage.getItem('sjtu-reminder-guide-theme');
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = saved || (prefersDark ? 'dark' : 'light');
  const themeBtn = document.getElementById('themeBtn');
  const themeIcon = document.getElementById('themeIcon');
  function syncThemeIcon() {
    themeIcon.innerHTML = root.dataset.theme === 'dark'
      ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'
      : '<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z"/>';
  }
  syncThemeIcon();
  themeBtn.addEventListener('click', function () {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('sjtu-reminder-guide-theme', root.dataset.theme);
    syncThemeIcon();
  });

  // 代码复制
  document.querySelectorAll('#article pre').forEach(function (pre) {
    const wrap = document.createElement('div');
    wrap.className = 'code-block';
    const head = document.createElement('div');
    head.className = 'code-head';
    const code = pre.querySelector('code');
    const lang = code && code.className ? code.className.replace('language-', '') : 'text';
    const label = document.createElement('span');
    label.textContent = lang;
    const btn = document.createElement('button');
    btn.className = 'copy-btn';
    btn.type = 'button';
    btn.textContent = '复制';
    btn.addEventListener('click', async function () {
      try {
        await navigator.clipboard.writeText(pre.innerText);
        btn.textContent = '已复制 ✓';
      } catch (e) {
        btn.textContent = '请手动选择';
      }
      setTimeout(function () { btn.textContent = '复制'; }, 1600);
    });
    head.appendChild(label);
    head.appendChild(btn);
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(head);
    wrap.appendChild(pre);
  });

  // 标题锚点
  document.querySelectorAll('#article h2[id], #article h3[id]').forEach(function (h) {
    const a = document.createElement('a');
    a.className = 'anchor';
    a.href = '#' + h.id;
    a.textContent = '¶';
    a.setAttribute('aria-label', '链接到本节');
    h.appendChild(a);
  });

  // 外链新窗口
  document.querySelectorAll('#article a[href^="http"]').forEach(function (a) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  });

  // 搜索过滤
  const search = document.getElementById('search');
  const links = Array.from(document.querySelectorAll('.nav-link'));
  const empty = document.getElementById('navEmpty');
  search.addEventListener('input', function () {
    const q = search.value.trim().toLowerCase();
    let shown = 0;
    links.forEach(function (link) {
      const hit = !q || link.textContent.toLowerCase().includes(q);
      link.style.display = hit ? '' : 'none';
      if (hit) shown++;
    });
    empty.style.display = shown ? 'none' : 'block';
  });
  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      search.focus();
      search.select();
    }
    if (e.key === 'Escape' && document.activeElement === search) {
      search.value = '';
      search.dispatchEvent(new Event('input'));
      search.blur();
    }
  });

  // 移动端菜单
  const menuBtn = document.getElementById('menuBtn');
  const backdrop = document.getElementById('backdrop');
  function closeNav() { body.classList.remove('nav-open'); }
  menuBtn.addEventListener('click', function () { body.classList.toggle('nav-open'); });
  backdrop.addEventListener('click', closeNav);

  // 滚动进度 / 回到顶部
  const progress = document.getElementById('progress');
  const backTop = document.getElementById('backTop');
  function onScroll() {
    const h = document.documentElement;
    const max = h.scrollHeight - h.clientHeight;
    progress.style.width = (max > 0 ? (h.scrollTop / max) * 100 : 0) + '%';
    backTop.classList.toggle('show', h.scrollTop > 600);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
  backTop.querySelector('button').addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // 目录高亮
  const navById = new Map(links.map(function (a) { return [a.dataset.target, a]; }));
  const headings = Array.from(document.querySelectorAll('#article h2[id], #article h3[id]'));
  const observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      links.forEach(function (a) { a.classList.remove('active'); });
      const active = navById.get(entry.target.id);
      if (active) {
        active.classList.add('active');
        active.scrollIntoView({ block: 'nearest' });
      }
    });
  }, { rootMargin: '-90px 0px -70% 0px', threshold: 0 });
  headings.forEach(function (h) { observer.observe(h); });
  links.forEach(function (a) { a.addEventListener('click', closeNav); });
})();
</script>
</body>
</html>
"""

OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text(
    TEMPLATE.replace("__NAV__", nav_html)
    .replace("__CONTENT__", body)
    .replace("__FIRST__", first_anchor)
    .replace("__LAST__", last_anchor),
    encoding="utf-8",
)
print(f"nav items: {len(nav_items)}")
print(f"output: {OUTPUT} ({OUTPUT.stat().st_size} bytes)")
