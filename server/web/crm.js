/* SpaceKit · Заявки — сводка руководителя и менеджера, памятка по должностям.
   Подключается после app.js и пользуется его помощниками (api, esc, ic, toast, money, when, S …). */
'use strict';

var CRM = (function () {
  var C = { period: 'month', manager: '' };
  var PERIODS = [['month', 'Этот месяц'], ['prev', 'Прошлый месяц'], ['week', '7 дней'], ['quarter', '90 дней'], ['year', 'С начала года']];
  var PIPE = ['new', 'work', 'confirm', 'assembly', 'partial'];

  function today() { return new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10); }
  function addDays(d, n) { return new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10); }
  function dm(d) { return d.slice(8, 10) + '.' + d.slice(5, 7); }
  function range(p) {
    var t = today();
    if (p === 'prev') { var first = t.slice(0, 8) + '01', end = addDays(first, -1); return [end.slice(0, 8) + '01', end]; }
    if (p === 'week') return [addDays(t, -6), t];
    if (p === 'quarter') return [addDays(t, -89), t];
    if (p === 'year') return [t.slice(0, 5) + '01-01', t];
    return [t.slice(0, 8) + '01', t];
  }
  function kpi(label, v, sub, cls) { return '<div class="card lg-kpi' + (cls ? ' ' + cls : '') + '"><div class="xs">' + label + '</div><div class="lg-kv">' + v + '</div>' + (sub ? '<div class="xs">' + sub + '</div>' : '') + '</div>'; }
  function delta(cur, prev) {
    if (!prev) return cur ? 'в прошлом периоде 0' : '';
    var p = Math.round(((cur - prev) / prev) * 100);
    return '<span style="color:var(--' + (p >= 0 ? 'ok' : 'bad') + ')">' + (p >= 0 ? '+' : '') + p + '%</span> к прошлому периоду';
  }
  function mins(m) { if (m == null) return '—'; if (m < 60) return m + ' мин'; var h = m / 60; return h < 48 ? (Math.round(h * 10) / 10).toLocaleString('ru-RU') + ' ч' : Math.round(h / 24) + ' дн'; }
  function hours(h) { return h < 48 ? h + ' ч' : Math.floor(h / 24) + ' дн'; }
  function pct(a, b) { return b ? Math.round((a / b) * 100) + '%' : '—'; }
  function loading() { $('app').innerHTML = '<div class="wrap wide loading"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>'; }

  function viewStats() {
    loading();
    var r = range(C.period), q = '/stats/sales?from=' + r[0] + '&to=' + r[1] + (C.manager ? '&manager=' + C.manager : '');
    var mg = S.me.role === 'admin' && !S.managers ? api('GET', '/staff/managers').then(function (l) { S.managers = l; }).catch(function () {}) : Promise.resolve();
    Promise.all([api('GET', q), mg]).then(function (x) { render(x[0]); }).catch(fail);
  }

  function render(d) {
    var admin = S.me.role === 'admin', m = d.money, f = d.funnel;
    var h = '<div class="wrap wide"><div class="row" style="flex-wrap:wrap;gap:8px"><h1 class="sp">Сводка' + (admin ? '' : ' по моим клиентам') + '</h1>' +
      '<select class="inp" style="width:auto" data-crm="period">' + PERIODS.map(function (p) { return '<option value="' + p[0] + '"' + (C.period === p[0] ? ' selected' : '') + '>' + p[1] + '</option>'; }).join('') + '</select>' +
      (admin ? '<select class="inp" style="width:auto" data-crm="manager"><option value="">Все менеджеры</option>' + (S.managers || []).map(function (x) { return '<option value="' + x.id + '"' + (String(C.manager) === String(x.id) ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') + '</select>' : '') + '</div>' +
      '<p class="xs" style="margin-top:4px">' + dm(d.from) + '–' + dm(d.to) + '. Подтверждённые заявки: заказчик подтвердил или менеджер согласовал, без отменённых. Сравнение с ' + dm(d.prevFrom) + '–' + dm(d.prevTo) + '.</p>';

    h += '<h2>Деньги</h2><div class="lg-kpis">' +
      kpi('Подтверждено заявок на', money(m.sum), delta(m.sum, d.prev.sum), m.sum ? 'ok' : '') +
      kpi('Подтверждённых заявок', m.count, delta(m.count, d.prev.count)) +
      kpi('Средний чек', m.avg != null ? money(m.avg) : '—', d.prev.avg != null ? 'было ' + money(d.prev.avg) : '') +
      kpi('Отгружено на', money(d.shipped)) + '</div>';

    var pipeSum = d.pipeline.reduce(function (a, p) { return a + p.sum; }, 0);
    h += '<h2>В работе сейчас</h2><div class="lg-kpis">' + PIPE.map(function (s) {
      var p = d.pipeline.filter(function (x) { return x.status === s; })[0] || { count: 0, sum: 0 };
      return kpi(ST[s], p.count, p.sum ? money(p.sum) : '');
    }).join('') + kpi('Всего в работе', money(pipeSum)) + '</div>';

    h += '<h2>Воронка заявок за период</h2><div class="card">' + funnelRow('Создано', f.created, f.created) + funnelRow('Отправлено на подтверждение', f.sent, f.created) +
      funnelRow('Подтверждено', f.confirmed, f.created) + funnelRow('Отгружено полностью', f.shipped, f.created) + funnelRow('Отменено', f.cancelled, f.created, true) + '</div>';

    var rp = d.response;
    h += '<h2>Скорость</h2><div class="lg-kpis">' +
      kpi('Первый ответ менеджера', mins(rp.medianMin), 'медиана: взял в работу или написал', rp.medianMin != null && rp.medianMin > 30 ? 'warn' : '') +
      kpi('Ответили за 30 минут', rp.within30 != null ? rp.within30 + '%' : '—', 'считается и ночное время') +
      kpi('Ждут ответа', rp.waiting, '', rp.waiting ? 'warn' : 'ok') +
      kpi('От заявки до отгрузки', d.cycleDays != null ? String(d.cycleDays).replace('.', ',') + ' дн' : '—', 'медиана') + '</div>';

    h += '<h2>Зависшие заявки</h2><p class="xs">Новая дольше ' + d.stuckHours.new + ' ч без ответа, в работе дольше ' + d.stuckHours.work + ' ч, на подтверждении дольше ' + d.stuckHours.confirm + ' ч, на сборке дольше ' + d.stuckHours.assembly + ' ч. Менеджеру приходит напоминание (днём).</p>';
    h += d.stuck.length ? '<div class="list">' + d.stuck.map(function (s) {
      return '<div class="card" data-go="#/r/' + s.id + '"><div class="row"><b class="sp">№' + s.id + ' · ' + esc(s.company) + '</b>' + pill(s.status) + '<span class="tag warn">' + hours(s.hours) + '</span></div>' +
        '<div class="xs">' + (admin ? esc(s.manager || 'клиента никто не ведёт') + ' · ' : '') + (s.sum ? money(s.sum) : 'без цен') + '</div></div>';
    }).join('') + '</div>' : '<div class="empty">Зависших нет</div>';

    if (d.managers) {
      h += '<h2>Менеджеры</h2><div class="card" style="overflow-x:auto"><table><tr><th>Менеджер</th><th class="num">Клиентов</th><th class="num">Заявок</th><th class="num">Подтверждено</th><th class="num">Сумма</th><th class="num">Средний чек</th><th class="num">Ответ</th><th class="num">Зависло</th></tr>' +
        d.managers.map(function (x) {
          return '<tr data-crm-mgr="' + x.id + '" style="cursor:pointer"><td>' + esc(x.name) + '</td><td class="num">' + x.clients + '</td><td class="num">' + x.created + '</td><td class="num">' + x.confirmed + '</td><td class="num"><b>' + money(x.sum) + '</b></td><td class="num">' + (x.avg != null ? money(x.avg) : '—') + '</td><td class="num">' + mins(x.responseMin) + '</td><td class="num">' + (x.stuck ? '<span class="tag warn">' + x.stuck + '</span>' : '0') + '</td></tr>';
        }).join('') + '</table></div>';
    }

    h += '<h2>Давно не заказывали</h2><p class="xs">Больше ' + d.sleepDays + ' дней без новых заявок. Позвоните: возможно, ушли к другому поставщику.</p>';
    h += d.sleeping.length ? '<div class="card" style="overflow-x:auto"><table><tr><th>Клиент</th>' + (admin ? '<th>Менеджер</th>' : '') + '<th>Последняя заявка</th><th class="num">Заявок</th><th class="num">На сумму</th></tr>' + d.sleeping.map(function (c) {
      return '<tr><td>' + esc(c.name) + '</td>' + (admin ? '<td>' + esc(c.manager || '—') + '</td>' : '') + '<td>' + when(c.last) + ' · ' + c.days + ' дн. назад</td><td class="num">' + c.orders + '</td><td class="num">' + money(c.total) + '</td></tr>';
    }).join('') + '</table></div>' : '<div class="empty">Все клиенты заказывали недавно</div>';

    if (window.LG) h += '<div class="btns"><button class="btn sm" data-go="#/debts">Долги заказчиков</button>' + (admin ? '<button class="btn sm" data-go="#/log/panel">Панель логистики</button>' : '') + '</div>';
    $('app').innerHTML = h + '</div>';
  }
  function funnelRow(label, n, all, bad) {
    var w = all && n ? Math.max(2, Math.round((n / all) * 100)) : 0;
    return '<div style="padding:5px 0"><div class="row"><span class="sp">' + label + '</span><b>' + n + '</b><span class="xs" style="min-width:44px;text-align:right">' + pct(n, all) + '</span></div>' +
      '<div class="crm-bar"><i style="width:' + w + '%' + (bad ? ';background:var(--bad)' : '') + '"></i></div></div>';
  }

  document.addEventListener('change', function (ev) {
    var k = ev.target.getAttribute && ev.target.getAttribute('data-crm');
    if (!k) return;
    C[k] = ev.target.value;
    viewStats();
  });
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-crm-mgr]');
    if (!t) return;
    C.manager = t.getAttribute('data-crm-mgr');
    viewStats();
  });

  function nav(me) {
    return me.role === 'admin' || me.role === 'manager' ? [['#/stats', 'Сводка']] : [];
  }
  // ---------- памятка по должностям ----------
  var HELP = [
    ['customer', 'Заказчик', [
      '<b>Новая заявка.</b> В поле «Каталог, список, смета, фото или ссылка» начните писать название, например «ротбанд», и выберите товар из нашего каталога. Можно вставить список строками («Ротбанд 30 кг — 10 шт»), ссылку на товар любого магазина или загрузить файл скрепкой: смету Петровича (.xls), фото списка, PDF.',
      'Смета Петровича: на сайте Петровича «Сохранить смету» → «Сметы» → смета → «Скачать», полученный файл загрузите скрепкой или перетащите в поле.',
      'Проверьте количество, выберите объект (или заполните новый), укажите, когда привезти, и нажмите «Отправить заявку».',
      'Менеджер подберёт товары и цены. Когда заявка станет «На подтверждении», проверьте её и нажмите «Подтвердить» или «Попросить изменить».',
      'Дальше сборка и доставка: в приложение придут уведомления о выезде машины (с номером и телефоном водителя) и о доставке с фото.',
      '«Переписка» в заявке: вопросы менеджеру, фото, файлы, голосовые сообщения.',
      '«Повторить заказ» в любой прошлой заявке переносит её товары в новую: поменяйте количество и отправьте.',
      '<b>Уведомления на телефон:</b> Настройки → включить уведомления. На iPhone сначала добавьте приложение на экран «Домой» (Поделиться → На экран «Домой») и откройте его оттуда.',
      'Забыли пароль: на экране входа «Забыли пароль?», одноразовый код даст ваш менеджер.',
    ]],
    ['manager', 'Менеджер', [
      '<b>Заявки.</b> Новая заявка → «Взять в работу». У каждой позиции подберите товар из каталога МойСклад: поиском, кнопкой «Подобрать» у подсказки или проверьте автоподбор («подобрано автоматически, проверьте» → «Верно»). Поставьте цену.',
      '«Отправить на подтверждение» доступно, когда у всех позиций есть товар и цена, а компания связана с контрагентом МойСклад. Заказчик увидит цены только с этого момента.',
      'Заказчик подтвердил сам или по телефону («Согласовано с клиентом») → заявка уходит на сборку, в МойСклад создаётся заказ.',
      '<b>Клиенты:</b> подтвердите новую компанию, свяжите её с контрагентом МойСклад, отметьте «счёт с НДС», если клиент берёт счёт с НДС. Клиента без менеджера можно «Взять клиента».',
      'Заказчик забыл пароль: «Клиенты» → «Люди и пароли» → код сброса. Отправьте код заказчику в WhatsApp, он действует сутки.',
      '<b>Сводка:</b> деньги за период, воронка, скорость ответа, зависшие заявки и клиенты, которые давно не заказывали. О зависшей заявке напоминание приходит само (днём).',
      '<b>Долги:</b> по отгрузкам МойСклад, красный — неделя и больше без оплаты.',
    ]],
    ['admin', 'Руководитель (админ)', [
      'Видит всё, что менеджер, по всем клиентам.',
      '<b>Сотрудники</b> (в разделе «Клиенты»): добавить сотрудника с должностью, сменить должность, телефон, выдать код сброса пароля.',
      'Передать клиента другому менеджеру — выбор менеджера в строке клиента. Загрузить список «менеджер;клиент» для автоматического назначения новых клиентов.',
      '<b>Сводка</b> по всем менеджерам: нажмите строку менеджера, чтобы посмотреть только его клиентов. Панель логистики и долги — оттуда же.',
    ]],
    ['logist', 'Логист и кладовщик', [
      '<b>Логистика → День.</b> Слева заявки, которые ждут доставки; метка с датой — пожелание заказчика (красная — дата прошла). Отметьте заявки и машины → «Распределить по машинам» (порядок объезда посчитается сам) или «Рейс вручную».',
      'В рейсе: переставить точки, «Лучший порядок», поставить точку на карте (ссылкой из Яндекс Карт), «Пропуск» — готовый текст с машиной и водителем для WhatsApp, «Самовывоз», маршрут в Яндекс Картах и водителю в WhatsApp.',
      'Отгрузка — в заявке кнопкой «Отгрузить» (или отметить позиции → «Отгрузить выбранные»). Сменой статуса отгрузить нельзя.',
      '<b>Панель</b> — сегодня и за месяц, <b>Архив</b> — доставки с фото и номерами отгрузок, <b>Деньги</b> — зарплата водителей и наёмные, <b>Машины и водители</b> — водители, машины, ставки, адрес склада. Таблицы можно скачать для Excel.',
    ]],
    ['driver', 'Водитель', [
      '«Мои рейсы» → «Выехал»: заказчики получат уведомление с машиной и вашим телефоном.',
      'По точке: «Навигатор», «Позвонить», «Приехал», затем «Сдать товар»: фото или видео обязательно, кто принял. Если довезли не всё или не смогли — выберите причину.',
      'В конце дня «Завершить рейс» и пробег по одометру.',
    ]],
  ];
  function viewHelp() {
    var r = S.me.role, mine = r === 'picker' ? 'logist' : r;
    var list = r === 'admin' ? HELP : HELP.filter(function (x) { return x[0] === mine || (r === 'manager' && x[0] === 'customer'); });
    var h = '<div class="wrap"><h1>Как пользоваться</h1>' + list.map(function (x) {
      return '<details class="card crm-help"' + (x[0] === mine ? ' open' : '') + '><summary><b>' + x[1] + '</b></summary><ol>' + x[2].map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ol></details>';
    }).join('') + '<p class="xs">Вопрос или что-то не работает — напишите руководителю.</p></div>';
    $('app').innerHTML = h;
  }

  function route(h) {
    var r = S.me.role;
    if (h === '/stats' && (r === 'admin' || r === 'manager')) { viewStats(); return true; }
    if (h === '/help') { viewHelp(); return true; }
    return false;
  }
  return { route: route, nav: nav };
})();
