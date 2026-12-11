/* ============================================================
   KC-CMS 静态页面生成器
   原则：原有 html 的样式/结构/内容零改动，所有注入内容都包在
   <!--KC-CMS:START:xxx--> ... <!--KC-CMS:END:xxx--> 标记块内，
   重新渲染时只替换标记块之间的内容。
   分类分两种注入方式：
   - native（展览/活动/委任创作）：首页原有该区块（或注释模板），
     卡片插入原生 section 的 .content 内（对齐内容列）；
   - appended（观看/阅读/对话/聆听）：首页原本没有启用区块，
     在 </main> 前追加带 data-kcms 标记的完整同构 section。
   ============================================================ */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const store = require('./store');

const CATS = {
  exhibitions:   { key: 'exhibitions',   en: 'Exhibitions',   zh: '展览',   enSingle: 'Exhibition',  layout: 'cards', native: true,  secClass: 'row' },
  events:        { key: 'events',        en: 'Events',        zh: '活动',   enSingle: 'Event',       layout: 'cards', native: true,  secClass: 'row' },
  commissions:   { key: 'commissions',   en: 'Commissions',   zh: '委任创作', enSingle: 'Commission', layout: 'cards', native: true,  secClass: 'row row--flat' },
  watch:         { key: 'watch',         en: 'Videos',        zh: '观看',   enSingle: 'Video',       layout: 'cards', native: false, secClass: 'row' },
  read:          { key: 'read',          en: 'Writings',      zh: '阅读',   enSingle: 'Writing',     layout: 'idea',  native: false, secClass: 'row' },
  conversations: { key: 'conversations', en: 'Conversations', zh: '对话',   enSingle: 'Conversation', layout: 'idea', native: false, secClass: 'row row--flat row--tight' },
  podcast:       { key: 'podcast',       en: 'Podcast',       zh: '聆听',   enSingle: 'Podcast',     layout: 'idea',  native: false, secClass: 'row row--flat row--tight' }
};
const CAT_ORDER = ['exhibitions', 'events', 'commissions', 'watch', 'read', 'conversations', 'podcast'];

const DETAIL_TEMPLATE = {
  en: 'and-he-will-tell-you-the-truth.html',
  zh: path.join('zh', 'and-he-will-tell-you-the-truth.html')
};
const INDEX_FILE = { en: 'index.html', zh: path.join('zh', 'index.html') };
const SEARCH_FILE = { en: 'search-result.html', zh: path.join('zh', 'search-result.html') };

