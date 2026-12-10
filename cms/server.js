/* ============================================================
   KC-CMS 后台服务（Express）
   - 静态托管整个站点（根目录英文站 + /zh 中文站）
   - /kcms/admin  管理面板（中英文合并编辑，列表只显示中文）
   - /kcms/api/*  管理 API（简单密码登录）
   - /kcms-uploads/* 上传图片/视频
   数据模型：一篇文章 = 中文 + 英文两个语言版本（linkedId 双向关联），
   统一保存/发布/删除。
   启动：cd cms && node server.js
   ============================================================ */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const gen = require('./lib/generator');
const store = require('./lib/store');

const CONFIG_FILE = path.join(__dirname, 'config.json');
const config = Object.assign(
  { port: 8688, password: 'kc2026' },
  fs.existsSync(CONFIG_FILE) ? JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) : {}
);

const app = express();
app.use(express.json({ limit: '300mb' }));

/* ---------- 会话（内存）与用户角色 ---------- */
/* 账号存储：走 store（MySQL / JSON 双模式，与其他数据一致） */
function loadUsers() { return store.loadUsers(); }
function saveUsers(users) { store.saveUsers(users); }
const ROLE_LEVEL = { viewer: 0, editor: 1, approver: 2, admin: 3 };
const sessions = new Map(); // token -> { username, role }
const previewSnaps = new Map(); // pid -> { ts, zh, en }（仅内存，预览未保存内容，不写数据库）
function auth(req, res, next) {
  const t = req.headers['x-kcms-token'];
  const info = t ? sessions.get(t) : null;
  if (info) { req.user = info; return next(); }
  res.status(401).json({ error: '未登录' });
}
function requireRole(min) {
  return function (req, res, next) {
    if (!req.user) return res.status(401).json({ error: '未登录' });
    if ((ROLE_LEVEL[req.user.role] || 0) >= (ROLE_LEVEL[min] || 0)) return next();
    res.status(403).json({ error: '当前账号无此操作权限（需要 ' + min + ' 及以上）' });
  };
}

/* ---------- 静态：站点本体 ---------- */
/* 安全：禁止通过 URL 访问后台源码、账号数据、git 仓库与构建配置。
   （否则部署到公网后 /cms/data/users.json 等会被直接下载） */
const SENSITIVE = [
  /^\/cms(\/|$)/i,        /* 后台源码与数据（管理面板在 /kcms/admin，不受影响） */
  /^\/\.git(\/|$)/i,
  /^\/\.gitignore$/i,
  /^\/netlify-build\.js$/i,
  /^\/netlify\.toml$/i,
  /^\/server\.js$/i,
  /^\/build-zh\.js$/i,
  /^\/tools(\/|$)/i,
  /^\/data(\/|$)/i
];
app.use((req, res, next) => {
  if (SENSITIVE.some(re => re.test(req.path))) return res.status(404).end();
  next();
});
app.use('/', express.static(ROOT, { etag: false, lastModified: false, maxAge: 0, setHeaders: (res) => res.setHeader('Cache-Control', 'no-store') }));

/* ---------- 静态：上传文件 / 后台页面 ---------- */
/* 上传目录放在项目根目录（与前台 /kcms-uploads/... 引用一致），
   这样 Netlify 静态托管与后端服务都能直接访问同一批文件 */
