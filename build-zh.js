const fs = require('fs');

/* ============================================================
   中文字典（有序：长/具体在前，避免子串误替换）
   第一版为草稿翻译，艺术标题/人名保留或按草稿标注，后续可精修
   ============================================================ */
const T = [
  // 公共标语 / 页脚
  ['Connecting Code, Culture, and Community', '连接代码、文化与社群'],
  ['Founded in 2026, Knitting Circle is an independent art space.', 'Knitting Circle 创立于 2026 年，是一间独立艺术空间。'],
  ["Knitting Circle is part of Honghub, Asia's first accelerator for one-person companies.", 'Knitting Circle 隶属于 Honghub，亚洲首个面向一人公司的加速器。'],
  ["Knitting Circle is part of Honghub, Asia's first accelorator for one-person companies.", 'Knitting Circle 隶属于 Honghub，亚洲首个面向一人公司的加速器。'],
  ['© 2026 Knitting Circle. All Rights Reserved.', '© 2026 编圆（Knitting Circle) 保留所有权利。'],
  ['Newsletter', '邮件订阅'],
  ['Sign Up', '订阅'],
  ['Follow Us', '关注我们'],
  ['Contact Us', '联系我们'],
  ['Buy Tickets', '购票'],
  ['123 Art District Road', '艺术区路 123 号'],
  ['Hangzhou, China', '中国杭州'],
  ['10am-5pm', '10:00–17:00'],
  ['Tue-Sun', '周二–周日'],
  ['10am–5pm', '10:00–17:00'],
  ['Tue – Sun', '周二 – 周日'],

  // 导航
  ["What's On", '展讯'],
  ['Ideas', '观点'],
  ['About', '关于'],
  ['Visit', '参观'],

  // 按钮（长句在前）
  ['View All Exhibitions', '查看全部展览'],
  ['Watch All Videos', '观看全部影像'],
  ['Explore All Ideas', '查看全部观点'],
  ['READ More', '阅读更多'],

  // 竖排/横排栏目标签（长词在前）
  ['Current Exhibition', '当前展览'],
  ['Other Exhibitions', '其他展览'],
  ['The Space', '空间'],
  ['Archive', '档案'],
  ['Exhibitions', '展览'],
  ['Events', '活动'],
  ['Commissions', '委托创作'],
  ['Videos', '影像'],
  ['Writings', '文章'],
  ['Conversations', '对话'],
  ['Podcast', '播客'],

  // 卡片/侧栏标题（草稿）
  ['The Archive as a Living Organism', '作为生命体的档案'],
  ['Screening: City Symphonies', '放映：城市交响曲'],
  ['Memories from the Past', '往昔记忆'],
  ['In the Studio with Li Yifan', '工作室里的李一凡'],
  ['Sound of the Machine', '机器之声'],
  ['Art Week Open House', '艺术周开放日'],
  ['Exhibition View', '展览现场'],
  ['Affective Machine', '情动机器'],
  ['Brave New World', '美丽新世界'],
  ['Knitting Futures', '编织未来'],
  ['Too Bright to See', '耀眼难视'],
  ['In Her Time', '在她之时'],
  ['Echos from the Future', '来自未来的回声'],
  ['Syncing Path', '同步之径'],
  ['Artists x Honghub OPC Exchange Workshop', '艺术家 × Honghub OPC交流工坊'],
  ['A Thousand Rays', '千束光芒'],
  ['Digital Playground', '数字游乐场'],
  ['Plotting', '图谋'],
  ['Lost in Space', '迷失太空'],
  ['Opening', '开幕'],

  // 状态/类目/日期
  ['Click to view the video', '点击观看视频'],
  ['On View / 7 Nov 2026 &ndash; 9 May 2027', '正在展出 &middot; 2026年11月3日 &ndash; 2027年5月9日'],
  ['On View', '正在展出'],
  ['>Event<', '>活动<'],   /* 用 >< 包住，避免误伤 addEventListener 等 JS 标识符 */
  ['Commission', '委托创作'],
  ['Writing', '文章'],
  ['Video', '影像'],
  ['Upcoming', '即将'],
  ['Current', '当前'],
  ['Past', '往期'],
  ['>All<', '>全部<'],     /* 同上，避免误伤 querySelectorAll */
  ['4 NOV &middot; SAT', '11月3日 &middot; 周三'],
  ['6 NOV &middot; SUN', '11月6日 &middot; 周五'],
  ['5 DEC &middot; FRI', '12月5日 &middot; 周五'],

  // 单页：标题/日期/致谢
  ['On View &middot; Nov 7, 2026 &ndash; May 9, 2027', '当前 &middot; 2026年11月7日 &ndash; 2027 年 5 月 9 日'],
  ['Click for more images &rarr;', '点击查看更多图片 →'],
  ['Artists', '艺术家'],
  ['Credits', '致谢'],
  ['Presented by Knitting Circle, supported by VAST', '由 Knitting Circle 呈现，VAST 支持'],
  ['Curator', '策展人'],
  ['Exhibition Manager', '展览经理'],
  ['Exhibition PR', '展览公关'],
  ['Facilities & Operation', '设施与运营'],
  ['Graphic & Exhibition Design', '平面与展陈设计'],
  ['Special thanks to all production, lighting, installation, equipment, and transportation partners, volunteers, docents, security staff, and other team members who made this exhibition possible.',
   '特别感谢所有制作、灯光、搭建、设备与运输合作伙伴，以及志愿者、导览员、安保人员与其他促成此次展览的团队成员。'],

  // 单页正文（草稿）
  ['Our relationship with AI is increasingly intimate, but it remains ambivalent. No longer perceived as a cold, distant technology, AI now elicits feelings of love, dependency, curiosity, fear, and distrust in everyday life. As chat tools learn to mimic human language and patterns of communication, they appear ever more affective, creating a dynamic that influences our emotions and behaviours.',
   '我们与AI的关系日益亲密，却仍充满暧昧。AI 不再被视为冰冷遥远的技术，它在日常生活中唤起爱与依赖、好奇、恐惧与不信任。随着聊天工具学会模仿人类的语言与交流模式，它们显得越来越「有情」，形成一种左右我们情绪与行为的动态。'],
  ['In this exhibition, thirteen artists examine the changing contours of the way we relate to AI. Some interrogate how AI emulates human behaviour and how users project desire, feeling, and expectation onto it. AI is cast as a social and emotional presence, blurring the boundary between human and machine.',
   '本次展览中，十三位艺术家审视我们与AI相处方式的变迁。其中一些追问 AI 如何模仿人类行为、使用者如何将欲望、情感与期待投射其上。AI 被塑造成一种社会性与情感性的存在，模糊了人与机器之间的边界。'],
  ['Other artists embrace AI as a medium through which intimacy, grief, affection, and hope are expressed. Personal memories and collective histories are imaginatively transformed.',
   '另一些艺术家将 AI 视为一种表达亲密、哀伤、爱意与希望的媒介，私人记忆与集体历史在其中被富有想象力地改写。'],
  ['All of these expressions are inseparable from the limitations of the technologies. AI structures the ways expressions are produced, aestheticised, and understood. Built on uneven datasets and embedded social assumptions, AI often reproduces social bias and historical exclusion as it shapes how people are represented, recognised, and valued.',
   '所有这些表达都离不开技术自身的局限。AI 塑造了表达被生产、被审美化与被理解的方式。建立在失衡的数据集与根深蒂固的社会预设之上，AI 在塑造人们如何被呈现、被识别与被珍视的过程中，往往复制着社会偏见与历史性的排斥。'],
  ['To understand an affective relationship with AI is to confront its politics. Across the exhibition, affective machines channel broader questions of agency, intimacy, and subjectivity. The works on view invite us to question our relationship with technology, as well as the meaning of being human.',
   '理解与 AI 之间的情感关系，就是直面其政治。贯穿整个展览，这些「有情机器」引向关于能动性、亲密与主体性的更广追问。展出的作品邀请我们重新审视与技术的关系，以及何以为人的意义。'],

  // Visit 页
  ['Hours', '开放时间'],
  ['Address', '地址'],
  ['Contact', '联系'],
  ['3 Dacisi Road,', '大慈寺路 3 号'],
  ['Fenghua District,', '奉化区'],
  ['Hangzhou', '杭州'],
  ['Tickets', '票务'],
  ['Adult', '成人'],
  ['Concessions', '优惠票'],
  ['Group', '团体'],
  ['contact for details', '详情请联系'],
  ['House Rules', '参观须知'],
  ['Policy', '政策'],
];

