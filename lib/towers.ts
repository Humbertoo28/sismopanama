import { DAY, dayStart, weekday, type Quake } from "./analytics";

// Torres de la vista 3D de /analisis. Cada torre reúne los sismos de una casilla (una zona del mapa, un día o una franja de magnitud de
// un mes) y su altura es cuántos hay: solo conteos de lo registrado. Funciones puras, sin dibujo.

export const CELL_KM = 20;
const CENTER = { lat: 8.4, lng: -80.1 };
const KX = 111.2 * Math.cos((CENTER.lat * Math.PI) / 180);
const KY = 111.2;
/** Del globo al plano de la escena: 1 unidad = una casilla de 20 km, x hacia el este, y hacia el sur (hacia quien mira). */
export const toPlane = (lng: number, lat: number): [number, number] => [((lng - CENTER.lng) * KX) / CELL_KM, (-(lat - CENTER.lat) * KY) / CELL_KM];

export type Tower = { key: string; x: number; y: number; quakes: Quake[]; band?: number; start?: number; label?: string };
// `short`: lo que se escribe si las casillas son tan pequeñas que el texto completo se encimaría con el de al lado.
export type EdgeLabel = { x: number; y: number; text: string; short?: string };
export type TowerScene = { towers: Tower[]; bounds: [number, number, number, number]; edges: EdgeLabel[] };

const byTime = (a: Quake, b: Quake) => a.time - b.time;

export function mapTowers(quakes: Quake[]): Tower[] {
  const cells = new Map<string, Tower>();
  for (const quake of quakes) {
    const [x, y] = toPlane(quake.lng, quake.lat).map(Math.floor);
    const key = `${x},${y}`;
    let tower = cells.get(key);
    if (!tower) cells.set(key, tower = { key, x: x + 0.5, y: y + 0.5, quakes: [] });
    tower.quakes.push(quake);
  }
  for (const tower of cells.values()) tower.quakes.sort(byTime);
  return [...cells.values()];
}

const WEEKDAY_LETTERS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];

/** Una torre por día: las columnas son los días de la semana y cada fila es una semana (la más reciente, adelante). */
export function dayTowers(quakes: Quake[], from: number, to: number, dayLabel: (time: number) => string): TowerScene {
  const first = dayStart(from);
  const total = Math.floor((to - first) / DAY) + 1;
  const offset = weekday(first);
  const rows = Math.ceil((offset + total) / 7);
  const place = (index: number): [number, number] => [((index + offset) % 7) - 3, Math.floor((index + offset) / 7) - (rows - 1) / 2];
  const towers = Array.from({ length: Math.max(0, total) }, (_, index): Tower => {
    const [x, y] = place(index);
    return { key: String(index), x, y, quakes: [], start: first + index * DAY };
  });
  for (const quake of quakes) towers[Math.floor((quake.time - first) / DAY)]?.quakes.push(quake);
  for (const tower of towers) tower.quakes.sort(byTime);
  const half = rows / 2;
  const edges: EdgeLabel[] = WEEKDAY_LETTERS.map((text, column) => ({ x: column - 3, y: half + 0.6, text, short: text[0].toUpperCase() }));
  // La fecha del primer día de una de cada dos semanas, al costado.
  for (let row = 0; row < rows; row += rows > 16 ? 4 : 2) edges.push({ x: -4.5, y: row - (rows - 1) / 2, text: dayLabel(Math.max(first, first + (row * 7 - offset) * DAY)) });
  return { towers, bounds: [-3.5, -half, 3.5, half], edges };
}

export const FORCE_BANDS = [
  { label: "Menos de M 3", min: -Infinity, max: 3 },
  { label: "M 3 a 3.9", min: 3, max: 4 },
  { label: "M 4 a 4.9", min: 4, max: 5 },
  { label: "M 5 a 5.9", min: 5, max: 6 },
  { label: "M 6 o más", min: 6, max: Infinity },
];

/** Una torre por franja de magnitud y mes. */
export function forceTowers(quakes: Quake[], months: { key: string; label: string }[], monthOf: (time: number) => string): TowerScene {
  const cols = FORCE_BANDS.length;
  const towers = months.flatMap((month, row) => FORCE_BANDS.map((band, column): Tower => ({
    key: `${month.key}|${column}`, x: column - (cols - 1) / 2, y: row - (months.length - 1) / 2, band: column, label: month.label,
    quakes: quakes.filter((quake) => quake.mag >= band.min && quake.mag < band.max && monthOf(quake.time) === month.key).sort(byTime),
  })));
  const [hx, hy] = [cols / 2, months.length / 2];
  const edges = [
    ...["< 3", "3", "4", "5", "6+"].map((text, column) => ({ x: column - (cols - 1) / 2, y: hy + 0.35, text: `M ${text}` })),
    ...months.map((month, row) => ({ x: -hx - 0.5, y: row - (months.length - 1) / 2, text: month.label })),
  ];
  return { towers, bounds: [-hx, -hy, hx, hy], edges };
}

/** Cuántos sismos de la torre habían ocurrido antes de ese instante (la lista va en orden de tiempo). */
export function countUntil(quakes: Quake[], time: number) {
  let low = 0;
  let high = quakes.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (quakes[mid].time < time) low = mid + 1;
    else high = mid;
  }
  return low;
}