const UPLOAD_DIR = path.join(ROOT, 'kcms-uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use('/kcms-uploads', express.static(UPLOAD_DIR, { etag: false, lastModified: false, maxAge: 0 }));
/* 后台配置（前台域名等）注入：admin.js 读取 window.KC_SITE_BASE
   siteBase 留空时，前端会用「当前访问地址」作为前台根地址（单服务器部署）。
   这里额外记录实际生效的地址，便于排查。 */
app.get('/kcms/site-config.js', (req, res) => {
  res.type('application/javascript');
  res.setHeader('Cache-Control', 'no-store');
  const base = String(config.siteBase || '').replace(/\/+$/, '');
  res.send(
    'window.KC_SITE_BASE = ' + JSON.stringify(base) + ';\n' +
    'window.KC_SYNC_GIT = ' + JSON.stringify(!!config.syncGit) + ';\n'
  );
});
app.use('/kcms/admin', express.static(path.join(__dirname, 'public'), { index: 'admin.html', etag: false, maxAge: 0, setHeaders: (res) => res.setHeader('Cache-Control', 'no-store') }));
app.get('/kcms', (req, res) => res.redirect('/kcms/admin/'));

/* ---------- 登录 ---------- */
app.post('/kcms/api/login', (req, res) => {
  const username = cleanStr(req.body && req.body.username);
  const password = String((req.body && req.body.password) || '');
  const users = loadUsers();
  const u = users.find(x => x.username.toLowerCase() === username.toLowerCase() && x.password === password);
  if (u) {
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, { username: u.username, role: u.role });
    res.json({ ok: true, token, user: { username: u.username, role: u.role } });
  } else {
    res.status(401).json({ error: '用户名或密码错误' });
  }
});
app.get('/kcms/api/me', auth, (req, res) => res.json({ user: req.user }));
/* 注册：新账号默认 viewer（仅浏览），由 Admin 后续调整权限 */
app.post('/kcms/api/register', (req, res) => {
  const username = cleanStr(req.body && req.body.username);
  const password = String((req.body && req.body.password) || '');
  if (username.length < 2 || username.length > 32) return res.status(400).json({ error: '用户名需为 2-32 个字符' });
  if (!/^[A-Za-z0-9_.-]+$/.test(username)) return res.status(400).json({ error: '用户名只能包含字母、数字、下划线、点和中划线' });
  if (password.length < 4) return res.status(400).json({ error: '密码至少 4 位' });
  const users = loadUsers();
  if (users.some(x => x.username.toLowerCase() === username.toLowerCase())) return res.status(400).json({ error: '该用户名已被注册' });
  const u = { username, password, role: 'viewer', createdAt: Date.now() };
  users.push(u);
  saveUsers(users);
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { username: u.username, role: u.role });
  res.json({ ok: true, token, user: { username: u.username, role: u.role } });
});
app.post('/kcms/api/logout', (req, res) => {
  const t = req.headers['x-kcms-token'];
  if (t) sessions.delete(t);
  res.json({ ok: true });
});

