/* Движок инструкции: разделы и статьи лежат в customer.js и staff.js, здесь меню, поиск и показ статьи. */
{
  const $ = (s) => document.querySelector(s), G = window.GUIDE, all = G.flatMap((s) => s.items.map((a) => ({ ...a, sec: s.title })));
  const strip = (h) => h.replace(/<h2>/g, '. ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const low = (t) => t.toLowerCase().replace(/ё/g, 'е');
  all.forEach((a) => { a.text = strip(a.html); });
  $('nav').innerHTML = G.map((s) => `<h2>${s.title}</h2>` + s.items.map((a) => `<a href="#${a.id}">${a.t}</a>`).join('')).join('');
  const show = () => {
    const id = location.hash.slice(1), i = Math.max(0, all.findIndex((a) => a.id === id)), a = all[i];
    $('main').innerHTML = `<p class="crumb">${a.sec}</p><h1>${a.t}</h1>` + (a.lead ? `<p class="lead">${a.lead}</p>` : '') + a.html;
    const hs = [...document.querySelectorAll('main h2')];
    if (hs.length > 2 && i) {
      const t = document.createElement('div'); t.className = 'toc'; t.innerHTML = '<b>В этой статье</b>';
      hs.forEach((h) => { const l = document.createElement('a'); l.href = '#' + a.id; l.textContent = h.textContent; l.onclick = (e) => { e.preventDefault(); h.scrollIntoView({ block: 'start' }); }; t.append(l); });
      $('main').insertBefore(t, $('main .lead')?.nextSibling || hs[0]);
    }
    const p = all[i - 1], n = all[i + 1];
    $('main').insertAdjacentHTML('beforeend', '<div class="next">' + (p ? `<a href="#${p.id}"><small>Назад</small>${p.t}</a>` : '') + (n ? `<a href="#${n.id}"><small>Дальше</small>${n.t}</a>` : '') + '</div><p class="small">Имена, компании, цены и телефоны на картинках вымышленные.</p>');
    document.querySelectorAll('nav a').forEach((x) => x.classList.toggle('on', x.getAttribute('href') === '#' + a.id));
    const on = $('nav a.on'), nav = $('nav'); if (on && getComputedStyle(nav).position === 'sticky') nav.scrollTop = on.offsetTop - nav.clientHeight / 2;
    document.body.classList.remove('open'); $('#q').value = ''; scrollTo(0, 0);
  };
  const find = () => {
    const q = low($('#q').value.trim()); if (q.length < 2) return show();
    const w = q.split(/\s+/), r = all.map((a) => ({ a, t: low(a.t), x: low(a.text) })).filter((o) => w.every((k) => (o.t + ' ' + o.x).includes(k))).sort((m, n) => n.t.includes(w[0]) - m.t.includes(w[0]));
    $('main').innerHTML = `<h1>Поиск</h1><div class="res">` + (r.length ? r.map((o) => { const at = Math.max(0, o.x.indexOf(w[0])), s = o.a.text.slice(Math.max(0, at - 60), at + 140); return `<a href="#${o.a.id}">${esc(o.a.t)}<span>${esc(o.a.sec)} · …${esc(s)}…</span></a>`; }).join('') : '<p>Ничего не нашлось. Попробуйте другое слово, например «пароль», «счёт», «рейс».</p>') + '</div>';
  };
  addEventListener('hashchange', show);
  $('#q').addEventListener('input', find);
  $('#menu').addEventListener('click', () => document.body.classList.toggle('open'));
  document.addEventListener('click', (e) => {
    const same = e.target.closest('a[href^="#"]'); if (same && same.getAttribute('href') === location.hash) show();
    const pic = e.target.closest('.pic'); if (pic) { const d = $('dialog'); d.innerHTML = pic.querySelector('img').outerHTML; d.showModal(); }
    if (e.target.closest('dialog')) $('dialog').close();
  });
  show();
}
