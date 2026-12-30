/* SpaceKit · Заявки — интерфейс. Один файл, без сборки, работает с API этого же сервера. */
'use strict';

// ---------- справочники ----------
var POSITIONS = { company_head: 'Руководитель компании', project_head: 'Руководитель проекта' };
var ST = { new: 'Новая', work: 'В обработке', confirm: 'На подтверждении', assembly: 'На сборке', partial: 'Частично отгружена', shipped: 'Отгружена', cancelled: 'Отменена' };
var CO_ST = { pending: 'просится на ведение', approved: 'подтверждена', blocked: 'заблокирована' };
var ROLE = { customer: 'Заказчик', manager: 'Менеджер', picker: 'Сборщик', admin: 'Админ' };
var UNITS = ['шт', 'м²', 'м', 'уп', 'меш', 'кг', 'л', 'рул', 'лист', 'пар', 'компл'];
var LIFT = ['грузовой', 'пассажирский', 'нет'];
var WINDOWS = ['в течение дня', '9:00–12:00', '12:00–15:00', '15:00–18:00'];
var OBJ_F = [
  ['jk', 'Название ЖК', 0], ['street', 'Улица', 1], ['house', 'Дом', 1], ['entrance', 'Подъезд', 0], ['floor', 'Этаж', 1], ['apt', 'Квартира', 1],
  ['height', 'Ограничение по высоте', 0], ['lift', 'Лифт', 1], ['resp', 'Ответственное лицо', 1], ['respPhone', 'Телефон ответственного', 1],
  ['district', 'Район', 0], ['parking', 'Паркинг', 1], ['pass', 'Пропуск', 1], ['dominfo', 'Дополнительная информация', 0],
];
var ERR = {
  bad_login: 'Логин: от 3 до 40 знаков, буквы, цифры, точка или дефис, без пробелов, хотя бы одна буква', login_taken: 'Такой логин уже занят, придумайте другой', no_login: 'Укажите логин',
  bad_manager: 'Этот менеджер больше не работает в приложении, выберите другого', already_approved: 'Заявка на ведение уже принята. Обновите страницу', reason_required: 'Напишите причину',
  bad_phone: 'Проверьте номер телефона', too_many_requests: 'Слишком много попыток. Попробуйте через 15 минут', invalid_code: 'Неверный или устаревший код',
  invalid_credentials: 'Неверный логин или пароль', locked: 'Слишком много неверных паролей. Вход на этот номер закрыт на 15 минут',
  phone_taken: 'Этот телефон уже указан у другого человека', no_phone: 'У человека не указан телефон',
  too_many_attempts: 'Слишком много попыток. Запросите новый код', blocked: 'Доступ закрыт', send_failed: 'Не удалось отправить код',
  forbidden: 'Нет прав на это действие', not_found: 'Не найдено', unauthorized: 'Войдите заново', comment_required: 'Нужен комментарий',
  invalid_transition: 'Сейчас это действие недоступно', unpriced_items: 'Не у всех позиций есть товар и цена', not_in_work: 'Заявка не в работе',
  no_items: 'В заявке нет товаров', not_matched: 'Сначала выберите товар', sku_not_found: 'Товар не найден', use_shipments: 'Отгрузка делается отдельной кнопкой', nothing_to_ship: 'Нечего отгружать',
  bad_items: 'Часть позиций уже отгружена', object_incomplete: 'Заполните обязательные поля объекта', bad_lift: 'Выберите лифт', object_required: 'Укажите объект',
  object_not_found: 'Объект не найден', already_assigned: 'Клиента уже взял другой менеджер', no_counterparty: 'У компании не выбран контрагент в МойСклад',
  item_not_in_catalog: 'Есть позиции без товара из МойСклад', moysklad_failed: 'МойСклад ответил ошибкой', moysklad_disabled: 'МойСклад не подключён',
  counterparty_not_found: 'Контрагент не найден', counterparty_taken: 'Этот контрагент уже связан с другой компанией', order_created: 'Заказ уже создан в МойСклад, меняйте там',
  empty: 'Пустое сообщение', bad_line: 'Строка без «;», нужно «менеджер;клиент»', bad_hints: 'Ошибка в списке',
};

// ---------- иконки: свой минималистичный набор (линии 1.8, цвет — текущий цвет текста) ----------
var ICONS = {
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  external: '<path d="M7 17L17 7M9 7h8v8"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  clip: '<path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.5 3.5 0 0 1 5 5l-8.6 8.6a2 2 0 0 1-2.8-2.8l7.9-7.9"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  send: '<path d="M5 12h13M13 6l6 6-6 6"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>',
  pause: '<path d="M9 5v14M15 5v14" stroke-width="3"/>',
  reply: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  checks: '<path d="M2 12.5l4.5 4.5L16 7.5"/><path d="M11.5 16.5l.5.5 9.5-9.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0M16 4.5a3.5 3.5 0 0 1 0 7M21 20a6 6 0 0 0-4-5.6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
};
function ic(name, cls) { return '<svg class="i' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>'; }

// ---------- состояние ----------
var S = { token: load('token'), me: null, cache: {}, notes: [], notesOpen: false, draft: null, catalogFor: null, chatTimer: null, msOn: null };

function load(k) { try { return localStorage.getItem('sk_' + k); } catch (e) { return null; } }
function store(k, v) { try { if (v === null) localStorage.removeItem('sk_' + k); else localStorage.setItem('sk_' + k, v); } catch (e) { /* приватный режим */ } }

// ---------- помощники ----------
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function $(id) { return document.getElementById(id); }
function money(n) { return n == null ? '-' : Number(n).toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + '\u00a0₽'; }
function qtyFmt(n) { return Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 3 }); }
function when(d) {
  if (!d) return '';
  var x = new Date(d), now = new Date();
  var t = x.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  return x.toDateString() === now.toDateString() ? t : x.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + ' ' + t;
}
function pill(st) { return '<span class="pill p-' + st + '">' + esc(ST[st] || st) + '</span>'; }
function addr(o) { if (!o) return ''; return [o.jk, o.street && (o.street + (o.house ? ', ' + o.house : '')), o.apt && ('кв. ' + o.apt)].filter(Boolean).join(' · '); }
var toastT;
function toast(msg, bad) { var t = $('toast'); t.textContent = msg; t.className = 'toast on' + (bad ? ' bad' : ''); clearTimeout(toastT); toastT = setTimeout(function () { t.className = 'toast'; }, 3500); }
function ask(title, o) {
  o = o || {};
  return new Promise(function (resolve) {
    var bg = document.createElement('div'); bg.className = 'modal-bg';
    bg.innerHTML = '<div class="modal" role="dialog" aria-modal="true"><h1 style="font-size:19px;margin:0 0 6px">' + esc(title) + '</h1>' + (o.text ? '<p class="s" style="margin:0 0 12px">' + esc(o.text) + '</p>' : '') +
      (o.input !== undefined ? '<textarea class="inp" id="askIn" rows="3" placeholder="' + esc(o.input) + '"></textarea>' : '') +
      '<div class="btns" style="justify-content:flex-end"><button class="btn" data-ask="no">' + esc(o.cancel || 'Отмена') + '</button><button class="btn ' + (o.danger ? 'bad' : 'pri') + '" data-ask="yes">' + esc(o.ok || 'OK') + '</button></div></div>';
    function done(v) { bg.remove(); document.removeEventListener('keydown', key); resolve(v); }
    function key(e) { if (e.key === 'Escape') done(o.input !== undefined ? null : false); }
    bg.addEventListener('click', function (e) {
      var b = e.target.closest('[data-ask]');
      if (e.target === bg || (b && b.getAttribute('data-ask') === 'no')) return done(o.input !== undefined ? null : false);
      if (b) { if (o.input === undefined) return done(true); var v = $('askIn').value.trim(); if (!v) return $('askIn').focus(); done(v); }
    });
    document.addEventListener('keydown', key);
    document.body.appendChild(bg);
    var f = $('askIn') || bg.querySelector('[data-ask=yes]'); if (f) f.focus();
  });
}
function changePass() {
  var bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = '<div class="modal"><h1 style="font-size:19px;margin:0 0 10px">Сменить пароль</h1>' +
    '<div class="f"><label>Текущий пароль</label><input id="cpOld" type="password" autocomplete="current-password"></div>' +
    '<div class="f"><label>Новый пароль</label><input id="cpNew" type="password" autocomplete="new-password"></div>' +
    '<div class="f"><label>Новый пароль ещё раз</label><input id="cpNew2" type="password" autocomplete="new-password"></div>' +
    '<div class="btns" style="justify-content:flex-end"><button class="btn" id="cpNo">Отмена</button><button class="btn pri" id="cpYes">Сохранить</button></div></div>';
  document.body.appendChild(bg); $('cpOld').focus();
  bg.addEventListener('click', function (e) {
    if (e.target === bg || e.target.id === 'cpNo') return bg.remove();
    if (e.target.id !== 'cpYes') return;
    var n = $('cpNew').value;
    if (n.length < 6) return toast('Пароль не короче 6 символов', true);
    if (n !== $('cpNew2').value) return toast('Пароли не совпадают', true);
    api('POST', '/me/password', { oldPassword: $('cpOld').value, newPassword: n }).then(function () { bg.remove(); toast('Пароль изменён. На других устройствах нужно войти заново'); }).catch(function (er) { fail(er.code === 'invalid_credentials' ? new Error('Текущий пароль неверный') : er); });
  });
}
// Код сброса пароля: менеджер сам отправляет его клиенту (WhatsApp, звонок), это бесплатно.
function resetCode(userId, name) {
  return ask('Выдать код сброса пароля?', { text: name + ' сможет задать новый пароль на экране «Забыли пароль?». Прежний код, если был, перестанет действовать', ok: 'Выдать код' }).then(function (yes) {
    if (!yes) return;
    return api('POST', '/users/' + userId + '/reset-code').then(function (x) {
      var code = x.code.slice(0, 3) + ' ' + x.code.slice(3);
      var text = 'Код для входа в приложение SpaceKit: ' + x.code + '. Откройте «Забыли пароль?», введите логин ' + x.login + ', код и новый пароль. Код действует сутки';
      var bg = document.createElement('div'); bg.className = 'modal-bg';
      bg.innerHTML = '<div class="modal"><h1 style="font-size:19px;margin:0 0 6px">Код для ' + esc(x.name) + '</h1><div class="code" style="margin:10px 0;font-weight:700">' + esc(code) + '</div>' +
        '<textarea class="inp" id="rcText" rows="3" readonly>' + esc(text) + '</textarea>' +
        '<div class="btns" style="justify-content:flex-end"><button class="btn" id="rcCopy">Скопировать текст</button><button class="btn pri" id="rcOk">Готово</button></div></div>';
      document.body.appendChild(bg);
      bg.addEventListener('click', function (e) {
        if (e.target === bg || e.target.id === 'rcOk') return bg.remove();
        if (e.target.id === 'rcCopy') {
          var t = $('rcText');
          (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast('Скопировано'); }).catch(function () { t.focus(); t.select(); toast('Выделил текст, скопируйте его'); });
        }
      });
    }).catch(fail);
  });
}
// Логин и пароль сотрудника: задаёт админ (водителю — логист) и сам передаёт человеку.
function credFields(login) {
  return '<div class="f"><label>Логин</label><input id="crLogin" autocomplete="off" autocapitalize="none" spellcheck="false" value="' + esc(login || '') + '"></div>' +
    '<div class="f"><label>Пароль</label><input id="crPass" autocomplete="off" autocapitalize="none" spellcheck="false" value="' + newPass() + '"></div>';
}
function newPass() { var a = 'abcdefghjkmnpqrstuvwxyz23456789', o = '', r = crypto.getRandomValues(new Uint32Array(8)); for (var i = 0; i < 8; i++) o += a[r[i] % a.length]; return o; }
// Готовый текст с доступом: скопировать и отправить человеку.
function credDone(name, login, pass) {
  var text = 'Доступ в приложение SpaceKit\n' + location.origin + '\nЛогин: ' + login + '\nПароль: ' + pass;
  var bg = modal('Доступ для ' + name, '<textarea class="inp" rows="4" readonly>' + esc(text) + '</textarea><div class="btns"><button class="btn sm" data-copy="1">Скопировать текст</button></div>', null);
  bg.querySelector('[data-copy]').addEventListener('click', function () {
    var t = bg.querySelector('textarea');
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast('Скопировано'); }).catch(function () { t.focus(); t.select(); toast('Выделил текст, скопируйте его'); });
  });
}
function staffAdd() {
  modal('Новый сотрудник', '<div class="f"><label>Должность</label><select id="saRole"><option value="manager">Менеджер</option><option value="admin">Админ</option><option value="picker">Кладовщик</option><option value="logist">Логист</option><option value="driver">Водитель</option></select></div>' +
    '<div class="f"><label>Имя и фамилия</label><input id="saName" autocomplete="off"></div>' + credFields() +
    '<div class="f"><label>Телефон</label><input id="saPhone" type="tel" placeholder="+7 999 123-45-67"></div>', 'Добавить', function () {
    var b = { role: $('saRole').value, name: $('saName').value.trim(), login: $('crLogin').value.trim(), password: $('crPass').value };
    if ($('saPhone').value.trim()) b.phone = $('saPhone').value.trim();
    if (!b.name || !b.login) { toast('Заполните имя и логин', true); return false; }
    if (b.role === 'driver' && !b.phone) { toast('Водителю нужен телефон: его увидят заказчики', true); return false; }
    return api('POST', '/staff', b).then(function () { viewCompanies(); credDone(b.name, b.login.toLowerCase(), b.password); }, function (e) { fail(e); return false; });
  });
}
function staffCred(u) {
  modal('Логин и пароль: ' + u.name, credFields(u.login), 'Сохранить', function () {
    var b = { login: $('crLogin').value.trim(), password: $('crPass').value };
    if (!b.login) { toast('Укажите логин', true); return false; }
    return api('PATCH', '/staff/' + u.id, b).then(function () { viewCompanies(); credDone(u.name, b.login.toLowerCase(), b.password); }, function (e) { fail(e); return false; });
  });
}
// Клиенты менеджера: выбрать менеджера и вставить его клиентов по одному в строке.
// Строки вида «Менеджер;клиент» тоже понимаем — так можно вставить весь список сразу.
function hintsLoad() {
  var mgrs = S.managers || [];
  var bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = '<div class="modal" style="max-width:520px"><h1 style="font-size:19px;margin:0 0 6px">Клиенты менеджера</h1>' +
    '<div class="f"><label>Менеджер</label><select id="hlMgr">' + mgrs.map(function (m) { return '<option value="' + esc(m.name) + '">' + esc(m.name) + '</option>'; }).join('') + '</select></div>' +
    '<div class="f"><label>Клиенты, по одному в строке</label><textarea id="hlText" class="inp" rows="8" placeholder="Например:&#10;Профит рум&#10;Гамота&#10;Кильганов"></textarea></div>' +
    '<div class="btns" style="justify-content:flex-end"><button class="btn" id="hlNo">Отмена</button><button class="btn pri" id="hlYes">Сохранить</button></div></div>';
  document.body.appendChild(bg); $('hlText').focus();
  bg.addEventListener('click', function (e) {
    if (e.target === bg || e.target.id === 'hlNo') return bg.remove();
    if (e.target.id !== 'hlYes') return;
    var mgr = $('hlMgr').value, names = mgrs.map(function (m) { return m.name.toLowerCase(); });
    var lines = $('hlText').value.split(/\n+/).map(function (l) { return l.trim(); }).filter(function (l) { return l && l.charAt(0) !== '#'; }).map(function (l) {
      var i = l.search(/[;\t]/);
      if (i > 0 && names.indexOf(l.slice(0, i).trim().toLowerCase()) >= 0) return l.slice(0, i).trim() + ';' + l.slice(i + 1).trim();
      return mgr + ';' + l;
    });
    if (!lines.length) return toast('Впишите хотя бы одного клиента: серый текст в поле только пример', true);
    api('POST', '/hints', { text: lines.join('\n') }).then(function (r) {
      bg.remove();
      var msg = 'Сохранено клиентов: ' + r.saved + '. Сразу закреплено за менеджерами: ' + r.assigned.length + '.';
      if (r.suggestions.length) msg += ' Похожие названия для проверки: ' + r.suggestions.slice(0, 6).map(function (x) { return '«' + x.name + '» ← ' + x.hint + ' (' + x.managerName + ')'; }).join('; ') + '.';
      return ask('Готово', { text: msg, ok: 'Хорошо', cancel: 'Закрыть' }).then(function () { viewCompanies(); });
    }).catch(function (er) { fail(er.data && er.data.message ? new Error(er.data.message) : er); });
  });
}
function coPeople(companyId) {
  var box = $('people' + companyId); if (!box) return;
  if (box.innerHTML) { box.innerHTML = ''; return; }
  api('GET', '/companies/' + companyId + '/users').then(function (l) {
    box.innerHTML = '<div class="ms" style="margin-top:8px">' + (l.length ? l.map(function (u) {
      return '<div class="row" style="padding:4px 0"><span class="sp">' + esc(u.name) + ' <span class="xs">' + (POSITIONS[u.position] ? POSITIONS[u.position] + ' · ' : '') + (u.login ? 'логин ' + esc(u.login) + ' · ' : '') + esc(u.phone || 'без телефона') + (u.status === 'pending' ? ' · ждёт подтверждения' : '') + '</span></span><button class="btn sm" data-act="resetCode" data-id="' + u.id + '" data-name="' + esc(u.name) + '">' + ic('key') + 'Код сброса пароля</button></div>';
    }).join('') : '<div class="xs">Пока никто не зарегистрирован</div>') + '</div>';
  }).catch(fail);
}
// ---------- push-уведомления на это устройство ----------
function isIOS() { return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function isStandalone() { return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
function pushSupported() { return !window.SK_DEMO && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
function b64ToBytes(b64) { var p = '='.repeat((4 - b64.length % 4) % 4), raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out; }
function pushSub() { return navigator.serviceWorker.ready.then(function (r) { return r.pushManager.getSubscription(); }); }
// Состояние для настроек: 'on', 'off', 'denied', 'ios-home' (на iPhone нужно сначала добавить на экран «Домой»), 'unsupported'.
function pushState() {
  if (isIOS() && !isStandalone() && !window.SK_DEMO) return Promise.resolve('ios-home');
  if (!pushSupported()) return Promise.resolve('unsupported');
  if (Notification.permission === 'denied') return Promise.resolve('denied');
  return pushSub().then(function (s) { return s && Notification.permission === 'granted' ? 'on' : 'off'; }).catch(function () { return 'off'; });
}
function enablePush() {
  return Notification.requestPermission().then(function (perm) {
    if (perm !== 'granted') throw new Error('Уведомления запрещены в браузере. Разрешите их в настройках сайта');
    return Promise.all([navigator.serviceWorker.ready, api('GET', '/push/key')]);
  }).then(function (x) {
    return x[0].pushManager.getSubscription().then(function (old) { return old || x[0].pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(x[1].publicKey) }); });
  }).then(function (sub) {
    var j = sub.toJSON();
    return api('POST', '/push/subscribe', { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } });
  }).catch(function (e) {
    // Ошибки браузера приходят по-английски — переводим в понятное.
    if (e && (e.name === 'NotAllowedError' || /permission|denied/i.test(e.message || ''))) throw new Error('Браузер не дал включить уведомления. Проверьте, что они разрешены для этого сайта, и попробуйте ещё раз');
    if (e && (e.name === 'AbortError' || /push service|registration/i.test(e.message || ''))) throw new Error('Не удалось связаться со службой уведомлений браузера. Попробуйте ещё раз чуть позже');
    throw e;
  });
}
function disablePush() {
  return pushSub().then(function (sub) {
    if (!sub) return;
    var ep = sub.endpoint;
    return sub.unsubscribe().catch(function () {}).then(function () { return S.token ? api('POST', '/push/unsubscribe', { endpoint: ep }).catch(function () {}) : null; });
  });
}
function pushBlock(state) {
  var t = {
    on: ['Уведомления включены', 'Новые заявки, сообщения и смена статуса придут, даже когда приложение закрыто', '<button class="btn sm" data-act="pushOff">Выключить</button>'],
    off: ['Уведомления на этом устройстве', 'Новые заявки, сообщения и смена статуса сразу на телефон или компьютер, даже когда приложение закрыто', '<button class="btn sm pri" data-act="pushOn">' + ic('bell') + 'Включить</button>'],
    denied: ['Уведомления запрещены', 'Браузер запретил уведомления для этого сайта. Разрешите их в настройках сайта (значок замка в адресной строке), затем обновите страницу', ''],
    'ios-home': ['Уведомления на iPhone', 'Apple присылает уведомления только приложениям на экране «Домой». Нажмите «Поделиться» внизу Safari → «На экран „Домой“», откройте приложение с иконки и включите уведомления здесь', ''],
    unsupported: ['Уведомления недоступны', window.SK_DEMO ? 'В демо уведомления не работают. В приложении включаются здесь одной кнопкой' : 'Этот браузер не поддерживает уведомления. Откройте приложение в Chrome или Safari', ''],
  }[state];
  return '<div class="ms" style="margin-top:14px"><div class="row" style="align-items:flex-start;gap:10px">' + ic('bell') + '<div class="sp"><div class="b">' + t[0] + '</div><div class="xs">' + t[1] + '</div>' + (t[2] ? '<div class="btns" style="margin-top:8px">' + t[2] + '</div>' : '') + '</div></div></div>';
}
function isStaff() { return S.me && (S.me.role === 'manager' || S.me.role === 'admin'); }