/* ---------- 工具 ---------- */
function cleanStr(v) { return String(v == null ? '' : v).trim(); }
function escHtml(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function cleanEd(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const S = (v) => cleanStr(v);
  const B = (v) => v === true || v === 'true';
  const G = (o) => ({ zh: S(o && o.zh), en: S(o && o.en), show: B(o && o.show) });
  const list = (raw.people && Array.isArray(raw.people.list)) ? raw.people.list.map(a => ({ nZh: S(a.nZh), nEn: S(a.nEn), iZh: S(a.iZh), iEn: S(a.iEn) })).filter(a => a.nZh || a.nEn || a.iZh || a.iEn) : [];
  const cf = Array.isArray(raw.customFields) ? raw.customFields.map(f => ({ tZh: S(f.tZh), cZh: S(f.cZh), tEn: S(f.tEn), cEn: S(f.cEn), show: B(f.show) })).filter(f => f.tZh || f.tEn || f.cZh || f.cEn) : [];
  return {
    date: S(raw.date),
    podcast: S(raw.podcast),
    people: { show: B(raw.people && raw.people.show), plural: B(raw.people && raw.people.plural), list: list },
    specialThanks: G(raw.specialThanks),
    customFields: cf,
    others: G(raw.others),
    otherSlugs: Array.isArray(raw.otherSlugs) ? raw.otherSlugs.map(S).filter(Boolean).slice(0, 3) : null
  };
}
function cleanVid(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const S = (v) => cleanStr(v);
  const B = (v) => v === true || v === 'true';
  const G = (o) => ({ zh: S(o && o.zh), en: S(o && o.en), show: B(o && o.show) });
  const list = (raw.authors && Array.isArray(raw.authors.list)) ? raw.authors.list.map(a => ({ nZh: S(a.nZh), nEn: S(a.nEn), iZh: S(a.iZh), iEn: S(a.iEn) })).filter(a => a.nZh || a.nEn || a.iZh || a.iEn) : [];
  const cf = Array.isArray(raw.customFields) ? raw.customFields.map(f => ({ tZh: S(f.tZh), cZh: S(f.cZh), tEn: S(f.tEn), cEn: S(f.cEn), show: B(f.show) })).filter(f => f.tZh || f.tEn || f.cZh || f.cEn) : [];
  return {
    date: S(raw.date),
    video: S(raw.video),
    authors: { show: B(raw.authors && raw.authors.show), plural: B(raw.authors && raw.authors.plural), list: list },
    specialThanks: G(raw.specialThanks),
    customFields: cf,
    others: G(raw.others),
    otherSlugs: Array.isArray(raw.otherSlugs) ? raw.otherSlugs.map(S).filter(Boolean).slice(0, 3) : null
  };
}
function cleanEvt(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const S = (v) => cleanStr(v);
  const B = (v) => v === true || v === 'true';
  const G = (o) => ({ zh: S(o && o.zh), en: S(o && o.en), show: B(o && o.show) });
  const list = (raw.organizers && Array.isArray(raw.organizers.list)) ? raw.organizers.list.map(a => ({ nZh: S(a.nZh), nEn: S(a.nEn), iZh: S(a.iZh), iEn: S(a.iEn) })).filter(a => a.nZh || a.nEn || a.iZh || a.iEn) : [];
  const cf = Array.isArray(raw.customFields) ? raw.customFields.map(f => ({ tZh: S(f.tZh), cZh: S(f.cZh), tEn: S(f.tEn), cEn: S(f.cEn), show: B(f.show) })).filter(f => f.tZh || f.tEn || f.cZh || f.cEn) : [];
  return {
    startDate: S(raw.startDate), endDate: S(raw.endDate),
    startTime: S(raw.startTime), endTime: S(raw.endTime),
    status: ['upcoming', 'past'].indexOf(raw.status) !== -1 ? raw.status : '',
    organizers: { show: B(raw.organizers && raw.organizers.show), plural: B(raw.organizers && raw.organizers.plural), list: list },
    specialThanks: G(raw.specialThanks),
    customFields: cf,
    others: G(raw.others),
    book: { url: S(raw.book && raw.book.url) },
    otherSlugs: Array.isArray(raw.otherSlugs) ? raw.otherSlugs.map(S).filter(Boolean).slice(0, 3) : null
  };
}
function cleanComm(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const S = (v) => cleanStr(v);
  const B = (v) => v === true || v === 'true';
  const G = (o) => ({ zh: S(o && o.zh), en: S(o && o.en), show: B(o && o.show) });
  const list = (raw.artists && Array.isArray(raw.artists.list)) ? raw.artists.list.map(a => ({ nZh: S(a.nZh), nEn: S(a.nEn), iZh: S(a.iZh), iEn: S(a.iEn) })).filter(a => a.nZh || a.nEn || a.iZh || a.iEn) : [];
  const cf = Array.isArray(raw.customFields) ? raw.customFields.map(f => ({ tZh: S(f.tZh), cZh: S(f.cZh), tEn: S(f.tEn), cEn: S(f.cEn), show: B(f.show) })).filter(f => f.tZh || f.tEn || f.cZh || f.cEn) : [];
  return {
    status: ['onview', 'upcoming', 'past'].indexOf(raw.status) !== -1 ? raw.status : '',
    artists: { show: B(raw.artists && raw.artists.show), plural: B(raw.artists && raw.artists.plural), list: list },
    medium: G(raw.medium), source: G(raw.source), specialThanks: G(raw.specialThanks),
    artistBio: G(raw.artistBio),
    customFields: cf, others: G(raw.others),
    otherSlugs: Array.isArray(raw.otherSlugs) ? raw.otherSlugs.map(S).filter(Boolean).slice(0, 3) : null
  };
}
function cleanExh(raw) {
  raw = raw && typeof raw === 'object' ? raw : {};
  const S = (v) => cleanStr(v);
  const B = (v) => v === true || v === 'true';
  const G = (o) => ({ zh: S(o && o.zh), en: S(o && o.en), show: B(o && o.show), plural: B(o && o.plural) });
  const cf = Array.isArray(raw.customFields) ? raw.customFields.map(f => ({
    tZh: S(f.tZh), cZh: S(f.cZh), tEn: S(f.tEn), cEn: S(f.cEn), show: B(f.show)
  })).filter(f => f.tZh || f.tEn || f.cZh || f.cEn) : [];
  return {
    status: ['onview', 'upcoming', 'past'].indexOf(raw.status) !== -1 ? raw.status : '',
    startDate: S(raw.startDate), endDate: S(raw.endDate),
    artists: G(raw.artists),
    specialThanks: G(raw.specialThanks),
    curators: G(raw.curators),
    exhibitionManager: G(raw.exhibitionManager),
    editor: G(raw.editor),
    communications: G(raw.communications),
    graphicDesign: G(raw.graphicDesign),
    linting: G(raw.linting),
    customFields: cf,
    others: G(raw.others),
    book: { url: S(raw.book && raw.book.url), show: B(raw.book && raw.book.show) },
    otherSlugs: Array.isArray(raw.otherSlugs) ? raw.otherSlugs.map(S).filter(Boolean).slice(0, 3) : null
  };
}
function slugify(v) {
  return cleanStr(v).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
}
function findPair(zhId) {
  // 返回 {zh, en}；zhId 为中文文章 id
  const zdb = store.load('zh');
  const zh = zdb.articles.find(x => x.id === zhId);
  if (!zh) return null;
  const edb = store.load('en');
  const en = edb.articles.find(x => x.id === zh.linkedId || x.linkedId === zh.id) || null;
  return { zh, en, zdb, edb };
}
/* 生成文件路径判断：数据里可能存着相对路径，也可能是旧版本写入的绝对路径
   （复制整个项目文件夹后绝对路径会指向旧目录，导致误判「原有页面」）。
   统一按相对项目根目录的尾部路径比较，保证项目可整体复制/迁移。 */
function isGeneratedFile(db, relPath) {
  const rel = String(relPath).replace(/\\/g, '/');
  const list = Array.isArray(db.generatedFiles) ? db.generatedFiles : [];
  return list.some(g => {
    const s = String(g).replace(/\\/g, '/');
    return s === rel || s.endsWith('/' + rel);
  });
}
function slugAvailable(lang, slug, db, selfId) {
  if (!slug) return { ok: false, error: 'slug 不能为空' };
  const rel = (lang === 'zh' ? 'zh/' : '') + slug + '.html';
  const file = path.join(ROOT, rel);
  if (fs.existsSync(file) && !isGeneratedFile(db, rel)) {
    return { ok: false, error: `文件 ${slug}.html 已存在（原有页面），请换一个 slug` };
  }
  const dup = db.articles.find(x => x.slug === slug && x.id !== selfId);
  if (dup) return { ok: false, error: `slug "${slug}" 已被另一篇文章使用` };
  return { ok: true };
}
function removeDetailFile(lang, slug, db) {
  const rel = (lang === 'zh' ? 'zh/' : '') + slug + '.html';
  const file = path.join(ROOT, rel);
  const list = Array.isArray(db.generatedFiles) ? db.generatedFiles : [];
  const norm = String(rel).replace(/\\/g, '/');
  const i = list.findIndex(g => {
    const s = String(g).replace(/\\/g, '/');
    return s === norm || s.endsWith('/' + norm);
  });
  if (i !== -1 && fs.existsSync(file)) {
    fs.unlinkSync(file);
    db.generatedFiles.splice(i, 1);
  }
}

/* ---------- 文章预览（任何登录用户可预览，不写入站点文件） ---------- */
/* ---------- 文章预览（独立页面，不与前台绑定；URL token 鉴权） ---------- */
/* 用当前表单内容生成一次性预览快照（不保存、不修改线上文章） */
app.post('/kcms/api/preview', auth, (req, res) => {
  const b = req.body || {};
  const common = b.common || {};
  const zhIn = b.zh || {};
  const enIn = b.en || {};
  const slug = cleanStr(common.slug);
  if (!slug) return res.status(400).json({ error: '请先填写 URL Slug' });
  const category = gen.CATS[common.category] ? common.category : 'exhibitions';
  const mk = (lang, input, id) => ({
    id: id,
    slug: slug,
    category: category,
    cover: cleanStr(common.cover),
    video: cleanStr(common.video),
    heroImages: Array.isArray(common.heroImages) ? common.heroImages.map(im => ({
      src: cleanStr(im.src),
      capZh: cleanStr(im.capZh !== undefined ? im.capZh : im.caption),
      capEn: cleanStr(im.capEn !== undefined ? im.capEn : im.caption)
    })) : [],
    sideCards: Array.isArray(common.sideCards) ? common.sideCards.map(cleanStr).filter(Boolean).slice(0, 5) : [],
    exh: category === 'exhibitions' ? cleanExh(common.exh) : null,
    comm: category === 'commissions' ? cleanComm(common.comm) : null,
    vid: category === 'watch' ? cleanVid(common.vid) : null,
    evt: category === 'events' ? cleanEvt(common.evt) : null,
    ed: ['read', 'conversations', 'podcast'].indexOf(category) !== -1 ? cleanEd(common.ed) : null,
    status: 'draft',
    title: cleanStr(input.title),
    body: String(input.body || ''),
    sideInfo: String(input.sideInfo || ''),
    badge: cleanStr(input.badge),
    linkedId: null
  });
  const zh = mk('zh', zhIn, 'pv-zh-' + Date.now());
  const enHasContent = cleanStr(enIn.title) || String(enIn.body || '').trim() || String(enIn.sideInfo || '').trim();
  const en = enHasContent ? mk('en', enIn, 'pv-en-' + Date.now()) : null;
  zh.linkedId = en ? en.id : null;
  if (en) en.linkedId = zh.id;
  const pid = crypto.randomBytes(12).toString('hex');
  previewSnaps.set(pid, { ts: Date.now(), zh: zh, en: en });
  for (const [k, v] of previewSnaps) {
    if (Date.now() - v.ts > 30 * 60 * 1000) previewSnaps.delete(k);
  }
  res.json({ pid: pid });
});

app.get('/kcms/preview', (req, res) => {
  const tk = cleanStr(req.query.t) || cleanStr(req.headers['x-kcms-token']);
  if (!tk || !sessions.get(tk)) {
    return res.status(401).send('<meta charset="utf-8"><div style="font-family:sans-serif;padding:60px;text-align:center"><p style="font-size:16px">预览会话已失效，请回到后台重新登录后再预览。</p><p><a href="/kcms/admin/">返回后台</a></p></div>');
  }
  const lang = req.query.lang === 'en' ? 'en' : 'zh';
  const pid = cleanStr(req.query.pid);
  /* 优先使用表单实时快照（未保存的修改也能预览） */
  if (pid) {
    const snap = previewSnaps.get(pid);
    if (!snap) {
      return res.status(404).send('<meta charset="utf-8"><div style="font-family:sans-serif;padding:60px;text-align:center"><p style="font-size:16px">预览已过期，请回到后台重新点击「预览」。</p><p><a href="/kcms/admin/">返回后台</a></p></div>');
    }
    const a = lang === 'en' ? snap.en : snap.zh;
    if (!a) {
      return res.send('<meta charset="utf-8"><div style="font-family:sans-serif;padding:60px;text-align:center"><p style="font-size:16px">该文章暂无英文版本，请先在后台填写英文内容后再预览。</p><p><a href="/kcms/admin/">返回后台</a></p></div>');
    }
    const db = store.load(lang);
    const list = db.articles.filter(x => x.slug !== a.slug).concat([a]);
    let html;
    try {
      html = gen.buildPreviewHtml(a, lang, list, { token: tk, pid: pid });
    } catch (e) {
      return res.status(500).send('<meta charset="utf-8"><p style="font-family:sans-serif;padding:40px">预览生成失败：' + escHtml(e.message) + '</p>');
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(html);
  }
  const key = cleanStr(req.query.id);
  const db = store.load(lang);
  const a = db.articles.find(x => x.id === key || x.linkedId === key || x.slug === key);
  if (!a) {
    if (lang === 'en') {
      const zdb = store.load('zh');
      const z = zdb.articles.find(x => x.id === key || x.slug === key);
      if (z && !z.linkedId) {
        return res.send('<meta charset="utf-8"><div style="font-family:sans-serif;padding:60px;text-align:center"><p style="font-size:16px">该文章暂无英文版本，请先在后台填写英文内容并保存后再预览。</p><p><a href="/kcms/admin/">返回后台</a></p></div>');
      }
    }
    return res.status(404).send('<meta charset="utf-8"><p style="font-family:sans-serif;padding:40px">未找到该文章</p>');
  }
  let html;
  try {
    html = gen.buildPreviewHtml(a, lang, db.articles, { token: tk });
  } catch (e) {
    return res.status(500).send('<meta charset="utf-8"><p style="font-family:sans-serif;padding:40px">预览生成失败：' + escHtml(e.message) + '</p>');
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(html);
});

/* ---------- 用户权限管理（仅 Admin） ---------- */
app.get('/kcms/api/users', auth, requireRole('admin'), (req, res) => {
  const users = loadUsers().map(u => ({ username: u.username, role: u.role }));
  res.json({ users });
});
app.post('/kcms/api/users/:username/role', auth, requireRole('admin'), (req, res) => {
  const username = cleanStr(req.params.username);
  const role = cleanStr(req.body && req.body.role);
  if (!['viewer', 'editor', 'approver'].includes(role)) return res.status(400).json({ error: '无效的角色（管理员唯一，不可授予）' });
  if (username.toLowerCase() === req.user.username.toLowerCase()) return res.status(400).json({ error: '不能修改自己的权限' });
  const users = loadUsers();
  const u = users.find(x => x.username.toLowerCase() === username.toLowerCase());
  if (!u) return res.status(404).json({ error: '用户不存在' });
  const admins = users.filter(x => x.role === 'admin' && x.username !== u.username);
  if (u.role === 'admin' && role !== 'admin' && admins.length === 0) return res.status(400).json({ error: '至少需要保留一名管理员' });
  u.role = role;
  saveUsers(users);
  /* 同步更新该用户的活动会话 */
  for (const [t, info] of sessions) {
    if (info.username.toLowerCase() === u.username.toLowerCase()) info.role = role;
  }
  res.json({ ok: true });
});

/* ---------- 目录：前端已有内容（原站旧文章 + 已发布文章），供右侧关联卡片选择 ---------- */
app.get('/kcms/api/catalog', auth, (req, res) => {
  const out = {};
  for (const lang of ['zh', 'en']) {
    const list = [];
    const seeds = gen.SEEDS[lang] || {};
    for (const [cat, arr] of Object.entries(seeds)) {
      for (const s of arr) list.push({ slug: s.slug, title: s.title, cover: s.cover, cat, origin: 'site' });
    }
    const db = store.load(lang);
    for (const a of db.articles.filter(x => x.status === 'published')) {
      list.push({ slug: a.slug, title: a.title, cover: a.cover, cat: a.category, origin: 'cms' });
    }
    out[lang] = list;
  }
  res.json({ catalog: out });
});

/* ---------- 其他同类内容候选（最近 3 个，供 Other Exhibitions/Commissions 勾选） ---------- */
app.get('/kcms/api/others', auth, (req, res) => {
  const cat = gen.CATS[req.query.category] ? req.query.category : 'exhibitions';
  const exclude = cleanStr(req.query.exclude);
  const db = store.load('zh');
  const items = [];
  const seen = {};
  const cms = db.articles
    .filter(x => x.status === 'published' && x.category === cat && x.slug !== exclude)
    .sort((a, b) => (b.publishedAt || b.updatedAt || 0) - (a.publishedAt || a.updatedAt || 0));
  for (const x of cms) {
    if (seen[x.slug]) continue;
    seen[x.slug] = 1;
    items.push({ slug: x.slug, title: x.title, cover: x.cover, cat });
  }
  const seeds = ((gen.SEEDS.zh || {})[cat] || []).filter(s => s.slug !== exclude);
  for (const s of seeds) {
    if (seen[s.slug]) continue;
    seen[s.slug] = 1;
    items.push({ slug: s.slug, title: s.title, cover: s.cover, cat });
  }
  res.json({ items: items.slice(0, 3) });
});

/* ---------- 文章列表（中文侧） ---------- */
app.get('/kcms/api/articles', auth, (req, res) => {
  const db = store.load('zh');
  res.json({ articles: db.articles });
});

/* ---------- 读取一篇文章（中文 + 英文合并） ---------- */
app.get('/kcms/api/article', auth, (req, res) => {
  const pair = findPair(req.query.id);
  if (!pair) return res.status(404).json({ error: '文章不存在' });
  const { zh, en } = pair;
  res.json({
    id: zh.id,
    common: {
      slug: zh.slug, category: zh.category, cover: zh.cover, video: zh.video || '',
      heroImages: zh.heroImages || [], sideCards: zh.sideCards || [], status: zh.status,
      exh: zh.exh || null,
      comm: zh.comm || null,
      vid: zh.vid || null,
      evt: zh.evt || null,
      ed: zh.ed || null
    },
    zh: { title: zh.title, body: zh.body, sideInfo: zh.sideInfo || '', badge: zh.badge || '', homeIntro: zh.homeIntro || '' },
    en: en ? { id: en.id, title: en.title, body: en.body, sideInfo: en.sideInfo || '', badge: en.badge || '', homeIntro: en.homeIntro || '' } : null
  });
});

/* ---------- 统一保存（中英文一起） ---------- */
app.post('/kcms/api/article', auth, requireRole('editor'), (req, res) => {
  const b = req.body || {};
  const common = b.common || {};
  const zhIn = b.zh || {};
  const enIn = b.en || {};
  const slug = slugify(common.slug);
  if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return res.status(400).json({ error: 'Slug 格式不正确：只能包含小写英文字母、数字和中划线（例如 affective-machine）' });
  const status = common.status === 'published' ? 'published' : 'draft';
  const category = gen.CATS[common.category] ? common.category : 'exhibitions';

  let pair;
  if (b.id) {
    pair = findPair(b.id);
    if (!pair) return res.status(404).json({ error: '文章不存在' });
  } else {
    pair = { zh: null, en: null, zdb: store.load('zh'), edb: store.load('en') };
  }
  const { zdb, edb } = pair;

  // slug 检查（两个语言目录各自检查；slug 变更时移除旧详情页）
  for (const [lang, db, old] of [['zh', zdb, pair.zh], ['en', edb, pair.en]]) {
    const chk = slugAvailable(lang, slug, db, old ? old.id : undefined);
    if (!chk.ok) return res.status(400).json({ error: (lang === 'zh' ? '中文站：' : '英文站：') + chk.error });
    if (old && old.slug !== slug && old.status === 'published') removeDetailFile(lang, old.slug, db);
  }

  function fill(a, langIn, lang) {
    a.title = cleanStr(langIn.title);
    a.body = String(langIn.body || '');
    a.sideInfo = String(langIn.sideInfo || '');
    a.badge = cleanStr(langIn.badge);
    a.homeIntro = String(langIn.homeIntro || '').trim();
    a.updatedAt = Date.now();
    return a;
  }
  function baseFields(a, old) {
    a.slug = slug;
    a.category = category;
    a.cover = cleanStr(common.cover);
    a.video = cleanStr(common.video);
    a.heroImages = Array.isArray(common.heroImages) ? common.heroImages.map(im => ({
      src: cleanStr(im.src),
      capZh: cleanStr(im.capZh !== undefined ? im.capZh : im.caption),
      capEn: cleanStr(im.capEn !== undefined ? im.capEn : im.caption)
    })) : [];
    a.sideCards = Array.isArray(common.sideCards) ? common.sideCards.map(cleanStr).filter(Boolean).slice(0, 5) : [];
    a.exh = category === 'exhibitions' ? cleanExh(common.exh) : null;
    a.comm = category === 'commissions' ? cleanComm(common.comm) : null;
    a.vid = category === 'watch' ? cleanVid(common.vid) : null;
    a.evt = category === 'events' ? cleanEvt(common.evt) : null;
    a.ed = ['read', 'conversations', 'podcast'].indexOf(category) !== -1 ? cleanEd(common.ed) : null;
    a.status = status;
    if (status === 'published' && !(old && old.publishedAt)) a.publishedAt = Date.now();
    return a;
  }

  // 中文
  let zh = pair.zh;
  if (zh) {
    baseFields(zh, zh); fill(zh, zhIn, 'zh');
    if (status !== 'published') zh.publishedAt = zh.publishedAt || null;
  } else {
    zh = baseFields(fill({ id: store.newId(), createdAt: Date.now() }, zhIn, 'zh'), null);
    zdb.articles.push(zh);
  }
  // 英文（en 内容为空且不存在旧英文 → 不创建）
  let en = pair.en;
  const enHasContent = cleanStr(enIn.title) || String(enIn.body || '').trim() || String(enIn.sideInfo || '').trim();
  if (en) {
    baseFields(en, en); fill(en, enIn, 'en');
  } else if (enHasContent) {
    en = baseFields(fill({ id: store.newId(), createdAt: Date.now(), artist: '', medium: '', source: '' }, enIn, 'en'), null);
    edb.articles.push(en);
  }
  zh.linkedId = en ? en.id : null;
  if (en) en.linkedId = zh.id;

  store.save('zh', zdb);
  store.save('en', edb);
  if (status === 'published') rerender();
  res.json({ ok: true, id: zh.id });
});

/* ---------- 发布 / 取消发布（中英文一起） ---------- */
app.post('/kcms/api/articles/:id/publish', auth, requireRole('approver'), (req, res) => {
  const pair = findPair(req.params.id);
  if (!pair) return res.status(404).json({ error: '文章不存在' });
  for (const [lang, db, a] of [['zh', pair.zdb, pair.zh], pair.en ? ['en', pair.edb, pair.en] : null].filter(Boolean)) {
    const chk = slugAvailable(lang, a.slug, db, a.id);
    if (!chk.ok) return res.status(400).json({ error: chk.error });
    a.status = 'published';
    a.publishedAt = a.publishedAt || Date.now();
    a.updatedAt = Date.now();
  }
  store.save('zh', pair.zdb);
  store.save('en', pair.edb);
  rerender();
  res.json({ ok: true });
});

app.post('/kcms/api/articles/:id/unpublish', auth, requireRole('approver'), (req, res) => {
  const pair = findPair(req.params.id);
  if (!pair) return res.status(404).json({ error: '文章不存在' });
  for (const [lang, db, a] of [['zh', pair.zdb, pair.zh], pair.en ? ['en', pair.edb, pair.en] : null].filter(Boolean)) {
    a.status = 'draft';
    a.updatedAt = Date.now();
    removeDetailFile(lang, a.slug, db);
  }
  store.save('zh', pair.zdb);
  store.save('en', pair.edb);
  rerender();
  res.json({ ok: true });
});

/* ---------- 删除（中英文一起） ---------- */
app.delete('/kcms/api/articles/:id', auth, requireRole('approver'), (req, res) => {
  const pair = findPair(req.params.id);
  if (!pair) return res.status(404).json({ error: '文章不存在' });
  pair.zdb.articles = pair.zdb.articles.filter(x => x.id !== pair.zh.id);
  removeDetailFile('zh', pair.zh.slug, pair.zdb);
  if (pair.en) {
    pair.edb.articles = pair.edb.articles.filter(x => x.id !== pair.en.id);
    removeDetailFile('en', pair.en.slug, pair.edb);
  }
  store.save('zh', pair.zdb);
  store.save('en', pair.edb);
  rerender();
  res.json({ ok: true });
});

/* ---------- 图片/视频上传（base64 JSON） ---------- */
app.post('/kcms/api/upload', auth, requireRole('editor'), (req, res) => {
  const { name, data } = req.body || {};
  if (!name || !data) return res.status(400).json({ error: '缺少文件' });
  const extMatch = name.match(/\.(png|jpe?g|gif|webp|svg|mp4|webm|mov|ogg)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
  const base64 = data.replace(/^data:[^,]+,/, '');
  if (!/^[a-zA-Z0-9+/=]+$/.test(base64.slice(0, 100))) return res.status(400).json({ error: '无效数据' });
  const buf = Buffer.from(base64, 'base64');
  if (buf.length > 2 * 1024 * 1024) return res.status(400).json({ error: '文件超过 2MB 限制，请压缩后再上传' });
  const fname = crypto.randomBytes(8).toString('hex') + '-' + Date.now().toString(36) + '.' + ext;
  fs.writeFileSync(path.join(UPLOAD_DIR, fname), buf);
  res.json({ ok: true, url: '/kcms-uploads/' + fname });
});

/* ---------- 全量重渲染：任何变更都同时刷新两个语言 ---------- */
function rerender() {
  for (const l of ['zh', 'en']) {
    const db = store.load(l);
    const files = gen.renderLanguage(l, db.articles);
    /* 清单整体替换为本次生成的文件集合（存相对路径，项目可整体复制迁移） */
    db.generatedFiles = files.map(f => String(f).replace(/\\/g, '/'));
    store.save(l, db);
  }
  schedulePublishSync();
}

/* ---------- 发布后同步到 GitHub（触发 Netlify 自动重建） ----------
   在 config.json 里配置：
     "syncGit": true,
     "gitRemote": "origin",
     "gitBranch": "main"
   需要服务器上已 git clone 项目、配置好 SSH key 或 token 免密推送。
   未开启时仅在本机渲染，不影响后台使用。 */
let syncTimer = null;
let syncRunning = false;
/* 最近一次同步结果，供后台界面查询 */
const lastSync = { time: 0, ok: null, message: '尚未同步 / not synced yet' };
function setSync(ok, message) {
  lastSync.time = Date.now();
  lastSync.ok = ok;
  lastSync.message = message;
  if (ok) console.log('[sync] ' + message);
  else console.error('[sync] ' + message);
}
function schedulePublishSync() {
  if (!config.syncGit) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(runPublishSync, 3000); /* 合并短时间内的多次改动 */
}
function runPublishSync() {
  if (syncRunning) return;
  syncRunning = true;
  const { execFile } = require('child_process');
  const remote = config.gitRemote || 'origin';
  const branch = config.gitBranch || 'main';
  const run = (args) => new Promise((resolve, reject) => {
    execFile('git', args, { cwd: ROOT, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message || '').toString().trim()));
      resolve(String(stdout || '').trim());
    });
  });
  (async () => {
    try {
      /* 1) 提交本地改动 */
      await run(['add', '-A']);
      const status = await run(['status', '--porcelain']);
      if (status) {
        const msg = 'cms: publish ' + new Date().toISOString();
        await run(['commit', '-m', msg]);
      }
      /* 2) 先把远端更新合并进来（本地也有新提交时，直接 push 会被拒绝）。
            生成页面由文章数据重新渲染得出，冲突时以本地为准（-X ours）。 */
      try {
        await run(['pull', '--no-rebase', '--no-edit', '-X', 'ours', remote, branch]);
      } catch (pullErr) {
        /* 合并残留时中止，避免仓库卡在冲突状态 */
        try { await run(['merge', '--abort']); } catch (e2) {}
        throw new Error('拉取远端失败：' + pullErr.message);
      }
      /* 3) 推送 */
      const out = await run(['push', remote, branch]);
      setSync(true, '已推送到 ' + remote + '/' + branch + '，Netlify 将自动重建' + (out ? ' ' + out : ''));
    } catch (e) {
      setSync(false, '推送失败：' + e.message);
    } finally {
      syncRunning = false;
    }
  })();
}

/* 同步状态查询（后台界面用） */
app.get('/kcms/api/sync-status', auth, (req, res) => {
  res.json({ syncGit: !!config.syncGit, running: syncRunning, last: lastSync });
});

/* 启动：先初始化存储（MySQL 建表 / 载入数据），再监听端口。
   存储初始化失败时退出，避免带着空数据跑起来覆盖数据。 */
store.init().then((info) => {
  app.listen(config.port, () => {
    console.log('Knitting Circle内容管理后台: http://127.0.0.1:' + config.port + '/kcms/admin/');
    console.log('站点预览:       http://127.0.0.1:' + config.port + '/');
    console.log('数据存储:       ' + (info.mysql ? 'MySQL' : 'JSON 文件'));
    if (config.syncGit) console.log('已开启发布同步：每次发布后自动 push 到 ' + (config.gitRemote || 'origin') + '/' + (config.gitBranch || 'main'));
  });
}).catch(e => {
  console.error('存储初始化失败：' + e.message);
  console.error('请检查 cms/config.json 里的 mysql 配置，或去掉 mysql 字段退回 JSON 模式。');
  process.exit(1);
});

/* 退出前等待 MySQL 写入完成 */
['SIGINT', 'SIGTERM'].forEach(sig => {
  process.on(sig, () => {
    store.flush().then(() => process.exit(0)).catch(() => process.exit(0));
  });
});
