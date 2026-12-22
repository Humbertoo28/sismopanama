import type { EdgeLabel, Tower } from "../../lib/towers";

// Dibujo de las torres en un lienzo 2D. La proyección es ortográfica (sin perspectiva): dos torres con la misma cantidad miden lo mismo
// en la pantalla aunque una esté más lejos, y así la altura se puede comparar de verdad.
export type Bar = { tower: Tower; count: number; strong: boolean };
export type View = { yaw: number; pitch: number; zoom: number };
export type Hit = { key: string; faces: [number, number][][]; top: [number, number] };
export type Palette = { ink: string; halo: string; ground: string; line: string; bar: string; strong: string; bands: string[] };
type Options = {
  bars: Bar[]; max: number; grow: number; view: View; bounds: [number, number, number, number]; edges: EdgeLabel[]; names: EdgeLabel[];
  outlines: [number, number][][]; labelAll: boolean; selected: string | null; hover: string | null; palette: Palette; textScale: number;
};

const HALF = 0.41;

function shade(hex: string, factor: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.round(Math.min(255, c * factor))).join(",")})`;
}

export function drawTowers(ctx: CanvasRenderingContext2D, width: number, height: number, o: Options): Hit[] {
  const [sin, cos] = [Math.sin(o.view.yaw), Math.cos(o.view.yaw)];
  const [tilt, up] = [Math.sin(o.view.pitch), Math.cos(o.view.pitch)];
  const flat = (x: number, y: number): [number, number] => [x * cos - y * sin, (x * sin + y * cos) * tilt];
  const [x0, y0, x1, y1] = o.bounds;
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => flat(x, y));
  // Las etiquetas del borde pasan al lado que queda más cerca de quien mira.
  const edges = o.edges.map((edge) => ({ text: edge.text, short: edge.short, spot: edge.y > y1 ? ([edge.x, cos >= 0 ? edge.y : -edge.y] as const) : ([sin <= 0 ? edge.x : -edge.x, edge.y] as const) }));
  const marginX = (edges.length ? 36 : 14) * o.textScale;
  const marginY = 28 * o.textScale;
  // La torre más alta mide entre el 42 % y el 90 % del lado mayor del suelo: en una pantalla angosta sobra alto y las torres lo aprovechan.
  const flatEdges = [...corners, ...edges.map((edge) => flat(...edge.spot))];
  const span = (axis: 0 | 1) => Math.max(...flatEdges.map((c) => c[axis])) - Math.min(...flatEdges.map((c) => c[axis]));
  const side = Math.max(x1 - x0, y1 - y0);
  const spare = ((height - 2 * marginY) / ((width - 2 * marginX) / span(0)) - span(1)) / Math.max(0.3, up);
  const tall = Math.min(side * 0.9, Math.max(side * 0.42, spare));
  // El encuadre abarca el suelo, las etiquetas y la punta de cada torre completa (no la del momento: así no salta al mover el tiempo).
  const tips = o.bars.map(({ tower }) => { const [x, y] = flat(tower.x, tower.y); return [x, y - (tower.quakes.length / Math.max(1, o.max)) * tall * up]; });
  const extent = [...flatEdges, ...tips];
  const [left, right] = [Math.min(...extent.map((c) => c[0])), Math.max(...extent.map((c) => c[0]))];
  const [far, near] = [Math.min(...extent.map((c) => c[1])), Math.max(...extent.map((c) => c[1]))];
  const fit = Math.min((width - 2 * marginX) / (right - left), (height - 2 * marginY) / (near - far));
  const scale = fit * o.view.zoom;
  // Con acercamiento, la vista se centra en la torre elegida (o en la más alta).
  const target = o.view.zoom > 1 ? o.bars.find((bar) => bar.tower.key === o.selected) ?? o.bars.reduce<Bar | null>((best, bar) => (!best || bar.count > best.count ? bar : best), null) : null;
  const [tx, ty] = target ? flat(target.tower.x, target.tower.y) : [(left + right) / 2, (far + near) / 2];
  const cx = width / 2 - tx * scale;
  const cy = height * (target ? 0.66 : 0.5) - ty * scale;
  const at = (x: number, y: number, z = 0): [number, number] => {
    const [fx, fy] = flat(x, y);
    return [cx + fx * scale, cy + (fy - z * up) * scale];
  };
  const trace = (points: [number, number][]) => {
    ctx.beginPath();
    points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };
  const write = (text: string, x: number, y: number, size: number, weight = 600) => {
    ctx.font = `${weight} ${size * o.textScale}px "DM Sans", Arial, sans-serif`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = o.palette.halo;
    ctx.fillStyle = o.palette.ink;
    ctx.strokeText(text, x, y);
    ctx.fillText(text, x, y);
  };

  ctx.clearRect(0, 0, width, height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  // Suelo: el contorno de Panamá o la cuadrícula.
  ctx.lineWidth = 1;
  ctx.fillStyle = o.palette.ground;
  ctx.strokeStyle = o.palette.line;
  const grounds = o.outlines.length ? o.outlines : o.bars.map(({ tower: { x, y } }) => [[x - 0.47, y - 0.47], [x + 0.47, y - 0.47], [x + 0.47, y + 0.47], [x - 0.47, y + 0.47]] as [number, number][]);
  for (const ring of grounds) {
    trace(ring.map(([x, y]) => at(x, y)));
    ctx.fill();
    ctx.stroke();
  }
  const tight = scale * Math.max(Math.abs(cos), 0.3) < 30 * o.textScale;
  for (const edge of edges) write((tight && edge.short) || edge.text, ...at(...edge.spot), 12);

  const hits: Hit[] = [];
  const labels: { text: string; at: [number, number]; main: boolean }[] = [];
  const ranked = [...o.bars].sort((a, b) => b.count - a.count);
  const best = ranked[0]?.count ? ranked[0].tower.key : null;
  // De atrás hacia adelante: con casillas iguales y separadas, basta el orden de sus centros.
  const order = o.bars.filter((bar) => bar.count > 0).sort((a, b) => a.tower.x * sin + a.tower.y * cos - (b.tower.x * sin + b.tower.y * cos));
  for (const { tower, count, strong } of order) {
    const { x, y, key } = tower;
    const z = (count / Math.max(1, o.max)) * tall * o.grow;
    const base: [number, number][] = [[x - HALF, y - HALF], [x + HALF, y - HALF], [x + HALF, y + HALF], [x - HALF, y + HALF]];
    const color = tower.band !== undefined ? o.palette.bands[tower.band] : strong ? o.palette.strong : o.palette.bar;
    const normals = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    const faces: [number, number][][] = [];
    ctx.globalAlpha = o.selected && o.selected !== key ? 0.32 : 1;
    normals.forEach(([nx, ny], side) => {
      if (nx * sin + ny * cos <= 0.001) return;
      const [a, b] = [base[side], base[(side + 1) % 4]];
      const face = [at(...a), at(...b), at(b[0], b[1], z), at(a[0], a[1], z)];
      faces.push(face);
      trace(face);
      ctx.fillStyle = shade(color, side % 2 ? 0.66 : 0.82);
      ctx.fill();
    });
    const top = base.map(([bx, by]) => at(bx, by, z));
    faces.push(top);
    trace(top);
    ctx.fillStyle = shade(color, 1.08);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (key === o.selected || key === o.hover) {
      ctx.strokeStyle = o.palette.ink;
      ctx.lineWidth = 2;
      for (const face of faces) { trace(face); ctx.stroke(); }
    }
    const tip = at(x, y, z);
    hits.push({ key, faces, top: tip });
    if (o.labelAll || key === o.selected || key === o.hover || (key === best && !o.selected)) {
      labels.push({ text: count.toLocaleString("es-PA"), at: [tip[0], tip[1] - 14 * o.textScale], main: key === o.selected || key === o.hover || !o.labelAll });
    }
  }
  for (const name of o.names) write(name.text, ...at(name.x, name.y), 12);
  for (const label of labels.sort((a, b) => Number(a.main) - Number(b.main))) write(label.text, ...label.at, label.main ? 17 : 13, 700);
  return hits;
}

function inside([px, py]: [number, number], polygon: [number, number][]) {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** La torre bajo el dedo (la de más adelante) o, si no hay ninguna, la que tiene la punta más cerca, a menos de `slack` píxeles. */
export function hitTower(hits: Hit[], point: [number, number], slack: number) {
  for (let index = hits.length - 1; index >= 0; index--) if (hits[index].faces.some((face) => inside(point, face))) return hits[index].key;
  let best: string | null = null;
  let gap = slack;
  for (const hit of hits) {
    const distance = Math.hypot(hit.top[0] - point[0], hit.top[1] - point[1]);
    if (distance < gap) { gap = distance; best = hit.key; }
  }
  return best;
}
