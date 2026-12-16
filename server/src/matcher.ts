import type { Queryable } from './db.js';

/**
 * Подбор товара из нашего каталога по строке заказчика («ротбанд 30кг», «гкл кнауф 12.5», «пп 60х27 3м»).
 * Без ИИ: слова приводятся к основе, у каждого вес по редкости в каталоге (редкое слово вроде «ротбанд» важнее «штукатурка»),
 * размеры «2500х1200х12,5» дают и целое, и части, сокращения и бренды на латинице сводятся к одному слову.
 * Оценка 0..1 — доля веса слов запроса, найденных в названии товара.
 */

// Сокращения и написания, которые сводим к одному слову (и в запросе, и в названиях товаров).
const SAME: Record<string, string> = {
  гкл: 'гипсокартон', гипсокартонн: 'гипсокартон', гипрок: 'gyproc', гвл: 'гипсоволокн',
  кнауф: 'knauf', вальтек: 'valtec', валтек: 'valtec', церезит: 'ceresit', ротбанд: 'rotband', волма: 'volma',
  юнис: 'unis', стаут: 'stout', штоут: 'stout', кнайф: 'knauf', технониколь: 'технониколь', тексас: 'texas', старатели: 'старател', основит: 'osnovit', тайфун: 'тайфун', бергауф: 'bergauf', ветонит: 'vetonit',
  weber: 'vetonit', плитонит: 'plitonit', литокол: 'litokol', кермет: 'kermet', рехау: 'rehau', грундфос: 'grundfos',
  'см11': 'cm11', см: 'cm', ск: 'ck', вр: 'вр', нр: 'нр',
};
// Сокращения профилей: одно слово запроса → несколько слов.
const EXPAND: Record<string, string[]> = {
  пп: ['профил', 'потолочн'],
  пн: ['профил', 'направляющ'],
  пс: ['профил', 'стоечн'],
  ппн: ['профил', 'потолочн', 'направляющ'],
};
// Слова-единицы и служебные: в запросе не ищем.
const SKIP = new Set(['шт', 'штук', 'штуки', 'мешк', 'мешок', 'лист', 'листов', 'упак', 'упаковк', 'пачк', 'рулон', 'компл', 'комплект', 'по', 'для', 'на', 'с', 'и', 'в', 'из', 'под', 'к', 'от']);
const ENDINGS = ['ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ый', 'ий', 'ой', 'ов', 'ев', 'ам', 'ям', 'ах', 'ях', 'ом', 'ем', 'ы', 'и', 'а', 'я', 'у', 'ю', 'е', 'о', 'ь'];

function stem(w: string): string {
  if (/^[\d.x/"]+$/.test(w)) return w;
  for (const e of ENDINGS) if (w.length - e.length >= 4 && w.endsWith(e)) return w.slice(0, -e.length);
  return w;
}

/** Слова строки: нижний регистр, ё = е, 12,5 = 12.5, 60х27 = 60x27 (и части 60, 27), основа слова. */
export function tokens(s: string): string[] {
  const t = s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d)\s*[xх*×]\s*(?=\d)/g, '$1x');
  const out: string[] = [];
  for (const raw of t.match(/[a-zа-я]+\d*|\d+(?:[./x]\d+)*"?/g) ?? []) {
    if (EXPAND[raw]) { out.push(...EXPAND[raw]); continue; }
    const w = SAME[raw] ?? raw;
    const st = SAME[stem(w)] ?? stem(w);
    out.push(st);
    // Размер «2500x1200x12.5»: части тоже отдельными словами.
    if (/^\d[\d.]*(x\d[\d.]*)+$/.test(st)) out.push(...st.split('x'));
  }
  return out;
}

export type CatalogRow = { id: number; name: string; price: number; stock: number | null };
export type Suggestion = { skuId: number; name: string; price: number; stock: number | null; score: number };

export class CatalogIndex {
  private readonly docs: { row: CatalogRow; toks: Set<string> }[] = [];
  private readonly byTok = new Map<string, number[]>();
  private readonly idfCache = new Map<string, number>();

  constructor(rows: CatalogRow[]) {
    for (const row of rows) {
      const i = this.docs.length;
      const toks = new Set(tokens(row.name));
      this.docs.push({ row, toks });
      for (const t of toks) {
        const l = this.byTok.get(t);
        if (l) l.push(i);
        else this.byTok.set(t, [i]);
      }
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

  private hasPrefix(t: string): boolean {
    if (t.length < 4 || /^\d/.test(t)) return false;
    for (const tok of this.byTok.keys()) if (tok.length >= 4 && (tok.startsWith(t) || t.startsWith(tok))) return true;
    return false;
  }

  /** Лучшие k товаров для строки заказчика. */
  suggest(query: string, k = 3): Suggestion[] {
    const q = [...new Set(tokens(query).filter((t) => !SKIP.has(t)))];
    if (q.length === 0) return [];
    // Вес слова, которого нет в каталоге вовсе, берём как у самого редкого: опечатка не должна задирать оценку остальных.
    const known = q.filter((t) => this.byTok.has(t) || this.hasPrefix(t)).map((t) => this.idf(t));
    if (known.length === 0) return [];
    const floor = Math.min(...known);
    const weights = q.map((t) => (this.byTok.has(t) || this.hasPrefix(t) ? this.idf(t) : floor));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    const scores = new Map<number, number>();
    q.forEach((t, qi) => {
      const w = weights[qi]!;
      // Точное совпадение — полный вес; у слов от 4 букв совпадение начала («проникн» и «проникновения») — 0.8.
      const hits = new Map<number, number>();
      for (const d of this.byTok.get(t) ?? []) hits.set(d, 1);
      if (t.length >= 4 && !/^\d/.test(t)) {
        for (const [tok, list] of this.byTok) {
          if (tok === t || tok.length < 4 || !(tok.startsWith(t) || t.startsWith(tok))) continue;
          for (const d of list) if (!hits.has(d)) hits.set(d, 0.8);
        }
      }
      for (const [d, f] of hits) scores.set(d, (scores.get(d) ?? 0) + w * f);
    });
    return [...scores.entries()]
      .map(([d, s]) => ({ d: this.docs[d]!.row, score: Math.round((s / total) * 100) / 100 }))
      .sort((a, b) => b.score - a.score || Number((b.d.stock ?? 0) > 0) - Number((a.d.stock ?? 0) > 0) || a.d.name.length - b.d.name.length)
      .slice(0, k)
      .map(({ d, score }) => ({ skuId: d.id, name: d.name, price: d.price, stock: d.stock, score }));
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
  const rows = await db.query<{ id: number; name: string; price: string; stock: string | null }>('SELECT id, name, price, stock FROM catalog WHERE active');
  const index = new CatalogIndex(rows.rows.map((r) => ({ id: Number(r.id), name: r.name, price: Number(r.price), stock: r.stock === null ? null : Number(r.stock) })));
  cache.set(db, { sig: key, index });
  return index;
}
