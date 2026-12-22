"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { memo, useMemo, useState, type MouseEvent } from "react";
import { ago, compass, quakesNear, type Near, type Quake } from "../../lib/analytics";
import { DISTRICTS, PANAMA_CITY, PLACES } from "../../lib/places";
import { PROVINCES } from "../../lib/provinces";
import { fmtFull, fmtInt } from "./format";

// «Tu ciudad»: los sismos alrededor de una localidad, vistos desde ella (la ciudad en el centro, el norte arriba, anillos de distancia).
// La lista de localidades y el contorno de las provincias pesan, así que el panel baja este archivo solo cuando la sección llega a la
// pantalla. La ciudad se elige de una lista y no sale del navegador: no se pide la ubicación ni se guarda.
type City = { id: string; name: string; lat: number; lng: number; province: string };
const CAPITAL: City = { id: "capital", province: "panama", ...PANAMA_CITY };

// Dentro de una provincia hay localidades con el mismo nombre: esas llevan su distrito entre paréntesis.
const repeated = new Set<string>();
const seenNames = new Set<string>();
for (const place of PLACES) {
  const key = `${place.province}|${place.name}`;
  if (seenNames.has(key)) repeated.add(key);
  seenNames.add(key);
}
const CITIES: City[] = [
  ...PLACES.map(({ id, name, lat, lng, province, district }) => ({
    id, lat, lng, province,
    name: repeated.has(`${province}|${name}`) && DISTRICTS[district] ? `${name} (${DISTRICTS[district].name})` : name,
  })).sort((a, b) => a.name.localeCompare(b.name, "es")),
];
const citiesOf = (province: string) => [...(province === CAPITAL.province ? [CAPITAL] : []), ...CITIES.filter((city) => city.province === province)];
const PROVINCE_LIST = [...PROVINCES].sort((a, b) => a.name.localeCompare(b.name, "es"));

const RADII = [50, 100, 200];
const HALF = 200; // el dibujo mide 400 × 400 y el radio elegido llega casi al borde
const EDGE = 188;
const RAD = Math.PI / 180;

type Spot = Near & { x: number; y: number; r: number };
const km1 = (km: number) => (km < 10 ? km.toFixed(1) : fmtInt.format(Math.round(km)));

// Aparte y con memo: elegir un sismo no vuelve a dibujar cientos de puntos.
const Dots = memo(function Dots({ spots }: { spots: Spot[] }) {
  return <g>{spots.map(({ quake, x, y, r }) => <circle key={quake.id} cx={x} cy={y} r={r} className={quake.mag >= 5 ? "ax-dot is-strong" : "ax-dot"} />)}</g>;
});

const Coast = memo(function Coast({ city, radius }: { city: City; radius: number }) {
  // Proyección plana centrada en la ciudad: a menos de 200 km la diferencia con la distancia real no se nota en el dibujo. Las cifras
  // no salen de aquí, sino de la distancia sobre la esfera.
  const scale = EDGE / radius;
  const kx = 111.2 * Math.cos(city.lat * RAD) * scale;
  const ky = 111.2 * scale;
  const d = PROVINCES.map((province) => province.rings.map((ring) => `M${ring.map(([lng, lat]) => `${(HALF + (lng - city.lng) * kx).toFixed(1)} ${(HALF - (lat - city.lat) * ky).toFixed(1)}`).join("L")}Z`).join("")).join("");
  return <path d={d} className="ax-land" />;
});

