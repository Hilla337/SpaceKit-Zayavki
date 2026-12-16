/**
 * Маршруты без платных сервисов: порядок точек и распределение по машинам считаем сами по координатам,
 * а ехать водитель будет по Яндекс Навигатору (он сам учитывает пробки). Дорога длиннее прямой примерно в 1,35 раза.
 */

export interface Pt { lat: number; lon: number }
export interface Stop<T> { key: T; pt: Pt | null }

export const ROAD_FACTOR = 1.35;

export function km(a: Pt, b: Pt): number {
  const r = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Длина круга склад → точки → склад по дорогам (оценка), км. */
export function tourKm(depot: Pt | null, pts: Pt[]): number {
  if (pts.length === 0) return 0;
  const path = depot ? [depot, ...pts, depot] : pts;
  let s = 0;
  for (let i = 1; i < path.length; i++) s += km(path[i - 1]!, path[i]!);
  return Math.round(s * ROAD_FACTOR * 10) / 10;
}

/** Порядок объезда: ближайший сосед, затем улучшение 2-opt (разворот кусков, пока круг короче). */
export function orderStops<T>(depot: Pt | null, stops: Stop<T>[]): Stop<T>[] {
  const withPt = stops.filter((s) => s.pt) as (Stop<T> & { pt: Pt })[];
  const without = stops.filter((s) => !s.pt);
  if (withPt.length <= 1) return [...withPt, ...without];

  const left = [...withPt];
  const route: (Stop<T> & { pt: Pt })[] = [];
  let cur: Pt = depot ?? left[0]!.pt;
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (km(cur, left[i]!.pt) < km(cur, left[best]!.pt)) best = i;
    const next = left.splice(best, 1)[0]!;
    route.push(next);
    cur = next.pt;
  }

  const len = (r: Pt[]) => tourKm(depot, r);
  let improved = true;
  for (let guard = 0; improved && guard < 50; guard++) {
    improved = false;
    for (let i = 0; i < route.length - 1; i++) {
      for (let j = i + 1; j < route.length; j++) {
        const cand = [...route.slice(0, i), ...route.slice(i, j + 1).reverse(), ...route.slice(j + 1)];
        if (len(cand.map((s) => s.pt)) + 1e-9 < len(route.map((s) => s.pt))) {
          route.splice(0, route.length, ...cand);
          improved = true;
        }
      }
    }
  }
  // Точки без координат — в конце: их логист расставит сам.
  return [...route, ...without];
}

/**
 * Распределить точки по n машинам: соседние по направлению от склада точки — в одну машину (секторами),
 * поровну по числу точек; затем внутри машины — лучший порядок. Точки без координат раздаются по очереди.
 */
export function distribute<T>(depot: Pt | null, stops: Stop<T>[], n: number): Stop<T>[][] {
  const groups: Stop<T>[][] = Array.from({ length: Math.max(1, n) }, () => []);
  if (groups.length === 1) return [orderStops(depot, stops)];
  const withPt = stops.filter((s) => s.pt) as (Stop<T> & { pt: Pt })[];
  const without = stops.filter((s) => !s.pt);
  const center = depot ?? {
    lat: withPt.reduce((a, s) => a + s.pt.lat, 0) / (withPt.length || 1),
    lon: withPt.reduce((a, s) => a + s.pt.lon, 0) / (withPt.length || 1),
  };
  const angle = (p: Pt) => Math.atan2(p.lat - center.lat, (p.lon - center.lon) * Math.cos((center.lat * Math.PI) / 180));
  const sorted = [...withPt].sort((a, b) => angle(a.pt) - angle(b.pt));
  // Начинаем круг с самого большого промежутка между соседними направлениями, чтобы не резать кучку точек пополам.
  let cut = 0;
  let gap = -1;
  for (let i = 0; i < sorted.length; i++) {
    const a = angle(sorted[i]!.pt);
    const b = i + 1 < sorted.length ? angle(sorted[i + 1]!.pt) : angle(sorted[0]!.pt) + 2 * Math.PI;
    if (b - a > gap) { gap = b - a; cut = (i + 1) % sorted.length; }
  }
  const ring = [...sorted.slice(cut), ...sorted.slice(0, cut)];
  const size = Math.ceil(ring.length / groups.length);
  ring.forEach((s, i) => groups[Math.min(groups.length - 1, Math.floor(i / (size || 1)))]!.push(s));
  without.forEach((s, i) => groups[i % groups.length]!.push(s));
  return groups.map((g) => orderStops(depot, g));
}

/** Координаты из текста: «55.75, 37.62» или ссылка Яндекс/Google Карт (ll=37.62,55.75 / pt= / @55.75,37.62 / q=55.75,37.62). */
export function parseCoords(text: string): Pt | null {
  const t = text.trim();
  const ok = (lat: number, lon: number): Pt | null => (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null);
  // Яндекс пишет долготу первой: ll=37.62,55.75, pt=37.62,55.75; whatshere[point]=37.62,55.75.
  const y = t.match(/(?:[?&](?:ll|pt|whatshere%5Bpoint%5D|whatshere\[point\])=)(-?\d+(?:\.\d+)?)(?:,|%2C)(-?\d+(?:\.\d+)?)/i);
  if (y) return ok(Number(y[2]), Number(y[1]));
  const g = t.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) ?? t.match(/[?&]q=(-?\d+\.\d+)(?:,|%2C)(-?\d+\.\d+)/i);
  if (g) return ok(Number(g[1]), Number(g[2]));
  const p = t.match(/^(-?\d{1,2}[.,]\d+)\s*[,;\s]\s*(-?\d{1,3}[.,]\d+)$/);
  if (p) return ok(Number(p[1]!.replace(',', '.')), Number(p[2]!.replace(',', '.')));
  return null;
}

export type Geocoder = (address: string) => Promise<Pt | null>;

/**
 * Поиск координат по адресу через открытый геокодер OpenStreetMap (бесплатно, не чаще раза в секунду, кэшируем в объекте).
 * В запросе только адрес объекта, без имён и телефонов.
 */
export function nominatimGeocoder(userAgent = 'SpaceKit-Zayavki/1.0 (delivery routing)'): Geocoder {
  let last = 0;
  return async (address: string) => {
    const wait = last + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ru&accept-language=ru&q=${encodeURIComponent(address)}`;
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 10_000);
    try {
      const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: ctl.signal });
      if (!res.ok) return null;
      const j = (await res.json()) as { lat?: string; lon?: string }[];
      const f = j[0];
      return f?.lat && f.lon ? { lat: Number(f.lat), lon: Number(f.lon) } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  };
}

/** Ссылка на весь маршрут в Яндекс Картах (на телефоне открывает приложение Карт/Навигатора). */
export function yandexRouteUrl(depot: Pt | null, pts: Pt[]): string | null {
  if (pts.length === 0) return null;
  const all = depot ? [depot, ...pts] : pts;
  return `https://yandex.ru/maps/?rtext=${all.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join('~')}&rtt=auto`;
}
