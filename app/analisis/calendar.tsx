"use client";

import { useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { weekday, type Day, type Quake } from "../../lib/analytics";
import { fmtClock, fmtInt } from "./format";

// Calendario de la secuencia: una casilla por día (hora de Panamá) con cuántos sismos se registraron. El número va siempre escrito,
// así que el color solo ayuda a comparar de un vistazo y no hace falta distinguirlo para leer el dato.
const timeZone = "America/Panama";
const fmtMonth = new Intl.DateTimeFormat("es-PA", { timeZone, month: "long", year: "numeric" });
const fmtLong = new Intl.DateTimeFormat("es-PA", { timeZone, weekday: "long", day: "numeric", month: "long" });
const fmtNum = new Intl.DateTimeFormat("es-PA", { timeZone, day: "numeric" });
const WEEKDAYS = [["L", "lunes"], ["M", "martes"], ["M", "miércoles"], ["J", "jueves"], ["V", "viernes"], ["S", "sábado"], ["D", "domingo"]];

// Desde cuántos sismos empieza cada tono.
const STEPS = [1, 10, 20, 40, 80];
const LEVELS = ["Ninguno", "1–9", "10–19", "20–39", "40–79", "80 o más"];
const levelOf = (count: number) => STEPS.filter((step) => count >= step).length;
const sismos = (count: number) => `${fmtInt.format(count)} ${count === 1 ? "sismo" : "sismos"}`;

type Props = { days: Day[]; selectedStart: number | null; onPick: (day: Day) => void; onSelect: (quake: Quake) => void };

export default function QuakeCalendar({ days, selectedStart, onPick, onSelect }: Props) {
  const root = useRef<HTMLDivElement>(null);
  // Con el teclado, el calendario es una sola parada del tabulador y dentro se recorre con las flechas.
  const [cursor, setCursor] = useState<number | null>(null);
  const today = days.length - 1;
  const chosen = days.findIndex((day) => day.start === selectedStart);
  const active = cursor !== null && cursor <= today ? cursor : chosen >= 0 ? chosen : today;
  const selected = chosen >= 0 ? days[chosen] : null;

  const months: { label: string; items: { day: Day; index: number }[] }[] = [];
  days.forEach((day, index) => {
    const label = fmtMonth.format(day.start);
    if (months.at(-1)?.label !== label) months.push({ label, items: [] });
    months.at(-1)!.items.push({ day, index });
  });

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    const target = event.key === "Home" ? 0 : event.key === "End" ? today : step === undefined ? null : active + step;
    if (target === null) return;
    event.preventDefault();
    if (target < 0 || target > today) return;
    setCursor(target);
    root.current?.querySelector<HTMLButtonElement>(`[data-day="${target}"]`)?.focus();
  };

  return (
    <div className="ax-cal">
      <div className="ax-months" ref={root} role="group" aria-label="Días de la secuencia. Usa las flechas para moverte entre días." onKeyDown={onKeyDown}>
        {months.map((month) => (
          <div key={month.label} className="ax-month">
            <h3>{month.label}</h3>
            <div className="ax-week" aria-hidden="true">{WEEKDAYS.map(([short, long]) => <abbr key={long} title={long}>{short}</abbr>)}</div>
            <div className="ax-days">
              {month.items.map(({ day, index }, position) => {
                const strong = day.strongest !== null && day.strongest.mag >= 5;
                return (
                  <button
                    key={day.start}
                    type="button"
                    data-day={index}
                    data-level={levelOf(day.count)}
                    tabIndex={index === active ? 0 : -1}
                    aria-pressed={day.start === selectedStart}
                    aria-label={`${fmtLong.format(day.start)}${index === today ? " (hoy)" : ""}: ${sismos(day.count)}${day.strongest ? `, el mayor de magnitud ${day.strongest.mag.toFixed(1)}` : ""}`}
                    className={index === today ? "is-today" : undefined}
                    style={position === 0 ? ({ gridColumnStart: weekday(day.start) + 1 } as CSSProperties) : undefined}
                    onFocus={() => setCursor(index)}
                    onClick={() => onPick(day)}
                  >
                    <small>{fmtNum.format(day.start)}</small>
                    <b>{day.count}</b>
                    {strong && <i aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <ul className="ax-scale" aria-label="Colores del calendario: sismos por día">
        {LEVELS.map((label, level) => <li key={label}><span data-level={level} aria-hidden="true" />{label}</li>)}
        <li><span className="ax-strong" aria-hidden="true" />Hubo uno de M 5 o más</li>
      </ul>

      <div className="ax-day" role="status">
        {selected ? (
          <>
            <p>
              <strong>{fmtLong.format(selected.start)}</strong>
              <span>
                {sismos(selected.count)}
                {selected.strongest && <>. El mayor, de M {selected.strongest.mag.toFixed(1)} a las {fmtClock.format(selected.strongest.time)}: {selected.strongest.place}{selected.strongest.source === "emsc" && <em className="an-unconf"> (sin confirmar: solo lo publica el EMSC)</em>}</>}
              </span>
            </p>
            {selected.strongest && <button type="button" className="an-btn an-btn-ghost" onClick={() => onSelect(selected.strongest!)}>Ver el mayor en la línea de tiempo</button>}
          </>
        ) : (
          <p><span>Toca un día para ver su sismo más fuerte y resaltarlo en las demás gráficas.</span></p>
        )}
      </div>
    </div>
  );
}