export default function Nearby({ quakes, now, onSelect }: { quakes: Quake[]; now: number; onSelect: (quake: Quake) => void }) {
  const [city, setCity] = useState<City>(CAPITAL);
  const [radius, setRadius] = useState(100);
  const [pickId, setPickId] = useState<string | null>(null);

  const near = useMemo(() => quakesNear(quakes, city.lat, city.lng, radius), [quakes, city, radius]);
  // Los de M 5 o más van encima (en una zona muy activa quedarían enterrados) y, dentro de cada grupo, los más grandes debajo.
  const spots = useMemo<Spot[]>(() => near.map((item) => {
    const distance = (item.km / radius) * EDGE;
    return { ...item, x: HALF + distance * Math.sin(item.bearing * RAD), y: HALF - distance * Math.cos(item.bearing * RAD), r: Math.max(2.5, 2.5 + (item.quake.mag - 2.5) * 1.9) };
  }).sort((a, b) => Number(a.quake.mag >= 5) - Number(b.quake.mag >= 5) || b.quake.mag - a.quake.mag), [near, radius]);

  const closest = near[0] ?? null;
  const strongest = near.reduce<Near | null>((best, item) => (!best || item.quake.mag > best.quake.mag ? item : best), null);
  const latest = near.reduce<Near | null>((best, item) => (!best || item.quake.time > best.quake.time ? item : best), null);
  const at = near.findIndex((item) => item.quake.id === pickId);
  const pick = at >= 0 ? near[at] : null;
  const spot = pick ? spots.find((item) => item.quake.id === pickId) : undefined;

  // Un toque elige el sismo dibujado más cerca del dedo (a menos de 24 unidades): los puntos son pequeños y están muy juntos.
  const onTap = (event: MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 2 * HALF;
    const y = ((event.clientY - box.top) / box.height) * 2 * HALF;
    let best: { id: string; gap: number } | null = null;
    for (const item of spots) {
      const gap = Math.max(0, Math.hypot(item.x - x, item.y - y) - item.r);
      if (gap <= 24 && (!best || gap <= best.gap)) best = { id: item.quake.id, gap };
    }
    setPickId(best?.id ?? null);
  };

  const changeCity = (next: City) => { setCity(next); setPickId(null); };
  const facts: { label: string; item: Near | null; value: (item: Near) => string; detail: (item: Near) => string }[] = [
    { label: "El más cercano", item: closest, value: (item) => `a ${km1(item.km)} km`, detail: (item) => `M ${item.quake.mag.toFixed(1)} · ${fmtFull.format(item.quake.time)}` },
    { label: "El más fuerte", item: strongest, value: (item) => `M ${item.quake.mag.toFixed(1)}`, detail: (item) => `a ${km1(item.km)} km · ${fmtFull.format(item.quake.time)}` },
    { label: "El más reciente", item: latest, value: (item) => `M ${item.quake.mag.toFixed(1)}`, detail: (item) => `a ${km1(item.km)} km · ${ago(now - item.quake.time)}` },
  ];

  return (
    <>
      <div className="ax-near-controls">
        <label className="an-field"><span>Provincia o comarca</span>
          <select value={city.province} onChange={(event) => changeCity(citiesOf(event.target.value)[0])}>
            {PROVINCE_LIST.map((province) => <option key={province.id} value={province.id}>{province.name}</option>)}
          </select>
        </label>
        <label className="an-field"><span>Ciudad o localidad</span>
          <select value={city.id} onChange={(event) => { const next = citiesOf(city.province).find((item) => item.id === event.target.value); if (next) changeCity(next); }}>
            {citiesOf(city.province).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <div className="an-field"><span id="ax-radius">Distancia</span>
          <div className="an-seg" role="radiogroup" aria-labelledby="ax-radius">
            {RADII.map((value) => <button key={value} type="button" role="radio" aria-checked={radius === value} onClick={() => setRadius(value)}>{value} km</button>)}
          </div>
        </div>
      </div>

      <div className="ax-near">
        <svg key={`${city.id}|${radius}`} className="ax-radar" viewBox={`0 0 ${2 * HALF} ${2 * HALF}`} role="img" onClick={onTap}
          aria-label={`Sismos a ${radius} km o menos de ${city.name}, con el norte arriba: ${fmtInt.format(near.length)}. Los datos están también en el texto de al lado.`}>
          <defs><clipPath id="ax-disc"><circle cx={HALF} cy={HALF} r={EDGE} /></clipPath></defs>
          <circle cx={HALF} cy={HALF} r={EDGE} className="ax-sea" />
          <g clipPath="url(#ax-disc)"><Coast city={city} radius={radius} /></g>
          {[1, 2, 3, 4].map((ring) => <circle key={ring} cx={HALF} cy={HALF} r={(EDGE * ring) / 4} className="ax-ring" />)}
          <Dots spots={spots} />
          <circle cx={HALF} cy={HALF} r={5} className="ax-home" />
          {[2, 4].map((ring) => <text key={ring} x={HALF} y={HALF + (EDGE * ring) / 4 - 6} className="ax-ring-label">{(radius * ring) / 4} km</text>)}
          <text x={HALF} y={28} className="ax-ring-label">N</text>
          {spot && <circle cx={spot.x} cy={spot.y} r={spot.r + 5} className="ax-pick" />}
        </svg>

        <div className="ax-near-side">
          <p className="ax-near-total" role="status">
            <strong>{fmtInt.format(near.length)}</strong>
            <span>{near.length === 1 ? "sismo registrado" : "sismos registrados"} a {radius} km o menos de {city.name}</span>
          </p>
          {near.length > 0 ? (
            <ul className="ax-near-facts">
              {facts.map(({ label, item, value, detail }) => item && (
                <li key={label}>
                  <button type="button" aria-pressed={item.quake.id === pickId} onClick={() => setPickId(item.quake.id)}>
                    <span>{label}</span><b>{value(item)}</b><small>{detail(item)}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="an-note">No hay ninguno con estos filtros. Prueba con una distancia mayor.</p>}
          {pick && (
            <div className="ax-near-pick" role="region" aria-label="Sismo elegido">
              <strong>M {pick.quake.mag.toFixed(1)}</strong>
              <span>A {km1(pick.km)} km al {compass(pick.bearing)} de {city.name}</span>
              <small>{fmtFull.format(pick.quake.time)} · {pick.quake.place}{pick.quake.source === "emsc" && <span className="an-unconf"> · sin confirmar: solo lo publica el EMSC</span>}</small>
              <div className="an-detail-actions">
                <button type="button" className="an-btn an-btn-ghost" disabled={at === 0} onClick={() => setPickId(near[at - 1].quake.id)}><ChevronLeft aria-hidden="true" size={16} />Más cerca</button>
                <button type="button" className="an-btn an-btn-ghost" disabled={at === near.length - 1} onClick={() => setPickId(near[at + 1].quake.id)}>Más lejos<ChevronRight aria-hidden="true" size={16} /></button>
                <button type="button" className="an-btn an-btn-ghost" onClick={() => onSelect(pick.quake)}>Línea de tiempo</button>
                <a className="an-btn" href={`/?focus=${encodeURIComponent(pick.quake.id)}#mapa`}>Ver en el mapa</a>
              </div>
            </div>
          )}
        </div>
      </div>
      <p className="an-note ax-note">
        Distancia en línea recta desde el punto de la localidad hasta el epicentro publicado, sin contar la profundidad. Los epicentros pueden cambiar cuando una agencia los revisa. No dice si se sintió ahí.
        Localidades: <a href="https://www.geonames.org" target="_blank" rel="noopener noreferrer">GeoNames</a> (CC BY 4.0). Contornos: geoBoundaries, © colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> (ODbL).
      </p>
    </>
  );
}
