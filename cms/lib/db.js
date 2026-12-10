/* ============================================================
   MySQL 连接与建表
   - 配置来源：cms/config.json 的 mysql 字段，或环境变量
     KC_MYSQL_HOST / KC_MYSQL_PORT / KC_MYSQL_USER /
     KC_MYSQL_PASSWORD / KC_MYSQL_DATABASE
   - 未配置 mysql 时返回 null，上层自动退回 JSON 文件模式
     （本地开发没有 MySQL 也能照常跑）
   ============================================================ */
const fs = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '..', 'config.json');

function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch (e) { return {}; }
}

/* 读取 MySQL 配置：未配置 / 显式关闭返回 null */
function mysqlConf() {
  const env = process.env;
  const c = readConfig().mysql;
  if (c && c.enabled === false) return null;
  if (c && c.host) return c;
  if (env.KC_MYSQL_HOST) {
    return {
      host: env.KC_MYSQL_HOST,
      port: Number(env.KC_MYSQL_PORT || 3306),
      user: env.KC_MYSQL_USER || 'knitting',
      password: env.KC_MYSQL_PASSWORD || '',
      database: env.KC_MYSQL_DATABASE || 'knitting_circle'
    };
  }
  return null;
}

let pool = null;
let mysqlLib = null;

/* 惰性加载 mysql2（未安装且未配置时不报错） */
function loadLib() {
  if (mysqlLib) return mysqlLib;
  mysqlLib = require('mysql2/promise');
  return mysqlLib;
}

async function getPool() {
  if (pool) return pool;
  const conf = mysqlConf();
  if (!conf) return null;
  const mysql = loadLib();
  pool = mysql.createPool({
    host: conf.host,
    port: conf.port || 3306,
    user: conf.user,
    password: conf.password,
    database: conf.database,
    waitForConnections: true,
    connectionLimit: 4,
    charset: 'utf8mb4_unicode_ci',
    connectTimeout: 10 * 1000
  });
  return pool;
}

/* 建表（幂等，可重复执行）
   设计说明：
   - data 列存整篇文章的 JSON（保持与原 JSON 文件完全一致的字段结构，
     后台新增字段无需改表结构）
   - 同时把常用的筛选字段抽成独立列，便于查询与索引
   - 用 LONGTEXT 而非 JSON 类型，兼容 MySQL 5.5+ */
const DDL = [
  `CREATE TABLE IF NOT EXISTS articles (
    id           VARCHAR(32)  NOT NULL,
    lang         VARCHAR(4)   NOT NULL COMMENT 'zh / en',
    slug         VARCHAR(191) NOT NULL,
    category     VARCHAR(32)  NOT NULL DEFAULT '',
    status       VARCHAR(16)  NOT NULL DEFAULT 'draft',
    title        VARCHAR(512) NOT NULL DEFAULT '',
    linked_id    VARCHAR(32)  DEFAULT NULL COMMENT '中英文互链的文章 id',
    published_at BIGINT       DEFAULT NULL,
    updated_at   BIGINT       DEFAULT NULL,
    data         LONGTEXT     NOT NULL COMMENT '整篇文章 JSON',
    PRIMARY KEY (id),
    UNIQUE KEY uniq_slug_lang (slug, lang),
    KEY idx_lang_cat_status (lang, category, status),
    KEY idx_linked_id (linked_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS users (
    username    VARCHAR(64)  NOT NULL,
    password    VARCHAR(255) NOT NULL,
    role        VARCHAR(16)  NOT NULL DEFAULT 'viewer',
    created_at  BIGINT       DEFAULT NULL,
    data        LONGTEXT     COMMENT '完整用户对象 JSON',
    PRIMARY KEY (username)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS site_meta (
    k VARCHAR(64) NOT NULL,
    v MEDIUMTEXT,
    PRIMARY KEY (k)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];

/* 初始化：建表。返回 true=MySQL 可用，false=未配置（JSON 模式） */
async function init() {
  const p = await getPool();
  if (!p) return false;
  for (const sql of DDL) await p.query(sql);
  return true;
}

async function query(sql, params) {
  const p = await getPool();
  if (!p) throw new Error('MySQL 未配置');
  const [rows] = await p.query(sql, params);
  return rows;
}

/* 事务辅助：自动 begin/commit/rollback/release */
async function withConn(fn) {
  const p = await getPool();
  if (!p) throw new Error('MySQL 未配置');
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    const r = await fn(conn);
    await conn.commit();
    return r;
  } catch (e) {
    try { await conn.rollback(); } catch (e2) {}
    throw e;
  } finally {
    p.releaseConnection(conn);
  }
}

async function end() {
  if (pool) { await pool.end(); pool = null; }
}

module.exports = { init, query, withConn, end, mysqlConf };
