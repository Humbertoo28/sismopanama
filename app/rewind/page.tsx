import type { Metadata } from "next";
import Link from "next/link";
import { INSTAGRAM_URL, pageSocial } from "../../lib/site";
import { PANAMA_RINGS } from "../../lib/panama";
import PageHeader from "../page-header";
import PageTransition from "../page-transition";
import "./rewind.css";

const TITLE = "Rewind 2026";
const DESCRIPTION = "El 2026 de Ojo Panamá en cifras: más de 5.2 millones de visitas, el día con más tráfico, desde dónde entraron y cuántos activaron las alertas.";

export const metadata: Metadata = {
  title: TITLE, // el sitio añade "| Ojo Panamá"
  description: DESCRIPTION,
  ...pageSocial(`${TITLE} | Ojo Panamá`, DESCRIPTION, "/rewind", true),
};

// Cifras medidas el 31 de diciembre de 2026 (fijas: la página es un resumen del año, no se actualiza).
// - Visitas: 5 263 443 páginas abiertas del 9 de octubre al 31 de diciembre, según el servidor (faltan los datos del 18 al 25 de noviembre, así
//   que es un mínimo). Son aperturas, no personas: no hay un conteo de personas, por eso la página nunca dice «personas».
// - OCTUBRE: veces que se abrió la portada cada día, del 10 al 31 (días de Vercel, en UTC: de 7 p. m. a 7 p. m. de Panamá).
// - Países, Panamá y celular: muestra del 10 % de Vercel Analytics.
// - Alertas: suscripciones a los avisos el 14 de octubre.
const OCTUBRE = [131222, 558789, 628334, 671876, 345293, 275198, 184812, 130156, 99976, 71750, 93451, 75935, 69993, 53881, 37025, 38173, 32903, 56689, 45921, 51271, 32492, 78041];
const PEAK = Math.max(...OCTUBRE);
const LABELED = [10, 13, 17, 21, 26, 31];

// La publicación del Rewind en Instagram.
const POST_URL = "https://www.instagram.com/p/DhoGrBjoFjb/";

const EYE = "M56 256 Q256 56 456 256 Q256 456 56 256 Z";

function Eye() {
  return (
    <svg className="rw-eye" viewBox="40 140 432 232" aria-hidden="true" focusable="false">
      <clipPath id="rw-eye-clip"><path d={EYE} /></clipPath>
      <g clipPath="url(#rw-eye-clip)" fill="none" stroke="#fff">
        <circle cx="256" cy="256" r="58" strokeWidth="16" />
        <circle cx="256" cy="256" r="100" strokeWidth="14" strokeOpacity=".6" />
        <circle cx="256" cy="256" r="142" strokeWidth="12" strokeOpacity=".32" />
      </g>
      <path d={EYE} fill="none" stroke="#fff" strokeWidth="24" strokeLinejoin="round" />
      <circle cx="256" cy="256" r="30" fill="#da121a" />
    </svg>
  );
}

function OctoberChart() {
  const width = 34, gap = 8, height = 260;
  return (
    <svg className="rw-bars" viewBox={`0 0 ${OCTUBRE.length * (width + gap) - gap} ${height + 40}`} role="img"
      aria-label="Veces que se abrió la portada cada día, del 10 al 31 de octubre. El máximo fue el día 13, con 672 mil.">
      {OCTUBRE.map((value, index) => {
        const day = index + 10, x = index * (width + gap), h = (value / PEAK) * height;
        return (
          <g key={day} fill="#fff">
            <rect x={x} y={(height - h).toFixed(1)} width={width} height={h.toFixed(1)} rx="4" fillOpacity={value === PEAK ? 1 : 0.45} />
            {LABELED.includes(day) && <text x={x + width / 2} y={height + 32} textAnchor="middle" fontSize="26" fontWeight={value === PEAK ? 700 : 500}>{day}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function PanamaMap() {
  const k = Math.cos((8.4 * Math.PI) / 180);
  const rings = PANAMA_RINGS.map(ring => ring.map(([lng, lat]) => [lng * k, -lat]));
  const xs = rings.flat().map(point => point[0]), ys = rings.flat().map(point => point[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), scale = 400 / (Math.max(...xs) - x0);
  return (
    <svg className="rw-map" viewBox={`0 0 400 ${Math.ceil((Math.max(...ys) - y0) * scale)}`} aria-hidden="true" focusable="false">
      {rings.map((ring, index) => <path key={index} d={`M${ring.map(([x, y]) => `${((x - x0) * scale).toFixed(1)} ${((y - y0) * scale).toFixed(1)}`).join("L")}Z`} fill="currentColor" />)}
    </svg>
  );
}

export default function RewindPage() {
  return (
    <>
      <PageHeader current="/rewind" />
      <PageTransition><main className="rw-main">
        <section className="rw-hero">
          <h1>Rewind 2026</h1>
          <p className="rw-lead">Así usó Panamá esta página, del 9 de octubre al 31 de diciembre.</p>
          <div className="rw-hero-row">
            <p className="rw-total">
              <span>Ojo Panamá recibió más de</span>
              <strong>5<i>.</i>2</strong>
              <b>millones de visitas</b>
            </p>
            <Eye />
          </div>
          <div className="rw-follow">
            <p>Síguenos en Instagram, dale me gusta al Rewind y compártelo.</p>
            <div>
              <a className="btn rw-btn" href={POST_URL} target="_blank" rel="noopener noreferrer">Ver la publicación</a>
              <a className="btn rw-btn-line" href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer me">Seguir a @ojopanama507</a>
            </div>
          </div>
        </section>

        <section className="rw-peak">
          <div>
            <h2>El día con más tráfico</h2>
            <p className="rw-num">672 mil</p>
            <p>visitas a la portada en 24 horas: de las 7&nbsp;p.&nbsp;m. del 12 de octubre a las 7&nbsp;p.&nbsp;m. del 13.</p>
          </div>
          <figure>
            <OctoberChart />
            <figcaption>Visitas a la portada cada día de octubre</figcaption>
          </figure>
        </section>

        <section className="rw-tiles" aria-label="Más cifras del año">
          <div><p className="rw-num">78</p><p>países y territorios desde donde entraron. Después de Panamá, los primeros fueron Estados Unidos, España, Colombia, Costa Rica y México.</p></div>
          <div><p className="rw-num">97&nbsp;%</p><p>de los visitantes estaban en Panamá.</p><PanamaMap /></div>
          <div><p className="rw-num">92&nbsp;%</p><p>de los visitantes entraron desde el celular: 55&nbsp;% con Android y 39&nbsp;% con iPhone o iPad.</p></div>
          <div><p className="rw-num">34,316</p><p>dispositivos tenían activadas las alertas de sismos el 14 de octubre, cinco días después del terremoto.</p></div>
        </section>

        <section className="rw-end">
          <h2>Gracias, Panamá</h2>
          <div>
            <Link className="btn rw-btn" href="/">Ver los sismos en vivo</Link>
            <a className="btn rw-btn-line" href={INSTAGRAM_URL} target="_blank" rel="noopener noreferrer me">Síguenos en Instagram: @ojopanama507</a>
          </div>
        </section>
      </main></PageTransition>
    </>
  );
}
