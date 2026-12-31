import { ArrowRight } from "lucide-react";
import OjoMark from "./ojo-mark";
import "./rewind-banner.css";

// Enlace al Rewind 2026, arriba de la portada. Es un <a> común (no <Link>) para que Next no pida /rewind por adelantado en cada visita a la
// portada: serían miles de peticiones de más y no se sabría cuántas personas lo abrieron de verdad.
export default function RewindBanner() {
  return (
    <a className="rw-banner" href="/rewind">
      <span className="rw-banner-mark" aria-hidden="true"><OjoMark /></span>
      <span className="rw-banner-text">
        <strong>Revisa el Rewind 2026 de Ojo Panamá</strong>
        <span>Más de 5.2 millones de visitas</span>
      </span>
      <ArrowRight aria-hidden="true" size={22} />
    </a>
  );
}
