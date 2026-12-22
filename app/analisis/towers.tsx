"use client";

import { ArrowDownToLine, Minus, Pause, Play, Plus, RotateCcw, RotateCw, Rotate3d } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { DAY, compass, dailySeries, dayStart, type Quake } from "../../lib/analytics";
import { nearestIn } from "../../lib/place-reference";
import { PANAMA_CITY, PLACES } from "../../lib/places";
import { PROVINCES } from "../../lib/provinces";
import { FORCE_BANDS, countUntil, dayTowers, forceTowers, mapTowers, toPlane, type Tower, type TowerScene } from "../../lib/towers";
import { fmtDay, fmtFull, fmtInt } from "./format";
import { useReducedMotion } from "./motion";
import { drawTowers, hitTower, type Bar, type Hit, type Palette, type View } from "./towers-draw";

// «En 3D»: los sismos como torres. Una sola regla para las tres vistas (más alta = más sismos), escrita en palabras sencillas, y una
// barra de tiempo para ver cómo se fueron sumando. Lo mismo que se ve en el dibujo está escrito en los botones y el texto de al lado.
type Mode = "map" | "day" | "force";
const MODES: { key: Mode; label: string; how: string }[] = [
  { key: "map", label: "En el mapa", how: "Cada torre es una zona de 20 por 20 kilómetros. Mientras más alta, más sismos se registraron ahí." },
  { key: "day", label: "Por día", how: "Cada torre es un día. Mientras más alta, más sismos se registraron ese día. Cada fila es una semana y la más reciente está adelante." },
  { key: "force", label: "Por fuerza", how: "Cada torre junta los sismos de una misma fuerza en un mes. La M es la magnitud: mientras más grande el número, más fuerte el sismo." },
];
const timeZone = "America/Panama";
const fmtLong = new Intl.DateTimeFormat("es-PA", { timeZone, weekday: "long", day: "numeric", month: "long" });
const fmtMonth = new Intl.DateTimeFormat("es-PA", { timeZone, month: "long" });
const fmtMonthKey = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" });
const monthOf = (time: number) => fmtMonthKey.format(time);

const START: Record<Mode, View> = {
  map: { yaw: -0.22, pitch: 0.8, zoom: 1 },
  day: { yaw: -0.5, pitch: 0.62, zoom: 1 },
  force: { yaw: -0.42, pitch: 0.55, zoom: 1 },
};
const PLAY_MS = 14_000;
const OUTLINES = PROVINCES.flatMap((province) => province.rings.map((ring) => ring.map(([lng, lat]) => toPlane(lng, lat))));
const TOWNS = [
  { text: "Panamá", lat: PANAMA_CITY.lat, lng: PANAMA_CITY.lng },
  ...[["David", "chiriqui"], ["Colón", "colon"], ["Bocas del Toro", "bocas-del-toro"], ["La Palma", "darien"]].flatMap(([name, province]) => {
    const place = PLACES.find((item) => item.name === name && item.province === province);
    return place ? [{ text: name, lat: place.lat, lng: place.lng }] : [];
  }),
].map(({ text, lat, lng }) => { const [x, y] = toPlane(lng, lat); return { text, x, y }; });

const LIGHT: Palette = { ink: "#17253c", halo: "#ffffff", ground: "#eaf0f7", line: "#a9b9cc", bar: "#2a78d6", strong: "#eb6834", bands: ["#8fbcf0", "#5b98e0", "#2a6bc2", "#eb6834", "#b8300f"] };
const DARK: Palette = { ink: "#eef4fc", halo: "#0f1a2b", ground: "#223350", line: "#4d6586", bar: "#5b9bec", strong: "#f08050", bands: ["#b5d3fa", "#7db1f2", "#4a8ae0", "#f08050", "#ff5a36"] };
const sismos = (count: number) => `${fmtInt.format(count)} ${count === 1 ? "sismo" : "sismos"}`;
const strongestOf = (list: Quake[]) => list.reduce<Quake | null>((best, quake) => (!best || quake.mag > best.mag ? quake : best), null);
const share = (part: number, total: number) => {
  const percent = (part / total) * 100;
  return part === total ? "100 %" : percent > 99 ? "más del 99 %" : percent < 1 ? "menos del 1 %" : `${Math.round(percent)} %`;
};

