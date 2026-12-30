import type { Queryable } from './db.js';

/**
 * Подбор товара из нашего каталога по строке заказчика («ротбанд 30кг», «гкл кнауф 12.5», «пп 60х27 3м»).
 * Без ИИ: слова приводятся к основе, у каждого вес по редкости в каталоге (редкое слово вроде «ротбанд» важнее «штукатурка»),
 * размеры «2500х1200х12,5» дают и целое, и части, сокращения и бренды на латинице сводятся к одному слову.
 * Оценка 0..1 — доля веса слов запроса, найденных в названии товара.
 */

// Сокращения и написания, которые транслит сам не сводит (и в запросе, и в названиях товаров).
// Бренды вроде «кнауф/knauf», «ротбанд/rotband», «волма/volma», «рехау/rehau» сводятся транслитом сами.
const SAME: Record<string, string> = {
  гкл: 'гипсокартон', гипсокартонн: 'гипсокартон', гипрок: 'gyproc', гвл: 'гипсоволокн', гклв: 'гипсокартон влагостойк',
  вальтек: 'valtec', валтек: 'valtec', церезит: 'ceresit', юнис: 'unis', стаут: 'stout', штоут: 'stout', кнайф: 'knauf',
  тексас: 'texas', weber: 'vetonit', вебер: 'vetonit', ceresit: 'ceresit', мапей: 'mapei', бостик: 'bostik', тиккурила: 'tikkurila',
  'см11': 'cm11', см: 'cm', ск: 'ck', пена: 'пен', саморезы: 'саморез', шуруп: 'саморез',
  гипсокартонный: 'гипсокартон', влагостойкий: 'влагостойк', влагостойкая: 'влагостойк', вл: 'влагостойк',
  оцинк: 'оцинкован', оц: 'оцинкован', нерж: 'нержавеющ', металлопл: 'металлопластик', мп: 'металлопластик',
  ппр: 'полипропилен', pp: 'полипропилен', плиточн: 'плитк', шпатлевк: 'шпаклевк', шпатлевка: 'шпаклевк', шпаклёвка: 'шпаклевк',
};
// Сокращения: одно слово запроса → несколько слов.
const EXPAND: Record<string, string[]> = {
  пп: ['профил', 'потолочн'],
  пн: ['профил', 'направляющ'],
  пс: ['профил', 'стоечн'],
  ппн: ['профил', 'потолочн', 'направляющ'],
  ввгнг: ['ввгнг'],
};
// Слова-единицы и служебные: в запросе не ищем.
const SKIP_WORDS = ['шт', 'штук', 'штуки', 'штука', 'мешк', 'мешок', 'меш', 'лист', 'листов', 'упак', 'упаковк', 'уп', 'пачк', 'рулон', 'рул', 'компл', 'комплект',
  'по', 'для', 'на', 'с', 'и', 'в', 'из', 'под', 'к', 'от', 'или', 'nbsp', 'product', 'catalog', 'html', 'www', 'ru', 'https', 'http'];
const ENDINGS = ['ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ый', 'ий', 'ой', 'ов', 'ев', 'ам', 'ям', 'ах', 'ях', 'ом', 'ем', 'ы', 'и', 'а', 'я', 'у', 'ю', 'е', 'о', 'ь'];
const CURVE: Record<string, string> = { в: 'b', б: 'b', с: 'c', д: 'd', b: 'b', c: 'c', d: 'd' };
const TR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

// Те же окончания в транслите: «gipsovaya» из ссылки на товар → «gipsov», как «гипсовая» → «гипсов» → «gipsov».
const LAT_ENDINGS = ['yami', 'yaya', 'ami', 'ogo', 'ego', 'omu', 'emu', 'ymi', 'imi', 'aya', 'yah', 'yam', 'oe', 'ee', 'ye', 'ie', 'yy', 'iy', 'oy', 'ov', 'ev', 'am', 'ah', 'om', 'em', 'ya', 'yu', 'y', 'i', 'a', 'u', 'e', 'o'];

