const http = require('http');
const fs = require('fs');
const path = require('path');
const querystring = require('querystring');
const db = require('./db');
const { hashPassword, verifyPassword, newSessionId, parseCookies } = require('./auth');

const PORT = process.env.PORT || 3000;
const ELEVATED_ROLES = ['admin', 'leader', 'deputy'];
const ROLE_LABELS = { admin: 'Админ', leader: 'Лидер', deputy: 'Заместитель', user: 'Житель' };

function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function getUserFromReq(req) {
  const cookies = parseCookies(req);
  const sid = cookies.sid;
  if (!sid) return null;
  const data = db.load();
  const uid = data.sessions[sid];
  if (!uid) return null;
  const user = data.users.find(u => u.id === uid);
  return user || null;
}

function setSessionCookie(res, sid) {
  res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; Path=/; Max-Age=${60 * 60 * 24 * 30}`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `sid=; HttpOnly; Path=/; Max-Age=0`);
}

function redirect(res, location) {
  res.writeHead(302, { Location: location });
  res.end();
}

function readBody(req) {
  return new Promise((resolve) => {
    let chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try { resolve(querystring.parse(raw)); } catch { resolve({}); }
    });
  });
}

function badge(role) {
  return `<span class="badge ${role}">${esc(ROLE_LABELS[role] || role)}</span>`;
}

function getClientInfo(req) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  const ua = req.headers['user-agent'] || 'unknown';
  return { ip, ua };
}

function isBanned(req) {
  const data = db.load();
  const { ip } = getClientInfo(req);
  const fingerprint = req.headers['x-fingerprint'] || '';
  if (!data.bans) data.bans = [];
  return data.bans.some(b => b.ip === ip || (fingerprint && b.fingerprint === fingerprint));
}

function layout({ title, user, body, notice, extraHead = '' }) {
  const data = db.load();
  const recentTopics = [...data.topics].sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);
  const tickerItems = recentTopics.length
    ? recentTopics.map(t => `<span>Новая тема: <b>${esc(t.title)}</b></span>`).join('')
    : `<span>Добро пожаловать на форум. Сводка событий появится здесь.</span>`;

  const navRight = user
    ? `<span class="userchip">${esc(user.username)} ${badge(user.role)}</span>
       <a href="/admin">Панель</a>
       <a href="/logout">Выйти</a>`
    : `<a href="/login">Вход</a><a href="/register">Регистрация</a>`;

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — ContersFoxFan Forum</title>
<link rel="stylesheet" href="/style.css">
<script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-analytics-compat.js"></script>
<script src="/client.js"></script>
${extraHead}
</head>
<body>
<header class="site">
  <div class="sign-wrap">
    <div class="sign">
      <h1>CONTERSFOXFAN</h1>
      <div class="sub">FORUM · DISPATCH NETWORK</div>
    </div>
    <nav class="main">${navRight}</nav>
  </div>
</header>
<div class="ticker"><div class="ticker-inner">${tickerItems}${tickerItems}</div></div>
<main>
${notice ? `<p class="notice">${notice}</p>` : ''}
${body}
</main>
<footer class="site">
  CONTERSFOXFAN FORUM · внутриигровой форум сообщества<br>
  <a href="/privacy" style="color:var(--dusk);">Политика конфиденциальности</a> · 
  <a href="https://discord.com/users/lentini321321" target="_blank" style="color:var(--dusk);">Discord: lentini321321</a>
</footer>
<script>
  // Согласие на обработку данных – показываем модальное окно, если ещё не дано
  (function() {
    if (!localStorage.getItem('consent_given')) {
      document.addEventListener('DOMContentLoaded', function() {
        var overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.8);z-index:9999;display:flex;align-items:center;justify-content:center;';
        var box = document.createElement('div');
        box.style.cssText = 'background:#1b2029;border:1px solid #2b3242;border-radius:8px;padding:30px;max-width:500px;text-align:center;color:#e5e1d8;';
        box.innerHTML = '<h2 style="font-family:Oswald;">Согласие на обработку данных</h2>' +
          '<p style="margin:20px 0;">Для использования форума мы собираем ваш IP-адрес, данные об устройстве и действиях на сайте. Это необходимо для безопасности и улучшения сервиса. Подробнее в <a href="/privacy" style="color:#e8a33d;">политике конфиденциальности</a>.</p>' +
          '<button id="consent-accept" style="background:#e8a33d;color:#171207;border:none;padding:12px 24px;border-radius:4px;font-weight:bold;cursor:pointer;">Принимаю</button>';
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        document.getElementById('consent-accept').addEventListener('click', function() {
          localStorage.setItem('consent_given', 'true');
          overlay.remove();
          // после согласия отправляем данные о посетителе на сервер
          fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: true }) });
        });
      });
    } else {
      // если согласие уже есть, отправляем данные сразу
      document.addEventListener('DOMContentLoaded', function() {
        fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: true }) });
      });
    }
  })();
</script>
</body>
</html>`;
}

