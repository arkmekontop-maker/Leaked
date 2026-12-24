/* LeakedWiki.site — small, safe Markdown renderer with [[wiki links]] */
(function () {
  'use strict';
  const A = (window.Atlas = window.Atlas || {});
  const esc = A.util.esc;

  function render(body, resolve) {
    let src = String(body == null ? '' : body).replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
    if (!src.trim()) return '<p class="md-empty">Nothing here yet — switch to <b>Edit</b> to write, or use <b>＋ Link</b> to connect an entity.</p>';

    const tokens = [];
    const stash = (html) => {
      tokens.push(html);
      return '\u0000' + (tokens.length - 1) + '\u0000';
    };

    // Fenced code blocks
    src = src.replace(/```([\w+-]*)[ \t]*\n([\s\S]*?)```/g, (m, lang, code) => {
      return stash('<pre class="md-code"><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>');
    });

    // Inline code
    src = src.replace(/`([^`\n]+)`/g, (m, code) => stash('<code>' + esc(code) + '</code>'));

    // Images
    src = src.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (m, alt, url) => {
      return stash('<a class="md-img-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"><img class="md-img" src="' + esc(url) + '" alt="' + esc(alt) + '" loading="lazy" referrerpolicy="no-referrer"></a>');
    });

    // Markdown links
    src = src.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => {
      return stash('<a class="md-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>');
    });

    // Wiki links: [[Target]], [[Target|relation]], [[Target#Heading|label]]
    src = src.replace(/\[\[([^\[\]\n]+?)\]\]/g, (m, inner) => {
      let target = inner;
      let label = '';
      const pipe = inner.indexOf('|');
      if (pipe !== -1) {
        target = inner.slice(0, pipe);
        label = inner.slice(pipe + 1).trim();
      }
      target = target.split('#')[0].trim();
      if (!target) return m;
      const hit = resolve ? resolve(target) : null;
      const title = hit ? hit.title : target;
      const cls = hit ? 'wikilink' : 'wikilink unresolved';
      const isRelation = label && label.toLowerCase() !== target.toLowerCase() && label.toLowerCase() !== title.toLowerCase();
      const rel = isRelation ? '<span class="wl-rel">' + esc(label) + '</span>' : '';
      const tip = hit ? 'Open ' + hit.title : 'Missing note — click to create';
      return stash('<a href="#" class="' + cls + '" data-target="' + esc(target) + '" title="' + esc(tip) + '"><span class="wl-target">' + esc(title) + '</span>' + rel + '</a>');
    });

    // Bare URLs
    src = src.replace(/(^|[\s(])(https?:\/\/[^\s<>"'\u0000]+)/g, (m, pre, url) => {
      let trail = '';
      const mm = url.match(/[.,;:!?]+$/);
      if (mm) {
        trail = mm[0];
        url = url.slice(0, -trail.length);
      }
      return pre + stash('<a class="md-link" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' + esc(url) + '</a>') + trail;
    });

    // Escape everything that is left
    let html = esc(src);

    // Inline formatting
    html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    html = html.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    html = html.replace(/==([^=\n]+)==/g, '<mark>$1</mark>');
    html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    html = html.replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');

    // Block parsing
    const lines = html.split('\n');
    const out = [];
    let para = [];
    let list = null;
    let quote = [];

    const flushPara = () => {
      if (para.length) { out.push('<p>' + para.join('<br>') + '</p>'); para = []; }
    };
    const flushList = () => {
      if (list) {
        out.push('<' + list.tag + '>' + list.items.map((i) => '<li>' + i + '</li>').join('') + '</' + list.tag + '>');
        list = null;
      }
    };
    const flushQuote = () => {
      if (quote.length) {
        out.push('<blockquote>' + quote.map((q) => '<p>' + q + '</p>').join('') + '</blockquote>');
        quote = [];
      }
    };
    const flushAll = () => { flushPara(); flushList(); flushQuote(); };

    const blockTokenRe = /^\u0000(\d+)\u0000$/;

    for (const rawLine of lines) {
      const line = rawLine.replace(/\s+$/, '');
      const trim = line.trim();

      if (!trim) { flushAll(); continue; }

      const tm = trim.match(blockTokenRe);
      if (tm && /^<pre/.test(tokens[+tm[1]] || '')) {
        flushAll();
        out.push(trim);
        continue;
      }

      const hm = trim.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        flushAll();
        const lvl = Math.min(5, hm[1].length + 1);
        out.push('<h' + lvl + '>' + hm[2] + '</h' + lvl + '>');
        continue;
      }

      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trim)) {
        flushAll();
        out.push('<hr>');
        continue;
      }

      // Quote (">" is already HTML-escaped to "&gt;" at this point)
      const qm = trim.match(/^(?:&gt;|>)\s?(.*)$/);
      if (qm) {
        flushPara(); flushList();
        quote.push(qm[1] || '&nbsp;');
        continue;
      }

      // Task item
      const taskm = trim.match(/^[-*+]\s+\[([ xX])\]\s+(.*)$/);
      if (taskm) {
        flushPara(); flushQuote();
        if (!list || list.tag !== 'ul' || !list.task) {
          flushList();
          list = { tag: 'ul', task: true, items: [] };
        }
        const done = taskm[1].toLowerCase() === 'x';
        list.items.push('<span class="task ' + (done ? 'done' : '') + '">' + (done ? '☑' : '☐') + '</span> <span class="task-text' + (done ? ' done' : '') + '">' + taskm[2] + '</span>');
        continue;
      }

      // Unordered list
      const ulm = trim.match(/^[-*+]\s+(.*)$/);
      if (ulm) {
        flushPara(); flushQuote();
        if (!list || list.tag !== 'ul' || list.task) {
          flushList();
          list = { tag: 'ul', task: false, items: [] };
        }
        list.items.push(ulm[1]);
        continue;
      }

      // Ordered list
      const olm = trim.match(/^\d+[.)]\s+(.*)$/);
      if (olm) {
        flushPara(); flushQuote();
        if (!list || list.tag !== 'ol') {
          flushList();
          list = { tag: 'ol', items: [] };
        }
        list.items.push(olm[1]);
        continue;
      }

      // Paragraph text
      flushList(); flushQuote();
      para.push(trim);
    }
    flushAll();

    const restored = out.join('\n').replace(/\u0000(\d+)\u0000/g, (m, i) => (tokens[+i] !== undefined ? tokens[+i] : ''));
    return restored;
  }

  function plainText(body) {
    return String(body || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$1 ($2)')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/[#>*_`~=-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  A.md = { render, plainText };
})();
