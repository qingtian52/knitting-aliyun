# Knitting Circle 部署指南

架构：**前台 = Netlify（静态站），后台 = 阿里云 ECS（Node CMS），GitHub = 同步枢纽。**

```
管理员在阿里云后台发布文章
   │
   ├─ 本机渲染 HTML（写入仓库根目录 + zh/ + share/）
   └─ 自动 git push → GitHub
                          │
                          └─ Netlify 检测到新提交
                               └─ 运行 netlify-build.js
                                    └─ 复制前台文件到 dist/ 并发布
                                         （管理员新增的文章就出现在前台）
```

---

## 一、本地准备（上传 GitHub 前）

### 1. 确认目录结构

```
knitting-circle/
├── index.html 等 42 个英文页     ← 前台（Netlify 发布）
├── zh/                           ← 前台中文站
├── share/                        ← 前台分享页
├── assets/                       ← 前台图片字体
├── kcms-uploads/                 ← 上传的图片/视频（前台直接引用）
├── cms/                          ← 后台（阿里云运行，Netlify 构建时排除）
│   ├── server.js                 ← 后台服务
│   ├── config.json               ← 部署配置（见下）
│   ├── data/                     ← 文章数据 + 账号（不进 Git，见 .gitignore）
│   ├── lib/                      ← 页面生成器
│   └── public/                   ← 管理面板
├── netlify-build.js              ← Netlify 构建脚本
├── netlify.toml                  ← Netlify 配置
└── .gitignore
```

### 2. 初始化 Git 仓库

```bash
cd knitting-circle
git init
git add -A
git commit -m "init"
```

### 3. 创建 GitHub 仓库并推送

**建议建 Private（私有）仓库**，因为：
- `kcms-uploads/` 有 92MB 图片视频（公开仓库也可，只是体积大）
- 文章数据在 `cms/data/articles-*.json` 里

```bash
git remote add origin git@github.com:你的用户名/knitting-circle.git
git push -u origin main
```

> ⚠️ `cms/data/users.json`（账号明文密码）已被 `.gitignore` 排除，
> 不会上传到 GitHub。阿里云上需要手动创建（见下文）。

---

## 二、Netlify（前台）

1. 登录 Netlify → **Add new site → Import an existing project**
2. 选择 GitHub → 授权 → 选中你的 `knitting-circle` 仓库
3. 构建设置会自动读取 `netlify.toml`：
   - Build command: `node netlify-build.js`
   - Publish directory: `dist`
4. Deploy，完成后拿到形如 `https://xxxxx.netlify.app` 的域名
5. （可选）Site settings → Domain management 绑定自己的域名

**验证构建正确**：访问 `https://你的域名/kcms-uploads/` 里随便一张图（如
`https://你的域名/kcms-uploads/6201f924eef30288-mx2wrt43.png`），能显示就说明
上传目录同步成功；再访问 `/zh/`、`/share/zh/任意.html` 检查页面。

---

## 三、阿里云 ECS（后台）

### 1. 安装环境

```bash
# Node 20+（CentOS/Ubuntu 任选其一）
curl -fsSL https://rpm.nodesource.com/setup_20.x | sudo bash -
sudo yum install -y nodejs git
# 或 Ubuntu: sudo apt install -y nodejs git
```

### 2. 克隆仓库 + 安装依赖

```bash
cd /opt
git clone git@github.com:你的用户名/knitting-circle.git
cd knitting-circle/cms
npm install
```

> SSH 免密：在 ECS 上 `ssh-keygen -t ed25519`，把
> `~/.ssh/id_ed25519.pub` 加到 GitHub → Settings → SSH keys。
> 后台发布文章时要能自动 push，**必须配置免密**。

### 3. 创建账号文件（users.json 被 .gitignore 排除了）

```bash
cd /opt/knitting-circle/cms/data
cat > users.json <<'EOF'
{
  "users": [
    { "username": "Admin", "password": "改成一个强密码", "role": "admin" }
  ]
}
EOF
```

### 4. 修改 cms/config.json（关键！）

```json
{
  "port": 8688,
  "siteBase": "https://你的域名.netlify.app",
  "syncGit": true,
  "gitRemote": "origin",
  "gitBranch": "main"
}
```

- `siteBase`：填 Netlify 域名，后台「查看中文站/英文站」「复制链接」就会指向 Netlify
- `syncGit: true`：每次发布后自动 `git push`，触发 Netlify 重建 → **前台自动更新**

### 5. 配置 git 提交身份（自动提交需要）

```bash
cd /opt/knitting-circle
git config user.name  "Knitting Circle CMS"
git config user.email "cms@knittingcircle.art"
```

### 6. 启动（推荐 pm2 常驻）

```bash
sudo npm i -g pm2
cd /opt/knitting-circle/cms
pm2 start server.js --name kc-cms
pm2 save
pm2 startup   # 开机自启
```

### 7. 开安全组端口

阿里云控制台 → ECS → 安全组 → 入方向添加规则：
- 端口 `8688`，授权对象 `0.0.0.0/0`（或仅你的 IP，更安全）

访问 `http://47.86.177.77:8688/kcms/admin/` 登录管理。

---

## 四、发布流程验证

后台 → 编辑文章 → **保存并发布**：

1. 后台在本机渲染 HTML（根目录 + zh/ + share/）
2. 3 秒后自动 `git add -A && git commit && git push origin main`
3. GitHub 收到新提交
4. Netlify 自动重建（约 1-2 分钟）
5. **前台出现新文章** ✅

后端日志会打印 `[sync] 已推送到 origin/main，Netlify 将自动重建`。
如果失败会打印 `[sync] 推送失败：原因`（常见：SSH 免密没配置好）。

---

## 五、常见问题

| 现象 | 原因 / 解决 |
|---|---|
| 前台图片 404 | `kcms-uploads/` 没提交到 Git。检查 `.gitignore` 没排除它 |
| 发布后前台没变 | ① `syncGit` 没开；② SSH 免密没配好，看后端日志 `[sync]` |
| Netlify 构建失败 | 在 Netlify → Deploys 里看日志；通常是 Node 版本，`netlify.toml` 已锁定 20 |
| 后台打不开 | 安全组 8688 端口没开，或 pm2 没启动 |
| `/cms/data/users.json` 能被访问 | 已在 server.js 里封死（404）。如仍能访问说明用的是旧代码 |
| 登录提示未登录 | `cms/data/users.json` 没创建（被 .gitignore 排除了，要手动建） |

---

## 六、安全要点（已内置的防护）

- `cms/`、`.git/`、`netlify.toml` 等敏感路径 → 后端 404 封锁
- `cms/data/users.json` → 不进 Git，Netlify 构建时也排除 cms/ 目录
- 账号密码建议改强密码，且**只给管理员开 8688 端口的 IP 白名单**更安全