function pageHome(user) {
  const data = db.load();
  const sections = [...data.sections].sort((a, b) => a.createdAt - b.createdAt);
  const canManage = user && ELEVATED_ROLES.includes(user.role);

  let body = `<div class="breadcrumbs">ГЛАВНАЯ</div>`;
  if (canManage) {
    body += `<p><a class="btn" href="/admin">Открыть панель управления</a></p>`;
  }
  if (!sections.length) {
    body += `<div class="empty">Разделы форума ещё не созданы.${canManage ? ' Создайте первый раздел через панель управления.' : ' Загляните позже.'}</div>`;
  } else {
    body += sections.map(s => {
      const topicCount = data.topics.filter(t => t.sectionId === s.id).length;
      return `<div class="district">
        <div class="lamp"></div>
        <div class="district-body">
          <h3><a href="/section?id=${s.id}">${esc(s.title)}</a></h3>
          <p>${esc(s.description || '')}</p>
          <div class="district-meta"><span>ТЕМ: ${topicCount}</span></div>
        </div>
      </div>`;
    }).join('');
  }
  return layout({ title: 'Главная', user, body });
}

function pageRegister(user, error) {
  if (user) return null;
  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / РЕГИСТРАЦИЯ</div>
  <div class="card">
    <h2>Регистрация жителя</h2>
    <form method="post" action="/register">
      <label>Никнейм</label>
      <input type="text" name="username" required maxlength="24" autofocus>
      <label>Пароль</label>
      <input type="password" name="password" required minlength="4">
      <label>Повтор пароля</label>
      <input type="password" name="password2" required minlength="4">
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      <button type="submit">Зарегистрироваться</button>
      <button type="button" class="secondary" onclick="location.href='/login'">Уже есть аккаунт</button>
    </form>
  </div>`;
  return layout({ title: 'Регистрация', user, body });
}

function pageLogin(user, error) {
  if (user) return null;
  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ВХОД</div>
  <div class="card">
    <h2>Вход на форум</h2>
    <form method="post" action="/login">
      <label>Никнейм</label>
      <input type="text" name="username" required autofocus>
      <label>Пароль</label>
      <input type="password" name="password" required>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      <button type="submit">Войти</button>
      <button type="button" class="secondary" onclick="location.href='/register'">Регистрация</button>
    </form>
  </div>`;
  return layout({ title: 'Вход', user, body });
}