/* ---------- 工具 ---------- */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function escAttr(s) { return esc(s).replace(/'/g, '&#39;'); }
/* 资源地址归一化：相对路径统一加前导斜杠，避免 share/en/ 等子目录下
   相对引用解析到错误层级（如 share/en/assets/...）。外链与 data: 原样返回。 */
function siteAsset(u) {
  const s = String(u == null ? '' : u).trim();
  if (!s) return '';
  if (/^(https?:|\/\/|data:|blob:|#)/i.test(s)) return s;
  return s.startsWith('/') ? s : '/' + s.replace(/^\.\//, '');
}
function plain(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
}
function excerpt(html, n) {
  const t = plain(html);
  return t.length > n ? t.slice(0, n) + '…' : t;
}
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
function write(p, content) {
  const full = path.join(ROOT, p);
  const dir = path.dirname(full);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}
/* 首次改动某个原生前端文件前做一次性备份 */
function backupOnce(file) {
  const src = path.join(ROOT, file);
  if (!fs.existsSync(src)) return;
  const dst = path.join(__dirname, '..', 'backup', file.replace(/[\\/]/g, '__'));
  if (!fs.existsSync(dst)) {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}
function badgeOf(a, lang) {
  if (a.exh && a.exh.status) return statusLabel(a.exh.status, lang);
  if (a.comm && a.comm.status) return statusLabel(a.comm.status, lang);
  if (a.evt && a.evt.status) return statusLabel(a.evt.status, lang);
  if (a.vid && a.vid.date) return fmtDate(a.vid.date, lang);
  if (a.ed && a.ed.date) return fmtDate(a.ed.date, lang);
  if (a.badge) return a.badge;
  return lang === 'zh' ? '正在展出' : 'On View';
}
function fmtDate(iso, lang) {
  const v = String(iso || '').trim();
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d.getTime())) return v;
  if (lang === 'zh') return d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
  const M = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return d.getDate() + ' ' + M[d.getMonth()] + ' ' + d.getFullYear();
}
function statusLabel(key, lang) {
  const L = lang === 'zh'
    ? { onview: '正在展出', upcoming: '即将推出', past: '往期' }
    : { onview: 'On View', upcoming: 'Upcoming', past: 'Past' };
  return L[key] || key;
}
/* 状态行：状态 + 日期区间（图1 的 ON VIEW · 7 NOV 2026 – 9 MAY 2027 样式）；
   委任创作只有状态（On View/Upcoming/Past） */
function statusLineHtml(a, lang) {
  if (a.comm && a.comm.status) {
    const st = lang === 'zh' ? statusLabel(a.comm.status, lang) : statusLabel(a.comm.status, lang).toUpperCase();
    return `          <p class="detail-date u-label">${esc(st)}</p>`;
  }
  /* 活动：状态 + 日期区间 + 时间区间 */
  if (a.evt && (a.evt.status || a.evt.startDate || a.evt.startTime)) {
    const e2 = a.evt;
    const st = e2.status ? (lang === 'zh' ? statusLabel(e2.status, lang) : statusLabel(e2.status, lang).toUpperCase()) : '';
    const s = fmtDate(e2.startDate, lang), t = fmtDate(e2.endDate, lang);
    const dateRange = s && t ? s + ' – ' + t : (s || t);
    const timeRange = e2.startTime && e2.endTime ? e2.startTime + ' – ' + e2.endTime : (e2.startTime || e2.endTime || '');
    const bits = [st, dateRange, timeRange].filter(Boolean);
    return `          <p class="detail-date u-label">${esc(bits.join(' · '))}</p>`;
  }
  /* 阅读/对话/聆听：单个日期 */
  if (a.ed && a.ed.date) {
    return `          <p class="detail-date u-label">${esc(fmtDate(a.ed.date, lang))}</p>`;
  }
  /* 观看：单个日期 */
  if (a.vid && a.vid.date) {
    return `          <p class="detail-date u-label">${esc(fmtDate(a.vid.date, lang))}</p>`;
  }
  const e = a.exh;
  if (e && e.status && (e.startDate || e.endDate)) {
    const st = e.status === 'upcoming' && lang !== 'zh' ? 'UPCOMING'
      : e.status === 'past' && lang !== 'zh' ? 'PAST'
      : lang === 'zh' ? statusLabel(e.status, lang) : 'ON VIEW';
    const s = fmtDate(e.startDate, lang), t = fmtDate(e.endDate, lang);
    const range = s && t ? s + ' – ' + t : (s || t);
    return `          <p class="detail-date u-label">${esc(st)}${range ? ' · ' + esc(range) : ''}</p>`;
  }
  return `          <p class="detail-date u-label">${esc(badgeOf(a, lang))}</p>`;
}
/* 观看/活动的作者（组织者）侧栏：名字加粗 + 介绍逗号分行 */
function peopleGroupHtml(o, labelEn, labelZh, lang) {
  if (!o || !o.show) return '';
  const zh = lang === 'zh';
  const list = Array.isArray(o.list) ? o.list : [];
  const lis = [];
  for (const p of list) {
    const name = ((zh ? p.nZh : p.nEn) || '').trim();
    const intro = ((zh ? p.iZh : p.iEn) || '').trim();
    if (!name && !intro) continue;
    if (name) lis.push(`              <li><strong>${esc(name)}</strong></li>`);
    for (const l of String(intro).split(/[,，、;；]/).map(x => x.trim()).filter(Boolean)) {
      lis.push(`              <li>${esc(l)}</li>`);
    }
  }
  if (!lis.length) return '';
  let lab = zh ? labelZh : labelEn;
  if (!zh && o.plural) lab += 's';
  return `            <h4>${esc(lab)}</h4>\n            <ul class="side-names">\n${lis.join('\n')}\n            </ul>`;
}
/* Others/其他：只显示内容，不显示标题 */
function othersOnlyUl(o, lang) {
  if (!o || !o.show) return '';
  const txt = ((lang === 'zh' ? o.zh : o.en) || '').trim();
  if (!txt) return '';
  const lis = String(txt).split(/[,，、;；]/).map(x => x.trim()).filter(Boolean)
    .map(v => `              <li>${esc(v)}</li>`).join('\n');
  return `            <ul class="side-names side-others">\n${lis}\n            </ul>`;
}
function detailSideCommon(a, data, peopleKey, labelEn, labelZh, lang) {
  if (!data) return '';
  const zh = lang === 'zh';
  const parts = [];
  parts.push(peopleGroupHtml(data[peopleKey], labelEn, labelZh, lang));
  const grp = (labelEn2, labelZh2, o) => {
    if (!o || !o.show) return '';
    const txt = ((zh ? o.zh : o.en) || '').trim();
    if (!txt) return '';
    const lis = String(txt).split(/[,，、;；]/).map(x => x.trim()).filter(Boolean)
      .map(v => `              <li>${esc(v)}</li>`).join('\n');
    return `            <h4>${esc(zh ? labelZh2 : labelEn2)}</h4>\n            <ul class="side-names">\n${lis}\n            </ul>`;
  };
  parts.push(grp('Special Thanks', '特别致谢', data.specialThanks));
  if (Array.isArray(data.customFields)) {
    for (const f of data.customFields) {
      if (!f.show) continue;
      const lab = (zh ? f.tZh : f.tEn) || '';
      const txt = (zh ? f.cZh : f.cEn) || '';
      if (!lab && !txt) continue;
      parts.push(`            <h4>${esc(lab)}</h4>\n            <ul class="side-names">\n              <li>${esc(txt)}</li>\n            </ul>`);
    }
  }
  parts.push(othersOnlyUl(data.others, lang));
  const body = parts.filter(Boolean).join('\n\n');
  return body ? `          <div class="side-text">\n${body}\n          </div>` : '';
}
function edSideText(a, lang) {
  const ed = a.ed;
  if (!ed) return '';
  const isConv = a.category === 'conversations';
  const labEn = isConv ? 'Participant' : 'Author';
  const labZh = isConv ? '参与者' : '作者';
  return detailSideCommon(a, ed, 'people', labEn, labZh, lang);
}
function vidSideText(a, lang) {
  return detailSideCommon(a, a.vid, 'authors', 'Author', '作者', lang);
}
function evtSideText(a, lang) {
  return detailSideCommon(a, a.evt, 'organizers', 'Organizer', '组织者', lang);
}
/* 展览右侧说明（图1/原版 affective-machine 结构）：
   艺术家：竖列每个名字一行；致谢：一条名单，内联「**策展人** 名字」样式 */
function exhSideText(a, lang) {
  const e = a.exh;
  if (!e) return '';
  const zh = lang === 'zh';
  const val = (o) => (o ? (zh ? o.zh : o.en) : '') || '';
  const shown = (o) => !!(o && o.show && val(o));
  const splitNames = (s) => String(s).split(/[,，、;；]/).map(x => x.trim()).filter(Boolean);

  const parts = [];

  /* 艺术家：竖列 */
  if (shown(e.artists)) {
    let lab = zh ? '艺术家' : 'Artist';
    if (!zh && e.artists.plural) lab += 's';
    const lis = splitNames(val(e.artists)).map(n => `              <li>${esc(n)}</li>`).join('\n');
    parts.push(`            <h4>${esc(lab)}</h4>\n            <ul class="side-names">\n${lis}\n            </ul>`);
  }

  /* 致谢：special thanks 首行 + 内联职位名单 + others 尾段 */
  const creditRows = [];
  const addRow = (labelEn, labelZh, o, plural) => {
    if (!shown(o)) return;
    let lab = zh ? labelZh : labelEn;
    if (!zh && plural) lab += 's';
    const value = zh ? o.zh : o.en;
    creditRows.push(`              <li><strong>${esc(lab)}</strong> ${esc(value)}</li>`);
  };
  addRow('Curator', '策展人', e.curators, e.curators && e.curators.plural);
  addRow('Exhibition Manager', '展览经理', e.exhibitionManager);
  addRow('Editor', '编辑', e.editor);
  addRow('Communications', '展览传播', e.communications);
  addRow('Graphic & Exhibition Design', '平面及展览设计', e.graphicDesign);
  addRow('Lighting', '灯光', e.linting);
  if (Array.isArray(e.customFields)) {
    for (const f of e.customFields) {
      if (!f.show) continue;
      const lab = zh ? f.tZh : f.tEn;
      const txt = zh ? f.cZh : f.cEn;
      if (!lab && !txt) continue;
      creditRows.push(`              <li><strong>${esc(lab || '')}</strong> ${esc(txt || '')}</li>`);
    }
  }

  const hasCredits = shown(e.specialThanks) || creditRows.length || shown(e.others);
  if (hasCredits) {
    const rows = [];
    if (shown(e.specialThanks)) {
      rows.push(`              <li>${esc(val(e.specialThanks))}</li>`);
      if (creditRows.length) rows.push('              <br>');
    }
    rows.push(...creditRows);
    if (shown(e.others)) {
      if (rows.length) rows.push('              <br>');
      rows.push(`              <li>${esc(val(e.others))}</li>`);
    }
    parts.push(`            <h4>${zh ? '致谢' : 'Credits'}</h4>\n            <ul class="side-names">\n${rows.join('\n')}\n            </ul>`);
  }

  const body = parts.filter(Boolean).join('\n\n');
  return body ? `          <div class="side-text">\n${body}\n          </div>` : '';
}
/* 委任创作右侧说明（mind map Details/细节）：
   艺术家（每人名字+介绍行）、媒介、来源、特别致谢、自定义字段、其他 */
function commSideText(a, lang) {
  const c = a.comm;
  if (!c) return '';
  const zh = lang === 'zh';
  const val = (o) => (o ? (zh ? o.zh : o.en) : '') || '';
  const shown = (o) => !!(o && o.show && val(o));
  const lines = (s) => String(s || '').split(/[,，、;；]/).map(x => x.trim()).filter(Boolean);
  const parts = [];

  if (c.artists && c.artists.show && Array.isArray(c.artists.list) && c.artists.list.length) {
    let lab = zh ? '艺术家' : 'Artist';
    if (!zh && c.artists.plural) lab += 's';
    const lis = [];
    for (const ar of c.artists.list) {
      const name = ((zh ? ar.nZh : ar.nEn) || '').trim();
      const intro = ((zh ? ar.iZh : ar.iEn) || '').trim();
      if (!name && !intro) continue;
      if (name) lis.push(`              <li><strong>${esc(name)}</strong></li>`);
      for (const l of lines(intro)) lis.push(`              <li>${esc(l)}</li>`);
    }
    if (lis.length) parts.push(`            <h4>${esc(lab)}</h4>\n            <ul class="side-names">\n${lis.join('\n')}\n            </ul>`);
  }

  const grp = (labelEn, labelZh, o) => {
    if (!shown(o)) return '';
    const vs = lines(val(o));
    const lis = (vs.length ? vs : [val(o)]).map(v => `              <li>${esc(v)}</li>`).join('\n');
    return `            <h4>${esc(zh ? labelZh : labelEn)}</h4>\n            <ul class="side-names">\n${lis}\n            </ul>`;
  };
  parts.push(grp('Medium', '媒介', c.medium));
  parts.push(grp('Source', '来源', c.source));
  parts.push(grp('Special Thanks', '特别致谢', c.specialThanks));
  if (Array.isArray(c.customFields)) {
    for (const f of c.customFields) {
      if (!f.show) continue;
      const lab = (zh ? f.tZh : f.tEn) || '';
      const txt = (zh ? f.cZh : f.cEn) || '';
      if (!lab && !txt) continue;
      parts.push(`            <h4>${esc(lab)}</h4>\n            <ul class="side-names">\n              <li>${esc(txt)}</li>\n            </ul>`);
    }
  }
  parts.push(othersOnlyUl(c.others, lang));

  const body = parts.filter(Boolean).join('\n\n');
  return body ? `          <div class="side-text">\n${body}\n          </div>` : '';
}
/* 委任创作：Artist Bio/艺术家介绍（显示在左侧正文下方） */
function commArtistBioHtml(a, lang) {
  const b = a.comm && a.comm.artistBio;
  if (!b || !b.show) return '';
  const txt = ((lang === 'zh' ? b.zh : b.en) || '').trim();
  if (!txt) return '';
  const paras = txt.split(/\r?\n+/).map(function (p) { return p.trim(); }).filter(Boolean)
    .map(function (p) { return '            <p>' + esc(p) + '</p>'; }).join('\n');
  const title = lang === 'zh' ? '艺术家介绍' : 'Artist Bio';
  return '          <div class="kc-artist-bio">\n            <h4 class="kc-artist-bio-title">' + esc(title) + '</h4>\n' + paras + '\n          </div>';
}

/* 预约/购票按钮（Book）：文章下方全宽（btn--block） */
function bookHtml(a, lang) {
  if (a.evt && a.evt.book && a.evt.book.url) {
    const label = lang === 'zh' ? '购票' : 'TICKETS';
    return '          <a class="btn btn--block kc-book" href="' + escAttr(a.evt.book.url) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>';
  }
  const e = a.exh;
  if (e && e.book && e.book.show && e.book.url) {
    const label = lang === 'zh' ? '购票' : 'TICKETS';
    return `          <a class="btn btn--block kc-book" href="${escAttr(e.book.url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  }
  return '';
}

/* 视频嵌入地址识别：YouTube / Vimeo（含 review 链接）/ Bilibili；
   其他 http(s) 非视频文件链接按 iframe 直接嵌入（站点外播放，不读取本地文件） */
function videoEmbedUrl(url) {
  url = String(url || '').trim();
  if (!url) return '';
  let m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{6,})/i);
  if (m) return 'https://www.youtube.com/embed/' + m[1] + '?autoplay=1&mute=1';
  m = url.match(/vimeo\.com\/(?:reviews\/[\w-]+\/videos\/|video\/)?(\d+)(?:[\/?&#]|$)/i);
  if (m) return 'https://player.vimeo.com/video/' + m[1] + '?autoplay=1&muted=1';
  m = url.match(/bilibili\.com\/video\/(BV[\w]+)/i);
  if (m) return 'https://player.bilibili.com/player.html?bvid=' + m[1] + '&autoplay=1&mute=1';
  if (/^https?:\/\//i.test(url) && !/\.(mp4|webm|ogg|mov|m4v)(\?|$)/i.test(url)) return url;
  return '';
}

/* 详情页视频区：支持嵌入链接（YouTube / Vimeo / Bilibili）与直链视频文件 */
function videoBlockHtml(a, lang) {
  const url = String(a.video || (a.vid && a.vid.video) || (a.ed && a.ed.podcast) || '').trim();
  const embed = videoEmbedUrl(url);
  /* 播客：仅公认可嵌入的播客平台用 iframe；其他任意网页链接回退为
     封面图卡片（点击新窗口打开链接），避免 X-Frame 拦截出现破图 */
  const isPodcast = !!(a.ed && a.ed.podcast && url === a.ed.podcast);
  const podcastEmbeddable = /xiaoyuzhoufm\.com\/embed|open\.spotify\.com\/embed|embed\.podcasts\.apple\.com|player\.soundon\.fm|anchor\.fm|podcasters\.spotify\.com|fireside\.fm|art19\.com|megaphone\.fm|simplecast\.com|buzzsprout\.com|\/embed/i.test(url);
  if (isPodcast && !podcastEmbeddable) {
    /* 非嵌入型播客链接：主视觉保持标准轮播（点击可切换上传的图片），
       收听链接单独放图注下方 */
    const listenLabel = lang === 'zh' ? '收听播客 →' : 'Listen to the podcast →';
    return `          <div class="hero-wrap">
            <a class="img-box r-32 detail-hero" href="#" aria-label="查看更多图片，点击切换下一张">
              <div class="hero-track" aria-hidden="true"></div>
            </a>
            <div class="hero-meta">
              <span class="hero-caption" aria-live="polite"></span>
              <span class="hero-more">&rarr;</span>
            </div>
          </div>
          <p class="kc-podcast-link"><a href="${escAttr(url)}" target="_blank" rel="noopener noreferrer">${esc(listenLabel)}</a></p>`;
  }
  /* 视频直接播放：自动静音起播（浏览器自动播放策略要求静音），不再显示封面 */
  const inner = isPodcast
    ? `            <iframe src="${escAttr(url)}" style="width:100%;height:180px;border:0;display:block;background:#f4f4f4;" allow="autoplay; encrypted-media" loading="lazy"></iframe>`
    : embed
    ? `            <iframe src="${escAttr(embed)}" style="width:100%;aspect-ratio:16/9;border:0;display:block;background:#000;" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe>`
    : `            <video controls autoplay muted playsinline preload="auto" src="${escAttr(url)}" style="width:100%;max-width:100%;display:block;background:#000;"></video>`;
  return `          <div class="hero-wrap">
${inner}
            <div class="hero-meta">
              <span class="hero-caption" aria-live="polite">${esc(a.title)}</span>
            </div>
          </div>`;
}

/* ---------- 首页卡片 ---------- */
function detailHref(slug, lang) {
  return lang === 'zh' ? `/zh/${slug}.html` : `./${slug}.html`;
}

function cardHtml(a, cat, lang, opts) {
  opts = opts || {};
  const href = detailHref(a.slug, lang);
  /* 首页简介：仅首页卡片显示（opts.home = true 时传入） */
  const intro = opts.home && String(a.homeIntro || '').trim()
    ? `          <p class="kc-home-intro">${esc(String(a.homeIntro).trim())}</p>`
    : '';
  return [
    '        <article class="card kc-card">',
    `          <a class="img-box r-43" href="${escAttr(href)}"><img src="${escAttr(a.cover)}" alt="${escAttr(a.title)}"></a>`,
    intro,
    `          <h3 class="card-title"><a href="${escAttr(href)}">${esc(a.title)}</a></h3>`,
    `          <p class="card-sub">${esc(badgeOf(a, lang))}</p>`,
    '        </article>'
  ].join('\n');
}

function ideaRowHtml(a, cat, lang, opts) {
  opts = opts || {};
  const href = detailHref(a.slug, lang);
  /* 首页简介：填写了简介时用它替换自动摘要（仅首页展示） */
  const intro = opts.home && String(a.homeIntro || '').trim();
  const excerptHtml = intro
    ? `          <p class="idea-excerpt">${esc(intro)}</p>`
    : `          <p class="idea-excerpt">${esc(excerpt(a.body, 90))}</p>`;
  return [
    '      <article class="idea-row kc-card kc-idea">',
    '        <div>',
    `          <p class="idea-author">${esc(a.artist || a.medium || '')}</p>`,
    `          <h3 class="idea-title"><a href="${escAttr(href)}">${esc(a.title)}</a></h3>`,
    excerptHtml,
    '        </div>',
    `        <a class="img-box r-32" href="${escAttr(href)}"><img src="${escAttr(a.cover)}" alt="${escAttr(a.title)}"></a>`,
    '      </article>'
  ].join('\n');
}

/* KC-CMS 卡片保护样式：站点脚本会把竖版图片外框放大 25%（img-contain），
   在栅格中会溢出遮挡相邻卡片；KC 卡片统一按 4:3 裁切，不放大外框。
   该样式只作用于带 kc-card 类的自建卡片，不影响原有卡片行为。 */
const KC_CARD_STYLE = `<style>
.kc-card .img-box.img-contain { width: 100%; margin-left: 0; margin-right: 0; }
/* 详情页（视频/阅读/对话/聆听）：去掉右侧关联卡片，文章占满内容宽度，
   与顶部菜单横线左右对齐；竖版主图不再放大外框（保持自身宽度）；
   标题不画右侧引出线、可铺满整行 */
.detail-main.kc-detail-noside { grid-template-columns: 1fr; }
.detail-main.kc-detail-noside .detail-side { display: none; }
.detail-main.kc-detail-noside .detail-hero.img-contain { width: 100%; margin-left: 0; margin-right: 0; }
.detail-main.kc-detail-noside .detail-title { max-width: none; }
.detail-main.kc-detail-noside .detail-title-row { gap: 0; }
.detail-main.kc-detail-noside .detail-cols { grid-template-columns: minmax(0, 1fr) 240px; }
/* 首页简介：仅首页卡片展示（封面图下方的一段介绍文字） */
.kc-home-intro { font-size: 13px; color: #444; line-height: 1.8; margin: 10px 0 0; overflow-wrap: break-word; }
.feat-grid .kc-side-list .kc-home-intro { font-size: 14px; }
.kc-card .img-box.img-contain img { object-fit: cover; background: #ececec; }
/* 详情页同类列表翻页：列表右侧透明箭头图片按钮（沿用站点 arrow.png 素材） */
.kc-pager { display: flex; justify-content: flex-end; align-items: center; gap: 2px; margin-top: 14px; }
.kc-pager-info { font-size: 11px; letter-spacing: 0.22em; text-transform: uppercase; color: #888; margin: 0 10px; }
.kc-pager-btn { border: 0; background: transparent; padding: 2px; cursor: pointer; display: inline-flex; line-height: 0; transition: opacity 0.2s; }
.kc-pager-btn img { width: 26px; height: 26px; display: block; }
.kc-pager-btn--up img { transform: rotate(180deg); }
.kc-pager-btn:hover { opacity: 0.55; }
/* 首页展览与委任创作之间恢复分隔横线+圆点（沿用站点原生 .row 分隔线母题） */
#commissions.row--flat::before, #commissions.row--flat::after { display: block; }
/* 首页展览（图1版式）：主推大卡占左 2/3（图片全宽在上，标题/状态/摘要在下），右 1/3 两张竖排小卡 */
.feat-grid:has(.kc-side-list) .featured { grid-column: span 2; }
.feat-grid .featured .img-box { grid-column: 1 / -1; }
.feat-grid .featured .feat-info { grid-column: 1 / -1; margin-top: 26px; }
/* 右列：与图2一致的自然堆叠——首卡与左图顶对齐，卡间距 40px，灰色状态字号加大 */
.feat-grid:has(.kc-side-list) { align-items: start; }
.feat-grid:has(.kc-side-list) .kc-side-list { grid-column: 3; align-content: start; gap: 40px; }
.feat-grid:has(.kc-side-list) .kc-side-list .card-sub { font-size: 20px; }
@media (max-width: 1024px) {
  .feat-grid:has(.kc-side-list) .featured { grid-column: auto; }
  .feat-grid:has(.kc-side-list) .kc-side-list { grid-column: auto; gap: 32px; }
}
/* 首页阅读/对话/聆听：图2版式——作者灰色小标题、大标题、摘要，右侧 240 图片，行距收紧 */
.kc-idea { padding: 22px 0; grid-template-columns: 1fr 245px; align-items: start; }
.kc-idea .idea-author { font-size: 20px; letter-spacing: 0.02em; }
.kc-idea .idea-title { font-size: clamp(24px, 2.2vw, 30px); line-height: 1.2; }
.kc-idea .idea-excerpt { font-size: 16px; line-height: 1.7; max-width: 560px; }
@media (max-width: 720px) {
  .kc-idea { grid-template-columns: 1fr; gap: 12px; padding: 16px 0; }
  .kc-idea .img-box { max-width: 245px; }
}
/* 首页阅读/对话/聆听：区块级间距收紧（图1节奏） */
#read, #conversations, #podcast { padding-top: 24px; padding-bottom: 24px; }
/* 首页观看：右侧文字栏内的 WATCH ALL VIDEOS 按钮 */
.kc-video-actions { margin-top: 28px; }
/* 视频封面上的播放按钮 + 提示文字 */
.kc-video-cover { position: relative; }
.kc-play { position: absolute; right: 26px; bottom: 22px; display: flex; align-items: center; gap: 12px; color: #fff; font-size: 14px; z-index: 2; pointer-events: none; }
.kc-play-circle { width: 44px; height: 44px; border: 1.5px solid #fff; border-radius: 50%; display: flex; align-items: center; justify-content: center; flex: 0 0 auto; }
.kc-play-circle::after { content: ""; border-style: solid; border-width: 8px 0 8px 13px; border-color: transparent transparent transparent #fff; margin-left: 3px; }
.kc-play-text { letter-spacing: 0.02em; }
/* 手机端：竖图主视觉不放大外框，避免横向溢出（竖图仍完整显示） */
@media (max-width: 720px) {
  .detail-hero.img-contain { width: 100% !important; margin-left: 0 !important; margin-right: 0 !important; }
}
/* 详情页右侧观看卡：小号播放按钮浮层 */
.side-card .kc-play--sm { right: 10px; bottom: 8px; gap: 6px; font-size: 11px; }
.side-card .kc-play--sm .kc-play-circle { width: 26px; height: 26px; border-width: 1px; }
.side-card .kc-play--sm .kc-play-circle::after { border-width: 5px 0 5px 8px; margin-left: 2px; }
/* 首页页尾 Explore 按钮：对齐内容列，紧跟内容（不留大空隙） */
.kc-explore { margin: 40px 0 120px; padding-left: calc(var(--rail-w, 168px) + var(--gap, 30px)); }
@media (max-width: 720px) { .kc-explore { padding-left: 0; } }
/* IDEAS/WHAT'S ON 页：大标题 + 单行分类标签（与顶部菜单同款点击效果：下划线标线） */
#ideas .rail { align-items: flex-start; }  /* 标签改从顶部定位（原居中），margin-top 对齐才生效 */
.kc-ideas-title { font-size: clamp(40px, 6vw, 70px); font-weight: 700; text-transform: uppercase; line-height: 1; margin: 0 0 26px; }
.kc-ideas-tabs { display: flex; flex-wrap: nowrap; align-items: center; gap: 0 18px; margin: 0 0 36px; white-space: nowrap; }
.kc-ideas-tabs a { position: relative; font-size: 14px; font-weight: 700; letter-spacing: 0.06em; color: #111; line-height: 1; padding: 2px 0; text-decoration: none; text-transform: uppercase; }
.kc-ideas-tabs a:hover { text-decoration: none; }
.kc-ideas-tabs .kc-dot { width: 4px; height: 4px; border-radius: 50%; background: #111; flex: 0 0 auto; align-self: center; }
/* 悬停/激活：与顶部导航同款标线——2px 横线压在字母底部，左右各延长，两端 5px 圆点 */
.kc-ideas-tabs a::after {
  content: ""; position: absolute; left: -6px; right: -6px; top: calc(70% - 2px); height: 6px;
  background:
    linear-gradient(#111, #111) 5px center / calc(100% - 10px) 2px no-repeat,
    radial-gradient(#111 2.5px, transparent 2.5px) left center / 5px 5px no-repeat,
    radial-gradient(#111 2.5px, transparent 2.5px) right center / 5px 5px no-repeat;
  opacity: 0; transition: opacity 0.2s ease; pointer-events: none;
}
.kc-ideas-tabs a:hover::after, .kc-ideas-tabs a.on::after { opacity: 1; }
.kc-ideas-cat { margin: 0 0 40px; }
/* IDEAS 列表式条目：标题带下划线（图1样式） */
.kc-idea-l { padding: 26px 0; grid-template-columns: 1fr 260px; }
.kc-idea-l .idea-title a { text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 8px; }
.kc-idea-l .idea-title a:hover { text-decoration-thickness: 4px; }
/* 委任创作 Artist Bio：左侧正文下方的加粗小标题段落 */
.kc-artist-bio { margin-top: 40px; }
.kc-artist-bio-title { font-size: 15px; letter-spacing: 0.1em; text-transform: uppercase; font-weight: 700; margin: 0 0 12px; }
.kc-artist-bio p { margin-bottom: 1.2em; line-height: 180%; max-width: 700px; }
/* 详情页无正文时：右侧 Details 移到左侧单列 */
.detail-cols.kc-no-body { grid-template-columns: 1fr; }
.detail-cols.kc-no-body .side-text { max-width: 700px; }
/* 详情页 Others 内容：与上方栏目隔一行 */
.side-text .side-others { margin-top: 26px; }
/* 详情页购票按钮 */
/* 播客收听链接（非嵌入型链接） */
.kc-podcast-link { margin: 10px 0 18px; }
.kc-podcast-link a { font-size: 13px; letter-spacing: 0.08em; text-decoration: underline; text-underline-offset: 4px; }
.kc-book { margin-top: 36px; }
.kc-idea-l .idea-title { font-size: clamp(22px, 2.6vw, 34px); }
@media (max-width: 720px) { .kc-idea-l { grid-template-columns: 1fr; gap: 12px; padding: 18px 0; } .kc-idea-l .img-box { max-width: 260px; } }
@media (max-width: 1024px) { .kc-ideas-tabs { gap: 0 16px; overflow-x: auto; max-width: 100%; } .kc-ideas-tabs a { font-size: 14px; } }
@media (max-width: 720px) {
  #ideas { grid-template-columns: minmax(0, 1fr) !important; }
  #ideas .content, #ideas .rail { min-width: 0; max-width: 100%; }
  .kc-ideas-title { max-width: 100%; }
}
/* 首页 Videos 大卡：左视频封面 + 右标题/摘要，下方查看全部 */
.kc-video-row { display: grid; grid-template-columns: 7fr 5fr; gap: 44px; align-items: center; }
.kc-video-title { font-size: clamp(26px, 2.4vw, 36px); font-weight: 700; text-transform: uppercase; line-height: 1.15; margin: 10px 0 14px; }
.kc-video-row .idea-excerpt { font-size: 17px; }
.kc-video-row .idea-excerpt { line-height: 1.75; max-width: 560px; }
@media (max-width: 1024px) { .kc-video-row { grid-template-columns: 1fr; gap: 18px; align-items: start; } }
@media (max-width: 720px) { .kc-ideas-tabs { gap: 0 18px; } .kc-ideas-tabs a { font-size: 14px; } }
</style>`;

/* Videos 大卡：左视频封面 + 右标题/摘要 */
function videoRowHtml(a, lang, withBtn, opts) {
  opts = opts || {};
  const href = detailHref(a.slug, lang);
  const btnLabel = lang === 'zh' ? '观看全部影像' : 'Watch All Videos';
  const playText = lang === 'zh' ? '点击观看视频' : 'Click to view the video';
  /* 首页简介：填写了简介时用它替换自动摘要（仅首页展示） */
  const intro = opts.home && String(a.homeIntro || '').trim();
  const excerptHtml = intro
    ? `          <p class="idea-excerpt">${esc(intro)}</p>`
    : `          <p class="idea-excerpt">${esc(excerpt(a.body, 200))}</p>`;
  return [
    '      <article class="kc-video-row kc-card">',
    `        <a class="img-box r-32 kc-video-cover" href="${escAttr(href)}"><img src="${escAttr(a.cover)}" alt="${escAttr(a.title)}"><span class="kc-play" aria-hidden="true"><span class="kc-play-circle"></span><span class="kc-play-text">${playText}</span></span></a>`,
    '        <div class="kc-video-info">',
    `          <p class="idea-author">${esc(a.artist || '')}</p>`,
    `          <h3 class="kc-video-title"><a href="${escAttr(href)}">${esc(a.title)}</a></h3>`,
    excerptHtml,
    withBtn ? `          <div class="row-actions kc-video-actions"><a class="btn" href="${escAttr(archiveHref('watch', lang))}">${esc(btnLabel)}</a></div>` : '',
    '        </div>',
    '      </article>'
  ].filter(Boolean).join('\n');
}

function cardsInner(articles, cat, lang, withBtn, home) {
  if (cat.key === 'watch') {
    return articles.map((a, i) => videoRowHtml(a, lang, !!withBtn && i === 0, { home: home })).join('\n');
  }
  if (cat.layout === 'cards') {
    const cards = articles.map(a => cardHtml(a, cat, lang, { home: home })).join('\n');
    return `      <div class="grid-3">\n${cards}\n      </div>`;
  }
  return articles.map(a => ideaRowHtml(a, cat, lang, { home: home })).join('\n');
}

/* 找到某个 id 的原生 <section>（非注释、非 data-kcms 自建）在文件中的位置 */
function findNativeSection(html, id) {
  const ranges = [];
  const reC = /<!--[\s\S]*?-->/g;
  let m;
  while ((m = reC.exec(html))) ranges.push([m.index, m.index + m[0].length]);
  const inComment = (i) => ranges.some(([s, e]) => i >= s && i < e);

  const reS = new RegExp(`<section[^>]*\\bid="${id}"[^>]*>`, 'g');
  while ((m = reS.exec(html))) {
    if (inComment(m.index)) continue;
    if (/data-kcms/.test(m[0])) continue; // 跳过本系统自建的 section
    const close = html.indexOf('</section>', m.index);
    return close === -1 ? null : { start: m.index, tagEnd: m.index + m[0].length, end: close };
  }
  return null;
}

/* 在 section 内定位 <div class="content"> 的闭合 </div>（配平扫描） */
function findContentClose(html, secStart, secEnd) {
  const seg = html.slice(secStart, secEnd);
  const openM = seg.match(/<div class="content">/);
  if (!openM) return null;
  let i = openM.index + openM[0].length, depth = 1;
  const re = /<\/?div\b[^>]*>/g;
  re.lastIndex = i;
  let m;
  while ((m = re.exec(seg))) {
    if (m[0] === '</div>') { depth--; if (depth === 0) return secStart + m.index; }
    else depth++;
  }
  return null;
}

/* 给定一个 <div ...> 开标签位置，返回其配平的 </div> 索引 */
function findDivClose(html, openIdx) {
  const re = /<\/?div\b[^>]*>/g;
  re.lastIndex = openIdx;
  let depth = 0, m;
  while ((m = re.exec(html))) {
    if (m[0] === '</div>') { depth--; if (depth === 0) return m.index; }
    else depth++;
  }
  return null;
}

/* 在 content 内寻找最后一个未注释的顶层栅格容器（grid-3 / feat-grid） */
function findGridInContent(html, contentOpen, contentClose) {
  const ranges = [];
  const reC = /<!--[\s\S]*?-->/g;
  let m;
  while ((m = reC.exec(html))) ranges.push([m.index, m.index + m[0].length]);
  const inComment = (i) => ranges.some(([s, e]) => i >= s && i < e);
  const seg = html.slice(contentOpen, contentClose);
  const reG = /<div class="(grid-3|feat-grid)">/g;
  let found = null;
  while ((m = reG.exec(seg))) {
    if (inComment(contentOpen + m.index)) continue;
    found = { cls: m[1], open: contentOpen + m.index, tagEnd: contentOpen + m.index + m[0].length };
  }
  if (!found) return null;
  found.close = findDivClose(html, found.open);
  return found;
}

/* ---------- 导航改造：HOME + WHAT'S ON 独立页 ----------
   原 What's On / 展览与活动 锚点替换为 HOME + WHAT'S ON 两项，
   激活态按页面类型落位；header 与手机菜单同步替换 */
function navReplace(html, lang, active) {
  const L = lang === 'zh'
    ? { home: '首页', won: '展览与活动' }
    : { home: 'Home', won: "What's On" };
  const homeHref = lang === 'zh' ? '/zh/index.html' : 'index.html';
  const wonHref = lang === 'zh' ? '/zh/whats-on.html' : 'whats-on.html';
  const re = /<a(?:\s+class="is-active")?\s+href="[^"]*"[^>]*>(?:展览与活动|What's&nbsp;On|What's On)<\/a>/g;
  const home = active === 'home'
    ? `<a class="is-active" href="${homeHref}">${L.home}</a>`
    : `<a href="${homeHref}">${L.home}</a>`;
  const won = active === 'whatson'
    ? `<a class="is-active" href="${wonHref}">${L.won}</a>`
    : `<a href="${wonHref}">${L.won}</a>`;
  /* 已替换过则跳过（原模板没有 Home/首页 导航项） */
  let out;
  if (html.indexOf('>' + L.home + '</a>') !== -1) out = html;
  else out = html.replace(re, home + ' ' + won);
  out = fixIdeasLink(out, lang);
  /* IDEAS 菜单激活态：视频 / 阅读 / 对话 / 聆听的文章属于「思考」板块。
     只在主导航内切换，避免影响页面其他链接 */
  if (active === 'ideas') {
    out = out.replace(/(<nav class="main-nav[\s\S]*?<\/nav>)/, function (nav) {
      var n = nav.replace(/<a class="is-active"(\s+href="[^"]*whats-on\.html")/, '<a$1');
      return n.replace(/(<a)(\s+href="[^"]*ideas\.html")/, '$1 class="is-active"$2');
    });
  }
  return out;
}

/* IDEAS 菜单链接修正：详情模板里指向 index#ideas，改为独立 IDEAS 页 */
function fixIdeasLink(html, lang) {
  const ideasHref = lang === 'zh' ? '/zh/ideas.html' : 'ideas.html';
  return html.replace(/(<a(?:\s+class="is-active")?\s+href=")[^"]*("[^>]*>)(思考|Ideas)(<\/a>)/g, function (m, p1, p2, label, p4) {
    return p1 + ideasHref + p2 + label + p4;
  });
}

/* 冻结站点"导航滚动高亮"脚本：新增 HOME 后其 links[0] 索引错位，
   生成页保持静态激活态（ideas 页无此脚本，替换无副作用） */
function navFreeze(html) {
  return html.replace(
    /var links = Array\.prototype\.slice\.call\(document\.querySelectorAll\('\.main-nav a'\)\);/,
    'var links = [];'
  );
}

/* 注入页面样式前先移除旧的 KC 样式块，避免多次渲染后样式叠加覆盖 */
function cleanKcStyle(html) {
  return html.replace(/<style>[\s\S]*?<\/style>/g, function (m) {
    return m.indexOf('kc-card .img-box.img-contain') !== -1 ? '' : m;
  });
}

/* ---------- 首页每分类展示上限 ---------- */
const HOME_CAP = { exhibitions: 2, events: 3, commissions: 3, watch: 1, read: 1, conversations: 1, podcast: 1 };

function archiveHref(catKey, lang) {
  return lang === 'zh' ? `/zh/category-${catKey}.html` : `./category-${catKey}.html`;
}
function viewAllBtn(catKey, lang) {
  const cat = CATS[catKey];
  const label = lang === 'zh' ? `查看全部${cat.zh}` : `View All ${cat.en}`;
  return `      <div class="row-actions">\n        <a class="btn" href="${escAttr(archiveHref(catKey, lang))}">${esc(label)}</a>\n      </div>`;
}

/* ---------- 首页重渲染 ---------- */
function renderIndex(lang, articles) {
  const file = INDEX_FILE[lang];
  backupOnce(file);
  let html = read(file);
  const published = articles.filter(a => a.status === 'published');
  const START = (k) => `<!--KC-CMS:START:${k}-->`;
  const END = (k) => `<!--KC-CMS:END:${k}-->`;
  const reBlock = (k) => new RegExp('\\n?' + START(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\s\\S]*?' + END(k).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\n?');

  const byCat = {};
  for (const k of CAT_ORDER) {
    byCat[k] = published.filter(a => a.category === k)
      .sort((x, y) => (y.publishedAt || y.updatedAt || 0) - (x.publishedAt || x.updatedAt || 0));
  }

  /* 1) 先统一移除所有旧标记块，并还原此前被隐藏的原站卡片（单注释包裹） */
  const reHide = (k) => new RegExp('<!--KC-HIDE:' + k + ' ([\\s\\S]*?) /KC-HIDE:' + k + '-->', 'g');
  for (const k of CAT_ORDER) {
    html = html.replace(reBlock(k), '');
    html = html.replace(reBlock(k + '-actions'), '');
    html = html.replace(reHide(k), '$1');
  }
  html = html.replace(reBlock('style'), '');
  html = html.replace(reBlock('explore'), '');

  let anyInjected = false;

  /* 2) native 分类：首页总量控制在上限内（KC 卡置前，多余原站卡注释隐藏，可还原） */
  for (const k of CAT_ORDER) {
    const cat = CATS[k];
    const list = byCat[k];
    const isExh = k === 'exhibitions';
    if ((!list.length && !isExh) || !cat.native) continue;
    const sec = findNativeSection(html, k);
    if (!sec) continue; // 该语言首页连注释模板都没有 → 走 appended
    const contentOpen = html.slice(sec.start, sec.end).indexOf('<div class="content">');
    if (contentOpen === -1) continue;
    const contentOpenAbs = sec.start + contentOpen;
    const contentClose = findContentClose(html, sec.start, sec.end);
    if (!contentClose) continue;
    const grid = findGridInContent(html, contentOpenAbs, contentClose);
    if (!grid) continue;
    anyInjected = true;
    const shown = list.slice(0, HOME_CAP[k]);
    let block;
    if (grid.cls === 'feat-grid') {
      // 展览（图1版式）：主推大卡（原有）+ 右侧最多两张小卡
      if (shown.length) {
        const cards = shown.map(a => '          ' + cardHtml(a, cat, lang, { home: true }).trim()).join('\n');
        block = `\n<!--KC-CMS:START:${k}-->\n        <div class="side-list kc-side-list">\n${cards}\n        </div>\n<!--KC-CMS:END:${k}-->`;
        html = html.slice(0, grid.close) + block + html.slice(grid.close);
      }
      // 「查看全部展览」按钮始终显示（图1）
      {
        const actBlock = `\n<!--KC-CMS:START:${k}-actions-->\n${viewAllBtn(k, lang)}\n<!--KC-CMS:END:${k}-actions-->`;
        const sec2 = findNativeSection(html, k);
        if (sec2) {
          const cc2 = findContentClose(html, sec2.start, sec2.end);
          if (cc2 !== null) html = html.slice(0, cc2) + actBlock + html.slice(cc2);
        }
      }
    } else {
      // 活动/委任创作：KC 卡并入同一 grid-3 最前（最新在前），原站卡排在后
      const cards = shown.map(a => '  ' + cardHtml(a, cat, lang, { home: true }).trim()).join('\n');
      block = `<!--KC-CMS:START:${k}-->\n${cards}\n<!--KC-CMS:END:${k}-->\n`;
      html = html.slice(0, grid.tagEnd) + block + html.slice(grid.tagEnd);
      // 隐藏多余的原站卡片，使首页总量 = 上限
      const cap = HOME_CAP[k];
      const kcCount = shown.length;
      const seg = html.slice(grid.tagEnd, findDivClose(html, grid.tagEnd));
      const origCards = [];
      const reCard = /<article class="card">[\s\S]*?<\/article>/g;
      let mm;
      while ((mm = reCard.exec(seg))) {
        if (mm[0].includes('kc-card')) continue;
        origCards.push(grid.tagEnd + mm.index);
      }
      const slots = Math.max(0, cap - kcCount);
      const toHide = origCards.slice(slots); // 从末尾隐藏（整卡包进一条 HTML 注释）
      for (let i = toHide.length - 1; i >= 0; i--) {
        const start = toHide[i];
        const cardEnd = html.indexOf('</article>', start) + '</article>'.length;
        html = html.slice(0, start) + `<!--KC-HIDE:${k} ` + html.slice(start, cardEnd) + ` /KC-HIDE:${k}-->` + html.slice(cardEnd);
      }
      // 总量超上限 → 「查看全部」按钮（活动/委任创作不在首页显示该按钮）
      if (kcCount + origCards.length > cap && k !== 'events' && k !== 'commissions') {
        const actBlock = `\n<!--KC-CMS:START:${k}-actions-->\n${viewAllBtn(k, lang)}\n<!--KC-CMS:END:${k}-actions-->`;
        const sec2 = findNativeSection(html, k);
        if (sec2) {
          const cc2 = findContentClose(html, sec2.start, sec2.end);
          if (cc2 !== null) html = html.slice(0, cc2) + actBlock + html.slice(cc2);
        }
      }
    }
  }

  /* 3) appended 分类：按分类顺序整体插到 </main> 前，限量 + 查看全部 */
  const appended = [];
  for (const k of CAT_ORDER) {
    const cat = CATS[k];
    const list = byCat[k];
    if (!list.length) continue;
    if (cat.native && findNativeSection(html, k)) continue; // native 已处理
    const label = lang === 'zh' ? cat.zh : cat.en;
    const shown = list.slice(0, HOME_CAP[k]);
    /* 阅读/对话/聆听/观看 不在首页出独立「查看全部」行按钮
       （观看的 WATCH ALL VIDEOS 放在右侧文字栏内） */
    const NO_VIEWALL = ['events', 'commissions', 'watch', 'read', 'conversations', 'podcast'];
    const extra = (list.length > HOME_CAP[k] && NO_VIEWALL.indexOf(k) === -1) ? `\n${viewAllBtn(k, lang)}\n` : '';
    const videoBtn = (k === 'watch' && list.length > HOME_CAP[k]);
    appended.push(
      `\n<!--KC-CMS:START:${k}-->\n  <section class="${cat.secClass}" id="${k}" data-kcms="1">\n    <aside class="rail" aria-hidden="true"><span class="rail-label"><span class="rail-text">${esc(label)}</span></span></aside>\n\n    <div class="content">\n${cardsInner(shown, cat, lang, videoBtn, true)}\n${extra}    </div>\n  </section>\n<!--KC-CMS:END:${k}-->`
    );
  }

  if (appended.length) {
    anyInjected = true;
    const mainClose = html.lastIndexOf('</main>');
    html = html.slice(0, mainClose) + appended.join('') + html.slice(mainClose);
  }

  /* 4) 页尾「探索所有观点 / Explore All Ideas」按钮（无区块标签、无横线） + 卡片保护样式 */
  if (anyInjected) {
    const ideasHref = lang === 'zh' ? '/zh/ideas.html' : './ideas.html';
    const btnLabel = lang === 'zh' ? '探索所有观点' : 'Explore All Ideas';
    const exploreBlock = `\n<!--KC-CMS:START:explore-->\n  <div class="kc-explore">\n    <a class="btn" href="${escAttr(ideasHref)}">${esc(btnLabel)}</a>\n  </div>\n<!--KC-CMS:END:explore-->`;
    const mainClose2 = html.lastIndexOf('</main>');
    html = html.slice(0, mainClose2) + exploreBlock + `\n<!--KC-CMS:START:style-->\n${KC_CARD_STYLE}\n<!--KC-CMS:END:style-->` + html.slice(mainClose2);
  }

  /* 5) 导航：HOME + WHAT'S ON（HOME 激活） */
  html = navFreeze(navReplace(html, lang, 'home'));

  write(file, html);
}

/* ---------- 详情页生成 ---------- */
function sideTextHtml(a, lang) {
  /* 优先使用管理端自由排版的 sideInfo（支持加粗/小标题等 HTML） */
  const si = String(a.sideInfo || '').trim();
  if (si) return `          <div class="side-text">\n${si}\n          </div>`;
  /* 兼容旧结构化字段 */
  const L = lang === 'zh'
    ? { artist: '艺术家', medium: '媒介', source: '来源' }
    : { artist: 'Artist', medium: 'Medium', source: 'Source' };
  const parts = [];
  if (a.artist) parts.push(`            <h4>${L.artist}</h4>\n            <ul class="side-names">\n              <li><strong>${esc(a.artist)}</strong></li>\n            </ul>`);
  if (a.medium) parts.push(`            <h4>${L.medium}</h4>\n            <ul class="side-names">\n              <li>${esc(a.medium)}</li>\n            </ul>`);
  if (a.source) parts.push(`            <h4>${L.source}</h4>\n            <ul class="side-names">\n              <li>${esc(a.source)}</li>\n            </ul>`);
  return parts.length ? `          <div class="side-text">\n${parts.join('\n\n')}\n          </div>` : '';
}

function slidesArray(a, lang) {
  let imgs = (Array.isArray(a.heroImages) && a.heroImages.length)
    ? a.heroImages.slice()
    : [];
  /* 第一张固定为封面图（与首页卡片一致），其后依次为大图 */
  const coverSrc = String(a.cover || '').replace(/\\/g, '/');
  const norm = (s) => String(s || '').replace(/\\/g, '/');
  const coverIdx = imgs.findIndex(im => norm(im.src) === coverSrc);
  if (coverIdx === 0) {
    // 封面已是大图第一张，保持原位
  } else if (coverIdx > 0) {
    imgs.unshift(imgs.splice(coverIdx, 1)[0]);
  } else if (coverSrc) {
    imgs.unshift({ src: a.cover, capZh: '', capEn: '' });
  }
  if (!imgs.length) imgs = [{ src: a.cover, capZh: '', capEn: '' }];
  /* 图注按语言取值：capZh/capEn，旧数据回退 caption */
  const capOf = (im) => {
    if (lang === 'zh') return im.capZh !== undefined ? im.capZh : (im.caption || '');
    return im.capEn !== undefined ? im.capEn : (im.caption || '');
  };
  /* ALT 文本：优先后台填写的 alt，其次图注（旧数据兼容 caption） */
  const altOf = (im) => {
    const a2 = String(im.alt !== undefined && im.alt !== null ? im.alt : '').trim();
    if (a2) return a2;
    return String(capOf(im) || '').replace(/<[^>]+>/g, '').trim();
  };
  return imgs.map(im => {
    const src = String(im.src).replace(/\\/g, '/').replace(/'/g, "\\'");
    const cap = String(capOf(im) || '').replace(/\\/g, '/').replace(/'/g, "\\'");
    const alt = String(altOf(im) || '').replace(/\\/g, '/').replace(/'/g, "\\'");
    return `    ['${src}', '${cap}', '${alt}']`;
  }).join(',\n');
}

/* 语言切换目标：优先另一语言的关联文章，否则另一语言首页 */
function langToggleHref(a, lang) {
  const other = lang === 'zh' ? 'en' : 'zh';
  const odb = store.load(other);
  const counterpart = odb.articles.find(x => x.id === a.linkedId || x.linkedId === a.id);
  if (counterpart && counterpart.status === 'published') {
    return other === 'zh' ? `/zh/${counterpart.slug}.html` : `/${counterpart.slug}.html`;
  }
  return other === 'zh' ? '/zh/index.html' : '/index.html';
}

/* 纯文本正文自动分段包 <p>，保证与原详情页排版一致：
   任意换行（含空行/缩进）都视为段落分隔，段首段尾缩进自动清除 */
function ensureParagraphs(body) {
  const b = String(body || '').trim();
  if (!b || b.indexOf('<') !== -1) return b;
  return b.split(/\r?\n+/).map(p => p.trim()).filter(Boolean)
    .map(p => `<p>${esc(p)}</p>`).join('\n            ');
}

/* 原站既有文章（种子数据）：详情页「其他同类」列表与右上角关联卡
   会把这些原有文章一并纳入展示，与首页的旧卡片保持一致 */
const SEEDS = {
  en: {
    exhibitions: [
      { slug: 'affective-machine', title: 'Affective Machine', cover: 'assets/images/affective-machine.png', badge: 'On View' }
    ],
    commissions: [
      { slug: 'and-he-will-tell-you-the-truth', title: 'Liu Guangli: And He Will Tell You the Truth', cover: 'assets/images/truth_1.jpg', badge: 'On View' },
      { slug: 'the-hunters-chants', title: "Samuel Swope: The Hunter's Chants", cover: 'assets/images/hunter_1.jpg', badge: 'On View' },
      { slug: 'soft-protocols', title: 'Wu Ziyang & Zhou Zhiyuan: Soft Protocols', cover: 'assets/images/protocols_3.jpg', badge: 'On View' }
    ]
  },
  zh: {
    exhibitions: [
      { slug: 'affective-machine', title: '情动机器', cover: '/assets/images/affective-machine.png', badge: '正在展出' }
    ],
    commissions: [
      { slug: 'and-he-will-tell-you-the-truth', title: '刘广隶：他就会对你说真话', cover: '/assets/images/truth_1.jpg', badge: '正在展出' },
      { slug: 'the-hunters-chants', title: 'S．A．斯沃普：猎人的吟唱', cover: '/assets/images/hunter_1.jpg', badge: '正在展出' },
      { slug: 'soft-protocols', title: '武子杨、周致远：柔软的协议', cover: '/assets/images/protocols_3.jpg', badge: '正在展出' }
    ]
  }
};

function buildDetailHtml(a, lang, allPublished) {
  const tplFile = DETAIL_TEMPLATE[lang];
  backupOnce(tplFile);
  let html = read(tplFile);
  const cat = CATS[a.category] || CATS.commissions;
  /* 阅读分类详情页左侧标签固定为：中文「阅读」/ 英文「ARTICLE」；
     其他分类沿用原有分类名 */
  const railLabel = a.category === 'read'
    ? (lang === 'zh' ? '阅读' : 'ARTICLE')
    : (lang === 'zh' ? cat.zh : cat.enSingle);
  const href = (slug) => detailHref(slug, lang);
  const catLabel = (c) => lang === 'zh' ? CATS[c].zh : CATS[c].en;

  const seedList = (SEEDS[lang] && SEEDS[lang][a.category]) || [];
  const seedAll = Object.values(SEEDS[lang] || {}).reduce((acc, arr) => acc.concat(arr), []);
  const cmsOthers = allPublished.filter(x => x.id !== a.id);
  /* 关联池 = 原站旧文章 + 后台新文章（按 slug 去重，排除当前文章） */
  const pool = [];
  for (const x of seedAll.concat(cmsOthers)) {
    if (x.slug === a.slug) continue;
    if (pool.some(p => p.slug === x.slug)) continue;
    pool.push(x);
  }
  const isExhibitions = (x) => x.category === 'exhibitions' || (SEEDS[lang].exhibitions || []).some(s => s.slug === x.slug);
  /* 右上角只展示一张关联卡片，优先展览 */
  const sideOne = pool.find(isExhibitions) || pool[0];
  const sameCat = seedList.concat(
    cmsOthers.filter(x => x.category === a.category && !seedList.some(s => s.slug === x.slug))
  ).filter(x => x.slug !== a.slug);

  /* 右侧关联卡片：管理端 sideCards 指定的 slug 列表（最多5张，来自原站旧文章或已发布文章）；
     未选择时回退为单张（优先展览） */
  const bySlug = {};
  for (const s of seedAll) bySlug[s.slug] = Object.assign({ catLabelHint: (SEEDS[lang].exhibitions || []).some(e => e.slug === s.slug) ? 'exhibitions' : a.category }, s);
  for (const x of cmsOthers) if (!bySlug[x.slug]) bySlug[x.slug] = x;

  let sideCardList = [];
  if (Array.isArray(a.sideCards) && a.sideCards.length) {
    for (const sl of a.sideCards) {
      const x = bySlug[sl];
      if (x) sideCardList.push(x);
    }
    sideCardList = sideCardList.slice(0, 5);
  } else if (sideOne) {
    sideCardList = [sideOne];
  }

  const sideCardsHtml = sideCardList.map(x => {
    const lbl = x.category ? catLabel(x.category) : catLabel(bySlug[x.slug] && bySlug[x.slug].catLabelHint || a.category);
    /* 观看(Videos)分类卡片：图片上叠加播放按钮 + 点击观看视频文字 */
    const isWatchCard = x.category === 'watch';
    const playOverlay = isWatchCard
      ? `<span class="kc-play kc-play--sm" aria-hidden="true"><span class="kc-play-circle"></span><span class="kc-play-text">${lang === 'zh' ? '点击观看视频' : 'Click to view the video'}</span></span>`
      : '';
    return [
      '          <article class="side-card kc-card">',
      `            <a class="img-box r-32" href="${escAttr(href(x.slug))}"><img src="${escAttr(x.cover)}" alt="${escAttr(x.title)}" loading="lazy">${playOverlay}</a>`,
      `            <h4 class="side-title"><a href="${escAttr(href(x.slug))}">${esc(x.title)}</a></h4>`,
      `            <p class="side-cat">${esc(lbl)}</p>`,
      '          </article>',
      '          <div class="side-link" aria-hidden="true"></div>'
    ].join('\n');
  }).join('\n');

  /* 底部同类列表：只展示 3 卡，不分页；
     管理端勾选过 otherSlugs 时按勾选展示，否则自动取最近 3 个 */
  const selSlugs = a.category === 'exhibitions'
    ? ((a.exh && Array.isArray(a.exh.otherSlugs) && a.exh.otherSlugs.length) ? a.exh.otherSlugs : null)
    : a.category === 'commissions'
    ? ((a.comm && Array.isArray(a.comm.otherSlugs) && a.comm.otherSlugs.length) ? a.comm.otherSlugs : null)
    : a.category === 'watch'
    ? ((a.vid && Array.isArray(a.vid.otherSlugs) && a.vid.otherSlugs.length) ? a.vid.otherSlugs : null)
    : a.category === 'events'
    ? ((a.evt && Array.isArray(a.evt.otherSlugs) && a.evt.otherSlugs.length) ? a.evt.otherSlugs : null)
    : ((a.ed && Array.isArray(a.ed.otherSlugs) && a.ed.otherSlugs.length) ? a.ed.otherSlugs : null);
  let otherCards;
  if (selSlugs) {
    const pool = seedList.concat(cmsOthers.filter(x => x.category === a.category));
    otherCards = [];
    for (const sl of selSlugs) {
      const x = pool.find(p => p.slug === sl);
      if (x && !otherCards.some(y => y.slug === x.slug)) otherCards.push(x);
    }
    otherCards = otherCards.slice(0, 3);
  } else {
    otherCards = sameCat.slice(0, 3);
  }

  const otherSection = otherCards.length ? `
  <!-- ================= 其他同类内容（最多3卡） ================= -->
  <section class="row" id="other-${cat.key}">
    <aside class="rail" aria-hidden="true"><span class="rail-label"><span class="rail-text">${lang === 'zh' ? '其他' + cat.zh : 'OTHER<br>' + cat.en.toUpperCase()}</span></span></aside>

    <div class="content">
      <div class="grid-3">
${otherCards.map(x => '        ' + cardHtml(x, cat, lang).trim()).join('\n')}
      </div>
    </div>
  </section>
` : '';

  /* 视频 / 阅读 / 对话 / 聆听：详情页不显示右侧关联卡片，
     文章整体占满内容宽度（与顶部菜单横线左右对齐） */
  const noSideCards = ['watch', 'read', 'conversations', 'podcast'].indexOf(a.category) !== -1;

  const main = `
  <!-- ================= ${esc(a.title)}（KC-CMS 生成，结构与原详情页模板一致） ================= -->
  <section class="row row--first" id="commission-detail">
    <aside class="rail" aria-hidden="true"><span class="rail-label"><span class="rail-text">${esc(railLabel)}</span></span></aside>

    <div class="content">

      <div class="detail-main${noSideCards ? ' kc-detail-noside' : ''}">

        <!-- 左栏：文章（标题行、状态、主视觉、正文/名单、咨询） -->
        <div class="detail-article">

          <!-- 标题行：单栏页（视频/阅读/对话/聆听）不画右侧引出线，标题铺满整行；
               多栏页保留引出线指向右侧栏首图卡 -->
          <div class="detail-title-row">
            <h1 class="detail-title">${esc(a.title)}</h1>
${noSideCards ? '' : '            <div class="detail-leader" aria-hidden="true"></div>'}
          </div>
${statusLineHtml(a, lang)}

${(a.video || (a.vid && a.vid.video) || (a.ed && a.ed.podcast))
  ? videoBlockHtml(a, lang)
  : `          <div class="hero-wrap">
            <a class="img-box r-32 detail-hero" href="#" aria-label="查看更多图片，点击切换下一张">
              <div class="hero-track" aria-hidden="true"></div>
            </a>
            <div class="hero-meta">
              <span class="hero-caption" aria-live="polite"></span>
              <span class="hero-more">&rarr;</span>
            </div>
          </div>`}

${plain(a.body).trim()
  ? `          <div class="detail-cols">
          <div class="detail-body">
            ${ensureParagraphs(a.body)}
${a.category === 'commissions' ? commArtistBioHtml(a, lang) : ''}
          </div>

${a.category === 'exhibitions' ? (exhSideText(a, lang) || '          <!-- 无元数据 -->')
  : a.category === 'commissions' ? (commSideText(a, lang) || sideTextHtml(a, lang) || '          <!-- 无元数据 -->')
  : a.category === 'watch' ? (vidSideText(a, lang) || sideTextHtml(a, lang) || '          <!-- 无元数据 -->')
  : a.category === 'events' ? (evtSideText(a, lang) || sideTextHtml(a, lang) || '          <!-- 无元数据 -->')
  : (a.category === 'read' || a.category === 'conversations' || a.category === 'podcast') ? (edSideText(a, lang) || sideTextHtml(a, lang) || '          <!-- 无元数据 -->')
  : (sideTextHtml(a, lang) || '          <!-- 无元数据 -->')}
          </div>`
  : `          <div class="detail-cols kc-no-body">
${a.category === 'commissions' ? commArtistBioHtml(a, lang) : ''}
${a.category === 'exhibitions' ? (exhSideText(a, lang) || '          <!-- 无元数据 -->')
  : a.category === 'commissions' ? (commSideText(a, lang) || sideTextHtml(a, lang) || '          <!-- 无元数据 -->')
  : a.category === 'watch' ? (vidSideText(a, lang) || sideTextHtml(a, lang) || '          <!-- 无元数据 -->')
  : a.category === 'events' ? (evtSideText(a, lang) || sideTextHtml(a, lang) || '          <!-- 无元数据 -->')
  : (a.category === 'read' || a.category === 'conversations' || a.category === 'podcast') ? (edSideText(a, lang) || sideTextHtml(a, lang) || '          <!-- 无元数据 -->')
  : (sideTextHtml(a, lang) || '          <!-- 无元数据 -->')}
          </div>`}
${bookHtml(a, lang)}
        </div>

        <!-- 右侧栏：关联内容图片卡（视频/阅读/对话/聆听分类不显示） -->
${noSideCards ? '' : `        <aside class="detail-side">
${sideCardsHtml || '          <!-- 暂无关联内容 -->'}
        </aside>`}
      </div>

    </div>
  </section>
${otherSection}`;

  const mainOpen = html.indexOf('<main class="container">');
  const mainClose = html.lastIndexOf('</main>');
  if (mainOpen === -1 || mainClose === -1) throw new Error('详情页模板缺少 main 区块');
  html = html.slice(0, mainOpen) + '<main class="container">' + main + html.slice(mainClose);

  // 卡片保护样式（与首页一致，防止竖版封面 img-contain 放大溢出）
  html = cleanKcStyle(html).replace('</head>', `${KC_CARD_STYLE}\n</head>`);

  // 替换轮播 slides 数组（轮播脚本沿用原版逻辑：竖图 contain 完整显示+外框放大25%，横图 cover）
  const slidesRe = /var slides = \[[\s\S]*?\];/;
  if (!slidesRe.test(html)) throw new Error('详情页模板缺少 slides 数组');
  html = html.replace(slidesRe, `var slides = [\n${slidesArray(a, lang)}\n  ];`);

  // 轮播图片 alt：优先后台填写的 ALT text，其次该图对应的图注，最后回退文章标题
  html = html.replace(/img\.alt = "[^"]*";/, 'img.alt = String(s[2] || "").replace(/<[^>]+>/g, "") || String(s[1] || "").replace(/<[^>]+>/g, "") || ' + JSON.stringify(a.title) + ';');

  // 替换 <title>
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(a.title)} | Knitting Circle</title>`);

  // 语言切换：指向另一语言的关联文章（而非模板原文）
  const toggle = langToggleHref(a, lang);
  html = html.replace(/(<a class="lang-toggle" href=")[^"]*(")/g, '$1' + toggle + '$2');

  // 轮播修正补丁：原版脚本只修正"当前图"的适配方式，混合横竖图来回切换
  // （尤其经过末尾克隆图回绕时）object-fit 会错乱导致竖图被拉伸；
  // 这里在每次切换/尺寸变化后，按每张图自身的横竖重新修正。
  html = html.replace('</body>', `<script>
/* KC-CMS：轮播切换后按每张图自身横竖修正 object-fit，避免竖图回切时拉伸 */
(function () {
  var hero = document.querySelector('.detail-hero');
  if (!hero) return;
  function fitAll() {
    Array.prototype.forEach.call(hero.querySelectorAll('img'), function (im) {
      if (!im.naturalWidth) { im.addEventListener('load', fitAll, { once: true }); return; }
      im.style.objectFit = im.naturalHeight > im.naturalWidth ? 'contain' : 'cover';
      im.style.background = '#fff';
    });
  }
  var wrap = hero.closest('.hero-wrap') || hero;
  wrap.addEventListener('click', function () { setTimeout(fitAll, 30); });
  window.addEventListener('resize', function () { setTimeout(fitAll, 30); });
  window.addEventListener('load', fitAll);
  fitAll();
})();
</script>
</body>`);

  const outFile = lang === 'zh' ? `zh/${a.slug}.html` : `${a.slug}.html`;
  /* 单栏详情页：栏目标签对齐文章标题中心（模板脚本默认对齐首图中心） */
  if (noSideCards) {
    html = html.replace('</body>', `<script>
/* KC-CMS：单栏详情页，左侧栏目标签对齐文章标题垂直中心 */
(function () {
  var row = document.querySelector('.row.row--first');
  if (!row) return;
  var label = row.querySelector('.rail-label');
  var title = row.querySelector('.detail-title');
  var rail = row.querySelector('.rail');
  if (!label || !title || !rail) return;
  function align() {
    if (window.innerWidth <= 720) { label.style.marginTop = ''; return; }
    var railTop = rail.getBoundingClientRect().top;
    var t = title.getBoundingClientRect();
    label.style.marginTop = (t.top + t.height / 2 - railTop - label.offsetHeight / 2) + 'px';
  }
  align();
  window.addEventListener('resize', align);
  window.addEventListener('load', align);
  [300, 1200, 3000].forEach(function (ms) { setTimeout(align, ms); });
})();
</script>
</body>`);
  }
  html = navFreeze(navReplace(html, lang, noSideCards ? 'ideas' : 'whatson'));
  return { html, outFile };
}

function renderDetail(a, lang, allPublished) {
  const r = buildDetailHtml(a, lang, allPublished);
  write(r.outFile, r.html);
  return r.outFile;
}

/* ---------- 搜索索引更新 ---------- */
function updateSearch(lang, articles) {
  const file = SEARCH_FILE[lang];
  backupOnce(file);
  let html = read(file);
  const re = /var INDEX = \[([\s\S]*?)\];/;
  const m = html.match(re);
  if (!m) return;
  const inner = m[1];
  // 移除旧的本系统条目（对象不含嵌套，可整体匹配）
  const objs = inner.match(/\{[^{}]*\}/g) || [];
  const keptObjs = objs.filter(o => !/"cms":\s*1/.test(o));
  const published = articles.filter(a => a.status === 'published');
  const ours = published.map(a => {
    if (lang === 'zh') {
      return { tz: a.title, cz: (CATS[a.category] || {}).zh || '', dz: a.artist || badgeOf(a, lang), kz: plain(a.body).slice(0, 500), img: a.cover, u: `${a.slug}.html`, cms: 1 };
    }
    return { t: a.title, c: (CATS[a.category] || {}).en || '', d: a.artist || badgeOf(a, lang), k: plain(a.body).slice(0, 500), img: a.cover, u: `${a.slug}.html`, cms: 1 };
  });
  const all = keptObjs.concat(ours.map(o => JSON.stringify(o)));
  // 保持原有单行格式；无本系统条目时与原文件逐字节一致
  html = html.replace(re, 'var INDEX = [' + all.join(',') + '];');
  write(file, html);
}

/* 展览状态：从 badge 文本推断 onview / upcoming / past */
function statusOf(a) {
  if (a.exh && a.exh.status) return a.exh.status;
  if (a.comm && a.comm.status) return a.comm.status;
  if (a.evt && a.evt.status) return a.evt.status;
  const b = String(a.badge || '');
  if (/往期|past|Past/.test(b)) return 'past';
  if (/即将|upcoming|Upcoming/.test(b)) return 'upcoming';
  return 'onview';
}
function statusLabel(key, lang) {
  const L = lang === 'zh'
    ? { onview: '正在展出', upcoming: '即将推出', past: '往期' }
    : { onview: 'On View', upcoming: 'Upcoming', past: 'Past' };
  return L[key];
}

/* ---------- 分类归档页（查看全部：原站旧文章 + 后台文章） ---------- */
function renderArchive(lang, cat, list) {
  const tplFile = DETAIL_TEMPLATE[lang];
  backupOnce(tplFile);
  let html = read(tplFile);
  const label = lang === 'zh' ? cat.zh : cat.en;
  const seeds = ((SEEDS[lang] || {})[cat.key] || []);
  const all = seeds.concat(list.filter(a => !seeds.some(s => s.slug === a.slug)));

  /* 展览归档（图1）：大标题 + 状态分类标签（ALL/ON VIEW/UPCOMING/PAST），
     卡片为 图+粗标题+灰色状态，与 IDEAS 页同款排版 */
  let main;
  if (cat.key === 'exhibitions') {
    const allLabel = lang === 'zh' ? '全部' : 'All';
    const tabDefs = [
      { key: 'all', label: allLabel },
      { key: 'onview', label: statusLabel('onview', lang) },
      { key: 'upcoming', label: statusLabel('upcoming', lang) },
      { key: 'past', label: statusLabel('past', lang) }
    ];
    const tabs = tabDefs.map((t, i) =>
      (i ? '        <span class="kc-dot" aria-hidden="true"></span>\n' : '') +
      `        <a href="#"${i === 0 ? ' class="on"' : ''} data-status="${t.key}">${esc(t.label)}</a>`
    ).join('\n');
    const cards = all.map(a => {
      const href = detailHref(a.slug, lang);
      const st = statusOf(a);
      return [
        `        <article class="card kc-card" data-kc-status="${st}">`,
        `          <a class="img-box r-43" href="${escAttr(href)}"><img src="${escAttr(a.cover)}" alt="${escAttr(a.title)}"></a>`,
        `          <h3 class="card-title"><a href="${escAttr(href)}">${esc(a.title)}</a></h3>`,
        `          <p class="card-sub">${esc(statusLabel(st, lang))}</p>`,
        '        </article>'
      ].join('\n');
    }).join('\n');
    const script = `
    <script>
/* 展览状态过滤：ALL / ON VIEW / UPCOMING / PAST */
(function () {
  var tabs = document.querySelectorAll('.kc-ideas-tabs a[data-status]');
  var cards = document.querySelectorAll('#category-exhibitions .kc-card[data-kc-status]');
  tabs.forEach(function (t) {
    t.addEventListener('click', function (e) {
      e.preventDefault();
      tabs.forEach(function (x) { x.classList.toggle('on', x === t); });
      var key = t.getAttribute('data-status');
      cards.forEach(function (c) {
        c.style.display = (key === 'all' || c.getAttribute('data-kc-status') === key) ? '' : 'none';
      });
    });
  });
})();
    </script>`;
    main = `
  <!-- ================= ${esc(label)}（KC-CMS 生成） ================= -->
  <section class="row row--first" id="category-${cat.key}">
    <aside class="rail" aria-hidden="true"><span class="rail-label"><span class="rail-text">${esc(label)}</span></span></aside>

    <div class="content">
      <h1 class="kc-ideas-title">${esc(label)}</h1>
      <nav class="kc-ideas-tabs" aria-label="${lang === 'zh' ? '状态' : 'Status'}">
${tabs}
      </nav>
      <div class="grid-3">
${cards}
      </div>
    </div>
  </section>
${script}
`;
  } else {
    const cards = all.map(a => '        ' + cardHtml(a, cat, lang).trim()).join('\n');
    main = `
  <!-- ================= ${esc(label)} · 全部内容（KC-CMS 生成） ================= -->
  <section class="row row--first" id="category-${cat.key}">
    <aside class="rail" aria-hidden="true"><span class="rail-label"><span class="rail-text">${esc(label)}</span></span></aside>

    <div class="content">
      <div class="grid-3">
${cards}
      </div>
    </div>
  </section>
`;
  }
  const mainOpen = html.indexOf('<main class="container">');
  const mainClose = html.lastIndexOf('</main>');
  if (mainOpen === -1 || mainClose === -1) throw new Error('归档页模板缺少 main 区块');
  html = html.slice(0, mainOpen) + '<main class="container">' + main + html.slice(mainClose);

  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(label)} | Knitting Circle</title>`);
  html = cleanKcStyle(html).replace('</head>', `${KC_CARD_STYLE}\n</head>`);

  /* 语言切换：另一语言的同分类归档页（无则首页） */
  const other = lang === 'zh' ? 'en' : 'zh';
  const odb = store.load(other);
  const otherHas = odb.articles.some(x => x.status === 'published' && x.category === cat.key);
  const otherArchive = other === 'zh' ? `/zh/category-${cat.key}.html` : `/category-${cat.key}.html`;
  const toggle = otherHas ? otherArchive : (other === 'zh' ? '/zh/index.html' : '/index.html');
  html = html.replace(/(<a class="lang-toggle" href=")[^"]*(")/g, '$1' + toggle + '$2');

  const outFile = lang === 'zh' ? `zh/category-${cat.key}.html` : `category-${cat.key}.html`;
  html = navFreeze(navReplace(html, lang, 'whatson'));
  write(outFile, html);
  return outFile;
}

/* ---------- 列表页公共构件：标签栏 + 过滤脚本 ---------- */
function buildTabs(cats, lang) {
  const allLabel = lang === 'zh' ? '全部' : 'All';
  const tabs = [`        <a href="#" class="on" data-cat="all">${esc(allLabel)}</a>`];
  for (const { cat } of cats) {
    tabs.push(`        <span class="kc-dot" aria-hidden="true"></span>\n        <a href="#" data-cat="${cat.key}">${esc(lang === 'zh' ? cat.zh : cat.en)}</a>`);
  }
  return tabs.join('\n');
}
function filterScript(sectionId) {
  return `
    <script>
/* 分类过滤：点击标签只显示对应分类；栏目标签对齐首行内容中线 */
(function () {
  var tabs = document.querySelectorAll('.kc-ideas-tabs a[data-cat]');
  var cats = document.querySelectorAll('.kc-ideas-cat[data-kc-cat]');
  tabs.forEach(function (t) {
    t.addEventListener('click', function (e) {
      e.preventDefault();
      tabs.forEach(function (x) { x.classList.toggle('on', x === t); });
      var key = t.getAttribute('data-cat');
      cats.forEach(function (c) {
        c.style.display = (key === 'all' || c.getAttribute('data-kc-cat') === key) ? '' : 'none';
      });
      alignRail();
    });
  });
  function alignRail() {
    var row = document.querySelector('${sectionId}');
    var label = row ? row.querySelector('.rail-label') : null;
    if (!label || !row || window.innerWidth <= 720) { if (label) label.style.marginTop = ''; return; }
    var img = row.querySelector('.kc-ideas-cat .img-box');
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
    </script>`;
}

/* ---------- 列表页公共构件：卡片（图2：图在上+标题+灰色分类）与卡片级过滤 ---------- */
function listingCards(cats, lang) {
  const out = [];
  for (const { cat, all } of cats) {
    const label = lang === 'zh' ? cat.zh : cat.en;
    for (const a of all) {
      const href = detailHref(a.slug, lang);
      out.push([
        '        <article class="card kc-card" data-kc-cat="' + cat.key + '">',
        `          <a class="img-box r-43" href="${escAttr(href)}"><img src="${escAttr(a.cover)}" alt="${escAttr(a.title)}"></a>`,
        `          <h3 class="card-title"><a href="${escAttr(href)}">${esc(a.title)}</a></h3>`,
        `          <p class="card-sub">${esc(label)}</p>`,
        '        </article>'
      ].join('\n'));
    }
  }
  return out.join('\n');
}
function listingFilterScript(sectionId) {
  return `
    <script>
/* 分类过滤：点击标签只显示对应分类卡片；栏目标签对齐首行卡片图片中线 */
(function () {
  var tabs = document.querySelectorAll('.kc-ideas-tabs a[data-cat]');
  var cards = document.querySelectorAll('${sectionId} .kc-card[data-kc-cat]');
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
    var row = document.querySelector('${sectionId}');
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
    </script>`;
}

/* ---------- IDEAS 页：观看/阅读/对话/聆听 四分类，列表式排版（标题下划线） ---------- */
function renderIdeas(lang, articles) {
  const file = lang === 'zh' ? path.join('zh', 'ideas.html') : 'ideas.html';
  if (!fs.existsSync(path.join(ROOT, file))) return;
  backupOnce(file);
  let html = read(file);
  const START = '<!--KC-CMS:START:ideas-->';
  const END = '<!--KC-CMS:END:ideas-->';
  const reBlock = new RegExp('\\n?' + START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\s\\S]*?' + END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\n?');
  html = html.replace(reBlock, '');
  html = html.replace(/<!--KC-HIDE:coming ([\s\S]*?) \/KC-HIDE:coming-->/g, '$1');

  const IDEA_CATS = ['watch', 'read', 'conversations', 'podcast'];
  const cats = [];
  for (const k of IDEA_CATS) {
    const list = articles.filter(a => a.status === 'published' && a.category === k);
    if (list.length) cats.push({ cat: CATS[k], all: list });
  }
  if (cats.length) {
    const bigTitle = lang === 'zh' ? '思考' : 'Ideas';
    const block = '\n<!--KC-CMS:START:ideas-->\n    <div class="content">\n      <h1 class="kc-ideas-title">' + esc(bigTitle) + '</h1>\n      <nav class="kc-ideas-tabs" aria-label="' + (lang === 'zh' ? '分类' : 'Categories') + '">\n' + buildTabs(cats, lang) + '\n      </nav>\n      <div class="grid-3">\n' + listingCards(cats, lang) + '\n      </div>\n    </div>\n' + listingFilterScript('#ideas') + '\n<!--KC-CMS:END:ideas-->';
    const secRe = /<section[^>]*id="ideas"[^>]*>/;
    const m = html.match(secRe);
    if (m) {
      const secStart = html.indexOf(m[0]);
      const secEnd = html.indexOf('</section>', secStart);
      if (secEnd !== -1) html = html.slice(0, secEnd) + block + html.slice(secEnd);
      html = html.replace(/<p class="coming-soon">([^<]*)<\/p>/, '<!--KC-HIDE:coming <p class="coming-soon">$1</p> /KC-HIDE:coming-->');
      html = cleanKcStyle(html).replace('</head>', KC_CARD_STYLE + '\n</head>');
    }
  } else {
    html = html.replace(/<!--KC-HIDE:coming ([\s\S]*?) \/KC-HIDE:coming-->/g, '$1');
  }
  html = navFreeze(navReplace(html, lang, null));
  write(file, html);
}

/* ---------- WHAT'S ON 页：展览/活动/委任创作 三分类全部卡片（IDEAS 同款排版） ---------- */
function renderWhatsOn(lang, articles) {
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
  const main = `
  <!-- ================= ${esc(bigTitle)}（KC-CMS 生成） ================= -->
  <section class="row row--first" id="whats-on">
    <aside class="rail" aria-hidden="true"><span class="rail-label"><span class="rail-text">${esc(railLabel)}</span></span></aside>

    <div class="content">
      <h1 class="kc-ideas-title">${esc(bigTitle)}</h1>
      <nav class="kc-ideas-tabs" aria-label="${lang === 'zh' ? '分类' : 'Categories'}">
${cats.length ? buildTabs(cats, lang) : ''}
      </nav>
      <div class="grid-3">
${listingCards(cats, lang)}
      </div>
    </div>
  </section>
${listingFilterScript('#whats-on')}
`;
  const mainOpen = html.indexOf('<main class="container">');
  const mainClose = html.lastIndexOf('</main>');
  if (mainOpen === -1 || mainClose === -1) throw new Error('模板缺少 main 区块');
  html = html.slice(0, mainOpen) + '<main class="container">' + main + html.slice(mainClose);
  html = html.replace(/<title>[\s\S]*?<\/title>/, '<title>' + esc(bigTitle) + ' | Knitting Circle</title>');
  html = cleanKcStyle(html).replace('</head>', KC_CARD_STYLE + '\n</head>');
  const toggle = lang === 'zh' ? '/whats-on.html' : '/zh/whats-on.html';
  html = html.replace(/(<a class="lang-toggle" href=")[^"]*(")/g, '$1' + toggle + '$2');
  html = navFreeze(navReplace(html, lang, 'whatson'));
  const outFile = lang === 'zh' ? 'zh/whats-on.html' : 'whats-on.html';
  write(outFile, html);
  return outFile;
}

/* ---------- 总渲染入口 ---------- */
function renderLanguage(lang, articles) {
  renderIndex(lang, articles);
  renderIdeas(lang, articles);
  updateSearch(lang, articles);
  const published = articles.filter(a => a.status === 'published');
  const files = [];
  files.push(renderWhatsOn(lang, articles));
  for (const a of published) {
    files.push(renderDetail(a, lang, published));
  }
  /* 分类归档页（该分类有已发布文章时生成；无则清理旧文件） */
  for (const k of CAT_ORDER) {
    const list = published.filter(a => a.category === k);
    const file = lang === 'zh' ? path.join('zh', `category-${k}.html`) : `category-${k}.html`;
    if (list.length) {
      files.push(renderArchive(lang, CATS[k], list));
    } else {
      const full = path.join(ROOT, file);
      if (fs.existsSync(full) && fs.readFileSync(full, 'utf8').includes('KC-CMS 生成')) fs.unlinkSync(full);
    }
  }
  /* 分享页：为每篇已发布文章生成独立的公开文章页 /share/<lang>/<slug>.html */
  const shareDir = path.join(ROOT, lang === 'zh' ? 'share/zh' : 'share/en');
  if (!fs.existsSync(shareDir)) fs.mkdirSync(shareDir, { recursive: true });
  const expected = {};
  for (const a of published) {
    expected[a.slug + '.html'] = 1;
    files.push(renderSharePage(a, lang, published));
  }
  for (const f of fs.readdirSync(shareDir)) {
    if (f.slice(-5) !== '.html') continue;
    if (!expected[f]) { try { fs.unlinkSync(path.join(shareDir, f)); } catch (e) {} }
  }

  return files;
}

/* ---------- 独立文章页（预览 / 分享共用，复刻前台详情版式，自包含样式） ---------- */
function standaloneSideCards(a, lang, allPublished) {
  /* 与详情页一致：优先管理端 sideCards 勾选，未选则回退单张（优先展览） */
  const seedAll = Object.values(SEEDS[lang] || {}).reduce((acc, arr) => acc.concat(arr), []);
  const cmsOthers = allPublished.filter(x => x.id !== a.id);
  const bySlug = {};
  for (const s of seedAll) bySlug[s.slug] = s;
  for (const x of cmsOthers) if (!bySlug[x.slug]) bySlug[x.slug] = x;
  const pool = [];
  for (const x of seedAll.concat(cmsOthers)) {
    if (x.slug === a.slug) continue;
    if (pool.some(p => p.slug === x.slug)) continue;
    pool.push(x);
  }
  const isExh = (x) => x.category === 'exhibitions' || (SEEDS[lang].exhibitions || []).some(s => s.slug === x.slug);
  let list = [];
  if (Array.isArray(a.sideCards) && a.sideCards.length) {
    for (const sl of a.sideCards) { const x = bySlug[sl]; if (x) list.push(x); }
    list = list.slice(0, 5);
  } else {
    const sideOne = pool.find(isExh) || pool[0];
    if (sideOne) list = [sideOne];
  }
  return list.map(x => {
    const catKey = x.category || ((SEEDS[lang].exhibitions || []).some(e => e.slug === x.slug) ? 'exhibitions' : a.category);
    const lbl = lang === 'zh' ? CATS[catKey].zh : CATS[catKey].en;
    const href = (lang === 'zh' ? '/zh/' : '/') + x.slug + '.html';
    return { title: x.title, cover: siteAsset(x.cover), lbl, href };
  });
}

function standaloneOthers(a, lang, allPublished) {
  const seedList = (SEEDS[lang] && SEEDS[lang][a.category]) || [];
  const cms = allPublished.filter(x => x.id !== a.id && x.category === a.category);
  const all = seedList.concat(cms.filter(x => !seedList.some(s => s.slug === x.slug))).filter(x => x.slug !== a.slug);
  /* 与详情页一致：管理端勾选过 otherSlugs 时按勾选展示，否则自动取 3 个 */
  const model = a.category === 'exhibitions' ? a.exh
    : a.category === 'commissions' ? a.comm
    : a.category === 'watch' ? a.vid
    : a.category === 'events' ? a.evt
    : a.ed;
  const selSlugs = (model && Array.isArray(model.otherSlugs) && model.otherSlugs.length) ? model.otherSlugs : null;
  let list;
  if (selSlugs) {
    list = [];
    for (const sl of selSlugs) {
      const x = all.find(p => p.slug === sl);
      if (x && !list.some(y => y.slug === x.slug)) list.push(x);
    }
    list = list.slice(0, 3);
  } else {
    list = all.slice(0, 3);
  }
  return list.map(x => {
    const href = (lang === 'zh' ? '/zh/' : '/') + x.slug + '.html';
    return { title: x.title, cover: siteAsset(x.cover), sub: badgeOf(x, lang), href };
  });
}

function buildStandaloneHtml(a, lang, allPublished, opts) {
  opts = opts || {};
  const zh = lang === 'zh';
  const cat = CATS[a.category] || CATS.commissions;
  const catLabel = zh ? cat.zh : cat.en;
  const railLabel = a.category === 'read'
    ? (zh ? '阅读' : 'ARTICLE')
    : (zh ? cat.zh : cat.enSingle);
  const sideHtml = a.category === 'exhibitions' ? (exhSideText(a, lang) || '')
    : a.category === 'commissions' ? (commSideText(a, lang) || sideTextHtml(a, lang) || '')
    : a.category === 'watch' ? (vidSideText(a, lang) || sideTextHtml(a, lang) || '')
    : a.category === 'events' ? (evtSideText(a, lang) || sideTextHtml(a, lang) || '')
    : (a.category === 'read' || a.category === 'conversations' || a.category === 'podcast')
      ? (edSideText(a, lang) || sideTextHtml(a, lang) || '')
      : (sideTextHtml(a, lang) || '');
  const bio = a.category === 'commissions' ? commArtistBioHtml(a, lang) : '';
  const book = bookHtml(a, lang);
  const metaLine = statusLineHtml(a, lang).replace(/<[^>]+>/g, '').trim();

  /* 主视觉：视频 > 播客嵌入 > 首图 */
  const videoUrl = String(a.video || (a.vid && a.vid.video) || '').trim();
  const podcastUrl = a.ed && a.ed.podcast ? String(a.ed.podcast).trim() : '';
  let media = '';
  let mediaCaption = '';
  const embed = videoEmbedUrl(videoUrl);
  const podcastEmbeddable = /xiaoyuzhoufm\.com\/embed|open\.spotify\.com\/embed|embed\.podcasts\.apple\.com|player\.soundon\.fm|anchor\.fm|podcasters\.spotify\.com|fireside\.fm|art19\.com|megaphone\.fm|simplecast\.com|buzzsprout\.com|\/embed/i.test(podcastUrl);
  /* 图片轮播：封面固定为第一张，其余为上传的大图（与前台详情页 slides 顺序一致） */
  const slides = [];
  const seenSrc = {};
  function pushSlide(src, cap, alt) {
    src = String(src || '').trim();
    if (!src || seenSrc[src]) return;
    seenSrc[src] = 1;
    slides.push({ src, cap: String(cap || ''), alt: String(alt || '').trim() });
  }
  if (a.cover) pushSlide(a.cover, '');
  for (const im of (a.heroImages || [])) {
    if (!im) continue;
    pushSlide(im.src, zh ? (im.capZh || '') : (im.capEn || ''), im.alt || '');
  }
  let carouselScript = '';
  if (videoUrl) {
    media = embed
      ? '<iframe class="pv-hero-media" src="' + escAttr(embed) + '" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>'
      : '<video class="pv-hero-media" controls autoplay muted playsinline preload="auto" src="' + escAttr(videoUrl) + '"></video>';
    mediaCaption = a.title;
  } else if (podcastUrl && podcastEmbeddable) {
    media = '<iframe class="pv-hero-media pv-hero-embed" src="' + escAttr(podcastUrl) + '" allow="autoplay; encrypted-media"></iframe>';
    mediaCaption = a.title;
  } else if (slides.length > 1) {
    /* 与前台详情页一致：图片下方左侧图注、右侧箭头（点击图片或箭头看下一张） */
    media = '<div class="pv-carousel">' +
      '<img class="pv-hero-media" id="pv-hero-img" src="' + escAttr(slides[0].src) + '" alt="' + escAttr(slides[0].alt || slides[0].cap || a.title) + '">' +
      '</div>' +
      '<div class="pv-hero-meta"><span class="pv-hero-cap" id="pv-hero-cap">' + esc(slides[0].cap) + '</span>' +
      '<button type="button" class="pv-hero-more" id="pv-hero-more" aria-label="' + (zh ? '下一张' : 'Next image') + '">&#8594;</button></div>';
    mediaCaption = '';
    carouselScript = '<script>\n(function(){\n  var slides = ' + JSON.stringify(slides).replace(/</g, '\\u003c') + ';\n' +
      '  var i = 0, img = document.getElementById("pv-hero-img"), cap = document.getElementById("pv-hero-cap");\n' +
      '  if (!img) return;\n' +
      '  function show(n){\n' +
      '    i = (n + slides.length) % slides.length;\n' +
      '    img.src = slides[i].src;\n' +
      '    img.alt = String(slides[i].alt || "").replace(/<[^>]+>/g, "") || String(slides[i].cap || "").replace(/<[^>]+>/g, "") || ' + JSON.stringify(a.title) + ';\n' +
      '    if (cap) cap.textContent = slides[i].cap;\n' +
      '  }\n' +
      '  img.addEventListener("click", function(){ show(i + 1); });\n' +
      '  var more = document.getElementById("pv-hero-more");\n' +
      '  if (more) more.addEventListener("click", function(){ show(i + 1); });\n' +
      '})();\n</script>';
  } else if (slides.length === 1) {
    media = '<img class="pv-hero-media" src="' + escAttr(slides[0].src) + '" alt="' + escAttr(slides[0].alt || slides[0].cap || a.title) + '">';
    mediaCaption = slides[0].cap;
  }
  /* 非嵌入型播客链接：保留封面图，并补一条收听链接 */
  const listenHtml = (podcastUrl && !podcastEmbeddable)
    ? '<p class="pv-listen"><a href="' + escAttr(podcastUrl) + '" target="_blank" rel="noopener noreferrer">' + (zh ? '收听播客 →' : 'Listen to the podcast →') + '</a></p>'
    : '';

  /* 右上角关联卡片（预览页不跳转，仅展示） */
  const cardTag = opts.preview ? 'div' : 'a';
  const sideCards = standaloneSideCards(a, lang, allPublished);
  const sideCardsHtml = sideCards.map(x =>
    '<' + cardTag + ' class="pv-side-card"' + (opts.preview ? '' : ' href="' + escAttr(x.href) + '"') + '><span class="pv-sc-img"><img src="' + escAttr(x.cover) + '" alt="' + escAttr(x.title) + '" loading="lazy"></span><span class="pv-sc-title">' + esc(x.title) + '</span><span class="pv-sc-cat">' + esc(x.lbl) + '</span></' + cardTag + '>'
  ).join('\n');

  /* 底部其他同类（预览页不跳转，仅展示） */
  const others = standaloneOthers(a, lang, allPublished);
  const othersHtml = others.map(x =>
    '<' + cardTag + ' class="pv-other-card"' + (opts.preview ? '' : ' href="' + escAttr(x.href) + '"') + '><span class="pv-oc-img"><img src="' + escAttr(x.cover) + '" alt="' + escAttr(x.title) + '" loading="lazy"></span><span class="pv-oc-title">' + esc(x.title) + '</span><span class="pv-oc-sub">' + esc(x.sub) + '</span></' + cardTag + '>'
  ).join('\n');

  /* 语言切换 / 分享链接 */
  const otherLang = zh ? 'en' : 'zh';
  let langHref = '';
  if (opts.preview) {
    const ref = opts.pid ? ('pid=' + encodeURIComponent(opts.pid)) : ('id=' + encodeURIComponent(a.id || a.slug));
    langHref = '/kcms/preview?lang=' + otherLang + '&' + ref + '&t=' + encodeURIComponent(opts.token || '');
  } else {
    const odb = store.load(otherLang);
    const counterpart = odb.articles.find(x => x.status === 'published' && (x.id === a.linkedId || x.linkedId === a.id));
    langHref = counterpart ? '/share/' + otherLang + '/' + counterpart.slug + '.html' : '';
  }

  /* 右上角圆形中英文切换按钮（预览与分享页一致） */
  const controls = langHref
    ? '<div class="pv-ctrl"><a href="' + escAttr(langHref) + '" aria-label="' + (zh ? 'Switch to English' : '切换到中文') + '">' + (zh ? 'EN' : '中') + '</a></div>'
    : '';

  return '<!DOCTYPE html>\n<html lang="' + (zh ? 'zh' : 'en') + '">\n<head>\n<meta charset="UTF-8">\n' +
'<meta name="viewport" content="width=device-width, initial-scale=1.0">\n' +
'<title>' + esc(a.title) + ' | Knitting Circle</title>\n' +
'<style>\n' +
'*{margin:0;padding:0;box-sizing:border-box}\n' +
'body{font-family:"Kreadon",-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;color:#111;background:#fff;font-size:15px;line-height:1.8;-webkit-font-smoothing:antialiased}\n' +
'.pv-ctrl{position:fixed;right:24px;top:24px;z-index:99;display:block}\n' +
'.pv-ctrl a{display:flex;align-items:center;justify-content:center;width:46px;height:46px;border-radius:50%;border:1px solid #111;background:#fff;color:#111;text-decoration:none;font-family:inherit;font-size:12px;letter-spacing:.04em;line-height:1;box-shadow:0 4px 16px rgba(0,0,0,.06);transition:background .18s,color .18s}\n' +
'.pv-ctrl a:hover{background:#111;color:#fff}\n' +
'.pv-wrap{max-width:1340px;margin:0 auto;padding:90px 48px 120px}\n' +
'.pv-grid{display:grid;grid-template-columns:198px minmax(0,1fr) 300px;column-gap:30px;row-gap:0;align-items:start}\n' +
'.pv-rail{grid-column:1;display:flex;align-items:center;gap:0;padding-top:14px}\n' +
'.pv-rail .rl{display:inline-block;font-size:14px;letter-spacing:.02em;white-space:nowrap;padding-right:12px}\n' +
'.pv-rail .line{position:relative;flex:1;height:2px;background:#111;margin-right:8px}\n' +
'.pv-rail .line::after{content:"";position:absolute;right:-5px;top:-4px;width:10px;height:10px;border-radius:50%;background:#111}\n' +
'.pv-main{grid-column:2;min-width:0}\n' +
'.pv-side{grid-column:3;display:flex;flex-direction:column;gap:34px}\n' +
'.pv-title-row{display:flex;align-items:center;gap:24px}\n' +
'h1{font-size:clamp(38px,4.6vw,64px);line-height:1.04;font-weight:700}\n' +
'.pv-leader{flex:1;height:2px;background:#111;position:relative}\n' +
'.pv-leader::after{content:"";position:absolute;right:-5px;top:-4px;width:10px;height:10px;border-radius:50%;background:#111}\n' +
'.pv-meta{margin:14px 0 0;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#888}\n' +
'.pv-hero{margin:34px 0 0}\n' +
'.pv-hero-media{width:100%;display:block;background:#000}\n' +
'video.pv-hero-media{max-width:100%}\n' +
'.pv-carousel{line-height:0}\n' +
'.pv-carousel img{cursor:pointer}\n' +
'.pv-hero-meta{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;padding:14px 2px 0;margin-bottom:4px}\n' +
'.pv-hero-meta .pv-hero-cap{margin:0}\n' +
'.pv-hero-more{border:0;background:none;padding:0;font-family:inherit;font-size:20px;line-height:1;color:#111;cursor:pointer}\n' +
'iframe.pv-hero-media{aspect-ratio:16/9;border:0}\n' +
'iframe.pv-hero-embed{aspect-ratio:auto;height:180px}\n' +
'.pv-hero-cap{margin-top:8px;font-size:12px;color:#888}\n' +
'.pv-listen{margin-top:10px;font-size:13px;letter-spacing:.06em}\n' +
'.pv-listen a{color:#111;text-decoration:underline;text-underline-offset:4px}\n' +
'.pv-cols{display:grid;grid-template-columns:minmax(0,1fr) 240px;column-gap:56px;margin-top:38px;align-items:start}\n' +
'.pv-cols.pv-cols--single{grid-template-columns:1fr}\n' +
'.pv-cols.pv-cols--single .pv-details{grid-column:1;margin-top:0}\n' +
'.pv-body p{margin-bottom:1.2em;line-height:1.9}\n' +
'.kc-artist-bio{margin-top:40px}\n' +
'.kc-artist-bio-title{font-size:15px;letter-spacing:.1em;text-transform:uppercase;font-weight:700;margin:0 0 12px}\n' +
'.kc-artist-bio p{margin-bottom:1.2em}\n' +
'.pv-details{grid-column:2}\n' +
'.side-text h4{font-size:15px;letter-spacing:.1em;text-transform:uppercase;margin:26px 0 10px;font-weight:700}\n' +
'.side-text h4:first-child{margin-top:0}\n' +
'.side-text ul{list-style:none}\n' +
'.side-text li{line-height:1.8}\n' +
'.pv-side-card,.pv-other-card{display:block;text-decoration:none;color:inherit}\n' +
'.pv--preview .pv-side-card,.pv--preview .pv-other-card{cursor:default}\n' +
'.pv-sc-img,.pv-oc-img{display:block;background:#ececec;overflow:hidden}\n' +
'.pv-sc-img img,.pv-oc-img img{width:100%;display:block}\n' +
'.pv-oc-img{aspect-ratio:4/3}\n' +
'.pv-oc-img img{height:100%;object-fit:cover}\n' +
'.pv-sc-title,.pv-oc-title{display:block;font-size:20px;font-weight:700;text-transform:uppercase;line-height:1.25;margin-top:10px}\n' +
'.pv-sc-cat,.pv-oc-sub{display:block;font-size:15px;color:#888;text-transform:uppercase;margin-top:2px}\n' +
'.pv-others{display:grid;grid-template-columns:198px minmax(0,1fr);column-gap:0;margin-top:90px}\n' +
'.pv-orail{display:flex;align-items:center;justify-content:flex-end}\n' +
'.pv-orail .rl{font-size:15px;letter-spacing:1.5px;line-height:1.5;white-space:nowrap;padding-right:14px}\n' +
'.pv-orail .line{position:relative;flex:0 0 56px;height:2px;background:#111}\n' +
'.pv-orail .line::after{content:"";position:absolute;right:-5px;top:-4px;width:10px;height:10px;border-radius:50%;background:#111}\n' +
'.pv-ocontent{border-top:2px solid #111;padding-top:32px;min-width:0}\n' +
'.pv-others .pv-ogrid{display:grid;grid-template-columns:repeat(3,1fr);gap:30px}\n' +
'.pv-others .pv-oc-title{font-size:30px;line-height:1.2;margin-top:14px}\n' +
'.pv-others .pv-oc-sub{font-size:20px;margin-top:0}\n' +
'.btn{display:block;width:100%;text-align:center;border:1px solid #111;padding:14px 20px;margin-top:48px;font-size:12px;letter-spacing:.22em;text-transform:uppercase;color:#111;text-decoration:none;background:#fff;cursor:pointer}\n' +
'.btn:hover{background:#111;color:#fff}\n' +
'@media(max-width:1100px){.pv-grid{grid-template-columns:1fr}.pv-rail{display:none}.pv-main,.pv-side{grid-column:1}.pv-side{flex-direction:row;overflow:auto;margin-top:36px}.pv-cols{grid-template-columns:1fr}.pv-details{grid-column:1;margin-top:34px}.pv-others{grid-template-columns:1fr}.pv-orail{display:none}}\n' +
'@media(max-width:720px){.pv-wrap{padding:50px 20px 90px}.pv-others .pv-ogrid{grid-template-columns:1fr}.pv-title-row{flex-wrap:wrap;padding-right:52px}.pv-ctrl{right:14px;top:14px}.pv-ctrl a{width:40px;height:40px}}\n' +
'</style>\n</head>\n<body' + (opts.preview ? ' class="pv--preview"' : '') + '>\n' +
'<div class="pv-wrap">\n' +
'  <div class="pv-grid">\n' +
'    <aside class="pv-rail"><span class="rl">' + esc(railLabel) + '</span><span class="line"></span></aside>\n' +
'    <div class="pv-main">\n' +
'      <div class="pv-title-row"><h1>' + esc(a.title) + '</h1><span class="pv-leader"></span></div>\n' +
'      ' + (metaLine ? '<p class="pv-meta">' + esc(metaLine) + '</p>' : '') + '\n' +
'      <div class="pv-hero">' + media + (mediaCaption ? '<p class="pv-hero-cap" id="pv-hero-cap">' + esc(mediaCaption) + '</p>' : '') + listenHtml + '</div>\n' +
'      <div class="pv-cols' + (String(a.body || '').replace(/<[^>]+>/g, '').trim() ? '' : ' pv-cols--single') + '">\n' +
'        <div class="pv-body">' + (ensureParagraphs(a.body) || '') + bio + '</div>\n' +
'        <div class="pv-details">' + (sideHtml || '') + '</div>\n' +
'      </div>\n' +
'      ' + book + '\n' +
'    </div>\n' +
'    <aside class="pv-side">' + sideCardsHtml + '</aside>\n' +
'  </div>\n' +
(othersHtml ? '  <section class="pv-others">\n' +
'    <aside class="pv-orail" aria-hidden="true"><span class="rl">' + (zh ? '其他' + cat.zh : 'OTHER<br>' + cat.en.toUpperCase()) + '</span><span class="line"></span></aside>\n' +
'    <div class="pv-ocontent"><div class="pv-ogrid">' + othersHtml + '</div></div>\n' +
'  </section>\n' : '') +
'</div>\n' +
controls + '\n' +
carouselScript + '\n' +
'</body>\n</html>';
}

function buildPreviewHtml(a, lang, allPublished, opts) {
  return buildStandaloneHtml(a, lang, allPublished, Object.assign({ preview: true }, opts || {}));
}

function renderSharePage(a, lang, allPublished) {
  const file = lang === 'zh' ? ('share/zh/' + a.slug + '.html') : ('share/en/' + a.slug + '.html');
  write(file, buildStandaloneHtml(a, lang, allPublished, { preview: false }));
  return file;
}

module.exports = { CATS, CAT_ORDER, SEEDS, renderLanguage, renderDetail, buildDetailHtml, buildPreviewHtml, buildStandaloneHtml, renderSharePage, renderIndex, updateSearch, ROOT };
