/* KC-CMS 管理后台前端逻辑（中英文合并编辑） */
(function () {
  var API = '/kcms/api';
  /* 前台站点地址：
     - 前后端分离（前台在 Netlify 等）时，在 cms/config.json 的 siteBase 填前台域名；
     - 单服务器部署（前台也在本机）时留空，自动使用当前访问地址（location.origin）。
     后台「查看中文站 / 英文站」「复制链接」都按此地址生成。 */
  var SITE_BASE = String(window.KC_SITE_BASE || '').replace(/\/+$/, '');
  /* 实际使用的前台根地址：配置了就用配置，否则用当前访问域名（去掉端口也能正确工作） */
  var SITE_ROOT = SITE_BASE || location.origin;
  var token = sessionStorage.getItem('kcms-token') || '';
  var articles = [];
  var listPage = 1;           /* 文章列表当前页码（每页 10 条） */
  var editingId = null;      // 中文文章 id；null=新增
  var catalog = { zh: [], en: [] };
  var heroData = [];
  var picked = { zh: [] }; // 右侧关联卡片 slug 列表（中英文共用同一选择）

  var $ = function (id) { return document.getElementById(id); };
  /* 顶栏「查看中文站 / 查看英文站」按 SITE_BASE 指向前台域名 */
  (function bindSiteLinks() {
    var base = SITE_ROOT;
    var z = $('site-zh-link'), e = $('site-en-link');
    if (z) z.href = base + '/zh/';
    if (e) e.href = base + '/';
  })();
  var CATS = {
    exhibitions: '展览', events: '活动', commissions: '委任创作',
    watch: '观看', read: '阅读', conversations: '对话', podcast: '聆听'
  };

  /* 浮层提示：右上角小弹窗，3 秒后自动消失 */
  function msg(text, ok) {
    var host = document.getElementById('kc-toast-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'kc-toast-host';
      host.className = 'kc-toast-host';
      document.body.appendChild(host);
    }
    var t = document.createElement('div');
    t.className = 'kc-toast ' + (ok ? 'is-ok' : 'is-err');
    t.textContent = text;
    host.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('show'); });
    setTimeout(function () {
      t.classList.remove('show');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 300);
    }, 3000);
  }
  function api(method, url, body) {
    return fetch(API + url, {
      method: method,
      headers: { 'Content-Type': 'application/json', 'X-KCMS-Token': token },
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
        return j;
      });
    });
  }
  /* 复制文本兜底（旧浏览器） */
  function copyFallback(text, cb) {
    var ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); cb(); } catch (e) {}
    document.body.removeChild(ta);
  }

  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /* ---------- 登录与角色 ---------- */
  var me = { username: '', role: 'viewer' };
  var ROLE_LABEL = { viewer: '浏览者 Viewer', editor: '编辑 Editor', approver: '审核员 Approver', admin: '管理员 Admin' };
  var ROLE_LEVEL = { viewer: 0, editor: 1, approver: 2, admin: 3 };
  function can(min) { return (ROLE_LEVEL[me.role] || 0) >= (ROLE_LEVEL[min] || 0); }

  function tryAutoLogin() {
    if (!token) return showLogin();
    api('GET', '/me').then(function (j) {
      me = j.user;
      enter();
    }).catch(showLogin);
  }
  function showLogin() {
    $('login-box').style.display = 'block';
    $('register-box').style.display = 'none';
    $('app').style.display = 'none';
    /* 退出/会话失效后清空登录框 */
    if ($('login-user')) $('login-user').value = '';
    if ($('login-pw')) $('login-pw').value = '';
    if ($('login-msg')) $('login-msg').className = 'msg';
  }
  function enter() {
    $('login-box').style.display = 'none';
    $('register-box').style.display = 'none';
    $('app').style.display = 'block';
    /* 重置视图状态：始终从文章列表开始，清除上一会话残留的编辑页 */
    editingId = null;
    showList();
    if ($('list-search')) $('list-search').value = '';
    if ($('list-cat')) $('list-cat').value = '';
    $('who').textContent = me.username + ' · ' + (ROLE_LABEL[me.role] || me.role);
    applyRoleUI();
    loadCatalog();
    loadList();
    if (can('admin')) loadUsers();
  }
  function applyRoleUI() {
    $('new-btn').style.display = can('editor') ? '' : 'none';
    $('users-panel').style.display = can('admin') ? 'block' : 'none';
  }
  $('login-btn').onclick = function () {
    fetch(API + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('login-user').value, password: $('login-pw').value }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.token) {
          token = j.token; me = j.user;
          sessionStorage.setItem('kcms-token', token);
          $('login-pw').value = '';
          enter();
        } else {
          $('login-msg').textContent = j.error || '用户名或密码错误';
          $('login-msg').className = 'msg err';
        }
      });
  };
  $('login-pw').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('login-btn').click(); });
  $('login-user').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('login-pw').focus(); });

  /* ---------- 注册新账号 ---------- */
  function showRegister() {
    $('login-box').style.display = 'none';
    $('register-box').style.display = 'block';
    $('reg-user').value = '';
    $('reg-pw').value = '';
    $('reg-pw2').value = '';
    $('register-msg').className = 'msg';
  }
  function showLoginBox() {
    $('register-box').style.display = 'none';
    $('login-box').style.display = 'block';
    $('login-user').value = '';
    $('login-pw').value = '';
  }
  $('to-register-btn').onclick = showRegister;
  $('back-login-btn').onclick = showLoginBox;
  $('register-btn').onclick = function () {
    var u = $('reg-user').value.trim();
    var p = $('reg-pw').value;
    var p2 = $('reg-pw2').value;
    function clearErrs() {
      ['reg-user-err', 'reg-pw-err', 'reg-pw2-err'].forEach(function (id) { var el = $(id); if (el) el.textContent = ''; });
      $('register-msg').className = 'msg';
    }
    function fieldErr(id, t) { var el = $(id); if (el) el.textContent = t; }
    clearErrs();
    var bad = false;
    if (!u) { fieldErr('reg-user-err', '请输入用户名'); bad = true; }
    else if (u.length < 2 || u.length > 32) { fieldErr('reg-user-err', '用户名需为 2-32 个字符'); bad = true; }
    else if (!/^[A-Za-z0-9_.-]+$/.test(u)) { fieldErr('reg-user-err', '用户名只能包含字母、数字、下划线、点和中划线'); bad = true; }
    if (!p) { fieldErr('reg-pw-err', '请输入密码'); bad = true; }
    else if (p.length < 4) { fieldErr('reg-pw-err', '密码至少 4 位'); bad = true; }
    if (!bad) {
      if (!p2) { fieldErr('reg-pw2-err', '请再次输入密码'); bad = true; }
      else if (p !== p2) { fieldErr('reg-pw2-err', '两次输入的密码不一致'); bad = true; }
    }
    if (bad) return;
    fetch(API + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.ok) {
          /* 注册成功后回到登录界面，由用户手动登录 */
          $('register-box').style.display = 'none';
          $('login-box').style.display = 'block';
          $('login-user').value = u;
          $('login-pw').value = '';
          $('login-msg').textContent = '注册成功，请登录（默认仅浏览权限）';
          $('login-msg').className = 'msg ok';
        } else if (/用户名/.test(j.error || '')) {
          fieldErr('reg-user-err', j.error);
        } else if (/密码/.test(j.error || '')) {
          fieldErr('reg-pw-err', j.error);
        } else {
          $('register-msg').textContent = j.error || '注册失败';
          $('register-msg').className = 'msg err';
        }
      });
  };
  $('reg-pw2').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('register-btn').click(); });
  $('logout-btn').onclick = function () { api('POST', '/logout'); token = ''; sessionStorage.removeItem('kcms-token'); showLogin(); };

  /* ---------- 用户权限管理（Admin） ---------- */
  function roleDesc(r) {
    return {
      viewer: '仅浏览',
      editor: '可浏览、编辑（保存草稿）',
      approver: '可浏览、编辑、发布',
      admin: '可浏览、编辑、发布，并可管理用户权限'
    }[r] || '';
  }
  var pendingRoles = {};
  function saveUsersRoles() {
    var names = Object.keys(pendingRoles);
    if (!names.length) { msg('没有修改任何用户的权限'); return; }
    var seq = Promise.resolve();
    var failed = null;
    names.forEach(function (name) {
      seq = seq.then(function () {
        return api('POST', '/users/' + encodeURIComponent(name) + '/role', { role: pendingRoles[name] })
          .catch(function (e) { failed = name + '：' + e.message; });
      });
    });
    seq.then(function () {
      pendingRoles = {};
      if (failed) msg(failed);
      else msg('权限设置已保存', true);
      loadUsers();
    });
  }
    var usersList = [];
  function loadUsers() {
    pendingRoles = {};
    api('GET', '/users').then(function (j) {
      usersList = j.users || [];
      renderUsers();
    }).catch(function (e) { msg(e.message); });
  }
  function renderUsers() {
    var q = ($('users-search').value || '').trim().toLowerCase();
    var tb = $('users-body');
    tb.innerHTML = '';
    var shown = usersList.filter(function (u) { return !q || u.username.toLowerCase().indexOf(q) !== -1; });
    if ($('users-count')) $('users-count').textContent = '共 ' + usersList.length + ' 位用户';
    if (!shown.length) {
      tb.innerHTML = '<tr><td colspan="3" class="hint">没有匹配的用户</td></tr>';
      return;
    }
    shown.forEach(function (u) {
      var isSelf = u.username.toLowerCase() === me.username.toLowerCase();
      var cur = pendingRoles[u.username] || u.role;
      var tr = document.createElement('tr');
      if (isSelf) {
        tr.innerHTML = '<td><strong>' + esc(u.username) + '</strong>（我）</td>' +
          '<td><select disabled><option selected>管理员 Admin</option></select></td>' +
          '<td class="hint">' + esc(roleDesc(cur)) + '</td>';
      } else {
        tr.innerHTML = '<td><strong>' + esc(u.username) + '</strong></td>' +
          '<td><select>' +
          ['viewer', 'editor', 'approver'].map(function (r) {
            return '<option value="' + r + '"' + (cur === r ? ' selected' : '') + '>' + esc(ROLE_LABEL[r]) + '</option>';
          }).join('') +
          '</select></td><td class="hint">' + esc(roleDesc(cur)) + '</td>';
      }
      var sel = tr.querySelector('select');
      if (sel && !isSelf) {
        sel.onchange = function () {
          pendingRoles[u.username] = this.value;
          var desc = tr.querySelector('td.hint');
          if (desc) desc.textContent = roleDesc(this.value);
        };
      }
      tb.appendChild(tr);
    });
  }
  $('users-search').addEventListener('input', renderUsers);
  $('users-save-btn').onclick = saveUsersRoles;

  /* 列表搜索/筛选联动 */
  $('list-search').addEventListener('input', function () { listPage = 1; renderList(); });
  $('list-cat').addEventListener('change', function () { listPage = 1; renderList(); });

  /* ---------- 目录（右侧卡片选择用） ---------- */
  function loadCatalog() {
    api('GET', '/catalog').then(function (j) { catalog = j.catalog || { zh: [], en: [] }; renderPicker(); });
  }

  /* ---------- 列表（中文） ---------- */
  function loadList() {
    api('GET', '/articles').then(function (j) {
      articles = j.articles || [];
      renderList();
    }).catch(function (e) { msg(e.message); });
  }
  function renderList() {
    var tb = $('list-body');
    tb.innerHTML = '';
    var q = $('list-search').value.trim().toLowerCase();
    var fc = $('list-cat').value;
    var shown = articles.filter(function (a) {
      if (fc && a.category !== fc) return false;
      if (q && (a.title || '').toLowerCase().indexOf(q) === -1 && (a.slug || '').indexOf(q) === -1) return false;
      return true;
    });
    $('list-empty').style.display = shown.length ? 'none' : 'block';
    /* 分页：每页 10 条 */
    var PAGESZ = 10;
    var totalPages = Math.max(1, Math.ceil(shown.length / PAGESZ));
    if (listPage > totalPages) listPage = totalPages;
    if (listPage < 1) listPage = 1;
    var pageItems = shown.slice((listPage - 1) * PAGESZ, listPage * PAGESZ);
    pageItems.forEach(function (a) {
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' + (a.cover ? '<img class="thumb" src="' + esc(a.cover) + '">' : '') + '</td>' +
        '<td><strong>' + esc(a.title || '(无标题)') + '</strong><br><span class="hint">' + esc(a.slug) + '.html</span></td>' +
        '<td>' + esc(CATS[a.category] || a.category) + '</td>' +
        '<td>' + (a.linkedId ? '✓ 已有' : '—') + '</td>' +
        '<td><span class="chip ' + (a.status === 'published' ? 'chip--pub' : 'chip--draft') + '">' + (a.status === 'published' ? '已发布' : '草稿') + '</span></td>' +
        '<td>' +
        '<button class="btn btn--sm" data-act="edit">' + (can('editor') ? '编辑' : '查看') + '</button> ' +
        (can('approver')
          ? (a.status === 'published'
            ? '<button class="btn btn--sm" data-act="unpub">取消发布</button> '
            : '<button class="btn btn--sm btn--primary" data-act="pub">发布</button> ')
          : '') +
        (can('approver') ? '<button class="btn btn--sm btn--danger" data-act="del">删除</button>' : '') +
        '<button class="btn btn--sm" data-act="share"' +
        (a.status === 'published' ? '' : ' disabled title="草稿未发布，暂无公开链接"') +
        '>复制链接</button>' +
        '</td>';
      tr.querySelector('[data-act=edit]').onclick = function () { openEditor(a.id); };
      var shareBtn = tr.querySelector('[data-act=share]');
      if (shareBtn && !shareBtn.disabled) {
        shareBtn.onclick = function () {
          var full = SITE_ROOT + '/share/zh/' + a.slug + '.html';
          var done = function () { msg('已复制文章链接：' + full, true); };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(full).then(done).catch(function () { copyFallback(full, done); });
          } else copyFallback(full, done);
        };
      }
      var pubBtn = tr.querySelector('[data-act=pub]');
      if (pubBtn) pubBtn.onclick = function () {
        api('POST', '/articles/' + a.id + '/publish')
          .then(function () { msg('已发布（中英文），页面已自动更新', true); loadList(); })
          .catch(function (e) { msg(e.message); });
      };
      var unpubBtn = tr.querySelector('[data-act=unpub]');
      if (unpubBtn) unpubBtn.onclick = function () {
        api('POST', '/articles/' + a.id + '/unpublish')
          .then(function () { msg('已取消发布', true); loadList(); })
          .catch(function (e) { msg(e.message); });
      };
      var delBtn = tr.querySelector('[data-act=del]');
      if (delBtn) delBtn.onclick = function () {
        if (!confirm('确定删除《' + (a.title || '') + '》？中英文版本及生成的详情页都会一并移除。')) return;
        api('DELETE', '/articles/' + a.id)
          .then(function () { msg('已删除', true); loadList(); })
          .catch(function (e) { msg(e.message); });
      };
      tb.appendChild(tr);
    });
    renderPager(shown.length, totalPages);
  }
  /* 文章列表翻页：每页 10 条，按钮风格与站点一致 */
  function renderPager(totalItems, totalPages) {
    var box = $('list-pager');
    if (!box) return;
    var parts = ['<span class="pg-info">共 ' + totalItems + ' 条 / 每页 10 条　·　第 ' + listPage + ' / ' + totalPages + ' 页</span>'];
    function pgBtn(label, page, opts) {
      opts = opts || {};
      var cls = 'btn btn--sm pg-btn' + (opts.cur ? ' pg-cur' : '') + (opts.dis ? ' pg-dis' : '');
      return '<button type="button" class="' + cls + '" data-page="' + page + '"' + (opts.dis ? ' disabled' : '') + '>' + label + '</button>';
    }
    if (totalPages > 1) {
      parts.push(pgBtn('‹ 上一页 / Prev', listPage - 1, { dis: listPage <= 1 }));
      var nums = [];
      for (var p = 1; p <= totalPages; p++) nums.push(p);
      if (totalPages > 7) {
        nums = [1, 2];
        if (listPage > 3 && listPage < totalPages - 1) nums.push('…');
        nums = nums.concat([listPage - 1, listPage, listPage + 1].filter(function (x) { return x > 2 && x < totalPages - 1; }));
        if (listPage >= totalPages - 2) nums.push(totalPages - 1);
        if (listPage < totalPages - 2) nums.push('…');
        nums.push(totalPages);
        nums = nums.filter(function (x, i, arr) { return arr.indexOf(x) === i; }).sort(function (a, b) { return a - b; });
      }
      nums.forEach(function (p) {
        if (p === '…') parts.push('<span class="pg-info">…</span>');
        else parts.push(pgBtn(String(p), p, { cur: p === listPage }));
      });
      parts.push(pgBtn('下一页 / Next ›', listPage + 1, { dis: listPage >= totalPages }));
    }
    box.innerHTML = parts.join('');
    box.querySelectorAll('button[data-page]').forEach(function (b) {
      b.onclick = function () {
        listPage = Number(b.getAttribute('data-page'));
        renderList();
        window.scrollTo({ top: 0 });
      };
    });
  }

  /* ---------- 编辑器 ---------- */
  function showList() {
    $('list-panel').style.display = 'block';
    $('edit-panel').style.display = 'none';
    if ($('users-panel')) $('users-panel').style.display = can('admin') ? 'block' : 'none';
  }
  function showEditor() {
    $('list-panel').style.display = 'none';
    $('edit-panel').style.display = 'block';
    if ($('users-panel')) $('users-panel').style.display = 'none';
    updateSidePanel();
  }

  function openEditor(id) {
    editingId = id || null;
    $('edit-title').textContent = id ? (can('editor') ? '编辑文章 / Edit Article' : '查看文章 / View Article') : '新增文章 / New Article';
    resetForm();
    if (id) {
      api('GET', '/article?id=' + encodeURIComponent(id)).then(function (j) {
        fillForm(j);
        currentStatus = (j.common && j.common.status) || 'draft';
        lastSavedAt = null;
        loadOtherPickers();
        showEditor();
        applyEditorRole();
        refreshPreviewLinks();
        updateSidePanel();
      }).catch(function (e) { msg(e.message); });
    } else {
      currentStatus = 'draft';
      lastSavedAt = null;
      showEditor();
      loadOtherPickers();
      applyEditorRole();
      refreshPreviewLinks();
      updateSidePanel();
    }
  }
  /* 按角色控制编辑器：viewer 只读；editor 不可发布 */
  function applyEditorRole() {
    var ro = !can('editor');
    var panel = $('edit-panel');
    panel.querySelectorAll('input, select, textarea').forEach(function (el) { el.disabled = ro; });
    ['f-side-zh', 'f-side-en'].forEach(function (id) {
      var el = $(id);
      if (el) el.setAttribute('contenteditable', ro ? 'false' : 'true');
    });
    panel.querySelectorAll('.rt-toolbar button, .row-actions button').forEach(function (btn) {
      if (btn.id === 'edit-back') return;
      btn.style.display = ro ? 'none' : '';
    });
    /* 动态行内删除/添加按钮：浏览者置灰不可点 */
    panel.querySelectorAll('#hero-list button, #cf-list button, #cf-comm-list button, #cf-vid-list button, #cf-evt-list button, #cf-ed-list button, #ca-list button, #va-list button, #eo-list button, #ed-people-list button').forEach(function (btn) {
      btn.disabled = ro;
      btn.classList.toggle('kc-disabled', ro);
    });
    /* 上传/裁剪/删除按钮：浏览者一并禁用 */
    panel.querySelectorAll('.upzone, .up-del').forEach(function (btn) {
      btn.disabled = ro;
      btn.classList.toggle('kc-disabled', ro);
    });
    $('save-btn').style.display = (can('editor') && !ro) ? '' : 'none';
    $('publish-btn').style.display = can('approver') ? '' : 'none';
  }
  function resetForm() {
    $('f-slug').value = ''; $('f-cat').value = 'exhibitions';
    $('f-cover').value = ''; $('f-video').value = '';
    $('f-title-zh').value = ''; $('f-body-zh').value = ''; $('f-side-zh').innerHTML = ''; $('f-badge-zh').value = '';
    $('f-title-en').value = ''; $('f-body-en').value = ''; $('f-side-en').innerHTML = ''; $('f-badge-en').value = '';
    $('f-homeintro-zh').value = ''; $('f-homeintro-en').value = '';
    lastCoverFile = null;
    heroData = []; drawHero();
    picked = { zh: [] }; renderPicker();
    (function () {
      var r = document.querySelector('input[name=exh-status][value=onview]');
      if (r) r.checked = true;
      ['f-exh-start', 'f-exh-end', 'f-artists-zh', 'f-artists-en', 'f-st-zh', 'f-st-en', 'f-cu-zh', 'f-cu-en', 'f-em-zh', 'f-em-en', 'f-ed-zh', 'f-ed-en', 'f-co-zh', 'f-co-en', 'f-gd-zh', 'f-gd-en', 'f-li-zh', 'f-li-en', 'f-ot-zh', 'f-ot-en', 'f-book-url'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
      ['f-artists-show', 'f-cu-show', 'f-cu-pl', 'f-em-show', 'f-ed-show', 'f-co-show', 'f-gd-show', 'f-li-show', 'f-ot-show', 'f-book-show'].forEach(function (id) { var el = $(id); if (el) el.checked = false; });
      if ($('f-artists-show')) $('f-artists-show').checked = true;
      if ($('f-cu-show')) $('f-cu-show').checked = true;
      cfData = []; renderCf();
    })();
    otherExh = { items: [], sel: null };
    resetComm();
    resetVid();
    resetEvt();
    resetEd();
    updatePrev(); updateVideoPrev(); toggleVideoField(); toggleExhFieldset(); updateSlugHint();
  }
  function fillForm(j) {
    var c = j.common || {}, zh = j.zh || {}, en = j.en || {};
    $('f-slug').value = c.slug || ''; $('f-cat').value = c.category || 'exhibitions';
    $('f-cover').value = c.cover || ''; $('f-video').value = c.video || '';
    $('f-title-zh').value = zh.title || ''; $('f-body-zh').value = zh.body || '';
    $('f-side-zh').innerHTML = zh.sideInfo || '';
    $('f-badge-zh').value = zh.badge || '';
    $('f-title-en').value = en.title || ''; $('f-body-en').value = en.body || '';
    $('f-side-en').innerHTML = en.sideInfo || '';
    $('f-badge-en').value = en.badge || '';
    $('f-homeintro-zh').value = zh.homeIntro || '';
    $('f-homeintro-en').value = en.homeIntro || '';
    lastCoverFile = null;
    heroData = (c.heroImages || []).slice(); drawHero();
    picked = { zh: Array.isArray(c.sideCards) ? c.sideCards.slice() : [] };
    renderPicker();
    /* 回填展览专用字段 */
    var ex = c.exh || {};
    (function () {
      var r = document.querySelector('input[name=exh-status][value="' + (ex.status || 'onview') + '"]');
      if (r) r.checked = true;
      $('f-exh-start').value = ex.startDate || '';
      $('f-exh-end').value = ex.endDate || '';
      function g(zhId, enId, showId, plId, o) {
        o = o || {};
        if ($(zhId)) $(zhId).value = o.zh || '';
        if ($(enId)) $(enId).value = o.en || '';
        if ($(showId)) $(showId).checked = !!o.show;
        if ($(plId)) $(plId).checked = !!o.plural;
      }
      g('f-artists-zh', 'f-artists-en', 'f-artists-show', 'f-artists-plural', ex.artists);
      g('f-st-zh', 'f-st-en', 'f-st-show', null, ex.specialThanks);
      g('f-cu-zh', 'f-cu-en', 'f-cu-show', 'f-cu-pl', ex.curators);
      g('f-em-zh', 'f-em-en', 'f-em-show', null, ex.exhibitionManager);
      g('f-ed-zh', 'f-ed-en', 'f-ed-show', null, ex.editor);
      g('f-co-zh', 'f-co-en', 'f-co-show', null, ex.communications);
      g('f-gd-zh', 'f-gd-en', 'f-gd-show', null, ex.graphicDesign);
      g('f-li-zh', 'f-li-en', 'f-li-show', null, ex.linting);
      g('f-ot-zh', 'f-ot-en', 'f-ot-show', null, ex.others);
      cfData = Array.isArray(ex.customFields) ? ex.customFields.slice() : [];
      renderCf();
      if ($('f-book-url')) $('f-book-url').value = (ex.book && ex.book.url) || '';
      if ($('f-book-show')) $('f-book-show').checked = !!(ex.book && ex.book.show);
    })();
    otherExh = { items: [], sel: (Array.isArray(ex.otherSlugs) ? ex.otherSlugs.slice() : null) };
    fillComm(c.comm);
    fillVid(c.vid);
    fillEvt(c.evt);
    fillEd(c.ed);
    updatePrev(); updateVideoPrev(); toggleVideoField(); toggleExhFieldset(); updateSlugHint();
  }
  $('new-btn').onclick = function () { openEditor(null); };
  $('edit-back').onclick = function () { showList(); };

  function updateSlugHint() {
    $('slug-hint').textContent = '用于生成文章网页地址，请使用英文、数字、短横 `-`，不要中文和空格。';
    $('slug-hint2').textContent = '一旦发布后尽量不要修改，避免旧链接失效';
  }
  $('f-slug').addEventListener('input', updateSlugHint);

  function collect(publish) {
    return {
      id: editingId || undefined,
      common: {
        slug: $('f-slug').value.trim(),
        category: $('f-cat').value,
        cover: $('f-cover').value.trim(),
        video: $('f-video').value.trim(),
        /* 只提交需要落库的字段（不把 altManual / altFile 等前端状态写进数据） */
        heroImages: heroData.map(function (im) {
          return { src: im.src, capZh: im.capZh || '', capEn: im.capEn || '', alt: im.alt || '' };
        }),
        sideCards: picked.zh.slice(),
        exh: gatherExh(),
        comm: gatherComm(),
        vid: gatherVid(),
        evt: gatherEvt(),
        ed: gatherEd(),
        status: publish ? 'published' : 'draft'
      },
      zh: {
        title: $('f-title-zh').value.trim(),
        body: $('f-body-zh').value,
        sideInfo: $('f-side-zh').innerHTML === '<br>' ? '' : $('f-side-zh').innerHTML,
        badge: $('f-badge-zh').value.trim(),
        homeIntro: $('f-homeintro-zh').value.trim()
      },
      en: {
        title: $('f-title-en').value.trim(),
        body: $('f-body-en').value,
        sideInfo: $('f-side-en').innerHTML === '<br>' ? '' : $('f-side-en').innerHTML,
        badge: $('f-badge-en').value.trim(),
        homeIntro: $('f-homeintro-en').value.trim()
      }
    };
  }
  function gatherExh() {
    function g(zhId, enId, showId, plId) {
      return {
        zh: $(zhId) ? $(zhId).value.trim() : '',
        en: $(enId) ? $(enId).value.trim() : '',
        show: $(showId) ? $(showId).checked : false,
        plural: $(plId) ? $(plId).checked : false
      };
    }
    return {
      status: (function () {
        var r = document.querySelector('input[name=exh-status]:checked');
        return r ? r.value : '';
      })(),
      startDate: $('f-exh-start').value,
      endDate: $('f-exh-end').value,
      artists: g('f-artists-zh', 'f-artists-en', 'f-artists-show', 'f-artists-plural'),
      specialThanks: g('f-st-zh', 'f-st-en', 'f-st-show'),
      curators: g('f-cu-zh', 'f-cu-en', 'f-cu-show', 'f-cu-pl'),
      exhibitionManager: g('f-em-zh', 'f-em-en', 'f-em-show'),
      editor: g('f-ed-zh', 'f-ed-en', 'f-ed-show'),
      communications: g('f-co-zh', 'f-co-en', 'f-co-show'),
      graphicDesign: g('f-gd-zh', 'f-gd-en', 'f-gd-show'),
      linting: g('f-li-zh', 'f-li-en', 'f-li-show'),
      customFields: cfData.slice(),
      others: g('f-ot-zh', 'f-ot-en', 'f-ot-show'),
      book: { url: $('f-book-url').value.trim(), show: $('f-book-show').checked },
      otherSlugs: (otherExh.sel || []).slice()
    };
  }
  function validate(d) {
    if (!d.common.slug) return '请填写 URL Slug';
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.common.slug)) return 'Slug 格式不正确：只能使用小写英文字母、数字和中划线（例如 affective-machine）';
    if (!d.zh.title) return '请填写中文标题';
    if (!d.common.cover) return '请填写或上传封面图';
    if (d.common.category === 'watch' && !d.common.video) return '观看（Videos）板块需要填写嵌入链接或上传视频文件';
    if (d.common.category === 'exhibitions') {
      if (!d.common.exh.status) return '展览文章请选择 Status/状态（On View / Upcoming / Past）';
    }
    if (d.en.title || d.en.body || d.en.sideInfo) {
      if (!d.en.title) return '已填写英文内容，请补全英文标题';
    }
    return null;
  }
  $('save-btn').onclick = function () {
    var d = collect(false);
    var err = validate(d);
    if (err) return msg(err);
    api('POST', '/article', d).then(function (j) {
      editingId = j.id;
      refreshPreviewLinks();
      lastSavedAt = Date.now();
      updateSidePanel();
      msg('草稿已保存（中英文）', true);
      loadList();
    }).catch(function (e) { msg(e.message); });
  };
  $('publish-btn').onclick = function () {
    var d = collect(true);
    var err = validate(d);
    if (err) return msg(err);
    api('POST', '/article', d).then(function () {
      msg('已发布！正在同步到前台（约 1-2 分钟）/ Published, syncing to site…', true);
      lastSavedAt = Date.now();
      currentStatus = 'published';
      updateSidePanel();
      pollSyncStatus();
      editingId = null; showList(); loadList();
    }).catch(function (e) { msg(e.message); });
  };

  /* ---------- 预览（独立文章页；使用当前表单内容，无需先保存） ---------- */
  function refreshPreviewLinks() {
    var btn = $('preview-btn');
    if (!btn) return;
    btn.style.display = '';
    btn.href = '#';
  }
  function openPreview(ev) {
    ev.preventDefault();
    var d = collect(false);
    var err = validate(d);
    if (err) { msg(err); return; }
    var w = window.open('about:blank', '_blank');  /* 同步开页，避免异步后被拦截 */
    api('POST', '/preview', d).then(function (j) {
      var url = '/kcms/preview?lang=zh&pid=' + encodeURIComponent(j.pid) + '&t=' + encodeURIComponent(token);
      if (w) w.location.href = url;
      else window.open(url, '_blank');
    }).catch(function (e) { if (w) w.close(); msg(e.message); });
  }
  $('preview-btn').onclick = openPreview;
  /* ---------- 封面 / 视频 / 大图 ---------- */
  function updatePrev() {
    var v = $('f-cover').value.trim();
    var p = $('f-cover-prev');
    if (v) { p.src = v; p.style.display = 'block'; } else { p.style.display = 'none'; }
    var del = $('cover-del');
    if (del) del.style.display = v ? 'inline-flex' : 'none';
    var rc = $('cover-recrop');
    if (rc) rc.style.display = (v && lastCoverFile) ? 'inline-flex' : 'none';
  }
  function videoEmbedOf(v) {
    if (!/^https?:\/\//i.test(v)) return '';
    if (/\.(mp4|webm|ogg|mov|m4v)(\?|$)/i.test(v)) return '';
    var m = v.match(/vimeo\.com\/(?:reviews\/[\w-]+\/videos\/|video\/)?(\d+)/i);
    if (m) return 'https://player.vimeo.com/video/' + m[1];
    m = v.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{6,})/i);
    if (m) return 'https://www.youtube.com/embed/' + m[1];
    m = v.match(/bilibili\.com\/video\/(BV[\w]+)/i);
    if (m) return 'https://player.bilibili.com/player.html?bvid=' + m[1];
    return v;
  }
  function updateVideoPrev() {
    var v = $('f-video').value.trim();
    var p = $('f-video-prev');
    var f = $('f-video-frame');
    var emb = videoEmbedOf(v);
    if (v && emb && f) {
      if (v) { p.style.display = 'none'; p.removeAttribute('src'); }
      if (f.getAttribute('src') !== emb) f.setAttribute('src', emb);
      f.style.display = 'block';
    } else {
      if (f) { f.removeAttribute('src'); f.style.display = 'none'; }
      if (v) { if (p.getAttribute('src') !== v) p.setAttribute('src', v); p.style.display = 'block'; }
      else { p.removeAttribute('src'); p.style.display = 'none'; }
    }
    var del = $('video-del');
    if (del) del.style.display = v ? 'inline-flex' : 'none';
  }
  $('f-cover').addEventListener('input', updatePrev);
  $('f-video').addEventListener('input', updateVideoPrev);
  (function bindUpDel() {
    var cd = $('cover-del');
    if (cd) cd.onclick = function () { $('f-cover').value = ''; updatePrev(); updateSidePanel(); };
    var vd = $('video-del');
    if (vd) vd.onclick = function () { $('f-video').value = ''; updateVideoPrev(); updateSidePanel(); };
  })();

  document.querySelectorAll('[data-upfor]').forEach(function (btn) {
    var fileInput = document.querySelector('.upfile[data-upfor="' + btn.getAttribute('data-upfor') + '"]');
    btn.onclick = function () { fileInput.click(); };
    fileInput.onchange = function () { uploadFile(fileInput.files[0], $(btn.getAttribute('data-upfor'))); fileInput.value = ''; };
  });
  var MAX_UPLOAD = 2 * 1024 * 1024; // 2MB
  function tooLarge(file) {
    if (file && file.size > MAX_UPLOAD) {
      msg('文件「' + file.name + '」超过 2MB 限制，请压缩后再上传');
      return true;
    }
    return false;
  }
  function uploadFile(file, inputEl) {
    if (!file) return;
    if (tooLarge(file)) return;
    var fr = new FileReader();
    fr.onload = function () {
      fetch(API + '/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-KCMS-Token': token },
        body: JSON.stringify({ name: file.name, data: fr.result })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j.url) { inputEl.value = j.url; inputEl.dispatchEvent(new Event('input')); msg('文件已上传', true); }
        else msg(j.error || '上传失败');
      });
    };
    fr.readAsDataURL(file);
  }

  /* ---------- 封面图：仅横版 + 4:3 裁剪（全部分类通用） ---------- */
  var lastCoverFile = null;
  var cropState = null;
  function bindCoverUpload() {
    var btn = $('cover-up-btn'), input = $('cover-file');
    if (!btn || !input) return;
    btn.onclick = function () { input.click(); };
    input.onchange = function () {
      var f = input.files[0];
      input.value = '';
      if (!f) return;
      loadCoverFile(f);
    };
    var recrop = $('cover-recrop');
    if (recrop) recrop.onclick = function () {
      if (lastCoverFile) loadCoverFile(lastCoverFile);
    };
  }
  bindCoverUpload();
  function loadCoverFile(f) {
    if (!/^image\//.test(f.type)) return msg('请选择图片文件 / image files only');
    lastCoverFile = f;
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        /* 横版竖版都可以，裁剪时统一裁成 4:3 */
        openCropper(img);
      };
      img.onerror = function () { msg('图片读取失败，请换一张试试 / cannot read image'); };
      img.src = fr.result;
    };
    fr.readAsDataURL(f);
  }
  function openCropper(img) {
    var mask = $('crop-mask'), stage = $('crop-stage'), zoom = $('crop-zoom');
    if (!mask) return;
    cropState = { img: img, base: 1, z: 1, x: 0, y: 0 };
    zoom.value = 1;
    /* 关键：先把弹窗显示出来，再同步测量尺寸绘制。
       隐藏状态下 stage.clientWidth = 0，画布是 0x0 的全黑。 */
    mask.classList.add('open');
    fitCropLayout();
    drawCrop();
  }
  /* 按当前弹窗尺寸重新计算缩放基准并居中 */
  function fitCropLayout() {
    if (!cropState) return;
    var stage = $('crop-stage');
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    var base = Math.max(w / cropState.img.naturalWidth, h / cropState.img.naturalHeight);
    var s = base * cropState.z;
    var iw = cropState.img.naturalWidth * s, ih = cropState.img.naturalHeight * s;
    cropState.x = (w - iw) / 2;
    cropState.y = (h - ih) / 2;
    cropState.base = base;
    clampCrop();
  }
  function clampCrop() {
    var st = cropState, stage = $('crop-stage');
    if (!st || !stage) return;
    var w = stage.clientWidth, h = stage.clientHeight;
    var s = st.base * st.z;
    var iw = st.img.naturalWidth * s, ih = st.img.naturalHeight * s;
    st.x = Math.min(0, Math.max(w - iw, st.x));
    st.y = Math.min(0, Math.max(h - ih, st.y));
  }
  function drawCrop() {
    var st = cropState, stage = $('crop-stage'), cv = $('crop-canvas');
    if (!st || !stage || !cv) return;
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) { requestAnimationFrame(drawCrop); return; } /* 弹窗尚未完成布局，下一帧重试 */
    var dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#141414';
    ctx.fillRect(0, 0, w, h);
    var s = st.base * st.z;
    ctx.drawImage(st.img, st.x, st.y, st.img.naturalWidth * s, st.img.naturalHeight * s);
  }
  (function initCropUI() {
    var mask = $('crop-mask'), stage = $('crop-stage'), zoom = $('crop-zoom');
    if (!mask || !stage) return;
    var dragging = false, px = 0, py = 0;
    stage.addEventListener('pointerdown', function (e) {
      if (!cropState) return;
      dragging = true; px = e.clientX; py = e.clientY;
      stage.setPointerCapture(e.pointerId);
      stage.classList.add('dragging');
    });
    stage.addEventListener('pointermove', function (e) {
      if (!dragging || !cropState) return;
      cropState.x += e.clientX - px;
      cropState.y += e.clientY - py;
      px = e.clientX; py = e.clientY;
      clampCrop();
      drawCrop();
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
      stage.addEventListener(ev, function () { dragging = false; stage.classList.remove('dragging'); });
    });
    /* 窗口尺寸变化时按新尺寸重算并重绘 */
    window.addEventListener('resize', function () {
      var m = $('crop-mask');
      if (m && m.classList.contains('open')) { fitCropLayout(); drawCrop(); }
    });
    zoom.addEventListener('input', function () {
      if (!cropState) return;
      var st = cropState, w = stage.clientWidth, h = stage.clientHeight;
      var cx = (w / 2 - st.x) / (st.img.naturalWidth * st.base * st.z);
      var cy = (h / 2 - st.y) / (st.img.naturalHeight * st.base * st.z);
      st.z = Number(this.value);
      var iw = st.img.naturalWidth * st.base * st.z, ih = st.img.naturalHeight * st.base * st.z;
      st.x = w / 2 - cx * iw;
      st.y = h / 2 - cy * ih;
      clampCrop();
      drawCrop();
    });
    $('crop-cancel').onclick = function () { mask.classList.remove('open'); };
    mask.addEventListener('click', function (e) { if (e.target === mask) mask.classList.remove('open'); });
    $('crop-ok').onclick = function () {
      if (!cropState) return;
      var st = cropState, stage2 = $('crop-stage');
      var w = stage2.clientWidth, h = stage2.clientHeight;
      var OUT_W = 1600, OUT_H = 1200;
      var k = OUT_W / w;
      var s = st.base * st.z;
      var out = document.createElement('canvas');
      out.width = OUT_W; out.height = OUT_H;
      var ctx = out.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, OUT_W, OUT_H);
      ctx.drawImage(st.img, st.x * k, st.y * k, st.img.naturalWidth * s * k, st.img.naturalHeight * s * k);
      var data = '';
      for (var q = 0.9; q >= 0.5; q -= 0.1) {
        data = out.toDataURL('image/jpeg', q);
        if ((data.length - 22) * 3 / 4 < 1.8 * 1024 * 1024) break;
      }
      mask.classList.remove('open');
      msg('正在上传裁剪后的封面图…', true);
      fetch(API + '/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-KCMS-Token': token },
        body: JSON.stringify({ name: (lastCoverFile && lastCoverFile.name || 'cover').replace(/\.[^.]+$/, '') + '-4x3.jpg', data: data })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j.url) {
          $('f-cover').value = j.url;
          $('f-cover').dispatchEvent(new Event('input'));
          msg('封面已按 4:3 裁剪并上传', true);
        } else msg(j.error || '上传失败');
      }).catch(function (e) { msg('上传失败：' + e.message); });
    };
  })();

  function toggleExhFieldset() {
    var cat = $('f-cat').value;
    var isExh = cat === 'exhibitions';
    var isComm = cat === 'commissions';
    var isVid = cat === 'watch';
    var isEvt = cat === 'events';
    $('exh-fs').style.display = isExh ? 'block' : 'none';
    $('comm-fs').style.display = isComm ? 'block' : 'none';
    $('vid-fs').style.display = isVid ? 'block' : 'none';
    var isEd = cat === 'read' || cat === 'conversations' || cat === 'podcast';
    $('evt-fs').style.display = isEvt ? 'block' : 'none';
    $('ed-fs').style.display = isEd ? 'block' : 'none';
    if (isEd) updateEdLabels();
    /* 四种专用分类：隐藏重复的「右侧说明」与「状态标记」整行 */
    ['sideinfo-row', 'badge-row'].forEach(function (id) {
      var el = $(id);
      if (el) el.style.display = (isExh || isComm || isVid || isEvt || isEd) ? 'none' : '';
    });
  }
  function toggleVideoField() {
    var isWatch = $('f-cat').value === 'watch';
    $('f-video-row').style.display = isWatch ? 'flex' : 'none';
    $('f-video-label').style.display = isWatch ? 'block' : 'none';
    $('f-video').style.display = isWatch ? 'block' : 'none';
    if (!isWatch) { $('f-video-frame').style.display = 'none'; $('f-video-prev').style.display = 'none'; $('video-del').style.display = 'none'; }
    else updateVideoPrev();
  }
  $('f-cat').addEventListener('change', function () { toggleVideoField(); toggleExhFieldset(); loadOtherPickers(); });

  var heroDataArr = [];
  function drawHero() {
    var box = $('hero-list');
    box.innerHTML = '';
    heroData.forEach(function (im, i) {
      var div = document.createElement('div');
      div.className = 'hero-item';
      div.innerHTML = '<img src="' + esc(im.src) + '" alt="">' +
        '<input type="text" value="' + esc(im.capZh || '') + '" placeholder="图片说明（中文）" data-f="capZh">' +
        '<input type="text" value="' + esc(im.capEn || '') + '" placeholder="Caption (English)" data-f="capEn">' +
        '<input type="text" value="' + esc(im.alt || '') + '" placeholder="ALT text（自动：图注或文件名）" data-f="alt">' +
        '<button class="btn btn--sm btn--danger" data-del="' + i + '">✕</button>';
      div.querySelector('[data-f=capZh]').oninput = function () {
        heroData[i].capZh = this.value;
        /* ALT 自动跟随图注（用户手动改过 ALT 后不再自动覆盖） */
        if (!heroData[i].altManual) {
          heroData[i].alt = this.value || heroData[i].capEn || heroData[i].altFile || '';
          var ai = div.querySelector('[data-f=alt]');
          if (ai) ai.value = heroData[i].alt;
        }
      };
      div.querySelector('[data-f=capEn]').oninput = function () {
        heroData[i].capEn = this.value;
        if (!heroData[i].altManual && !heroData[i].capZh) {
          heroData[i].alt = this.value || heroData[i].altFile || '';
          var ai2 = div.querySelector('[data-f=alt]');
          if (ai2) ai2.value = heroData[i].alt;
        }
      };
      div.querySelector('[data-f=alt]').oninput = function () {
        heroData[i].alt = this.value;
        heroData[i].altManual = true; /* 手动编辑后停止自动覆盖 */
      };
      div.querySelector('[data-del]').onclick = function () { heroData.splice(i, 1); drawHero(); };
      box.appendChild(div);
    });
  }
  $('hero-add-btn').onclick = function () {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = function () {
      var f = inp.files[0];
      if (!f) return;
      if (tooLarge(f)) return;
      var fr = new FileReader();
      fr.onload = function () {
        fetch(API + '/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-KCMS-Token': token },
          body: JSON.stringify({ name: f.name, data: fr.result })
        }).then(function (r) { return r.json(); }).then(function (j) {
          if (j.url) {
            /* ALT 自动取文件名（不含扩展名），后续跟随图注自动更新 */
            var autoAlt = f.name.replace(/\.[^.]+$/, '');
            heroData.push({ src: j.url, capZh: '', capEn: '', alt: autoAlt, altFile: autoAlt, altManual: false });
            drawHero(); msg('大图已添加', true);
          }
        });
      };
      fr.readAsDataURL(f);
    };
    inp.click();
  };

  /* ---------- 展览自定义字段 ---------- */
  var cfData = [];
  function renderCf() {
    var box = $('cf-list');
    box.innerHTML = '';
    cfData.forEach(function (f, i) {
      var row = document.createElement('div');
      row.className = 'cf-card';
      row.innerHTML =
        '<div class="cf-card-head">' +
          '<strong>自定义字段 / Field ' + (i + 1) + '</strong>' +
          '<span class="cf-card-tools">' +
            '<label class="pick-inline"><input type="checkbox" data-k="show"> 显示 / Show</label>' +
            '<button class="btn btn--sm btn--danger" type="button">✕</button>' +
          '</span>' +
        '</div>' +
        '<div class="cf-grid">' +
          '<input type="text" placeholder="标题（中文）/ Title (ZH)" data-k="tZh">' +
          '<input type="text" placeholder="Title (EN)" data-k="tEn">' +
          '<input type="text" placeholder="内容（中文）/ Content (ZH)" data-k="cZh">' +
          '<input type="text" placeholder="Content (EN)" data-k="cEn">' +
        '</div>';
      row.querySelectorAll('input').forEach(function (inp) {
        var k = inp.getAttribute('data-k');
        if (k === 'show') inp.checked = !!f.show;
        else inp.value = f[k] || '';
        inp.addEventListener('input', function () {
          if (k === 'show') cfData[i].show = this.checked;
          else cfData[i][k] = this.value;
        });
        if (k === 'show') inp.addEventListener('change', function () { cfData[i].show = this.checked; });
      });
      row.querySelector('button').onclick = function () { cfData.splice(i, 1); renderCf(); };
      box.appendChild(row);
    });
  }
  $('cf-add').onclick = function () { cfData.push({ tZh: '', cZh: '', tEn: '', cEn: '', show: true }); renderCf(); };

  /* ---------- 委任创作：艺术家分组（每人 4 个输入框） ---------- */
  var caData = [];
  function renderCa() {
    var box = $('ca-list');
    if (!box) return;
    box.innerHTML = '';
    caData.forEach(function (ar, i) {
      var row = document.createElement('div');
      row.className = 'pp-card';
      row.innerHTML =
        '<div class="pp-head"><strong>艺术家 / Artist ' + (i + 1) + '</strong>' +
        '<button class="btn btn--sm btn--danger" type="button">✕</button></div>' +
        '<div class="pp-grid">' +
        '<input type="text" placeholder="中文名 / Chinese name" data-k="nZh">' +
        '<input type="text" placeholder="English name" data-k="nEn">' +
        '<input type="text" placeholder="中文介绍，逗号分行 / Intro (ZH, comma lines)" data-k="iZh">' +
        '<input type="text" placeholder="Intro EN (comma separated)" data-k="iEn">' +
        '</div>';
      row.querySelectorAll('input').forEach(function (inp) {
        var k = inp.getAttribute('data-k');
        inp.value = ar[k] || '';
        inp.addEventListener('input', function () { caData[i][k] = this.value; });
      });
      row.querySelector('button').onclick = function () { caData.splice(i, 1); renderCa(); };
      box.appendChild(row);
    });
  }
  $('ca-add').onclick = function () { caData.push({ nZh: '', nEn: '', iZh: '', iEn: '' }); renderCa(); };

  /* ---------- 委任创作：自定义字段 ---------- */
  var cfCommData = [];
  function renderCfComm() {
    var box = $('cf-comm-list');
    if (!box) return;
    box.innerHTML = '';
    cfCommData.forEach(function (f, i) {
      var row = document.createElement('div');
      row.className = 'cf-card';
      row.innerHTML =
        '<div class="cf-card-head">' +
          '<strong>自定义字段 / Field ' + (i + 1) + '</strong>' +
          '<span class="cf-card-tools">' +
            '<label class="pick-inline"><input type="checkbox" data-k="show"> 显示 / Show</label>' +
            '<button class="btn btn--sm btn--danger" type="button">✕</button>' +
          '</span>' +
        '</div>' +
        '<div class="cf-grid">' +
          '<input type="text" placeholder="标题（中文）/ Title (ZH)" data-k="tZh">' +
          '<input type="text" placeholder="Title (EN)" data-k="tEn">' +
          '<input type="text" placeholder="内容（中文）/ Content (ZH)" data-k="cZh">' +
          '<input type="text" placeholder="Content (EN)" data-k="cEn">' +
        '</div>';
      row.querySelectorAll('input').forEach(function (inp) {
        var k = inp.getAttribute('data-k');
        if (k === 'show') inp.checked = !!f.show;
        else inp.value = f[k] || '';
        inp.addEventListener('input', function () {
          if (k === 'show') cfCommData[i].show = this.checked;
          else cfCommData[i][k] = this.value;
        });
        if (k === 'show') inp.addEventListener('change', function () { cfCommData[i].show = this.checked; });
      });
      row.querySelector('button').onclick = function () { cfCommData.splice(i, 1); renderCfComm(); };
      box.appendChild(row);
    });
  }
  $('cf-comm-add').onclick = function () { cfCommData.push({ tZh: '', cZh: '', tEn: '', cEn: '', show: true }); renderCfComm(); };

  function gatherComm() {
    function g(zhId, enId, showId) {
      return {
        zh: $(zhId) ? $(zhId).value.trim() : '',
        en: $(enId) ? $(enId).value.trim() : '',
        show: $(showId) ? $(showId).checked : false
      };
    }
    return {
      status: (function () {
        var r = document.querySelector('input[name=comm-status]:checked');
        return r ? r.value : '';
      })(),
      artists: {
        show: $('c-artists-show').checked,
        plural: $('c-artists-plural').checked,
        list: caData.slice()
      },
      medium: g('c-med-zh', 'c-med-en', 'c-med-show'),
      source: g('c-src-zh', 'c-src-en', 'c-src-show'),
      specialThanks: g('c-st-zh', 'c-st-en', 'c-st-show'),
      artistBio: g('c-artistbio-zh', 'c-artistbio-en', 'c-artistbio-show'),
      customFields: cfCommData.slice(),
      others: g('c-ot-zh', 'c-ot-en', 'c-ot-show'),
      otherSlugs: (otherCom.sel || []).slice()
    };
  }
  function fillComm(c) {
    c = c || {};
    var r = document.querySelector('input[name=comm-status][value="' + (c.status || 'onview') + '"]');
    if (r) r.checked = true;
    caData = Array.isArray(c.artists && c.artists.list) ? c.artists.list.slice() : [];
    renderCa();
    if ($('c-artists-show')) $('c-artists-show').checked = !!(c.artists && c.artists.show);
    if ($('c-artists-plural')) $('c-artists-plural').checked = !!(c.artists && c.artists.plural);
    function g(zhId, enId, showId, o) {
      o = o || {};
      if ($(zhId)) $(zhId).value = o.zh || '';
      if ($(enId)) $(enId).value = o.en || '';
      if ($(showId)) $(showId).checked = !!o.show;
    }
    g('c-med-zh', 'c-med-en', 'c-med-show', c.medium);
    g('c-src-zh', 'c-src-en', 'c-src-show', c.source);
    g('c-st-zh', 'c-st-en', 'c-st-show', c.specialThanks);
    g('c-artistbio-zh', 'c-artistbio-en', 'c-artistbio-show', c.artistBio);
    g('c-ot-zh', 'c-ot-en', 'c-ot-show', c.others);
    cfCommData = Array.isArray(c.customFields) ? c.customFields.slice() : [];
    renderCfComm();
    otherCom = { items: [], sel: (Array.isArray(c.otherSlugs) ? c.otherSlugs.slice() : null) };
  }
  function resetComm() {
    var r = document.querySelector('input[name=comm-status][value=onview]');
    if (r) r.checked = true;
    caData = [{ nZh: '', nEn: '', iZh: '', iEn: '' }]; renderCa();
    ['c-med-zh', 'c-med-en', 'c-src-zh', 'c-src-en', 'c-st-zh', 'c-st-en', 'c-ot-zh', 'c-ot-en', 'c-artistbio-zh', 'c-artistbio-en'].forEach(function (id) {
      var el = $(id); if (el) el.value = '';
    });
    ['c-med-show', 'c-src-show', 'c-st-show', 'c-ot-show', 'c-artistbio-show'].forEach(function (id) {
      var el = $(id); if (el) el.checked = false;
    });
    $('c-artists-show').checked = true;
    $('c-artists-plural').checked = false;
    cfCommData = []; renderCfComm();
    otherCom = { items: [], sel: null };
  }

  /* ---------- Other Exhibitions / Other Commissions 勾选（最近 3 个） ---------- */
  var otherExh = { items: [], sel: null };
  var otherCom = { items: [], sel: null };
  function loadOthers(cat, exclude, state) {
    return api('GET', '/others?category=' + cat + '&exclude=' + encodeURIComponent(exclude || '')).then(function (j) {
      state.items = j.items || [];
      if (!state.sel) {
        state.sel = state.items.map(function (x) { return x.slug; });  /* 默认全选（自动） */
      } else {
        var avail = state.items.map(function (x) { return x.slug; });
        state.sel = state.sel.filter(function (s) { return avail.indexOf(s) !== -1; });
      }
      return state;
    }).catch(function () { state.items = []; return state; });
  }
  function renderOtherPicker(state, boxId) {
    var box = $(boxId);
    if (!box) return;
    var list = (state.items || []).map(function (it) {
      return { slug: it.slug, title: it.title, catLabel: it.catLabel || '' };
    });
    pillPickerAdd(box, list, state.sel || [], { addText: '+ 添加 / Add', emptyText: '暂无其他内容 / none', hint: '' });
  }
  function loadOtherPickers() {
    var cat = $('f-cat').value;
    var exclude = ($('f-slug').value || '').trim();
    if (cat === 'exhibitions') {
      loadOthers('exhibitions', exclude, otherExh).then(function () { renderOtherPicker(otherExh, 'other-exh-list'); });
    } else if (cat === 'commissions') {
      loadOthers('commissions', exclude, otherCom).then(function () { renderOtherPicker(otherCom, 'other-com-list'); });
    } else if (cat === 'watch') {
      loadOthers('watch', exclude, otherVid).then(function () { renderOtherPicker(otherVid, 'other-vid-list'); });
    } else if (cat === 'events') {
      loadOthers('events', exclude, otherEvt).then(function () { renderOtherPicker(otherEvt, 'other-evt-list'); });
    } else if (cat === 'read' || cat === 'conversations' || cat === 'podcast') {
      loadOthers(cat, exclude, otherEd).then(function () { renderOtherPicker(otherEd, 'other-ed-list'); });
    }
  }

  /* ---------- Videos / Events 专用字段 ---------- */
  var vaData = [];   /* 作者 */
  var eoData = [];   /* 组织者 */
  var cfVidData = [];
  var cfEvtData = [];
  var otherVid = { items: [], sel: null };
  var otherEvt = { items: [], sel: null };

  function peopleRows(boxId, arr) {
    var box = $(boxId);
    if (!box) return;
    box.innerHTML = '';
    arr.forEach(function (p, i) {
      var row = document.createElement('div');
      row.className = 'pp-card';
      row.innerHTML =
        '<div class="pp-head"><strong>人员 / Person ' + (i + 1) + '</strong>' +
        '<button class="btn btn--sm btn--danger" type="button">✕</button></div>' +
        '<div class="pp-grid">' +
        '<input type="text" placeholder="中文名 / Chinese name" data-k="nZh">' +
        '<input type="text" placeholder="English name" data-k="nEn">' +
        '<input type="text" placeholder="中文介绍，逗号分行 / Intro (ZH, comma lines)" data-k="iZh">' +
        '<input type="text" placeholder="Intro EN (comma separated)" data-k="iEn">' +
        '</div>';
      row.querySelectorAll('input').forEach(function (inp) {
        var k = inp.getAttribute('data-k');
        inp.value = p[k] || '';
        inp.addEventListener('input', function () { p[k] = this.value; });
      });
      row.querySelector('button').onclick = function () { arr.splice(i, 1); peopleRows(boxId, arr); };
      box.appendChild(row);
    });
  }
  function cfRowsEditor(boxId, arr) {
    var box = $(boxId);
    if (!box) return;
    box.innerHTML = '';
    arr.forEach(function (f, i) {
      var row = document.createElement('div');
      row.className = 'cf-card';
      row.innerHTML =
        '<div class="cf-card-head">' +
          '<strong>自定义字段 / Field ' + (i + 1) + '</strong>' +
          '<span class="cf-card-tools">' +
            '<label class="pick-inline"><input type="checkbox" data-k="show"> 显示 / Show</label>' +
            '<button class="btn btn--sm btn--danger" type="button">✕</button>' +
          '</span>' +
        '</div>' +
        '<div class="cf-grid">' +
          '<input type="text" placeholder="标题（中文）/ Title (ZH)" data-k="tZh">' +
          '<input type="text" placeholder="Title (EN)" data-k="tEn">' +
          '<input type="text" placeholder="内容（中文）/ Content (ZH)" data-k="cZh">' +
          '<input type="text" placeholder="Content (EN)" data-k="cEn">' +
        '</div>';
      row.querySelectorAll('input').forEach(function (inp) {
        var k = inp.getAttribute('data-k');
        if (k === 'show') inp.checked = !!f.show;
        else inp.value = f[k] || '';
        inp.addEventListener('input', function () {
          if (k === 'show') f.show = this.checked;
          else f[k] = this.value;
        });
        if (k === 'show') inp.addEventListener('change', function () { f.show = this.checked; });
      });
      row.querySelector('button').onclick = function () { arr.splice(i, 1); cfRowsEditor(boxId, arr); };
      box.appendChild(row);
    });
  }
  function renderVa() { peopleRows('va-list', vaData); }
  function renderEo() { peopleRows('eo-list', eoData); }
  function renderCfVid() { cfRowsEditor('cf-vid-list', cfVidData); }
  function renderCfEvt() { cfRowsEditor('cf-evt-list', cfEvtData); }
  $('va-add').onclick = function () { vaData.push({ nZh: '', nEn: '', iZh: '', iEn: '' }); renderVa(); };
  $('eo-add').onclick = function () { eoData.push({ nZh: '', nEn: '', iZh: '', iEn: '' }); renderEo(); };
  $('cf-vid-add').onclick = function () { cfVidData.push({ tZh: '', cZh: '', tEn: '', cEn: '', show: true }); renderCfVid(); };
  $('cf-evt-add').onclick = function () { cfEvtData.push({ tZh: '', cZh: '', tEn: '', cEn: '', show: true }); renderCfEvt(); };

  function gatherVid() {
    return {
      date: $('f-vid-date').value,
      video: $('f-video').value.trim(),
      authors: { show: $('v-authors-show').checked, plural: $('v-authors-plural').checked, list: vaData.slice() },
      specialThanks: { zh: $('v-st-zh').value.trim(), en: $('v-st-en').value.trim(), show: $('v-st-show').checked },
      customFields: cfVidData.slice(),
      others: { zh: $('v-ot-zh').value.trim(), en: $('v-ot-en').value.trim(), show: $('v-ot-show').checked },
      otherSlugs: (otherVid.sel || []).slice()
    };
  }
  function fillVid(v) {
    v = v || {};
    $('f-vid-date').value = v.date || '';
    vaData = Array.isArray(v.authors && v.authors.list) ? v.authors.list.slice() : [];
    renderVa();
    $('v-authors-show').checked = !!(v.authors && v.authors.show);
    $('v-authors-plural').checked = !!(v.authors && v.authors.plural);
    $('v-st-zh').value = (v.specialThanks && v.specialThanks.zh) || '';
    $('v-st-en').value = (v.specialThanks && v.specialThanks.en) || '';
    $('v-st-show').checked = !!(v.specialThanks && v.specialThanks.show);
    $('v-ot-zh').value = (v.others && v.others.zh) || '';
    $('v-ot-en').value = (v.others && v.others.en) || '';
    $('v-ot-show').checked = !!(v.others && v.others.show);
    cfVidData = Array.isArray(v.customFields) ? v.customFields.slice() : [];
    renderCfVid();
    otherVid = { items: [], sel: (Array.isArray(v.otherSlugs) ? v.otherSlugs.slice() : null) };
  }
  function resetVid() {
    $('f-vid-date').value = '';
    vaData = [{ nZh: '', nEn: '', iZh: '', iEn: '' }]; renderVa();
    $('v-authors-show').checked = true;
    $('v-authors-plural').checked = false;
    ['v-st-zh', 'v-st-en', 'v-ot-zh', 'v-ot-en'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
    ['v-st-show', 'v-ot-show'].forEach(function (id) { var el = $(id); if (el) el.checked = false; });
    cfVidData = []; renderCfVid();
    otherVid = { items: [], sel: null };
  }

  function gatherEvt() {
    var r = document.querySelector('input[name=evt-status]:checked');
    return {
      startDate: $('f-evt-start').value,
      endDate: $('f-evt-end').value,
      startTime: $('f-evt-start-time').value,
      endTime: $('f-evt-end-time').value,
      status: r ? r.value : '',
      organizers: { show: $('e-organizers-show').checked, plural: $('e-organizers-plural').checked, list: eoData.slice() },
      specialThanks: { zh: $('e-st-zh').value.trim(), en: $('e-st-en').value.trim(), show: $('e-st-show').checked },
      customFields: cfEvtData.slice(),
      others: { zh: $('e-ot-zh').value.trim(), en: $('e-ot-en').value.trim(), show: $('e-ot-show').checked },
      book: { url: $('f-evt-book-url').value.trim() },
      otherSlugs: (otherEvt.sel || []).slice()
    };
  }
  function fillEvt(e) {
    e = e || {};
    $('f-evt-start').value = e.startDate || '';
    $('f-evt-end').value = e.endDate || '';
    $('f-evt-start-time').value = e.startTime || '';
    $('f-evt-end-time').value = e.endTime || '';
    var r = document.querySelector('input[name=evt-status][value="' + (e.status || 'upcoming') + '"]');
    if (r) r.checked = true;
    eoData = Array.isArray(e.organizers && e.organizers.list) ? e.organizers.list.slice() : [];
    renderEo();
    $('e-organizers-show').checked = !!(e.organizers && e.organizers.show);
    $('e-organizers-plural').checked = !!(e.organizers && e.organizers.plural);
    $('e-st-zh').value = (e.specialThanks && e.specialThanks.zh) || '';
    $('e-st-en').value = (e.specialThanks && e.specialThanks.en) || '';
    $('e-st-show').checked = !!(e.specialThanks && e.specialThanks.show);
    $('e-ot-zh').value = (e.others && e.others.zh) || '';
    $('e-ot-en').value = (e.others && e.others.en) || '';
    $('e-ot-show').checked = !!(e.others && e.others.show);
    cfEvtData = Array.isArray(e.customFields) ? e.customFields.slice() : [];
    renderCfEvt();
    $('f-evt-book-url').value = (e.book && e.book.url) || '';
    otherEvt = { items: [], sel: (Array.isArray(e.otherSlugs) ? e.otherSlugs.slice() : null) };
  }
  function resetEvt() {
    ['f-evt-start', 'f-evt-end', 'f-evt-start-time', 'f-evt-end-time', 'f-evt-book-url'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
    var r = document.querySelector('input[name=evt-status][value=upcoming]');
    if (r) r.checked = true;
    eoData = [{ nZh: '', nEn: '', iZh: '', iEn: '' }]; renderEo();
    $('e-organizers-show').checked = true;
    $('e-organizers-plural').checked = false;
    ['e-st-zh', 'e-st-en', 'e-ot-zh', 'e-ot-en'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
    ['e-st-show', 'e-ot-show'].forEach(function (id) { var el = $(id); if (el) el.checked = false; });
    cfEvtData = []; renderCfEvt();
    otherEvt = { items: [], sel: null };
  }

  /* ---------- 阅读 / 对话 / 聆听 共用字段 ---------- */
  var edPeopleData = [];
  var cfEdData = [];
  var otherEd = { items: [], sel: null };
  var ED_META = {
    read: { peopleEn: 'Author', peopleZh: '作者', otherZh: '其他阅读', otherEn: 'Other Writings', legend: '阅读信息 / Writings' },
    conversations: { peopleEn: 'Participant', peopleZh: '参与者', otherZh: '其他对话', otherEn: 'Other Conversations', legend: '对话信息 / Conversations' },
    podcast: { peopleEn: 'Author', peopleZh: '作者', otherZh: '其他聆听', otherEn: 'Other Podcast', legend: '聆听信息 / Podcast' }
  };
  function updateEdLabels() {
    var meta = ED_META[$('f-cat').value];
    if (!meta) return;
    $('ed-legend').textContent = meta.legend;
    $('ed-people-label').textContent = meta.peopleEn + 's / ' + meta.peopleZh;
    $('ed-other-label').textContent = meta.otherEn + ' / ' + meta.otherZh;
    $('ed-people-show-label').textContent = '显示' + meta.peopleZh + '栏 / Show ' + meta.peopleEn + 's';
    $('ed-podcast-wrap').style.display = $('f-cat').value === 'podcast' ? 'block' : 'none';
  }
  function renderEdPeople() { peopleRows('ed-people-list', edPeopleData); }
  function renderCfEd() { cfRowsEditor('cf-ed-list', cfEdData); }
  $('ed-people-add').onclick = function () { edPeopleData.push({ nZh: '', nEn: '', iZh: '', iEn: '' }); renderEdPeople(); };
  $('cf-ed-add').onclick = function () { cfEdData.push({ tZh: '', cZh: '', tEn: '', cEn: '', show: true }); renderCfEd(); };

  function gatherEd() {
    return {
      date: $('f-ed-date').value,
      podcast: $('f-ed-podcast').value.trim(),
      people: { show: $('ed-people-show').checked, plural: $('ed-people-plural').checked, list: edPeopleData.slice() },
      specialThanks: { zh: $('ed-st-zh').value.trim(), en: $('ed-st-en').value.trim(), show: $('ed-st-show').checked },
      customFields: cfEdData.slice(),
      others: { zh: $('ed-ot-zh').value.trim(), en: $('ed-ot-en').value.trim(), show: $('ed-ot-show').checked },
      otherSlugs: (otherEd.sel || []).slice()
    };
  }
  function fillEd(e) {
    e = e || {};
    $('f-ed-date').value = e.date || '';
    $('f-ed-podcast').value = e.podcast || '';
    edPeopleData = Array.isArray(e.people && e.people.list) ? e.people.list.slice() : [];
    renderEdPeople();
    $('ed-people-show').checked = !!(e.people && e.people.show);
    $('ed-people-plural').checked = !!(e.people && e.people.plural);
    $('ed-st-zh').value = (e.specialThanks && e.specialThanks.zh) || '';
    $('ed-st-en').value = (e.specialThanks && e.specialThanks.en) || '';
    $('ed-st-show').checked = !!(e.specialThanks && e.specialThanks.show);
    $('ed-ot-zh').value = (e.others && e.others.zh) || '';
    $('ed-ot-en').value = (e.others && e.others.en) || '';
    $('ed-ot-show').checked = !!(e.others && e.others.show);
    cfEdData = Array.isArray(e.customFields) ? e.customFields.slice() : [];
    renderCfEd();
    otherEd = { items: [], sel: (Array.isArray(e.otherSlugs) ? e.otherSlugs.slice() : null) };
  }
  function resetEd() {
    ['f-ed-date', 'f-ed-podcast', 'ed-st-zh', 'ed-st-en', 'ed-ot-zh', 'ed-ot-en'].forEach(function (id) { var el = $(id); if (el) el.value = ''; });
    edPeopleData = [{ nZh: '', nEn: '', iZh: '', iEn: '' }]; renderEdPeople();
    $('ed-people-show').checked = true;
    $('ed-people-plural').checked = false;
    ['ed-st-show', 'ed-ot-show'].forEach(function (id) { var el = $(id); if (el) el.checked = false; });
    cfEdData = []; renderCfEd();
    otherEd = { items: [], sel: null };
  }

  /* ---------- 右侧关联卡片选择（单选列表，中英文共用，最多5张） ---------- */
  /* ---------- 文字胶囊选择器（无缩略图；✓ 已选，添加按钮弹出新内容） ---------- */
  function pillPickerAdd(box, items, sel, opts) {
    opts = opts || {};
    box.innerHTML = '';
    if (!items.length) { box.innerHTML = '<p class="hint">' + (opts.emptyText || '暂无内容 / none') + '</p>'; return; }
    var bar = document.createElement('div');
    bar.className = 'pill-bar';
    var list = document.createElement('div');
    list.className = 'pill-list';
    var selected = items.filter(function (it) { return sel.indexOf(it.slug) !== -1; });
    if (!selected.length) {
      var none = document.createElement('span');
      none.className = 'hint';
      none.textContent = '尚未选择 / none selected';
      list.appendChild(none);
    }
    selected.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pill-chip on';
      b.title = '点击取消关联 / click to remove';
      b.innerHTML = '<span class="pk">×</span><span class="pt">' + esc(it.title) + '</span>' +
        (it.catLabel ? '<span class="pc">' + esc(it.catLabel) + '</span>' : '');
      b.onclick = function () {
        var i = sel.indexOf(it.slug);
        if (i !== -1) sel.splice(i, 1);
        pillPickerAdd(box, items, sel, opts);
      };
      list.appendChild(b);
    });
    var addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'pill-add';
    addBtn.textContent = opts.addText || '+ 添加 / Add';
    var avail = items.filter(function (it) { return sel.indexOf(it.slug) === -1; });
    if (!avail.length) addBtn.disabled = true;
    var pop = document.createElement('div');
    pop.className = 'pick-pop';
    avail.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<span class="pt">' + esc(it.title) + '</span>' +
        (it.catLabel ? '<span class="pc">' + esc(it.catLabel) + '</span>' : '');
      b.onclick = function () {
        if (opts.max && sel.length >= opts.max) return msg('最多选择 ' + opts.max + ' 张卡片');
        sel.push(it.slug);
        pillPickerAdd(box, items, sel, opts);
      };
      pop.appendChild(b);
    });
    addBtn.onclick = function () { pop.classList.toggle('open'); };
    bar.appendChild(list);
    bar.appendChild(addBtn);
    box.appendChild(bar);
    box.appendChild(pop);
    if (opts.hint) {
      var hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = opts.hint;
      box.appendChild(hint);
    }
  }
  function renderPicker() {
    var box = $('pick-zh');
    if (!box) return;
    var list = (catalog.zh || []).map(function (item) {
      return {
        slug: item.slug,
        title: item.title,
        catLabel: (CATS[item.cat] || item.cat || '') + (item.origin === 'site' ? ' · 原站' : '')
      };
    });
    pillPickerAdd(box, list, picked.zh, { max: 5, addText: '+ 添加关联内容 / Add', hint: '关联现有文章，最多选择5个' });
  }

  /* ---------- 富文本工具栏（加粗 / 小标题） ---------- */
  document.querySelectorAll('.rt-toolbar [data-cmd]').forEach(function (btn) {
    btn.onclick = function () {
      var target = $(btn.getAttribute('data-target'));
      target.focus();
      var cmd = btn.getAttribute('data-cmd');
      if (cmd === 'h4') document.execCommand('formatBlock', false, 'h4');
      else document.execCommand(cmd, false, null);
    };
  });

  /* ---------- 右侧状态栏：发布状态 / 检查列表 / 权限说明 ---------- */
  var currentStatus = 'draft';
  var lastSavedAt = null;
  function fmtTime(ts) {
    var d = new Date(ts);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  /* 前台同步状态：显示最近一次 git push 的结果（发布后自动刷新） */
  var syncPollTimer = null;
  function renderSyncList(data) {
    var ul = $('sync-status-list');
    if (!ul) return;
    if (!data || !data.syncGit) {
      ul.innerHTML = '<li class="off"><span>未开启自动同步 / Sync off</span><small>—</small></li>' +
        '<li class="off"><span>请在 cms/config.json 设置 syncGit: true</span><small></small></li>';
      return;
    }
    var last = data.last || {};
    var cls = last.ok === true ? 'ok' : (last.ok === false ? 'warn' : 'off');
    var when = last.time ? fmtTime(last.time) : '—';
    ul.innerHTML = '<li class="' + cls + '"><span>' + (data.running ? '正在推送… / pushing…' : '最近同步 / Last sync') +
      '</span><small>' + when + '</small></li>' +
      '<li class="' + cls + '"><span>' + esc(last.message || '尚未同步 / not synced yet') + '</span><small></small></li>';
  }
  function refreshSyncStatus() {
    var ul = $('sync-status-list');
    if (!ul) return;
    api('GET', '/sync-status').then(renderSyncList).catch(function () {});
  }
  function pollSyncStatus() {
    if (syncPollTimer) clearInterval(syncPollTimer);
    var n = 0;
    syncPollTimer = setInterval(function () {
      n++;
      refreshSyncStatus();
      if (n >= 10) { clearInterval(syncPollTimer); syncPollTimer = null; }
    }, 2000);
  }
  function updateSidePanel() {
    var panel = $('edit-panel');
    if (!panel || panel.style.display === 'none') return;
    var stEl = $('side-status');
    if (stEl) {
      stEl.textContent = currentStatus === 'published' ? '已发布 / Published' : '草稿 / Draft';
      stEl.className = 'chip ' + (currentStatus === 'published' ? 'chip--pub' : 'chip--draft');
    }
    if ($('side-user')) $('side-user').textContent = (me && me.username) || '—';
    if ($('side-saved')) $('side-saved').textContent = lastSavedAt ? fmtTime(lastSavedAt) : '尚未保存 / Not saved';
    var zhFilled = !!(($('f-title-zh').value || '').trim() || ($('f-body-zh').value || '').trim());
    var enFilled = !!(($('f-title-en').value || '').trim() || ($('f-body-en').value || '').trim());
    if ($('side-lang')) $('side-lang').textContent = zhFilled && enFilled ? '中文 · 英文' : (zhFilled ? '中文 · 英文未填写' : '未填写 / Empty');
    if ($('side-role')) $('side-role').textContent = '当前登录角色 / Current role: ' + (ROLE_LABEL[me.role] || me.role);
    if ($('role-edit')) $('role-edit').textContent = can('editor') ? '允许 / Allowed' : '禁止 / Denied';
    if ($('role-pub')) $('role-pub').textContent = can('approver') ? '允许 / Allowed' : '由 Approver 操作 / Approver only';
    refreshSyncStatus();
    var items = [];
    function ck(ok, text, sub) { items.push({ ok: ok, text: text, sub: sub || '' }); }
    var slug = ($('f-slug').value || '').trim();
    ck(!!slug, 'URL Slug', slug ? '已填写 / set' : '必填 / required');
    ck(!!$('f-cat').value, '分类 / Category', '已选择 / selected');
    var cover = ($('f-cover').value || '').trim();
    ck(!!cover, '封面图 / Cover', cover ? '已设置 / set' : '必填 / required');
    var cat = $('f-cat').value;
    if (cat === 'watch') ck(!!(($('f-video').value || '').trim()), '视频 / Video', ($('f-video').value || '').trim() ? '已设置 / set' : '必填 / required');
    if (cat === 'exhibitions') ck(!!document.querySelector('input[name=exh-status]:checked'), '展览状态 / Status', '已选择 / selected');
    ck(zhFilled, '中文标题与正文', zhFilled ? '已填写 / filled' : '标题必填 / title required');
    if (enFilled) ck(true, '英文标题与正文', '已填写 / filled');
    else items.push({ warn: true, text: '英文标题与正文为空 / EN empty', sub: '可只保存中文 / ZH only' });
    var ul = $('ck-list');
    if (ul) ul.innerHTML = items.map(function (it) {
      var cls = it.warn ? 'warn' : (it.ok ? 'ok' : 'off');
      return '<li class="' + cls + '"><span>' + it.text + '</span><small>' + it.sub + '</small></li>';
    }).join('');
  }
  (function bindSidePanel() {
    var panel = $('edit-panel');
    if (!panel) return;
    panel.addEventListener('input', updateSidePanel);
    panel.addEventListener('change', updateSidePanel);
  })();

  tryAutoLogin();
})();