function pageSection(user, section, error) {
  const data = db.load();
  const topics = data.topics.filter(t => t.sectionId === section.id).sort((a, b) => (b.pinned - a.pinned) || (b.createdAt - a.createdAt));
  const canManage = user && ELEVATED_ROLES.includes(user.role);

  let rows = topics.length
    ? topics.map(t => {
        const posts = data.posts.filter(p => p.topicId === t.id);
        const author = data.users.find(u => u.id === t.createdBy);
        return `<div class="topic-row">
          ${t.pinned ? '<span class="pin">⚑ ЗАКРЕПЛЕНО</span>' : ''}
          <div class="title"><a href="/topic?id=${t.id}">${esc(t.title)}</a><div class="meta">автор: ${esc(author ? author.username : '—')}</div></div>
          <div class="meta">${posts.length} ответ(ов)<br>${fmtDate(t.createdAt)}</div>
        </div>`;
      }).join('')
    : `<div class="empty">В этом разделе пока нет тем.</div>`;

  let createForm = '';
  if (canManage) {
    createForm = `<div class="card wide" style="margin-bottom:20px;">
      <h2>Создать тему</h2>
      <form method="post" action="/admin/topic/create">
        <input type="hidden" name="sectionId" value="${section.id}">
        <label>Заголовок темы</label>
        <input type="text" name="title" required maxlength="120">
        <label>Текст первого сообщения</label>
        <textarea name="content" required></textarea>
        <label><input type="checkbox" name="pinned" value="1" style="width:auto;display:inline-block;"> Закрепить тему</label>
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button type="submit">Опубликовать тему</button>
      </form>
    </div>`;
  }

  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ${esc(section.title)}</div>
  <h2>${esc(section.title)}</h2>
  <p style="color:var(--muted);margin-top:-8px;">${esc(section.description || '')}</p>
  ${createForm}
  ${rows}`;
  return layout({ title: section.title, user, body });
}

function pageTopic(user, topic, section, error) {
  const data = db.load();
  const posts = data.posts.filter(p => p.topicId === topic.id).sort((a, b) => a.createdAt - b.createdAt);

  const postsHtml = posts.map(p => {
    const author = data.users.find(u => u.id === p.userId);
    return `<div class="post">
      <div class="author">
        <div class="name">${esc(author ? author.username : 'Удалённый пользователь')}</div>
        ${author ? `<div class="role">${badge(author.role)}</div>` : ''}
      </div>
      <div>
        <div class="content">${esc(p.content)}</div>
        <div class="stamp">${fmtDate(p.createdAt)}</div>
      </div>
    </div>`;
  }).join('');

  let replyForm = user
    ? `<div class="card wide">
        <h2>Ответить в теме</h2>
        <form method="post" action="/topic/reply?id=${topic.id}">
          <textarea name="content" required placeholder="Текст сообщения..."></textarea>
          ${error ? `<p class="error">${esc(error)}</p>` : ''}
          <button type="submit">Отправить</button>
        </form>
      </div>`
    : `<p class="notice"><a href="/login">Войдите</a>, чтобы отвечать в темах.</p>`;

  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / <a href="/section?id=${section.id}">${esc(section.title)}</a> / ${esc(topic.title)}</div>
  <h2>${topic.pinned ? '⚑ ' : ''}${esc(topic.title)}</h2>
  ${postsHtml}
  ${replyForm}`;
  return layout({ title: topic.title, user, body });
}

