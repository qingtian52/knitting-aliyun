/* 文章数据存储：中英文两套独立 json 文件 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILES = { en: 'articles-en.json', zh: 'articles-zh.json' };

function load(lang) {
  const p = path.join(DATA_DIR, FILES[lang]);
  if (!fs.existsSync(p)) return { articles: [], generatedFiles: [] };
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return { articles: [], generatedFiles: [] };
  }
}

function save(lang, db) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, FILES[lang]), JSON.stringify(db, null, 2), 'utf8');
}

function newId() {
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

module.exports = { load, save, newId };