// ---------- API ----------
// Кнопка, которую только что нажали: пока её запрос идёт, на ней крутится индикатор и повторно её не нажать.
var lastBtn = null;
function busyBtn(p) {
  var b = lastBtn && Date.now() - lastBtn.at < 400 && document.body.contains(lastBtn.el) ? lastBtn.el : null;
  lastBtn = null;
  if (!b) return p;
  b.classList.add('busy'); b.disabled = true;
  var done = function () { b.classList.remove('busy'); b.disabled = false; };
  p.then(done, done);
  return p;
}
// Любой запрос к серверу: если ответа нет 25 секунд (плохая связь), говорим об этом, а не висим молча.
function net(url, opt, ms) {
  var ctl = window.AbortController ? new AbortController() : null, tm;
  if (ctl) { opt.signal = ctl.signal; tm = setTimeout(function () { ctl.abort(); }, ms || 25000); }
  return busyBtn(fetch(url, opt).then(function (r) { clearTimeout(tm); return r; }, function (e) {
    clearTimeout(tm);
    throw new Error(e && e.name === 'AbortError' ? 'Сервер не ответил. Проверьте интернет и попробуйте ещё раз' : 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз');
  }));
}
function api(method, url, body, ms) {
  var h = { };
  if (S.token) h.Authorization = 'Bearer ' + S.token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  return net(url, { method: method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }, ms).then(function (r) {
    if (r.status === 204) return null;
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (r.status === 401 && url.indexOf('/auth/') !== 0) { logoutLocal(); throw new Error(ERR.unauthorized); }
      if (!r.ok) {
        var e = new Error((ERR[j.error] || j.message || 'Ошибка ' + r.status) + (j.error === 'moysklad_failed' && j.message ? ': ' + j.message : '') + (j.error === 'object_incomplete' && j.fields ? ' (' + j.fields.map(fieldName).join(', ') + ')' : ''));
        e.code = j.error; e.data = j; e.status = r.status; throw e;
      }
      return j;
    });
  });
}
function fieldName(k) { for (var i = 0; i < OBJ_F.length; i++) if (OBJ_F[i][0] === k) return OBJ_F[i][1]; return k; }
function fail(e) { toast(e.message || String(e), true); }

// ---------- навигация ----------
function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }
window.addEventListener('hashchange', route);
new MutationObserver(function () {
  var f = $('app').firstElementChild;
  if (!S.anim || !f || f.classList.contains('loading')) return;
  S.anim = false; f.classList.add('view');
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}).observe(document.getElementById('app'), { childList: true });

function route() {
  stopChat();
  S.anim = true;
  if (!S.token) return viewLogin();
  if (!S.me) return boot();
  renderTop();
  var h = location.hash.replace(/^#/, '') || '/';
  var m;
  if (S.me.status !== 'approved') return viewPending();
  if (window.CRM && CRM.route(h)) return;
  if (window.LG && LG.route(h)) return;
  if ((m = h.match(/^\/r\/(\d+)$/))) return viewRequest(Number(m[1]));
  if (h === '/new' && S.me.role === 'customer') return viewNew();
  if (h === '/companies' && isStaff()) return viewCompanies();
  if (h === '/settings') return viewSettings();
  return viewList();
}

function boot() {
  api('GET', '/me').then(function (me) { S.me = me; route(); pollNotes(); }).catch(function (e) { if (S.token) fail(e); else route(); });
}
function logoutLocal() { S.token = null; S.me = null; store('token', null); renderTop(); }
function logout() { (pushSupported() ? disablePush().catch(function () {}) : Promise.resolve()).then(function () { return api('POST', '/auth/logout'); }).catch(function () {}).then(function () { logoutLocal(); go('#/'); }); }

// ---------- верхняя панель ----------
function renderTop() {
  var me = S.me, h = me ? '<div class="logo" data-go="#/"><img src="/logo.png" alt="spacekit"></div>' : '';
  if (me && me.status === 'approved') {
    var cur = location.hash || '#/';
    if (me.role === 'logist' && cur === '#/') cur = '#/log';
    if (cur.indexOf('#/r/') === 0) cur = me.role === 'logist' ? '#/log' : '#/';
    var nav = me.role === 'driver' || me.role === 'logist' ? [] : [['#/', me.role === 'picker' ? 'Сборка' : 'Заявки']];
    if (me.role === 'customer') nav.push(['#/new', 'Новая заявка']);
    if (isStaff()) nav.push(['#/companies', 'Клиенты']);
    if (window.CRM) nav = nav.concat(CRM.nav(me));
    if (window.LG) nav = nav.concat(LG.nav(me));
    h += '<div class="nav">' + nav.map(function (n) { return '<button data-go="' + n[0] + '" class="' + (cur === n[0] || (n[0] !== '#/' && cur.indexOf(n[0] + '/') === 0) ? 'on' : '') + '">' + n[1] + '</button>'; }).join('') + '</div>';
  }
  if (me) {
    var unread = S.notes.filter(function (n) { return !n.read; }).length;
    h += '<div class="who"><span class="nm">' + esc(me.name) + ' · ' + esc(ROLE[me.role] || me.role) + '</span>' +
      '<div class="bw"><button class="ib" data-act="notes" title="Уведомления" aria-label="Уведомления">' + ic('bell') + (unread ? '<span class="n2">' + unread + '</span>' : '') + '</button>' + (S.notesOpen ? notesHtml() : '') + '</div>' +
      (me.status !== 'approved' ? '' : '<button class="ib" data-go="#/settings" title="Настройки" aria-label="Настройки">' + ic('settings') + '</button>') + '</div>';
  }
  $('top').innerHTML = h;
  document.querySelector('.top').style.display = me ? '' : 'none';
}
function notesHtml() {
  var l = S.notes.slice(0, 50);
  return '<div class="card notes">' + (l.length ? '<div class="row" style="padding:8px 12px;border-bottom:1px solid var(--line)"><b class="sp">Уведомления</b><button class="btn sm" data-act="readAll">Прочитать все</button></div>' +
    l.map(function (n) { return '<div class="nt' + (n.read ? ' rd' : '') + '" data-act="openNote" data-id="' + n.id + '" data-req="' + (n.requestId || '') + '"><div class="dot"></div><div class="sp">' + esc(n.text) + '<div class="xs">' + when(n.createdAt) + '</div></div></div>'; }).join('')
    : '<div class="empty">Уведомлений нет</div>') + '</div>';
}
var notesTimer;
function pollNotes() {
  clearTimeout(notesTimer);
  if (!S.token) return;
  api('GET', '/notifications').then(function (l) {
    var before = S.notes.filter(function (n) { return !n.read; }).length;
    S.notes = l; renderTop();
    var after = l.filter(function (n) { return !n.read; }).length;
    if (after > before && before >= 0 && S._notesLoaded) toast(l[0].text);
    S._notesLoaded = true;
    refreshList();
  }).catch(function () {}).then(function () { notesTimer = setTimeout(pollNotes, 20000); });
}

// ---------- вход ----------
// Вход по логину и паролю. Экраны: вход, регистрация, сброс пароля по коду от менеджера.
function viewLogin(step, info) {
  renderTop();
  clearTimeout(pendT);
  step = step || 'login'; info = info || {};
  var loginField = '<div class="f"><label>Логин</label><input id="login" autocomplete="username" autocapitalize="none" spellcheck="false" value="' + esc(info.login || (S.login && S.login.login) || '') + '"></div>';
  var h = '<div class="wrap"><img class="login-logo" src="/logo.png" alt="spacekit, комплектация пространств"><div class="card">';
  if (step === 'login') {
    h += '<h1 style="margin-top:0">Вход</h1>' + loginField +
      '<div class="f"><label>Пароль</label><input id="pass" type="password" autocomplete="current-password"></div>' +
      '<button class="btn pri full" data-act="doLogin">Войти</button>' +
      '<div class="btns" style="justify-content:space-between"><button class="btn sm" data-act="toRegister">Регистрация</button><button class="btn sm" data-act="toReset">Забыли пароль?</button></div>';
    // Демо-страница: вход за любую роль одной кнопкой.
    if (window.SK_DEMO) h += '<div class="note" style="margin:14px 0 0"><b>Демо, данные тестовые</b><div class="btns" style="margin-top:10px">' + window.SK_DEMO.roles.map(function (r) { return '<button class="btn sm" data-act="demoLogin" data-login="' + r[1] + '">' + esc(r[0]) + '</button>'; }).join('') + '</div></div>';
  } else if (step === 'register') {
    h += '<h1 style="margin-top:0">Регистрация</h1>' + loginField +
      '<div class="f"><label>Пароль</label><input id="pass" type="password" autocomplete="new-password"></div>' +
      '<div class="f"><label>Пароль ещё раз</label><input id="pass2" type="password" autocomplete="new-password"></div>' +
      '<button class="btn pri full" data-act="doRegister">Зарегистрироваться</button><div class="btns"><button class="btn sm" data-act="toLogin">' + ic('back') + 'У меня уже есть пароль</button></div>';
  } else {
    h += '<h1 style="margin-top:0">Новый пароль</h1>' + loginField +
      '<div class="f"><label>Код от менеджера</label><input id="rcode" class="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="······"></div>' +
      '<div class="f"><label>Новый пароль</label><input id="pass" type="password" autocomplete="new-password"></div>' +
      '<div class="f"><label>Новый пароль ещё раз</label><input id="pass2" type="password" autocomplete="new-password"></div>' +
      '<button class="btn pri full" data-act="doReset">Сохранить и войти</button><div class="btns"><button class="btn sm" data-act="toLogin">' + ic('back') + 'Ко входу</button></div>';
  }
  $('app').innerHTML = h + '</div></div>';
  S.login = { step: step, login: info.login || (S.login && S.login.login) || '' };
  var f = $('login'); if (f && f.value) f = $(step === 'reset' ? 'rcode' : 'pass') || f;
  if (f) f.focus();
}
function loggedIn(r) { S.joinEdit = false; $('toast').className = 'toast'; S.token = r.token; store('token', r.token); S.me = null; S.notes = []; S.notesOpen = false; S._notesLoaded = false; S.listTab = null; S.managers = null; S.staff = null; go('#/'); boot(); }
function loginVal() { var p = $('login').value.trim(); S.login.login = p; return p; }
function samePass() { if ($('pass').value.length < 6) { toast('Пароль не короче 6 символов', true); return false; } if ($('pass').value !== $('pass2').value) { toast('Пароли не совпадают', true); return false; } return true; }
function doLogin() { api('POST', '/auth/login', { login: loginVal(), password: $('pass').value }).then(loggedIn).catch(fail); }
function doRegister() {
  var b = { login: loginVal(), password: $('pass').value };
  if (!b.login) return toast('Придумайте логин', true);
  if (!samePass()) return;
  api('POST', '/auth/register', b).then(loggedIn).catch(fail);
}
function doReset() {
  var code = $('rcode').value.replace(/\D/g, '');
  if (code.length !== 6) return toast('Код из 6 цифр', true);
  if (!samePass()) return;
  api('POST', '/auth/reset', { login: loginVal(), code: code, password: $('pass').value }).then(function (r) { toast('Пароль сохранён'); loggedIn(r); }).catch(fail);
}

// Пока менеджер не принял: заявка на ведение, ожидание ответа или отказ с выбором другого менеджера.
var pendT;
function viewPending() {
  clearTimeout(pendT);
  var a = S.me.application || { state: 'none' };
  if (a.state === 'sent' && !S.joinEdit) {
    $('app').innerHTML = '<div class="wrap"><h1>Ждём ответа менеджера</h1><div class="card"><table class="lt still"><tbody><tr><td class="s">Компания</td><td><b>' + esc(a.company) + '</b></td></tr><tr><td class="s">Менеджер</td><td><b>' + esc(a.managerName || 'ответит первый свободный') + '</b></td></tr><tr><td class="s">Телефон</td><td>' + esc(a.phone || '') + '</td></tr></tbody></table>' +
      '<div class="btns"><button class="btn" data-act="joinEdit">Изменить заявку</button><button class="btn" data-act="logout">Выйти</button></div></div></div>';
    pendT = setTimeout(pendingPoll, 8000);
    return;
  }
  api('GET', '/managers').then(function (l) {
    var pick = a.state === 'sent' ? (a.managerId || 0) : null;
    $('app').innerHTML = '<div class="wrap"><h1>Заявка на ведение</h1>' + (a.state === 'declined' ? '<div class="note bad"><b>' + esc(a.declinedBy) + ' не сможет вести вашу компанию.</b> ' + esc(a.reason || '') + '. Выберите другого менеджера</div>' : '') +
      '<div class="card"><h2 style="margin-top:0">Кто будет вас вести</h2><div class="mgrs" role="radiogroup" aria-label="Менеджер">' + l.map(function (m) { return mgrOpt(m.id, m.name, pick); }).join('') + mgrOpt(0, 'Не знаю, кто мой менеджер', pick) + '</div>' +
      '<h2>О вас</h2><div class="f"><label>Имя и фамилия <i>*</i></label><input id="jName" autocomplete="name" value="' + esc(a.name || '') + '"></div>' +
      '<div class="f"><label>Компания <i>*</i></label><input id="jCompany" autocomplete="organization" value="' + esc(a.company || '') + '"></div>' +
      '<div class="f"><label>Телефон <i>*</i></label><input id="jPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+7 999 123-45-67" value="' + esc(a.phone || '') + '"></div>' +
      '<div class="f"><label>Ваша должность <i>*</i></label><select id="jPos">' + Object.keys(POSITIONS).map(function (k) { return '<option value="' + k + '"' + (k === a.position ? ' selected' : '') + '>' + POSITIONS[k] + '</option>'; }).join('') + '</select></div>' +
      '<button class="btn pri full" data-act="joinSend">Отправить заявку</button><div class="btns">' + (a.state === 'sent' ? '<button class="btn sm" data-act="joinBack">' + ic('back') + 'Не менять</button>' : '') + '<button class="btn sm" data-act="logout">Выйти</button></div></div></div>';
  }).catch(fail);
}
function mgrOpt(id, name, pick) { return '<label class="mgr"><input type="radio" name="jMgr" value="' + id + '"' + (pick === id ? ' checked' : '') + '><span>' + esc(name) + '</span></label>'; }
// Ответил ли менеджер: проверяем сами, чтобы человеку не обновлять страницу.
function pendingPoll() {
  if (!S.token || !S.me || S.me.status === 'approved') return;
  api('GET', '/me').then(function (me) {
    var was = JSON.stringify(S.me.application) + S.me.status; S.me = me;
    if (me.status === 'approved') { toast('Менеджер принял заявку. Можно заказывать'); S.joinEdit = false; go('#/new'); }
    else if (!S.joinEdit && JSON.stringify(me.application) + me.status !== was) viewPending();
    else pendT = setTimeout(pendingPoll, 8000);
  }).catch(function () { pendT = setTimeout(pendingPoll, 8000); });
}
function joinSend() {
  var m = document.querySelector('[name=jMgr]:checked');
  if (!m) return toast('Выберите менеджера', true);
  var b = { managerId: Number(m.value) || null, name: $('jName').value.trim(), company: $('jCompany').value.trim(), phone: $('jPhone').value.trim(), position: $('jPos').value };
  if (!b.name || !b.company || !b.phone) return toast('Заполните имя, компанию и телефон', true);
  api('POST', '/me/application', b).then(function (a) { S.me.application = a; S.me.name = b.name; S.joinEdit = false; renderTop(); viewPending(); window.scrollTo(0, 0); }).catch(fail);
}
function changeLogin() {
  modal('Логин для входа', '<div class="f"><label>Логин</label><input id="myLogin" autocomplete="username" autocapitalize="none" spellcheck="false" value="' + esc(S.me.login || '') + '"></div>', 'Сохранить', function () {
    return api('POST', '/me/login', { login: $('myLogin').value }).then(function (x) { S.me.login = x.login; toast('Логин сохранён: ' + x.login); viewSettings(); }, function (e) { fail(e); return false; });
  });
}

function fillPushBox() { var b = $('pushBox'); if (b) pushState().then(function (st) { var b2 = $('pushBox'); if (b2) b2.innerHTML = pushBlock(st); }); }
function viewSettings() {
  $('app').innerHTML = '<div class="wrap"><h1>Настройки</h1><div class="card"><div class="b">' + esc(S.me.name) + '</div><div class="s">' + esc(ROLE[S.me.role]) + '</div><div class="s" style="margin-top:6px">Логин: <b>' + esc(S.me.login || 'не задан, вход по телефону ' + (S.me.phone || '')) + '</b></div><div id="pushBox"></div>' +
    (S.me.role === 'customer' && S.me.smsAvailable ? '<label class="chk' + (S.me.smsEnabled ? ' on' : '') + '" data-act="toggleSms" style="margin-top:12px"><div class="box">' + (S.me.smsEnabled ? ic('check') : '') + '</div><div>SMS о заявках</div></label>' : '') +
    '<div class="btns">' + (window.SK_DEMO ? '' : '<a class="btn" href="' + CRM.guideUrl() + '" target="_blank" rel="noopener">Инструкция</a>') + '<button class="btn" data-act="changePass">' + ic('key') + 'Сменить пароль</button><button class="btn" data-act="changeLogin">' + (S.me.login ? 'Сменить логин' : 'Задать логин') + '</button><button class="btn bad" data-act="logout">' + ic('logout') + 'Выйти</button></div></div><div id="buySet"></div></div>';
  fillPushBox();
  if (window.CRM && S.me.role === 'admin') CRM.loadBuySettings();
}

// ---------- список заявок ----------
var LIST_ST = [['active', 'Создано', ['new', 'work', 'confirm']], ['new', 'Новые', ['new']], ['work', 'В обработке', ['work']], ['confirm', 'На подтверждении', ['confirm']], ['floor', 'Сборка', ['assembly', 'partial']], ['done', 'Закрытые', ['shipped', 'cancelled']], ['all', 'Все', null]];
var LIST_COLS = [['id', '№'], ['name', 'Клиент и объект'], ['status', 'Статус'], ['want', 'Доставка'], ['itemsCount', 'Позиций', 1], ['total', 'Сумма', 1], ['managerName', 'Менеджер'], ['updatedAt', 'Изменена', 1]];
var ST_ORDER = ['new', 'work', 'confirm', 'assembly', 'partial', 'shipped', 'cancelled'];
function viewList() {
  $('app').innerHTML = '<div class="wrap wide loading"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
  api('GET', '/requests').then(function (rows) {
    var role = S.me.role;
    S.rows = rows; S.rowsSig = JSON.stringify(rows);
    $('app').innerHTML = '<div class="wrap wide"><div class="row lhead"><h1>' + (role === 'picker' ? 'Сборка и отгрузка' : 'Заявки') + '</h1><span class="sp"></span>' +
      '<input class="inp find" id="listQ" type="search" placeholder="Поиск: №, ' + (role === 'customer' ? 'адрес' : 'клиент, адрес') + '" autocomplete="off" value="' + esc(S.listQ || '') + '">' +
      (role === 'customer' ? '<button class="btn pri" data-go="#/new">' + ic('plus') + 'Новая заявка</button>' : '') + '</div><div id="listBody"></div></div>';
    fillList();
    pushNudge();
  }).catch(fail);
}
function wantCell(r) {
  if (!r.wantDate) return '';
  var late = r.wantDate < new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10) && r.status !== 'shipped' && r.status !== 'cancelled';
  return '<span' + (late ? ' class="tag bad" title="Дата уже прошла"' : '') + '>' + dmShort(r.wantDate) + '</span>' + (r.wantWindow && r.wantWindow !== 'в течение дня' ? ' <span class="xs">' + esc(r.wantWindow) + '</span>' : '');
}
function fillList() {
  var box = $('listBody'), role = S.me.role, rows = S.rows || []; if (!box) return;
  var simple = role === 'customer' || role === 'picker', q = (S.listQ || '').trim().toLowerCase().replace(/ё/g, 'е');
  var groups = simple ? [LIST_ST[6]] : LIST_ST, tab = S.listTab || (simple ? 'all' : 'active');
  var g = groups.filter(function (x) { return x[0] === tab; })[0] || groups[0];
  // Поиск идёт по всем заявкам, а не только по открытой вкладке.
  var words = q.split(/\s+/).filter(Boolean);
  var list = rows.filter(function (r) {
    if (!q) return !g[2] || g[2].indexOf(r.status) >= 0;
    var t = ('№' + r.id + ' ' + (role === 'customer' ? '' : r.companyName) + ' ' + (r.address || '') + ' ' + (r.managerName || '')).toLowerCase().replace(/ё/g, 'е');
    return words.every(function (w) { return t.indexOf(w) >= 0; });
  });
  var srt = S.listSort;
  if (srt) {
    var val = function (r) { return srt.k === 'name' ? (role === 'customer' ? r.address || '' : r.companyName) : srt.k === 'want' ? r.wantDate || '' : srt.k === 'status' ? ST_ORDER.indexOf(r.status) : r[srt.k]; };
    list = list.slice().sort(function (x, y) {
      var p = val(x), n = val(y), pe = p == null || p === '', ne = n == null || n === '';
      if (pe || ne) return pe === ne ? 0 : pe ? 1 : -1; // пустые всегда внизу
      return (typeof p === 'string' ? p.localeCompare(n, 'ru') : p - n) * srt.d;
    });
  }
  var sums = rows.some(function (r) { return r.total != null; });
  var cols = LIST_COLS.filter(function (c) { return c[0] === 'managerName' ? !simple && role === 'admin' : c[0] === 'total' ? sums : true; });
  var h = groups.length > 1 ? '<div class="tabs">' + groups.map(function (x) { var c = rows.filter(function (r) { return !x[2] || x[2].indexOf(r.status) >= 0; }).length; return '<button data-act="listTab" data-tab="' + x[0] + '" class="' + (!q && x[0] === g[0] ? 'on' : '') + '">' + x[1] + ' <span class="xs">' + c + '</span></button>'; }).join('') + '</div>' : '';
  if (q) h += '<div class="s" style="margin:0 0 8px">Найдено по всем заявкам: ' + list.length + '</div>';
  if (!list.length) h += '<div class="empty">' + (q ? 'Ничего не нашлось' : role === 'customer' ? 'Заявок пока нет' : 'Здесь пусто') + '</div>';
  else h += '<div class="card lt-card"><table class="lt"><thead><tr>' + cols.map(function (c) {
    var on = srt && srt.k === c[0];
    return '<th class="' + (c[2] ? 'num ' : '') + 'c-' + c[0] + '"><button data-act="listSort" data-k="' + c[0] + '" title="Сортировать"' + (on ? ' class="on"' : '') + '>' + (c[0] === 'name' && role === 'customer' ? 'Объект' : c[1]) + (on ? (srt.d > 0 ? ' ↑' : ' ↓') : '') + '</button></th>';
  }).join('') + '</tr></thead><tbody>' + list.map(function (r) {
    var cell = {
      id: '<a href="#/r/' + r.id + '"><b>№' + r.id + '</b></a>' + (r.unread ? ' <span class="nb" title="Новые сообщения">' + r.unread + '</span>' : ''),
      name: (role === 'customer' ? '' : '<div>' + esc(r.companyName) + (role === 'manager' && r.managerId === null ? ' <span class="tag warn">клиент не распределён</span>' : '') + '</div>') + '<div class="' + (role === 'customer' ? '' : 'xs') + '">' + esc(r.address || 'адрес не указан') + '</div>',
      status: pill(r.status), want: wantCell(r), itemsCount: r.itemsCount + '<span class="mob"> поз.</span>', total: r.total == null ? '' : money(r.total),
      managerName: r.managerName ? esc(r.managerName) : '<span class="tag warn">никто не ведёт</span>', updatedAt: '<span class="xs">' + when(r.updatedAt) + '</span>',
    };
    return '<tr data-go="#/r/' + r.id + '">' + cols.map(function (c) { return '<td class="' + (c[2] ? 'num ' : '') + 'c-' + c[0] + '">' + cell[c[0]] + '</td>'; }).join('') + '</tr>';
  }).join('') + '</tbody></table></div>';
  box.innerHTML = h;
}
// Список сам подхватывает новые заявки и сообщения (вместе с опросом уведомлений), страницу обновлять не нужно.
function refreshList() {
  if (!$('listBody') || document.hidden) return;
  api('GET', '/requests').then(function (rows) {
    var sig = JSON.stringify(rows); if (sig === S.rowsSig || !$('listBody')) return;
    S.rows = rows; S.rowsSig = sig; fillList();
  }).catch(function () {});
}
// Один раз предлагаем включить уведомления (сам запрос разрешения — только по кнопке).
function pushNudge() {
  var later; try { later = localStorage.getItem('sk_push_later'); } catch (e) { later = '1'; }
  if (later || !pushSupported() || Notification.permission === 'denied') return;
  pushSub().then(function (sub) {
    var w = document.querySelector('#app .wrap'); if (sub || !w || $('pushNudge')) return;
    var d = document.createElement('div'); d.id = 'pushNudge'; d.className = 'note row'; d.style.flexWrap = 'wrap';
    d.innerHTML = ic('bell') + '<span class="sp">' + 'Уведомления на этом устройстве' + '</span><button class="btn sm pri" data-act="pushOn">Включить</button><button class="btn sm" data-act="pushLater">Не сейчас</button>';
    w.insertBefore(d, w.children[1] || null);
  }).catch(function () {});
}

