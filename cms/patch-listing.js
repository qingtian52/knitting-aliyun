/* 一次性补丁：重写 renderIdeas / renderWhatsOn 为统一列表页版式（图2） */
const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, 'lib', 'generator.js');
let s = fs.readFileSync(file, 'utf8');

/* ---- 1) 插入公共构件 ---- */
const anchor1 = '/* ---------- IDEAS 页：观看/阅读/对话/聆听 四分类，列表式排版（标题下划线） ---------- */';
const common = `/* ---------- 列表页公共构件：卡片（图2：图在上+标题+灰色分类）与卡片级过滤 ---------- */
function listingCards(cats, lang) {
  const out = [];
  for (const { cat, all } of cats) {
    const label = lang === 'zh' ? cat.zh : cat.en;
    for (const a of all) {
      const href = detailHref(a.slug, lang);
      out.push([
        '        <article class="card kc-card" data-kc-cat="' + cat.key + '">',
        \`          <a class="img-box r-43" href="\${escAttr(href)}"><img src="\${escAttr(a.cover)}" alt="\${escAttr(a.title)}" loading="lazy"></a>\`,
        \`          <h3 class="card-title"><a href="\${escAttr(href)}">\${esc(a.title)}</a></h3>\`,
        \`          <p class="card-sub">\${esc(label)}</p>\`,
        '        </article>'
      ].join('\n'));
    }
  }
  return out.join('\n');
}
function listingFilterScript(sectionId) {
  return \`
    <script>
/* 分类过滤：点击标签只显示对应分类卡片；栏目标签对齐首行卡片图片中线 */
(function () {
  var tabs = document.querySelectorAll('.kc-ideas-tabs a[data-cat]');
  var cards = document.querySelectorAll('\${sectionId} .kc-card[data-kc-cat]');
  tabs.forEach(function (t) {
    t.addEventListener('click', function (e) {
      e.preventDefault();
      tabs.forEach(function (x) { x.classList.toggle('on', x === t); });
      var key = t.getAttribute('data-cat');
      cards.forEach(function (c) {
        c.style.display = (key === 'all' || c.getAttribute('data-kc-cat') === key) ? '' : 'none';
      });
      alignRail();
    });
  });
  function alignRail() {
    var row = document.querySelector('\${sectionId}');
    var label = row ? row.querySelector('.rail-label') : null;
    if (!label || !row || window.innerWidth <= 720) { if (label) label.style.marginTop = ''; return; }
    var img = row.querySelector('.kc-card .img-box');
    if (!img) { label.style.marginTop = ''; return; }
    var railTop = row.querySelector('.rail').getBoundingClientRect().top;
    var ir = img.getBoundingClientRect();
    var center = ir.top + ir.height / 2 - railTop;
    label.style.marginTop = (center - label.offsetHeight / 2) + 'px';
  }
  alignRail();
  window.addEventListener('resize', alignRail);
  window.addEventListener('load', alignRail);
})();
    </script>\`;
}

` + anchor1;
if (!s.includes(anchor1)) { console.log('ANCHOR1 NOT FOUND'); process.exit(1); }
s = s.replace(anchor1, common);

