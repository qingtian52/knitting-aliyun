/* ============================================================
   文章数据存储（MySQL / JSON 双模式）
   - 配置了 MySQL（config.json 的 mysql 字段）：
     内存镜像 + 写透到 MySQL（事务），每次保存同时写一份 JSON 兜底文件
   - 未配置 MySQL：完全沿用原 JSON 文件模式（本地开发零依赖）
   接口签名与原版保持一致（load/save/newId 同步调用），
   server.js 的调用代码无需修改。
   ============================================================ */
const fs = require('fs');
const path = require('path');
const db = require('./db');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILES = { en: 'articles-en.json', zh: 'articles-zh.json' };

/* ---------- 内存镜像（服务器运行期的唯一读写对象） ---------- */
const memory = {
  zh: { articles: [], generatedFiles: [] },
  en: { articles: [], generatedFiles: [] },
  users: []
};
let usingMysql = false;
/* 串行写队列：保证 MySQL 写入顺序，失败不中断服务 */
let writeChain = Promise.resolve();

/* ---------- JSON 兜底文件（崩溃保护 + 人工备份） ---------- */
function jsonPath(lang) { return path.join(DATA_DIR, FILES[lang]); }
function usersPath() { return path.join(DATA_DIR, 'users.json'); }

function loadFromJson(lang) {
  const p = jsonPath(lang);
  if (!fs.existsSync(p)) return { articles: [], generatedFiles: [] };
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return { articles: [], generatedFiles: [] }; }
}
function loadUsersFromJson() {
  try { return JSON.parse(fs.readFileSync(usersPath(), 'utf8')).users || []; } catch (e) { return []; }
}
function saveJsonMirror(lang) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(jsonPath(lang), JSON.stringify(memory[lang], null, 2), 'utf8');
}
function saveUsersJsonMirror() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(usersPath(), JSON.stringify({ users: memory.users }, null, 2), 'utf8');
}

/* ---------- MySQL 持久化 ---------- */
async function persistLang(lang) {
  const d = memory[lang];
  await db.withConn(async (conn) => {
    await conn.query('DELETE FROM articles WHERE lang = ?', [lang]);
    const values = d.articles.map(a => [
      a.id, lang, a.slug, a.category || '', a.status || 'draft',
      a.title || '', a.linkedId || null,
      a.publishedAt || null, a.updatedAt || null,
      JSON.stringify(a)
    ]);
    if (values.length) {
      await conn.query(
        'INSERT INTO articles (id, lang, slug, category, status, title, linked_id, published_at, updated_at, data) VALUES ?',
        [values]
      );
    }
    await conn.query(
      'INSERT INTO site_meta (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v)',
      ['generated_' + lang, JSON.stringify(d.generatedFiles || [])]
    );
  });
}
async function persistUsers() {
  await db.withConn(async (conn) => {
    await conn.query('DELETE FROM users');
    const values = memory.users.map(u => [
      u.username, u.password, u.role || 'viewer',
      u.createdAt || null, JSON.stringify(u)
    ]);
    if (values.length) {
      await conn.query('INSERT INTO users (username, password, role, created_at, data) VALUES ?', [values]);
    }
  });
}
function queueWrite(fn, label) {
  writeChain = writeChain.then(fn).catch(e => {
    console.error('[store] MySQL 写入失败（' + label + '）：' + e.message);
  });
}

/* ---------- 初始化（服务启动时调用一次） ---------- */
async function init() {
  const ok = await db.init();
  usingMysql = !!ok;
  if (!usingMysql) {
    memory.zh = loadFromJson('zh');
    memory.en = loadFromJson('en');
    memory.users = loadUsersFromJson();
    console.log('[store] MySQL 未配置，使用 JSON 文件模式（cms/data/*.json）');
    return { mysql: false, articles: memory.zh.articles.length + memory.en.articles.length };
  }
  /* 从 MySQL 载入 */
  const rows = await db.query('SELECT lang, data FROM articles');
  memory.zh = { articles: [], generatedFiles: [] };
  memory.en = { articles: [], generatedFiles: [] };
  for (const r of rows) {
    try {
      const a = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
      (memory[r.lang] || memory.zh).articles.push(a);
    } catch (e) { /* 跳过坏行 */ }
  }
  const meta = await db.query("SELECT k, v FROM site_meta WHERE k IN ('generated_zh','generated_en')");
  for (const m of meta) {
    try {
      const lang = m.k.replace('generated_', '');
      if (memory[lang]) memory[lang].generatedFiles = JSON.parse(m.v || '[]');
    } catch (e) {}
  }
  const users = await db.query('SELECT data FROM users');
  memory.users = [];
  for (const u of users) {
    try { memory.users.push(typeof u.data === 'string' ? JSON.parse(u.data) : u.data); } catch (e) {}
  }

  /* 首次切换：MySQL 为空而 JSON 有数据 → 自动导入 */
  const total = memory.zh.articles.length + memory.en.articles.length;
  if (total === 0 && memory.users.length === 0) {
    const jz = loadFromJson('zh'), je = loadFromJson('en'), ju = loadUsersFromJson();
    if (jz.articles.length || je.articles.length || ju.length) {
      console.log('[store] MySQL 为空，自动从 JSON 文件导入 ' + (jz.articles.length + je.articles.length) + ' 篇文章、' + ju.length + ' 个账号…');
      memory.zh = jz;
      memory.en = je;
      memory.users = ju;
      await persistLang('zh');
      await persistLang('en');
      await persistUsers();
    }
  }
  console.log('[store] MySQL 就绪：中文 ' + memory.zh.articles.length + ' 篇 / 英文 ' + memory.en.articles.length + ' 篇 / ' + memory.users.length + ' 个账号');
  return { mysql: true, articles: total };
}

/* ---------- 对外接口（与原 JSON 版完全兼容） ---------- */
function load(lang) {
  return memory[lang] || { articles: [], generatedFiles: [] };
}
function save(lang, data) {
  memory[lang] = data;
  saveJsonMirror(lang);
  if (usingMysql) queueWrite(() => persistLang(lang), lang);
}
function loadUsers() { return memory.users; }
function saveUsers(users) {
  memory.users = users;
  saveUsersJsonMirror();
  if (usingMysql) queueWrite(persistUsers, 'users');
}
function newId() {
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
/* 等待所有排队的 MySQL 写入完成（进程退出前调用） */
async function flush() {
  await writeChain;
}
async function close() {
  await writeChain;
  await db.end();
}

module.exports = { init, load, save, loadUsers, saveUsers, newId, flush, close };