// ---------- новая заявка (заказчик) ----------
// В списках выбора нет «не выбрано»: сразу стоит первое допустимое значение.
var OBJ_SELECT = { lift: LIFT, parking: ['есть', 'нет'], pass: ['не нужен', 'нужен'] };
// Желаемая доставка по умолчанию — завтра (с субботы и воскресенья — понедельник).
function nextWorkDay() { var d = new Date(Date.now() + 3 * 3600000 + 86400000); while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d = new Date(d.getTime() + 86400000); return d.toISOString().slice(0, 10); }
function dmShort(d) { return d ? d.slice(8, 10) + '.' + d.slice(5, 7) : ''; }
function newDraft() { return { objectId: null, obj: { lift: LIFT[0], parking: OBJ_SELECT.parking[0], pass: OBJ_SELECT.pass[0] }, items: [], files: [], links: [], passName: '', passPlate: '', wantDate: nextWorkDay(), wantWindow: WINDOWS[0] }; }
// Нужен пропуск — раскрываем ФИО и номер авто (и для нового объекта, и для выбранного из прошлых).
function passNeeded(d) {
  if (d.objectId === null) return d.obj.pass === 'нужен';
  var o = (S.objects || []).filter(function (x) { return x.id === d.objectId; })[0]; return !!o && o.pass === 'нужен';
}
function passFields(d) {
  return passNeeded(d) ? '<div class="grid unfold"><div class="f"><label>ФИО для пропуска</label><input data-pass="passName" autocomplete="off" value="' + esc(d.passName || '') + '"></div>' +
    '<div class="f"><label>Номер авто</label><input data-pass="passPlate" autocomplete="off" autocapitalize="characters" placeholder="А123ВС 77" value="' + esc(d.passPlate || '') + '"></div></div>' : '';
}
function wantFields(date, win, attr) {
  return '<div class="f"><label>Дата</label><input type="date" ' + attr + '="date" min="' + new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10) + '" value="' + esc(date || '') + '"></div>' +
    '<div class="f"><label>Время</label><select ' + attr + '="window">' + WINDOWS.map(function (w) { return '<option' + (win === w ? ' selected' : '') + '>' + w + '</option>'; }).join('') + '</select></div>';
}
function viewNew() {
  if (!S.draft) S.draft = newDraft();
  api('GET', '/objects').then(function (objs) { S.objects = objs; renderNew(); }).catch(fail);
}
function renderNew() {
  var d = S.draft, objs = S.objects || [];
  var h = '<div class="wrap mid"><h1>Новая заявка</h1><div class="two new2"><div>';
  h += '<h2>Товары</h2><div class="card paste"><div class="pick"><div class="row"><input class="inp sp" id="custCat" placeholder="Товар, список, смета, фото или ссылка" autocomplete="off" enterkeyhint="search">' +
    '<button class="cb" data-act="pickSheet" title="Смета, фото, файл" aria-label="Загрузить смету, фото или файл">' + ic('clip') + '</button></div><div id="ddCust"></div></div></div>';
  // Расшифрованное и то, что уйдёт на согласование в переписку, — двумя списками.
  var row = function (x) {
    var it = x[0], i = x[1];
    return '<div class="pos di' + (it.found === false ? ' bad' : '') + '"><b class="nm">' + esc(it.name) + '</b>' +
      '<button class="btn sm bad x" data-act="delItem" data-i="' + i + '" title="Убрать" aria-label="Убрать">' + ic('x') + '</button>' +
      '<div class="row dq"><input class="inp" style="width:110px" type="number" min="0" step="any" aria-label="Количество" data-item="' + i + '" data-k="qty" value="' + esc(it.qty) + '">' +
      '<select class="inp" style="width:90px" aria-label="Единица" data-item="' + i + '" data-k="unit">' + UNITS.map(function (u) { return '<option' + (it.unit === u ? ' selected' : '') + '>' + u + '</option>'; }).join('') + '</select></div></div>';
  };
  var all = d.items.map(function (it, i) { return [it, i]; }), ok = all.filter(function (x) { return x[0].found !== false; }), ask1 = all.filter(function (x) { return x[0].found === false; });
  if (ok.length) h += '<h3 class="grp">В заявке <span>' + ok.length + '</span></h3><div>' + ok.map(row).join('') + '</div>';
  if (ask1.length) h += '<h3 class="grp">Уточним в переписке <span>' + ask1.length + '</span></h3><div>' + ask1.map(row).join('') + '</div>';
  if (d.files.length || d.links.length) h += '<h3 class="grp">Приложено</h3><div class="att-l">' +
    d.files.map(function (f, i) { return '<div class="row">' + ic('file') + '<span class="sp">' + esc(f.name || 'Фото') + '</span><button class="btn sm bad x" data-act="delFile" data-i="' + i + '" aria-label="Убрать">' + ic('x') + '</button></div>'; }).join('') +
    d.links.map(function (l, i) { return '<div class="row">' + ic('external') + '<span class="sp ell">' + esc(l) + '</span><button class="btn sm bad x" data-act="delLink" data-i="' + i + '" aria-label="Убрать">' + ic('x') + '</button></div>'; }).join('') + '</div>';
  h += '</div><div><h2>Объект</h2>';
  if (objs.length) {
    h += '<div class="card" style="margin-bottom:8px">' + objs.map(function (o) {
      return '<label class="row" style="padding:6px 0;cursor:pointer"><input type="radio" name="obj" data-act="pickObj" value="' + o.id + '"' + (d.objectId === o.id ? ' checked' : '') + '><span class="sp">' + esc(addr(o)) + '</span></label>';
    }).join('') + '<label class="row" style="padding:6px 0;cursor:pointer"><input type="radio" name="obj" data-act="pickObj" value=""' + (d.objectId === null ? ' checked' : '') + '><span class="sp">Новый объект</span></label></div>';
  }
  if (d.objectId === null) {
    h += '<div class="card"><div class="grid">' + OBJ_F.map(function (f) {
      var k = f[0], v = d.obj[k] || '', lab = '<label>' + f[1] + (f[2] ? ' <i>*</i>' : '') + '</label>';
      if (OBJ_SELECT[k]) return '<div class="f">' + lab + '<select data-obj="' + k + '">' + OBJ_SELECT[k].map(function (l) { return '<option' + (v === l ? ' selected' : '') + '>' + l + '</option>'; }).join('') + '</select></div>' + (k === 'pass' ? '<div class="span2" id="passBox">' + passFields(d) + '</div>' : '');
      if (k === 'dominfo') return '<div class="f span2">' + lab + '<textarea rows="2" data-obj="dominfo">' + esc(v) + '</textarea></div>';
      return '<div class="f">' + lab + '<input data-obj="' + k + '" value="' + esc(v) + '"></div>';
    }).join('') + '</div></div>';
  } else if (passNeeded(d)) h += '<div class="card"><div id="passBox">' + passFields(d) + '</div></div>';
  h += '<h2>Когда привезти</h2><div class="card"><div class="grid">' + wantFields(d.wantDate, d.wantWindow, 'data-want') + '</div></div>';
  h += '<div class="btns"><button class="btn pri full" data-act="submitNew">Отправить заявку</button></div></div></div></div>';
  $('app').innerHTML = h;
}

