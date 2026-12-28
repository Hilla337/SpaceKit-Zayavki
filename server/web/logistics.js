/* SpaceKit · Заявки — логистика: день логиста, рейсы, водитель, кладовщик, архив доставок, деньги, долги, панель.
   Подключается после app.js и пользуется его помощниками (api, esc, ic, toast, ask, S …). */
'use strict';

Object.assign(ERR, {
  photo_required: 'Сфотографируйте доставленный товар', receiver_required: 'Укажите, кто принял', reason_required: 'Укажите причину',
  already_planned: 'Заявка уже в другом рейсе', bad_coords: 'Не понял координаты. Вставьте ссылку из Яндекс Карт или «55.75, 37.61»',
  bad_driver: 'Водитель не найден', bad_vehicle: 'Машина не найдена', bad_trip_status: 'Рейс уже в пути или завершён', empty_trip: 'В рейсе нет точек',
  stop_closed: 'Точка уже закрыта', stops_open: 'Сначала закройте все точки', trip_done: 'Рейс уже завершён', trip_not_started: 'Сначала нажмите «Выехал»',
  own_role: 'Свою должность сменить нельзя', has_clients: 'Сначала передайте клиентов этого менеджера другому',
  bad_request_ids: 'Заявка не найдена или не ждёт доставки', bad_attachment: 'Файл не найден', bad_kind: 'Неизвестная таблица',
});
ROLE.driver = 'Водитель';
ROLE.logist = 'Логист';
ROLE.picker = 'Кладовщик';