function stem(w: string): string {
  if (/[а-я]/.test(w)) {
    for (const e of ENDINGS) if (w.length - e.length >= 4 && w.endsWith(e)) return w.slice(0, -e.length);
    return w;
  }
  if (w.length >= 6 && /^[a-z]+$/.test(w)) for (const e of LAT_ENDINGS) if (w.length - e.length >= 4 && w.endsWith(e)) return w.slice(0, -e.length);
  return w;
}
// Одно пространство для кириллицы и латиницы: «кнауф» и «knauf», «штукатурк» и «shtukaturka» из ссылки на товар.
function key(w: string): string {
  if (/[а-я]/.test(w)) return [...w].map((c) => TR[c] ?? c).join('');
  return w.replace(/shch/g, 'sch').replace(/kh/g, 'h').replace(/iy\b/g, 'y').replace(/yy\b/g, 'y');
}
const SKIP = new Set(SKIP_WORDS.map((w) => key(stem(w))));

/** Слова строки: нижний регистр, ё = е, 12,5 = 12.5, 60х27 = 60x27 (и части 60, 27), основа слова, транслит. */
export function tokens(s: string): string[] {
  const t = s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/["″“”«»']/g, ' ')
    .replace(/(\d),(\d)/g, '$1.$2')
    // Автоматы: «10А тип В», «10Авб», «В10», «С16» → b10 / c16 (кириллица и латиница одинаково, характеристика + ток).
    .replace(/(\d{1,3})\s*а\s*(?:тип\s*|х-?ка\s*)?([bcdвсдб])[а-яb-d]?(?![a-zа-я])/g, (_m, n: string, c: string) => ` ${n} ${CURVE[c] ?? c}${n} `)
    .replace(/(^|[^a-zа-я])([bcdвсд])(\d{1,3})(?![\d.x])/g, (_m, p: string, c: string, n: string) => `${p}${CURVE[c] ?? c}${n} ${n}`)
    // Ток «10А», «16 A» → просто число.
    .replace(/(\d{1,3})\s*[аa](?![a-zа-я\d])/g, '$1 ')
    .replace(/(\d)\s*[xх*×]\s*(?=\d)/g, '$1x');
  const out: string[] = [];
  const push = (w: string) => {
    const st = key(stem(w));
    out.push(st);
    // Размер «2500x1200x12.5»: части тоже отдельными словами.
    if (/^\d[\d.]*(x\d[\d.]*)+$/.test(st)) out.push(...st.split('x'));
  };
  for (const raw of t.match(/[a-zа-я]+\d*|\d+(?:[./x]\d+)*/g) ?? []) {
    if (EXPAND[raw]) { EXPAND[raw]!.forEach(push); continue; }
    const same = SAME[raw] ?? SAME[stem(raw)];
    if (same) same.split(' ').forEach(push);
    else push(raw);
  }
  return out;
}

/** Ключ строки для памяти подбора: те же слова без порядка и единиц («Ротбанд 30кг» = «30 кг ротбанд»). */
export function memoKey(s: string): string {
  return [...new Set(tokens(s).filter((t) => !SKIP.has(t)))].sort().join(' ');
}

// Расстояние Дамерау–Левенштейна с ранним выходом, если больше max.
function dist(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = b.length;
  let pp = new Array<number>(n + 1).fill(0), p = Array.from({ length: n + 1 }, (_, j) => j), c = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    c[0] = i;
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(p[j]! + 1, c[j - 1]! + 1, p[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2]! + 1);
      c[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [pp, p, c] = [p, c, pp];
  }
  return p[n]!;
}

export type CatalogRow = { id: number; name: string; price: number; stock: number | null; code?: string | null; article?: string | null };

// Для поиска «как в МойСклад»: строчные, ё = е, 12,5 = 12.5, «3 х 2» = 3x2.
const plain = (s: string): string => s.toLowerCase().replace(/ё/g, 'е').replace(/(\d),(?=\d)/g, '$1.').replace(/(\d)\s*[хx×*]\s*(?=\d)/g, '$1x');
const translit = (s: string): string => s.replace(/[a-zа-я]+/g, (w) => key(w));
/** Слово запроса стоит в начале слова товара (или после «x» в размере: «20x3/4» находится по «3/4»). */
const startsWord = (w: string): RegExp => new RegExp((/^[a-zа-я0-9]/.test(w) ? '(?:(?<![a-zа-я0-9])|(?<=\\dx))' : '') + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
export type Suggestion = { skuId: number; name: string; price: number; stock: number | null; score: number };

export class CatalogIndex {
  private readonly docs: { row: CatalogRow; n: number; text: string; lat: string }[] = [];
  private readonly byTok = new Map<string, number[]>();
  private readonly sorted: string[];
  private readonly byFirst = new Map<string, string[]>();
  private readonly idfCache = new Map<string, number>();
  private readonly nearCache = new Map<string, [string, number][]>();

  constructor(rows: CatalogRow[]) {
    for (const row of rows) {
      const i = this.docs.length;
      const toks = new Set(tokens(row.name));
      const text = plain([row.name, row.code ?? '', row.article ?? ''].join(' '));
      this.docs.push({ row, n: toks.size, text, lat: translit(text) });
      for (const t of toks) {
        const l = this.byTok.get(t);
        if (l) l.push(i);
        else this.byTok.set(t, [i]);
      }
    }
    this.sorted = [...this.byTok.keys()].sort();
    for (const t of this.sorted) {
      if (t.length < 4 || /^\d/.test(t)) continue;
      const l = this.byFirst.get(t[0]!);
      if (l) l.push(t);
      else this.byFirst.set(t[0]!, [t]);
    }
  }

  get size(): number { return this.docs.length; }

  private idf(t: string): number {
    let v = this.idfCache.get(t);
    if (v === undefined) {
      v = Math.log((this.docs.length + 1) / ((this.byTok.get(t)?.length ?? 0) + 1));
      this.idfCache.set(t, v);
    }
    return v;
  }

  /**
   * Слова каталога, которые засчитываем слову запроса, и с каким весом:
   * точно — 1; одно — начало другого (от 4 букв: «проникн» и «proniknoveniya») — 0.8; опечатка в 1–2 буквы — 0.75.
   */
  private near(t: string): [string, number][] {
    const c = this.nearCache.get(t);
    if (c) return c;
    const out: [string, number][] = [];
    if (this.byTok.has(t)) out.push([t, 1]);
    if (t.length >= 4 && !/^\d/.test(t)) {
      const seen = new Set<string>([t]);
      // Слова каталога, начинающиеся с t (бинарный поиск по отсортированному словарю).
      let lo = 0, hi = this.sorted.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.sorted[m]! < t) lo = m + 1; else hi = m; }
      for (let i = lo; i < this.sorted.length && this.sorted[i]!.startsWith(t); i++) {
        const w = this.sorted[i]!;
        if (!seen.has(w)) { seen.add(w); out.push([w, 0.8]); }
      }
      // Слова каталога, с которых начинается t (не слишком короткие: «gips» не засчитываем «gipsakarton»).
      for (let l = Math.max(4, Math.ceil(t.length * 0.6)); l < t.length; l++) {
        const w = t.slice(0, l);
        if (this.byTok.has(w) && !seen.has(w)) { seen.add(w); out.push([w, 0.8]); }
      }
      // Опечатки: «gipsakarton», «rotbant», «vlagastoyk». Только если точного слова нет.
      if (!this.byTok.has(t) && t.length >= 5) {
        const max = t.length >= 8 ? 2 : 1;
        for (const w of this.byFirst.get(t[0]!) ?? []) if (!seen.has(w) && dist(t, w, max) <= max) out.push([w, 0.75]);
      }
    }
    this.nearCache.set(t, out);
    return out;
  }

  /**
   * Поиск для строки поиска (менеджер, заказчик): те же правила, но без порога уверенности.
   * Возвращает id товаров по убыванию оценки; отсекаем то, что заметно хуже лучшего.
   */
  search(query: string, limit = 30): number[] {
    const s = this.suggest(query, 400);
    if (!s.length) return [];
    const top = s[0]!.score;
    return s.filter((x) => x.score >= Math.max(0.3, top * 0.6)).slice(0, limit).map((x) => x.skuId);
  }

  /**
   * Строка поиска по каталогу. Первыми — ровно те товары, которые покажет сам МойСклад: каждое слово запроса стоит в начале
   * какого-то слова названия, кода или артикула («рот» → Ротбанд, но не «поворотный»). Сверено на настоящем каталоге 30.12.2026.
   * Затем то же в другом алфавите («кна» → Knauf). Если так ничего нет — слова внутри слов, затем умный подбор (основы, опечатки).
   */
  find(query: string, limit = 100): number[] {
    const words = plain(query).split(/\s+/).filter((w) => /[a-zа-я0-9]/.test(w)).slice(0, 8);
    if (!words.length) return [];
    const smart = new Map(this.suggest(query, 1000).map((x) => [x.skuId, x.score]));
    const pick = (res: RegExp[], f: 'text' | 'lat') => {
      const first = res[0]!;
      return this.docs
        .filter((d) => res.every((r) => r.test(d[f])))
        .map((d) => ({ id: d.row.id, start: d[f].search(first) === 0, score: smart.get(d.row.id) ?? 0, stock: (d.row.stock ?? 0) > 0, len: d.row.name.length }))
        .sort((a, b) => Number(b.start) - Number(a.start) || b.score - a.score || Number(b.stock) - Number(a.stock) || a.len - b.len)
        .map((x) => x.id);
    };
    const same = [...new Set([...pick(words.map(startsWord), 'text'), ...pick(words.map((w) => startsWord(translit(w))), 'lat')])];
    if (same.length) return same.slice(0, limit);
    const inside = this.docs.filter((d) => words.every((w) => d.text.includes(w))).map((d) => d.row.id);
    if (inside.length) return inside.sort((a, b) => (smart.get(b) ?? 0) - (smart.get(a) ?? 0)).slice(0, limit);
    return this.search(query, limit);
  }

  /** Лучшие k товаров для строки заказчика. */
  suggest(query: string, k = 3): Suggestion[] {
    const q = [...new Set(tokens(query).filter((t) => !SKIP.has(t)))];
    if (q.length === 0) return [];
    // Вес слова, которого нет в каталоге вовсе, берём как у самого редкого известного: непонятное слово не должно задирать оценку остальных.
    const near = q.map((t) => this.near(t));
    const wOf = (qi: number) => Math.max(...near[qi]!.map(([w]) => this.idf(w)));
    const known = q.map((_, qi) => (near[qi]!.length ? wOf(qi) : null)).filter((x): x is number => x !== null);
    if (known.length === 0) return [];
    const floor = Math.min(...known);
    const weights = q.map((_, qi) => (near[qi]!.length ? wOf(qi) : floor));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const scores = new Map<number, number>();
    const matched = new Map<number, number>();
    q.forEach((_, qi) => {
      const hits = new Map<number, number>();
      for (const [w, f] of near[qi]!) for (const d of this.byTok.get(w) ?? []) if ((hits.get(d) ?? 0) < f) hits.set(d, f);
      for (const [d, f] of hits) {
        scores.set(d, (scores.get(d) ?? 0) + weights[qi]! * f);
        matched.set(d, (matched.get(d) ?? 0) + 1);
      }
    });
    // При равной оценке выше тот, у кого меньше лишних слов, потом что есть на складе, потом короче название.
    return [...scores.entries()]
      .map(([d, s]) => ({ d: this.docs[d]!, score: Math.round((s / total) * 100) / 100, prec: (matched.get(d) ?? 0) / (this.docs[d]!.n || 1) }))
      .sort((a, b) => b.score - a.score || b.prec - a.prec || Number((b.d.row.stock ?? 0) > 0) - Number((a.d.row.stock ?? 0) > 0) || a.d.row.name.length - b.d.row.name.length)
      .slice(0, k)
      .map(({ d, score }) => ({ skuId: d.row.id, name: d.row.name, price: d.row.price, stock: d.row.stock, score }));
  }
}