// разбор строки «название — 10 шт» или ссылки
var UNIT_RX = /^(шт|штук|м2|м²|кв\.?м|п\.?м|м|уп|упак|меш|мешк|кг|л|литр|рул|лист|пар|компл)/i;
function normUnit(u) {
  u = (u || '').toLowerCase().replace(/\s+/g, '');
  if (/^(м2|м²|кв\.?м)/.test(u)) return 'м²';
  if (/^(п\.?м|м)$/.test(u)) return 'м';
  if (/^уп/.test(u)) return 'уп'; if (/^меш/.test(u)) return 'меш'; if (/^кг/.test(u)) return 'кг';
  // «лист» проверяем раньше «л»: иначе 40 листов превращались в 40 литров.
  if (/^лист/.test(u)) return 'лист'; if (/^л/.test(u)) return 'л'; if (/^рул/.test(u)) return 'рул'; if (/^пар/.test(u)) return 'пар'; if (/^компл/.test(u)) return 'компл';
  return 'шт';
}
function parseLink(u) {
  var m;
  if (/petrovich\.ru/i.test(u)) {
    // Корзину и смету по ссылке прочитать нельзя (сайт запрещает автоматический доступ) — помечаем, чтобы предупредить заказчика.
    if (/\/estimate\b|\/smeta\b/i.test(u)) return { store: 'Петрович', code: '', cart: true, kind: 'Смета' };
    if (/\/(cart|basket|korzina)\b|[?&](share|cart)=/i.test(u)) return { store: 'Петрович', code: '', cart: true, kind: 'Корзина' };
    // Код товара: /product/155351, /catalog/…/155351/ или ?code=155351 — последний числовой кусок из 5–8 цифр.
    m = u.match(/\/product\/(\d{4,9})/) || u.match(/[?&](?:code|product|id)=(\d{4,9})/) || u.split(/[?#]/)[0].match(/\/(\d{5,8})\/?$/);
    return { store: 'Петрович', code: m ? m[1] : '' };
  }
  if (/leroymerlin\.ru/i.test(u)) { m = u.match(/-(\d{6,})\/?(?:[?#].*)?$/) || u.match(/\/(\d{6,})\/?(?:[?#].*)?$/); return { store: 'Леруа Мерлен', code: m ? m[1] : '' }; }
  if (/vseinstrumenti\.ru/i.test(u)) { m = u.match(/-(\d{5,})\/?(?:[?#].*)?$/) || u.match(/\/(\d{5,})\/?(?:[?#].*)?$/); return { store: 'ВсеИнструменты', code: m ? m[1] : '' }; }
  return { store: 'Другой', code: '' };
}
// Единица измерения из файла сметы («упак», «пар», «кв.м») → единица приложения.
function unitFrom(u) {
  u = u.toLowerCase();
  if (/^пар/.test(u)) return 'пар'; if (/^упак|^уп/.test(u)) return 'уп'; if (/^компл/.test(u)) return 'компл';
  if (/^(кв\.?\s*м|м2|м²)/.test(u)) return 'м²'; if (/^(п\.?\s*м|пог)/.test(u)) return 'м'; if (/^м$/.test(u)) return 'м';
  if (/^меш/.test(u)) return 'меш'; if (/^кг/.test(u)) return 'кг'; if (/^лист/.test(u)) return 'лист'; if (/^л/.test(u)) return 'л'; if (/^рул/.test(u)) return 'рул';
  return 'шт';
}
function parseLine(l) {
  l = l.trim().replace(/^\d+[.)]\s+/, '').replace(/^[-•*–]\s*/, '');
  if (!l) return null;
  var url = (l.match(/https?:\/\/\S+/) || [])[0], p = url ? parseLink(url) : { store: '', code: '' }, rest = url ? l.replace(url, '').trim() : l;
  // Строка таблицы «… 20 меш 450,00 9 000,00»: цены и суммы в конце — не количество.
  rest = rest.replace(/(\s+\d{1,3}(?:[\s\u00a0]\d{3})*[.,]\d{2}\s*(?:₽|руб\.?|р\.?)?)+\s*$/i, '').trim();
  var m = rest.match(/^(.*?)[\s,;:—–\-x×*]*(\d+(?:[.,]\d+)?)\s*([а-яё²2.\s]{0,10})$/i), name = rest, qty = 1, unit = 'шт';
  if (m && (m[3].trim() === '' || UNIT_RX.test(m[3].trim()))) { name = m[1].replace(/[\s,;:—–\-]+$/, '').trim(); qty = parseFloat(m[2].replace(',', '.')); unit = normUnit(m[3]); }
  if (!name && p.cart) name = p.kind + ' Петровича по ссылке, список уточнит менеджер';
  if (!name && url && !p.cart) name = slugName(url);
  if (!name && p.code) name = 'Товар ' + p.store + ', код ' + p.code;
  // Ссылку без названия не теряем: менеджер откроет её и подберёт товар сам.
  if (!name && url) name = 'Товар по ссылке' + (p.store && p.store !== 'Другой' ? ' (' + p.store + ')' : '');
  if (!name) return null;
  return { name: name, qty: qty || 1, unit: unit, url: url || '', store: p.store, code: p.code, cart: !!p.cart };
}

// Название товара из адреса страницы магазина: …/shtukaturka-gipsovaya-knauf-rotband-30-kg-82037525/ → «shtukaturka gipsovaya knauf rotband 30 kg».
// Страницу не открываем: подбор по нашему каталогу понимает транслит.
function slugName(u) {
  var segs = u.split(/[?#]/)[0].split('/').filter(Boolean).slice(2);
  for (var i = segs.length - 1; i >= 0; i--) {
    var w; try { w = decodeURIComponent(segs[i]); } catch (e) { w = segs[i]; }
    w = w.replace(/\.(html?|php)$/i, '').replace(/[-_+]+/g, ' ').replace(/\s*\b\d{5,}\b\s*$/, '').trim();
    if ((w.match(/[a-zа-яё]{3,}/gi) || []).length >= 2) return w;
  }
  return '';
}
// Текст с фото (распознан на сервере): правим типичные ошибки распознавания и убираем заголовки.
function cleanOcr(t) {
  // \b в JS не понимает русских букв, поэтому границы слов — явными группами (без lookbehind: его нет в старых Safari).
  var E = '(?![a-zа-яё0-9])', B = '(^|[^a-zа-яё0-9])';
  var R = function (src) { return new RegExp(src, 'gi'); };
  return t.split('\n').map(function (l) {
    return l.replace(/[|_~«»]/g, ' ')
      .replace(R(B + '[зэ](?=\\d)'), '$13').replace(/(\d)[ЗзЭэ](?![а-яё])/g, '$13').replace(/(\d)[OoОо](?=\d)/g, '$10').replace(/(\d)[OoОо](?![a-zа-яё0-9])/g, '$10')
      .replace(R('(\\d)\\s*mm' + E), '$1 мм').replace(R('(\\d)\\s*m' + E), '$1 м').replace(R('(\\d)\\s*[nл]' + E), '$1 л').replace(R('(\\d)\\s*(?:kr|kг|кr)' + E), '$1 кг')
      .replace(R(B + '(?:yn|ynak)' + E), '$1уп').replace(R(B + '(?:wt|шt)' + E), '$1шт').replace(/\s{2,}/g, ' ').trim();
  }).filter(function (l) {
    return (l.match(/[a-zа-яё]/gi) || []).length >= 3 && !/^(заявка|итого|всего|сумма|адрес|объект|дата|тел|телефон|наименование|позиция|№\s*п)/i.test(l);
  }).join('\n');
}
// Вставили в поле поиска несколько строк: это смета. Скопированные из Excel ячейки разбираем как таблицу,
// обычный текст — по строкам (название, количество, единица, ссылка на товар Петровича).
// Корзина, смета или документ по ссылке: программа их не открывает, ссылка уходит менеджеру в переписку.
var DOC_LINK = /(docs|drive)\.google\.|disk\.yandex|yadi\.sk|cloud\.mail\.ru|dropbox\.com|1drv\.ms|onedrive|t\.me\//i;
function textItems(text) {
  return window.SKSheet.readTable(new TextEncoder().encode(text)).then(function (rows) {
    var cols = window.SKSheet.findColumns(rows);
    if (cols) return window.SKSheet.tableRows(rows, cols).map(function (r) { return sheetItem(r, cols.petrovich); });
    return text.split(/\n+/).map(parseLine).filter(Boolean);
  });
}
function importPastedText(text) {
  return textItems(text).then(function (l) {
    if (!l.length) return toast('Не нашёл товаров в тексте', true);
    return importItems(l);
  }).catch(fail);
}
// Расшифровка: что из списка есть в каталоге, а что пойдёт на согласование в переписку.
function importItems(l) {
  var items = [], links = 0;
  l.forEach(function (x) {
    if (x.cart || (x.url && DOC_LINK.test(x.url))) { if (S.draft.links.indexOf(x.url) < 0) S.draft.links.push(x.url); links++; return; }
    var y = Object.assign({}, x); delete y.cart; y.name = y.name.slice(0, 300); items.push(y);
  });
  var room = Math.max(0, 200 - S.draft.items.length), cut = items.length > room; items = items.slice(0, room);
  if (!items.length) { renderNew(); toast(cut ? 'В одной заявке до 200 позиций' : 'Ссылку откроет менеджер', cut); return Promise.resolve(0); }
  return api('POST', '/catalog/recognize', { items: items.map(function (i) { var o = { name: i.name }; if (i.store && i.code) { o.store = i.store; o.code = i.code; } return o; }) }).then(function (r) {
    if (!S.draft) return 0;
    var n = 0; items.forEach(function (it, i) { it.found = r.found[i]; if (it.found) n++; });
    S.draft.items = S.draft.items.concat(items); renderNew();
    toast('Расшифровано: ' + n + (n < items.length ? ', уточнить: ' + (items.length - n) : '') + (cut ? '. Лишнее сверх 200 позиций не вошло' : ''));
    return items.length;
  });
}

// Файл сметы Петровича (.xls из «Сметы» → «Скачать») или своя таблица (.xlsx, .csv) → позиции заявки.
var SHEET_RX = /\.(xls|xlsx|csv)$/i;
function sheetItem(r, petrovich) {
  var petro = petrovich && /^\d{4,9}$/.test(r.code), unit = r.unit ? unitFrom(r.unit) : 'шт';
  var it = { name: r.name.slice(0, 300), qty: r.qty, unit: UNITS.indexOf(unit) >= 0 ? unit : 'шт' };
  if (petro) {
    it.store = 'Петрович'; it.code = r.code; it.url = 'https://petrovich.ru/product/' + r.code + '/';
    if (r.price) it.note = 'Петрович: ' + r.price.toLocaleString('ru-RU') + ' ₽' + (r.unit ? ' за ' + r.unit : '');
  } else {
    var note = [];
    if (r.code) note.push('Артикул: ' + r.code);
    if (r.unit && unitFrom(r.unit) !== r.unit && UNITS.indexOf(r.unit) < 0) note.push('Ед. в файле: ' + r.unit);
    if (r.price) note.push('Цена в файле: ' + r.price.toLocaleString('ru-RU') + ' ₽');
    if (note.length) it.note = note.join('; ');
  }
  return it;
}
var OCR_RX = /\.(jpe?g|png|webp|heic|heif|bmp|tiff?|pdf)$/i;
// Любой файл: читаем, что можем, а сам файл прикладываем к заявке — менеджер сверит.
function importFiles(list) {
  if (!S.draft) return;
  var files = Array.prototype.slice.call(list).slice(0, 10), draft = S.draft;
  return files.reduce(function (p, f) {
    return p.then(function () {
      if (f.size > MAX_FILE) return toast('Файл больше 25 МБ: ' + f.name, true);
      if (draft.files.some(function (x) { return x.name === f.name && x.size === f.size; })) return;
      if (draft.files.length >= 10) return toast('Не больше 10 файлов', true);
      draft.files.push(f); if (S.draft === draft && $('custCat')) renderNew();
      return readList(f).then(function (l) { if (!l.length) throw new Error('empty'); if (S.draft === draft) return importItems(l); })
        .catch(function () { toast('Список из файла разберёт менеджер'); });
    });
  }, Promise.resolve());
}
function readList(f) {
  var n = f.name || '';
  if (SHEET_RX.test(n)) return f.arrayBuffer().then(function (ab) { return window.SKSheet.readTable(ab); }).then(rowsToItems);
  if (/\.docx$/i.test(n)) return f.arrayBuffer().then(function (ab) { return window.SKSheet.readDocx(new Uint8Array(ab)); }).then(rowsToItems);
  if (/\.txt$/i.test(n) || f.type === 'text/plain') return f.arrayBuffer().then(function (ab) { return textItems(window.SKSheet.decode(new Uint8Array(ab))); });
  if (/^image\//.test(f.type) || f.type === 'application/pdf' || OCR_RX.test(n)) return ocrItems(f);
  return Promise.resolve([]);
}
// Таблица с заголовками — по колонкам, без них — построчно, как обычный список.
function rowsToItems(rows) {
  var cols = window.SKSheet.findColumns(rows);
  if (cols) return window.SKSheet.tableRows(rows, cols).map(function (r) { return sheetItem(r, cols.petrovich); });
  return rows.map(function (r) { return parseLine(r.filter(function (c) { return c !== ''; }).join(' ')); }).filter(Boolean);
}
// Фото уменьшаем в браузере (до 2000 точек по большей стороне): быстрее грузится и лучше распознаётся.
function shrinkImage(file) {
  return new Promise(function (res, rej) {
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      var k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(function (b) { b ? res(b) : rej(new Error('Не получилось прочитать фото')); }, 'image/jpeg', 0.88);
    };
    img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('Этот формат фото браузер не открывает. Сделайте снимок экрана или сохраните как JPEG')); };
    img.src = url;
  });
}
function ocrItems(file) {
  var pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
  if (pdf && file.size > 2400000) return Promise.resolve([]);
  toast('Расшифровываю ' + (pdf ? 'PDF' : 'фото') + '…');
  return (pdf ? Promise.resolve(file) : shrinkImage(file)).then(function (blob) {
    var h = { 'Content-Type': pdf ? 'application/pdf' : 'image/jpeg' }; if (S.token) h.Authorization = 'Bearer ' + S.token;
    return net('/ocr', { method: 'POST', headers: h, body: blob }, 90000);
  }).then(function (r) {
    if (!r.ok) return [];
    return r.json().then(function (j) { var t = cleanOcr(j.text || ''); return t ? textItems(t) : []; });
  });
}
(function () { var f = document.createElement('input'); f.type = 'file'; f.id = 'sheetIn'; f.multiple = true; f.accept = '.xls,.xlsx,.csv,.docx,.doc,.txt,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,image/*,.pdf,application/pdf'; f.hidden = true; document.body.appendChild(f); })();

function submitNew() {
  var d = S.draft;
  var items = d.items.filter(function (i) { return i.name.trim(); }).map(function (i) {
    var x = { name: i.name.trim().slice(0, 300), qty: Number(i.qty) > 0 ? Number(i.qty) : 1, unit: i.unit };
    if (i.url) x.url = i.url.slice(0, 1000);
    if (i.store) x.store = i.store;
    if (i.code) x.code = i.code;
    if (i.skuId) x.skuId = i.skuId;
    if (i.note) x.note = String(i.note).slice(0, 500);
    return x;
  });
  if (!items.length && !d.files.length && !d.links.length) { toast('Добавьте товары', true); var cc = $('custCat'); if (cc) cc.focus(); return; }
  if (d.sending) return;
  var body = { items: items };
  if (d.files.length) body.hasFiles = true;
  if (d.links.length) body.comment = d.links.join('\n').slice(0, 4000);
  if (passNeeded(d)) { if (d.passName.trim()) body.passName = d.passName.trim().slice(0, 200); if (d.passPlate.trim()) body.passPlate = d.passPlate.trim().slice(0, 40); }
  if (d.wantDate) { body.wantDate = d.wantDate; body.wantWindow = d.wantWindow || WINDOWS[0]; }
  if (d.objectId) body.objectId = d.objectId;
  else {
    var o = {};
    OBJ_F.forEach(function (f) { var v = (d.obj[f[0]] || '').trim(); if (v) o[f[0]] = v; });
    body.object = o;
  }
  d.sending = true;
  return api('POST', '/requests', body).then(function (r) {
    S.draft = null;
    // Файлы — в переписку заявки, по одному.
    return d.files.reduce(function (p, f) {
      return p.then(function () { return upload(r.id, f); }).then(function (a) { return api('POST', '/requests/' + r.id + '/messages', { attachmentId: a.id }); });
    }, Promise.resolve()).then(function () { toast('Заявка №' + r.id + ' отправлена'); }, function () { toast('Заявка №' + r.id + ' отправлена, но файл не загрузился. Добавьте его в переписке', true); })
      .then(function () { go('#/r/' + r.id); });
  }).catch(function (e) { d.sending = false; fail(e); });
}

// ---------- карточка заявки ----------
function viewRequest(id) {
  S.wantOpen = false;
  api('GET', '/requests/' + id).then(function (r) { S.req = r; S.sel = {}; S.chat = null; S.chatDraft = ''; if (S.rec) stopRec(false); renderRequest(); loadChat(true); }).catch(function (e) { $('app').innerHTML = '<div class="wrap"><div class="empty">' + esc(e.message) + '</div></div>'; });
}
function reloadReq() { return api('GET', '/requests/' + S.req.id).then(function (r) { S.req = r; renderRequest(); }); }

function renderRequest() {
  var r = S.req, me = S.me, role = me.role, staff = isStaff();
  var own = role === 'admin' || (role === 'manager' && r.managerId === me.id);
  var h = '<div class="wrap wide"><div class="two req' + (role === 'picker' ? ' nochat' : '') + '"><div><div class="row rq-h"><button class="btn sm" data-go="#/">' + ic('back') + 'Заявки</button>' +
    '<h1>Заявка №' + r.id + ' ' + pill(r.status) + '</h1></div>' +
    '<div class="s" style="margin:4px 0 14px">' + esc(r.companyName) + ' · создана ' + when(r.createdAt) + (r.vatInvoice ? ' · <span class="tag">счёт с НДС</span>' : '') + (r.msOrder ? ' · заказ МойСклад <b>' + esc(r.msOrder) + '</b>' : '') + '</div>';

  if (role === 'manager' && r.managerId === null) h += '<div class="note warn">Клиента никто не ведёт <button class="btn sm" data-act="claim" data-id="' + r.companyId + '">Взять клиента</button></div>';
  if (r.changeComment && r.status === 'new') h += '<div class="note warn">Заказчик просит изменить: ' + esc(r.changeComment) + '</div>';

  // позиции
  var editing = own && r.status === 'work';
  var shipping = (own || role === 'picker') && (r.status === 'assembly' || r.status === 'partial');
  h += '<h2>Товары</h2>';
  if (editing) {
    h += r.items.map(function (it) { return itemEditor(it); }).join('') +
      '<div class="pos"><div class="pick"><input class="inp" data-cat="new" placeholder="Добавить товар…" autocomplete="off"><div id="ddnew"></div></div></div>';
  } else if (shipping) {
    h += r.items.map(function (it) {
      var on = !!S.sel[it.id];
      return '<div class="chk' + (it.shipped ? ' done' : on ? ' on' : '') + '"' + (it.shipped ? '' : ' data-act="selItem" data-id="' + it.id + '"') + '><div class="box">' + (it.shipped || on ? ic('check') : '') + '</div><div class="sp"><div>' + esc(it.skuName || it.name) + '</div><div class="xs">' + (it.skuName && it.skuName !== it.name ? 'в заявке: ' + esc(it.name) + ' · ' : '') + qtyFmt(it.qty) + ' ' + esc(it.unit || '') + (it.shipped ? ' · отгружено' : '') + '</div></div></div>';
    }).join('');
  } else {
    var prices = r.items.length && r.items[0].price !== undefined;
    h += '<div class="card"><table><tr><th>Товар</th><th class="num">Кол-во</th>' + (prices ? '<th class="num">Цена</th><th class="num">Сумма</th>' : '') + '</tr>' +
      r.items.map(function (it) {
        return '<tr><td>' + esc(it.skuName || it.name) + (it.skuName && it.skuName !== it.name ? '<div class="xs">в заявке: ' + esc(it.name) + '</div>' : '') + (it.url ? ' <a class="ext" href="' + esc(it.url) + '" target="_blank" rel="noopener" title="Открыть товар">' + ic('external') + '</a>' : '') + (staff && it.matchState === 'none' ? ' <span class="tag warn">не подобран</span>' : '') + (it.shipped ? ' <span class="tag ok">отгружено</span>' : '') + (it.note ? '<div class="xs">' + esc(it.note) + '</div>' : '') + '</td>' +
          '<td class="num">' + qtyFmt(it.qty) + ' ' + esc(it.unit || '') + '</td>' + (prices ? '<td class="num">' + money(it.price) + '</td><td class="num">' + money(it.total) + '</td>' : '') + '</tr>';
      }).join('') + '</table>' + (r.total !== undefined ? '<div class="tot"><span>Итого</span><span>' + money(r.total) + '</span></div>' : '') + '</div>';
  }

  // действия
  var a = [];
  if (role === 'customer') {
    if (r.status === 'confirm') { a.push(btn('pri', 'Подтвердить', 'status', 'assembly')); a.push(btn('', 'Попросить изменить', 'askChange')); }
    if (['new', 'work', 'confirm'].indexOf(r.status) >= 0) a.push(btn('bad', 'Отменить заявку', 'cancel'));
    a.push(btn('', 'Повторить заказ', 'repeat'));
  }
  if (own) {
    if (r.status === 'new') a.push(btn('pri', 'Взять в работу', 'status', 'work'));
    if (r.status === 'work') a.push(btn('pri', 'Отправить на подтверждение', 'status', 'confirm'));
    if (r.status === 'confirm') a.push(btn('', 'Согласовано с клиентом', 'status', 'assembly'));
    if (['new', 'work', 'confirm'].indexOf(r.status) >= 0) a.push('<label class="row xs" style="margin-left:4px;cursor:pointer"><input type="checkbox" data-act="vat"' + (r.vatInvoice ? ' checked' : '') + '> счёт с НДС</label>');
    if (['new', 'work', 'confirm', 'assembly'].indexOf(r.status) >= 0) a.push(btn('bad', 'Отменить', 'cancel'));
  }
  if (shipping) {
    var n = Object.keys(S.sel).filter(function (k) { return S.sel[k]; }).length;
    // Пока ничего не отмечено — просто «Отгрузить» (уйдёт всё оставшееся); отметили позиции — выборочная отгрузка.
    a.unshift(btn(n ? 'acc' : 'pri', n ? 'Отгрузить всё оставшееся' : 'Отгрузить', 'ship', 'all'));
    if (n) a.unshift(btn('pri', 'Отгрузить выбранные (' + n + ')', 'ship', 'sel'));
  }
  if (editing) {
    var ready = r.items.filter(function (it) { return it.matchState !== 'none' && it.price; }).length;
    a.push('<span class="sp"></span><span class="s">готово ' + ready + ' из ' + r.items.length + '</span><b>' + money(r.items.reduce(function (n, it) { return n + (it.total || 0); }, 0)) + '</b>');
  }
  if (a.length) h += '<div class="btns' + (editing || shipping ? ' stick' : '') + '">' + a.join('') + '</div>';
  if (window.CRM && role !== 'driver') h += '<div id="claimsBox">' + CRM.claimsHtml(r) + '</div>';
  if (window.CRM && staff && role !== 'driver' && (own || role !== 'manager')) h += '<div id="formsBox">' + CRM.formsHtml(r) + '</div>';
  if (window.CRM && S.me.purchases && r.msOrder && ['assembly', 'partial', 'shipped'].indexOf(r.status) >= 0 && (own || role !== 'manager')) h += '<div id="buyBox">' + CRM.buyHtml(r) + '</div>';

  // отгрузки и история
  if (r.shipments && r.shipments.length) h += '<h2>Отгрузки</h2><div class="card">' + r.shipments.map(function (s) { return '<div class="row"><b>' + esc(s.number) + '</b><span class="sp s">' + s.itemIds.length + ' поз.</span><span class="xs">' + when(s.at) + '</span></div>'; }).join('') + '</div>';
  var wantEdit = r.status !== 'shipped' && r.status !== 'cancelled' && (role === 'customer' || own || role === 'logist' || role === 'picker');
  if (r.wantDate || wantEdit) {
    h += '<h2>Желаемая доставка</h2><div class="card">' + (r.wantDate ? '<div class="row"><b class="sp">' + dmShort(r.wantDate) + ', ' + esc(r.wantWindow || '') + '</b>' : '<div class="row"><span class="sp s">Не указана</span>') +
      (wantEdit ? '<button class="btn sm" data-act="wantEdit">Изменить</button>' : '') + '</div>' +
      (S.wantOpen ? '<div class="grid" style="margin-top:8px">' + wantFields(r.wantDate || nextWorkDay(), r.wantWindow || WINDOWS[0], 'data-want-r') + '</div><div class="btns"><button class="btn pri sm" data-act="wantSave">Сохранить</button>' + (r.wantDate ? '<button class="btn sm" data-act="wantClear">Убрать дату</button>' : '') + '</div>' : '') + '</div>';
  }
  if (r.object) h += '<h2>Объект</h2><div class="card">' + OBJ_F.concat([['passName', 'ФИО для пропуска'], ['passPlate', 'Номер авто']]).filter(function (f) { return r.object[f[0]]; }).map(function (f) { return '<div class="row s"><span style="min-width:170px">' + f[1] + '</span><span class="sp" style="color:var(--ink)">' + esc(r.object[f[0]]) + '</span></div>'; }).join('') + '</div>';
  if (r.history && r.history.length) h += '<h2>История</h2><div class="hist">' + r.history.map(function (x) { return '<div><b>' + when(x.at) + '</b><span>' + esc(x.text) + '</span></div>'; }).join('') + '</div>';
  h += '</div><div class="side">';
  if (role !== 'picker') h += '<h2>Переписка</h2><div class="card chatbox" id="chatbox"><div class="chat" id="chat"></div><div class="composer" id="composer"></div></div>';
  h += '</div></div></div>';
  var draftText = $('msg') ? $('msg').value : (S.chatDraft || '');
  var keep = keepField();
  $('app').innerHTML = h;
  keep();
  S.chatDraft = draftText;
  if (S.chat && $('chat')) { S.chatSig = null; renderComposer(); renderChat(); }
  if (window.CRM && $('claimsBox')) CRM.afterRender(r);
  if (window.CRM && $('formsBox')) CRM.loadForms(r);
  if (window.CRM && $('buyBox')) CRM.loadBuy(r);
}
function btn(kind, label, act, arg) { return '<button class="btn ' + kind + '" data-act="' + act + '"' + (arg ? ' data-arg="' + arg + '"' : '') + '>' + label + '</button>'; }

// После сохранения цены или подбора карточка рисуется заново: возвращаем курсор туда, где работал менеджер.
function keepField() {
  var el = document.activeElement, k = el && ['data-cat', 'data-price', 'data-qty'].filter(function (x) { return el.hasAttribute && el.hasAttribute(x); })[0];
  if (!k) return function () {};
  var id = el.getAttribute(k), v = el.value, was = el.defaultValue;
  return function () {
    var n = document.querySelector('[' + k + '="' + id + '"]'); if (!n || n.disabled) return;
    if (v !== was) n.value = v;
    n.focus({ preventScroll: true });
    if (k !== 'data-cat' && v === was) n.select();
  };
}
function itemEditor(it) {
  var ok = it.matchState !== 'none';
  return '<div class="pos ie' + (ok && it.price ? '' : ' bad') + '"><div class="row"><div class="sp"><b>' + esc(it.name) + '</b>' +
    (it.url ? ' <a class="ext" href="' + esc(it.url) + '" target="_blank" rel="noopener" title="Открыть товар">' + ic('external') + '</a>' : '') + (it.store ? ' <span class="tag acc">' + esc(it.store) + (it.storeCode ? ' · ' + esc(it.storeCode) : '') + '</span>' : '') + '</div></div>' +
    '<div class="row ie-f"><div class="pick sp"><input class="inp" data-cat="' + it.id + '" placeholder="' + (ok ? 'Сменить товар' : 'Найти товар') + '" autocomplete="off"><div id="dd' + it.id + '"></div></div>' +
    '<label class="ie-q"><input class="inp" type="number" min="0" step="any" aria-label="Количество" data-qty="' + it.id + '" value="' + it.qty + '"><span>' + esc(it.unit || '') + '</span></label>' +
    '<input class="inp" style="width:92px" type="number" min="0" step="0.01" aria-label="Цена" data-price="' + it.id + '" placeholder="Цена" value="' + (it.price == null ? '' : it.price) + '"' + (ok ? '' : ' disabled') + '><button class="btn sm bad x" data-act="dropItem" data-item="' + it.id + '" title="Убрать позицию" aria-label="Убрать позицию">' + ic('x') + '</button></div>' +
    '<div class="ie-s">' + (it.note ? '<div class="xs">' + esc(it.note) + '</div>' : '') + '<div class="xs">' + (ok ? ic('check', 'sm') + ' ' + [it.skuName && it.skuName !== it.name ? esc(it.skuName) : '', it.price ? money(it.total) : 'нет цены'].filter(Boolean).join(' · ') : 'не подобран') + '</div>' + matchHelp(it) + '</div></div>';
}
// Подбор по названию: программа сама выбрала товар (проверить) или предлагает похожие.
function matchHelp(it) {
  if (it.autoMatch && it.skuId) return '<div class="row" style="margin-top:6px;gap:8px;align-items:center"><span class="tag warn">проверьте</span>' +
    '<button class="btn sm" data-act="pickSku" data-item="' + it.id + '" data-sku="' + it.skuId + '">Верно</button></div>';
  if (!it.suggest || !it.suggest.length) return '';
  return '<div class="sugg" style="margin-top:6px"><div class="xs">Похоже на:</div>' + it.suggest.map(function (c) {
    return '<div class="row" style="gap:8px;align-items:center;margin-top:4px"><div class="sp">' + esc(c.name) + ' <span class="xs">' + money(c.price) + '</span>' + stockTag(c.stock) + '</div>' +
      '<button class="btn sm" data-act="pickSku" data-item="' + it.id + '" data-sku="' + c.skuId + '">Подобрать</button></div>';
  }).join('') + '</div>';
}

// остаток на складе (из МойСклад, обновляется раз в 15 минут)
function stockTag(st) { if (st === null || st === undefined) return ''; return st > 0 ? ' <span class="tag ok">в наличии ' + qtyFmt(st) + '</span>' : ' <span class="tag warn">нет на складе</span>'; }
// Каталог для заказчика: пишет «коллектор» — видит наши коллекторы из МойСклад (без цен) и выбирает.
var custT, custSeq = 0;
function custCatalogSearch(input) {
  var q = input.value.trim(), box = $('ddCust');
  clearTimeout(custT);
  if (q.replace(/\s/g, '').length < 2) { box.innerHTML = ''; S.custFound = []; return; }
  custT = setTimeout(function () {
    var seq = ++custSeq;
    api('GET', '/catalog/pick?q=' + encodeURIComponent(q)).then(function (l) {
      if (seq !== custSeq || !$('ddCust')) return;
      S.custFound = l;
      $('ddCust').setAttribute('data-q', q);
      $('ddCust').innerHTML = '<div class="dd">' + (l.length ? l.map(function (c) {
        return '<div data-act="custPick" data-sku="' + c.id + '">' + esc(c.name) + (c.inStock === true ? ' <span class="tag ok">в наличии</span>' : c.inStock === false ? ' <span class="tag">под заказ</span>' : '') + '</div>';
      }).join('') + (l.length >= 100 ? '<div class="xs">Первые 100</div>' : '') : '<div data-act="custAsk">Не нашлось. Добавить «' + esc(q) + '» и уточнить в переписке</div>') + '</div>';
    }).catch(fail);
  }, 200);
}
// Нет в каталоге: добавляем строку как написано, менеджер уточнит в переписке.
function custAsk() {
  var q = $('custCat').value.trim(), it = parseLine(q); if (!it) return;
  delete it.cart; importItems([it]);
}
function custPick(id) {
  var c = (S.custFound || []).filter(function (x) { return x.id === id; })[0]; if (!c) return;
  var same = S.draft.items.filter(function (it) { return it.skuId === id; })[0];
  if (same) same.qty = (Number(same.qty) || 0) + 1;
  else S.draft.items.push({ name: c.name, qty: 1, unit: 'шт', skuId: id, found: true });
  S.custFound = [];
  renderNew();
  // Сразу к количеству: поиск очищен, курсор в поле количества выбранного товара.
  var i = S.draft.items.indexOf(same || S.draft.items[S.draft.items.length - 1]);
  var qty = document.querySelector('[data-item="' + i + '"][data-k="qty"]'); if (qty) { qty.focus(); qty.select(); }
  toast(same ? 'Добавил ещё 1: ' + c.name : 'Добавлено, укажите количество');
}

// поиск по каталогу с задержкой
var catT;
function catalogSearch(input) {
  var id = input.getAttribute('data-cat'), q = input.value.trim();
  clearTimeout(catT);
  if (q.length < 2) { $('dd' + id).innerHTML = ''; return; }
  catT = setTimeout(function () {
    api('GET', '/catalog?q=' + encodeURIComponent(q)).then(function (l) {
      var box = $('dd' + id), now = document.querySelector('[data-cat="' + id + '"]'); if (!box || !now || now.value.trim() !== q) return;
      box.setAttribute('data-q', q);
      box.innerHTML = l.length ? '<div class="dd">' + l.map(function (c) { return '<div data-act="pickSku" data-item="' + id + '" data-sku="' + c.id + '">' + esc(c.name) + ' <span class="xs">' + money(c.price) + (c.code ? ' · код ' + esc(c.code) : '') + (c.article ? ' · арт. ' + esc(c.article) : '') + '</span>' + stockTag(c.stock) + '</div>'; }).join('') + (l.length >= 100 ? '<div class="xs">Первые 100</div>' : '') + '</div>' : '<div class="dd"><div class="xs">Ничего не нашлось</div></div>';
    }).catch(fail);
  }, 250);
}

// ---------- переписка в стиле мессенджера ----------
var REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '👌'];
var EMOJI = '😀 😁 😂 🤣 😊 😍 😘 😎 🤔 😅 😉 🙂 🙃 😴 😢 😭 😡 🤯 😱 🥳 🤝 👍 👎 👌 ✌️ 🙏 👏 💪 🤞 👋 ✅ ❌ ❗ ❓ ⚠️ 🔥 ❤️ 💯 ⭐ 🎉 📦 🚚 🏗️ 🧱 🪵 🔨 🪛 🔧 📏 🧰 🪣 🖌️ 🏠 🏢 🚪 🪟 🛁 🚽 💡 🔌 📷 📎 📄 🕐 📅 💰 🧾'.split(' ');
var MAX_FILE = 25 * 1024 * 1024;
S.blobs = {};
// Одно постоянное поле выбора файлов: если пересоздавать его вместе с полем ввода, выбранный файл может потеряться.
(function () { var f = document.createElement('input'); f.type = 'file'; f.id = 'fileIn'; f.multiple = true; f.hidden = true; document.body.appendChild(f); })();

function chatEnabled() { return S.me && S.me.role !== 'picker' && S.req && $('chat'); }
function loadChat(first) {
  if (S.me.role === 'picker' || !S.req) return;
  var id = S.req.id;
  if (first) { S.chat = []; S.chatSig = null; S.chatHtml = {}; S.chatKeys = {}; S.chatUnread = 0; S.reply = null; S.edit = null; S.emojiOpen = false; S.lastSeen = 0; renderComposer(); }
  api('GET', '/requests/' + id + '/messages').then(function (l) {
    if (!S.req || S.req.id !== id) return;
    // Свои сообщения, которые ещё отправляются, не теряем при обновлении.
    S.chat = l.concat(S.chat.filter(function (m) { return m.pending; })); renderChat();
  }).catch(function () {}).then(function () { stopChat(); if (S.req && S.req.id === id) S.chatTimer = setTimeout(function () { loadChat(false); }, 3000); });
}
function stopChat() { clearTimeout(S.chatTimer); }

function dayLabel(d) {
  var x = new Date(d), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  if (x.toDateString() === now.toDateString()) return 'Сегодня';
  if (x.toDateString() === y.toDateString()) return 'Вчера';
  return x.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}
function hhmm(d) { return new Date(d).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); }
function fsize(n) { return n < 1024 ? n + ' Б' : n < 1048576 ? (n / 1024).toFixed(0) + ' КБ' : (n / 1048576).toFixed(1) + ' МБ'; }
function linkify(t) { return esc(t).replace(/https?:\/\/[^\s<]+/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; }); }
function kindLabel(k) { return k === 'photo' ? 'Фото' : k === 'video' ? 'Видео' : k === 'voice' ? 'Голосовое сообщение' : k === 'file' ? 'Файл' : ''; }
function snippet(m) { return m.deleted ? 'Сообщение удалено' : (m.text || kindLabel(m.kind || (m.attachment && m.attachment.kind))); }
function durFmt(ms) { var s = Math.round((ms || 0) / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
function bars(id) { var h = '', x = id * 9301 + 49297; for (var i = 0; i < 28; i++) { x = (x * 9301 + 49297) % 233280; h += '<i style="height:' + (20 + (x / 233280) * 80).toFixed(0) + '%"></i>'; } return h; }

function msgHtml(m, prev, isNew) {
  var cont = prev && !prev.deleted && prev.authorId === m.authorId && (new Date(m.createdAt) - new Date(prev.createdAt)) < 180000 && dayLabel(prev.createdAt) === dayLabel(m.createdAt);
  var cls = 'msg' + (m.mine ? ' me' : '') + (cont ? ' cont' : '') + (m.deleted ? ' del' : '') + (isNew ? ' new' : '');
  var h = '<div class="' + cls + '" data-mid="' + m.id + '">';
  if (!m.mine && !cont) h += '<div class="w">' + esc(m.authorName) + '</div>';
  if (m.deleted) return h + ic('trash', 'sm') + ' Сообщение удалено<span class="meta">' + hhmm(m.createdAt) + '</span></div>';
  if (m.replyTo) h += '<div class="rp" data-goto="' + m.replyTo.id + '"><b>' + esc(m.replyTo.authorName || '') + '</b><span>' + esc(m.replyTo.deleted ? 'Сообщение удалено' : (m.replyTo.text || kindLabel(m.replyTo.kind))) + '</span></div>';
  var a = m.attachment;
  if (a) {
    if (a.kind === 'photo') h += '<img class="ph" data-att="' + a.id + '" alt="фото">';
    else if (a.kind === 'video') h += '<video class="vd" data-att="' + a.id + '" controls playsinline preload="metadata"></video>';
    else if (a.kind === 'voice') h += '<div class="voice" data-voice="' + a.id + '"><button class="pl" data-play="' + a.id + '" aria-label="Слушать">' + ic('play') + '</button><div class="bars" data-seek="' + a.id + '">' + bars(a.id) + '</div><span class="dur" id="vd' + a.id + '">' + durFmt(a.durationMs) + '</span></div>';
    else h += '<div class="file" data-dl="' + a.id + '" data-name="' + esc(a.name) + '"><div class="fi">' + ic('file') + '</div><div><div class="fn">' + esc(a.name) + '</div><div class="xs">' + fsize(a.size) + ' · скачать</div></div></div>';
  }
  if (m.text) h += '<span class="t">' + linkify(m.text) + '</span>';
  h += '<span class="meta">' + (m.editedAt ? 'изм. ' : '') + hhmm(m.createdAt) + (m.pending ? '<span class="ur" title="Отправляется">' + ic('clock') + '</span>' : m.mine ? (m.read ? '<span class="rd" title="Прочитано">' + ic('checks') + '</span>' : '<span class="ur" title="Отправлено">' + ic('check') + '</span>') : '') + '</span>';
  if (m.reactions && m.reactions.length) h += '<div class="rx">' + m.reactions.map(function (r) { return '<button class="' + (r.mine ? 'mine' : '') + '" data-react="' + m.id + '" data-emoji="' + r.emoji + '">' + r.emoji + (r.count > 1 ? ' ' + r.count : '') + '</button>'; }).join('') + '</div>';
  return h + '</div>';
}

// Чат как в Telegram: перерисовываем только изменившиеся сообщения, новые плавно въезжают,
// фото и видео не перезагружаются, прокрутка не прыгает; если читаешь старое — внизу кнопка «↓» со счётчиком.
function msgKey(m) { return (S.chatKeys && S.chatKeys[m.id]) || 'm' + m.id; }
function renderChat() {
  var box = $('chat'); if (!box) return;
  var sig = JSON.stringify(S.chat);
  if (sig === S.chatSig) return;
  S.chatSig = sig;
  S.chatHtml = S.chatHtml || {};
  var first = !box.querySelector('[data-k]');
  if (!box.onscroll) box.onscroll = function () { if ($('chatDown')) chatDownBtn(); };
  var nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  var items = [], lastDay = '', prev = null, seen = S.lastSeen || 0;
  S.chat.forEach(function (m) {
    var d = dayLabel(m.createdAt);
    if (d !== lastDay) { items.push({ k: 'd' + d, h: '<div class="day">' + d + '</div>' }); lastDay = d; prev = null; }
    items.push({ k: msgKey(m), h: msgHtml(m, prev, false) });
    prev = m;
  });
  if (!items.length) { box.innerHTML = '<div class="empty">Сообщений пока нет</div>'; S.chatHtml = {}; return; }
  var empty = box.querySelector('.empty'); if (empty) empty.remove();
  var old = {};
  Array.prototype.forEach.call(box.querySelectorAll('[data-k]'), function (el) { old[el.getAttribute('data-k')] = el; });
  var after = null, added = 0;
  items.forEach(function (it) {
    var el = old[it.k];
    if (!el || S.chatHtml[it.k] !== it.h) {
      var tmp = document.createElement('div'); tmp.innerHTML = it.h;
      var n = tmp.firstChild; n.setAttribute('data-k', it.k);
      if (el) {
        // То же фото или видео: берём уже загруженный файл, чтобы не мигало.
        Array.prototype.forEach.call(n.querySelectorAll('[data-att]'), function (x) { var o = el.querySelector('[data-att="' + x.getAttribute('data-att') + '"]'); if (o && o.src) { x.src = o.src; x.classList.add('ok', 'still'); } });
        n.classList.remove('new'); el.replaceWith(n);
      } else if (!first) { n.classList.add('new'); added++; }
      el = n; S.chatHtml[it.k] = it.h;
      loadMedia(n);
    }
    delete old[it.k];
    var want = after ? after.nextSibling : box.firstChild;
    if (want !== el) box.insertBefore(el, want);
    after = el;
  });
  Object.keys(old).forEach(function (k) { old[k].remove(); delete S.chatHtml[k]; });
  var mineNew = S.chat.some(function (m) { return (m.pending || m.id > seen) && m.mine; });
  var othersNew = S.chat.filter(function (m) { return typeof m.id === 'number' && m.id > seen && !m.mine; }).length;
  var real = S.chat.filter(function (m) { return typeof m.id === 'number'; });
  if (real.length) S.lastSeen = real[real.length - 1].id;
  if (first) box.scrollTop = box.scrollHeight;
  else if (nearBottom || mineNew) chatToBottom(true);
  else if (othersNew && added) { S.chatUnread = (S.chatUnread || 0) + othersNew; chatDownBtn(); }
}
function chatToBottom(smooth) {
  var box = $('chat'); if (!box) return;
  if (smooth && box.scrollTo) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); else box.scrollTop = box.scrollHeight;
  S.chatUnread = 0; chatDownBtn();
}
function chatDownBtn() {
  var cb = $('chatbox'); if (!cb) return;
  var b = $('chatDown'), box = $('chat');
  var away = box && box.scrollHeight - box.scrollTop - box.clientHeight > 200;
  if (!away) S.chatUnread = 0;
  if (!b) { cb.insertAdjacentHTML('beforeend', '<button class="chat-down" id="chatDown" aria-label="К новым сообщениям"><svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg><span></span></button>'); b = $('chatDown'); b.onclick = function () { chatToBottom(true); }; }
  b.classList.toggle('on', !!away);
  b.lastChild.textContent = S.chatUnread ? S.chatUnread : '';
}

// Вложения отдаются только с токеном, поэтому грузим их сами и показываем через blob-ссылку.
var CHUNK = 1536 * 1024;
function blobUrl(id) {
  if (S.blobs[id]) return Promise.resolve(S.blobs[id]);
  return fetchParts('/attachments/' + id).then(function (b) { S.blobs[id] = URL.createObjectURL(b); return S.blobs[id]; });
}
function fetchParts(path) {
  // Частями по CHUNK: вход через API-шлюз Яндекса пропускает до 2,5 МБ в одном ответе.
  var parts = [], type = '';
  function next(from) {
    return net(path, { headers: { Authorization: 'Bearer ' + S.token, Range: 'bytes=' + from + '-' + (from + CHUNK - 1) } }, 120000).then(function (r) {
      if (!r.ok) throw new Error('Файл недоступен');
      type = r.headers.get('content-type') || type;
      var m = /\/(\d+)$/.exec(r.headers.get('content-range') || '');
      return r.blob().then(function (b) {
        parts.push(b);
        var got = from + b.size;
        if (r.status === 206 && m && got < Number(m[1]) && b.size > 0) return next(got);
      });
    });
  }
  return next(0).then(function () { return new Blob(parts, { type: type }); });
}
function loadMedia(box) {
  box.querySelectorAll('[data-att]').forEach(function (el) {
    var id = el.getAttribute('data-att');
    if (el.src) return;
    // Уже скачанный файл ставим сразу, без мигания.
    if (S.blobs[id]) { el.src = S.blobs[id]; el.classList.add('ok', 'still'); return; }
    blobUrl(id).then(function (u) {
      if (el.tagName === 'IMG') el.onload = function () { el.classList.add('ok'); var b = $('chat'); if (b && b.scrollHeight - b.scrollTop - b.clientHeight < 400) b.scrollTop = b.scrollHeight; };
      else el.classList.add('ok');
      el.src = u;
    }).catch(function () { el.replaceWith(document.createTextNode('Файл недоступен')); });
  });
}

// ---- поле ввода ----
function renderComposer() {
  var c = $('composer'); if (!c) return;
  var h = '';
  if (S.reply) h += '<div class="ctxline">' + ic('reply') + '<div class="sp"><b>' + esc(S.reply.authorName) + '</b><span>' + esc(snippet(S.reply)) + '</span></div><button class="cb" data-chat="cancelCtx" title="Отменить">' + ic('x') + '</button></div>';
  if (S.edit) h += '<div class="ctxline">' + ic('edit') + '<div class="sp"><b>Редактирование</b><span>' + esc(snippet(S.edit)) + '</span></div><button class="cb" data-chat="cancelCtx" title="Отменить">' + ic('x') + '</button></div>';
  if (S.uploading) h += '<div class="uploading"><span class="spin"></span>' + esc(S.uploading) + '</div>';
  if (S.emojiOpen) h += '<div class="emoji">' + EMOJI.map(function (e) { return '<button data-emoji-ins="' + e + '">' + e + '</button>'; }).join('') + '</div>';
  if (S.rec) {
    h += '<div class="bar"><button class="cb" data-chat="recCancel" title="Отменить запись">' + ic('trash') + '</button><div class="recbar"><span class="dot"></span><span id="recT">0:00</span><span class="xs" style="font-weight:400">запись голосового…</span></div><button class="cb send" data-chat="recSend" title="Отправить">' + ic('send') + '</button></div>';
  } else {
    var text = S.chatDraft || '';
    h += '<div class="bar"><button class="cb" data-chat="attach" title="Фото, видео или файл" aria-label="Прикрепить">' + ic('clip') + '</button>' +
      '<textarea id="msg" rows="1" placeholder="' + (S.edit ? 'Новый текст…' : 'Сообщение') + '">' + esc(text) + '</textarea>' +
      '<button class="cb" data-chat="emoji" title="Эмодзи" aria-label="Эмодзи">' + ic('smile') + '</button>' + mainBtn(text) + '</div>';
  }
  c.innerHTML = h;
  var t = $('msg'); if (t) autosize(t);
}
function mainBtn(text) {
  return text.trim() || S.edit ? '<button class="cb send" id="cbMain" data-chat="send" title="Отправить" aria-label="Отправить">' + ic('send') + '</button>' : '<button class="cb" id="cbMain" data-chat="rec" title="Записать голосовое" aria-label="Записать голосовое">' + ic('mic') + '</button>';
}
function autosize(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 140) + 'px'; }

function sendText() {
  var t = $('msg'), text = t ? t.value.trim() : '';
  if (S.edit) {
    var m = S.edit;
    if (!text && !m.attachment) return toast('Пустое сообщение', true);
    return api('PATCH', '/requests/' + S.req.id + '/messages/' + m.id, { text: text }).then(function (x) {
      replaceMsg(x); S.edit = null; S.chatDraft = ''; renderComposer(); toast('Сообщение изменено');
    }).catch(fail);
  }
  if (!text) return;
  var body = { text: text };
  if (S.reply) body.replyToId = S.reply.id;
  // Сообщение появляется сразу, с часиками; когда сервер ответил — часики меняются на галочку.
  var tmpId = 'tmp' + Date.now(), rp = S.reply, focused = document.activeElement === t;
  var tmp = { id: tmpId, pending: true, mine: true, authorId: S.me.id, authorName: S.me.name, text: text, createdAt: new Date().toISOString(), replyTo: rp ? { id: rp.id, authorName: rp.authorName, text: rp.text, kind: rp.attachment && rp.attachment.kind } : null, reactions: [] };
  S.chat.push(tmp); S.reply = null;
  S.chatDraft = ''; t.value = ''; autosize(t); renderComposer(); renderChat();
  // Клавиатура на телефоне не прячется: можно сразу писать дальше.
  if (focused && $('msg')) $('msg').focus({ preventScroll: true });
  var reqId = S.req.id;
  return api('POST', '/requests/' + reqId + '/messages', body).then(function (m) {
    if (!S.req || S.req.id !== reqId) return;
    S.chatKeys = S.chatKeys || {}; S.chatKeys[m.id] = 'm' + tmpId;
    var had = S.chat.some(function (x) { return x.id === m.id; });
    S.chat = S.chat.filter(function (x) { return x.id !== tmpId; });
    if (!had) S.chat.push(m);
    renderChat();
  }).catch(function (e) { S.chat = S.chat.filter(function (x) { return x.id !== tmpId; }); renderChat(); S.chatDraft = text; S.reply = rp; renderComposer(); fail(e); });
}
function replaceMsg(x) { S.chat = S.chat.map(function (m) { return m.id === x.id ? x : m; }); renderChat(); }
function swapMain(text) { var b = $('cbMain'); if (b) b.outerHTML = mainBtn(text); }

// ---- файлы: кнопка, вставка из буфера, перетаскивание ----
function sendFiles(files, opts) {
  opts = opts || {};
  files = Array.prototype.slice.call(files || []);
  if (!files.length) return Promise.resolve();
  var big = files.filter(function (f) { return f.size > MAX_FILE; });
  if (big.length) { toast('Файл больше 25 МБ: ' + big[0].name, true); files = files.filter(function (f) { return f.size <= MAX_FILE; }); }
  var caption = opts.caption !== undefined ? opts.caption : ($('msg') ? $('msg').value.trim() : '');
  var replyId = S.reply ? S.reply.id : null;
  var chain = Promise.resolve();
  files.forEach(function (f, i) {
    chain = chain.then(function () {
      S.uploading = 'Отправка ' + (f.name || 'файла') + (files.length > 1 ? ' (' + (i + 1) + ' из ' + files.length + ')' : '') + '…'; renderComposer();
      var q = '?name=' + encodeURIComponent(f.name || 'файл') + (opts.kind ? '&kind=' + opts.kind : '') + (opts.duration ? '&duration=' + Math.round(opts.duration) : '');
      // Частями по CHUNK: вход через API-шлюз Яндекса пропускает до 2,5 МБ в одном запросе.
      var hdr = { Authorization: 'Bearer ' + S.token, 'Content-Type': 'application/octet-stream', 'X-File-Type': f.type || 'application/octet-stream' };
      var okJson = function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(r.status === 413 ? 'Файл слишком большой' : (ERR[j.error] || 'Не удалось загрузить файл')); return j; }); };
      var send = function (a, from) {
        if (from >= f.size) return a;
        if (files.length === 1) { S.uploading = 'Отправка ' + (f.name || 'файла') + ': ' + Math.round(100 * from / f.size) + '%…'; renderComposer(); }
        return net('/attachments/' + a.id + '/append?offset=' + from, { method: 'POST', headers: hdr, body: f.slice(from, from + CHUNK) }, 120000).then(okJson).then(function (x) { return send(a, x.received); });
      };
      return net('/requests/' + S.req.id + '/attachments' + q + '&total=' + f.size, { method: 'POST', headers: hdr, body: f.slice(0, CHUNK) }, 120000)
        .then(okJson).then(function (a) { return send(a, a.received); })
        .then(function (a) {
          var body = { attachmentId: a.id };
          if (i === 0 && caption) body.text = caption;
          if (i === 0 && replyId) body.replyToId = replyId;
          return api('POST', '/requests/' + S.req.id + '/messages', body);
        })
        .then(function (m) { S.chat.push(m); renderChat(); var b = $('chat'); if (b) b.scrollTop = b.scrollHeight; });
    });
  });
  return chain.then(function () {
    if (caption && opts.caption === undefined) S.chatDraft = '';
    S.reply = null; S.uploading = null; renderComposer();
  }).catch(function (e) { S.uploading = null; renderComposer(); fail(e); });
}

// ---- голосовые ----
function startRec() {
  if (window.SK_DEMO) return toast('В демо запись голоса недоступна: страница не получает микрофон. В приложении работает, послушайте голосовое в переписке');
  if (!navigator.mediaDevices || !window.MediaRecorder) return toast('Браузер не умеет записывать звук', true);
  navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
    var type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0] || '';
    var rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined), chunks = [];
    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    S.rec = { rec: rec, stream: stream, chunks: chunks, start: Date.now(), send: false };
    rec.onstop = function () {
      var r = S.rec; S.rec = null; clearInterval(r.timer);
      stream.getTracks().forEach(function (t) { t.stop(); });
      renderComposer();
      if (!r.send) return;
      var dur = Date.now() - r.start;
      if (dur < 600) return toast('Слишком коротко, удерживайте запись дольше', true);
      var mime = (rec.mimeType || 'audio/webm').split(';')[0];
      var file = new File(chunks, 'голосовое.' + (mime.indexOf('mp4') >= 0 ? 'm4a' : mime.indexOf('ogg') >= 0 ? 'ogg' : 'webm'), { type: rec.mimeType || 'audio/webm' });
      sendFiles([file], { kind: 'voice', duration: dur, caption: '' });
    };
    rec.start(250);
    S.rec.timer = setInterval(function () { var e = $('recT'); if (e && S.rec) e.textContent = durFmt(Date.now() - S.rec.start); }, 250);
    renderComposer();
  }).catch(function () { toast('Нет доступа к микрофону. Разрешите его в настройках браузера', true); });
}
function stopRec(send) { if (!S.rec) return; S.rec.send = send; S.rec.rec.stop(); }