function pageAdmin(user, opts = {}) {
  const { error, notice } = opts;
  if (!user) {
    const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ПАНЕЛЬ</div>
    <div class="card"><h2>Панель управления</h2><p class="notice">Чтобы получить доступ, сначала <a href="/login">войдите</a> в аккаунт.</p></div>`;
    return layout({ title: 'Панель', user, body });
  }

  if (!ELEVATED_ROLES.includes(user.role)) {
    const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ПАНЕЛЬ</div>
    <div class="card">
      <h2>Доступ запрещён</h2>
      <p style="color:var(--muted);">У вашей учётной записи недостаточно прав для входа в панель управления.</p>
    </div>`;
    return layout({ title: 'Панель', user, body });
  }

  const data = db.load();
  const sections = [...data.sections].sort((a, b) => a.createdAt - b.createdAt);
  const isAdmin = user.role === 'admin';

  let usersTable = '';
  if (isAdmin) {
    const rows = data.users.map(u => `<tr>
      <td>${esc(u.username)}</td>
      <td>${badge(u.role)}</td>
      <td>
        <form class="role-form" method="post" action="/admin/role/set">
          <input type="hidden" name="userId" value="${u.id}">
          <select name="role">
            <option value="user" ${u.role === 'user' ? 'selected' : ''}>Житель</option>
            <option value="deputy" ${u.role === 'deputy' ? 'selected' : ''}>Заместитель</option>
            <option value="leader" ${u.role === 'leader' ? 'selected' : ''}>Лидер</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Админ</option>
          </select>
          <button type="submit" style="margin:0;">Сохранить</button>
        </form>
      </td>
    </tr>`).join('');
    usersTable = `<div class="panel-section">
      <h2>Пользователи и роли</h2>
      <table>
        <thead><tr><th>Никнейм</th><th>Роль</th><th>Изменить роль</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  }

  // Логи посещений (только для админа)
  let logsTable = '';
  if (isAdmin && data.logs) {
    const logRows = data.logs.slice(-50).reverse().map(log => `<tr>
      <td>${esc(log.ip)}</td>
      <td>${esc(log.fingerprint || '—')}</td>
      <td>${esc(log.ua || '—')}</td>
      <td>${fmtDate(log.timestamp)}</td>
    </tr>`).join('');
    logsTable = `<div class="panel-section">
      <h2>Журнал посещений (последние 50)</h2>
      <table>
        <thead><tr><th>IP</th><th>Fingerprint</th><th>User-Agent</th><th>Время</th></tr></thead>
        <tbody>${logRows || '<tr><td colspan="4" style="color:var(--muted);">Нет записей.</td></tr>'}</tbody>
      </table>
    </div>`;
  }

  // Баны (только для админа)
  let bansTable = '';
  if (isAdmin) {
    const banRows = (data.bans || []).map(b => `<tr>
      <td>${esc(b.ip || '—')}</td>
      <td>${esc(b.fingerprint || '—')}</td>
      <td>${esc(b.reason || '—')}</td>
      <td>${fmtDate(b.createdAt)}</td>
      <td>
        <form method="post" action="/admin/ban/remove" style="display:inline;">
          <input type="hidden" name="banId" value="${b.id}">
          <button type="submit" class="danger" style="margin:0;padding:6px 12px;font-size:.7rem;">Снять</button>
        </form>
      </td>
    </tr>`).join('');
    bansTable = `<div class="panel-section">
      <h2>Заблокированные пользователи</h2>
      <div class="card wide" style="margin-bottom:16px;">
        <h3>Добавить блокировку</h3>
        <form method="post" action="/admin/ban/add">
          <label>IP-адрес (или оставить пустым)</label>
          <input type="text" name="ip" placeholder="192.168.1.1">
          <label>Fingerprint (или оставить пустым)</label>
          <input type="text" name="fingerprint" placeholder="хэш отпечатка">
          <label>Причина</label>
          <input type="text" name="reason" required>
          <button type="submit">Заблокировать</button>
        </form>
      </div>
      <table>
        <thead><tr><th>IP</th><th>Fingerprint</th><th>Причина</th><th>Дата</th><th></th></tr></thead>
        <tbody>${banRows || '<tr><td colspan="5" style="color:var(--muted);">Нет блокировок.</td></tr>'}</tbody>
      </table>
    </div>`;
  }

  const sectionsRows = sections.map(s => `<tr>
      <td>${esc(s.title)}</td>
      <td>${esc(s.description || '')}</td>
      <td>${data.topics.filter(t => t.sectionId === s.id).length}</td>
      <td>${isAdmin ? `<form method="post" action="/admin/section/delete" onsubmit="return confirm('Удалить раздел вместе со всеми темами?');">
        <input type="hidden" name="sectionId" value="${s.id}">
        <button type="submit" class="danger" style="margin:0;padding:6px 12px;font-size:.7rem;">Удалить</button>
      </form>` : ''}</td>
    </tr>`).join('');

  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ПАНЕЛЬ</div>
  <h2>Панель управления</h2>
  <p style="color:var(--muted);">Вы вошли как <b>${esc(user.username)}</b> ${badge(user.role)}</p>
  ${notice ? `<p class="notice">${notice}</p>` : ''}

  <div class="panel-section">
    <h2>Создать раздел</h2>
    <div class="card wide">
      <form method="post" action="/admin/section/create">
        <label>Название раздела</label>
        <input type="text" name="title" required maxlength="80">
        <label>Описание</label>
        <textarea name="description" placeholder="Краткое описание раздела"></textarea>
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button type="submit">Создать раздел</button>
      </form>
    </div>
  </div>

  <div class="panel-section">
    <h2>Существующие разделы</h2>
    <table>
      <thead><tr><th>Раздел</th><th>Описание</th><th>Тем</th><th></th></tr></thead>
      <tbody>${sectionsRows || `<tr><td colspan="4" style="color:var(--muted);">Разделов пока нет.</td></tr>`}</tbody>
    </table>
  </div>

  <div class="panel-section">
    <h2>Создать тему</h2>
    <div class="card wide">
      ${sections.length ? `<form method="post" action="/admin/topic/create">
        <label>Раздел</label>
        <select name="sectionId" required>
          ${sections.map(s => `<option value="${s.id}">${esc(s.title)}</option>`).join('')}
        </select>
        <label>Заголовок темы</label>
        <input type="text" name="title" required maxlength="120">
        <label>Текст первого сообщения</label>
        <textarea name="content" required></textarea>
        <label><input type="checkbox" name="pinned" value="1" style="width:auto;display:inline-block;"> Закрепить тему</label>
        <button type="submit">Опубликовать тему</button>
      </form>` : `<p style="color:var(--muted);">Сначала создайте хотя бы один раздел.</p>`}
    </div>
  </div>

  ${usersTable}
  ${logsTable}
  ${bansTable}
  `;
  return layout({ title: 'Панель', user, body });
}

function pagePrivacy(user) {
  const body = `<div class="breadcrumbs"><a href="/">ГЛАВНАЯ</a> / ПОЛИТИКА КОНФИДЕНЦИАЛЬНОСТИ</div>
  <div class="card wide" style="max-width:800px;margin:0 auto;">
    <h2>Политика конфиденциальности</h2>
    <p>Настоящая политика описывает, какие данные мы собираем и как их используем.</p>
    <h3>1. Собираемые данные</h3>
    <ul>
      <li>IP-адрес</li>
      <li>Уникальный отпечаток устройства (fingerprint)</li>
      <li>User-Agent браузера</li>
      <li>Дата и время посещения</li>
      <li>Действия на сайте (просмотр страниц, создание тем, ответы)</li>
    </ul>
    <h3>2. Цель сбора</h3>
    <ul>
      <li>Обеспечение безопасности (защита от спама, баны)</li>
      <li>Улучшение работы форума</li>
      <li>Соблюдение законодательства</li>
    </ul>
    <h3>3. Передача данных третьим лицам</h3>
    <p>Данные не передаются третьим лицам, за исключением случаев, предусмотренных законом.</p>
    <h3>4. Срок хранения</h3>
    <p>Данные хранятся в течение всего времени использования форума и удаляются по запросу пользователя.</p>
    <h3>5. Контакты</h3>
    <p>По всем вопросам обращайтесь в Discord: <a href="https://discord.com/users/lentini321321" target="_blank" style="color:var(--amber);">lentini321321</a></p>
  </div>`;
  return layout({ title: 'Политика конфиденциальности', user, body });
}

function page404(user) {
  return layout({ title: 'Не найдено', user, body: `<div class="empty">Страница не найдена.</div>` });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;
  const method = req.method;

  if (method === 'GET' && pathname === '/style.css') {
    const css = fs.readFileSync(path.join(__dirname, 'public', 'style.css'));
    res.writeHead(200, { 'Content-Type': 'text/css' });
    return res.end(css);
  }

  if (method === 'GET' && pathname === '/client.js') {
    const js = fs.readFileSync(path.join(__dirname, 'public', 'client.js'));
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    return res.end(js);
  }

  const user = getUserFromReq(req);

  // Проверка бана (кроме страниц логина/регистрации и статики)
  if (!['/login', '/register', '/style.css', '/client.js'].includes(pathname)) {
    if (isBanned(req)) {
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(layout({ title: 'Доступ заблокирован', user: null, body: `<div class="empty">Ваш доступ к форуму заблокирован администратором.</div>` }));
    }
  }

  try {
    if (method === 'GET' && pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(pageHome(user));
    }

    if (method === 'GET' && pathname === '/register') {
      const html = pageRegister(user);
      if (!html) return redirect(res, '/');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (method === 'GET' && pathname === '/login') {
      const html = pageLogin(user);
      if (!html) return redirect(res, '/');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    }

    if (method === 'GET' && pathname === '/logout') {
      const cookies = parseCookies(req);
      if (cookies.sid) {
        const data = db.load();
        delete data.sessions[cookies.sid];
        db.save(data);
      }
      clearSessionCookie(res);
      return redirect(res, '/');
    }

    if (method === 'GET' && pathname === '/section') {
      const id = Number(url.searchParams.get('id'));
      const data = db.load();
      const section = data.sections.find(s => s.id === id);
      if (!section) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(page404(user)); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(pageSection(user, section));
    }

    if (method === 'GET' && pathname === '/topic') {
      const id = Number(url.searchParams.get('id'));
      const data = db.load();
      const topic = data.topics.find(t => t.id === id);
      if (!topic) { res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(page404(user)); }
      const section = data.sections.find(s => s.id === topic.sectionId);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(pageTopic(user, topic, section));
    }

    if (method === 'GET' && pathname === '/admin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(pageAdmin(user));
    }

    if (method === 'GET' && pathname === '/privacy') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(pagePrivacy(user));
    }

    // API: логирование посещений (с согласия)
    if (method === 'POST' && pathname === '/api/log') {
      const data = db.load();
      if (!data.logs) data.logs = [];
      const { ip } = getClientInfo(req);
      const fingerprint = req.headers['x-fingerprint'] || 'unknown';
      const ua = req.headers['user-agent'] || 'unknown';
      data.logs.push({
        id: db.nextId(data, 'logs'),
        ip,
        fingerprint,
        ua,
        timestamp: Date.now()
      });
      db.save(data);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'ok' }));
    }

    // POST маршруты (регистрация, вход, ответы, админские действия)
    if (method === 'POST' && pathname === '/register') {
      const body = await readBody(req);
      const username = (body.username || '').trim();
      const password = body.password || '';
      const password2 = body.password2 || '';
      const data = db.load();

      let error = null;
      if (username.length < 3) error = 'Никнейм должен быть не короче 3 символов.';
      else if (data.users.find(u => u.username.toLowerCase() === username.toLowerCase())) error = 'Такой никнейм уже занят.';
      else if (password.length < 4) error = 'Пароль должен быть не короче 4 символов.';
      else if (password !== password2) error = 'Пароли не совпадают.';

      if (error) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(pageRegister(user, error));
      }

      const { salt, hash } = hashPassword(password);
      const id = db.nextId(data, 'users');
      const isFirstUser = data.users.length === 0;
      data.users.push({ id, username, salt, hash, role: isFirstUser ? 'admin' : 'user', createdAt: Date.now() });
      const sid = newSessionId();
      data.sessions[sid] = id;
      db.save(data);
      setSessionCookie(res, sid);
      return redirect(res, '/');
    }

    if (method === 'POST' && pathname === '/login') {
      const body = await readBody(req);
      const username = (body.username || '').trim();
      const password = body.password || '';
      const data = db.load();
      const found = data.users.find(u => u.username.toLowerCase() === username.toLowerCase());

      if (!found || !verifyPassword(password, found.salt, found.hash)) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(pageLogin(user, 'Неверный никнейм или пароль.'));
      }

      const sid = newSessionId();
      data.sessions[sid] = found.id;
      db.save(data);
      setSessionCookie(res, sid);
      return redirect(res, '/');
    }

    if (method === 'POST' && pathname === '/topic/reply') {
      const id = Number(url.searchParams.get('id'));
      if (!user) return redirect(res, '/login');
      const body = await readBody(req);
      const content = (body.content || '').trim();
      const data = db.load();
      const topic = data.topics.find(t => t.id === id);
      if (!topic) { res.writeHead(404); return res.end('Not found'); }

      if (!content) {
        const section = data.sections.find(s => s.id === topic.sectionId);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(pageTopic(user, topic, section, 'Сообщение не может быть пустым.'));
      }
      const pid = db.nextId(data, 'posts');
      data.posts.push({ id: pid, topicId: id, userId: user.id, content, createdAt: Date.now() });
      db.save(data);
      return redirect(res, `/topic?id=${id}`);
    }

    // Админские POST (все требуют elevated роль)
    if (pathname.startsWith('/admin/')) {
      if (!user || !ELEVATED_ROLES.includes(user.role)) {
        return redirect(res, '/admin');
      }
      const data = db.load();

      if (pathname === '/admin/section/create') {
        const body = await readBody(req);
        const title = (body.title || '').trim();
        const description = (body.description || '').trim();
        if (!title) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(pageAdmin(user, { error: 'Укажите название раздела.' }));
        }
        const id = db.nextId(data, 'sections');
        data.sections.push({ id, title, description, createdBy: user.id, createdAt: Date.now() });
        db.save(data);
        return redirect(res, '/admin');
      }

      if (pathname === '/admin/section/delete') {
        if (user.role !== 'admin') return redirect(res, '/admin');
        const body = await readBody(req);
        const sectionId = Number(body.sectionId);
        const topicIds = data.topics.filter(t => t.sectionId === sectionId).map(t => t.id);
        data.posts = data.posts.filter(p => !topicIds.includes(p.topicId));
        data.topics = data.topics.filter(t => t.sectionId !== sectionId);
        data.sections = data.sections.filter(s => s.id !== sectionId);
        db.save(data);
        return redirect(res, '/admin');
      }

      if (pathname === '/admin/topic/create') {
        const body = await readBody(req);
        const sectionId = Number(body.sectionId);
        const title = (body.title || '').trim();
        const content = (body.content || '').trim();
        const pinned = body.pinned === '1';
        const section = data.sections.find(s => s.id === sectionId);

        if (!section || !title || !content) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(section ? pageSection(user, section, 'Заполните заголовок и текст темы.') : pageAdmin(user, { error: 'Выберите корректный раздел.' }));
        }
        const tid = db.nextId(data, 'topics');
        data.topics.push({ id: tid, sectionId, title, createdBy: user.id, createdAt: Date.now(), pinned });
        const pid = db.nextId(data, 'posts');
        data.posts.push({ id: pid, topicId: tid, userId: user.id, content, createdAt: Date.now() });
        db.save(data);
        return redirect(res, `/topic?id=${tid}`);
      }

      if (pathname === '/admin/role/set') {
        if (user.role !== 'admin') return redirect(res, '/admin');
        const body = await readBody(req);
        const targetId = Number(body.userId);
        const role = body.role;
        if (!['user', 'deputy', 'leader', 'admin'].includes(role)) return redirect(res, '/admin');
        const target = data.users.find(u => u.id === targetId);
        if (target) { target.role = role; db.save(data); }
        return redirect(res, '/admin');
      }

      if (pathname === '/admin/ban/add') {
        if (user.role !== 'admin') return redirect(res, '/admin');
        const body = await readBody(req);
        const ip = (body.ip || '').trim();
        const fingerprint = (body.fingerprint || '').trim();
        const reason = (body.reason || '').trim();
        if (!ip && !fingerprint) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(pageAdmin(user, { error: 'Укажите IP или fingerprint.' }));
        }
        if (!data.bans) data.bans = [];
        data.bans.push({
          id: db.nextId(data, 'bans'),
          ip: ip || undefined,
          fingerprint: fingerprint || undefined,
          reason: reason || 'Без причины',
          createdAt: Date.now()
        });
        db.save(data);
        return redirect(res, '/admin');
      }

      if (pathname === '/admin/ban/remove') {
        if (user.role !== 'admin') return redirect(res, '/admin');
        const body = await readBody(req);
        const banId = Number(body.banId);
        if (data.bans) {
          data.bans = data.bans.filter(b => b.id !== banId);
          db.save(data);
        }
        return redirect(res, '/admin');
      }

      // fallback
      return redirect(res, '/admin');
    }

    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(page404(user));

  } catch (err) {
    console.error(err);
    res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<h1>500 — Internal Server Error</h1><pre>' + esc(err.stack) + '</pre>');
  }
});

server.listen(PORT, () => {
  console.log(`ContersFoxFan Forum запущен: http://localhost:${PORT}`);
});