function translate(s) {
  for (const [en, zh] of T) s = s.split(en).join(zh);
  return s;
}

/* 相对路径 → 绝对路径（zh 页面位于 /zh/ 子目录，assets 与内部页面链接都要改成根相对） */
function absolutePaths(s) {
  s = s.split('url("assets/').join('url("/assets/');
  s = s.split('"./').join('"/');
  s = s.split('src="assets/').join('src="/assets/');
  s = s.split("'assets/").join("'/assets/");
  s = s.split('href="visit.html').join('href="/visit.html');
  s = s.split('href="affective-machine.html').join('href="/affective-machine.html');
  s = s.split('href="archive.html').join('href="/archive.html');
  return s;
}

/* 内部页面链接改为 zh 版 */
function zhPrefix(s) {
  for (const p of ['index', 'visit', 'affective-machine', 'archive']) {
    s = s.split('href="/' + p + '.html').join('href="/zh/' + p + '.html');
  }
  return s;
}

const ZH_CSS = `
/* ==========================================================
   中文语言覆盖（/zh/ 页面）
   ========================================================== */
@font-face {
  font-family: "FrexSansGB";
  src: url("/assets/fonts/FrexSansGB-Medium.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "FrexSansGB";
  src: url("/assets/fonts/FrexSansGB-Bold.woff2") format("woff2");
  font-weight: 700;
  font-style: normal;
  font-display: swap;
}
html[lang="zh"],
html[lang="zh"] body { font-family: "FrexSansGB", "Kreadon", sans-serif; }
html[lang="zh"] .main-nav { gap: 51px; }  /* 桌面：保持铺开，间距由项间距承担 */
html[lang="zh"] .main-nav a { letter-spacing: 0; }
html[lang="zh"] .mobile-menu > a { letter-spacing: 0; }
html[lang="zh"] .feat-title,
html[lang="zh"] .detail-title,
html[lang="zh"] .card-title,
html[lang="zh"] .side-title,
html[lang="zh"] .archive-title,
html[lang="zh"] .visit-title,
html[lang="zh"] .idea-title { letter-spacing: 0; }
`;