// проигрыватель голосовых: один звук за раз, прогресс по полоскам
var player = { audio: null, id: null };
function playVoice(id) {
  if (player.id === id && player.audio) { if (player.audio.paused) player.audio.play(); else player.audio.pause(); return; }
  if (player.audio) player.audio.pause();
  blobUrl(id).then(function (u) {
    var a = new Audio(u); player = { audio: a, id: id };
    var btnEl = function () { return document.querySelector('[data-play="' + id + '"]'); };
    a.onplay = function () { var b = btnEl(); if (b) { b.innerHTML = ic('pause'); b.classList.add('on'); } };
    a.onpause = a.onended = function () { var b = btnEl(); if (b) { b.innerHTML = ic('play'); b.classList.remove('on'); } };
    a.ontimeupdate = function () {
      var wrap = document.querySelector('[data-seek="' + id + '"]'); if (!wrap || !a.duration || !isFinite(a.duration)) return;
      var bs = wrap.children, k = Math.round(bs.length * a.currentTime / a.duration);
      for (var i = 0; i < bs.length; i++) bs[i].className = i < k ? 'on' : '';
      var d = $('vd' + id); if (d) d.textContent = durFmt(a.currentTime * 1000);
    };
    a.play().catch(function () { toast('Не удалось воспроизвести', true); });
  }).catch(fail);
}