var LG = (function () {
  var TRIP_ST = { plan: 'План', route: 'В пути', done: 'Завершён', cancelled: 'Отменён' };
  var STOP_ST = { wait: 'Ждёт', arrived: 'На месте', done: 'Доставлено', partial: 'Частично', failed: 'Не доставлено' };
  var STOP_CLS = { wait: 'work', arrived: 'confirm', done: 'shipped', partial: 'assembly', failed: 'blocked' };
  var L = { day: null, board: null, sel: {}, veh: {}, tab: 'day', vehicles: null, drivers: null, settings: null, my: null, from: null, to: null, q: '' };

  function isLog() { return S.me && S.me.status === 'approved' && (S.me.role === 'admin' || S.me.role === 'logist' || S.me.role === 'picker'); }
  function today() { return new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10); }
  function addDays(d, n) { return new Date(new Date(d + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10); }
  function dmy(d) { return d ? d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4) : ''; }
  function dayName(d) { var t = today(); return d === t ? 'сегодня' : d === addDays(t, 1) ? 'завтра' : d === addDays(t, -1) ? 'вчера' : new Date(d + 'T12:00:00Z').toLocaleDateString('ru-RU', { weekday: 'long' }); }
  function km(n) { return n == null ? '—' : Number(n).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' км'; }
  function tel(p) { return p ? '<a href="tel:' + esc(p.replace(/[^\d+]/g, '')) + '">' + esc(p) + '</a>' : ''; }
  function wa(p, text) { var d = (p || '').replace(/\D/g, '').replace(/^8(\d{10})$/, '7$1'); return d ? 'https://wa.me/' + d + '?text=' + encodeURIComponent(text) : null; }
  function stopPill(s) { return '<span class="pill p-' + STOP_CLS[s] + '">' + STOP_ST[s] + '</span>'; }
  function tripPill(s) { return '<span class="pill p-' + (s === 'done' ? 'shipped' : s === 'route' ? 'confirm' : s === 'cancelled' ? 'cancelled' : 'work') + '">' + TRIP_ST[s] + '</span>'; }
  function loading() { $('app').innerHTML = '<div class="wrap wide loading"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>'; }
  function tripCar(t) {
    var v = t.vehicle, e = t.ext || {};
    return [v ? [v.model, v.plate].filter(Boolean).join(' ') : e.plate || 'машина не выбрана'].join('');
  }
  function tripDriver(t) { return t.driver ? t.driver.name : t.ext && t.ext.driver ? t.ext.driver : 'водитель не выбран'; }
  function tripDriverPhone(t) { return t.driver ? t.driver.phone : t.ext ? t.ext.phone : null; }
  function objLine(o) {
    if (!o) return '';
    return [o.lift ? 'лифт: ' + o.lift : '', o.parking ? 'паркинг: ' + o.parking : '', o.pass ? 'пропуск: ' + o.pass : '', o.height ? 'высота: ' + o.height : ''].filter(Boolean).map(esc).join(' · ');
  }
  // Текст для пропуска: всё, что охране нужно знать о машине.
  function passText(t, s) {
    var e = t.ext || {}, v = t.vehicle || {};
    return 'Здравствуйте! Пропуск на въезд ' + dmy(t.day) + ' для доставки стройматериалов SpaceKit по адресу ' + s.address + '.\n' +
      'Машина: ' + ([v.model, v.plate || e.plate].filter(Boolean).join(', ') || '—') + '\n' +
      'Водитель: ' + tripDriver(t) + (tripDriverPhone(t) ? ', ' + tripDriverPhone(t) : '') + '\n' +
      'Заявка №' + s.requestId + (s.companyName ? ', ' + s.companyName : '');
  }
  function navLink(s) {
    var o = s.object;
    if (o && o.lat != null) return 'https://yandex.ru/maps/?rtext=~' + o.lat + ',' + o.lon + '&rtt=auto';
    return 'https://yandex.ru/maps/?text=' + encodeURIComponent('Москва, ' + s.address);
  }
  function copy(text) {
    var done = function () { toast('Скопировано'); };
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    fallback();
    function fallback() { var t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); done(); } catch (e) { toast('Не получилось скопировать', true); } t.remove(); }
  }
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
  function opts(list, cur) { return list.map(function (x) { return '<option value="' + esc(x[0]) + '"' + (String(x[0]) === String(cur) ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join(''); }

  // Загрузка файлов доставки (частями, как в чате). Фото уменьшаем, чтобы на слабой связи уходили быстро.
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
  // Где сейчас водитель (для контроля «на месте ли отметился»). Нет разрешения — не страшно.
  function here() {
    return new Promise(function (res) {
      if (!navigator.geolocation) return res(null);
      var t = setTimeout(function () { res(null); }, 5000);
      navigator.geolocation.getCurrentPosition(function (p) { clearTimeout(t); res({ lat: p.coords.latitude, lon: p.coords.longitude }); }, function () { clearTimeout(t); res(null); }, { enableHighAccuracy: true, timeout: 5000, maximumAge: 60000 });
    });
  }
  function download(kind) {
    var q = '?kind=' + kind + (L.from ? '&from=' + L.from : '') + (L.to ? '&to=' + L.to : '');
    return net('/log/export.csv' + q, { headers: { Authorization: 'Bearer ' + S.token } }, 60000).then(function (r) {
      if (!r.ok) throw new Error('Не удалось выгрузить');
      return r.blob();
    }).then(function (b) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = kind + '-' + (L.from || today()) + '.csv'; document.body.appendChild(a); a.click(); a.remove();
      toast('Таблица скачана: откроется в Excel или Google Таблицах');
    }).catch(fail);
  }

  // ---------- вкладки логиста ----------
  function tabs(cur) {
    var t = [['day', 'День', '#/log'], ['panel', 'Панель', '#/log/panel'], ['archive', 'Архив', '#/log/archive'], ['money', 'Деньги', '#/log/money'], ['fleet', 'Машины и водители', '#/log/fleet']];
    if (!isLog()) t = [['day', 'Рейсы дня', '#/log']];
    return '<div class="tabs">' + t.map(function (x) { return '<button data-go="' + x[2] + '" class="' + (x[0] === cur ? 'on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>';
  }

  // ---------- день ----------
  function viewDay() {
    L.day = L.day || today();
    loading();
    var extra = isLog() ? Promise.all([api('GET', '/log/vehicles'), api('GET', '/log/drivers')]) : Promise.resolve([[], []]);
    Promise.all([api('GET', '/log/board?day=' + L.day), extra]).then(function (x) { L.board = x[0]; L.vehicles = x[1][0]; L.drivers = x[1][1]; renderDay(); }).catch(fail);
  }
  function reloadDay() { return api('GET', '/log/board?day=' + L.day).then(function (b) { L.board = b; renderDay(); }); }
  function stopHtml(t, s, i, n) {
    var o = s.object || {}, log = isLog() && t.status !== 'done';
    var h = '<div class="lg-stop"><div class="row"><span class="lg-n">' + (i + 1) + '</span><b class="sp"><a href="#/r/' + s.requestId + '">№' + s.requestId + '</a> · ' + esc(s.companyName) + '</b>' + wantTag(s) + stopPill(s.status) + '</div>' +
      '<div class="s">' + esc(s.address || 'адрес не указан') + (o.lat == null ? ' <span class="tag warn">нет на карте</span>' : '') + '</div>' +
      '<div class="xs">' + objLine(o) + (o.resp ? ' · принимает: ' + esc(o.resp) + ' ' + tel(o.respPhone) : '') + '</div>' +
      (s.reason ? '<div class="xs">Причина: ' + esc(s.reason) + '</div>' : '') + (s.receiver ? '<div class="xs">Принял(а): ' + esc(s.receiver) + (s.media ? ' · файлов: ' + s.media : '') + '</div>' : '');
    var b = [];
    if (o.pass === 'нужен') b.push('<button class="btn sm" data-lact="pass" data-t="' + t.id + '" data-s="' + s.id + '">Пропуск</button>');
    if (log && s.status === 'wait') {
      if (i > 0) b.push('<button class="btn sm" data-lact="move" data-s="' + s.id + '" data-dir="-1" title="Раньше">↑</button>');
      if (i < n - 1) b.push('<button class="btn sm" data-lact="move" data-s="' + s.id + '" data-dir="1" title="Позже">↓</button>');
      b.push('<button class="btn sm" data-lact="geo" data-o="' + o.id + '">Точка на карте</button>');
      b.push('<button class="btn sm bad" data-lact="unstop" data-s="' + s.id + '">Убрать</button>');
    }
    if (isLog() && t.status === 'route' && (s.status === 'wait' || s.status === 'arrived')) b.push('<button class="btn sm" data-lact="doneDlg" data-s="' + s.id + '" data-r="' + s.requestId + '">Отметить</button>');
    return h + (b.length ? '<div class="btns" style="margin-top:6px">' + b.join('') + '</div>' : '') + '</div>';
  }
  function tripHtml(t) {
    var log = isLog(), ph = tripDriverPhone(t);
    var h = '<div class="card lg-trip"><div class="row"><b class="sp">' + esc(tripCar(t)) + '</b>' + (t.hired ? '<span class="tag">наёмная</span>' : '') + tripPill(t.status) + '</div>' +
      '<div class="s">' + esc(tripDriver(t)) + (ph ? ' · ' + tel(ph) : '') + ' · ' + t.stops.length + ' точ. · план ' + km(t.kmPlan) + (t.kmFact != null ? ' · факт ' + km(t.kmFact) : '') +
      (t.pay != null ? ' · ' + money(t.pay) : t.extCost != null ? ' · перевозчику ' + money(t.extCost) : '') + '</div>' +
      '<div class="xs">' + (t.loadedAt ? 'погружено ' + hhmm(t.loadedAt) : 'не погружено') + (t.startedAt ? ' · выехал ' + hhmm(t.startedAt) : '') + (t.finishedAt ? ' · вернулся ' + hhmm(t.finishedAt) : '') + (t.note ? ' · ' + esc(t.note) : '') + '</div>';
    h += t.stops.map(function (s, i) { return stopHtml(t, s, i, t.stops.length); }).join('');
    var b = [];
    if (t.stops.length) b.push('<a class="btn sm" href="' + esc(t.routeUrl) + '" target="_blank" rel="noopener">' + ic('external') + 'Маршрут в Яндекс Картах</a>');
    if ((S.me.role === 'picker' || log) && t.status === 'plan' && !t.loadedAt) b.push('<button class="btn sm acc" data-lact="loaded" data-t="' + t.id + '">Погружено</button>');
    if (log && t.status === 'plan') {
      b.push('<button class="btn sm" data-lact="addStop" data-t="' + t.id + '">' + ic('plus') + 'Заявку</button>');
      if (t.stops.length > 2) b.push('<button class="btn sm" data-lact="optimize" data-t="' + t.id + '">Лучший порядок</button>');
      b.push('<button class="btn sm" data-lact="tripEdit" data-t="' + t.id + '">Машина и водитель</button>');
      if (t.hired || !t.driver) b.push('<button class="btn sm" data-lact="start" data-t="' + t.id + '">Выехал</button>');
      b.push('<button class="btn sm bad" data-lact="tripDel" data-t="' + t.id + '">Отменить рейс</button>');
    }
    if (log && t.status === 'route') { b.push('<button class="btn sm" data-lact="tripEdit" data-t="' + t.id + '">Машина и водитель</button>'); b.push('<button class="btn sm" data-lact="finish" data-t="' + t.id + '">Завершить рейс</button>'); }
    if (ph && t.status !== 'done') { var w = wa(ph, 'Рейс ' + dmy(t.day) + ':\n' + t.stops.map(function (s, i) { return (i + 1) + '. ' + s.address; }).join('\n') + '\nМаршрут: ' + t.routeUrl); if (w) b.push('<a class="btn sm" href="' + w + '" target="_blank" rel="noopener">Маршрут водителю в WhatsApp</a>'); }
    return h + (b.length ? '<div class="btns">' + b.join('') + '</div>' : '') + '</div>';
  }
  // Желаемая доставка заказчика: красным, если день уже прошёл, зелёным — если это выбранный день.
  function wantTag(p) {
    if (!p.wantDate) return '';
    var cls = p.wantDate < today() ? 'bad' : L.board && p.wantDate === L.board.day ? 'ok' : 'acc';
    return ' <span class="tag ' + cls + '" title="Желаемая доставка">' + dmy(p.wantDate).slice(0, 5) + (p.wantWindow && p.wantWindow !== 'в течение дня' ? ' ' + esc(p.wantWindow) : '') + '</span>';
  }
  function pendingHtml(p) {
    var o = p.object || {};
    return '<label class="lg-pend' + (L.sel[p.requestId] ? ' on' : '') + '"><input type="checkbox" data-lsel="' + p.requestId + '"' + (L.sel[p.requestId] ? ' checked' : '') + '>' +
      '<span class="sp"><b>№' + p.requestId + '</b> · ' + esc(p.companyName) + (p.managerName ? ' <span class="xs">(' + esc(p.managerName) + ')</span>' : '') + ' ' + pill(p.requestStatus) + wantTag(p) +
      '<span class="s" style="display:block">' + esc(p.address || 'адрес не указан') + (o.id && o.lat == null ? ' <span class="tag warn">точку найдём по адресу</span>' : '') + '</span>' +
      '<span class="xs" style="display:block">' + objLine(o) + ' · ' + p.items + ' поз.' + (p.unshipped ? ', не отгружено ' + p.unshipped : '') + '</span></span>' +
      '<span class="lg-pa"><a href="#/r/' + p.requestId + '" class="xs">открыть</a><button class="btn sm" data-lact="noDelivery" data-r="' + p.requestId + '" title="Заказчик забирает сам">Самовывоз</button></span></label>';
  }
  function renderDay() {
    var b = L.board, log = isLog();
    var h = '<div class="wrap wide"><div class="row"><h1 class="sp">' + (log ? 'Логистика' : 'Доставка') + '</h1></div>' + tabs('day') +
      '<div class="row lg-days"><button class="btn sm" data-lact="day" data-d="-1">' + ic('back') + '</button><input type="date" class="inp" id="lgDay" value="' + b.day + '" style="width:auto"><button class="btn sm" data-lact="day" data-d="1" style="transform:scaleX(-1)">' + ic('back') + '</button><span class="s">' + dayName(b.day) + '</span><span class="sp"></span>' +
      (log ? '<button class="btn sm" data-lact="newTrip">' + ic('plus') + 'Рейс вручную</button>' : '') + '</div>';
    if (log && !b.depot) h += '<div class="note warn">Укажите адрес склада во вкладке «Машины и водители»: от него строятся маршруты.</div>';
    if (log) {
      var act = (L.vehicles || []).filter(function (v) { return v.active; });
      h += '<h2>Ждут доставки <span class="xs">' + b.pending.length + '</span></h2>';
      if (b.pending.length) {
        h += '<div class="card"><div class="row" style="margin-bottom:6px"><label class="row xs" style="cursor:pointer"><input type="checkbox" data-lact="selAll"' + (b.pending.every(function (p) { return L.sel[p.requestId]; }) ? ' checked' : '') + '> выбрать все</label></div>' +
          b.pending.map(pendingHtml).join('') +
          '<div class="lg-veh"><div class="xs" style="margin:10px 0 6px">Какие машины едут ' + dayName(b.day) + ':</div>' +
          (act.length ? act.map(function (v) { return '<label class="lg-chip' + (L.veh[v.id] ? ' on' : '') + '"><input type="checkbox" data-lveh="' + v.id + '"' + (L.veh[v.id] ? ' checked' : '') + '> ' + esc([v.model, v.plate].filter(Boolean).join(' ')) + (v.driverName ? ' <span class="xs">· ' + esc(v.driverName) + '</span>' : v.kind === 'hired' ? ' <span class="xs">· наёмная</span>' : '') + '</label>'; }).join('') : '<span class="xs">Машин пока нет: добавьте во вкладке «Машины и водители»</span>') + '</div>' +
          '<div class="btns"><button class="btn pri" data-lact="plan">Распределить по машинам</button><span class="xs">Разобьём по направлениям от склада и выстроим лучший порядок объезда</span></div></div>';
      } else h += '<div class="empty">Все заявки распределены</div>';
    }
    h += '<h2>Рейсы <span class="xs">' + b.trips.length + '</span></h2>' + (b.trips.length ? b.trips.map(tripHtml).join('') : '<div class="empty">На этот день рейсов нет</div>');
    $('app').innerHTML = h + '</div>';
  }

  function tripDialog(t) {
    var vs = (L.vehicles || []).filter(function (v) { return v.active || (t && t.vehicle && t.vehicle.id === v.id); });
    var ds = (L.drivers || []).filter(function (d) { return d.active; });
    var cur = t || { day: L.day };
    var body = '<div class="f"><label>Машина</label><select id="tdV">' + opts([['', 'наёмная, не из списка']].concat(vs.map(function (v) { return [v.id, [v.model, v.plate].filter(Boolean).join(' ') + (v.kind === 'hired' ? ' (наёмная)' : '')]; })), cur.vehicle ? cur.vehicle.id : vs[0] ? vs[0].id : '') + '</select></div>' +
      '<div class="f"><label>Водитель</label><select id="tdD">' + opts([['', 'наёмный (данные ниже)']].concat(ds.map(function (d) { return [d.id, d.name]; })), cur.driver ? cur.driver.id : '') + '</select><div class="xs">Пусто — водитель машины по умолчанию</div></div>' +
      '<div class="grid"><div class="f"><label>Наёмный водитель / служба</label><input id="tdEd" value="' + esc(cur.ext && cur.ext.driver || '') + '" placeholder="Яндекс Доставка, Иван"></div>' +
      '<div class="f"><label>Его телефон</label><input id="tdEp" type="tel" value="' + esc(cur.ext && cur.ext.phone || '') + '"></div>' +
      '<div class="f"><label>Госномер наёмной машины</label><input id="tdEn" value="' + esc(cur.ext && cur.ext.plate || '') + '"></div>' +
      '<div class="f"><label>Оплата перевозчику, ₽</label><input id="tdEc" inputmode="decimal" value="' + (cur.extCost != null ? cur.extCost : '') + '"></div></div>' +
      '<div class="f"><label>Заметка водителю</label><input id="tdN" value="' + esc(cur.note || '') + '"></div>';
    modal(t ? 'Рейс: машина и водитель' : 'Новый рейс на ' + dmy(L.day), body, t ? 'Сохранить' : 'Создать', function (bg) {
      var q = function (id) { return bg.querySelector('#' + id).value.trim(); };
      var v = q('tdV'), d = q('tdD'), c = q('tdEc').replace(',', '.');
      var p = { vehicleId: v ? Number(v) : null, extDriver: q('tdEd') || null, extPhone: q('tdEp') || null, extPlate: q('tdEn') || null, extCost: c ? Number(c) : null, note: q('tdN') || null };
      if (d) p.driverId = Number(d); else if (t || !v) p.driverId = null;
      if (!t) p.day = L.day;
      return api(t ? 'PATCH' : 'POST', t ? '/log/trips/' + t.id : '/log/trips', p).then(function () { toast(t ? 'Сохранено' : 'Рейс создан'); reloadDay(); }, function (e) { fail(e); return false; });
    });
  }
  function addStopDialog(t) {
    api('GET', '/log/board?day=' + L.day).then(function (b) {
      if (!b.pending.length) return toast('Нет заявок, которые ждут доставки', true);
      modal('Добавить заявку в рейс', '<div class="f"><select id="asR">' + opts(b.pending.map(function (p) { return [p.requestId, '№' + p.requestId + ' · ' + p.companyName + ' · ' + (p.address || 'без адреса')]; })) + '</select></div>', 'Добавить', function (bg) {
        return api('POST', '/log/trips/' + t.id + '/stops', { requestId: Number(bg.querySelector('#asR').value) }).then(function () { toast('Добавлено'); reloadDay(); }, function (e) { fail(e); return false; });
      });
    }).catch(fail);
  }
  function geoDialog(objId) {
    modal('Точка на карте', '<p class="s" style="margin:0 0 10px">Найдите объект в Яндекс Картах, нажмите на точку и скопируйте ссылку «Поделиться» или координаты</p><div class="f"><input id="gT" placeholder="https://yandex.ru/maps/… или 55.75, 37.61"></div>', 'Сохранить', function (bg) {
      var v = bg.querySelector('#gT').value.trim(); if (!v) return false;
      return api('PUT', '/log/objects/' + objId + '/geo', { text: v }).then(function () { toast('Точка сохранена'); reloadDay(); }, function (e) { fail(e); return false; });
    });
  }
  function findTrip(id) { var l = (L.board ? L.board.trips : []).concat(L.my ? L.my.trips : []); return l.filter(function (t) { return t.id === id; })[0]; }
  function findStop(id) { var r = null; (L.board ? L.board.trips : []).concat(L.my ? L.my.trips : []).forEach(function (t) { t.stops.forEach(function (s) { if (s.id === id) r = { t: t, s: s }; }); }); return r; }

  // ---------- закрытие точки (водитель или логист за него) ----------
  function doneDialog(stopId) {
    var f = findStop(stopId); if (!f) return;
    var s = f.s, files = [], reasons = (L.my && L.my.reasons) || ['нет приёмщика', 'нет пропуска', 'не проехать', 'отказ клиента', 'не тот товар', 'повреждение', 'нет товара', 'другое'];
    var bg = modal('№' + s.requestId + ' · ' + s.companyName, '<div class="s" style="margin-bottom:10px">' + esc(s.address) + '</div>' +
      '<div class="tabs" id="ddRes"><button data-res="done" class="on">Доставлено</button><button data-res="partial">Частично</button><button data-res="failed">Не доставлено</button></div>' +
      '<div class="f" id="ddReasonF" style="display:none"><label>Причина <i>*</i></label><select id="ddReason">' + opts(reasons.map(function (r) { return [r, r]; })) + '</select></div>' +
      '<div class="f" id="ddRecvF"><label>Кто принял <i>*</i></label><input id="ddRecv" value="' + esc(s.object && s.object.resp || '') + '" placeholder="Имя"></div>' +
      '<div class="f"><label>Комментарий</label><input id="ddNote" placeholder="Например: подняли на этаж, оставили у двери"></div>' +
      '<div class="f"><label id="ddPhL">Фото или видео товара на месте <i>*</i></label><div class="lg-shots" id="ddShots"></div>' +
      '<label class="btn sm" style="display:inline-block">' + ic('clip') + 'Снять или выбрать<input type="file" id="ddFile" accept="image/*,video/*" multiple capture="environment" style="display:none"></label> <span class="xs" id="ddUp"></span></div>',
      'Готово', function () {
        var res = bg.querySelector('#ddRes .on').getAttribute('data-res');
        var body = { result: res, receiver: bg.querySelector('#ddRecv').value.trim() || undefined, note: bg.querySelector('#ddNote').value.trim() || undefined, attachmentIds: files.map(function (x) { return x.id; }) };
        if (res !== 'done') body.reason = bg.querySelector('#ddReason').value;
        if (res === 'failed') delete body.receiver;
        if (bg.querySelector('#ddUp').textContent) { toast('Дождитесь загрузки файлов', true); return false; }
        return here().then(function (p) { if (p) { body.lat = p.lat; body.lon = p.lon; } return api('POST', '/log/stops/' + stopId + '/done', body); })
          .then(function () { toast(res === 'done' ? 'Доставлено, заказчик получил фото' : 'Отмечено'); refresh(); }, function (e) { fail(e); return false; });
      });
    bg.querySelector('#ddRes').addEventListener('click', function (e) {
      var b = e.target.closest('[data-res]'); if (!b) return;
      bg.querySelectorAll('#ddRes button').forEach(function (x) { x.classList.toggle('on', x === b); });
      var r = b.getAttribute('data-res');
      bg.querySelector('#ddReasonF').style.display = r === 'done' ? 'none' : '';
      bg.querySelector('#ddRecvF').style.display = r === 'failed' ? 'none' : '';
      bg.querySelector('#ddPhL').innerHTML = r === 'done' ? 'Фото или видео товара на месте <i>*</i>' : 'Фото или видео (что случилось)';
    });
    bg.querySelector('#ddFile').addEventListener('change', function (e) {
      var list = Array.prototype.slice.call(e.target.files || []); e.target.value = '';
      var chain = Promise.resolve();
      list.forEach(function (file, i) {
        chain = chain.then(function () {
          bg.querySelector('#ddUp').textContent = 'Загрузка ' + (i + 1) + ' из ' + list.length + '…';
          return upload(s.requestId, file).then(function (x) {
            files.push(x);
            bg.querySelector('#ddShots').insertAdjacentHTML('beforeend', x.kind === 'photo' ? '<img src="' + x.url + '" alt="">' : x.kind === 'video' ? '<video src="' + x.url + '" muted playsinline></video>' : '<span class="tag">файл</span>');
          });
        });
      });
      chain.catch(fail).then(function () { bg.querySelector('#ddUp').textContent = ''; });
    });
  }
  function refresh() { return L.my ? reloadMy() : reloadDay(); }

  // ---------- водитель ----------
  function viewMy() { loading(); reloadMy().catch(fail); }
  function reloadMy() { return api('GET', '/log/my').then(function (m) { L.my = m; renderMy(); }); }
  function renderMy() {
    var m = L.my, h = '<div class="wrap"><h1>Мои рейсы</h1>';
    if (!m.trips.length) h += '<div class="empty">Рейсов пока нет. Логист назначит — придёт уведомление</div>';
    m.trips.forEach(function (t) {
      var open = t.stops.filter(function (s) { return s.status === 'wait' || s.status === 'arrived'; });
      h += '<div class="card lg-trip"><div class="row"><b class="sp">' + dmy(t.day) + ' · ' + esc(tripCar(t)) + '</b>' + tripPill(t.status) + '</div>' +
        '<div class="s">' + t.stops.length + ' точ. · около ' + km(t.kmPlan) + (t.note ? ' · ' + esc(t.note) : '') + '</div>' +
        '<div class="btns" style="margin-top:8px"><a class="btn sm" href="' + esc(t.routeUrl) + '" target="_blank" rel="noopener">' + ic('external') + 'Весь маршрут</a>' +
        (t.status === 'plan' ? '<button class="btn pri" data-lact="start" data-t="' + t.id + '">Выехал</button>' : '') +
        (t.status === 'route' && !open.length ? '<button class="btn pri" data-lact="finish" data-t="' + t.id + '">Завершить рейс</button>' : '') + '</div>';
      t.stops.forEach(function (s, i) {
        var o = s.object || {}, act = t.status === 'route' && (s.status === 'wait' || s.status === 'arrived'), next = act && s === open[0];
        h += '<div class="lg-stop' + (next ? ' next' : '') + '"><div class="row"><span class="lg-n">' + (i + 1) + '</span><b class="sp">' + esc(s.address || 'адрес не указан') + '</b>' + stopPill(s.status) + '</div>' +
          '<div class="s">№' + s.requestId + ' · ' + esc(s.companyName) + ' · ' + s.items + ' поз.</div>' +
          '<div class="xs">' + objLine(o) + '</div>' + (o.info ? '<div class="xs">' + esc(o.info) + '</div>' : '') +
          (o.resp ? '<div class="s">Принимает: ' + esc(o.resp) + ' ' + tel(o.respPhone) + '</div>' : '') +
          (act ? '<div class="btns" style="margin-top:6px"><a class="btn sm" href="' + esc(navLink(s)) + '" target="_blank" rel="noopener">' + ic('external') + 'Навигатор</a>' +
            (o.respPhone ? '<a class="btn sm" href="tel:' + esc(o.respPhone.replace(/[^\d+]/g, '')) + '">' + ic('phone') + 'Позвонить</a>' : '') +
            (s.status === 'wait' ? '<button class="btn sm" data-lact="arrived" data-s="' + s.id + '">Приехал</button>' : '') +
            '<button class="btn sm ' + (next ? 'acc' : '') + '" data-lact="doneDlg" data-s="' + s.id + '">Сдать товар</button></div>' : '') +
          (s.receiver ? '<div class="xs">Принял(а): ' + esc(s.receiver) + '</div>' : '') + (s.reason ? '<div class="xs">Причина: ' + esc(s.reason) + '</div>' : '') + '</div>';
      });
      if (t.status === 'done') h += '<div class="xs" style="margin-top:6px">Пробег ' + km(t.kmFact != null ? t.kmFact : t.kmPlan) + (t.pay != null ? ' · к оплате ' + money(t.pay) : '') + '</div>';
      h += '</div>';
    });
    if (m.rateTrip || m.rateKm) h += '<p class="xs">Оплата: ' + money(m.rateTrip) + ' за рейс + ' + money(m.rateKm) + ' за км</p>';
    $('app').innerHTML = h + '</div>';
  }
  function finishDialog(t) {
    modal('Завершить рейс', '<p class="s" style="margin:0 0 10px">По плану ' + km(t.kmPlan) + '. Если ездили иначе, впишите пробег по одометру</p><div class="f"><label>Пробег, км</label><input id="fK" inputmode="decimal" placeholder="' + (t.kmPlan || '') + '"></div>', 'Завершить', function (bg) {
      var v = bg.querySelector('#fK').value.trim().replace(',', '.');
      return api('POST', '/log/trips/' + t.id + '/finish', v ? { kmFact: Number(v) } : {}).then(function () { toast('Рейс завершён'); refresh(); }, function (e) { fail(e); return false; });
    });
  }

  // ---------- архив ----------
  function range(def) { if (!L.from) { L.from = addDays(today(), -(def || 30)); L.to = today(); } }
  function rangeHtml(extra) {
    return '<div class="row lg-days" style="flex-wrap:wrap"><input type="date" class="inp" id="lgFrom" value="' + L.from + '" style="width:auto"> — <input type="date" class="inp" id="lgTo" value="' + L.to + '" style="width:auto">' + (extra || '') + '</div>';
  }
  function viewArchive() {
    range(); loading();
    api('GET', '/log/archive?from=' + L.from + '&to=' + L.to + (L.q ? '&q=' + encodeURIComponent(L.q) : '')).then(function (a) {
      var h = '<div class="wrap wide"><h1>Логистика</h1>' + tabs('archive') + rangeHtml('<input class="inp" id="lgQ" placeholder="Клиент, адрес, № заявки или отгрузки" value="' + esc(L.q) + '" style="flex:1;min-width:200px"><button class="btn sm" data-lact="arcFind">Найти</button><button class="btn sm" data-lact="csv" data-k="deliveries">Скачать таблицу</button>');
      h += '<p class="xs">Все доставки с фото и видео, кто принял и отгрузки МойСклад — для подсчёта и спорных случаев. Файлы хранятся в переписке заявки.</p>';
      h += a.rows.length ? '<div class="list">' + a.rows.map(function (r) {
        return '<div class="card" style="cursor:default"><div class="row"><b class="sp">' + dmy(r.day) + ' · <a href="#/r/' + r.requestId + '">№' + r.requestId + '</a> · ' + esc(r.companyName) + '</b>' + stopPill(r.status) + '</div>' +
          '<div class="s">' + esc(r.address) + '</div><div class="xs">' + esc([r.driver, r.plate].filter(Boolean).join(', ')) + (r.doneAt ? ' · ' + hhmm(r.doneAt) : '') + (r.receiver ? ' · принял(а): ' + esc(r.receiver) : '') + (r.reason ? ' · причина: ' + esc(r.reason) : '') +
          (r.shipments ? ' · отгрузки: ' + esc(r.shipments) : '') + (r.note ? ' · ' + esc(r.note) : '') + '</div>' +
          (r.files.length ? '<div class="lg-shots">' + r.files.map(function (f) { return f.kind === 'photo' ? '<img data-latt="' + f.id + '" data-lact="photo" alt="">' : f.kind === 'video' ? '<video data-latt="' + f.id + '" controls playsinline preload="none"></video>' : '<span class="tag">' + esc(f.name) + '</span>'; }).join('') + '</div>' : (r.status === 'done' ? '<div class="xs"><span class="tag warn">без фото</span></div>' : '')) + '</div>';
      }).join('') + '</div>' : '<div class="empty">За этот период доставок нет</div>';
      $('app').innerHTML = h + '</div>';
      $('app').querySelectorAll('[data-latt]').forEach(function (el) { blobUrl(el.getAttribute('data-latt')).then(function (u) { el.src = u; }).catch(function () { el.replaceWith(document.createTextNode('файл недоступен')); }); });
    }).catch(fail);
  }

  // ---------- деньги ----------
  function viewMoney() {
    if (!L.from || L.money !== true) { var t = today(); L.from = t.slice(0, 8) + '01'; L.to = t; L.money = true; }
    loading();
    api('GET', '/log/finance?from=' + L.from + '&to=' + L.to).then(function (f) {
      var t = f.totals;
      var h = '<div class="wrap wide"><h1>Логистика</h1>' + tabs('money') + rangeHtml('<button class="btn sm" data-lact="moneyGo">Показать</button><button class="btn sm" data-lact="csv" data-k="salary">Зарплата в таблицу</button><button class="btn sm" data-lact="csv" data-k="trips">Рейсы в таблицу</button>') +
        '<div class="lg-kpis">' + kpi('Рейсов', t.trips) + kpi('Доставок', t.delivered) + kpi('Пробег', km(t.km)) + kpi('Своим водителям', money(t.pay)) + kpi('Наёмным', money(t.hired)) + kpi('Доставка в среднем', t.perDelivery != null ? money(t.perDelivery) : '—') + '</div>' +
        '<h2>Водители и перевозчики</h2><div class="card"><table><tr><th>Кто</th><th class="num">Рейсов</th><th class="num">Доставок</th><th class="num">Км</th><th class="num">К оплате</th></tr>' +
        (f.drivers.length ? f.drivers.map(function (d) { return '<tr><td>' + esc(d.name) + (d.hired ? ' <span class="tag">наёмный</span>' : '') + '</td><td class="num">' + d.trips + '</td><td class="num">' + d.stops + '</td><td class="num">' + km(d.km) + '</td><td class="num"><b>' + money(d.pay) + '</b></td></tr>'; }).join('') : '<tr><td colspan="5" class="xs">Завершённых рейсов нет</td></tr>') + '</table></div>' +
        '<h2>Рейсы</h2><div class="card"><table><tr><th>Дата</th><th>Водитель</th><th>Машина</th><th class="num">Точек</th><th class="num">Км</th><th class="num">Оплата</th></tr>' +
        f.trips.map(function (r) { return '<tr><td>' + dmy(r.day) + '</td><td>' + esc(r.driver || '—') + '</td><td>' + esc(r.plate || '—') + '</td><td class="num">' + r.delivered + '/' + r.stops + '</td><td class="num">' + km(r.km) + '</td><td class="num">' + money(r.pay) + '</td></tr>'; }).join('') + '</table></div>';
      $('app').innerHTML = h + '<p class="xs">Свой водитель: ставка за рейс + за километр (ставки во вкладке «Машины и водители», фиксируются при завершении рейса). Наёмный: сумма перевозчику из рейса.</p></div>';
    }).catch(fail);
  }
  function kpi(label, v, cls) { return '<div class="card lg-kpi' + (cls ? ' ' + cls : '') + '"><div class="xs">' + label + '</div><div class="lg-kv">' + v + '</div></div>'; }

  // ---------- машины, водители, ставки, склад ----------
  function viewFleet() {
    loading();
    Promise.all([api('GET', '/log/vehicles'), api('GET', '/log/drivers'), api('GET', '/log/settings')]).then(function (x) {
      L.vehicles = x[0]; L.drivers = x[1]; L.settings = x[2];
      var s = x[2];
      var h = '<div class="wrap wide"><h1>Логистика</h1>' + tabs('fleet') +
        '<h2>Машины</h2><div class="card">' + (x[0].length ? '<table><tr><th>Машина</th><th>Водитель</th><th></th></tr>' + x[0].map(function (v) {
          return '<tr' + (v.active ? '' : ' style="opacity:.5"') + '><td><b>' + esc(v.plate) + '</b> ' + esc(v.model || '') + (v.kind === 'hired' ? ' <span class="tag">наёмная</span>' : '') + (v.capacityKg ? ' <span class="xs">до ' + v.capacityKg + ' кг</span>' : '') + '</td><td>' + esc(v.driverName || '—') + '</td><td class="num"><button class="btn sm" data-lact="vehEdit" data-v="' + v.id + '">Изменить</button></td></tr>';
        }).join('') + '</table>' : '<div class="xs">Машин нет</div>') + '<div class="btns"><button class="btn sm pri" data-lact="vehEdit">' + ic('plus') + 'Машина</button></div></div>' +
        '<h2>Водители</h2><div class="card">' + (x[1].length ? x[1].map(function (d) {
          return '<div class="row" style="padding:5px 0;flex-wrap:wrap' + (d.active ? '' : ';opacity:.5') + '"><span class="sp">' + esc(d.name) + ' <span class="xs">' + esc(d.phone || '') + (d.hasPassword ? '' : ' · <span class="tag warn">пароль не задан</span>') + (d.active ? '' : ' · отключён') + '</span></span>' +
            (d.active ? '<button class="btn sm" data-act="resetCode" data-id="' + d.id + '" data-name="' + esc(d.name) + '">' + ic('key') + 'Код для пароля</button>' : '') +
            '<button class="btn sm" data-lact="drvActive" data-d="' + d.id + '" data-on="' + (d.active ? 0 : 1) + '">' + (d.active ? 'Отключить' : 'Включить') + '</button></div>';
        }).join('') : '<div class="xs">Водителей нет</div>') + '<div class="btns"><button class="btn sm pri" data-lact="drvAdd">' + ic('plus') + 'Водитель</button><span class="xs">Водитель входит по телефону; пароль задаёт сам по коду, который вы ему отправите</span></div></div>' +
        '<h2>Склад и оплата водителей</h2><div class="card"><div class="grid">' +
        '<div class="f span2"><label>Адрес склада</label><input id="stA" value="' + esc(s.whAddress) + '" placeholder="Москва, …"></div>' +
        '<div class="f span2"><label>Точка склада на карте ' + (s.depot ? '<span class="tag ok">' + s.depot.lat.toFixed(5) + ', ' + s.depot.lon.toFixed(5) + '</span>' : '<span class="tag warn">не задана</span>') + '</label><input id="stC" placeholder="Ссылка из Яндекс Карт или «55.75, 37.61». Пусто — найдём по адресу"></div>' +
        '<div class="f"><label>За рейс, ₽</label><input id="stT" inputmode="decimal" value="' + s.rateTrip + '"></div><div class="f"><label>За километр, ₽</label><input id="stK" inputmode="decimal" value="' + s.rateKm + '"></div></div>' +
        '<div class="btns" style="margin-top:4px"><button class="btn sm pri" data-lact="saveSettings">Сохранить</button></div></div>';
      $('app').innerHTML = h + '</div>';
    }).catch(fail);
  }
  function vehDialog(id) {
    var v = (L.vehicles || []).filter(function (x) { return x.id === id; })[0] || { kind: 'own', active: true };
    var ds = (L.drivers || []).filter(function (d) { return d.active || d.id === v.driverId; });
    modal(v.id ? 'Машина ' + v.plate : 'Новая машина', '<div class="grid"><div class="f"><label>Госномер <i>*</i></label><input id="vP" value="' + esc(v.plate || '') + '" placeholder="А123ВС 77"></div>' +
      '<div class="f"><label>Модель</label><input id="vM" value="' + esc(v.model || '') + '" placeholder="Газель Next"></div>' +
      '<div class="f"><label>Чья</label><select id="vK">' + opts([['own', 'своя'], ['hired', 'наёмная']], v.kind) + '</select></div>' +
      '<div class="f"><label>Грузоподъёмность, кг</label><input id="vC" inputmode="numeric" value="' + (v.capacityKg || '') + '"></div>' +
      '<div class="f span2"><label>Водитель</label><select id="vD">' + opts([['', 'без постоянного водителя']].concat(ds.map(function (d) { return [d.id, d.name]; })), v.driverId || '') + '</select></div>' +
      (v.id ? '<div class="f span2"><label class="row" style="cursor:pointer"><input type="checkbox" id="vA"' + (v.active ? ' checked' : '') + ' style="width:auto"> в работе</label></div>' : '') + '</div>', 'Сохранить', function (bg) {
      var q = function (k) { return bg.querySelector('#' + k).value.trim(); };
      if (!q('vP')) { toast('Укажите госномер', true); return false; }
      var b = { plate: q('vP'), model: q('vM'), kind: q('vK'), capacityKg: q('vC') ? Number(q('vC')) : null, driverId: q('vD') ? Number(q('vD')) : null };
      if (v.id) b.active = bg.querySelector('#vA').checked;
      return api(v.id ? 'PATCH' : 'POST', v.id ? '/log/vehicles/' + v.id : '/log/vehicles', b).then(function () { toast('Сохранено'); viewFleet(); }, function (e) { fail(e); return false; });
    });
  }

  // ---------- панель руководителя ----------
  function viewPanel() {
    loading();
    var debts = S.me.role === 'admin' ? api('GET', '/debts').catch(function () { return null; }) : Promise.resolve(null);
    Promise.all([api('GET', '/log/dashboard'), debts]).then(function (x) {
      var d = x[0], ts = d.today.stops, tt = d.today.trips, m = d.month, f = m.finance;
      var closedToday = (ts.done || 0) + (ts.partial || 0) + (ts.failed || 0), allToday = closedToday + (ts.wait || 0) + (ts.arrived || 0);
      var h = '<div class="wrap wide"><h1>Логистика</h1>' + tabs('panel') +
        '<h2>Сегодня, ' + dmy(d.day) + '</h2><div class="lg-kpis">' +
        kpi('Ждут доставки', d.today.pending, d.today.pending ? 'warn' : '') + kpi('Рейсов', (tt.plan || 0) + (tt.route || 0) + (tt.done || 0)) + kpi('В пути', tt.route || 0) +
        kpi('Точек закрыто', closedToday + ' из ' + allToday) + kpi('Проблемных', (ts.partial || 0) + (ts.failed || 0), (ts.partial || ts.failed) ? 'bad' : '') +
        (d.today.stale ? kpi('Не закрыты рейсы прошлых дней', d.today.stale, 'bad') : '') + '</div>' +
        '<h2>С ' + dmy(m.from) + '</h2><div class="lg-kpis">' + kpi('Доставлено полностью', m.completePct != null ? m.completePct + '%' : '—', m.completePct != null && m.completePct < 90 ? 'warn' : 'ok') +
        kpi('Доставок', m.delivered + m.partial) + kpi('Частично', m.partial) + kpi('Не доставлено', m.failed) + kpi('Пробег', km(f.km)) + kpi('Затраты на доставку', money(f.pay + f.hired)) + kpi('Доставка в среднем', f.perDelivery != null ? money(f.perDelivery) : '—') + '</div>';
      if (m.reasons.length) h += '<h2>Почему не довезли</h2><div class="card">' + m.reasons.map(function (r) { return '<div class="row" style="padding:3px 0"><span class="sp">' + esc(r.reason) + '</span><b>' + r.n + '</b></div>'; }).join('') + '</div>';
      h += '<h2>Проблемы за неделю</h2>' + (d.problems.length ? '<div class="list">' + d.problems.map(function (p) {
        return '<div class="card" data-go="#/r/' + p.requestId + '"><div class="row"><b class="sp">' + dmy(p.day) + ' · №' + p.requestId + ' · ' + esc(p.companyName) + '</b>' + stopPill(p.status) + (p.status === 'done' && !p.media ? '<span class="tag warn">без фото</span>' : '') + '</div><div class="xs">' + esc(p.address) + (p.driver ? ' · ' + esc(p.driver) : '') + (p.reason ? ' · ' + esc(p.reason) : '') + '</div></div>';
      }).join('') + '</div>' : '<div class="empty">Проблем нет</div>');
      if (x[1]) h += '<h2>Долги заказчиков</h2><div class="lg-kpis">' + kpi('Всего долг', money(x[1].total), x[1].total ? 'warn' : 'ok') + kpi('Неделя и больше без оплаты', x[1].red, x[1].red ? 'bad' : 'ok') + '</div><div class="btns" style="margin-top:0"><button class="btn sm" data-go="#/debts">Открыть долги</button></div>';
      $('app').innerHTML = h + '</div>';
    }).catch(fail);
  }

  // ---------- долги заказчиков (руководитель и менеджеры) ----------
  function viewDebts() {
    loading();
    api('GET', '/debts').then(function (d) {
      var h = '<div class="wrap wide"><div class="row"><h1 class="sp">Долги заказчиков</h1><button class="btn sm" data-lact="csv" data-k="debts">Скачать таблицу</button></div>' +
        '<p class="xs">По отгрузкам МойСклад за полгода: отгружено минус оплачено. Обновляется вместе с остатками. Красный — неделя и больше без оплаты.</p>' +
        '<div class="lg-kpis">' + kpi('Всего долг', money(d.total), d.total ? 'warn' : 'ok') + kpi('Красных', d.red, d.red ? 'bad' : 'ok') + '</div>';
      h += d.rows.length ? '<div class="card"><table><tr><th></th><th>Контрагент</th>' + (S.me.role === 'admin' ? '<th>Менеджер</th>' : '') + '<th class="num">Долг</th><th class="num">Дней</th><th>Последняя отгрузка</th></tr>' + d.rows.map(function (r) {
        return '<tr data-lact="debt" data-cp="' + esc(r.counterpartyId) + '" style="cursor:pointer"><td><span class="lg-dot ' + r.risk + '"></span></td><td>' + esc(r.name) + '</td>' + (S.me.role === 'admin' ? '<td>' + esc(r.manager || '—') + '</td>' : '') +
          '<td class="num"><b>' + money(r.debt) + '</b></td><td class="num">' + (r.days != null ? r.days : '') + '</td><td>' + (r.last ? when(r.last) : '') + '</td></tr><tr id="debt-' + esc(r.counterpartyId) + '" style="display:none"><td></td><td colspan="5"></td></tr>';
      }).join('') + '</table></div>' : '<div class="empty">Отгрузок из МойСклад пока нет</div>';
      $('app').innerHTML = h + '</div>';
    }).catch(fail);
  }
  function debtRows(cp, el) {
    var row = document.getElementById('debt-' + cp); if (!row) return;
    if (row.style.display !== 'none') { row.style.display = 'none'; return; }
    api('GET', '/debts/' + encodeURIComponent(cp)).then(function (l) {
      row.lastChild.innerHTML = '<table>' + l.map(function (x) { return '<tr><td>' + esc(x.number) + '</td><td>' + when(x.moment) + '</td><td class="num">' + money(x.sum) + '</td><td class="num">оплачено ' + money(x.payed) + '</td><td class="num">' + (x.debt > 0.5 ? '<b>' + money(x.debt) + '</b> · ' + x.days + ' дн.' : '<span class="tag ok">оплачено</span>') + '</td></tr>'; }).join('') + '</table>';
      row.style.display = '';
    }).catch(fail);
  }

  // ---------- действия ----------
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-lact]'); if (!el) return;
    var a = el.getAttribute('data-lact'), n = function (k) { return Number(el.getAttribute('data-' + k)); };
    switch (a) {
      case 'day': L.day = addDays(L.day, n('d')); L.sel = {}; return reloadDay().catch(fail);
      case 'selAll': { var on = el.checked; L.board.pending.forEach(function (p) { L.sel[p.requestId] = on; }); return renderDay(); }
      case 'plan': {
        var req = Object.keys(L.sel).filter(function (k) { return L.sel[k]; }).map(Number), veh = Object.keys(L.veh).filter(function (k) { return L.veh[k]; }).map(Number);
        if (!req.length) return toast('Отметьте заявки', true);
        if (!veh.length) return toast('Отметьте машины', true);
        return api('POST', '/log/plan', { day: L.day, requestIds: req, vehicleIds: veh }).then(function (r) {
          L.sel = {}; toast('Рейсов: ' + r.tripIds.length + (r.noGeo.length ? '. Не нашли на карте: №' + r.noGeo.join(', №') + ' — они в конце, поставьте точку' : ''), r.noGeo.length > 0); return reloadDay();
        }).catch(fail);
      }
      case 'noDelivery': ev.preventDefault(); return ask('Заявка №' + n('r') + ': заказчик забирает сам?', { text: 'Заявка уйдёт из списка «Ждут доставки»', ok: 'Самовывоз' }).then(function (y) { if (y) return api('PUT', '/log/requests/' + n('r') + '/delivery', { noDelivery: true }).then(reloadDay).catch(fail); });
      case 'newTrip': return tripDialog(null);
      case 'tripEdit': return tripDialog(findTrip(n('t')));
      case 'tripDel': return ask('Отменить рейс?', { text: 'Заявки вернутся в «Ждут доставки»', ok: 'Отменить рейс', cancel: 'Не отменять', danger: true }).then(function (y) { if (y) return api('DELETE', '/log/trips/' + n('t')).then(reloadDay).catch(fail); });
      case 'addStop': return addStopDialog(findTrip(n('t')));
      case 'unstop': return api('DELETE', '/log/stops/' + n('s')).then(reloadDay).catch(fail);
      case 'move': return api('POST', '/log/stops/' + n('s') + '/move', { dir: n('dir') }).then(reloadDay).catch(fail);
      case 'optimize': return api('POST', '/log/trips/' + n('t') + '/optimize').then(function () { toast('Порядок пересчитан'); return reloadDay(); }).catch(fail);
      case 'geo': return geoDialog(n('o'));
      case 'pass': {
        var f = findStop(n('s')), o = f.s.object || {}, txt = passText(f.t, f.s), w = wa(o.respPhone, txt);
        var bg = modal('Пропуск: №' + f.s.requestId, '<p class="s" style="margin:0 0 8px">Отправьте ответственному на объекте (' + esc(o.resp || 'не указан') + (o.respPhone ? ', ' + esc(o.respPhone) : '') + ') — он закажет пропуск</p><textarea class="inp" rows="6" readonly>' + esc(txt) + '</textarea>' +
          '<div class="btns"><button class="btn sm" data-copy="1">' + ic('copy') + 'Скопировать</button>' + (w ? '<a class="btn sm acc" href="' + w + '" target="_blank" rel="noopener">Отправить в WhatsApp</a>' : '') + '</div>', null);
        bg.querySelector('[data-copy]').addEventListener('click', function () { copy(txt); });
        return;
      }
      case 'loaded': return api('POST', '/log/trips/' + n('t') + '/loaded').then(function () { toast('Отмечено: погружено'); return reloadDay(); }).catch(fail);
      case 'start': return api('POST', '/log/trips/' + n('t') + '/start').then(function () { toast('Хорошей дороги! Заказчики получили уведомление'); return refresh(); }).catch(fail);
      case 'arrived': return here().then(function () { return api('POST', '/log/stops/' + n('s') + '/arrived'); }).then(function () { toast('Отмечено: на месте'); return refresh(); }).catch(fail);
      case 'doneDlg': return doneDialog(n('s'));
      case 'finish': return finishDialog(findTrip(n('t')));
      case 'arcFind': L.q = ($('lgQ') || {}).value || ''; L.from = $('lgFrom').value || L.from; L.to = $('lgTo').value || L.to; return viewArchive();
      case 'moneyGo': L.from = $('lgFrom').value || L.from; L.to = $('lgTo').value || L.to; return viewMoney();
      case 'csv': if ($('lgFrom')) { L.from = $('lgFrom').value; L.to = $('lgTo').value; } return download(el.getAttribute('data-k'));
      case 'photo': return lightbox(el.src);
      case 'vehEdit': return vehDialog(n('v'));
      case 'drvAdd': return modal('Новый водитель', '<div class="f"><label>Имя и фамилия</label><input id="dN"></div><div class="f"><label>Телефон</label><input id="dP" type="tel" placeholder="+7 999 123-45-67"></div>', 'Добавить', function (bg) {
        var b = { name: bg.querySelector('#dN').value.trim(), phone: bg.querySelector('#dP').value.trim() };
        if (!b.name || !b.phone) { toast('Заполните имя и телефон', true); return false; }
        return api('POST', '/log/drivers', b).then(function (r) { viewFleet(); setTimeout(function () { resetCode(r.id, b.name); }, 300); }, function (e) { fail(e); return false; });
      });
      case 'drvActive': return api('PATCH', '/log/drivers/' + n('d'), { active: n('on') === 1 }).then(viewFleet).catch(fail);
      case 'saveSettings': {
        var num = function (id) { var v = $(id).value.trim().replace(',', '.'); return v === '' ? 0 : Number(v); };
        return api('PUT', '/log/settings', { whAddress: $('stA').value.trim(), whCoords: $('stC').value.trim() || undefined, rateTrip: num('stT'), rateKm: num('stK') })
          .then(function (r) { toast(r.geo === false ? 'Сохранено, но адрес склада не нашли на карте: вставьте ссылку на точку' : 'Сохранено', r.geo === false); viewFleet(); }).catch(fail);
      }
      case 'debt': return debtRows(el.getAttribute('data-cp'), el);
    }
  });
  document.addEventListener('change', function (ev) {
    var el = ev.target;
    if (el.hasAttribute('data-lsel')) { L.sel[el.getAttribute('data-lsel')] = el.checked; el.closest('.lg-pend').classList.toggle('on', el.checked); return; }
    if (el.hasAttribute('data-lveh')) { L.veh[el.getAttribute('data-lveh')] = el.checked; el.closest('.lg-chip').classList.toggle('on', el.checked); return; }
    if (el.id === 'lgDay' && el.value) { L.day = el.value; L.sel = {}; reloadDay().catch(fail); }
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target.id === 'lgQ') { ev.preventDefault(); L.q = ev.target.value; viewArchive(); } });

  // ---------- навигация ----------
  function nav(me) {
    if (me.role === 'driver') return [['#/', 'Мои рейсы']];
    var n = [];
    if (me.role === 'admin' || me.role === 'logist' || me.role === 'picker') n.push(['#/log', 'Логистика']);
    if (me.role === 'admin' || me.role === 'manager') n.push(['#/debts', 'Долги']);
    return n;
  }
  function route(h) {
    var r = S.me.role;
    if (r === 'driver' && h !== '/settings' && h !== '/help') { L.board = null; viewMy(); return true; }
    L.my = null;
    if (h === '/debts' && (r === 'admin' || r === 'manager')) { viewDebts(); return true; }
    if (!isLog()) return false;
    if (h === '/' && r === 'logist') h = '/log';
    if (h === '/log') { viewDay(); return true; }
    if (!isLog()) return false;
    if (h === '/log/panel') { viewPanel(); return true; }
    if (h === '/log/archive') { L.money = false; L.from = null; viewArchive(); return true; }
    if (h === '/log/money') { viewMoney(); return true; }
    if (h === '/log/fleet') { viewFleet(); return true; }
    return false;
  }
  return { route: route, nav: nav };
})();