const META = {
  'index.html': {
    title: 'Knitting Circle | 连接代码、文化与社群',
    desc: 'Knitting Circle 是一间连接代码、文化与社群的独立艺术空间。',
    enPage: 'index.html'
  },
  'affective-machine.html': {
    title: '情动机器 | Knitting Circle',
    desc: '情动机器 —— Knitting Circle 当前展览。',
    enPage: 'affective-machine.html'
  },
  'visit.html': {
    title: '参观 | Knitting Circle',
    desc: 'Knitting Circle 开放时间、地址与票务信息。',
    enPage: 'visit.html'
  },
  'archive.html': {
    title: 'Knitting Circle | 档案',
    desc: 'Knitting Circle 过往、当前与即将展出的展览档案。',
    enPage: 'archive.html'
  }
};

fs.mkdirSync('zh', { recursive: true });
for (const f of Object.keys(META)) {
  let s = fs.readFileSync(f, 'utf8');
  const m = META[f];
  // 1) 标题/描述
  s = s.replace(/<title>[\s\S]*?<\/title>/, '<title>' + m.title + '</title>');
  s = s.replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + m.desc + '">');
  // 2) 路径绝对化 + zh 前缀
  s = absolutePaths(s);
  s = zhPrefix(s);
  // 3) 语言切换 → 英文版链接（EN 页 toggle 已是 <a href="/zh/<page>">中</a>，换成 <a href="/<page>">EN</a>）
  s = s.split('<a class="lang-toggle" href="/zh/' + f + '" aria-label="切换到中文">中</a>')
       .join('<a class="lang-toggle" href="/' + f + '" aria-label="Switch to English">EN</a>');
  // 4) 文本翻译
  s = translate(s);
  // 5) html lang
  s = s.replace('<html lang="en">', '<html lang="zh">');
  // 6) 字体 + 排版覆盖
  s = s.replace('</style>', ZH_CSS + '</style>');
  fs.writeFileSync('zh/' + f, s);
  console.log('zh/' + f, s.length, 'bytes');
}