// ---- меню сообщения: реакции, ответить, копировать, изменить, удалить ----
function openCtx(m, x, y) {
  closeCtx();
  if (m.deleted) return;
  var canEdit = m.mine, canDel = m.mine || S.me.role === 'admin';
  var el = document.createElement('div'); el.className = 'ctx'; el.id = 'ctx';
  el.innerHTML = '<div class="em">' + REACTIONS.map(function (e) { return '<button data-ctx-react="' + e + '">' + e + '</button>'; }).join('') + '</div>' +
    '<div class="it" data-ctx="reply">' + ic('reply') + 'Ответить</div>' + (m.text ? '<div class="it" data-ctx="copy">' + ic('copy') + 'Копировать текст</div>' : '') +
    (canEdit ? '<div class="it" data-ctx="edit">' + ic('edit') + 'Изменить</div>' : '') + (canDel ? '<div class="it bad" data-ctx="delete">' + ic('trash') + 'Удалить</div>' : '');
  document.body.appendChild(el);
  var w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
  el.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
  S.ctxMsg = m;
}
function closeCtx() { var c = $('ctx'); if (c) c.remove(); }
function msgById(id) { return S.chat.filter(function (m) { return m.id === Number(id); })[0]; }
function react(mid, emoji) {
  return api('POST', '/requests/' + S.req.id + '/messages/' + mid + '/reaction', { emoji: emoji }).then(replaceMsg).catch(fail);
}
function lightbox(src) { var d = document.createElement('div'); d.className = 'lb'; d.innerHTML = '<img src="' + src + '" alt="">'; d.onclick = function () { d.remove(); }; document.body.appendChild(d); }