/**
 * Подбирать ли автоматически: лучший товар уверенно впереди. Иначе только подсказки менеджеру.
 * Пример: «Штукатурка гипсовая Волма Слой 30 кг» → 1.00 против 0.75 — подбираем; три одинаковых крана Valtec по 0.82 — нет.
 */
export function confident(s: Suggestion[]): boolean {
  const [a, b] = s;
  return !!a && a.score >= 0.9 && (!b || a.score - b.score >= 0.15);
}

// Индекс каталога в памяти: перестраивается, только когда каталог изменился (число товаров или время последнего обновления).
const cache = new WeakMap<object, { sig: string; index: CatalogIndex }>();
export async function catalogIndex(db: Queryable): Promise<CatalogIndex> {
  const sig = (
    await db.query<{ n: string; t: string | null; s: string | null }>(
      'SELECT count(*)::text AS n, max(updated_at)::text AS t, max(stock_at)::text AS s FROM catalog WHERE active',
    )
  ).rows[0]!;
  const key = `${sig.n}|${sig.t}|${sig.s}`;
  const c = cache.get(db);
  if (c && c.sig === key) return c.index;
  const rows = await db.query<{ id: number; name: string; price: string; stock: string | null; code: string | null; article: string | null }>('SELECT id, name, price, stock, code, article FROM catalog WHERE active');
  const index = new CatalogIndex(rows.rows.map((r) => ({ id: Number(r.id), name: r.name, code: r.code, article: r.article, price: Number(r.price), stock: r.stock === null ? null : Number(r.stock) })));
  cache.set(db, { sig: key, index });
  return index;
}
