"use client";

import { CalendarDays, Clock, Flame, Hourglass, Megaphone } from "lucide-react";
import type { ReactNode } from "react";
import { HOUR, MINUTE, type Day, type Quake, type Records } from "../../lib/analytics";
import { fmtClock, fmtDay, fmtFull, fmtInt } from "./format";

// Récords de la secuencia: solo conteos y máximos de lo registrado. El sismo más profundo no está a propósito: los valores más altos
// vienen de registros que solo publica el EMSC, sin confirmar por el IGC ni el USGS.
function duration(ms: number) {
  const hours = Math.floor(ms / HOUR);
  const minutes = Math.floor((ms % HOUR) / MINUTE);
  if (hours >= 48) return `${Math.floor(hours / 24)} días ${hours % 24} h`;
  return hours ? `${hours} h ${minutes} min` : `${minutes} min`;
}

type Props = { data: Records; onPickDay: (day: Day) => void; onSelect: (quake: Quake) => void };

export default function RecordCards({ data, onPickDay, onSelect }: Props) {
  const { busiestDay, busiestHour, quiet, activeDays, mostReported } = data;
  const cards: { key: string; icon: ReactNode; label: string; value: string; detail: string; action?: { label: string; run: () => void } }[] = [];
  if (busiestDay) {
    cards.push({
      key: "day", icon: <Flame size={20} />, label: "El día con más sismos", value: fmtDay.format(busiestDay.start), detail: `${fmtInt.format(busiestDay.count)} registrados`,
      action: { label: "Resaltar ese día", run: () => onPickDay(busiestDay) },
    });
  }
  if (busiestHour) {
    cards.push({
      key: "hour", icon: <Clock size={20} />, label: "La hora con más sismos", value: `${fmtInt.format(busiestHour.count)} en 1 hora`,
      detail: `${fmtDay.format(busiestHour.start)}, de ${fmtClock.format(busiestHour.start)} a ${fmtClock.format(busiestHour.start + HOUR)}`,
    });
  }
  if (quiet) {
    cards.push({
      key: "quiet", icon: <Hourglass size={20} />, label: "El rato más largo sin registros", value: duration(quiet.to - quiet.from),
      detail: quiet.ongoing ? `Desde el ${fmtFull.format(quiet.from)} hasta ahora` : `Del ${fmtFull.format(quiet.from)} al ${fmtFull.format(quiet.to)}`,
    });
  }
  cards.push({
    key: "active", icon: <CalendarDays size={20} />, label: "Días con al menos un sismo", value: `${fmtInt.format(activeDays.active)} de ${fmtInt.format(activeDays.total)}`,
    detail: "contando el 9 de octubre y hoy",
  });
  if (mostReported?.felt) {
    cards.push({
      key: "felt", icon: <Megaphone size={20} />, label: "El más reportado al USGS", value: `${fmtInt.format(mostReported.felt)} ${mostReported.felt === 1 ? "reporte" : "reportes"}`,
      detail: `M ${mostReported.mag.toFixed(1)} del ${fmtFull.format(mostReported.time)}`,
      action: { label: "Ver ese sismo", run: () => onSelect(mostReported) },
    });
  }
  return (
    <ul className="ax-records">
      {cards.map((card) => (
        <li key={card.key}>
          <span className="ax-rec-icon" aria-hidden="true">{card.icon}</span>
          <span className="ax-rec-label">{card.label}</span>
          <strong>{card.value}</strong>
          <small>{card.detail}</small>
          {card.action && <button type="button" className="an-linkbtn" onClick={card.action.run}>{card.action.label}</button>}
        </li>
      ))}
    </ul>
  );
}