document.addEventListener('click', function (ev) {
  var t = ev.target;
  if (!t.closest('#ctx') && $('ctx')) { closeCtx(); if (!t.closest('[data-chat]')) return; }
  var c = t.closest('[data-chat]');
  if (c) {
    var a = c.getAttribute('data-chat');
    if (a === 'send') return sendText();
    if (a === 'attach') return $('fileIn') && $('fileIn').click();
    if (a === 'emoji') { S.chatDraft = $('msg') ? $('msg').value : S.chatDraft; S.emojiOpen = !S.emojiOpen; renderComposer(); return $('msg') && $('msg').focus(); }
    if (a === 'rec') return startRec();
    if (a === 'recCancel') return stopRec(false);
    if (a === 'recSend') return stopRec(true);
    if (a === 'cancelCtx') { if (S.edit) S.chatDraft = ''; S.reply = null; S.edit = null; return renderComposer(); }
  }
  var ei = t.closest('[data-emoji-ins]');
  if (ei) {
    var ta = $('msg'), e = ei.getAttribute('data-emoji-ins');
    if (ta) { var p = ta.selectionStart || ta.value.length; ta.value = ta.value.slice(0, p) + e + ta.value.slice(ta.selectionEnd || p); ta.focus(); ta.selectionStart = ta.selectionEnd = p + e.length; S.chatDraft = ta.value; swapMain(ta.value); autosize(ta); }
    return;
  }
  var cr = t.closest('[data-ctx-react]');
  if (cr) { var m0 = S.ctxMsg; closeCtx(); var mine = (m0.reactions || []).filter(function (r) { return r.mine; })[0]; return react(m0.id, mine && mine.emoji === cr.getAttribute('data-ctx-react') ? null : cr.getAttribute('data-ctx-react')); }
  var cx = t.closest('[data-ctx]');
  if (cx) {
    var m = S.ctxMsg, act = cx.getAttribute('data-ctx'); closeCtx();
    if (act === 'reply') { S.reply = m; S.edit = null; S.chatDraft = $('msg') ? $('msg').value : ''; renderComposer(); return $('msg') && $('msg').focus(); }
    if (act === 'copy') { (navigator.clipboard ? navigator.clipboard.writeText(m.text) : Promise.reject()).then(function () { toast('Текст скопирован'); }).catch(function () { toast('Не удалось скопировать', true); }); return; }
    if (act === 'edit') { S.edit = m; S.reply = null; S.chatDraft = m.text; renderComposer(); var ta2 = $('msg'); if (ta2) { ta2.focus(); ta2.selectionStart = ta2.value.length; } return; }
    if (act === 'delete') {
      return ask('Удалить сообщение?', { text: 'Оно исчезнет у всех участников переписки', ok: 'Удалить', danger: true }).then(function (yes) {
        if (!yes) return;
        return api('DELETE', '/requests/' + S.req.id + '/messages/' + m.id).then(function () { m = Object.assign({}, m, { deleted: true, text: '', attachment: null, reactions: [], replyTo: null }); replaceMsg(m); }).catch(fail);
      });
    }
  }
  var rx = t.closest('[data-react]');
  if (rx) { var mm = msgById(rx.getAttribute('data-react')), em = rx.getAttribute('data-emoji'); return react(mm.id, rx.classList.contains('mine') ? null : em); }
  var pl = t.closest('[data-play]'); if (pl) return playVoice(pl.getAttribute('data-play'));
  var sk = t.closest('[data-seek]');
  if (sk) { var vid = sk.getAttribute('data-seek'); if (player.id !== vid) return playVoice(vid); var r = sk.getBoundingClientRect(); if (player.audio && player.audio.duration) player.audio.currentTime = player.audio.duration * (ev.clientX - r.left) / r.width; return; }
  var ph = t.closest('img.ph'); if (ph && ph.src) return lightbox(ph.src);
  var dl = t.closest('[data-dl]');
  if (dl && window.SK_DEMO) return toast('В демо файлы не скачиваются. В приложении файл сохранится на устройство');
  if (dl) return blobUrl(dl.getAttribute('data-dl')).then(function (u) { var l = document.createElement('a'); l.href = u; l.download = dl.getAttribute('data-name'); document.body.appendChild(l); l.click(); l.remove(); }).catch(fail);
  var gt = t.closest('[data-goto]');
  if (gt) { var el = document.querySelector('[data-mid="' + gt.getAttribute('data-goto') + '"]'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(function () { el.classList.remove('flash'); }, 1200); } }
});

document.addEventListener('contextmenu', function (ev) {
  var m = ev.target.closest('.msg[data-mid]');
  if (!m || ev.target.closest('a,video')) return;
  ev.preventDefault();
  openCtx(msgById(m.getAttribute('data-mid')), ev.clientX, ev.clientY);
});
// долгое нажатие на телефоне открывает то же меню
var lpT;
document.addEventListener('touchstart', function (ev) {
  var m = ev.target.closest('.msg[data-mid]'); if (!m || ev.target.closest('a,video,button')) return;
  var tch = ev.touches[0];
  lpT = setTimeout(function () { if (navigator.vibrate) navigator.vibrate(15); openCtx(msgById(m.getAttribute('data-mid')), tch.clientX, tch.clientY); }, 450);
}, { passive: true });
['touchend', 'touchmove', 'touchcancel'].forEach(function (e) { document.addEventListener(e, function () { clearTimeout(lpT); }, { passive: true }); });
// двойной щелчок — быстрая реакция 👍, как в мессенджерах
document.addEventListener('dblclick', function (ev) {
  var m = ev.target.closest('.msg[data-mid]'); if (!m || m.classList.contains('del') || ev.target.closest('a,video,button,.voice,.file')) return;
  var msg = msgById(m.getAttribute('data-mid')); var mine = (msg.reactions || []).filter(function (r) { return r.mine; })[0];
  react(msg.id, mine && mine.emoji === '👍' ? null : '👍');
});

// Вставили корзину или список в поле товаров — разбираем сразу, без кнопки.
document.addEventListener('paste', function (ev) {
  if (ev.target.id !== 'custCat' || !S.draft || !ev.clipboardData) return;
  var f = ev.clipboardData.files && ev.clipboardData.files[0], text = ev.clipboardData.getData('text') || '';
  if (f) { ev.preventDefault(); return importFiles(ev.clipboardData.files); }
  // Несколько строк или ссылка на товар — разбираем как список.
  if (/\n/.test(text.trim()) || /^https?:\/\/\S+$/.test(text.trim())) { ev.preventDefault(); importPastedText(text); }
});

document.addEventListener('input', function (ev) {
  if (ev.target.id !== 'msg') return;
  S.chatDraft = ev.target.value; autosize(ev.target);
  var b = $('cbMain'), want = ev.target.value.trim() || S.edit ? 'send' : 'rec';
  if (b && b.getAttribute('data-chat') !== want) swapMain(ev.target.value);
});
document.addEventListener('keydown', function (ev) {
  if (ev.target.id === 'msg' && ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); sendText(); }
  if (ev.key === 'Escape') { closeCtx(); if (S.reply || S.edit) { S.reply = null; S.edit = null; renderComposer(); } }
  // стрелка вверх в пустом поле — изменить своё последнее сообщение
  if (ev.target.id === 'msg' && ev.key === 'ArrowUp' && !ev.target.value) {
    var last = S.chat.filter(function (m) { return m.mine && !m.deleted; }).pop();
    if (last) { ev.preventDefault(); S.edit = last; S.chatDraft = last.text; renderComposer(); $('msg').focus(); }
  }
});
document.addEventListener('change', function (ev) {
  if (ev.target.id === 'fileIn') { sendFiles(ev.target.files); ev.target.value = ''; }
  if (ev.target.id === 'sheetIn') { importFiles(ev.target.files); ev.target.value = ''; }
});
document.addEventListener('paste', function (ev) {
  if (!chatEnabled() || !ev.clipboardData || !ev.clipboardData.files.length) return;
  ev.preventDefault(); sendFiles(ev.clipboardData.files);
});
['dragenter', 'dragover'].forEach(function (n) {
  document.addEventListener(n, function (ev) {
    var box = ev.target.closest && ev.target.closest('#chatbox, .card.paste'); if (!box) return;
    ev.preventDefault(); if (!box.querySelector('.drop')) { var d = document.createElement('div'); d.className = 'drop'; d.textContent = box.id === 'chatbox' ? 'Отпустите, чтобы отправить' : 'Отпустите, чтобы загрузить'; box.style.position = 'relative'; box.appendChild(d); }
  });
});
document.addEventListener('dragleave', function (ev) { document.querySelectorAll('#chatbox, .card.paste').forEach(function (box) { if (!ev.relatedTarget || !box.contains(ev.relatedTarget)) { var d = box.querySelector('.drop'); if (d) d.remove(); } }); });
document.addEventListener('drop', function (ev) {
  var box = ev.target.closest && ev.target.closest('#chatbox, .card.paste'); if (!box) return;
  ev.preventDefault(); var d = box.querySelector('.drop'); if (d) d.remove();
  if (!ev.dataTransfer || !ev.dataTransfer.files.length) return;
  if (box.id === 'chatbox') sendFiles(ev.dataTransfer.files); else importFiles(ev.dataTransfer.files);
});

