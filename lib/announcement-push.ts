import type { SupabaseClient } from "@supabase/supabase-js";
import { broadcastPush, type WebPushPayload } from "./push-service";

// Aviso único a TODOS los dispositivos que siguen en la clave vieja («v1»), pedido por quien administra el sitio el 17 de diciembre de 2026.
// Es la cuarta vuelta (11 y 12 de diciembre: ≈1 % abrió la app) y la migración silenciosa del service worker (lib/push-migration.ts) apenas
// completó 2 teléfonos en cinco días. Objetivo: que abran la app unos segundos; al abrirla, la app cambia sola su suscripción a la clave nueva
// (ensureCurrentSubscription en lib/alert-system.ts). v1 NO se retira (decisión del 12 de diciembre: ninguna suscripción debe morir), así que el
// texto NO amenaza con dejar de recibir alertas: solo pide actualizar el dispositivo. No dice nada de claves ni de seguridad.
//
// Lo dispara el cron de cada minuto en producción y solo se envía UNA vez: antes de enviar se reserva una fila en `notified_quakes` (la misma
// tabla y técnica que las alertas) y quien no consigue reservarla se retira. Una vez enviado, este archivo y su llamada en el cron pueden quitarse
// (las opciones `onlyVapidKey` y `onlyApple` de broadcastPush pueden quedarse).
//
// Va a las suscripciones v1 sin importar la magnitud mínima que eligió cada persona (el tope de ese ajuste es 10, ver lib/push-validation.ts).
// El payload no lleva `magnitude`, para que ni el service worker ni la página abierta lo traten como un sismo (sin sirena ni voz); el prefijo
// «anuncio-» lo excluye public/sw.js de la sirena pase lo que pase. Al tocarlo se abre la portada («/»), que es donde ocurre el cambio de clave.
export const ANNOUNCEMENT_ID = "anuncio-actualiza-v1-2026-12-17";
const CLAIM_ID = `broadcast:${ANNOUNCEMENT_ID}`;
const AUDIENCE_MIN_MAGNITUDE = 10;
const BUDGET_MS = 100_000;
// Hora mínima de envío: 8:00 a. m. de Panamá (13:00 UTC; Panamá es UTC−5 y no cambia de hora), para no despertar a nadie con el sonido del sistema.
export const NOT_BEFORE_MS = Date.parse("2026-12-17T13:00:00Z");

export const ANNOUNCEMENT_PAYLOAD: WebPushPayload = {
  title: "Actualiza tus alertas en Ojo Panamá",
  body: "Toca este aviso y deja la app abierta unos segundos: así tu dispositivo queda actualizado al nuevo sistema de avisos de sismos.",
  id: ANNOUNCEMENT_ID,
  url: "/",
};

type Broadcast = typeof broadcastPush;
export type AnnouncementResult =
  | { status: "skipped"; reason: "not-production" | "too-early" | "already-sent" }
  | { status: "retry"; total: number; readFailed: boolean }
  | { status: "sent"; total: number; sent: number; unsent: number; unread: number };

// Una vez reservado o confirmado que ya se envió, no se vuelve a consultar la base en cada minuto.
let settled = false;

export async function sendAnnouncementOnce(
  supabase: SupabaseClient,
  deps: { broadcast: Broadcast; production: boolean; now: number } = { broadcast: broadcastPush, production: process.env.VERCEL_ENV === "production", now: Date.now() },
): Promise<AnnouncementResult> {
  // Un servidor local o una vista previa cargan las mismas credenciales de Supabase: nunca envían esto.
  if (!deps.production) return { status: "skipped", reason: "not-production" };
  if (deps.now < NOT_BEFORE_MS) return { status: "skipped", reason: "too-early" };
  if (settled) return { status: "skipped", reason: "already-sent" };

  const { data: existing, error: readError } = await supabase.from("notified_quakes").select("id").eq("id", CLAIM_ID).limit(1);
  if (readError) throw new Error(`No se pudo leer la reserva del aviso: ${readError.message}`);
  if (existing && existing.length > 0) {
    settled = true;
    return { status: "skipped", reason: "already-sent" };
  }

  // Se reserva ANTES de enviar: si dos ejecuciones se cruzan, solo una consigue insertar la fila.
  const { data: claimed, error } = await supabase
    .from("notified_quakes")
    .upsert([{ id: CLAIM_ID, magnitude: null, place: ANNOUNCEMENT_PAYLOAD.title, time: deps.now, notified_at: new Date(deps.now).toISOString() }], { onConflict: "id", ignoreDuplicates: true })
    .select("id");
  if (error) throw new Error(`No se pudo reservar el aviso: ${error.message}`);
  if (!claimed?.some(row => row.id === CLAIM_ID)) {
    settled = true;
    return { status: "skipped", reason: "already-sent" };
  }

  const result = await deps.broadcast(ANNOUNCEMENT_PAYLOAD, AUDIENCE_MIN_MAGNITUDE, BUDGET_MS, { onlyVapidKey: "v1" });
  // Si no se pudieron leer las suscripciones, o había dispositivos y a ninguno llegó (caída del servicio de push), el aviso NO salió:
  // se libera la reserva para reintentar en la siguiente ronda.
  if (result.readFailed || (result.total > 0 && result.sent === 0)) {
    await supabase.from("notified_quakes").delete().eq("id", CLAIM_ID);
    return { status: "retry", total: result.total, readFailed: result.readFailed };
  }
  settled = true;
  return { status: "sent", total: result.total, sent: result.sent, unsent: result.unsent, unread: result.unread };
}
