/* SpaceKit · Заявки — сводка руководителя и менеджера, памятка по должностям.
   Подключается после app.js и пользуется его помощниками (api, esc, ic, toast, money, when, S …). */
'use strict';

Object.assign(ERR, {
  not_delivered: 'Претензию можно отправить после отгрузки или доставки', text_required: 'Опишите, что случилось', photo_required: 'Приложите фото или видео',
  purchases_changed: 'По этой заявке в МойСклад уже что-то изменилось. Список обновлён, проверьте и повторите', bad_purchase: 'Проверьте поставщиков и товары', too_much: 'Принимаете больше, чем заказано. Лишнее добавьте в заказ поставщику в МойСклад', no_ms_order: 'Закупка доступна после подтверждения заявки',
  internal_form: 'Эту форму заказчику отправить нельзя: она внутренняя или в ней виден НДС', not_confirmed: 'Документы можно отправить после подтверждения заявки',
  resolution_required: 'Напишите, как решили или почему отклоняете', bad_items: 'Товар не найден в заявке', bad_attachment: 'Файл не найден, загрузите ещё раз',
});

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

    h += '<div class="two"><div><h2>Воронка заявок за период</h2><div class="card">' + funnelRow('Создано', f.created, f.created) + funnelRow('Отправлено на подтверждение', f.sent, f.created) +
      funnelRow('Подтверждено', f.confirmed, f.created) + funnelRow('Отгружено полностью', f.shipped, f.created) + funnelRow('Отменено', f.cancelled, f.created, true) + '</div>';

    var rp = d.response;
    h += '</div><div><h2>Скорость</h2><div class="lg-kpis">' +
      kpi('Первый ответ менеджера', mins(rp.medianMin), 'медиана: взял в работу или написал', rp.medianMin != null && rp.medianMin > 30 ? 'warn' : '') +
      kpi('Ответили за 30 минут', rp.within30 != null ? rp.within30 + '%' : '—', 'считается и ночное время') +
      kpi('Ждут ответа', rp.waiting, '', rp.waiting ? 'warn' : 'ok') +
      kpi('От заявки до отгрузки', d.cycleDays != null ? String(d.cycleDays).replace('.', ',') + ' дн' : '—', 'медиана') + '</div>';

    var cl = d.claims;
    if (cl) h += '<h2>Претензии</h2><div class="lg-kpis">' + kpi('Открытых сейчас', cl.open, '', cl.open ? 'warn' : 'ok') + kpi('Поступило за период', cl.created) +
      cl.byKind.map(function (k) { return kpi(k.label, k.count); }).join('') + '</div>' + (cl.open ? '<div class="btns" style="margin-top:0"><button class="btn sm" data-go="#/claims">Открыть претензии</button></div>' : '');
    h += '</div></div><h2>Зависшие заявки</h2><p class="xs">Новая дольше ' + d.stuckHours.new + ' ч без ответа, в работе дольше ' + d.stuckHours.work + ' ч, на подтверждении дольше ' + d.stuckHours.confirm + ' ч, на сборке дольше ' + d.stuckHours.assembly + ' ч. Менеджеру приходит напоминание (днём).</p>';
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

  // ---------- претензии ----------
  var CL_KINDS = [['damaged', 'Повреждён товар'], ['wrong', 'Привезли не тот товар'], ['missing', 'Привезли не всё'], ['other', 'Другое']];
  var CL_ST = { open: 'Новая', work: 'В работе', resolved: 'Решена', rejected: 'Отклонена' };
  var CL_CLS = { open: 'new', work: 'work', resolved: 'shipped', rejected: 'cancelled' };
  var CL = { reqId: null, list: null, tab: 'active', page: null };
  function handler(r) { var me = S.me; return me.status === 'approved' && (['admin', 'logist', 'picker'].indexOf(me.role) >= 0 || (me.role === 'manager' && (!r || r.managerId === me.id))); }
  function creator(r) { var me = S.me; return me.role === 'customer' || me.role === 'admin' || me.role === 'logist' || (me.role === 'manager' && r.managerId === me.id); }
  function delivered(r) { return r.status === 'partial' || r.status === 'shipped'; }
  function claimCard(c, withReq) {
    var h = '<div class="card claim"><div class="row"><b class="sp">' + (withReq ? '<a href="#/r/' + c.requestId + '">№' + c.requestId + ' · ' + esc(c.companyName) + '</a> · ' : '') + 'Претензия №' + c.id + ' · ' + esc(c.kindLabel) + '</b>' +
      '<span class="pill p-' + CL_CLS[c.status] + '">' + CL_ST[c.status] + '</span></div>' +
      '<div class="xs">' + esc(c.author) + ' · ' + when(c.createdAt) + (withReq && c.managerName ? ' · менеджер ' + esc(c.managerName) : '') + '</div>' +
      '<div style="margin:6px 0;white-space:pre-wrap">' + esc(c.text) + '</div>' +
      (c.items.length ? '<div class="xs">' + c.items.map(function (i) { return esc(i.name) + (i.qty != null ? ' — ' + qtyFmt(i.qty) + ' ' + esc(i.unit || '') : ''); }).join('<br>') + '</div>' : '') +
      (c.media.length ? '<div class="lg-shots">' + c.media.map(function (m) { return m.kind === 'photo' ? '<img class="ph" data-att="' + m.id + '" alt="фото">' : m.kind === 'video' ? '<video controls playsinline preload="metadata" data-att="' + m.id + '"></video>' : '<span class="tag">' + esc(m.name) + '</span>'; }).join('') + '</div>' : '') +
      (c.resolution ? '<div class="note' + (c.status === 'rejected' ? ' warn' : '') + '" style="margin:8px 0 0">' + (c.status === 'resolved' ? 'Решение' : c.status === 'rejected' ? 'Отказ' : 'Ответ') + (c.resolver ? ' (' + esc(c.resolver) + ')' : '') + ': ' + esc(c.resolution) + '</div>' : '');
    if ((c.status === 'open' || c.status === 'work') && handler(withReq ? null : S.req)) {
      h += '<div class="btns" style="margin-top:8px">' + (c.status === 'open' ? '<button class="btn sm" data-claim-act="work" data-id="' + c.id + '">Взять в работу</button>' : '') +
        '<button class="btn sm pri" data-claim-act="resolved" data-id="' + c.id + '">Решить</button><button class="btn sm" data-claim-act="rejected" data-id="' + c.id + '">Отклонить</button></div>';
    }
    return h + '</div>';
  }
  function claimsHtml(r) {
    var list = CL.reqId === r.id ? CL.list : null;
    var can = delivered(r) && creator(r);
    if (!can && !(list && list.length)) return '';
    var h = '<h2>Претензии</h2>';
    if (list) h += list.map(function (c) { return claimCard(c, false); }).join('');
    if (can) h += '<div class="btns" style="margin-top:6px"><button class="btn sm" data-claim-act="new">' + (S.me.role === 'customer' ? 'Сообщить о проблеме с доставкой' : 'Претензия от клиента') + '</button></div>';
    return h;
  }
  function afterRender(r) {
    var box = $('claimsBox');
    if (CL.reqId !== r.id) {
      CL.reqId = r.id; CL.list = null;
      api('GET', '/requests/' + r.id + '/claims').then(function (l) { if (!S.req || S.req.id !== r.id) return; CL.list = l; var b = $('claimsBox'); if (b) { b.innerHTML = claimsHtml(S.req); loadMedia(b); } }).catch(function () {});
    }
    if (box) loadMedia(box);
  }
  function reloadClaims() {
    if (CL.page) return viewClaims();
    if (!S.req) return;
    CL.reqId = null;
    reloadReq();
  }
  function newClaim() {
    var r = S.req, files = [];
    var items = r.items.map(function (it) {
      return '<label class="cl-it"><input type="checkbox" data-ci="' + it.id + '"><span class="sp">' + esc(it.skuName || it.name) + '<span class="xs" style="display:block">в заявке ' + qtyFmt(it.qty) + ' ' + esc(it.unit || '') + '</span></span>' +
        '<input class="inp" type="number" min="0" step="any" data-cq="' + it.id + '" placeholder="кол-во"></label>';
    }).join('');
    var bg = modal('Претензия по заявке №' + r.id,
      '<div class="f"><label>Что случилось</label><select id="clKind">' + CL_KINDS.map(function (k) { return '<option value="' + k[0] + '">' + k[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="f"><label>Опишите <i>*</i></label><textarea id="clText" rows="3" placeholder="Например: у трёх листов гипсокартона отбиты углы"></textarea></div>' +
      '<div class="f"><label>Каких товаров касается (если нужно, укажите количество)</label><div class="card" style="max-height:220px;overflow:auto;padding:6px 10px">' + items + '</div></div>' +
      '<div class="f"><label id="clPhL">Фото или видео <i>*</i></label><div class="lg-shots" id="clShots"></div>' +
      '<label class="btn sm" style="display:inline-block">' + ic('clip') + 'Снять или выбрать<input type="file" id="clFile" accept="image/*,video/*" multiple style="display:none"></label> <span class="xs" id="clUp"></span></div>',
      'Отправить', function () {
        var kind = bg.querySelector('#clKind').value, text = bg.querySelector('#clText').value.trim();
        if (!text) { toast('Опишите, что случилось', true); return false; }
        if (bg.querySelector('#clUp').textContent) { toast('Дождитесь загрузки файлов', true); return false; }
        if ((kind === 'damaged' || kind === 'wrong') && !files.length) { toast('Приложите фото или видео', true); return false; }
        var sel = Array.prototype.slice.call(bg.querySelectorAll('[data-ci]:checked')).map(function (x) {
          var id = Number(x.getAttribute('data-ci')), q = Number((bg.querySelector('[data-cq="' + id + '"]') || {}).value);
          return q > 0 ? { id: id, qty: q } : { id: id };
        });
        return api('POST', '/requests/' + r.id + '/claims', { kind: kind, text: text, items: sel, attachmentIds: files.map(function (f) { return f.id; }) })
          .then(function (x) { toast('Претензия №' + x.id + ' отправлена' + (S.me.role === 'customer' ? ' менеджеру' : '')); S.chat = null; loadChat(true); reloadClaims(); }, function (e) { fail(e); return false; });
      });
    bg.querySelector('#clKind').addEventListener('change', function (e) {
      bg.querySelector('#clPhL').innerHTML = e.target.value === 'damaged' || e.target.value === 'wrong' ? 'Фото или видео <i>*</i>' : 'Фото или видео (если есть)';
    });
    bg.addEventListener('input', function (e) { var q = e.target.getAttribute('data-cq'); if (q && e.target.value) { var c = bg.querySelector('[data-ci="' + q + '"]'); if (c) c.checked = true; } });
    bg.querySelector('#clFile').addEventListener('change', function (e) {
      var list = Array.prototype.slice.call(e.target.files || []); e.target.value = '';
      var chain = Promise.resolve();
      list.forEach(function (file, i) {
        chain = chain.then(function () {
          bg.querySelector('#clUp').textContent = 'Загрузка ' + (i + 1) + ' из ' + list.length + '…';
          return upload(r.id, file).then(function (x) {
            files.push(x);
            bg.querySelector('#clShots').insertAdjacentHTML('beforeend', x.kind === 'photo' ? '<img src="' + x.url + '" alt="">' : x.kind === 'video' ? '<video src="' + x.url + '" muted playsinline></video>' : '<span class="tag">файл</span>');
          });
        });
      });
      chain.catch(fail).then(function () { bg.querySelector('#clUp').textContent = ''; });
    });
  }
  function claimAct(act, id) {
    if (act === 'new') return newClaim();
    if (act === 'work') return api('PATCH', '/claims/' + id, { status: 'work' }).then(function () { toast('Претензия в работе, заказчик получил уведомление'); reloadClaims(); }).catch(fail);
    var ok = act === 'resolved';
    return ask(ok ? 'Как решили претензию №' + id + '?' : 'Почему отклоняете претензию №' + id + '?', { input: ok ? 'Например: заменим 3 листа в следующей доставке' : 'Например: на фото при приёмке повреждений нет', ok: ok ? 'Решена' : 'Отклонить', danger: !ok }).then(function (t) {
      if (!t) return;
      return api('PATCH', '/claims/' + id, { status: act, resolution: t }).then(function () { toast('Готово, заказчик получил ответ'); if (S.req && !CL.page) { S.chat = null; loadChat(true); } reloadClaims(); }).catch(fail);
    });
  }
  function viewClaims() {
    CL.page = true;
    loading();
    api('GET', '/claims?status=' + CL.tab).then(function (l) {
      var h = '<div class="wrap wide"><h1>Претензии</h1><div class="tabs"><button data-claim-tab="active" class="' + (CL.tab === 'active' ? 'on' : '') + '">Открытые</button><button data-claim-tab="closed" class="' + (CL.tab === 'closed' ? 'on' : '') + '">Закрытые</button></div>' +
        (l.length ? l.map(function (c) { return claimCard(c, true); }).join('') : '<div class="empty">' + (CL.tab === 'active' ? 'Открытых претензий нет' : 'Закрытых претензий пока нет') + '</div>');
      $('app').innerHTML = h + '</div>';
      loadMedia($('app'));
    }).catch(fail);
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-claim-act],[data-claim-tab]');
    if (!t) return;
    if (t.hasAttribute('data-claim-tab')) { CL.tab = t.getAttribute('data-claim-tab'); return viewClaims(); }
    claimAct(t.getAttribute('data-claim-act'), Number(t.getAttribute('data-id')));
  });

  // ---------- документы: печатные формы МойСклад ----------
  var FM = { key: null, docs: null, at: 0 };
  function fmKey(r) { return r.id + ':' + r.status + ':' + (r.msOrder || '') + ':' + (r.shipments || []).length; }
  function formsHtml(r) {
    var docs = FM.key === fmKey(r) ? FM.docs : null;
    if (!docs || !docs.length) return '';
    var send = S.me.role !== 'picker' && ['assembly', 'partial', 'shipped'].indexOf(r.status) >= 0;
    return '<h2>Документы</h2>' + docs.map(function (d) {
      return '<div class="card doc" style="margin-bottom:8px"' + (d.sum === undefined ? '' : ' data-sum="' + d.sum + '" data-order-sum="' + d.orderSum + '"') + '><b>' + esc(d.title) + '</b>' + (d.sum === undefined ? '' : ' <span class="xs">на сумму ' + money(d.sum) + '</span>') + '<div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap">' +
        '<select class="inp" data-form-sel="' + esc(d.key) + '" style="flex:1 1 200px;min-width:0">' + d.forms.map(function (f) { return '<option value="' + esc(f.id) + '" data-ext="' + (f.forCustomer ? 1 : 0) + '">' + esc(f.name) + (f.vat ? ' (с НДС)' : f.forCustomer ? '' : ' (внутренний)') + '</option>'; }).join('') + '</select>' +
        '<button class="btn sm pri" data-form-act="print" data-doc="' + esc(d.key) + '">Открыть и напечатать</button>' +
        (send ? '<button class="btn sm" data-form-act="send" data-doc="' + esc(d.key) + '">Отправить заказчику</button>' : '') + '</div></div>';
    }).join('');
  }
  function syncSend(sel) {
    var b = sel.closest('.doc').querySelector('[data-form-act="send"]'), o = sel.options[sel.selectedIndex];
    if (b) b.style.display = o && o.getAttribute('data-ext') === '1' ? '' : 'none';
  }
  function loadForms(r) {
    var k = fmKey(r);
    // Счёт могли выставить в МойСклад уже после открытия заявки, поэтому список через минуту обновляем.
    if (FM.key === k && Date.now() - FM.at < 60000) { document.querySelectorAll('[data-form-sel]').forEach(syncSend); return; }
    if (FM.key !== k) FM.docs = null;
    FM.key = k; FM.at = Date.now();
    if (!r.msOrder && !(r.shipments || []).length) return;
    api('GET', '/requests/' + r.id + '/forms').then(function (l) {
      if (FM.key !== k) return;
      FM.docs = l; var b = $('formsBox');
      if (b && S.req && S.req.id === r.id) { b.innerHTML = formsHtml(S.req); b.querySelectorAll('[data-form-sel]').forEach(syncSend); }
    }).catch(function () { if (FM.key === k) FM.key = null; });
  }
  document.addEventListener('change', function (ev) { if (ev.target.hasAttribute && ev.target.hasAttribute('data-form-sel')) syncSend(ev.target); });
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-form-act]');
    if (!t || t.disabled) return;
    var id = S.req.id, sel = t.closest('.doc').querySelector('[data-form-sel]'), body = { doc: t.getAttribute('data-doc'), form: sel.value };
    var done = function () { t.disabled = false; };
    if (t.getAttribute('data-form-act') === 'send') {
      var name = sel.options[sel.selectedIndex].textContent;
      var card = t.closest('.doc'), sum = Number(card.getAttribute('data-sum')), os = Number(card.getAttribute('data-order-sum'));
      // Сумма счёта отличается от заказа — менеджер должен видеть это до отправки: в переписке документ увидят все люди заказчика.
      var diff = card.hasAttribute('data-sum') && Math.abs(sum - os) >= 0.01 ? 'Внимание: сумма счёта ' + money(sum) + ', а заказа ' + money(os) + '. Счёт увидят все сотрудники заказчика в этой заявке.' : '';
      return ask('Отправить заказчику «' + name + '»? PDF придёт ему в переписку.', { ok: 'Отправить', text: diff }).then(function (y) {
        if (!y) return;
        t.disabled = true;
        return api('POST', '/requests/' + id + '/print/send', body).then(function () { toast('Документ отправлен заказчику'); S.chat = null; loadChat(true); }).catch(fail).then(done);
      });
    }
    // Вкладку открываем сразу по нажатию: после ожидания ответа браузер счёл бы её всплывающей рекламой.
    var w = window.open('', '_blank');
    if (w) w.document.write('<title>Документ</title><p style="font:16px sans-serif;padding:24px">МойСклад готовит документ…</p>');
    t.disabled = true;
    api('POST', '/requests/' + id + '/print', body).then(function (f) { return fetchParts('/print/' + f.key).then(function (b) {
      var u = URL.createObjectURL(b);
      if (w && !w.closed) w.location.href = u; else { var a = document.createElement('a'); a.href = u; a.download = f.name; a.click(); }
    }); }).catch(function (e) { if (w) w.close(); fail(e); }).then(done);
  });

  function nav(me) {
    var n = me.role === 'admin' || me.role === 'manager' ? [['#/stats', 'Сводка']] : [];
    if (me.status === 'approved' && ['admin', 'manager', 'logist', 'picker'].indexOf(me.role) >= 0) n.push(['#/claims', 'Претензии']);
    return n;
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
      '<b>Проблема с доставкой</b> (повреждён товар, привезли не то или не всё): в отгруженной заявке «Сообщить о проблеме с доставкой» — что случилось, каких товаров касается, фото или видео. Ответ менеджера придёт уведомлением и в переписку.',
      '<b>Уведомления на телефон:</b> Настройки → включить уведомления. На iPhone сначала добавьте приложение на экран «Домой» (Поделиться → На экран «Домой») и откройте его оттуда.',
      'Логин и пароль меняются в «Настройках». Забыли пароль: на экране входа «Забыли пароль?», одноразовый код даст ваш менеджер.',
    ]],
    ['manager', 'Менеджер', [
      '<b>Заявки.</b> Новая заявка → «Взять в работу». У каждой позиции подберите товар из каталога МойСклад: поиском, кнопкой «Подобрать» у подсказки или проверьте автоподбор («подобрано автоматически, проверьте» → «Верно»). Поставьте цену.',
      '«Отправить на подтверждение» доступно, когда у всех позиций есть товар и цена, а компания связана с контрагентом МойСклад. Заказчик увидит цены только с этого момента.',
      'Заказчик подтвердил сам или по телефону («Согласовано с клиентом») → заявка уходит на сборку, в МойСклад создаётся заказ.',
      '<b>Клиенты:</b> новый заказчик сам выбирает менеджера и присылает заявку на ведение (придёт уведомление). «Клиенты» → «Просятся на ведение»: «Принять» или «Отказать» с причиной. После этого свяжите компанию с контрагентом МойСклад, отметьте «счёт с НДС», если клиент берёт счёт с НДС. Клиента без менеджера можно «Взять клиента».',
      'Заказчик забыл пароль: «Клиенты» → «Люди и пароли» → код сброса. Отправьте код заказчику в WhatsApp, он действует сутки.',
      '<b>Сводка:</b> деньги за период, воронка, скорость ответа, зависшие заявки и клиенты, которые давно не заказывали. О зависшей заявке напоминание приходит само (днём).',
      '<b>Долги:</b> по отгрузкам МойСклад, красный — неделя и больше без оплаты.',
      '<b>Документы:</b> в заявке после подтверждения — заказ покупателя, счета заказчику и отгрузки из МойСклад. «Открыть и напечатать» — на бумагу, «Отправить заказчику» — PDF в переписку. Листы сборки и курьеру заказчику не отправить, а документы с НДС — только при отметке «счёт с НДС». Если сумма счёта отличается от заказа, приложение предупредит перед отправкой.',
      '<b>Претензии:</b> о новой придёт уведомление. «Взять в работу» → «Решить» (напишите, как решили: замена, допоставка, скидка) или «Отклонить» с причиной. Заказчик получит ответ. Претензию со слов клиента по телефону можно завести самому: «Претензия от клиента» в заявке.',
    ]],
    ['admin', 'Руководитель (админ)', [
      'Видит всё, что менеджер, по всем клиентам.',
      '<b>Сотрудники</b> (вкладка в разделе «Клиенты»): добавить сотрудника (должность, логин, пароль), сменить должность, телефон, «Логин и пароль» — задать новые. Готовый текст с доступом копируется одной кнопкой.',
      'Передать клиента другому менеджеру — выбор менеджера в строке клиента. Загрузить список «менеджер;клиент» для автоматического назначения новых клиентов.',
      '<b>Сводка</b> по всем менеджерам: нажмите строку менеджера, чтобы посмотреть только его клиентов. Панель логистики и долги — оттуда же.',
    ]],
    ['logist', 'Логист и кладовщик', [
      '<b>Логистика → День.</b> Слева заявки, которые ждут доставки; метка с датой — пожелание заказчика (красная — дата прошла). Отметьте заявки и машины → «Распределить по машинам» (порядок объезда посчитается сам) или «Рейс вручную».',
      'В рейсе: переставить точки, «Лучший порядок», поставить точку на карте (ссылкой из Яндекс Карт), «Пропуск» — готовый текст с машиной и водителем для WhatsApp, «Самовывоз», маршрут в Яндекс Картах и водителю в WhatsApp.',
      'Отгрузка — в заявке кнопкой «Отгрузить» (или отметить позиции → «Отгрузить выбранные»). Сменой статуса отгрузить нельзя.',
      '<b>Претензии</b> (повреждено, не тот товар, не всё): вкладка «Претензии», разбираете наравне с менеджером — «Взять в работу», «Решить» или «Отклонить» с ответом заказчику.',
      '<b>Панель</b> — сегодня и за месяц, <b>Архив</b> — доставки с фото и номерами отгрузок, <b>Деньги</b> — зарплата водителей и наёмные, <b>Машины и водители</b> — водители, машины, ставки, адрес склада. Таблицы можно скачать для Excel.',
    ]],
    ['driver', 'Водитель', [
      '«Мои рейсы» → «Выехал»: заказчики получат уведомление с машиной и вашим телефоном.',
      'По точке: «Навигатор», «Позвонить», «Приехал», затем «Сдать товар»: фото или видео обязательно, кто принял. Если довезли не всё или не смогли — выберите причину.',
      'В конце дня «Завершить рейс» и пробег по одометру.',
    ]],
  ];
  var HELP_BUY = {
    manager: '<b>Закупка:</b> в заявке после подтверждения — «Заказать у поставщиков». Поставщик и цена подставлены из прошлых приёмок, проверьте их и нажмите «Создать в МойСклад»: на каждого поставщика создастся свой заказ. Заведённое в МойСклад руками приложение видит и второй раз не предлагает. НДС, если нужен, отметьте в МойСклад.',
    logist: '<b>Приёмка:</b> в заявке, раздел «Закупка» → «Принять товар», укажите, сколько приехало на самом деле. Остаток можно принять позже.',
  };
  function viewHelp() {
    var r = S.me.role, mine = r === 'picker' ? 'logist' : r;
    var list = r === 'admin' ? HELP : HELP.filter(function (x) { return x[0] === mine || (r === 'manager' && x[0] === 'customer'); });
    var h = '<div class="wrap"><h1>Как пользоваться</h1>' + (window.SK_DEMO ? '' : '<p><a class="btn pri" href="/guide/' + (r === 'customer' ? '' : 'staff.html#' + ({ manager: 'm-list', picker: 'ship', logist: 'trips', driver: 'driver', admin: 'first' }[r] || 'start')) + '" target="_blank" rel="noopener">Инструкция с картинками</a></p>') + list.map(function (x) {
      return '<details class="card crm-help"' + (x[0] === mine ? ' open' : '') + '><summary><b>' + x[1] + '</b></summary><ol>' + x[2].concat(S.me.purchases && HELP_BUY[x[0]] ? [HELP_BUY[x[0]]] : []).map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ol></details>';
    }).join('') + '<p class="xs">Вопрос или что-то не работает — напишите руководителю.</p></div>';
    $('app').innerHTML = h;
  }

  function route(h) {
    var r = S.me.role;
    if (h !== '/claims') CL.page = null;
    if (h === '/stats' && (r === 'admin' || r === 'manager')) { viewStats(); return true; }
    if (h === '/help') { viewHelp(); return true; }
    CL.page = null;
    if (h === '/claims' && handler(null)) { CL.page = true; viewClaims(); return true; }
    return false;
  }
  // ---------- закупка: заказы поставщикам и приёмки (создаются в МойСклад) ----------
  var BY = { key: null, data: null, err: null, at: 0 };
  var BY_MODES = [['off', 'Выключена'], ['admin', 'Видит только руководитель'], ['all', 'Видят менеджеры и склад']];
  function nonce() { var s = ''; while (s.length < 20) s += Math.random().toString(36).slice(2); return s.slice(0, 20); }
  function left(l) { return Math.max(0, Math.round((l.qty - l.received) * 1000) / 1000); }
  function plural(n, a, b, c) { var d = n % 10, h = n % 100; return n + ' ' + (d === 1 && h !== 11 ? a : d >= 2 && d <= 4 && (h < 12 || h > 14) ? b : c); }
  function buyHtml(r) {
    if (BY.key !== r.id + ':' + r.status) return '<h2>Закупка</h2><p class="xs">Смотрю в МойСклад…</p>';
    if (BY.err) return '<h2>Закупка</h2><p class="xs">Не удалось получить закупки из МойСклад.</p><button class="btn sm" data-buy="reload">Попробовать ещё раз</button>';
    if (!BY.data) return '<h2>Закупка</h2><p class="xs">Смотрю в МойСклад…</p>';
    var x = BY.data, h = '<h2>Закупка</h2>';
    if (!x.docs.length) h += '<p class="xs">Заказов поставщикам пока нет.</p>';
    h += x.docs.map(function (d) {
      var rest = d.lines.some(function (l) { return left(l) > 0; }), got = d.lines.some(function (l) { return l.received > 0; });
      var st = !d.posted ? ['new', 'Не проведён'] : !rest ? ['shipped', 'Принят'] : got ? ['partial', 'Принят частично'] : ['work', 'Ждём товар'];
      return '<div class="card" style="margin-bottom:8px"><div class="row"><b class="sp">Заказ поставщику ' + esc(d.name) + ' · ' + esc(d.supplier) + '</b><span class="pill p-' + st[0] + '">' + st[1] + '</span></div>' +
        '<div class="xs" style="margin-top:6px">' + d.lines.map(function (l) { return esc(l.name) + ' — ' + qtyFmt(l.qty) + (l.price != null ? ' × ' + money(l.price) : '') + (l.received > 0 && left(l) > 0 ? ' (принято ' + qtyFmt(l.received) + ')' : ''); }).join('<br>') + '</div>' +
        (d.posted && rest ? '<div class="btns" style="margin-top:8px"><button class="btn sm pri" data-buy="receive" data-po="' + esc(d.id) + '">Принять товар</button></div>' : '') + '</div>';
    }).join('');
    if (x.canOrder) {
      var n = x.lines.filter(function (l) { return l.buy > 0; }).length;
      if (!x.ready) h += '<p class="xs">Загружаю историю закупок из МойСклад, это займёт несколько минут. После этого можно будет заказывать.</p><button class="btn sm" data-buy="reload">Обновить</button>';
      else h += '<div class="btns" style="margin-top:6px"><button class="btn sm' + (n ? ' pri' : '') + '" data-buy="order">Заказать у поставщиков' + (n ? ' (' + n + ')' : '') + '</button></div>' + (n ? '' : '<p class="xs">Всё нужное уже заказано или есть на складе.</p>');
    }
    return h;
  }
  function drawBuy() { var b = $('buyBox'); if (b && S.req) b.innerHTML = buyHtml(S.req); }
  function loadBuy(r, force) {
    var k = r.id + ':' + r.status;
    if (!force && BY.key === k && Date.now() - BY.at < 60000) return;
    if (BY.key !== k) BY.data = null;
    BY.key = k; BY.at = Date.now(); BY.err = null;
    return api('GET', '/requests/' + r.id + '/purchases', undefined, 60000).then(function (x) { if (BY.key === k) { BY.data = x; drawBuy(); } }, function (e) { if (BY.key === k) { BY.data = null; BY.err = e; drawBuy(); } });
  }
  /** После создания или отказа перечитываем МойСклад: на экране всегда то, что там есть на самом деле. */
  function afterBuy() { reloadReq().catch(fail); return loadBuy(S.req, true); }

  /** Ошибка: окно с введённым оставляем. Если в МойСклад что-то успело измениться, сервер откажет («purchases_changed»), тогда закрываем и показываем свежее. */
  function buyFail(retry) { return function (e) { fail(e); if (e.code === 'purchases_changed') { afterBuy(); return; } retry(); return false; }; }

  function orderDialog() {
    var r = S.req, x = BY.data, nn = nonce(), busy = false;
    var name = {}; x.suppliers.forEach(function (s) { name[s.id] = s.name; });
    var usual = {}; x.lines.forEach(function (l) { if (l.options[0]) usual[l.options[0].id] = (usual[l.options[0].id] || 0) + 1; });
    var def = Object.keys(usual).sort(function (a, b) { return usual[b] - usual[a]; })[0] || (x.suppliers[0] || {}).id;
    var bg = modal('Заказать у поставщиков',
      '<p class="xs" style="margin:0 0 8px">Поставщик и цена подставлены из прошлых приёмок, проверьте их. В МойСклад создастся по одному заказу на каждого поставщика, без НДС.</p>' +
      '<div class="card by-list">' + x.lines.map(function (l, i) {
        var own = l.options.map(function (o) { return o.id; }), sup = own[0] || def;
        var opts = own.concat(x.suppliers.map(function (s) { return s.id; }).filter(function (id) { return own.indexOf(id) < 0; }));
        var info = ['нужно ' + qtyFmt(l.qty) + ' ' + esc(l.unit || '')];
        if (l.stock > 0) info.push('на складе ' + qtyFmt(l.stock));
        if (l.ordered > 0) info.push('уже заказано ' + qtyFmt(l.ordered));
        if (!own.length && !(l.ordered > 0)) info.push('<b>раньше не покупали, проверьте поставщика</b>');
        return '<div class="by-it" data-i="' + i + '"><label class="cl-it"><input type="checkbox"' + (l.buy > 0 ? ' checked' : '') + '><span class="sp">' + esc(l.name) + '<span class="xs" style="display:block">' + info.join(' · ') + '</span></span></label>' +
          '<div class="by-f"><label>Сколько<input class="inp" data-f="qty" type="number" min="0" step="any" value="' + (l.buy || '') + '"></label>' +
          '<label class="w">Поставщик<select class="inp" data-f="sup">' + opts.map(function (id) { return '<option value="' + esc(id) + '"' + (id === sup ? ' selected' : '') + '>' + esc(name[id] || 'Поставщик') + '</option>'; }).join('') + '</select></label>' +
          '<label>Цена закупки<input class="inp" data-f="price" type="number" min="0" step="0.01" value="' + (l.options[0] ? l.options[0].price : '') + '"></label></div><div class="xs by-w"></div></div>';
      }).join('') + '</div><label class="cl-it" style="margin-top:8px"><input type="checkbox" id="byIn"><span class="sp">Товар уже у нас: сразу оформить приёмку<span class="xs" style="display:block">остатки на складе в МойСклад увеличатся</span></span></label><p class="s" id="bySum" style="margin:8px 0 0"></p>',
      'Создать в МойСклад', function () {
        if (busy) return false;
        var g = read();
        if (g.bad) { toast(g.bad, true); return false; }
        busy = true;
        return api('POST', '/requests/' + r.id + '/purchases', { nonce: nn, seen: x.docs.map(function (d) { return d.id; }), receive: bg.querySelector('#byIn').checked, orders: g.orders }, 120000).then(function (a) {
          if (a.failed) toast('Создано не всё. МойСклад ответил: ' + a.failed + '. Проверьте список закупок', true);
          else toast('В МойСклад: ' + plural(a.created.length, 'заказ поставщику', 'заказа поставщикам', 'заказов поставщикам'));
          afterBuy();
        }, buyFail(function () { busy = false; }));
      });
    bg.querySelector('.modal').classList.add('by-modal');
    function read() {
      var by = {}, orders = [], sum = 0, bad = '';
      bg.querySelectorAll('.by-it').forEach(function (el) {
        var l = x.lines[el.getAttribute('data-i')], on = el.querySelector('input[type=checkbox]').checked;
        var f = function (n) { return el.querySelector('[data-f="' + n + '"]').value; };
        var q = Number(f('qty')), p = Number(f('price')), warn = '';
        el.classList.toggle('off', !on);
        if (on) {
          if (!(q > 0)) bad = bad || 'Укажите количество: ' + l.name;
          else if (!(p > 0)) bad = bad || 'Укажите цену закупки: ' + l.name;
          else {
            var s = f('sup');
            if (!by[s]) orders.push(by[s] = { supplierId: s, lines: [] });
            by[s].lines.push({ productId: l.productId, qty: q, price: p }); sum += q * p;
          }
          if (l.salePrice && p > l.salePrice) warn = 'Дороже цены для заказчика (' + money(l.salePrice) + ')';
          else if (l.ordered > 0 && q > l.buy) warn = 'По этой заявке товар уже заказывали';
        }
        el.querySelector('.by-w').textContent = warn;
      });
      if (!orders.length) bad = bad || 'Отметьте товары, которые заказываем';
      return { orders: orders, sum: sum, bad: bad };
    }
    function sum() {
      var g = read();
      bg.querySelector('#bySum').textContent = g.orders.length ? plural(g.orders.length, 'заказ', 'заказа', 'заказов') + ' на ' + money(Math.round(g.sum * 100) / 100) + ': ' + g.orders.map(function (o) { return (name[o.supplierId] || '') + ' — ' + o.lines.length + ' поз.'; }).join(', ') : '';
    }
    bg.addEventListener('input', sum);
    bg.addEventListener('change', function (e) {
      if (e.target.getAttribute('data-f') === 'sup') {
        var el = e.target.closest('.by-it'), o = x.lines[el.getAttribute('data-i')].options.filter(function (y) { return y.id === e.target.value; })[0];
        el.querySelector('[data-f="price"]').value = o ? o.price : ''; // чужую цену новому поставщику не оставляем
      }
      sum();
    });
    sum();
  }
  function receiveDialog(id) {
    var r = S.req, d = BY.data.docs.filter(function (y) { return y.id === id; })[0], nn = nonce(), busy = false;
    var ls = d.lines.filter(function (l) { return left(l) > 0; });
    var bg = modal('Принять товар: ' + d.supplier,
      '<p class="xs" style="margin:0 0 8px">Укажите, сколько приехало на самом деле. Остаток можно принять позже. Товар появится в остатках МойСклад.</p><div class="card by-list">' + ls.map(function (l, i) {
        return '<label class="cl-it"><span class="sp">' + esc(l.name) + '<span class="xs" style="display:block">ждём ' + qtyFmt(left(l)) + '</span></span><input class="inp" type="number" min="0" step="any" max="' + left(l) + '" data-r="' + i + '" value="' + left(l) + '"></label>';
      }).join('') + '</div>', 'Оформить приёмку', function () {
        if (busy) return false;
        var over = false, lines = [];
        bg.querySelectorAll('[data-r]').forEach(function (el) { var l = ls[el.getAttribute('data-r')], q = Number(el.value); if (q > left(l)) over = true; if (q > 0) lines.push({ productId: l.productId, qty: q, received: l.received }); });
        if (over) { toast(ERR.too_much, true); return false; }
        if (!lines.length) { toast('Укажите, сколько приехало', true); return false; }
        busy = true;
        return api('POST', '/requests/' + r.id + '/purchases/' + encodeURIComponent(id) + '/receive', { nonce: nn, lines: lines }, 60000).then(function (a) { toast('Приёмка ' + a.supply + ' оформлена'); afterBuy(); }, buyFail(function () { busy = false; }));
      });
    bg.querySelector('.modal').classList.add('by-modal');
  }
  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-buy]');
    if (!t) return;
    var a = t.getAttribute('data-buy');
    if (a === 'reload') { BY.key = null; loadBuy(S.req, true); drawBuy(); }
    if (a === 'order') orderDialog();
    if (a === 'receive') receiveDialog(t.getAttribute('data-po'));
  });
  function loadBuySettings() {
    api('GET', '/settings/purchases').then(function (s) {
      var b = $('buySet'); if (!b) return;
      b.innerHTML = '<h2>Закупка в заявке</h2><div class="card"><p class="s" style="margin-top:0">Заказы поставщикам и приёмки прямо из заявки. Приложение создаёт настоящие документы в МойСклад, приёмка увеличивает остатки. Заказчик этого раздела не видит.</p>' +
        (s.available ? '<select class="inp" id="buyMode">' + BY_MODES.map(function (m) { return '<option value="' + m[0] + '"' + (m[0] === s.mode ? ' selected' : '') + '>' + m[1] + '</option>'; }).join('') + '</select>' +
          (s.mode === 'off' ? '' : '<p class="xs">' + (s.syncedAt ? 'История закупок обновлена ' + when(s.syncedAt) : 'История закупок загружается, это займёт несколько минут') + '</p>')
          : '<p class="xs">Недоступно: запись в МойСклад выключена.</p>') + '</div>';
    }).catch(function () {}); // в демо раздела нет
  }
  document.addEventListener('change', function (ev) {
    if (ev.target.id !== 'buyMode') return;
    api('PATCH', '/settings/purchases', { mode: ev.target.value }).then(function (s) { S.me.purchases = s.mode !== 'off'; BY.key = null; toast(s.mode === 'off' ? 'Закупка выключена' : s.mode === 'admin' ? 'Закупку видите только вы' : 'Закупку видят менеджеры и склад'); loadBuySettings(); }).catch(function (e) { fail(e); loadBuySettings(); });
  });

  return { buyHtml: buyHtml, loadBuy: loadBuy, loadBuySettings: loadBuySettings, route: route, nav: nav, claimsHtml: claimsHtml, afterRender: afterRender, formsHtml: formsHtml, loadForms: loadForms };
})();