// ---------- клиенты (менеджер, админ) ----------
function viewCompanies() {
  $('app').innerHTML = '<div class="wrap wide loading"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
  var mg = S.me.role === 'admin' ? Promise.all([api('GET', '/staff/managers'), api('GET', '/staff')]).then(function (x) { S.managers = x[0]; S.staff = x[1]; }) : Promise.resolve();
  Promise.all([api('GET', '/companies'), mg]).then(function (x) { S.companies = x[0]; renderCompanies(); }).catch(fail);
}
function renderCompanies() {
  var me = S.me, f = S.coFilter || 'all', adm = me.role === 'admin' && S.staff;
  if (f === 'staff' && !adm) f = 'all';
  var tests = { all: function () { return true; }, mine: function (c) { return c.managerId === me.id; }, free: function (c) { return c.managerId === null; }, pending: function (c) { return c.status === 'pending'; } };
  var tabs = [['all', 'Все']].concat(me.role === 'manager' ? [['mine', 'Мои']] : [], [['free', 'Не распределены'], ['pending', 'Просятся на ведение']]);
  $('app').innerHTML = '<div class="wrap wide"><div class="row lhead"><h1>Клиенты</h1><span class="sp"></span>' + (f === 'staff' ? '' : '<input class="inp find" id="coQ" type="search" placeholder="Поиск по названию" autocomplete="off" value="' + esc(S.coQ || '') + '">') + '</div>' +
    '<div class="tabs">' + tabs.map(function (t) { return '<button data-act="coFilter" data-f="' + t[0] + '" class="' + (t[0] === f ? 'on' : '') + '">' + t[1] + ' <span class="xs">' + S.companies.filter(tests[t[0]]).length + '</span></button>'; }).join('') +
    (adm ? '<button data-act="coFilter" data-f="staff" class="' + (f === 'staff' ? 'on' : '') + '">Сотрудники <span class="xs">' + S.staff.length + '</span></button>' : '') + '</div>' +
    (f === 'staff' ? staffHtml() : '<div id="coBody"></div>') + '</div>';
  if (f !== 'staff') fillCompanies(tests[f]);
}
function fillCompanies(test) {
  var me = S.me, q = (S.coQ || '').trim().toLowerCase().replace(/ё/g, 'е');
  S.coTest = test = test || S.coTest;
  var l = S.companies.filter(function (c) { return test(c) && (!q || c.name.toLowerCase().replace(/ё/g, 'е').indexOf(q) >= 0); });
  $('coBody').innerHTML = !l.length ? '<div class="empty">' + (q ? 'Ничего не нашлось' : 'Здесь пусто') + '</div>' :
    '<div class="card lt-card"><table class="lt still"><thead><tr><th>Клиент</th><th>Ведёт</th><th>Контрагент МойСклад</th><th>Счёт с НДС</th><th></th></tr></thead>' + l.map(function (c) {
      var own = me.role === 'admin' || c.managerId === me.id, linked = !!c.msCounterpartyId;
      var who = me.role === 'admin' && S.managers
        ? '<select class="inp slim" data-act="reassign" data-id="' + c.id + '" aria-label="Кто ведёт">' + (c.managerId ? '' : '<option value="">не назначен</option>') + S.managers.map(function (m) { return '<option value="' + m.id + '"' + (m.id === c.managerId ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') + '</select>'
        : c.managerName ? esc(c.managerName) : '<span class="tag warn">не распределён</span>';
      var cp = '<div class="row cpr">' + (linked ? '<span class="tag ok">связан</span>' : own ? '' : '<span class="tag warn">не выбран</span>') +
        (own && linked ? '<button class="btn sm" data-act="cpOpen" data-id="' + c.id + '">Сменить</button>' : '') +
        (own ? '<div class="pick sp" id="cpw' + c.id + '"' + (linked ? ' hidden' : '') + '><input class="inp slim" data-cp="' + c.id + '" placeholder="Найти в МойСклад…" autocomplete="off"><div id="cp' + c.id + '"></div></div>' : '') + '</div>';
      var acts = (c.managerId === null && me.role === 'manager' ? '<button class="btn sm" data-act="claim" data-id="' + c.id + '">Взять клиента</button>' : '') +
        (own && c.status === 'pending' ? '<button class="btn sm pri" data-act="approve" data-id="' + c.id + '">Принять</button><button class="btn sm" data-act="decline" data-id="' + c.id + '" data-name="' + esc(c.name) + '">Отказать</button>' : '') +
        (own ? '<button class="btn sm" data-act="coPeople" data-id="' + c.id + '">' + ic('users') + 'Люди и пароли</button>' : '');
      return '<tbody><tr><td><b>' + esc(c.name) + '</b>' + (c.status === 'approved' ? '' : ' <span class="pill p-' + c.status + '">' + esc(CO_ST[c.status]) + '</span>') + (c.person ? '<div class="xs">' + esc(c.person) + '</div>' : '') + (c.listManager ? '<div class="xs">По списку клиента ведёт ' + esc(c.listManager) + '</div>' : '') + (c.declined ? '<div class="xs">Отказ: ' + esc(c.declined.by) + ' — ' + esc(c.declined.reason || '') + '</div>' : '') + '</td><td>' + who + '</td><td class="c-cp">' + cp + '</td>' +
        '<td>' + (own ? '<label class="row xs" style="cursor:pointer"><input type="checkbox" data-act="coVat" data-id="' + c.id + '"' + (c.vatInvoice ? ' checked' : '') + '><span class="mob">счёт с НДС</span></label>' : c.vatInvoice ? 'да' : '') + '</td>' +
        '<td class="num"><div class="row acts">' + acts + '</div></td></tr><tr class="subrow"><td colspan="5"><div id="people' + c.id + '"></div></td></tr></tbody>';
    }).join('') + '</table></div>';
}
function staffHtml() {
  var me = S.me;
  return '<div class="card lt-card"><table class="lt still"><thead><tr><th>Имя</th><th>Должность</th><th>Логин</th><th>Телефон</th><th></th></tr></thead><tbody>' + S.staff.map(function (u) {
    var self = u.id === me.id;
    return '<tr><td><b>' + esc(u.name) + '</b></td><td>' + (self ? esc(ROLE[u.role] || u.role) : '<select class="inp slim" data-act="staffRole" data-id="' + u.id + '" data-name="' + esc(u.name) + '" aria-label="Должность">' + ['manager', 'picker', 'logist', 'driver', 'admin'].map(function (k) { return '<option value="' + k + '"' + (k === u.role ? ' selected' : '') + '>' + esc(ROLE[k] || k) + '</option>'; }).join('') + '</select>') + '</td>' +
      '<td>' + (u.login ? esc(u.login) : '<span class="xs">входит по телефону</span>') + (u.hasPassword ? '' : ' <span class="tag warn">пароль не задан</span>') + '</td><td>' + (u.phone ? esc(u.phone) : '<span class="xs">не указан</span>') + '</td><td class="num"><div class="row acts">' +
      (self ? '' : '<button class="btn sm" data-act="staffCred" data-id="' + u.id + '">' + ic('key') + 'Логин и пароль</button><button class="btn sm" data-act="staffPhone" data-id="' + u.id + '" data-name="' + esc(u.name) + '">' + ic('phone') + 'Телефон</button>') + '</div></td></tr>';
  }).join('') + '</tbody></table></div><div class="btns"><button class="btn sm pri" data-act="staffAdd">' + ic('plus') + 'Сотрудник</button><button class="btn sm" data-act="hintsLoad">' + ic('list') + 'Клиенты менеджеров</button></div>';
}
var cpT;
function cpSearch(input) {
  var id = input.getAttribute('data-cp'), q = input.value.trim();
  clearTimeout(cpT);
  if (q.length < 2) { $('cp' + id).innerHTML = ''; return; }
  cpT = setTimeout(function () {
    api('GET', '/ms/counterparties?q=' + encodeURIComponent(q)).then(function (l) {
      var box = $('cp' + id), now = document.querySelector('input[data-cp="' + id + '"]'); if (!box || !now || now.value.trim() !== q) return;
      box.setAttribute('data-q', q);
      box.innerHTML = '<div class="dd">' + (l.length ? l.map(function (c) { return '<div data-act="pickCp" data-co="' + id + '" data-cp="' + c.id + '">' + esc(c.name) + '</div>'; }).join('') : '<div class="xs">Ничего не нашлось</div>') + '</div>';
    }).catch(fail);
  }, 300);
}

// ---------- события ----------
// Запоминаем нажатую кнопку (для индикатора) раньше остальных обработчиков.
document.addEventListener('click', function (ev) {
  var b = ev.target.closest && ev.target.closest('button');
  lastBtn = b ? { el: b, at: Date.now() } : null;
}, true);
// Ошибка в скрипте не должна выглядеть как «кнопка не нажимается»: показываем её.
window.addEventListener('error', function (e) { if (e && e.message) toast('Что-то пошло не так: ' + e.message, true); });
window.addEventListener('unhandledrejection', function (e) { var r = e && e.reason; toast((r && r.message) || 'Что-то пошло не так', true); });
document.addEventListener('click', function (ev) {
  var g = ev.target.closest('[data-go]');
  if (g && (ev.ctrlKey || ev.metaKey || ev.shiftKey)) { if (!ev.target.closest('a')) window.open(g.getAttribute('data-go'), '_blank'); return; } // в новой вкладке
  if (g && String(window.getSelection()) && g.tagName === 'TR') return; // выделяют текст, чтобы скопировать
  if (g) { ev.preventDefault(); S.notesOpen = false; go(g.getAttribute('data-go')); return; }
  var el = ev.target.closest('[data-act]');
  if (!el) { if (S.notesOpen && !ev.target.closest('.notes')) { S.notesOpen = false; renderTop(); } return; }
  var act = el.getAttribute('data-act'), id = Number(el.getAttribute('data-id')), arg = el.getAttribute('data-arg');
  var r = S.req;
  switch (act) {
    case 'doLogin': return doLogin();
    case 'doRegister': return doRegister();
    case 'doReset': return doReset();
    case 'toLogin': return viewLogin('login');
    case 'toRegister': return viewLogin('register');
    case 'toReset': return viewLogin('reset');
    case 'demoLogin': return window.SK_DEMO.login(el.getAttribute('data-login'));
    case 'logout': return logout();
    case 'changePass': return changePass();
    case 'pushOn': el.disabled = true; return enablePush().then(function () { toast('Уведомления включены'); if (location.hash === '#/settings') viewSettings(); else viewList(); }).catch(function (e) { el.disabled = false; fail(e); });
    case 'pushOff': return disablePush().then(function () { toast('Уведомления на этом устройстве выключены'); viewSettings(); }).catch(fail);
    case 'pushLater': try { localStorage.setItem('sk_push_later', '1'); } catch (e) { /* ничего */ } var pn = $('pushNudge'); if (pn) pn.remove(); return;
    case 'staffPhone': return ask('Телефон: ' + el.getAttribute('data-name'), { input: '+7 999 123-45-67', ok: 'Сохранить' }).then(function (v) { if (v) return api('PATCH', '/staff/' + id, { phone: v }).then(function () { toast('Телефон сохранён'); viewCompanies(); }).catch(fail); });
    case 'staffAdd': return staffAdd();
    case 'staffCred': return staffCred(S.staff.filter(function (x) { return x.id === id; })[0]);
    case 'changeLogin': return changeLogin();
    case 'joinSend': return joinSend();
    case 'joinEdit': S.joinEdit = true; return viewPending();
    case 'joinBack': S.joinEdit = false; return viewPending();
    case 'decline': return ask('Отказать: ' + el.getAttribute('data-name') + '?', { text: 'Заказчик увидит причину и выберет другого менеджера', input: 'Причина, например: ваш менеджер — Татьяна', ok: 'Отказать', danger: true }).then(function (v) { if (v) return api('POST', '/companies/' + id + '/decline', { reason: v }).then(function () { toast('Отказ отправлен'); viewCompanies(); }).catch(fail); });
    case 'hintsLoad': return hintsLoad();
    case 'coPeople': return coPeople(id);
    case 'resetCode': return resetCode(id, el.getAttribute('data-name'));
    case 'reloadMe': S.me = null; return boot();
    case 'notes': S.notesOpen = !S.notesOpen; return renderTop();
    case 'readAll': return api('POST', '/notifications/read-all').then(pollNotes).catch(fail);
    case 'openNote': {
      var req = el.getAttribute('data-req');
      api('POST', '/notifications/' + id + '/read').catch(function () {}).then(pollNotes);
      S.notesOpen = false; renderTop();
      if (req) go('#/r/' + req);
      else if (isStaff()) { S.coFilter = 'pending'; go('#/companies'); }
      return;
    }
    case 'toggleSms': return api('PATCH', '/me', { smsEnabled: !S.me.smsEnabled }).then(function (x) { S.me.smsEnabled = x.smsEnabled; viewSettings(); }).catch(fail);
    case 'listTab': S.listTab = el.getAttribute('data-tab'); S.listQ = ''; if ($('listQ')) $('listQ').value = ''; fillList(); return refreshList();
    case 'listSort': {
      // первое нажатие: текст и даты доставки по возрастанию, числа и «изменена» — с больших; третье возвращает обычный порядок
      var sk = el.getAttribute('data-k'), d0 = ['name', 'status', 'want', 'managerName'].indexOf(sk) >= 0 ? 1 : -1, cur = S.listSort;
      S.listSort = !cur || cur.k !== sk ? { k: sk, d: d0 } : cur.d === d0 ? { k: sk, d: -d0 } : null;
      return fillList();
    }
    case 'cpOpen': { var cw = $('cpw' + id); cw.hidden = !cw.hidden; if (!cw.hidden) cw.querySelector('input').focus(); return; }
    case 'pickObj': S.draft.objectId = el.value ? Number(el.value) : null; return renderNew();
    case 'pickSheet': return $('sheetIn').click();
    case 'custPick': return custPick(Number(el.getAttribute('data-sku')));
    case 'delFile': S.draft.files.splice(Number(el.getAttribute('data-i')), 1); return renderNew();
    case 'delLink': S.draft.links.splice(Number(el.getAttribute('data-i')), 1); return renderNew();
    case 'custAsk': return custAsk();
    case 'delItem': S.draft.items.splice(Number(el.getAttribute('data-i')), 1); return renderNew();
    case 'submitNew': return submitNew();
    case 'status': return api('POST', '/requests/' + r.id + '/status', { to: arg }).then(function () { toast(arg === 'assembly' ? 'Заявка подтверждена и передана на сборку' : arg === 'confirm' ? 'Отправлено заказчику на подтверждение' : 'Готово'); return reloadReq(); }).catch(fail);
    case 'wantEdit': S.wantOpen = !S.wantOpen; return renderRequest();
    case 'wantSave': case 'wantClear': {
      var wd = document.querySelector('[data-want-r="date"]'), ww = document.querySelector('[data-want-r="window"]');
      var body = act === 'wantClear' ? { date: null } : { date: wd && wd.value ? wd.value : null, window: ww ? ww.value : WINDOWS[0] };
      return api('PUT', '/requests/' + r.id + '/want', body).then(function () { S.wantOpen = false; toast(body.date ? 'Желаемая доставка: ' + dmShort(body.date) + ', ' + body.window : 'Дата доставки убрана'); return reloadReq(); }).catch(fail);
    }
    case 'repeat': return api('GET', '/requests/' + r.id + '/repeat').then(function (d) {
      var dr = newDraft(); dr.objectId = d.objectId; dr.items = d.items; S.draft = dr;
      toast('Позиции заявки №' + r.id + ' перенесены в новую заявку. Проверьте количество и отправьте'); go('#/new');
    }).catch(fail);
    case 'askChange': {
      return ask('Что изменить в заявке?', { input: 'Например: убрать грунтовку, добавить 5 мешков Ротбанда', ok: 'Отправить менеджеру' }).then(function (c) {
        if (!c) return;
        return api('POST', '/requests/' + r.id + '/status', { to: 'new', comment: c }).then(function () { toast('Просьба отправлена менеджеру'); return reloadReq(); }).catch(fail);
      });
    }
    case 'cancel': return ask('Отменить заявку №' + r.id + '?', { text: 'Отменённую заявку вернуть нельзя', ok: 'Отменить заявку', cancel: 'Не отменять', danger: true }).then(function (yes) { if (yes) return api('POST', '/requests/' + r.id + '/status', { to: 'cancelled' }).then(function () { toast('Заявка отменена'); return reloadReq(); }).catch(fail); });
    case 'claim': return api('POST', '/companies/' + id + '/claim').then(function () { toast('Клиент теперь ваш'); return S.req && location.hash.indexOf('#/r/') === 0 ? reloadReq() : viewCompanies(); }).catch(fail);
    case 'approve': return api('POST', '/companies/' + id + '/approve').then(function () { toast('Компания подтверждена, заказчик получит уведомление'); viewCompanies(); }).catch(fail);
    case 'dropItem': return api('DELETE', '/requests/' + r.id + '/items/' + el.getAttribute('data-item')).then(reloadReq).catch(fail);
    case 'pickSku': if (el.getAttribute('data-item') === 'new') { document.querySelector('[data-cat="new"]').value = ''; $('ddnew').innerHTML = ''; return api('POST', '/requests/' + r.id + '/items', { skuId: Number(el.getAttribute('data-sku')) }).then(function (x) { return reloadReq().then(function () { var n = document.querySelector('[data-qty="' + x.id + '"]'); if (n) { n.focus(); n.select(); } }); }).catch(fail); }
      return api('PATCH', '/requests/' + r.id + '/items/' + el.getAttribute('data-item'), { skuId: Number(el.getAttribute('data-sku')) }).then(reloadReq).catch(fail);
    case 'selItem': S.sel[id] = !S.sel[id]; return renderRequest();
    case 'ship': {
      var ids = Object.keys(S.sel).filter(function (k) { return S.sel[k]; }).map(Number);
      var body = arg === 'sel' ? { itemIds: ids } : undefined;
      el.disabled = true;
      return api('POST', '/requests/' + r.id + '/ship', body).then(function (x) { toast('Отгрузка ' + x.shipment + (x.remaining ? ', осталось позиций: ' + x.remaining : ', заявка отгружена полностью')); S.sel = {};
        // Сборщик видит только заявки на сборке: после полной отгрузки возвращаемся к списку.
        if (!x.remaining && S.me.role === 'picker') return go('#/');
        return reloadReq(); }).catch(function (e) { el.disabled = false; fail(e); });
    }
    case 'coFilter': S.coFilter = el.getAttribute('data-f'); return renderCompanies();
    case 'pickCp': {
      var co = el.getAttribute('data-co');
      return api('POST', '/companies/' + co + '/ms-counterparty', { msId: el.getAttribute('data-cp') }).then(function (x) { toast('Связано с «' + x.counterparty.name + '»'); viewCompanies(); }).catch(fail);
    }
  }
});

document.addEventListener('change', function (ev) {
  var el = ev.target;
  if (el.hasAttribute('data-pass')) { S.draft[el.getAttribute('data-pass')] = el.value; return; }
  if (el.getAttribute('data-obj') === 'pass') { S.draft.obj.pass = el.value; $('passBox').innerHTML = passFields(S.draft); return; }
  if (el.hasAttribute('data-obj')) { S.draft.obj[el.getAttribute('data-obj')] = el.value; return; }
  if (el.hasAttribute('data-want')) { S.draft[el.getAttribute('data-want') === 'date' ? 'wantDate' : 'wantWindow'] = el.value; return; }
  if (el.hasAttribute('data-item') && el.hasAttribute('data-k')) { var it = S.draft.items[Number(el.getAttribute('data-item'))]; it[el.getAttribute('data-k')] = el.value; return; }
  if (el.hasAttribute('data-qty')) {
    if (!(Number(el.value) > 0)) { el.value = el.defaultValue; return; }
    return api('PATCH', '/requests/' + S.req.id + '/items/' + el.getAttribute('data-qty'), { qty: Number(el.value) }).then(reloadReq).catch(fail);
  }
  if (el.hasAttribute('data-price')) {
    var v = el.value.trim(); if (v === '') return;
    return api('PATCH', '/requests/' + S.req.id + '/items/' + el.getAttribute('data-price'), { price: Number(v) }).then(reloadReq).catch(fail);
  }
  var act = el.getAttribute('data-act');
  if (act === 'vat') return api('PATCH', '/requests/' + S.req.id, { vatInvoice: el.checked }).then(reloadReq).catch(function (e) { el.checked = !el.checked; fail(e); });
  if (act === 'staffRole') {
    var nr = el.value, nm = el.getAttribute('data-name');
    return ask(nm + ': должность «' + (ROLE[nr] || nr) + '»?', { text: 'Права сменятся сразу, человеку нужно будет войти заново', ok: 'Сменить должность' }).then(function (yes) {
      if (!yes) return viewCompanies();
      return api('PATCH', '/staff/' + el.getAttribute('data-id'), { role: nr }).then(function () { toast('Должность изменена'); viewCompanies(); }).catch(function (e) { fail(e); viewCompanies(); });
    });
  }
  if (act === 'reassign') { if (!el.value) return; return api('POST', '/companies/' + el.getAttribute('data-id') + '/reassign', { managerId: Number(el.value) }).then(function () { toast('Клиент передан менеджеру'); viewCompanies(); }).catch(fail); }
  if (act === 'coVat') return api('PATCH', '/companies/' + el.getAttribute('data-id'), { vatInvoice: el.checked }).then(function () { toast(el.checked ? 'Новые заявки клиента будут со счётом с НДС' : 'Счёт с НДС выключен'); }).catch(function (e) { el.checked = !el.checked; fail(e); });
});

document.addEventListener('input', function (ev) {
  var el = ev.target;
  if (el.id === 'listQ') { S.listQ = el.value; return fillList(); }
  if (el.id === 'coQ') { S.coQ = el.value; return fillCompanies(); }
  if (el.hasAttribute('data-cat')) return catalogSearch(el);
  if (el.id === 'custCat') return custCatalogSearch(el);
  if (el.hasAttribute('data-cp')) return cpSearch(el);
  if (el.hasAttribute('data-pass')) { S.draft[el.getAttribute('data-pass')] = el.value; return; }
  if (el.hasAttribute('data-obj')) { S.draft.obj[el.getAttribute('data-obj')] = el.value; return; }
  if (el.hasAttribute('data-item') && el.hasAttribute('data-k')) { S.draft.items[Number(el.getAttribute('data-item'))][el.getAttribute('data-k')] = el.value; return; }
});

document.addEventListener('keydown', function (ev) {
  if (ev.key !== 'Enter') return;
  var id = ev.target.id;
  if ((id === 'pass' || id === 'pass2' || id === 'login') && S.login && !S.me) { ev.preventDefault(); if (S.login.step === 'login') doLogin(); else if (S.login.step === 'register') doRegister(); else doReset(); }
  if (ev.target.hasAttribute('data-price')) { ev.preventDefault(); nextField(ev.target); }
});
// Enter в цене — к следующей позиции, где ещё нет цены (сама цена сохраняется при уходе из поля).
function nextField(el) {
  var l = Array.prototype.slice.call(document.querySelectorAll('[data-price]')), i = l.indexOf(el);
  var n = l.slice(i + 1).concat(l.slice(0, i)).filter(function (x) { return !x.value; })[0];
  if (n && n.disabled) n = document.querySelector('[data-cat="' + n.getAttribute('data-price') + '"]');
  if (n) n.focus(); else el.blur();
}
// Списки поиска с клавиатуры: стрелки выбирают, Enter берёт (без выбора — первый товар), Esc закрывает.
document.addEventListener('keydown', function (ev) {
  var t = ev.target;
  if (ev.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !t.isContentEditable && !document.querySelector('.modal-bg')) {
    var f = $('listQ') || $('coQ') || $('custCat') || $('lgQ'); if (f) { ev.preventDefault(); f.focus(); f.select(); } return;
  }
  if (ev.key === 'Escape' && (t.id === 'listQ' || t.id === 'coQ') && t.value) { ev.preventDefault(); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); return; }
  var p = t.closest && t.tagName === 'INPUT' && t.closest('.pick'); if (!p) return;
  var dd = p.querySelector('.dd');
  if (ev.key === 'Enter') ev.preventDefault();
  if (!dd) return;
  if (ev.key === 'Escape') { dd.parentNode.innerHTML = ''; return; }
  var it = Array.prototype.slice.call(dd.querySelectorAll('[data-act]')), i = it.findIndex(function (x) { return x.classList.contains('cur'); });
  if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
    ev.preventDefault(); if (!it.length) return;
    if (i >= 0) it[i].classList.remove('cur');
    i = ev.key === 'ArrowDown' ? (i + 1) % it.length : (i <= 0 ? it.length : i) - 1;
    it[i].classList.add('cur'); it[i].scrollIntoView({ block: 'nearest' });
  } else if (ev.key === 'Enter' && dd.parentNode.getAttribute('data-q') === t.value.trim()) {
    // контрагента без явного выбора не связываем: ошибка здесь дорого стоит
    var c = i >= 0 ? it[i] : t.hasAttribute('data-cp') ? null : it[0]; if (c) c.click();
  }
});

// ---------- общие: окно с полями и загрузка файла во вложения заявки (логистика, претензии) ----------
function modal(title, body, okLabel, onOk) {
  var bg = document.createElement('div'); bg.className = 'modal-bg';
  bg.innerHTML = '<div class="modal"><h1 style="font-size:19px;margin:0 0 10px">' + esc(title) + '</h1>' + body +
    '<div class="btns" style="justify-content:flex-end"><button class="btn" data-m="no">Отмена</button>' + (okLabel ? '<button class="btn pri" data-m="ok">' + esc(okLabel) + '</button>' : '') + '</div></div>';
  document.body.appendChild(bg);
  bg.addEventListener('click', function (e) {
    var b = e.target.closest('[data-m]');
    if (e.target === bg || (b && b.getAttribute('data-m') === 'no')) return bg.remove();
    if (b && b.getAttribute('data-m') === 'ok') { var p = onOk(bg); if (p && p.then) p.then(function (ok) { if (ok !== false) bg.remove(); }); else if (p !== false) bg.remove(); }
  });
  var f = bg.querySelector('input,textarea,select'); if (f) f.focus();
  return bg;
}
function upload(requestId, file) {
  var prep = /^image\//.test(file.type) && !/gif/.test(file.type) ? shrinkImage(file).then(function (b) { return { blob: b, type: 'image/jpeg', name: (file.name || 'фото').replace(/\.\w+$/, '') + '.jpg' }; }, function () { return { blob: file, type: file.type, name: file.name }; })
    : Promise.resolve({ blob: file, type: file.type || 'application/octet-stream', name: file.name || 'файл' });
  return prep.then(function (f) {
    if (f.blob.size > MAX_FILE) throw new Error('Файл больше 25 МБ: ' + f.name);
    var hdr = { Authorization: 'Bearer ' + S.token, 'Content-Type': 'application/octet-stream', 'X-File-Type': f.type };
    var okJson = function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(ERR[j.error] || 'Не удалось загрузить файл'); return j; }); };
    var send = function (a, from) {
      if (from >= f.blob.size) return a;
      return net('/attachments/' + a.id + '/append?offset=' + from, { method: 'POST', headers: hdr, body: f.blob.slice(from, from + CHUNK) }, 120000).then(okJson).then(function (x) { return send(a, x.received); });
    };
    return net('/requests/' + requestId + '/attachments?name=' + encodeURIComponent(f.name) + '&total=' + f.blob.size, { method: 'POST', headers: hdr, body: f.blob.slice(0, CHUNK) }, 120000)
      .then(okJson).then(function (a) { return send(a, a.received); }).then(function (a) { return { id: a.id, kind: /^video/.test(f.type) ? 'video' : /^image/.test(f.type) ? 'photo' : 'file', url: URL.createObjectURL(f.blob) }; });
  });
}

route();
