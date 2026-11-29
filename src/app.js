
/* ============================================================
   TeXFlow — live LaTeX typesetting in a single HTML file
   ============================================================ */
(function () {
  'use strict';

  /* ------------------------------------------------------------
     DOM helpers
     ------------------------------------------------------------ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  const els = {
    app: $('#app'),
    workspace: $('#workspace'),
    editorPane: $('#editorPane'),
    previewPane: $('#previewPane'),
    splitter: $('#splitter'),
    source: $('#source'),
    highlight: $('#highlightLayer'),
    editorShell: $('#editorShell'),
    editorBody: $('#editorBody'),
    currentLine: $('#currentLine'),
    positionLabel: $('#positionLabel'),
    charCount: $('#charCount'),
    pages: $('#pages'),
    pagesScroll: $('#pagesScroll'),
    previewStage: $('#previewStage'),
    emptyPreview: $('#emptyPreview'),
    liveDot: $('#liveDot'),
    compileLabel: $('#compileLabel'),
    statusText: $('#statusText'),
    compileResult: $('#compileResult'),
    pageCount: $('#pageCount'),
    compileTime: $('#compileTime'),
    issueCount: $('#issueCount'),
    logBtn: $('#logBtn'),
    logPopover: $('#logPopover'),
    logList: $('#logList'),
    logCount: $('#logCount'),
    logClose: $('#logClose'),
    zoomValue: $('#zoomValue'),
    fitBtn: $('#fitBtn'),
    fitPageBtn: $('#fitPageBtn'),
    prevPage: $('#prevPage'),
    nextPage: $('#nextPage'),
    pageInput: $('#pageInput'),
    pageTotal: $('#pageTotal'),
    recompileBtn: $('#recompileBtn'),
    downloadPdfBtn: $('#downloadPdfBtn'),
    fullscreenBtn: $('#fullscreenBtn'),
    themeBtn: $('#themeBtn'),
    themeIcon: $('#themeIcon'),
    templateSelect: $('#templateSelect'),
    fileInput: $('#fileInput'),
    toast: $('#toast'),
    toastText: $('#toastText')
  };

  /* ------------------------------------------------------------
     State
     ------------------------------------------------------------ */
  const state = {
    theme: 'light',
    zoom: 1,
    fit: true,
    fitMode: 'width',
    splitPct: 48,
    composing: false,
    compileToken: 0,
    compileTimer: 0,
    saveTimer: 0,
    refreshFrame: 0,
    pageScrollFrame: 0,
    toastTimer: 0,
    lineHeight: 23.76,
    activeLine: 0,
    lineEls: [],
    lineCount: 0,
    currentIssues: [],
    logOpen: false,
    lastResult: null,
    lastSource: '',
    currentPage: 1,
    pageCountValue: 0,
    emptyCardHTML: null
  };

  const STORAGE = {
    source: 'texflow.source.v1',
    theme: 'texflow.theme.v1',
    split: 'texflow.split.v1'
  };

  const A4_WIDTH_PX = (210 / 25.4) * 96; // 793.7px at 96dpi
  const A4_HEIGHT_PX = (297 / 25.4) * 96; // 1122.5px
  const TOC_TOKEN = '<!--TEXFLOW_TOC_SLOT-->';

  const templates = {};

  /* ------------------------------------------------------------
     Tiny utilities
     ------------------------------------------------------------ */
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function skipSpaces(src, i) {
    while (i < src.length && (src[i] === ' ' || src[i] === '\t' || src[i] === '\n' || src[i] === '\r')) i++;
    return i;
  }

  function readCommand(src, i) {
    if (src[i] !== '\\') return null;
    let j = i + 1;
    if (j >= src.length) return { name: '', star: false, end: j, start: i };
    if (/[A-Za-z@]/.test(src[j])) {
      const startName = j;
      while (j < src.length && /[A-Za-z@]/.test(src[j])) j++;
      let starred = false;
      if (src[j] === '*') { starred = true; j++; }
      return { name: src.slice(startName, starred ? j - 1 : j), star: starred, end: j, start: i };
    }
    // control symbol, e.g. \\, \%, \[
    return { name: src[j], star: false, end: j + 1, start: i };
  }

  function readGroup(src, i) {
    i = skipSpaces(src, i);
    if (src[i] !== '{') return null;
    let depth = 0;
    for (let j = i; j < src.length; j++) {
      const ch = src[j];
      if (ch === '\\') { j++; continue; }
      if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          return { content: src.slice(i + 1, j), start: i, end: j + 1, closed: true };
        }
      }
    }
    return { content: src.slice(i + 1), start: i, end: src.length, closed: false };
  }

  function readBracket(src, i) {
    i = skipSpaces(src, i);
    if (src[i] !== '[') return null;
    let depthBrace = 0;
    let depthBracket = 0;
    for (let j = i; j < src.length; j++) {
      const ch = src[j];
      if (ch === '\\') { j++; continue; }
      if (ch === '{') depthBrace++;
      else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
      else if (ch === '[') depthBracket++;
      else if (ch === ']') {
        depthBracket--;
        if (depthBracket === 0 && depthBrace === 0) {
          return { content: src.slice(i + 1, j), start: i, end: j + 1, closed: true };
        }
      }
    }
    return { content: src.slice(i + 1), start: i, end: src.length, closed: false };
  }

  function findCommandIndex(src, name, from = 0) {
    let i = from;
    while (i < src.length) {
      const idx = src.indexOf('\\' + name, i);
      if (idx === -1) return -1;
      const next = src[idx + name.length + 1];
      if (next && /[A-Za-z@]/.test(next)) {
        i = idx + name.length + 1;
        continue;
      }
      return idx;
    }
    return -1;
  }

  function getCommandArg(src, name) {
    const idx = findCommandIndex(src, name);
    if (idx === -1) return null;
    const cmd = readCommand(src, idx);
    let j = skipSpaces(src, cmd.end);
    if (src[j] === '[') {
      const opt = readBracket(src, j);
      if (opt) j = opt.end;
    }
    return readGroup(src, j);
  }

  function stripTexComments(src) {
    let out = '';
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\\') {
        out += src.slice(i, Math.min(i + 2, src.length));
        i += 2;
        continue;
      }
      if (ch === '%') {
        const nl = src.indexOf('\n', i);
        if (nl === -1) break;
        out += '\n';
        i = nl + 1;
        continue;
      }
      out += ch;
      i++;
    }
    return out;
  }

  function lineAt(ctx, index) {
    if (index == null || index < 0) return null;
    const end = clamp(index, 0, ctx.src.length);
    let line = 1;
    for (let i = 0; i < end; i++) if (ctx.src[i] === '\n') line++;
    return line;
  }

  function warn(ctx, message, index = null) {
    if (!ctx) return;
    if (ctx.warnings.length >= 80) return;
    const line = index == null ? null : lineAt(ctx, (ctx.bodyOffset || 0) + index);
    const key = (line == null ? 'x' : line) + '|' + message;
    if (ctx.warnKeys.has(key)) return;
    ctx.warnKeys.add(key);
    ctx.warnings.push({ type: 'warning', message, line });
  }

  function warnOnce(ctx, key, message, index = null) {
    if (!ctx) return;
    if (ctx.warnKeys.has('once|' + key)) return;
    ctx.warnKeys.add('once|' + key);
    warn(ctx, message, index);
  }

  function splitTopLevel(src, separatorChar, options = {}) {
    const parts = [];
    let start = 0;
    let brace = 0;
    let env = 0;
    let inMath = false;
    let bracket = 0;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '\\') {
        const cmd = readCommand(src, i);
        if (!cmd) continue;
        if (cmd.name === 'begin') env++;
        else if (cmd.name === 'end') env = Math.max(0, env - 1);
        i = cmd.end - 1;
        continue;
      }
      if (ch === '%' && options.comments !== false) {
        const nl = src.indexOf('\n', i);
        if (nl === -1) break;
        i = nl;
        continue;
      }
      if (ch === '{') brace++;
      else if (ch === '}') brace = Math.max(0, brace - 1);
      else if (ch === '[') bracket++;
      else if (ch === ']') bracket = Math.max(0, bracket - 1);
      else if (ch === '$') inMath = !inMath;
      else if (ch === separatorChar && brace === 0 && env === 0 && bracket === 0 && !inMath) {
        parts.push(src.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(src.slice(start));
    return parts;
  }

  function splitTopLevelCommand(src, name) {
    const parts = [];
    let start = 0;
    let brace = 0;
    let env = 0;
    let inMath = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '\\') {
        const cmd = readCommand(src, i);
        if (!cmd) continue;
        if (cmd.name === 'begin') env++;
        else if (cmd.name === 'end') env = Math.max(0, env - 1);
        else if (cmd.name === name && brace === 0 && env === 0 && !inMath) {
          parts.push(src.slice(start, i));
          start = cmd.end;
        }
        i = cmd.end - 1;
        continue;
      }
      if (ch === '{') brace++;
      else if (ch === '}') brace = Math.max(0, brace - 1);
      else if (ch === '$') inMath = !inMath;
    }
    parts.push(src.slice(start));
    return parts;
  }

  function plainTextFromTex(src) {
    return String(src)
      .replace(/\\label\s*\{[^{}]*\}/g, '')
      .replace(/\$+([^$]*)\$+/g, '$1')
      .replace(/\\LaTeX\b/g, 'LaTeX')
      .replace(/\\TeX\b/g, 'TeX')
      .replace(/\\today\b/g, '')
      .replace(/\\[A-Za-z@]+\*?(?:\[[^\]]*\])?/g, '')
      .replace(/\\([%$&#_{}])/g, '$1')
      .replace(/[{}]/g, '')
      .replace(/~+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatToday(meta) {
    const now = new Date();
    try {
      if (meta && meta.chinese) {
        return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }).format(now);
      }
      return new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric' }).format(now);
    } catch (e) {
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }
  }

  function safeUrl(value) {
    const url = String(value || '').trim();
    if (/^https?:\/\//i.test(url)) return url;
    if (/^mailto:/i.test(url)) return url;
    if (/^#/.test(url)) return url;
    return null;
  }

  function safeImageUrl(value) {
    const url = String(value || '').trim();
    if (/^https?:\/\//i.test(url)) return url;
    if (/^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);/i.test(url)) return url;
    return null;
  }

  function safeCssColor(value) {
    const color = String(value || '').trim();
    if (/^#[0-9a-f]{3,8}$/i.test(color)) return color;
    if (/^(?:rgb|rgba|hsl|hsla)\([0-9.,%\s]+\)$/i.test(color)) return color;
    if (/^[a-z]{3,24}$/i.test(color)) return color;
    return null;
  }

  function latexLengthToCss(value) {
    const v = String(value || '').trim();
    if (!v) return null;
    if (/^\\(?:textwidth|linewidth|columnwidth)$/.test(v)) return '100%';
    const frac = v.match(/^([0-9]*\.?[0-9]+)\s*\\(?:textwidth|linewidth|columnwidth)$/);
    if (frac) return `${clamp(parseFloat(frac[1]), 0, 2) * 100}%`;
    if (/^-?[0-9]*\.?[0-9]+\s*(?:mm|cm|in|pt|pc|em|ex)$/.test(v)) return v;
    if (/^-?[0-9]*\.?[0-9]+%$/.test(v)) return v;
    if (/^-?[0-9]*\.?[0-9]+$/.test(v)) return v + 'pt';
    return null;
  }

  function pageMarginToCss(value) {
    const v = String(value || '').trim();
    if (/^[0-9]*\.?[0-9]+\s*(?:mm|cm|in|pt|pc)$/.test(v)) return v;
    return null;
  }

  function readOptionalAndGroup(src, i) {
    let j = skipSpaces(src, i);
    let opt = null;
    if (src[j] === '[') {
      const b = readBracket(src, j);
      if (b) { opt = b.content; j = b.end; }
    }
    j = skipSpaces(src, j);
    let arg = null;
    if (src[j] === '{') {
      const g = readGroup(src, j);
      if (g) { arg = g.content; j = g.end; }
    }
    return { opt, arg, end: j };
  }

  function locateCommand(src, name) {
    let i = 0;
    while (i < src.length) {
      if (src[i] === '\\') {
        const cmd = readCommand(src, i);
        if (!cmd) { i++; continue; }
        if (cmd.name === name) {
          let j = skipSpaces(src, cmd.end);
          let opt = null;
          if (src[j] === '[') {
            const b = readBracket(src, j);
            if (b) { opt = b.content; j = b.end; }
          }
          j = skipSpaces(src, j);
          let arg = null;
          if (src[j] === '{') {
            const g = readGroup(src, j);
            if (g) { arg = g.content; j = g.end; }
          }
          return { start: i, end: j, opt, arg, star: cmd.star };
        }
        i = cmd.end;
        continue;
      }
      if (src[i] === '%') {
        const nl = src.indexOf('\n', i);
        if (nl === -1) break;
        i = nl + 1;
        continue;
      }
      i++;
    }
    return null;
  }

  function removeRange(src, start, end) {
    return src.slice(0, start) + src.slice(end);
  }

  function extractLabels(src) {
    const labels = [];
    const text = src.replace(/\\label\s*\{([^{}]*)\}/g, (m, key) => {
      const k = key.trim();
      if (k) labels.push(k);
      return '';
    });
    return { text, labels };
  }

  /* ------------------------------------------------------------
     Theme, templates & boot
     ------------------------------------------------------------ */
  function readTemplates() {
    ['article', 'math', 'letter', 'blank'].forEach(id => {
      const node = document.getElementById('tpl-' + id);
      if (node) templates[id] = node.textContent.replace(/^\n+/, '').replace(/\s+$/, '') + '\n';
    });
  }

  function applyTheme(theme, persist = true) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = state.theme;
    const use = els.themeIcon.querySelector('use');
    if (use) use.setAttribute('href', state.theme === 'dark' ? '#i-sun' : '#i-moon');
    els.themeBtn.title = state.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
    if (persist) {
      try { localStorage.setItem(STORAGE.theme, state.theme); } catch (e) { /* noop */ }
    }
  }

  function initTheme() {
    let theme = null;
    try { theme = localStorage.getItem(STORAGE.theme); } catch (e) { /* noop */ }
    if (theme !== 'dark' && theme !== 'light') {
      theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    applyTheme(theme, false);
  }

  function initSplit() {
    try {
      const saved = parseFloat(localStorage.getItem(STORAGE.split) || '');
      if (Number.isFinite(saved)) state.splitPct = clamp(saved, 28, 72);
    } catch (e) { /* noop */ }
    const total = els.workspace.getBoundingClientRect().width;
    applySplit(total * state.splitPct / 100, false);
  }

  function applySplit(pixels, persist = true) {
    const total = els.workspace.getBoundingClientRect().width;
    if (!total) return;
    const max = total * 0.72;
    const width = clamp(pixels, 330, max);
    state.splitPct = clamp((width / total) * 100, 28, 72);
    els.workspace.style.setProperty('--editor-w', state.splitPct + '%');
    els.editorPane.style.flexBasis = '';
    els.editorPane.style.width = '';
    if (persist) {
      try { localStorage.setItem(STORAGE.split, String(state.splitPct)); } catch (e) { /* noop */ }
    }
    if (state.fit) requestAnimationFrame(() => fitPreview(false, state.fitMode));
  }

  function setSource(value, options = {}) {
    els.source.value = String(value == null ? '' : value);
    state.lastSource = els.source.value;
    if (els.source.value) {
      els.emptyPreview.hidden = true;
    }
    refreshEditor();
    updateCaretUI();
    if (options.save !== false) scheduleSave();
    if (options.compile !== false) scheduleCompile(80);
  }

  function boot() {
    readTemplates();
    initTheme();
    initSplit();

    let saved = null;
    try { saved = localStorage.getItem(STORAGE.source); } catch (e) { /* noop */ }
    setSource(saved !== null ? saved : (templates.article || ''), { compile: false, save: false });

    // capture the empty-state card so it can be restored after a fatal error
    state.emptyCardHTML = els.emptyPreview.innerHTML;

    bindEvents();
    refreshEditor();
    updateCaretUI();
    updatePageNav(0);
    requestAnimationFrame(() => {
      fitPreview(false, 'width');
      compileNow();
    });
  }

  /* ------------------------------------------------------------
     Editor: highlight, gutter, caret
     ------------------------------------------------------------ */
  function getLineHeight() {
    const style = getComputedStyle(els.highlight);
    const lh = parseFloat(style.lineHeight);
    if (Number.isFinite(lh) && lh > 0) return lh;
    const fs = parseFloat(style.fontSize) || 13.5;
    return fs * 1.76;
  }

  function highlightLine(line) {
    let out = '';
    let plain = '';
    const flush = () => {
      if (plain) { out += escapeHtml(plain); plain = ''; }
    };
    let i = 0;
    while (i < line.length) {
      const ch = line[i];
      if (ch === '%') {
        flush();
        out += '<span class="tok-comment">' + escapeHtml(line.slice(i)) + '</span>';
        break;
      }
      if (ch === '$') {
        let end = -1;
        if (line.startsWith('$$', i)) {
          end = line.indexOf('$$', i + 2);
          if (end !== -1) {
            flush();
            out += '<span class="tok-math">' + escapeHtml(line.slice(i, end + 2)) + '</span>';
            i = end + 2;
            continue;
          }
        }
        end = findUnescapedDollar(line, i + 1);
        if (end !== -1) {
          flush();
          out += '<span class="tok-math">' + escapeHtml(line.slice(i, end + 1)) + '</span>';
          i = end + 1;
          continue;
        }
      }
      if (ch === '\\') {
        const cmd = readCommand(line, i);
        if (!cmd) { plain += ch; i++; continue; }
        if ((cmd.name === 'begin' || cmd.name === 'end') && line[cmd.end] === '{') {
          flush();
          out += '<span class="tok-cmd">' + escapeHtml(line.slice(i, cmd.end)) + '</span>';
          let j = cmd.end;
          const close = line.indexOf('}', j + 1);
          if (close !== -1) {
            out += '<span class="tok-brace">{</span>';
            out += '<span class="tok-env">' + escapeHtml(line.slice(j + 1, close)) + '</span>';
            out += '<span class="tok-brace">}</span>';
            i = close + 1;
          } else {
            out += '<span class="tok-brace">{</span>';
            out += '<span class="tok-env">' + escapeHtml(line.slice(j + 1)) + '</span>';
            i = line.length;
          }
          continue;
        }
        flush();
        out += '<span class="tok-cmd">' + escapeHtml(line.slice(i, cmd.end)) + '</span>';
        i = cmd.end;
        continue;
      }
      if (ch === '{' || ch === '}' || ch === '[' || ch === ']') {
        flush();
        out += '<span class="tok-brace">' + escapeHtml(ch) + '</span>';
        i++;
        continue;
      }
      plain += ch;
      i++;
    }
    flush();
    return out || ' ';
  }

  function highlightSource(src) {
    return src.split('\n').map((line, index) => (
      `<div class="code-line"><span class="ln" data-line="${index + 1}">${index + 1}</span>` +
      `<span class="code-text">${highlightLine(line)}</span></div>`
    )).join('');
  }

  function refreshEditor() {
    state.refreshFrame = 0;
    const src = els.source.value;
    els.highlight.innerHTML = highlightSource(src);
    state.lineEls = Array.from(els.highlight.querySelectorAll('.ln'));
    state.lineCount = state.lineEls.length;
    state.activeLine = 0;
    els.charCount.textContent = Array.from(src).length.toLocaleString('zh-CN') + ' 字符';
    syncScrollbarMetrics();
    syncEditorScroll();
    updateCaretUI();
  }

  function scheduleRefresh() {
    if (state.refreshFrame) return;
    state.refreshFrame = requestAnimationFrame(refreshEditor);
  }

  function syncEditorScroll() {
    const top = els.source.scrollTop;
    const left = els.source.scrollLeft;
    els.highlight.scrollTop = top;
    els.highlight.scrollLeft = 0;
    els.highlight.style.setProperty('--editor-code-x', `${-left}px`);
    updateCurrentLine();
  }

  function syncScrollbarMetrics() {
    const scrollbarHeight = Math.max(0, els.source.offsetHeight - els.source.clientHeight);
    els.highlight.style.paddingBottom = `calc(var(--code-pad-y) + ${scrollbarHeight}px)`;
  }

  function currentLineNumber() {
    const before = els.source.value.slice(0, els.source.selectionStart);
    return before.split('\n').length;
  }

  function updateCurrentLine() {
    if (!state.lineHeight) state.lineHeight = getLineHeight();
    const line = currentLineNumber();
    const padTop = parseFloat(getComputedStyle(els.highlight).paddingTop) || 18;
    const top = padTop + (line - 1) * state.lineHeight - els.source.scrollTop;
    els.currentLine.style.transform = `translateY(${top - padTop}px)`;
    if (state.activeLine !== line) {
      if (state.lineEls[state.activeLine - 1]) state.lineEls[state.activeLine - 1].classList.remove('active');
      if (state.lineEls[line - 1]) state.lineEls[line - 1].classList.add('active');
      state.activeLine = line;
    }
  }

  function updateCaretUI() {
    const start = els.source.selectionStart;
    const before = els.source.value.slice(0, start);
    const lastNl = before.lastIndexOf('\n');
    const line = before.split('\n').length;
    const col = start - lastNl;
    els.positionLabel.textContent = `Ln ${line}, Col ${col}`;
    updateCurrentLine();
  }

  function jumpToLine(line) {
    if (!line) return;
    const lines = els.source.value.split('\n');
    let index = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) index += lines[i].length + 1;
    els.source.focus();
    els.source.setSelectionRange(index, index);
    const lineTop = (line - 1) * state.lineHeight;
    els.source.scrollTop = Math.max(0, lineTop - els.source.clientHeight / 2);
    syncEditorScroll();
    updateCaretUI();
  }

  /* ------------------------------------------------------------
     Editor commands
     ------------------------------------------------------------ */
  function replaceSelection(text, selectFrom, selectTo) {
    const start = els.source.selectionStart;
    const end = els.source.selectionEnd;
    els.source.focus();
    els.source.setSelectionRange(start, end);
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch (e) { ok = false; }
    if (!ok) {
      els.source.setRangeText(text, start, end, 'end');
      els.source.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const from = start + (selectFrom == null ? text.length : selectFrom);
    const to = start + (selectTo == null ? (selectFrom == null ? text.length : selectFrom) : selectTo);
    els.source.setSelectionRange(from, to);
    updateCaretUI();
    scheduleRefresh();
    scheduleCompile(120);
  }

  function insertSnippet(kind) {
    const start = els.source.selectionStart;
    const end = els.source.selectionEnd;
    const value = els.source.value;
    const selected = value.slice(start, end);
    let text = '';
    let from = 0;
    let to = 0;

    const wrap = (before, after, fallback) => {
      const body = selected || fallback;
      text = before + body + after;
      from = before.length;
      to = before.length + body.length;
    };

    switch (kind) {
      case 'bold':
        wrap('\\textbf{', '}', '文本');
        break;
      case 'italic':
        wrap('\\textit{', '}', '文本');
        break;
      case 'underline':
        wrap('\\underline{', '}', '文本');
        break;
      case 'math':
        wrap('$', '$', '公式');
        break;
      case 'section':
        wrap('\\section{', '}\n', '章节标题');
        break;
      case 'itemize':
        text = '\\begin{itemize}\n  \\item 第一项\n  \\item 第二项\n\\end{itemize}\n';
        from = text.indexOf('第一项');
        to = from + 3;
        break;
      case 'link':
        text = '\\href{https://example.com}{链接文字}';
        from = text.indexOf('https://');
        to = text.indexOf('}', from);
        break;
      case 'image':
        text = '\\begin{figure}[htbp]\n  \\centering\n  \\includegraphics[width=0.8\\textwidth]{figure.png}\n  \\caption{图片说明}\n  \\label{fig:label}\n\\end{figure}\n';
        from = text.indexOf('figure.png');
        to = from + 'figure.png'.length;
        break;
      default:
        return;
    }
    replaceSelection(text, from, to);
  }

  function indentSelection(outdent = false) {
    const start = els.source.selectionStart;
    const end = els.source.selectionEnd;
    const value = els.source.value;
    if (start === end && !outdent) {
      replaceSelection('  ', 2, 2);
      return;
    }
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    let lineEnd = value.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = value.length;
    if (end > start && value[end - 1] === '\n') {
      lineEnd = end - 1;
    }
    const block = value.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    const changed = lines.map(line => {
      if (outdent) {
        if (line.startsWith('\t')) return line.slice(1);
        if (line.startsWith('  ')) return line.slice(2);
        if (line.startsWith(' ')) return line.slice(1);
        return line;
      }
      return '  ' + line;
    }).join('\n');
    els.source.focus();
    els.source.setSelectionRange(lineStart, lineEnd);
    replaceSelection(changed, 0, changed.length);
    els.source.setSelectionRange(lineStart, lineStart + changed.length);
  }

  function toggleComment() {
    const value = els.source.value;
    const start = els.source.selectionStart;
    const end = els.source.selectionEnd;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    let lineEnd = value.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = value.length;
    if (end > start && value[end - 1] === '\n') lineEnd = end - 1;
    const block = value.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    const meaningful = lines.filter(line => line.trim() !== '');
    const allCommented = meaningful.length > 0 && meaningful.every(line => /^\s*%/.test(line));
    const changed = lines.map(line => {
      if (allCommented) return line.replace(/^(\s*)%\s?/, '$1');
      if (line.trim() === '') return line;
      return line.replace(/^(\s*)/, '$1% ');
    }).join('\n');
    els.source.focus();
    els.source.setSelectionRange(lineStart, lineEnd);
    replaceSelection(changed, 0, changed.length);
    els.source.setSelectionRange(lineStart, lineStart + changed.length);
  }

  function autoIndentNewline() {
    const value = els.source.value;
    const pos = els.source.selectionStart;
    const lineStart = value.lastIndexOf('\n', pos - 1) + 1;
    const currentLine = value.slice(lineStart, pos);
    const indentMatch = currentLine.match(/^[ \t]*/);
    let indent = indentMatch ? indentMatch[0] : '';
    const beforeCaret = value.slice(0, pos);
    const trimmed = beforeCaret.replace(/[ \t]+$/, '');
    if (/\\begin\s*\{[^{}]+\}\s*$/.test(trimmed)) indent += '  ';
    replaceSelection('\n' + indent, ('\n' + indent).length, ('\n' + indent).length);
  }

  /* ------------------------------------------------------------
     Scheduling, saving, status
     ------------------------------------------------------------ */
  function scheduleCompile(delay = 300) {
    clearTimeout(state.compileTimer);
    state.compileTimer = setTimeout(() => compileNow(), delay);
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORAGE.source, els.source.value); } catch (e) { /* noop */ }
    }, 650);
  }

  function setCompileState(kind, detail = {}) {
    els.liveDot.classList.remove('is-compiling', 'is-error');
    els.compileResult.classList.remove('is-error', 'is-compiling');
    els.recompileBtn.classList.toggle('is-busy', kind === 'compiling');
    els.recompileBtn.setAttribute('aria-busy', kind === 'compiling' ? 'true' : 'false');
    if (kind === 'compiling') {
      els.liveDot.classList.add('is-compiling');
      els.compileResult.classList.add('is-compiling');
      els.compileLabel.textContent = '正在编译…';
      els.statusText.textContent = '正在编译…';
    } else if (kind === 'error') {
      els.liveDot.classList.add('is-error');
      els.compileResult.classList.add('is-error');
      els.compileLabel.textContent = '编译失败';
      els.statusText.textContent = '编译未完成';
    } else if (kind === 'idle') {
      els.compileLabel.textContent = '实时编译';
      els.statusText.textContent = '等待输入';
    } else {
      els.compileLabel.textContent = '实时编译';
      els.statusText.textContent = detail.warnings
        ? `编译成功 · ${detail.warnings} 条提示`
        : '编译成功';
    }
  }

  function showToast(message, type = 'ok') {
    els.toastText.textContent = message;
    const use = els.toast.querySelector('use');
    if (use) use.setAttribute('href', type === 'warn' ? '#i-warn' : '#i-check');
    els.toast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2800);
  }

  /* ------------------------------------------------------------
     PDF / source export
     ------------------------------------------------------------ */
  function documentBaseName() {
    const title = getCommandArg(stripTexComments(els.source.value), 'title');
    const plain = title ? plainTextFromTex(title.content) : '';
    const base = plain ? plain.replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 48) : 'main';
    return base || 'main';
  }

  function downloadSource() {
    const blob = new Blob([els.source.value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = documentBaseName() + '.tex';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('已保存 .tex 源文件');
  }

  function exportPdf() {
    compileNow();
    showToast('在打印窗口中选择“另存为 PDF”', 'ok');
    setTimeout(() => {
      window.print();
    }, 180);
  }

  /* ------------------------------------------------------------
     Preview geometry, zoom & page navigation
     ------------------------------------------------------------ */
  function fitPreview(persist = false, mode = state.fitMode || 'width') {
    if (!els.pagesScroll) return;
    const availableWidth = Math.max(80, els.pagesScroll.clientWidth - 56);
    const availableHeight = Math.max(80, els.pagesScroll.clientHeight - 56);
    const fitWidth = availableWidth / A4_WIDTH_PX;
    const fitPage = Math.min(fitWidth, availableHeight / A4_HEIGHT_PX);
    const zoom = clamp(mode === 'page' ? fitPage : fitWidth, 0.26, 1.6);
    const page = state.currentPage;
    state.fit = true;
    state.fitMode = mode === 'page' ? 'page' : 'width';
    state.zoom = zoom;
    els.pages.style.setProperty('--preview-zoom', zoom.toFixed(3));
    els.zoomValue.textContent = Math.round(zoom * 100) + '%';
    els.fitBtn.classList.toggle('active', state.fitMode === 'width');
    els.fitPageBtn.classList.toggle('active', state.fitMode === 'page');
    if (persist) { /* symmetry with other view commands */ }
    requestAnimationFrame(() => scrollToPage(page, 'auto'));
  }

  function setZoom(zoom, fit = false, mode = null) {
    const page = state.currentPage;
    state.fit = fit;
    state.fitMode = fit ? (mode === 'page' ? 'page' : 'width') : null;
    state.zoom = clamp(zoom, 0.26, 2);
    els.pages.style.setProperty('--preview-zoom', state.zoom.toFixed(3));
    els.zoomValue.textContent = Math.round(state.zoom * 100) + '%';
    els.fitBtn.classList.toggle('active', state.fit && state.fitMode === 'width');
    els.fitPageBtn.classList.toggle('active', state.fit && state.fitMode === 'page');
    requestAnimationFrame(() => scrollToPage(page, 'auto'));
  }

  function currentPageFromScroll() {
    const sheets = Array.from(els.pages.children);
    if (!sheets.length) return 1;
    const anchor = els.pagesScroll.getBoundingClientRect().top + 44;
    let page = 1;
    for (let i = 0; i < sheets.length; i++) {
      if (sheets[i].getBoundingClientRect().top <= anchor) page = i + 1;
      else break;
    }
    return clamp(page, 1, sheets.length);
  }

  function updatePageNav(count) {
    if (typeof count === 'number') {
      state.pageCountValue = count;
      state.currentPage = clamp(state.currentPage || 1, 1, Math.max(1, count));
    }
    const total = state.pageCountValue || 0;
    if (document.activeElement !== els.pageInput) {
      els.pageInput.value = String(total ? state.currentPage : 0);
    }
    els.pageTotal.textContent = String(total);
    els.prevPage.disabled = !total || state.currentPage <= 1;
    els.nextPage.disabled = !total || state.currentPage >= total;
  }

  function updateCurrentPageFromScroll() {
    const total = els.pages.children.length;
    if (!total) return;
    const page = currentPageFromScroll();
    if (page !== state.currentPage) {
      state.currentPage = page;
      updatePageNav();
    }
  }

  function scrollToPage(pageNumber, behavior = 'smooth') {
    const sheets = Array.from(els.pages.children);
    if (!sheets.length) return;
    const page = clamp(Math.round(Number(pageNumber) || 1), 1, sheets.length);
    const sheet = sheets[page - 1];
    const scrollRect = els.pagesScroll.getBoundingClientRect();
    const sheetRect = sheet.getBoundingClientRect();
    const target = Math.max(0, els.pagesScroll.scrollTop + sheetRect.top - scrollRect.top - 18);
    els.pagesScroll.scrollTo({ top: target, behavior });
    state.currentPage = page;
    updatePageNav();
  }

  function restorePreviewViewport(scrollTop, scrollLeft, pageCount) {
    const maxTop = Math.max(0, els.pagesScroll.scrollHeight - els.pagesScroll.clientHeight);
    const maxLeft = Math.max(0, els.pagesScroll.scrollWidth - els.pagesScroll.clientWidth);
    els.pagesScroll.scrollTop = clamp(scrollTop, 0, maxTop);
    els.pagesScroll.scrollLeft = clamp(scrollLeft, 0, maxLeft);
    state.pageCountValue = pageCount;
    state.currentPage = pageCount ? currentPageFromScroll() : 1;
    updatePageNav(pageCount);
  }

  function commitPageInput() {
    const total = els.pages.children.length;
    if (!total) {
      els.pageInput.value = '0';
      return;
    }
    const requested = parseInt(els.pageInput.value, 10);
    if (Number.isFinite(requested)) {
      scrollToPage(requested, 'smooth');
    } else {
      els.pageInput.value = String(state.currentPage);
    }
    els.pageInput.blur();
  }

  function updateFullscreenUI() {
    const active = document.fullscreenElement === els.previewPane ||
      els.previewPane.classList.contains('is-pseudo-fullscreen');
    const use = els.fullscreenBtn.querySelector('use');
    if (use) use.setAttribute('href', active ? '#i-compress' : '#i-expand');
    els.fullscreenBtn.title = active ? '退出全屏' : '全屏预览';
    els.fullscreenBtn.setAttribute('aria-label', els.fullscreenBtn.title);
    requestAnimationFrame(() => fitPreview(false, state.fitMode || 'width'));
  }

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch (e) { /* noop */ }
      return;
    }
    if (els.previewPane.classList.contains('is-pseudo-fullscreen')) {
      els.previewPane.classList.remove('is-pseudo-fullscreen');
      updateFullscreenUI();
      return;
    }
    try {
      if (!els.previewPane.requestFullscreen) throw new Error('fullscreen unavailable');
      await els.previewPane.requestFullscreen();
    } catch (e) {
      els.previewPane.classList.add('is-pseudo-fullscreen');
      updateFullscreenUI();
    }
  }

  /* ------------------------------------------------------------
     Preview rendering & pagination
     ------------------------------------------------------------ */
  function applyPageStyles(meta) {
    els.pages.style.setProperty('--page-top', meta.margins.top);
    els.pages.style.setProperty('--page-right', meta.margins.right);
    els.pages.style.setProperty('--page-bottom', meta.margins.bottom);
    els.pages.style.setProperty('--page-left', meta.margins.left);
    els.pages.style.setProperty('--doc-font-size', meta.fontSize);
    els.pages.style.setProperty('--doc-line-height', String(meta.lineHeight));
  }

  function applyDocStyles(el, meta) {
    el.style.setProperty('--doc-font-size', meta.fontSize);
    el.style.setProperty('--doc-line-height', String(meta.lineHeight));
    el.style.fontSize = meta.fontSize;
    el.style.lineHeight = String(meta.lineHeight);
    el.classList.add('doc');
    el.classList.toggle('doc-zh', !!meta.chinese);
  }

  function createSheet(meta, pageNumber) {
    const sheet = document.createElement('section');
    sheet.className = 'sheet';
    if (!meta.pageNumbers) sheet.classList.add('hide-page-number');
    const inner = document.createElement('div');
    inner.className = 'sheet-inner';
    applyDocStyles(inner, meta);
    const number = document.createElement('div');
    number.className = 'page-number';
    number.textContent = String(pageNumber);
    sheet.append(inner, number);
    return sheet;
  }

  function resetEmptyState() {
    els.emptyPreview.innerHTML = state.emptyCardHTML;
    els.emptyPreview.hidden = true;
  }

  function showEmptyError(message) {
    els.emptyPreview.hidden = false;
    const card = els.emptyPreview.querySelector('.empty-card');
    if (!card) return;
    const strong = card.querySelector('strong');
    const p = card.querySelector('p');
    if (strong) strong.textContent = '编译未能完成';
    if (p) p.textContent = message;
  }

  function paginate(bodyHtml, meta) {
    els.pages.innerHTML = '';
    resetEmptyState();
    if (!bodyHtml.trim()) {
      els.emptyPreview.hidden = false;
      return 0;
    }
    els.emptyPreview.hidden = true;
    els.pages.style.zoom = '1';

    // Measure a real sheet so margins, fonts and page-number placement all agree.
    const measure = createSheet(meta, 1);
    els.pages.appendChild(measure);
    const measureInner = measure.querySelector('.sheet-inner');
    const contentWidth = measureInner.clientWidth;
    const contentHeight = measureInner.clientHeight;
    els.pages.removeChild(measure);

    const flow = document.createElement('div');
    flow.className = 'flow';
    applyDocStyles(flow, meta);
    flow.style.cssText = [
      'position:fixed',
      'left:-20000px',
      'top:0',
      'width:' + contentWidth + 'px',
      'height:auto',
      'visibility:hidden',
      'overflow:hidden',
      'pointer-events:none',
      'z-index:-1'
    ].join(';');
    flow.innerHTML = bodyHtml;
    document.body.appendChild(flow);

    const children = Array.from(flow.children);
    let pageNumber = 1;
    let sheet = createSheet(meta, pageNumber);
    els.pages.appendChild(sheet);
    let inner = sheet.querySelector('.sheet-inner');
    let hasContent = false;
    let pageOverflowed = false;

    const startNewPage = () => {
      pageNumber++;
      sheet = createSheet(meta, pageNumber);
      els.pages.appendChild(sheet);
      inner = sheet.querySelector('.sheet-inner');
      hasContent = false;
      pageOverflowed = false;
    };

    const markOverflow = () => {
      sheet.classList.add('overflowing');
      pageOverflowed = true;
      warn(state.lastResult && state.lastResult.ctx, `第 ${pageNumber} 页的内容高于一页，已自动扩展该页。`);
    };

    for (const child of children) {
      if (child.classList && child.classList.contains('page-break')) {
        if (hasContent) startNewPage();
        continue;
      }
      if (pageOverflowed) startNewPage();
      const clone = child.cloneNode(true);
      inner.appendChild(clone);
      let overflow = inner.scrollHeight > contentHeight + 1;
      if (overflow && hasContent) {
        inner.removeChild(clone);
        startNewPage();
        inner.appendChild(clone);
        overflow = inner.scrollHeight > contentHeight + 1;
      }
      hasContent = true;
      if (overflow) {
        markOverflow();
      }
    }

    flow.remove();
    els.pages.style.zoom = '';

    // A document that is just whitespace/comments still deserves a blank sheet.
    if (!hasContent && els.pages.children.length === 0) {
      els.pages.appendChild(createSheet(meta, 1));
      pageNumber = 1;
    }

    resolveReferences();
    resolveTocPageNumbers();
    return els.pages.children.length;
  }

  function resolveReferences() {
    const result = state.lastResult;
    if (!result) return;
    const ctx = result.ctx;
    $$('#pages [data-ref]').forEach(el => {
      const key = el.getAttribute('data-ref');
      const label = ctx.labels[key];
      if (label) {
        const isEq = el.getAttribute('data-eqref') === '1';
        el.textContent = isEq ? `(${label.number})` : String(label.number);
        el.classList.remove('xref-missing');
        el.setAttribute('href', '#' + label.id);
        el.removeAttribute('title');
      } else {
        el.textContent = '??';
        el.classList.add('xref-missing');
        el.title = '未找到引用：' + key;
        warnOnce(ctx, 'missing-ref-' + key, `未找到引用 ${key}。`);
      }
    });

    $$('#pages [data-pageref]').forEach(el => {
      const key = el.getAttribute('data-pageref');
      const label = ctx.labels[key];
      if (!label) {
        el.textContent = '??';
        el.classList.add('xref-missing');
        return;
      }
      const target = document.getElementById(label.id);
      const page = target ? target.closest('.sheet') : null;
      const number = page ? Array.prototype.indexOf.call(els.pages.children, page) + 1 : '?';
      el.textContent = String(number);
    });
  }

  function resolveTocPageNumbers() {
    $$('#pages .toc-row[data-target]').forEach(row => {
      const target = document.getElementById(row.getAttribute('data-target'));
      const page = target ? target.closest('.sheet') : null;
      const num = page ? Array.prototype.indexOf.call(els.pages.children, page) + 1 : '';
      const span = row.querySelector('.toc-page');
      if (span) span.textContent = num;
    });
  }

  /* ------------------------------------------------------------
     Inline renderer
     ------------------------------------------------------------ */
  const ESCAPED_CONTROLS = {
    '%': '%', '$': '$', '&': '&amp;', '_': '_', '#': '#',
    '{': '{', '}': '}', ' ': '&nbsp;'
  };

  const SPACING_COMMANDS = {
    ',': '&#8201;', ':': '&#8201;', ';': '&#8202;', '!': '', ' ': '&nbsp;',
    quad: '&#8195;', qquad: '&#8195;&#8195;', enspace: '&#8194;',
    thinspace: '&#8201;', negthinspace: '',
    hfill: '<span class="hfill"></span>', hfil: '<span class="hfill"></span>',
    vfill: '', vfil: ''
  };

  const TEXT_SYMBOLS = {
    LaTeX: '<span class="logo-latex">L<span class="a">A</span>T<span class="e">E</span>X</span>',
    TeX: 'TeX',
    ldots: '…', dots: '…', textellipsis: '…',
    textendash: '–', textemdash: '—', textquotedblleft: '“', textquotedblright: '”',
    textquoteleft: '‘', textquoteright: '’', textasciitilde: '~', textasciicircum: '^',
    copyright: '©', textcopyright: '©', textregistered: '®', texttrademark: '™',
    S: '§', P: '¶', pounds: '£', textsterling: '£', euro: '€', texteuro: '€',
    textbackslash: '\\', textbar: '|', textless: '<', textgreater: '>',
    textbullet: '•', textperiodcentered: '·', checkmark: '✓', dag: '†', ddag: '‡',
    o: 'ø', O: 'Ø', aa: 'å', AA: 'Å', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ',
    ss: 'ß', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ'
  };

  const MATH_TEXT_SYMBOLS = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
    zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
    lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ',
    varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'φ',
    varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
    Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
    times: '×', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥',
    neq: '≠', ne: '≠', approx: '≈', equiv: '≡', propto: '∝', infty: '∞',
    cdot: '·', cdots: '⋯', rightarrow: '→', to: '→', leftarrow: '←', gets: '←',
    Rightarrow: '⇒', Leftarrow: '⇐', leftrightarrow: '↔', iff: '⇔',
    sum: '∑', prod: '∏', int: '∫', partial: '∂', nabla: '∇', sqrt: '√',
    angle: '∠', perp: '⊥', parallel: '∥', in: '∈', notin: '∉', subset: '⊂',
    subseteq: '⊆', cup: '∪', cap: '∩', emptyset: '∅', forall: '∀', exists: '∃',
    therefore: '∴', because: '∵', degree: '°', circ: '∘', prime: '′'
  };

  const ACCENTS = {
    "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308',
    '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306',
    v: '\u030C', H: '\u030B', c: '\u0327', k: '\u0328',
    r: '\u030A', b: '\u0331', d: '\u0323', t: '\u0361'
  };

  const FORMAT_TAGS = {
    textbf: ['<strong>', '</strong>'],
    textit: ['<em>', '</em>'],
    emph: ['<em>', '</em>'],
    underline: ['<span class="underline">', '</span>'],
    uline: ['<span class="underline">', '</span>'],
    texttt: ['<span class="tt">', '</span>'],
    textsc: ['<span class="sc">', '</span>'],
    textsf: ['<span style="font-family:var(--font-ui)">', '</span>'],
    textrm: ['<span style="font-family:var(--font-serif)">', '</span>'],
    textnormal: ['<span>', '</span>'],
    textup: ['<span style="font-style:normal">', '</span>'],
    mbox: ['<span style="white-space:nowrap">', '</span>'],
    hbox: ['<span style="white-space:nowrap">', '</span>'],
    text: ['<span>', '</span>'],
    foreignlanguage: ['<span>', '</span>'],
    uppercase: ['<span style="text-transform:uppercase">', '</span>'],
    lowercase: ['<span style="text-transform:lowercase">', '</span>'],
    MakeUppercase: ['<span style="text-transform:uppercase">', '</span>'],
    MakeLowercase: ['<span style="text-transform:lowercase">', '</span>']
  };

  const SILENT_COMMANDS = new Set([
    'noindent', 'indent', 'centering', 'raggedright', 'raggedleft', 'protect',
    'relax', 'smallskip', 'medskip', 'bigskip', 'vfill', 'hfill', 'hfil', 'vfil',
    'newpage', 'clearpage', 'pagebreak', 'nopagebreak', 'par', 'parindent',
    'displaystyle', 'textstyle', 'scriptstyle', 'scriptscriptstyle',
    'bfseries', 'itshape', 'slshape', 'upshape', 'mdseries', 'rmfamily',
    'sffamily', 'ttfamily', 'normalfont', 'small', 'footnotesize', 'scriptsize',
    'tiny', 'large', 'Large', 'LARGE', 'huge', 'Huge', 'normalsize',
    'selectfont', 'appendix', 'cline', 'hline', 'toprule', 'midrule',
    'bottomrule', 'cmidrule', 'arraystretch', 'tabcolsep', 'arrayrulewidth',
    'pagestyle', 'thispagestyle', 'pagenumbering', 'markboth', 'markright',
    'pageref', 'autoref', 'nameref', 'linebreak', 'nolinebreak', 'allowbreak',
    'nobreak', 'break', 'sloppy', 'fussy', 'qed', 'square', 'blacksquare',
    'hrule', 'hrulefill', 'dotfill', 'hspace', 'vspace', 'vskip', 'hskip',
    'smallbreak', 'goodbreak', 'filbreak', 'columnbreak', 'enlargethispage',
    'setlength', 'addtolength', 'setcounter', 'addtocounter', 'stepcounter',
    'refstepcounter', 'value', 'arabic', 'roman', 'Roman', 'alph', 'Alph',
    'the', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph',
    'subparagraph', 'caption', 'label', 'index', 'glossary', 'thanks',
    'footnotemark', 'footnotetext', 'marginpar', 'todo', 'listoffigures',
    'listoftables', 'printbibliography', 'bibliography', 'bibliographystyle',
    'addcontentsline', 'phantomsection', 'vspace*', 'hspace*'
  ]);

  const IGNORE_ARGUMENT_COMMANDS = new Set([
    'vspace', 'hspace', 'vskip', 'hskip', 'setlength', 'addtolength',
    'setcounter', 'addtocounter', 'stepcounter', 'refstepcounter',
    'pagestyle', 'thispagestyle', 'pagenumbering', 'fontsize', 'linespread',
    'color', 'pagecolor', 'textcolor', 'colorbox', 'fcolorbox', 'rule',
    'raisebox', 'resizebox', 'scalebox', 'rotatebox', 'marginpar',
    'footnotemark', 'footnotetext', 'glossary', 'index', 'todo',
    'documentclass', 'usepackage', 'geometry', 'bibliography',
    'bibliographystyle', 'newcommand', 'renewcommand', 'providecommand',
    'newtheorem', 'setmainfont', 'setsansfont', 'setmonofont', 'captionsetup',
    'hypersetup', 'sisetup', 'ctexsetup', 'ctexset', 'graphicspath'
  ]);

  function renderInline(text, ctx) {
    let out = '';
    let plain = '';
    const flush = () => {
      if (plain) {
        out += typography(escapeHtml(plain));
        plain = '';
      }
    };

    let i = 0;
    while (i < text.length) {
      const ch = text[i];

      if (ch === '\\') {
        const cmd = readCommand(text, i);
        if (!cmd) { plain += ch; i++; continue; }

        if (cmd.name === '\\') {
          flush();
          let j = cmd.end;
          if (text[j] === '*') j++;
          j = skipSpaces(text, j);
          if (text[j] === '[') {
            const b = readBracket(text, j);
            if (b) j = b.end;
          }
          out += '<br>';
          i = j;
          continue;
        }

        if (cmd.name === '(') {
          const end = text.indexOf('\\)', cmd.end);
          if (end !== -1) {
            flush();
            out += renderMath(text.slice(cmd.end, end), false, ctx);
            i = end + 2;
            continue;
          }
        }

        if (Object.prototype.hasOwnProperty.call(ESCAPED_CONTROLS, cmd.name)) {
          flush();
          out += ESCAPED_CONTROLS[cmd.name];
          i = cmd.end;
          continue;
        }

        if (Object.prototype.hasOwnProperty.call(SPACING_COMMANDS, cmd.name)) {
          flush();
          out += SPACING_COMMANDS[cmd.name];
          i = cmd.end;
          continue;
        }

        if (Object.prototype.hasOwnProperty.call(TEXT_SYMBOLS, cmd.name)) {
          flush();
          out += TEXT_SYMBOLS[cmd.name];
          i = cmd.end;
          continue;
        }

        if (Object.prototype.hasOwnProperty.call(MATH_TEXT_SYMBOLS, cmd.name)) {
          flush();
          out += MATH_TEXT_SYMBOLS[cmd.name];
          i = cmd.end;
          continue;
        }

        if (Object.prototype.hasOwnProperty.call(ACCENTS, cmd.name)) {
          flush();
          let j = skipSpaces(text, cmd.end);
          let base = '';
          if (text[j] === '{') {
            const g = readGroup(text, j);
            base = g ? g.content : '';
            j = g ? g.end : j;
          } else if (text[j]) {
            base = text[j];
            j++;
          }
          out += escapeHtml(base) + ACCENTS[cmd.name];
          i = j;
          continue;
        }

        if (FORMAT_TAGS[cmd.name]) {
          const arg = readOptionalAndGroup(text, cmd.end);
          if (arg.arg != null) {
            flush();
            out += FORMAT_TAGS[cmd.name][0] + renderInline(arg.arg, ctx) + FORMAT_TAGS[cmd.name][1];
            i = arg.end;
            continue;
          }
        }

        switch (cmd.name) {
          case 'label': {
            const g = readGroup(text, skipSpaces(text, cmd.end));
            if (g && ctx.lastAnchor) {
              const key = g.content.trim();
              if (key) registerLabel(ctx, key, ctx.lastAnchor);
            }
            i = g ? g.end : cmd.end;
            continue;
          }
          case 'index':
          case 'glossary':
          case 'thanks': {
            let j = skipSpaces(text, cmd.end);
            if (text[j] === '[') {
              const b = readBracket(text, j);
              if (b) j = b.end;
            }
            const g = readGroup(text, j);
            i = g ? g.end : j;
            continue;
          }
          case 'caption': {
            let j = cmd.end;
            if (text[j] === '*') j++;
            j = skipSpaces(text, j);
            if (text[j] === '[') {
              const b = readBracket(text, j);
              if (b) j = b.end;
            }
            const g = readGroup(text, j);
            i = g ? g.end : j;
            continue;
          }
          case 'footnotemark': {
            let j = skipSpaces(text, cmd.end);
            if (text[j] === '[') {
              const b = readBracket(text, j);
              if (b) j = b.end;
            }
            i = j;
            continue;
          }
          case 'footnotetext': {
            let j = skipSpaces(text, cmd.end);
            if (text[j] === '[') {
              const b = readBracket(text, j);
              if (b) j = b.end;
            }
            const g = readGroup(text, j);
            i = g ? g.end : j;
            continue;
          }
          case 'vspace': case 'vspace*': {
            let j = cmd.end;
            if (text[j] === '*') j++;
            const g = readGroup(text, skipSpaces(text, j));
            i = g ? g.end : j;
            continue;
          }
          case 'textsuperscript':
          case 'textsubscript': {
            const arg = readOptionalAndGroup(text, cmd.end);
            if (arg.arg != null) {
              flush();
              const cls = cmd.name === 'textsuperscript' ? 'sup' : 'sub';
              out += `<span class="${cls}">${renderInline(arg.arg, ctx)}</span>`;
              i = arg.end;
              continue;
            }
            break;
          }
          case 'href': {
            const urlG = readGroup(text, skipSpaces(text, cmd.end));
            if (urlG) {
              const textG = readGroup(text, skipSpaces(text, urlG.end));
              const url = safeUrl(urlG.content);
              flush();
              const label = textG ? renderInline(textG.content, ctx) : escapeHtml(urlG.content);
              out += url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${label}</a>` : label;
              i = textG ? textG.end : urlG.end;
              continue;
            }
            break;
          }
          case 'url':
          case 'nolinkurl': {
            const g = readGroup(text, skipSpaces(text, cmd.end));
            if (g) {
              flush();
              const url = safeUrl(g.content);
              const label = `<span class="tt">${escapeHtml(g.content)}</span>`;
              out += url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${label}</a>` : label;
              i = g.end;
              continue;
            }
            break;
          }
          case 'textcolor': {
            const colorG = readGroup(text, skipSpaces(text, cmd.end));
            if (colorG) {
              const textG = readGroup(text, skipSpaces(text, colorG.end));
              if (textG) {
                const color = safeCssColor(colorG.content);
                flush();
                out += color
                  ? `<span style="color:${color}">${renderInline(textG.content, ctx)}</span>`
                  : renderInline(textG.content, ctx);
                i = textG.end;
                continue;
              }
            }
            break;
          }
          case 'colorbox': {
            const colorG = readGroup(text, skipSpaces(text, cmd.end));
            if (colorG) {
              const textG = readGroup(text, skipSpaces(text, colorG.end));
              if (textG) {
                const color = safeCssColor(colorG.content);
                flush();
                out += color
                  ? `<span style="background:${color};padding:0 .18em">${renderInline(textG.content, ctx)}</span>`
                  : renderInline(textG.content, ctx);
                i = textG.end;
                continue;
              }
            }
            break;
          }
          case 'verb': {
            let j = cmd.end;
            if (text[j] === '*') j++;
            const delim = text[j];
            if (delim) {
              const end = text.indexOf(delim, j + 1);
              if (end !== -1) {
                flush();
                out += `<span class="tt">${escapeHtml(text.slice(j + 1, end))}</span>`;
                i = end + 1;
                continue;
              }
            }
            break;
          }
          case 'footnote': {
            const g = readGroup(text, skipSpaces(text, cmd.end));
            if (g) {
              const n = ++ctx.footnoteCounter;
              ctx.notes.push({ n, html: renderInline(g.content, ctx) });
              flush();
              out += `<sup class="footnote-ref" title="${escapeHtml(plainTextFromTex(g.content))}">${n}</sup>`;
              i = g.end;
              continue;
            }
            break;
          }
          case 'includegraphics': {
            const info = readOptionalAndGroup(text, cmd.end);
            if (info.arg != null) {
              flush();
              out += renderImage(info.arg, info.opt || '', ctx, true);
              i = info.end;
              continue;
            }
            break;
          }
          case 'ref':
          case 'eqref':
          case 'autoref': {
            const g = readGroup(text, skipSpaces(text, cmd.end));
            if (g) {
              flush();
              const eq = cmd.name === 'eqref' ? '1' : '0';
              out += `<a class="xref" data-ref="${escapeHtml(g.content.trim())}" data-eqref="${eq}">??</a>`;
              i = g.end;
              continue;
            }
            break;
          }
          case 'pageref': {
            const g = readGroup(text, skipSpaces(text, cmd.end));
            if (g) {
              flush();
              out += `<span class="xref" data-pageref="${escapeHtml(g.content.trim())}">??</span>`;
              i = g.end;
              continue;
            }
            break;
          }
          case 'cite': case 'citep': case 'citet': case 'citealp': {
            const g = readGroup(text, skipSpaces(text, cmd.end));
            if (g) {
              flush();
              const keys = g.content.split(',').map(s => s.trim()).filter(Boolean).join(', ');
              out += cmd.name === 'citep' ? `(${escapeHtml(keys)})` : `[${escapeHtml(keys)}]`;
              i = g.end;
              continue;
            }
            break;
          }
          case 'multicolumn': {
            const nG = readGroup(text, skipSpaces(text, cmd.end));
            if (nG) {
              const specG = readGroup(text, skipSpaces(text, nG.end));
              if (specG) {
                const bodyG = readGroup(text, skipSpaces(text, specG.end));
                if (bodyG) {
                  flush();
                  out += renderInline(bodyG.content, ctx);
                  i = bodyG.end;
                  continue;
                }
              }
            }
            break;
          }
          case 'multirow': {
            const nG = readGroup(text, skipSpaces(text, cmd.end));
            if (nG) {
              const wG = readGroup(text, skipSpaces(text, nG.end));
              if (wG) {
                const bodyG = readGroup(text, skipSpaces(text, wG.end));
                if (bodyG) {
                  flush();
                  out += renderInline(bodyG.content, ctx);
                  i = bodyG.end;
                  continue;
                }
              }
            }
            break;
          }
          case 'hspace': case 'hspace*': {
            let j = cmd.end;
            if (text[j] === '*') j++;
            j = skipSpaces(text, j);
            const g = readGroup(text, j);
            if (g) {
              const len = latexLengthToCss(g.content);
              flush();
              if (len) out += `<span style="display:inline-block;width:${len}"></span>`;
              i = g.end;
              continue;
            }
            break;
          }
          case 'phantom': case 'hphantom': case 'vphantom': {
            const g = readGroup(text, skipSpaces(text, cmd.end));
            if (g) {
              flush();
              out += `<span style="visibility:hidden">${renderInline(g.content, ctx)}</span>`;
              i = g.end;
              continue;
            }
            break;
          }
          case 'raisebox': {
            const lenG = readGroup(text, skipSpaces(text, cmd.end));
            if (lenG) {
              const bodyG = readGroup(text, skipSpaces(text, lenG.end));
              if (bodyG) {
                const len = latexLengthToCss(lenG.content) || '0';
                flush();
                out += `<span style="position:relative;top:calc(-1 * ${len})">${renderInline(bodyG.content, ctx)}</span>`;
                i = bodyG.end;
                continue;
              }
            }
            break;
          }
          case 'makebox': {
            let j = skipSpaces(text, cmd.end);
            let width = null;
            if (text[j] === '[') {
              const b = readBracket(text, j);
              if (b) { width = latexLengthToCss(b.content); j = b.end; }
            }
            j = skipSpaces(text, j);
            if (text[j] === '[') {
              const b = readBracket(text, j);
              if (b) j = b.end;
            }
            const g = readGroup(text, j);
            if (g) {
              flush();
              const style = width ? ` style="display:inline-block;width:${width}"` : '';
              out += `<span${style}>${renderInline(g.content, ctx)}</span>`;
              i = g.end;
              continue;
            }
            break;
          }
          case 'parbox': {
            let j = skipSpaces(text, cmd.end);
            if (text[j] === '[') {
              const b = readBracket(text, j);
              if (b) j = b.end;
            }
            const wG = readGroup(text, j);
            if (wG) {
              const bodyG = readGroup(text, skipSpaces(text, wG.end));
              if (bodyG) {
                flush();
                out += renderInline(bodyG.content, ctx);
                i = bodyG.end;
                continue;
              }
            }
            break;
          }
          case 'ensuremath': {
            const g = readGroup(text, skipSpaces(text, cmd.end));
            if (g) {
              flush();
              out += renderMath(g.content, false, ctx);
              i = g.end;
              continue;
            }
            break;
          }
          case 'today': {
            flush();
            out += escapeHtml(formatToday(ctx.meta));
            i = cmd.end;
            continue;
          }
          case 'and': {
            flush();
            out += '<span class="author-sep"></span>';
            i = cmd.end;
            continue;
          }
          case 'newline': case 'linebreak': case 'break': {
            flush();
            out += '<br>';
            i = cmd.end;
            continue;
          }
          default:
            break;
        }

        if (SILENT_COMMANDS.has(cmd.name)) {
          i = cmd.end;
          continue;
        }

        // Unknown command: preserve a required argument if that is clearly text,
        // but do not spill formatting/layout arguments into the document.
        let j = cmd.end;
        j = skipSpaces(text, j);
        if (text[j] === '[') {
          const b = readBracket(text, j);
          if (b) j = b.end;
          j = skipSpaces(text, j);
        }
        if (IGNORE_ARGUMENT_COMMANDS.has(cmd.name)) {
          while (j < text.length && text[j] === '{') {
            const g = readGroup(text, j);
            if (!g) break;
            j = g.end;
            j = skipSpaces(text, j);
          }
          i = j;
          continue;
        }
        if (text[j] === '{') {
          const g = readGroup(text, j);
          if (g) {
            flush();
            out += renderInline(g.content, ctx);
            i = g.end;
            warnOnce(ctx, 'cmd-' + cmd.name, `暂不支持命令 \\${cmd.name}，已保留其文字内容。`);
            continue;
          }
        }
        warnOnce(ctx, 'cmd-' + cmd.name, `暂不支持命令 \\${cmd.name}。`);
        i = cmd.end;
        continue;
      }

      if (ch === '$') {
        if (text[i + 1] === '$') {
          const end = text.indexOf('$$', i + 2);
          if (end !== -1) {
            flush();
            out += renderMath(text.slice(i + 2, end), false, ctx);
            i = end + 2;
            continue;
          }
        }
        const end = findUnescapedDollar(text, i + 1);
        if (end !== -1) {
          flush();
          out += renderMath(text.slice(i + 1, end), false, ctx);
          i = end + 1;
          continue;
        }
        plain += '$';
        i++;
        continue;
      }

      if (ch === '~') {
        flush();
        out += '&nbsp;';
        i++;
        continue;
      }

      if (ch === '%') {
        const nl = text.indexOf('\n', i);
        if (nl === -1) break;
        i = nl + 1;
        continue;
      }

      if (ch === '{') {
        const g = readGroup(text, i);
        if (g) {
          flush();
          out += renderInline(g.content, ctx);
          i = g.end;
          continue;
        }
      }

      if (ch === '}') { i++; continue; }
      if (ch === '\n') { plain += ' '; i++; continue; }

      plain += ch;
      i++;
    }
    flush();
    return out;
  }

  function typography(escaped) {
    return escaped
      .replace(/---/g, '—')
      .replace(/--/g, '–')
      .replace(/``/g, '“')
      .replace(/''/g, '”');
  }

  function findUnescapedDollar(src, from) {
    for (let i = from; i < src.length; i++) {
      if (src[i] === '\\') { i++; continue; }
      if (src[i] === '$') return i;
    }
    return -1;
  }

  /* ------------------------------------------------------------
     Math
     ------------------------------------------------------------ */
  function cleanMath(tex) {
    return String(tex)
      .replace(/\\label\s*\{[^{}]*\}/g, '')
      .replace(/\\(?:nonumber|notag)\b/g, '')
      .replace(/(^|[^\\])%.*$/gm, '$1')
      .trim();
  }

  function renderMath(tex, display, ctx) {
    const source = cleanMath(tex);
    if (!source) return '';
    if (typeof katex === 'undefined' || !katex || typeof katex.renderToString !== 'function') {
      warnOnce(ctx, 'no-katex', '数学引擎未加载，公式已按源码显示。');
      return `<span class="math-fallback">${escapeHtml((display ? '$$' : '$') + source + (display ? '$$' : '$'))}</span>`;
    }
    try {
      const html = katex.renderToString(source, {
        displayMode: !!display,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
        output: 'htmlAndMathml'
      });
      if (html.indexOf('katex-error') !== -1) {
        warnOnce(ctx, 'math-error-' + source.slice(0, 40), '公式语法可能有误。');
      }
      return html;
    } catch (err) {
      warnOnce(ctx, 'math-catch-' + source.slice(0, 40), '公式渲染失败，已按源码显示。');
      return `<span class="math-fallback">${escapeHtml((display ? '$$' : '$') + source + (display ? '$$' : '$'))}</span>`;
    }
  }

  /* ------------------------------------------------------------
     Images
     ------------------------------------------------------------ */
  function parseKeyValues(src) {
    const out = {};
    splitTopLevel(src || '', ',').forEach(part => {
      const eq = part.indexOf('=');
      if (eq === -1) return;
      const key = part.slice(0, eq).trim();
      const value = part.slice(eq + 1).trim();
      if (key) out[key] = value;
    });
    return out;
  }

  function imageStyle(options) {
    const opts = parseKeyValues(options);
    const styles = [];
    if (opts.width) {
      const w = latexLengthToCss(opts.width);
      if (w) styles.push('width:' + w);
    }
    if (opts.height) {
      const h = latexLengthToCss(opts.height);
      if (h) styles.push('height:' + h);
    }
    if (opts.scale && /^[0-9.]+$/.test(opts.scale)) {
      const s = clamp(parseFloat(opts.scale), 0.05, 4);
      styles.push('transform:scale(' + s + ')');
    }
    styles.push('max-width:100%');
    return styles.join(';');
  }

  function renderImage(path, options, ctx, inline = false) {
    const file = String(path || '').trim();
    const url = safeImageUrl(file);
    const name = file.split(/[\\/]/).pop() || file || 'figure';
    const style = imageStyle(options || '');
    if (url) {
      if (inline) {
        return `<span class="image-inline"><img src="${escapeHtml(url)}" alt="${escapeHtml(name)}" style="${style}" loading="lazy"></span>`;
      }
      return `<div class="figure-frame"><img src="${escapeHtml(url)}" alt="${escapeHtml(name)}" style="${style}" loading="lazy"></div>`;
    }
    if (inline) {
      return `<span class="tt" title="本地图片静态预览不可用">[图片：${escapeHtml(name)}]</span>`;
    }
    const widthMatch = String(options || '').match(/width\s*=\s*([^,]+)/);
    const width = widthMatch ? latexLengthToCss(widthMatch[1]) : null;
    return `<div class="figure-frame"><div class="figure-placeholder"${width ? ` style="width:${width}"` : ''}>
      <svg class="icon"><use href="#i-image"></use></svg>
      <span class="ph-name">${escapeHtml(name)}</span>
      <span>本地图片在静态预览中显示为占位框</span>
    </div></div>`;
  }

  /* ------------------------------------------------------------
     Preamble
     ------------------------------------------------------------ */
  function createContext(src, bodyOffset) {
    const builtinTheorems = {
      theorem: ['Theorem', '定理'],
      lemma: ['Lemma', '引理'],
      corollary: ['Corollary', '推论'],
      proposition: ['Proposition', '命题'],
      definition: ['Definition', '定义'],
      example: ['Example', '例'],
      remark: ['Remark', '注'],
      claim: ['Claim', '断言'],
      assumption: ['Assumption', '假设'],
      conjecture: ['Conjecture', '猜想']
    };
    const ctx = {
      src,
      bodyOffset: bodyOffset || 0,
      warnings: [],
      warnKeys: new Set(),
      labels: Object.create(null),
      lastAnchor: null,
      toc: [],
      notes: [],
      footnoteCounter: 0,
      macros: new Map(),
      theorems: Object.create(null),
      theoremCounters: Object.create(null),
      counters: {
        part: 0, chapter: 0, section: 0, subsection: 0,
        subsubsection: 0, paragraph: 0, equation: 0, figure: 0, table: 0
      },
      appendix: false,
      hasChapters: false,
      meta: {
        className: 'article',
        fontSize: '11pt',
        lineHeight: 1.24,
        chinese: false,
        pageNumbers: true,
        title: '',
        author: '',
        date: null,
        margins: { top: '25mm', right: '24mm', bottom: '25mm', left: '24mm' }
      }
    };
    Object.keys(builtinTheorems).forEach(name => {
      ctx.theorems[name] = {
        title: builtinTheorems[name][0],
        titleZh: builtinTheorems[name][1],
        counter: name,
        numbered: true
      };
    });
    return ctx;
  }

  function parseGeometryOptionString(options, meta) {
    if (!options) return;
    splitTopLevel(options, ',').forEach(part => {
      const eq = part.indexOf('=');
      if (eq === -1) return;
      const key = part.slice(0, eq).trim().toLowerCase();
      const raw = part.slice(eq + 1).trim();
      const value = pageMarginToCss(raw);
      if (!value) return;
      if (key === 'margin') {
        meta.margins = { top: value, right: value, bottom: value, left: value };
      } else if (key === 'hmargin') {
        meta.margins.left = value;
        meta.margins.right = value;
      } else if (key === 'vmargin') {
        meta.margins.top = value;
        meta.margins.bottom = value;
      } else if (key === 'top') {
        meta.margins.top = value;
      } else if (key === 'bottom') {
        meta.margins.bottom = value;
      } else if (key === 'left' || key === 'inner') {
        meta.margins.left = value;
      } else if (key === 'right' || key === 'outer') {
        meta.margins.right = value;
      }
    });
  }

  function parseNewcommands(preamble, ctx) {
    let i = 0;
    while (i < preamble.length) {
      const found = Math.min(
        ...['\\newcommand', '\\renewcommand', '\\providecommand']
          .map(name => { const idx = preamble.indexOf(name, i); return idx === -1 ? Infinity : idx; })
      );
      if (!Number.isFinite(found)) break;
      const cmd = readCommand(preamble, found);
      let j = cmd.end;
      if (preamble[j] === '*') j++;
      j = skipSpaces(preamble, j);
      let name = null;
      if (preamble[j] === '{') {
        const g = readGroup(preamble, j);
        if (g) {
          const inner = g.content.trim();
          const m = inner.match(/^\\([A-Za-z@]+)$/);
          if (m) name = m[1];
          j = g.end;
        }
      } else {
        const c = readCommand(preamble, j);
        if (c && /^[A-Za-z]/.test(c.name)) { name = c.name; j = c.end; }
      }
      if (!name) { i = Math.max(j, found + 1); continue; }
      j = skipSpaces(preamble, j);
      let argCount = 0;
      let optionalDefault = null;
      if (preamble[j] === '[') {
        const b = readBracket(preamble, j);
        if (b) {
          argCount = parseInt(b.content, 10) || 0;
          j = b.end;
        }
      }
      j = skipSpaces(preamble, j);
      if (preamble[j] === '[') {
        const b = readBracket(preamble, j);
        if (b) { optionalDefault = b.content; j = b.end; }
      }
      j = skipSpaces(preamble, j);
      const body = readGroup(preamble, j);
      if (body) {
        ctx.macros.set(name, { n: argCount, optional: optionalDefault, body: body.content });
        j = body.end;
      }
      i = Math.max(j, found + 1);
    }
  }

  function parseNewtheorems(preamble, ctx) {
    let i = 0;
    while (i < preamble.length) {
      const found = preamble.indexOf('\\newtheorem', i);
      if (found === -1) break;
      const cmd = readCommand(preamble, found);
      let j = cmd.end;
      const starred = preamble[j] === '*';
      if (starred) j++;
      j = skipSpaces(preamble, j);
      const nameG = readGroup(preamble, j);
      if (!nameG) { i = found + 1; continue; }
      j = nameG.end;
      j = skipSpaces(preamble, j);
      let shared = null;
      if (preamble[j] === '[') {
        const b = readBracket(preamble, j);
        if (b) { shared = b.content.trim(); j = b.end; }
      }
      j = skipSpaces(preamble, j);
      const titleG = readGroup(preamble, j);
      if (!titleG) { i = found + 1; continue; }
      j = titleG.end;
      j = skipSpaces(preamble, j);
      let within = null;
      if (preamble[j] === '[') {
        const b = readBracket(preamble, j);
        if (b) { within = b.content.trim(); j = b.end; }
      }
      const name = nameG.content.trim();
      if (name) {
        ctx.theorems[name] = {
          title: titleG.content.trim(),
          counter: shared || name,
          numbered: !starred,
          within
        };
      }
      i = Math.max(j, found + 1);
    }
  }

  function parsePreamble(preamble, ctx) {
    const clean = stripTexComments(preamble);
    const meta = ctx.meta;

    const classMatch = clean.match(/\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/);
    if (classMatch) {
      meta.className = classMatch[2].trim();
      const options = (classMatch[1] || '').split(',').map(s => s.trim().toLowerCase());
      const size = options.find(o => /^\d+pt$/.test(o));
      if (size) meta.fontSize = size;
      if (options.includes('12pt')) meta.fontSize = '12pt';
    }
    if (/ctex|xeCJK|CJK|ctexart|ctexbook|ctexrep/i.test(clean) || /ctex/i.test(meta.className)) {
      meta.chinese = true;
    }
    meta.lineHeight = meta.chinese ? 1.58 : 1.24;
    if (/\\documentclass\s*(?:\[[^\]]*\])?\s*\{(?:book|report)\}/.test(clean)) {
      ctx.hasChapters = true;
    }

    const geometryG = getCommandArg(clean, 'geometry');
    if (geometryG) parseGeometryOptionString(geometryG.content, meta);
    const geometryPackage = clean.match(/\\usepackage\s*\[([^\]]*)\]\s*\{geometry\}/);
    if (geometryPackage) parseGeometryOptionString(geometryPackage[1], meta);

    if (/\\pagestyle\s*\{\s*empty\s*\}/.test(clean) || /\\thispagestyle\s*\{\s*empty\s*\}/.test(clean)) {
      meta.pageNumbers = false;
    }

    const titleG = getCommandArg(clean, 'title');
    if (titleG) meta.title = titleG.content;
    const authorG = getCommandArg(clean, 'author');
    if (authorG) meta.author = authorG.content;
    const dateG = getCommandArg(clean, 'date');
    if (dateG) meta.date = dateG.content;
    if (meta.date === null && /\\date\s*\{/.test(clean)) meta.date = '';

    const linespread = clean.match(/\\linespread\s*\{\s*([0-9.]+)\s*\}/);
    if (linespread) {
      meta.lineHeight = clamp(meta.lineHeight * parseFloat(linespread[1]), 1.1, 2.5);
    }

    parseNewcommands(clean, ctx);
    parseNewtheorems(clean, ctx);

    // Allow macros in title/author/date.
    meta.title = expandMacros(meta.title, ctx.macros, 0);
    meta.author = expandMacros(meta.author, ctx.macros, 0);
    if (meta.date) meta.date = expandMacros(meta.date, ctx.macros, 0);
  }

  function expandMacros(text, macros, depth = 0) {
    if (!text || !macros || macros.size === 0 || depth > 12) return text;
    let out = '';
    let i = 0;
    while (i < text.length) {
      if (text.startsWith('\\begin{verbatim}', i) || text.startsWith('\\begin{lstlisting}', i)) {
        const endMarker = text.startsWith('\\begin{verbatim}', i) ? '\\end{verbatim}' : '\\end{lstlisting}';
        const end = text.indexOf(endMarker, i);
        if (end === -1) { out += text.slice(i); break; }
        out += text.slice(i, end + endMarker.length);
        i = end + endMarker.length;
        continue;
      }
      if (text[i] === '\\') {
        const cmd = readCommand(text, i);
        if (!cmd) { out += '\\'; i++; continue; }
        if (cmd.name === 'verb') {
          let j = cmd.end;
          if (text[j] === '*') j++;
          const delim = text[j];
          const end = delim ? text.indexOf(delim, j + 1) : -1;
          if (end !== -1) { out += text.slice(i, end + 1); i = end + 1; continue; }
        }
        const macro = macros.get(cmd.name);
        if (macro) {
          let j = skipSpaces(text, cmd.end);
          const args = [];
          if (macro.optional != null) {
            if (text[j] === '[') {
              const b = readBracket(text, j);
              if (b) { args.push(b.content); j = b.end; }
            } else {
              args.push(macro.optional);
            }
          }
          while (args.length < macro.n) {
            j = skipSpaces(text, j);
            const g = readGroup(text, j);
            if (!g) break;
            args.push(g.content);
            j = g.end;
          }
          let body = macro.body;
          for (let k = 0; k < args.length; k++) {
            body = body.split('#' + (k + 1)).join(args[k]);
          }
          out += expandMacros(body, macros, depth + 1);
          i = j;
          continue;
        }
        out += text.slice(i, cmd.end);
        i = cmd.end;
        continue;
      }
      out += text[i];
      i++;
    }
    return out;
  }

  /* ------------------------------------------------------------
     Document parsing
     ------------------------------------------------------------ */
  function splitDocument(src) {
    const beginRe = /\\begin\s*\{document\}/;
    const match = beginRe.exec(src);
    if (!match) return { found: false, preamble: '', body: src, bodyOffset: 0 };
    const bodyStart = match.index + match[0].length;
    const endIdx = src.indexOf('\\end{document}', bodyStart);
    const body = src.slice(bodyStart, endIdx === -1 ? src.length : endIdx);
    return {
      found: true,
      preamble: src.slice(0, match.index),
      body,
      bodyOffset: bodyStart,
      closed: endIdx !== -1
    };
  }

  function renderTitle(ctx) {
    const meta = ctx.meta;
    if (!meta.title && !meta.author && meta.date === '') return '';
    const title = meta.title ? renderInline(meta.title, ctx) : '';
    const authorParts = meta.author
      ? splitTopLevelCommand(meta.author, 'and').map(part => renderInline(part.trim(), ctx)).filter(Boolean)
      : [];
    const dateRaw = meta.date === null ? '\\today' : meta.date;
    const date = dateRaw ? renderInline(dateRaw, ctx) : '';
    let html = '<div class="title-block">';
    if (title) html += `<h1 class="doc-title">${title}</h1>`;
    if (authorParts.length) html += `<div class="doc-author">${authorParts.join('<span class="author-sep"></span>')}</div>`;
    if (date) html += `<div class="doc-date">${date}</div>`;
    html += '</div>';
    return html;
  }

  function sectionNumber(ctx, level) {
    const c = ctx.counters;
    if (ctx.appendix) {
      if (level === 1) {
        const letter = String.fromCharCode(64 + Math.max(1, c.section));
        return letter;
      }
      if (level === 2) {
        const letter = String.fromCharCode(64 + Math.max(1, c.section));
        return c.subsection ? `${letter}.${c.subsection}` : letter;
      }
      return `${String.fromCharCode(64 + Math.max(1, c.section))}.${c.subsection}.${c.subsubsection}`;
    }
    if (ctx.hasChapters) {
      if (level === 1) return `${c.chapter}.${c.section}`;
      if (level === 2) return `${c.chapter}.${c.section}.${c.subsection}`;
      return `${c.chapter}.${c.section}.${c.subsection}.${c.subsubsection}`;
    }
    if (level === 1) return String(c.section);
    if (level === 2) return `${c.section}.${c.subsection}`;
    return `${c.section}.${c.subsection}.${c.subsubsection}`;
  }

  function registerLabel(ctx, key, info) {
    if (!key) return;
    if (ctx.labels[key]) {
      warnOnce(ctx, 'duplicate-' + key, `标签 ${key} 重复定义。`);
    }
    ctx.labels[key] = info;
    ctx.lastAnchor = info;
  }

  function renderSection(src, i, cmd, ctx) {
    const levelMap = { section: 1, subsection: 2, subsubsection: 3, paragraph: 4, subparagraph: 5 };
    const level = levelMap[cmd.name];
    let j = skipSpaces(src, cmd.end);
    let short = null;
    if (src[j] === '[') {
      const b = readBracket(src, j);
      if (b) { short = b.content; j = b.end; }
    }
    j = skipSpaces(src, j);
    const group = readGroup(src, j);
    if (!group) {
      warn(ctx, `\\${cmd.name} 缺少标题参数。`, i);
      return { html: '', end: j };
    }
    j = group.end;
    const labelInfo = extractLabels(group.content);
    const starred = cmd.star;

    if (!starred) {
      if (level === 1) {
        ctx.counters.section++;
        ctx.counters.subsection = 0;
        ctx.counters.subsubsection = 0;
        ctx.counters.paragraph = 0;
      } else if (level === 2) {
        ctx.counters.subsection++;
        ctx.counters.subsubsection = 0;
        ctx.counters.paragraph = 0;
      } else if (level === 3) {
        ctx.counters.subsubsection++;
        ctx.counters.paragraph = 0;
      } else if (level === 4) {
        ctx.counters.paragraph++;
      }
    }

    const number = starred ? '' : sectionNumber(ctx, level);
    const id = (level === 1 ? 'sec-' : level === 2 ? 'subsec-' : 'subsubsec-') + (number || 'x' + (i + 1)) + '-' + Math.random().toString(36).slice(2, 6);
    if (number) ctx.lastAnchor = { type: 'section', number, id };
    labelInfo.labels.forEach(key => registerLabel(ctx, key, { type: 'section', number, id }));

    const titleHtml = renderInline(labelInfo.text, ctx);
    const tocText = plainTextFromTex(short || labelInfo.text) || plainTextFromTex(group.content);
    if (!starred && tocText) {
      ctx.toc.push({ level, number, text: tocText, id });
    }

    const tag = level <= 3 ? 'h' + (level + 1) : 'h5';
    const classes = ['section-heading'];
    if (starred) classes.push('heading-star');
    if (level === 4) classes.push('run-in-heading');
    const numberHtml = number ? `<span class="sec-num">${escapeHtml(number)}</span>` : '';
    return {
      html: `<${tag} class="${classes.join(' ')}" id="${escapeHtml(id)}">${numberHtml}${titleHtml}</${tag}>`,
      end: j
    };
  }

  function renderToc(ctx) {
    if (!ctx.toc.length) return '';
    const rows = ctx.toc.map(entry => {
      const levelClass = entry.level > 1 ? ` level-${Math.min(entry.level, 3)}` : '';
      const number = entry.number ? escapeHtml(entry.number) + '&nbsp;&nbsp;' : '';
      return `<div class="toc-row${levelClass}" data-target="${escapeHtml(entry.id)}">
        <a class="toc-link" href="#${escapeHtml(entry.id)}">${number}${escapeHtml(entry.text)}</a>
        <span class="toc-dots"></span>
        <span class="toc-page"></span>
      </div>`;
    }).join('');
    return `<nav class="toc"><div class="toc-heading">${ctx.meta.chinese ? '目录' : 'Contents'}</div>${rows}</nav>`;
  }

  function renderEndnotes(ctx) {
    if (!ctx.notes.length) return '';
    const items = ctx.notes.map(note => `<li>${note.html}</li>`).join('');
    const heading = ctx.meta.chinese ? '注释' : 'Notes';
    return `<div class="endnotes"><div class="endnotes-heading">${heading}</div><ol>${items}</ol></div>`;
  }

  /* ------------------------------------------------------------
     Block parser
     ------------------------------------------------------------ */
  const BLOCK_COMMANDS = new Set([
    'maketitle', 'tableofcontents', 'section', 'subsection', 'subsubsection',
    'paragraph', 'subparagraph', 'chapter', 'part', 'appendix', 'newpage',
    'clearpage', 'cleardoublepage', 'pagebreak', 'vspace', 'smallskip',
    'medskip', 'bigskip', 'hrule', 'rule', 'newcommand', 'renewcommand',
    'providecommand', 'setlength', 'addtolength', 'setcounter', 'addtocounter',
    'pagestyle', 'thispagestyle', 'usepackage', 'documentclass', 'geometry',
    'bibliography', 'bibliographystyle', 'input', 'include', 'title',
    'author', 'date', 'newtheorem', 'par'
  ]);

  function findEnvEnd(src, start, name, ctx) {
    if (name === 'verbatim' || name === 'lstlisting' || name === 'comment') {
      const marker = '\\end{' + name + '}';
      const idx = src.indexOf(marker, start);
      if (idx === -1) {
        warn(ctx, `环境 ${name} 没有闭合。`, start);
        return { contentEnd: src.length, end: src.length };
      }
      return { contentEnd: idx, end: idx + marker.length };
    }
    const re = new RegExp('\\\\(begin|end)\\s*\\{' + escapeRegExp(name) + '\\}', 'g');
    re.lastIndex = start;
    let depth = 1;
    let match;
    while ((match = re.exec(src))) {
      if (match[1] === 'begin') depth++;
      else depth--;
      if (depth === 0) {
        return { contentEnd: match.index, end: re.lastIndex };
      }
    }
    warn(ctx, `环境 ${name} 没有闭合。`, start);
    return { contentEnd: src.length, end: src.length };
  }

  function parseEnvAt(src, i, ctx) {
    let j = i + 6; // after "\begin"
    j = skipSpaces(src, j);
    const nameG = readGroup(src, j);
    if (!nameG) {
      warn(ctx, '\\begin 缺少环境名称。', i);
      return { name: '', opt: null, arg: null, arg2: null, content: '', end: j, start: i };
    }
    const name = nameG.content.trim();
    j = nameG.end;
    j = skipSpaces(src, j);
    let opt = null;
    if (src[j] === '[') {
      const b = readBracket(src, j);
      if (b) { opt = b.content; j = b.end; }
    }
    j = skipSpaces(src, j);
    let arg = null;
    const base = name.replace(/\*$/, '');
    const needsArg = ['tabular', 'tabular*', 'tabularx', 'minipage', 'multicols', 'thebibliography', 'wrapfigure', 'adjustbox'];
    if (needsArg.includes(base)) {
      if (src[j] === '{') {
        const g = readGroup(src, j);
        if (g) { arg = g.content; j = g.end; }
      }
    }
    let arg2 = null;
    if (name === 'tabular*' || base === 'tabularx' || base === 'wrapfigure') {
      j = skipSpaces(src, j);
      if (src[j] === '{') {
        const g = readGroup(src, j);
        if (g) { arg2 = g.content; j = g.end; }
      }
    }
    const close = findEnvEnd(src, j, name, ctx);
    return {
      name,
      opt,
      arg,
      arg2,
      content: src.slice(j, close.contentEnd),
      end: close.end,
      start: i
    };
  }

  function renderBlocks(src, ctx) {
    const out = [];
    let buf = '';
    let i = 0;

    const flush = () => {
      const paragraph = renderParagraph(buf, ctx);
      if (paragraph) out.push(paragraph);
      buf = '';
    };

    while (i < src.length) {
      const ch = src[i];

      if (ch === '%') {
        const nl = src.indexOf('\n', i);
        if (nl === -1) break;
        buf += '\n';
        i = nl + 1;
        continue;
      }

      if (ch === '\n') {
        let j = i + 1;
        while (src[j] === ' ' || src[j] === '\t' || src[j] === '\r') j++;
        if (src[j] === '\n') {
          flush();
          i = j + 1;
          while (src[i] === '\n' || src[i] === ' ' || src[i] === '\t' || src[i] === '\r') i++;
          continue;
        }
        buf += '\n';
        i++;
        continue;
      }

      if (ch === '\\') {
        const cmd = readCommand(src, i);
        if (!cmd) { buf += ch; i++; continue; }

        if (cmd.name === 'begin') {
          flush();
          const env = parseEnvAt(src, i, ctx);
          out.push(renderEnvironment(env, ctx));
          i = env.end;
          continue;
        }

        if (cmd.name === 'end') {
          let j = skipSpaces(src, cmd.end);
          const g = readGroup(src, j);
          warn(ctx, '发现未匹配的 \\end{' + (g ? g.content.trim() : '?') + '}。', i);
          i = g ? g.end : cmd.end;
          continue;
        }

        if (cmd.name === '[') {
          flush();
          const end = src.indexOf('\\]', cmd.end);
          if (end === -1) {
            out.push(renderDisplayMath(src.slice(cmd.end), ctx, i));
            i = src.length;
          } else {
            out.push(renderDisplayMath(src.slice(cmd.end, end), ctx, i));
            i = end + 2;
          }
          continue;
        }

        if (cmd.name === '(') {
          const end = src.indexOf('\\)', cmd.end);
          if (end === -1) {
            buf += src.slice(i);
            break;
          }
          buf += src.slice(i, end + 2);
          i = end + 2;
          continue;
        }

        if (cmd.name === 'verb') {
          let j = cmd.end;
          if (src[j] === '*') j++;
          const delim = src[j];
          if (delim) {
            const end = src.indexOf(delim, j + 1);
            if (end !== -1) {
              buf += src.slice(i, end + 1);
              i = end + 1;
              continue;
            }
          }
          buf += src.slice(i, cmd.end);
          i = cmd.end;
          continue;
        }

        if (BLOCK_COMMANDS.has(cmd.name)) {
          flush();
          const block = handleBlockCommand(src, i, cmd, ctx);
          if (block && block.html) out.push(block.html);
          i = block ? block.end : cmd.end;
          continue;
        }

        buf += src.slice(i, cmd.end);
        i = cmd.end;
        continue;
      }

      if (ch === '$') {
        if (src[i + 1] === '$') {
          flush();
          const end = src.indexOf('$$', i + 2);
          if (end === -1) {
            out.push(renderDisplayMath(src.slice(i + 2), ctx, i));
            i = src.length;
          } else {
            out.push(renderDisplayMath(src.slice(i + 2, end), ctx, i));
            i = end + 2;
          }
          continue;
        }
        const end = findUnescapedDollar(src, i + 1);
        if (end === -1) {
          buf += src.slice(i);
          break;
        }
        buf += src.slice(i, end + 1);
        i = end + 1;
        continue;
      }

      buf += ch;
      i++;
    }
    flush();
    return out.filter(Boolean).join('\n');
  }

  function renderParagraph(raw, ctx) {
    let text = raw.trim();
    if (!text) return '';
    let noindent = false;
    const noindentMatch = text.match(/^\\noindent\b/);
    if (noindentMatch) {
      noindent = true;
      text = text.slice(noindentMatch[0].length).trimStart();
    }
    let align = '';
    if (/^\\centering\b/.test(text)) { align = 'center'; text = text.replace(/^\\centering\b\s*/, ''); }
    else if (/^\\raggedright\b/.test(text)) { align = 'flushleft'; text = text.replace(/^\\raggedright\b\s*/, ''); }
    else if (/^\\raggedleft\b/.test(text)) { align = 'flushright'; text = text.replace(/^\\raggedleft\b\s*/, ''); }
    const html = renderInline(text, ctx);
    if (!html.trim()) return '';
    const classes = [];
    if (noindent) classes.push('noindent');
    if (align) classes.push(align);
    return `<p${classes.length ? ` class="${classes.join(' ')}"` : ''}>${html}</p>`;
  }

  function renderDisplayMath(content, ctx, offset) {
    const labels = extractLabels(content);
    const math = cleanMath(labels.text);
    if (!math) return '';
    return `<div class="math-display">${renderMath(math, true, ctx)}</div>`;
  }

  function handleBlockCommand(src, i, cmd, ctx) {
    switch (cmd.name) {
      case 'maketitle':
        return { html: renderTitle(ctx), end: cmd.end };
      case 'tableofcontents':
        return { html: TOC_TOKEN, end: cmd.end };
      case 'section':
      case 'subsection':
      case 'subsubsection':
      case 'paragraph':
      case 'subparagraph':
        return renderSection(src, i, cmd, ctx);
      case 'chapter': {
        ctx.hasChapters = true;
        let j = cmd.end;
        j = skipSpaces(src, j);
        if (src[j] === '[') { const b = readBracket(src, j); if (b) j = b.end; }
        j = skipSpaces(src, j);
        const g = readGroup(src, j);
        if (!g) return { html: '', end: j };
        ctx.counters.chapter++;
        ctx.counters.section = 0;
        ctx.counters.subsection = 0;
        const info = extractLabels(g.content);
        const number = cmd.star ? '' : String(ctx.counters.chapter);
        const id = 'chapter-' + (number || 'x') + '-' + Math.random().toString(36).slice(2, 6);
        if (number) ctx.lastAnchor = { type: 'section', number, id };
        info.labels.forEach(key => registerLabel(ctx, key, { type: 'section', number, id }));
        if (!cmd.star) {
          ctx.toc.push({
            level: 1, number,
            text: plainTextFromTex(info.text) || plainTextFromTex(g.content),
            id
          });
        }
        return {
          html: `<h2 class="section-heading${cmd.star ? ' heading-star' : ''}" id="${escapeHtml(id)}">${number ? `<span class="sec-num">${number}</span>` : ''}${renderInline(info.text, ctx)}</h2>`,
          end: g.end
        };
      }
      case 'appendix':
        ctx.appendix = true;
        ctx.counters.section = 0;
        ctx.counters.subsection = 0;
        ctx.counters.subsubsection = 0;
        return { html: '', end: cmd.end };
      case 'newpage':
      case 'clearpage':
      case 'cleardoublepage':
      case 'pagebreak':
        return { html: '<div class="page-break"></div>', end: cmd.end };
      case 'par':
        return { html: '', end: cmd.end };
      case 'vspace':
      case 'smallskip':
      case 'medskip':
      case 'bigskip': {
        let j = cmd.end;
        if (src[j] === '*') j++;
        let css = null;
        if (cmd.name === 'vspace') {
          const g = readGroup(src, skipSpaces(src, j));
          if (g) { css = latexLengthToCss(g.content); j = g.end; }
        } else {
          css = cmd.name === 'smallskip' ? '0.5em' : cmd.name === 'medskip' ? '1em' : '1.6em';
        }
        return { html: css ? `<div class="vspace" style="height:${css}"></div>` : '', end: j };
      }
      case 'hrule':
        return { html: '<hr class="rule-line">', end: cmd.end };
      case 'rule': {
        let j = skipSpaces(src, cmd.end);
        const wG = readGroup(src, j);
        if (!wG) return { html: '', end: cmd.end };
        const hG = readGroup(src, skipSpaces(src, wG.end));
        const width = latexLengthToCss(wG.content);
        return { html: width ? `<hr class="rule-line" style="width:${width};margin-left:0">` : '<hr class="rule-line">', end: hG ? hG.end : wG.end };
      }
      case 'newcommand':
      case 'renewcommand':
      case 'providecommand': {
        let j = cmd.end;
        if (src[j] === '*') j++;
        j = skipSpaces(src, j);
        if (src[j] === '{') { const g = readGroup(src, j); if (g) j = g.end; }
        else { const c = readCommand(src, j); if (c) j = c.end; }
        j = skipSpaces(src, j);
        if (src[j] === '[') { const b = readBracket(src, j); if (b) j = b.end; }
        j = skipSpaces(src, j);
        if (src[j] === '[') { const b = readBracket(src, j); if (b) j = b.end; }
        j = skipSpaces(src, j);
        if (src[j] === '{') { const g = readGroup(src, j); if (g) j = g.end; }
        return { html: '', end: j };
      }
      case 'newtheorem': {
        let j = skipSpaces(src, cmd.end);
        if (src[j] === '*') j++;
        j = skipSpaces(src, j);
        if (src[j] === '{') { const g = readGroup(src, j); if (g) j = g.end; }
        j = skipSpaces(src, j);
        if (src[j] === '[') { const b = readBracket(src, j); if (b) j = b.end; }
        j = skipSpaces(src, j);
        if (src[j] === '{') { const g = readGroup(src, j); if (g) j = g.end; }
        j = skipSpaces(src, j);
        if (src[j] === '[') { const b = readBracket(src, j); if (b) j = b.end; }
        return { html: '', end: j };
      }
      case 'setlength':
      case 'addtolength':
      case 'setcounter':
      case 'addtocounter': {
        let j = skipSpaces(src, cmd.end);
        if (src[j] === '{') { const g = readGroup(src, j); if (g) j = g.end; }
        j = skipSpaces(src, j);
        if (src[j] === '{') { const g = readGroup(src, j); if (g) j = g.end; }
        return { html: '', end: j };
      }
      case 'pagestyle':
      case 'thispagestyle': {
        const g = readGroup(src, skipSpaces(src, cmd.end));
        if (g && /^\s*empty\s*$/.test(g.content)) ctx.meta.pageNumbers = false;
        return { html: '', end: g ? g.end : cmd.end };
      }
      case 'title':
      case 'author':
      case 'date':
      case 'geometry':
      case 'bibliography':
      case 'bibliographystyle': {
        const g = readGroup(src, skipSpaces(src, cmd.end));
        return { html: '', end: g ? g.end : cmd.end };
      }
      case 'usepackage':
      case 'documentclass': {
        let j = skipSpaces(src, cmd.end);
        if (src[j] === '[') { const b = readBracket(src, j); if (b) j = b.end; }
        j = skipSpaces(src, j);
        if (src[j] === '{') { const g = readGroup(src, j); if (g) j = g.end; }
        return { html: '', end: j };
      }
      case 'input':
      case 'include': {
        const g = readGroup(src, skipSpaces(src, cmd.end));
        const file = g ? g.content.trim() : '';
        warn(ctx, `暂不加载外部文件 ${file}。`, i);
        return { html: `<p class="noindent"><span class="xref-missing">[外部文件未加载：${escapeHtml(file)}]</span></p>`, end: g ? g.end : cmd.end };
      }
      default:
        return { html: '', end: cmd.end };
    }
  }

  /* ------------------------------------------------------------
     Environments
     ------------------------------------------------------------ */
  const TRANSPARENT_ENVS = new Set([
    'small', 'footnotesize', 'scriptsize', 'tiny', 'large', 'Large', 'LARGE',
    'huge', 'Huge', 'itshape', 'bfseries', 'em', 'centering', 'raggedright',
    'raggedleft', 'sloppy', 'samepage', 'landscape'
  ]);

  function renderEnvironment(env, ctx) {
    const name = env.name;
    const base = name.replace(/\*$/, '');
    const star = name !== base || false;

    if (!name) return '';
    if (base === 'document') return renderBlocks(env.content, ctx);

    switch (base) {
      case 'itemize':
      case 'enumerate':
      case 'description':
        return renderList(base, env.content, ctx);
      case 'quote':
      case 'quotation':
        return `<blockquote>${renderBlocks(env.content, ctx)}</blockquote>`;
      case 'center':
        return `<div class="center">${renderBlocks(env.content, ctx)}</div>`;
      case 'flushleft':
        return `<div class="flushleft">${renderBlocks(env.content, ctx)}</div>`;
      case 'flushright':
        return `<div class="flushright">${renderBlocks(env.content, ctx)}</div>`;
      case 'abstract': {
        const heading = ctx.meta.chinese ? '摘要' : 'Abstract';
        return `<div class="abstract"><div class="abstract-heading">${heading}</div>${renderBlocks(env.content, ctx)}</div>`;
      }
      case 'figure':
        return renderFigure(env, ctx);
      case 'table':
        return renderTable(env, ctx);
      case 'tabular':
      case 'tabular*':
      case 'tabularx':
        return renderTabular(env, ctx);
      case 'equation':
      case 'displaymath':
      case 'math':
      case 'align':
      case 'align*':
      case 'flalign':
      case 'flalign*':
      case 'eqnarray':
      case 'eqnarray*':
      case 'gather':
      case 'gather*':
      case 'multline':
      case 'multline*':
      case 'split':
        return renderEquationEnv(env, ctx);
      case 'verbatim':
        return renderVerbatim(env.content, 'verbatim');
      case 'lstlisting':
        return renderVerbatim(env.content, env.opt || 'code');
      case 'comment':
        return '';
      case 'minipage': {
        const width = latexLengthToCss(env.arg || '');
        return `<div class="minipage"${width ? ` style="width:${width}"` : ''}>${renderBlocks(env.content, ctx)}</div>`;
      }
      case 'multicols': {
        const n = clamp(parseInt(env.arg, 10) || 2, 1, 4);
        return `<div class="multicols" style="column-count:${n}">${renderBlocks(env.content, ctx)}</div>`;
      }
      case 'titlepage':
        return `<div class="titlepage">${renderBlocks(env.content, ctx)}</div><div class="page-break"></div>`;
      case 'thebibliography':
        return renderBibliography(env, ctx);
      case 'tikzpicture':
        warnOnce(ctx, 'tikz', 'TikZ 图形在静态预览中显示为占位框。');
        return `<div class="figure-frame"><div class="figure-placeholder"><svg class="icon"><use href="#i-image"></use></svg><span class="ph-name">TikZ picture</span><span>静态预览暂不绘制 TikZ 图形</span></div></div>`;
      default:
        break;
    }

    if (ctx.theorems[base]) return renderTheorem(base, env, ctx);
    if (base === 'proof') return renderProof(env, ctx);
    if (TRANSPARENT_ENVS.has(base)) return renderBlocks(env.content, ctx);

    warnOnce(ctx, 'env-' + base, `暂不支持环境 ${base}，已按普通内容排版。`, env.start);
    return renderBlocks(env.content, ctx);
  }

  function splitItems(content) {
    const items = [];
    let start = 0;
    let brace = 0;
    let env = 0;
    let inMath = false;
    let current = null;
    let i = 0;
    const pushBody = (endIndex) => {
      if (!current) return;
      current.body = content.slice(current.bodyStart, endIndex);
      items.push(current);
      current = null;
    };
    while (i < content.length) {
      const ch = content[i];
      if (ch === '\\') {
        const cmd = readCommand(content, i);
        if (!cmd) { i++; continue; }
        if (cmd.name === 'begin') {
          env++;
        } else if (cmd.name === 'end') {
          env = Math.max(0, env - 1);
        } else if (cmd.name === 'item' && brace === 0 && env === 0 && !inMath) {
          pushBody(i);
          let j = cmd.end;
          let label = null;
          j = skipSpaces(content, j);
          if (content[j] === '[') {
            const b = readBracket(content, j);
            if (b) { label = b.content; j = b.end; }
          }
          current = { label, bodyStart: j, body: '' };
          start = j;
          i = j;
          continue;
        }
        i = cmd.end;
        continue;
      }
      if (ch === '{') brace++;
      else if (ch === '}') brace = Math.max(0, brace - 1);
      else if (ch === '$') inMath = !inMath;
      i++;
    }
    pushBody(content.length);
    return items;
  }

  function renderList(kind, content, ctx) {
    const items = splitItems(content);
    if (!items.length) return '';
    if (kind === 'description') {
      const rows = items.map(item => {
        const label = item.label != null ? renderInline(item.label, ctx) : '';
        return `<dt>${label}</dt><dd>${renderBlocks(item.body, ctx)}</dd>`;
      }).join('');
      return `<dl>${rows}</dl>`;
    }
    const tag = kind === 'enumerate' ? 'ol' : 'ul';
    const rows = items.map(item => {
      const label = item.label != null ? `<span class="item-label">${renderInline(item.label, ctx)}</span>` : '';
      return `<li>${label}${renderBlocks(item.body, ctx)}</li>`;
    }).join('');
    return `<${tag}>${rows}</${tag}>`;
  }

  function renderTheorem(name, env, ctx) {
    const info = ctx.theorems[name];
    let number = '';
    if (info.numbered !== false) {
      const counter = info.counter || name;
      ctx.theoremCounters[counter] = (ctx.theoremCounters[counter] || 0) + 1;
      number = String(ctx.theoremCounters[counter]);
    }
    const ids = extractLabels(env.content);
    const id = 'thm-' + name + '-' + (number || Math.random().toString(36).slice(2, 6));
    if (number) ctx.lastAnchor = { type: 'theorem', number, id };
    ids.labels.forEach(key => registerLabel(ctx, key, { type: 'theorem', number, id }));
    const title = ctx.meta.chinese && info.titleZh ? info.titleZh : info.title;
    const optional = env.opt
      ? (ctx.meta.chinese ? `（${renderInline(env.opt, ctx)}）` : ` (${renderInline(env.opt, ctx)})`)
      : '';
    const period = ctx.meta.chinese ? '' : '.';
    const head = `${escapeHtml(title)}${number ? ' ' + escapeHtml(number) : ''}${optional}${period}`;
    return `<div class="theorem" id="${escapeHtml(id)}"><span class="theorem-head">${head}</span>${renderBlocks(ids.text, ctx)}</div>`;
  }

  function renderProof(env, ctx) {
    const ids = extractLabels(env.content);
    const optional = env.opt
      ? (ctx.meta.chinese ? `（${renderInline(env.opt, ctx)}）` : ` (${renderInline(env.opt, ctx)})`)
      : '';
    const label = ctx.meta.chinese ? '证明' : 'Proof';
    const period = ctx.meta.chinese ? '' : '.';
    return `<div class="proof"><span class="proof-head">${label}${optional}${period}</span>${renderBlocks(ids.text, ctx)}<span class="qed">□</span></div>`;
  }

  function renderFigure(env, ctx) {
    let content = env.content;
    const cap = locateCommand(content, 'caption');
    let caption = null;
    if (cap) {
      content = removeRange(content, cap.start, cap.end);
      caption = cap;
    }
    const labelInfo = extractLabels(content);
    content = labelInfo.text;
    const graphics = locateCommand(content, 'includegraphics');
    const centered = content.replace(/\\centering\b/g, '').trim();

    let imageHtml = '';
    if (graphics) {
      imageHtml = renderImage(graphics.arg || '', graphics.opt || '', ctx, false);
    } else if (centered) {
      imageHtml = `<div class="figure-frame">${renderBlocks(centered, ctx)}</div>`;
    } else {
      imageHtml = `<div class="figure-frame"><div class="figure-placeholder"><svg class="icon"><use href="#i-image"></use></svg><span class="ph-name">figure</span><span>在源文件中使用 \\includegraphics 放置图片</span></div></div>`;
    }

    let number = '';
    let captionHtml = '';
    if (caption) {
      if (!cap.star) {
        ctx.counters.figure++;
        number = String(ctx.counters.figure);
      }
      const id = number ? 'fig-' + number : 'fig-x-' + Math.random().toString(36).slice(2, 6);
      if (number) ctx.lastAnchor = { type: 'figure', number, id };
      labelInfo.labels.forEach(key => registerLabel(ctx, key, { type: 'figure', number, id }));
      const capLabel = number
        ? (ctx.meta.chinese ? `图 ${number}` : `Figure ${number}:`)
        : '';
      const capSep = capLabel ? (ctx.meta.chinese ? '　' : ' ') : '';
      captionHtml = `<div class="figure-caption">${capLabel ? `<span class="cap-label">${capLabel}</span>${capSep}` : ''}${renderInline(caption.arg || '', ctx)}</div>`;
      return `<div class="float-float" id="${escapeHtml(id)}">${imageHtml}${captionHtml}</div>`;
    }
    return `<div class="float-float">${imageHtml}</div>`;
  }

  function renderTable(env, ctx) {
    let content = env.content;
    const cap = locateCommand(content, 'caption');
    let caption = null;
    if (cap) {
      content = removeRange(content, cap.start, cap.end);
      caption = cap;
    }
    const labelInfo = extractLabels(content);
    content = labelInfo.text.replace(/\\centering\b/g, '');
    const body = renderBlocks(content, ctx);

    let number = '';
    let captionHtml = '';
    let id = '';
    if (caption) {
      if (!cap.star) {
        ctx.counters.table++;
        number = String(ctx.counters.table);
      }
      id = number ? 'tab-' + number : 'tab-x-' + Math.random().toString(36).slice(2, 6);
      if (number) ctx.lastAnchor = { type: 'table', number, id };
      labelInfo.labels.forEach(key => registerLabel(ctx, key, { type: 'table', number, id }));
      const capLabel = number
        ? (ctx.meta.chinese ? `表 ${number}` : `Table ${number}:`)
        : '';
      const capSep = capLabel ? (ctx.meta.chinese ? '　' : ' ') : '';
      captionHtml = `<div class="table-caption">${capLabel ? `<span class="cap-label">${capLabel}</span>${capSep}` : ''}${renderInline(caption.arg || '', ctx)}</div>`;
    }
    return `<div class="float-float table-float"${id ? ` id="${escapeHtml(id)}"` : ''}>${captionHtml}<div class="table-scroll">${body}</div></div>`;
  }

  function splitTableRows(src) {
    const rows = [];
    let start = 0;
    let brace = 0;
    let env = 0;
    let inMath = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '%') {
        const nl = src.indexOf('\n', i);
        if (nl === -1) break;
        i = nl;
        continue;
      }
      if (ch === '\\') {
        const cmd = readCommand(src, i);
        if (!cmd) { i++; continue; }
        if (cmd.name === 'begin') env++;
        else if (cmd.name === 'end') env = Math.max(0, env - 1);
        else if ((cmd.name === '\\' || cmd.name === 'tabularnewline') && brace === 0 && env === 0 && !inMath) {
          let j = cmd.end;
          if (src[j] === '*') j++;
          j = skipSpaces(src, j);
          if (src[j] === '[') {
            const b = readBracket(src, j);
            if (b) j = b.end;
          }
          rows.push(src.slice(start, i));
          start = j;
          i = j - 1;
          continue;
        }
        i = cmd.end - 1;
        continue;
      }
      if (ch === '{') brace++;
      else if (ch === '}') brace = Math.max(0, brace - 1);
      else if (ch === '$') inMath = !inMath;
    }
    rows.push(src.slice(start));
    return rows;
  }

  function splitTableCells(src) {
    const cells = [];
    let start = 0;
    let brace = 0;
    let env = 0;
    let inMath = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (ch === '\\') {
        const cmd = readCommand(src, i);
        if (!cmd) { i++; continue; }
        if (cmd.name === 'begin') env++;
        else if (cmd.name === 'end') env = Math.max(0, env - 1);
        i = cmd.end - 1;
        continue;
      }
      if (ch === '{') brace++;
      else if (ch === '}') brace = Math.max(0, brace - 1);
      else if (ch === '$') inMath = !inMath;
      else if (ch === '&' && brace === 0 && env === 0 && !inMath) {
        cells.push(src.slice(start, i));
        start = i + 1;
      }
    }
    cells.push(src.slice(start));
    return cells;
  }

  function parseColSpec(spec) {
    const columns = [];
    let vertical = false;
    let i = 0;
    while (i < spec.length) {
      const ch = spec[i];
      if (ch === '|') { vertical = true; i++; continue; }
      if (ch === 'l' || ch === 'c' || ch === 'r') {
        columns.push({ align: ch === 'l' ? 'left' : ch === 'c' ? 'center' : 'right' });
        i++;
        continue;
      }
      if (ch === 'p' || ch === 'm' || ch === 'b') {
        let j = skipSpaces(spec, i + 1);
        if (spec[j] === '{') {
          const g = readGroup(spec, j);
          columns.push({ align: ch === 'c' ? 'center' : ch === 'r' ? 'right' : 'left', width: g ? latexLengthToCss(g.content) : null });
          i = g ? g.end : j;
          continue;
        }
        columns.push({ align: 'left' });
        i++;
        continue;
      }
      if (ch === '@' || ch === '!' || ch === '>' || ch === '<') {
        let j = skipSpaces(spec, i + 1);
        if (spec[j] === '{') {
          const g = readGroup(spec, j);
          i = g ? g.end : j;
          continue;
        }
        i++;
        continue;
      }
      if (ch === '*') {
        let j = skipSpaces(spec, i + 1);
        const nG = spec[j] === '{' ? readGroup(spec, j) : null;
        if (nG) {
          j = skipSpaces(spec, nG.end);
          const specG = spec[j] === '{' ? readGroup(spec, j) : null;
          if (specG) {
            const repeated = parseColSpec(specG.content).columns;
            const n = clamp(parseInt(nG.content, 10) || 1, 1, 20);
            for (let k = 0; k < n; k++) columns.push(...repeated);
            i = specG.end;
            continue;
          }
        }
      }
      i++;
    }
    if (!columns.length) columns.push({ align: 'left' });
    return { columns, vertical };
  }

  function renderTabular(env, ctx) {
    const base = env.name.replace(/\*$/, '');
    const spec = (env.name === 'tabular*' || base === 'tabularx') ? (env.arg2 || env.arg || '') : (env.arg || '');
    const { columns, vertical } = parseColSpec(spec);
    let content = env.content;
    const rows = splitTableRows(content);
    const hasBooktabs = /\\(?:toprule|midrule|bottomrule|cmidrule)/.test(content);
    let pendingRule = false;
    const rowHtml = [];

    const ruleRe = /\\(?:toprule|midrule|bottomrule|hline|cline\s*\{[^{}]*\}|cmidrule(?:\([^)]*\))?\s*\{[^{}]*\}|arrayrulecolor\s*\{[^{}]*\})/g;

    rows.forEach(rawRow => {
      let row = rawRow.replace(/%.*$/gm, '').trim();
      if (!row) return;
      const before = row;
      const hasRule = ruleRe.test(before);
      ruleRe.lastIndex = 0;
      row = row.replace(ruleRe, '').trim();
      if (hasRule) pendingRule = true;
      if (!row) return;

      const cells = splitTableCells(row);
      if (!cells.length || (cells.length === 1 && !cells[0].trim())) return;
      let colIndex = 0;
      let cellsHtml = '';
      for (const rawCell of cells) {
        let cell = rawCell.trim();
        let colspan = 1;
        let align = columns[colIndex] ? columns[colIndex].align : 'left';
        const multi = cell.match(/^\\multicolumn\s*\{\s*(\d+)\s*\}\s*\{([^{}]*)\}\s*\{([\s\S]*)\}$/);
        if (multi) {
          colspan = clamp(parseInt(multi[1], 10) || 1, 1, columns.length || 8);
          const specAlign = multi[2];
          if (/[c]/.test(specAlign)) align = 'center';
          else if (/[r]/.test(specAlign)) align = 'right';
          else if (/[l]/.test(specAlign)) align = 'left';
          cell = multi[3];
        }
        const content = renderInline(cell, ctx);
        cellsHtml += `<td colspan="${colspan}" class="cell-${align}">${content}</td>`;
        colIndex += colspan;
      }
      while (colIndex < columns.length) {
        const align = columns[colIndex] ? columns[colIndex].align : 'left';
        cellsHtml += `<td class="cell-${align}"></td>`;
        colIndex++;
      }
      rowHtml.push(`<tr${pendingRule ? ' class="has-midrule"' : ''}>${cellsHtml}</tr>`);
      pendingRule = false;
    });

    if (!rowHtml.length) return `<div class="figure-placeholder">空表格</div>`;
    const hasBottomRule = pendingRule;
    const colgroup = columns.map(col => `<col${col.width ? ` style="width:${col.width}"` : ''}>`).join('');
    return `<table class="tabular${hasBooktabs ? ' booktabs' : ''}${vertical ? ' with-vertical' : ''}${hasBottomRule ? ' has-bottom-rule' : ''}"><colgroup>${colgroup}</colgroup><tbody>${rowHtml.join('')}</tbody></table>`;
  }

  function renderEquationEnv(env, ctx) {
    const base = env.name.replace(/\*$/, '');
    const starred = env.name !== base || base === 'displaymath' || base === 'math' || base === 'split';
    let content = env.content;
    const labels = extractLabels(content);
    content = cleanMath(labels.text);
    if (!content) return '';
    let numbered = !starred && ['equation', 'align', 'flalign', 'eqnarray', 'gather', 'multline'].includes(base);
    let number = '';
    let id = '';
    if (numbered) {
      ctx.counters.equation++;
      number = String(ctx.counters.equation);
      id = 'eq-' + number;
      ctx.lastAnchor = { type: 'equation', number, id };
      labels.labels.forEach(key => registerLabel(ctx, key, { type: 'equation', number, id }));
    } else {
      id = 'eq-x-' + Math.random().toString(36).slice(2, 6);
      labels.labels.forEach(key => registerLabel(ctx, key, { type: 'equation', number: '', id }));
    }

    let tex = content;
    if (base === 'align' || base === 'flalign' || base === 'eqnarray' || base === 'split') {
      tex = '\\begin{aligned}' + content + '\\end{aligned}';
    } else if (base === 'gather' || base === 'multline') {
      tex = '\\begin{gathered}' + content + '\\end{gathered}';
    }
    const html = renderMath(tex, true, ctx);
    if (!numbered) {
      return `<div class="math-display" id="${escapeHtml(id)}">${html}</div>`;
    }
    return `<div class="equation-row" id="${escapeHtml(id)}"><div class="eq-body">${html}</div><span class="eq-number">(${escapeHtml(number)})</span></div>`;
  }

  function renderVerbatim(content) {
    return `<div class="verbatim-wrap"><pre class="code-block">${escapeHtml(content.replace(/^\n+|\n+$/g, ''))}</pre></div>`;
  }

  function renderBibliography(env, ctx) {
    const items = [];
    const re = /\\bibitem\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}/g;
    let match;
    let lastIndex = 0;
    while ((match = re.exec(env.content))) {
      if (items.length) {
        items[items.length - 1].body = env.content.slice(lastIndex, match.index).trim();
      }
      items.push({ label: match[1] || String(items.length + 1), key: match[2], body: '', start: re.lastIndex });
      lastIndex = re.lastIndex;
    }
    if (items.length) items[items.length - 1].body = env.content.slice(lastIndex).trim();
    const html = items.map(item => `<div class="bibitem"><span class="bib-label">[${escapeHtml(item.label)}]</span> ${renderInline(item.body, ctx)}</div>`).join('');
    return `<div class="bibliography">${html}</div>`;
  }

  /* ------------------------------------------------------------
     Compile
     ------------------------------------------------------------ */
  function compileLatex(rawSource) {
    const t0 = performance.now();
    const src = String(rawSource).replace(/\r\n?/g, '\n');
    const doc = splitDocument(src);
    const ctx = createContext(src, doc.bodyOffset);
    if (!doc.found) {
      warnOnce(ctx, 'fragment', '未找到 \\begin{document}，已按片段模式排版全文。');
    }
    if (doc.found && !doc.closed) {
      warnOnce(ctx, 'no-end', '未找到 \\end{document}，已排版至文件末尾。');
    }
    parsePreamble(doc.found ? doc.preamble : '', ctx);
    if (!ctx.meta.chinese && /[\u3400-\u9fff]/.test(ctx.meta.title + doc.body)) {
      ctx.meta.chinese = true;
      ctx.meta.lineHeight = Math.max(ctx.meta.lineHeight, 1.58);
    }
    let body = doc.body;
    if (!doc.found) {
      // Fragment mode: quietly drop common preamble-only lines so snippets still look right.
      body = body.replace(/\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g, '');
      body = body.replace(/\\usepackage\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g, '');
      body = body.replace(/\\geometry\s*\{[^}]*\}/g, '');
      body = body.replace(/\\title\s*\{[^}]*\}/g, '');
      body = body.replace(/\\author\s*\{[^}]*\}/g, '');
      body = body.replace(/\\date\s*\{[^}]*\}/g, '');
      body = body.replace(/\\begin\s*\{document\}/g, '').replace(/\\end\s*\{document\}/g, '');
    }
    body = expandMacros(body, ctx.macros, 0);
    let html = renderBlocks(body, ctx);
    html = html.replace(TOC_TOKEN, renderToc(ctx));
    html += renderEndnotes(ctx);
    return {
      html,
      ctx,
      meta: ctx.meta,
      warnings: ctx.warnings,
      elapsed: performance.now() - t0
    };
  }

  function buildLogEntries(issues) {
    if (!issues.length) {
      return '<div class="log-empty">没有警告或错误，排版已完成。</div>';
    }
    return issues.map(issue => {
      const isError = issue.type === 'error';
      const lineBtn = issue.line
        ? `<button class="log-line" type="button" data-line="${issue.line}" title="跳转到第 ${issue.line} 行">Ln ${issue.line}</button>`
        : '';
      return `<div class="log-entry${isError ? ' error' : ''}">
        <span class="log-icon"><svg class="icon icon-sm"><use href="#i-warn"></use></svg></span>
        <div class="log-text">${escapeHtml(issue.message)}</div>
        ${lineBtn}
      </div>`;
    }).join('');
  }

  function updateLogPanel(issues) {
    state.currentIssues = issues;
    const errors = issues.filter(issue => issue.type === 'error').length;
    const count = issues.length;
    els.issueCount.textContent = String(count);
    els.logBtn.classList.toggle('has-issues', count > 0 && errors === 0);
    els.logBtn.classList.toggle('has-errors', errors > 0);
    els.logBtn.title = count ? `${count} 条编译提示` : '没有编译提示';
    els.logCount.textContent = count + ' 条';
    els.logList.innerHTML = buildLogEntries(issues);
    elToggleLog(state.logOpen);
  }

  function elToggleLog(show) {
    state.logOpen = !!show;
    els.logPopover.hidden = !state.logOpen;
  }

  function compileNow() {
    if (state.composing) return;
    clearTimeout(state.compileTimer);
    const token = ++state.compileToken;
    const snapshot = els.source.value;
    if (!snapshot.trim()) {
      setCompileState('idle');
      els.pages.innerHTML = '';
      resetEmptyState();
      els.emptyPreview.hidden = false;
      els.pageCount.textContent = '0 页';
      els.compileTime.textContent = '– ms';
      state.currentPage = 1;
      state.pageCountValue = 0;
      updatePageNav(0);
      updateLogPanel([]);
      return;
    }
    setCompileState('compiling');
    requestAnimationFrame(() => {
      if (token !== state.compileToken) return;
      const started = performance.now();
      try {
        const result = compileLatex(snapshot);
        if (token !== state.compileToken) return;
        const restoreScrollTop = els.pagesScroll.scrollTop;
        const restoreScrollLeft = els.pagesScroll.scrollLeft;
        state.lastResult = result;
        applyPageStyles(result.meta);
        const count = paginate(result.html, result.meta);
        const ms = Math.max(1, Math.round(performance.now() - started));
        els.pageCount.textContent = count + ' 页';
        els.compileTime.textContent = ms + ' ms';
        restorePreviewViewport(restoreScrollTop, restoreScrollLeft, count);
        const issues = result.warnings.slice();
        updateLogPanel(issues);
        setCompileState('success', { warnings: issues.length });
        if (els.source.value !== snapshot) scheduleCompile(150);
      } catch (err) {
        console.error(err);
        if (token !== state.compileToken) return;
        const issue = { type: 'error', message: '编译过程中出现异常：' + (err && err.message ? err.message : String(err)), line: null };
        updateLogPanel([issue]);
        setCompileState('error');
        if (!els.pages.children.length) {
          showEmptyError(issue.message);
        }
      }
    });
  }

  /* ------------------------------------------------------------
     Events
     ------------------------------------------------------------ */
  function bindEvents() {
    // Editor input / selection
    els.source.addEventListener('input', () => {
      scheduleRefresh();
      updateCaretUI();
      if (!state.composing) scheduleCompile();
      scheduleSave();
    });
    els.source.addEventListener('scroll', syncEditorScroll, { passive: true });
    els.source.addEventListener('click', updateCaretUI);
    els.source.addEventListener('keyup', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) updateCaretUI();
    });
    els.source.addEventListener('select', updateCaretUI);
    els.source.addEventListener('focus', () => els.editorShell.classList.add('is-focused'));
    els.source.addEventListener('blur', () => els.editorShell.classList.remove('is-focused'));
    els.source.addEventListener('compositionstart', () => {
      state.composing = true;
      els.editorShell.classList.add('is-composing');
    });
    els.source.addEventListener('compositionend', () => {
      state.composing = false;
      els.editorShell.classList.remove('is-composing');
      scheduleRefresh();
      scheduleCompile(120);
    });

    els.source.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const meta = e.ctrlKey || e.metaKey;
      if (meta && e.key === 'Enter') {
        e.preventDefault();
        compileNow();
        showToast('已重新编译');
        return;
      }
      if (meta && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        downloadSource();
        return;
      }
      if (meta && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        insertSnippet('bold');
        return;
      }
      if (meta && (e.key === 'i' || e.key === 'I')) {
        e.preventDefault();
        insertSnippet('italic');
        return;
      }
      if (meta && e.key === '/') {
        e.preventDefault();
        toggleComment();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        indentSelection(e.shiftKey);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        autoIndentNewline();
        return;
      }
      if (e.key === 'Escape') {
        elToggleLog(false);
      }
    });

    // Toolbar
    $$('.tool-btn').forEach(btn => {
      btn.addEventListener('click', () => insertSnippet(btn.dataset.insert));
    });
    els.recompileBtn.addEventListener('click', () => compileNow());

    // Top bar
    els.themeBtn.addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });
    $('#openBtn').addEventListener('click', () => els.fileInput.click());
    $('#downloadTexBtn').addEventListener('click', downloadSource);
    $('#exportPdfBtn').addEventListener('click', exportPdf);
    els.downloadPdfBtn.addEventListener('click', exportPdf);
    els.fileInput.addEventListener('change', async () => {
      const file = els.fileInput.files && els.fileInput.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        setSource(text);
        showToast('已打开 ' + file.name);
      } catch (err) {
        showToast('文件读取失败', 'warn');
      }
      els.fileInput.value = '';
    });

    els.templateSelect.addEventListener('change', () => {
      const id = els.templateSelect.value;
      els.templateSelect.value = '';
      if (!id) return;
      const tpl = templates[id];
      if (tpl == null) return;
      const names = { article: '中文论文', math: '数学笔记', letter: '简约信件', blank: '空白文档' };
      setSource(tpl);
      showToast('已载入「' + (names[id] || id) + '」示例');
    });

    // Zoom & PDF viewing
    $('#zoomIn').addEventListener('click', () => setZoom(state.zoom + 0.1, false));
    $('#zoomOut').addEventListener('click', () => setZoom(state.zoom - 0.1, false));
    els.fitBtn.addEventListener('click', () => fitPreview(true, 'width'));
    els.fitPageBtn.addEventListener('click', () => fitPreview(true, 'page'));
    els.pagesScroll.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom(state.zoom + (e.deltaY < 0 ? 0.08 : -0.08), false);
    }, { passive: false });

    els.pagesScroll.addEventListener('scroll', () => {
      if (state.pageScrollFrame) return;
      state.pageScrollFrame = requestAnimationFrame(() => {
        state.pageScrollFrame = 0;
        updateCurrentPageFromScroll();
      });
    }, { passive: true });

    els.prevPage.addEventListener('click', () => scrollToPage(state.currentPage - 1, 'smooth'));
    els.nextPage.addEventListener('click', () => scrollToPage(state.currentPage + 1, 'smooth'));
    els.pageInput.addEventListener('focus', () => els.pageInput.select());
    els.pageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitPageInput();
      } else if (e.key === 'Escape') {
        els.pageInput.value = String(state.pageCountValue ? state.currentPage : 0);
        els.pageInput.blur();
      }
    });
    els.pageInput.addEventListener('blur', () => {
      els.pageInput.value = String(state.pageCountValue ? state.currentPage : 0);
    });

    els.fullscreenBtn.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', updateFullscreenUI);

    // Log
    els.logBtn.addEventListener('click', () => elToggleLog(!state.logOpen));
    els.logClose.addEventListener('click', () => elToggleLog(false));
    els.logList.addEventListener('click', (e) => {
      const btn = e.target.closest('.log-line');
      if (!btn) return;
      jumpToLine(parseInt(btn.dataset.line, 10));
      elToggleLog(false);
    });

    // Splitter
    const splitter = els.splitter;
    let dragging = false;
    let dragStartX = 0;
    let dragStartWidth = 0;
    splitter.addEventListener('pointerdown', (e) => {
      dragging = true;
      dragStartX = e.clientX;
      dragStartWidth = els.editorPane.getBoundingClientRect().width;
      splitter.classList.add('dragging');
      document.body.classList.add('is-resizing');
      splitter.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    splitter.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      applySplit(dragStartWidth + (e.clientX - dragStartX), false);
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      splitter.classList.remove('dragging');
      document.body.classList.remove('is-resizing');
      try { localStorage.setItem(STORAGE.split, String(state.splitPct)); } catch (err) { /* noop */ }
      if (state.fit) fitPreview(false, state.fitMode);
    };
    splitter.addEventListener('pointerup', endDrag);
    splitter.addEventListener('pointercancel', endDrag);
    splitter.addEventListener('dblclick', () => applySplit(els.workspace.getBoundingClientRect().width * 0.48));
    splitter.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const current = els.editorPane.getBoundingClientRect().width;
      applySplit(current + (e.key === 'ArrowRight' ? 24 : -24));
    });

    // Resize
    let resizeTimer = 0;
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          state.lineHeight = getLineHeight();
          syncScrollbarMetrics();
          if (state.fit) fitPreview(false, state.fitMode);
          updateCurrentLine();
        }, 70);
      });
      ro.observe(els.previewPane);
      ro.observe(els.editorBody);
    }
    window.addEventListener('resize', () => {
      state.lineHeight = getLineHeight();
      syncScrollbarMetrics();
      if (state.fit) fitPreview(false, state.fitMode);
      updateCurrentLine();
    });

    // Global shortcuts & print
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (els.previewPane.classList.contains('is-pseudo-fullscreen')) {
        els.previewPane.classList.remove('is-pseudo-fullscreen');
        updateFullscreenUI();
        return;
      }
      elToggleLog(false);
    });
    window.addEventListener('beforeprint', () => {
      if (state.fit) {
        // Print CSS resets zoom; nothing else is needed.
      }
    });
  }

  boot();
})();