/* ---- 2) 重写 renderIdeas 主体（4 分类，单栅格混排） ---- */
const iStart = s.indexOf('function renderIdeas(lang, articles) {');
const iEnd = s.indexOf('/* ---------- WHAT\'S ON 页', iStart);
if (iStart === -1 || iEnd === -1) { console.log('renderIdeas bounds NOT FOUND', iStart, iEnd); process.exit(1); }
const newIdeas = `function renderIdeas(lang, articles) {
  const file = lang === 'zh' ? path.join('zh', 'ideas.html') : 'ideas.html';
  if (!fs.existsSync(path.join(ROOT, file))) return;
  backupOnce(file);
  let html = read(file);
  const START = '<!--KC-CMS:START:ideas-->';
  const END = '<!--KC-CMS:END:ideas-->';
  const reBlock = new RegExp('\\\\n?' + START.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&') + '[\\\\s\\\\S]*?' + END.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&') + '\\\\n?');
  html = html.replace(reBlock, '');
  html = html.replace(/<!--KC-HIDE:coming ([\\s\\S]*?) \\/KC-HIDE:coming-->/g, '$1');

  const IDEA_CATS = ['watch', 'read', 'conversations', 'podcast'];
  const cats = [];
  for (const k of IDEA_CATS) {
    const list = articles.filter(a => a.status === 'published' && a.category === k);
    if (list.length) cats.push({ cat: CATS[k], all: list });
  }
  if (cats.length) {
    const bigTitle = lang === 'zh' ? '思考' : 'Ideas';
    const block = '\\n<!--KC-CMS:START:ideas-->\\n    <div class="content">\\n      <h1 class="kc-ideas-title">' + esc(bigTitle) + '</h1>\\n      <nav class="kc-ideas-tabs" aria-label="' + (lang === 'zh' ? '分类' : 'Categories') + '">\\n' + buildTabs(cats, lang) + '\\n      </nav>\\n' + listingCards(cats, lang) + '\\n    </div>\\n' + listingFilterScript('#ideas') + '\\n<!--KC-CMS:END:ideas-->';
    const secRe = /<section[^>]*id="ideas"[^>]*>/;
    const m = html.match(secRe);
    if (m) {
      const secStart = html.indexOf(m[0]);
      const secEnd = html.indexOf('</section>', secStart);
      if (secEnd !== -1) html = html.slice(0, secEnd) + block + html.slice(secEnd);
      html = html.replace(/<p class="coming-soon">([^<]*)<\\/p>/, '<!--KC-HIDE:coming <p class="coming-soon">$1</p> /KC-HIDE:coming-->');
      html = html.replace('</head>', KC_CARD_STYLE + '\\n</head>');
    }
  } else {
    html = html.replace(/<!--KC-HIDE:coming ([\\s\\S]*?) \\/KC-HIDE:coming-->/g, '$1');
  }
  html = navFreeze(navReplace(html, lang, null));
  write(file, html);
}

`;
s = s.slice(0, iStart) + newIdeas + s.slice(iEnd);

/* ---- 3) 重写 renderWhatsOn 主体（3 分类，单栅格混排） ---- */
const wStart = s.indexOf('function renderWhatsOn(lang, articles) {');
  const wEnd = s.indexOf('/* ---------- 总渲染入口 ---------- */', wStart);
if (wStart === -1 || wEnd === -1) { console.log('renderWhatsOn bounds NOT FOUND', wStart, wEnd); process.exit(1); }
const newWon = `function renderWhatsOn(lang, articles) {
  const tplFile = DETAIL_TEMPLATE[lang];
  backupOnce(tplFile);
  let html = read(tplFile);
  const WON_CATS = ['exhibitions', 'events', 'commissions'];
  const cats = [];
  for (const k of WON_CATS) {
    const seeds = ((SEEDS[lang] || {})[k] || []);
    const list = articles.filter(a => a.status === 'published' && a.category === k);
    const all = seeds.concat(list.filter(a => !seeds.some(s => s.slug === a.slug)));
    if (all.length) cats.push({ cat: CATS[k], all });
  }
  const bigTitle = lang === 'zh' ? '展讯' : "What's On";
  const railLabel = bigTitle;
  const main = \`
  <!-- ================= \${esc(bigTitle)}（KC-CMS 生成） ================= -->
  <section class="row row--first" id="whats-on">
    <aside class="rail" aria-hidden="true"><span class="rail-label"><span class="rail-text">\${esc(railLabel)}</span></span></aside>

    <div class="content">
      <h1 class="kc-ideas-title">\${esc(bigTitle)}</h1>
      <nav class="kc-ideas-tabs" aria-label="\${lang === 'zh' ? '分类' : 'Categories'}">
\${cats.length ? buildTabs(cats, lang) : ''}
      </nav>
\${listingCards(cats, lang)}
    </div>
  </section>
\${listingFilterScript('#whats-on')}
\`;
  const mainOpen = html.indexOf('<main class="container">');
  const mainClose = html.lastIndexOf('</main>');
  if (mainOpen === -1 || mainClose === -1) throw new Error('模板缺少 main 区块');
  html = html.slice(0, mainOpen) + '<main class="container">' + main + html.slice(mainClose);
  html = html.replace(/<title>[\\s\\S]*?<\\/title>/, '<title>' + esc(bigTitle) + ' | Knitting Circle</title>');
  html = html.replace('</head>', KC_CARD_STYLE + '\\n</head>');
  const toggle = lang === 'zh' ? '/whats-on.html' : '/zh/whats-on.html';
  html = html.replace(/(<a class="lang-toggle" href=")[^"]*(")/g, '$1' + toggle + '$2');
  html = navFreeze(navReplace(html, lang, 'whatson'));
  const outFile = lang === 'zh' ? 'zh/whats-on.html' : 'whats-on.html';
  write(outFile, html);
  return outFile;
}

`;
s = s.slice(0, wStart) + newWon + s.slice(wEnd);

fs.writeFileSync(file, s);
console.log('patched');