export default function Towers({ quakes, from, now, onSelect }: { quakes: Quake[]; from: number; now: number; onSelect: (quake: Quake) => void }) {
  const [mode, setMode] = useState<Mode>("map");
  const [picked, setPicked] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [above, setAbove] = useState(false);
  const [playing, setPlaying] = useState(false);
  // Hasta qué día se cuentan los sismos (null = hasta hoy, y avanza solo cuando cambia el día).
  const [until, setUntil] = useState<number | null>(null);
  const reduced = useReducedMotion();
  const first = dayStart(from);
  const last = Math.max(0, Math.floor((now - first) / DAY));
  const day = until === null ? last : Math.min(until, last);
  const cutoff = first + (day + 1) * DAY;

  const scene = useMemo<TowerScene>(() => {
    if (mode === "day") return dayTowers(quakes, first, first + last * DAY, (time) => fmtDay.format(time));
    if (mode === "force") {
      const months: { key: string; label: string }[] = [];
      for (let index = 0; index <= last; index++) {
        const key = monthOf(first + index * DAY);
        if (months.at(-1)?.key !== key) months.push({ key, label: fmtMonth.format(first + index * DAY) });
      }
      return forceTowers(quakes, months, monthOf);
    }
    const towers = mapTowers(quakes);
    const points = [...OUTLINES.flat(), ...towers.map((tower): [number, number] => [tower.x, tower.y])];
    const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
    return { towers, edges: [], bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  }, [quakes, mode, first, last]);
  const bars = useMemo<Bar[]>(() => scene.towers.map((tower) => {
    const count = countUntil(tower.quakes, cutoff);
    return { tower, count, strong: tower.quakes.slice(0, count).some((quake) => quake.mag >= 5) };
  }), [scene, cutoff]);
  // La escala no cambia al mover el tiempo: una torre a medias se ve a medias.
  const max = useMemo(() => scene.towers.reduce((best, tower) => Math.max(best, tower.quakes.length), 1), [scene]);
  const total = useMemo(() => bars.reduce((sum, bar) => sum + bar.count, 0), [bars]);
  const ranked = useMemo(() => bars.filter((bar) => bar.count > 0).sort((a, b) => b.count - a.count), [bars]);
  const rank = ranked.findIndex((bar) => bar.tower.key === picked);
  const chosen = rank >= 0 ? ranked[rank] : null;

  // ---------- dibujo ----------
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ ...START.map });
  const hits = useRef<Hit[]>([]);
  const hover = useRef<string | null>(null);
  const grow = useRef(0);
  const paint = useCallback(() => {
    const node = canvas.current;
    const ctx = node?.getContext("2d");
    if (!node || !ctx) return;
    const { clientWidth: width, clientHeight: height } = node;
    if (!width || !height) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (node.width !== Math.round(width * ratio) || node.height !== Math.round(height * ratio)) {
      node.width = Math.round(width * ratio);
      node.height = Math.round(height * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    hits.current = drawTowers(ctx, width, height, {
      bars, max, grow: grow.current, view: { ...view.current, zoom }, bounds: scene.bounds, edges: scene.edges,
      names: mode === "map" ? TOWNS : [], outlines: mode === "map" ? OUTLINES : [], labelAll: mode === "force",
      selected: picked, hover: hover.current, palette: document.documentElement.dataset.theme === "dark" ? DARK : LIGHT,
      textScale: Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ts")) || 1,
    });
  }, [bars, max, zoom, scene, mode, picked]);
  const latest = useRef(paint);
  useEffect(() => { latest.current = paint; paint(); }, [paint]);

  // Tamaño, tema, letra: cualquier cambio vuelve a dibujar.
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    const redraw = () => latest.current();
    const size = new ResizeObserver(redraw);
    size.observe(node);
    const look = new MutationObserver(redraw);
    look.observe(document.documentElement, { attributes: true });
    document.fonts?.ready.then(redraw).catch(() => {});
    return () => { size.disconnect(); look.disconnect(); };
  }, []);

  // Las torres crecen desde el suelo al abrir cada vista.
  useEffect(() => {
    if (reduced || document.visibilityState === "hidden") {
      grow.current = 1;
      latest.current();
      return;
    }
    grow.current = 0;
    const begin = performance.now();
    let frame = requestAnimationFrame(function step(time) {
      const progress = Math.min(1, Math.max(0, (time - begin) / 900));
      grow.current = 1 - (1 - progress) ** 3;
      latest.current();
      if (progress < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [mode, reduced]);

  // Giro suave con los botones (con «Reducir animaciones», salta directo).
  const turning = useRef(0);
  const turnTo = (yaw: number, pitch: number) => {
    cancelAnimationFrame(turning.current);
    const start = { ...view.current };
    const begin = performance.now();
    const set = (progress: number) => {
      const eased = 1 - (1 - progress) ** 3;
      view.current = { ...view.current, yaw: start.yaw + (yaw - start.yaw) * eased, pitch: start.pitch + (pitch - start.pitch) * eased };
      latest.current();
    };
    if (reduced || document.visibilityState === "hidden") { set(1); return; }
    turning.current = requestAnimationFrame(function step(time) {
      const progress = Math.min(1, Math.max(0, (time - begin) / 450));
      set(progress);
      if (progress < 1) turning.current = requestAnimationFrame(step);
    });
  };
  useEffect(() => () => cancelAnimationFrame(turning.current), []);

  // Reproducir: avanza la barra de tiempo con el reloj hasta hoy, desde el primer día o desde donde se pausó.
  const playFrom = useRef(0);
  useEffect(() => {
    if (!playing) return;
    const begin = performance.now() - (playFrom.current / (last + 1)) * PLAY_MS;
    let frame = requestAnimationFrame(function step(time) {
      const progress = Math.min(1, Math.max(0, (time - begin) / PLAY_MS));
      if (progress === 1) { setUntil(null); setPlaying(false); return; }
      setUntil(Math.floor(progress * (last + 1)));
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, last]);

  const changeMode = (next: Mode) => {
    cancelAnimationFrame(turning.current);
    view.current = { ...START[next] };
    setMode(next); setPicked(null); setZoom(1); setAbove(false); setPlaying(false); setUntil(null);
  };

  // ---------- dedo y ratón ----------
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const pointOf = (event: PointerEvent<HTMLCanvasElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const onDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    cancelAnimationFrame(turning.current);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
  };
  const onMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const held = drag.current;
    if (!held) {
      if (event.pointerType !== "mouse") return;
      const key = hitTower(hits.current, pointOf(event), 0);
      if (key !== hover.current) { hover.current = key; paint(); }
      return;
    }
    if (held.id !== event.pointerId) return;
    const [dx, dy] = [event.clientX - held.x, event.clientY - held.y];
    if (!held.moved && Math.hypot(dx, dy) < 7) return;
    if (!held.moved) event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { ...held, x: event.clientX, y: event.clientY, moved: true };
    hover.current = null;
    // Con el dedo solo gira (el gesto vertical sigue moviendo la página); con el ratón también se inclina.
    const pitch = event.pointerType === "mouse" ? Math.min(1.5, Math.max(0.3, view.current.pitch + dy * 0.006)) : view.current.pitch;
    view.current = { ...view.current, yaw: view.current.yaw - dx * 0.009, pitch };
    paint();
  };
  const onUp = (event: PointerEvent<HTMLCanvasElement>) => {
    const held = drag.current;
    drag.current = null;
    if (!held || held.moved) return;
    const key = hitTower(hits.current, pointOf(event), 20);
    setPicked(key === picked ? null : key);
  };

  // ---------- textos ----------
  const nameOf = (tower: Tower) => {
    if (tower.start !== undefined) return fmtLong.format(tower.start);
    if (tower.band !== undefined) return `${FORCE_BANDS[tower.band].label}, en ${tower.label}`;
    // Dónde queda el punto medio de los sismos de la zona respecto a la localidad más cercana.
    const count = tower.quakes.length;
    const [lat, lng] = [tower.quakes.reduce((sum, quake) => sum + quake.lat, 0) / count, tower.quakes.reduce((sum, quake) => sum + quake.lng, 0) / count];
    const near = nearestIn(PLACES, lat, lng);
    if (!near) return "Zona sin localidad cercana";
    const bearing = (Math.atan2((lng - near.place.lng) * Math.cos((lat * Math.PI) / 180), lat - near.place.lat) * 180) / Math.PI;
    return near.km < 2 ? `En ${near.place.name}` : `A ${Math.round(near.km)} km al ${compass((bearing + 360) % 360)} de ${near.place.name}`;
  };
  const summary = useMemo(() => {
    if (!total) return null;
    const seen = quakes.filter((quake) => quake.time < cutoff);
    if (mode === "force") {
      const small = seen.filter((quake) => quake.mag < 5).length;
      return `${fmtInt.format(small)} de ${sismos(total)} (${share(small, total)}) fueron de menos de M 5. Los de M 5 o más fueron ${fmtInt.format(total - small)}.`;
    }
    if (mode === "day" && day >= 13) {
      const days = dailySeries(seen, first, first + day * DAY);
      const add = (list: typeof days) => list.reduce((sum, item) => sum + item.count, 0);
      return `En los primeros 7 días hubo ${sismos(add(days.slice(0, 7)))}. En los 7 días que terminan el ${fmtDay.format(first + day * DAY)}, ${fmtInt.format(add(days.slice(-7)))}.`;
    }
    if (mode === "map") {
      const three = ranked.slice(0, 3).reduce((sum, bar) => sum + bar.count, 0);
      return ranked.length > 3 ? `Las 3 zonas con más sismos juntan ${fmtInt.format(three)} de ${sismos(total)} (${share(three, total)}).` : null;
    }
    return null;
  }, [mode, quakes, cutoff, total, day, first, ranked]);

  const strongest = chosen ? strongestOf(chosen.tower.quakes.slice(0, chosen.count)) : null;
  const info = MODES.find((item) => item.key === mode)!;
  const dayText = `${fmtDay.format(first + day * DAY)}${day === last ? " (hoy)" : ""}`;

  return (
    <div className="tw">
      <div className="an-seg tw-modes" role="radiogroup" aria-label="Qué muestran las torres">
        {MODES.map((item) => <button key={item.key} type="button" role="radio" aria-checked={mode === item.key} onClick={() => changeMode(item.key)}>{item.label}</button>)}
      </div>
      <p className="tw-how">{info.how}</p>

      <div className="tw-body">
        <div className="tw-stage">
          <canvas ref={canvas} role="img" aria-label={`Torres en 3D. ${info.how} Los datos están escritos en la lista de al lado.`}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { drag.current = null; }}
            onPointerLeave={() => { if (hover.current) { hover.current = null; paint(); } }} />
          <div className="tw-tools" role="group" aria-label="Mover la vista">
            <button type="button" className="an-tool" aria-label="Girar a la izquierda" onClick={() => turnTo(view.current.yaw + Math.PI / 6, view.current.pitch)}><RotateCcw size={18} aria-hidden="true" /></button>
            <button type="button" className="an-tool" aria-label="Girar a la derecha" onClick={() => turnTo(view.current.yaw - Math.PI / 6, view.current.pitch)}><RotateCw size={18} aria-hidden="true" /></button>
            <button type="button" className="an-tool" aria-label="Alejar" disabled={zoom <= 1} onClick={() => setZoom((value) => Math.max(1, value / 1.5))}><Minus size={18} aria-hidden="true" /></button>
            <button type="button" className="an-tool" aria-label="Acercar" disabled={zoom >= 3} onClick={() => setZoom((value) => Math.min(3.375, value * 1.5))}><Plus size={18} aria-hidden="true" /></button>
            <button type="button" className="an-tool tw-tilt" onClick={() => { turnTo(above ? START[mode].yaw : 0, above ? START[mode].pitch : 1.45); setAbove(!above); }}>
              {above ? <Rotate3d size={18} aria-hidden="true" /> : <ArrowDownToLine size={18} aria-hidden="true" />}{above ? "Ver de lado" : "Ver desde arriba"}
            </button>
          </div>
        </div>

        <div className="tw-side">
          {chosen ? (
            <div className="tw-pick" role="region" aria-label="Torre elegida">
              <span>{nameOf(chosen.tower)}</span>
              <strong>{sismos(chosen.count)}</strong>
              {strongest && <small>El más fuerte: M {strongest.mag.toFixed(1)}, el {fmtFull.format(strongest.time)}{strongest.source === "emsc" && <span className="an-unconf"> (sin confirmar: solo lo publica el EMSC)</span>}</small>}
              <div className="an-detail-actions">
                {strongest && <button type="button" className="an-btn" onClick={() => onSelect(strongest)}>Ver el más fuerte</button>}
                <button type="button" className="an-btn an-btn-ghost" onClick={() => setPicked(null)}>Ver todas</button>
              </div>
            </div>
          ) : (
            <div className="tw-pick">
              <span>{day === last ? "Desde el 9 de octubre" : `Del ${fmtDay.format(first)} al ${fmtDay.format(first + day * DAY)}`}</span>
              <strong>{sismos(total)}</strong>
              {summary && <small>{summary}</small>}
            </div>
          )}
          {ranked.length > 0 && (
            <div>
              <h3>Las torres más altas</h3>
              <ol className="tw-rank">
                {ranked.slice(0, 5).map((bar) => (
                  <li key={bar.tower.key}>
                    <button type="button" aria-pressed={bar.tower.key === picked} onClick={() => setPicked(bar.tower.key === picked ? null : bar.tower.key)}>
                      <span>{nameOf(bar.tower)}</span><b>{fmtInt.format(bar.count)}</b>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>

      <div className="tw-time">
        <button type="button" className="an-tool an-tool-main" onClick={() => { if (playing) setPlaying(false); else { playFrom.current = day === last ? 0 : day; setPicked(null); setUntil(playFrom.current); setPlaying(true); } }}>
          {playing ? <Pause size={18} aria-hidden="true" /> : <Play size={18} aria-hidden="true" />}<span>{playing ? "Pausar" : day === last ? "Ver cómo pasó" : "Continuar"}</span>
        </button>
        <label>
          <span>Hasta el <b>{dayText}</b></span>
          <input type="range" min={0} max={last} step={1} value={day} aria-valuetext={`${fmtLong.format(first + day * DAY)}: ${sismos(total)}`}
            onChange={(event) => { setPlaying(false); const value = Number(event.target.value); setUntil(value === last ? null : value); }} />
        </label>
      </div>

      <ul className="an-legend tw-legend" aria-label="Colores">
        {mode === "force"
          ? <li>De celeste (los más débiles) a rojo (los más fuertes)</li>
          : <><li><i className="tw-key" />Todos fueron de menos de M 5</li><li><i className="tw-key is-strong" />Hubo al menos uno de M 5 o más</li></>}
      </ul>
      <p className="an-note ax-note">
        Desliza de lado para girar y toca una torre para saber qué es. Todas usan la misma escala: el doble de alta es el doble de sismos. Octubre se cuenta desde el día 9 y el mes actual va hasta hoy.
        {mode === "map" && <> Contornos: geoBoundaries, © colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> (ODbL). Localidades: <a href="https://www.geonames.org" target="_blank" rel="noopener noreferrer">GeoNames</a> (CC BY 4.0).</>}
      </p>
    </div>
  );
}
