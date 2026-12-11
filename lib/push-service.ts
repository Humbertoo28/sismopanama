import https from "node:https";
import webPush from "web-push";
import { getSupabaseServerClient } from "./supabase";
import { migrationFor, type MigrationOffer } from "./push-migration";

// Claves VAPID (firman cada aviso). Solo vienen de las variables de entorno, nunca del código.
// Para cambiar de clave sin cortar las alertas conviven dos: «v1» (VAPID_PRIVATE_KEY y NEXT_PUBLIC_VAPID_PUBLIC_KEY) y «v2»
// (VAPID_PRIVATE_KEY_V2 y VAPID_PUBLIC_KEY_V2). Cada suscripción queda ligada a la clave pública con la que se creó: se guarda
// cuál fue (columna vapid_key) y se le envía firmando con esa. Las suscripciones nuevas usan la más reciente, y la app cambia
// sola las viejas al abrirse (lib/alert-system.ts). Cuando ya casi no queden en v1, se retira v1 de Vercel.
export type VapidKeyId = "v1" | "v2";
type VapidKey = { id: VapidKeyId; publicKey: string; privateKey: string };

function loadVapidKeys(): VapidKey[] {
  const keys: VapidKey[] = [];
  const v1 = { publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  const v2 = { publicKey: process.env.VAPID_PUBLIC_KEY_V2, privateKey: process.env.VAPID_PRIVATE_KEY_V2 };
  if (v1.publicKey && v1.privateKey) keys.push({ id: "v1", publicKey: v1.publicKey.trim(), privateKey: v1.privateKey.trim() });
  if (v2.publicKey && v2.privateKey) keys.push({ id: "v2", publicKey: v2.publicKey.trim(), privateKey: v2.privateKey.trim() });
  if (keys.length === 0) console.error("[push] FALTAN LAS CLAVES VAPID en las variables de entorno: no se puede enviar ningún aviso");
  return keys;
}

const VAPID_KEYS = loadVapidKeys();
// La clave para las suscripciones nuevas: la más reciente que esté configurada.
export const CURRENT_VAPID: { id: VapidKeyId; publicKey: string } | null = VAPID_KEYS.length
  ? { id: VAPID_KEYS[VAPID_KEYS.length - 1].id, publicKey: VAPID_KEYS[VAPID_KEYS.length - 1].publicKey }
  : null;

// Qué clave corresponde a la clave pública con la que el navegador creó la suscripción (la manda la app). null si no es
// ninguna de las configuradas (por ejemplo, una ya retirada).
export function vapidKeyIdFor(serverKey: unknown): VapidKeyId | null {
  if (typeof serverKey !== "string") return null;
  const normalized = serverKey.trim().replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return VAPID_KEYS.find(key => key.publicKey === normalized)?.id ?? null;
}

const keyById = (id: VapidKeyId | null | undefined) => VAPID_KEYS.find(key => key.id === id) ?? VAPID_KEYS[VAPID_KEYS.length - 1];

export const VAPID_SUBJECT =
  process.env.VAPID_SUBJECT || "mailto:alerta@sismopanama.com";

// Conexiones reutilizadas hacia Google, Apple y Mozilla: maxSockets alto para despachar en paralelo a miles de dispositivos en segundos.
const pushAgent = new https.Agent({ keepAlive: true, maxSockets: 500 });

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);


export type WebPushPayload = {
  title: string;
  body: string;
  id?: string;
  url?: string;
  magnitude?: number;
  place?: string;
  time?: number;
  lat?: number;
  lng?: number;
  depth?: number;
  // Oferta de cambio de clave para el service worker del teléfono (ver lib/push-migration.ts). Solo la añade broadcastPush, por destinatario.
  migrate?: MigrationOffer;
};

export type PushSubscriptionRecord = {
  id?: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  min_magnitude?: number;
};

// Envía con la clave `keyId` (la de la suscripción). Si el servicio la rechaza (401/403) y hay otra clave configurada, se
// prueba con la otra: así una suscripción registrada con la clave equivocada se corrige sola (`keyId` del resultado dice con
// cuál llegó).
export async function sendWebPushToSubscription(
  sub: { endpoint: string; p256dh: string; auth: string },
  payload: WebPushPayload,
  keyId?: VapidKeyId | null,
): Promise<{ success: boolean; statusCode?: number; error?: string; expired?: boolean; keyId?: VapidKeyId }> {
  const first = keyById(keyId);
  if (!first) return { success: false, error: "Faltan las claves VAPID" };
  const result = await sendWithKey(sub, payload, first);
  const other = VAPID_KEYS.find(key => key.id !== first.id);
  if (!result.success && other && (result.statusCode === 401 || result.statusCode === 403)) {
    const retry = await sendWithKey(sub, payload, other);
    if (retry.success) return { ...retry, keyId: other.id };
  }
  return { ...result, keyId: first.id };
}

async function sendWithKey(
  sub: { endpoint: string; p256dh: string; auth: string },
  payload: WebPushPayload,
  key: VapidKey,
): Promise<{ success: boolean; statusCode?: number; error?: string; expired?: boolean }> {
  const pushSubscription = {
    endpoint: sub.endpoint,
    keys: {
      p256dh: sub.p256dh,
      auth: sub.auth,
    },
  };

  // Un envío que falla por la red (conexión reutilizada que el servicio ya cerró, corte momentáneo) o por un error
  // temporal del servicio (429, 5xx) se reintenta una vez: antes ese aviso se perdía sin más. Los errores definitivos
  // (404/410 suscripción caducada, 400/401/403) no se reintentan.
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await webPush.sendNotification(
        pushSubscription,
        JSON.stringify(payload),
        {
          TTL: 60 * 60, // 1 hora de validez
          urgency: "high",
          // Un servicio de push lento no debe retener la respuesta del resto de dispositivos.
          timeout: 10_000,
          agent: pushAgent,
          vapidDetails: { subject: VAPID_SUBJECT, publicKey: key.publicKey, privateKey: key.privateKey },
        },
      );
      return { success: true, statusCode: res.statusCode };
    } catch (err: unknown) {
      const pushError = err as { statusCode?: number; message?: string };
      const statusCode = pushError.statusCode;
      if (attempt < 2 && (statusCode === undefined || RETRYABLE_STATUS.has(statusCode))) {
        await new Promise((resolve) => setTimeout(resolve, statusCode === 429 ? 1_000 : 150));
        continue;
      }
      // 404 o 410 indica que la suscripción caducó o el usuario revocó permisos
      const expired = statusCode === 404 || statusCode === 410;
      return {
        success: false,
        statusCode,
        expired,
        error: pushError.message || String(err),
      };
    }
  }
}

type PushSubscriptionRow = { id: string; endpoint: string; p256dh: string; auth: string; min_magnitude: number; vapid_key?: VapidKeyId | null };
const SUBSCRIPTION_PAGE = 1000;
const MAX_CONCURRENT_SENDS = 350;
// Tiempo máximo para despachar (en Vercel Pro con maxDuration ampliado).
export const PUSH_BUDGET_MS = 90_000;
const READ_ATTEMPTS = 3;

// `unread`: dispositivos de páginas que no se pudieron leer (no se les envió). `readFailed`: no se pudo leer ninguna suscripción,
// así que el aviso no salió para nadie.
export type BroadcastResult = {
  total: number; sent: number; failed: number; cleaned: number; unsent: number; unread: number; readFailed: boolean;
  outcomes: Record<string, number>;
};
const NOTHING_SENT: BroadcastResult = { total: 0, sent: 0, failed: 0, cleaned: 0, unsent: 0, unread: 0, readFailed: false, outcomes: {} };

// Solo lanza un error ANTES de empezar a enviar (por ejemplo, sin Supabase): quien llama puede reintentar sin duplicar avisos.
// `options.onlyApple`: envía solo a los dispositivos de Apple (iPhone, iPad y Safari de Mac; endpoints de web.push.apple.com).
// `options.onlyVapidKey`: envía solo a las suscripciones hechas con esa clave (p. ej. el aviso para que quienes siguen en «v1» abran la
// página y la app los pase a la clave nueva). Sin esa opción, a todas.
export async function broadcastPush(
  payload: WebPushPayload,
  minMagnitude: number = 3.0,
  budgetMs: number = PUSH_BUDGET_MS,
  options: { onlyVapidKey?: VapidKeyId; onlyApple?: boolean } = {},
): Promise<BroadcastResult> {
  const startedAt = Date.now();
  const supabase = getSupabaseServerClient();
  if (!supabase) {
    throw new Error("Supabase no está configurado");
  }

  // Obtenemos la primera página y el conteo total en paralelo para despachar sin demoras. Si la columna vapid_key todavía no
  // existe en la base (se agrega con supabase/schema.sql), se lee sin ella y todas cuentan como v1.
  let columns = "id, endpoint, p256dh, auth, min_magnitude, vapid_key";
  const readPage = (from: number, to: number, withCount = false) => {
    let query = supabase
      .from("push_subscriptions")
      .select(columns, withCount ? { count: "exact" } : undefined)
      .lte("min_magnitude", payload.magnitude ?? minMagnitude);
    // Si la base aún no tiene la columna vapid_key, todas cuentan como v1 y no hay nada que filtrar.
    if (options.onlyVapidKey && columns.includes("vapid_key")) query = query.eq("vapid_key", options.onlyVapidKey);
    if (options.onlyApple) query = query.like("endpoint", "https://web.push.apple.com/%");
    return query
      .order("created_at", { ascending: false })
      // Segundo criterio fijo: sin él, dos suscripciones creadas en el mismo instante pueden cambiar de página entre lecturas.
      .order("id", { ascending: true })
      .range(from, to);
  };
  // Una lectura que falla (corte momentáneo de Supabase) se reintenta: antes, si fallaba la primera, el aviso no salía, y si
  // fallaba cualquiera de las demás (hoy son ~23), mil dispositivos se quedaban sin aviso y sin que quedara escrito.
  const readWithRetry = async (from: number, to: number, withCount = false) => {
    let message = "";
    for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt++) {
      try {
        let result = await readPage(from, to, withCount);
        if (result.error && /vapid_key/.test(result.error.message) && columns.includes("vapid_key")) {
          columns = "id, endpoint, p256dh, auth, min_magnitude";
          result = await readPage(from, to, withCount);
        }
        if (!result.error) return { rows: (result.data as unknown as PushSubscriptionRow[]) ?? [], count: result.count };
        message = result.error.message;
      } catch (error) {
        message = String(error);
      }
      if (attempt < READ_ATTEMPTS) await new Promise(resolve => setTimeout(resolve, 250 * attempt));
    }
    console.error(`[push] no se pudo leer las suscripciones ${from}-${to} tras ${READ_ATTEMPTS} intentos: ${message}`);
    return null;
  };

  const first = await readWithRetry(0, SUBSCRIPTION_PAGE - 1, true);
  // Sin la primera lectura no se sabe a quién avisar: `readFailed` le dice a quien llama que el aviso NO salió (no es lo mismo
  // que «no hay nadie suscrito») para que lo reintente en la siguiente ronda.
  if (!first) return { ...NOTHING_SENT, readFailed: true };

  const subs: PushSubscriptionRow[] = first.rows;
  const totalCount = first.count ?? subs.length;

  // Descargar todas las páginas restantes EN PARALELO simultáneo (1 solo viaje de red)
  let unread = 0;
  if (totalCount > SUBSCRIPTION_PAGE) {
    const ranges: [number, number][] = [];
    for (let from = SUBSCRIPTION_PAGE; from < totalCount; from += SUBSCRIPTION_PAGE) {
      ranges.push([from, Math.min(from + SUBSCRIPTION_PAGE - 1, totalCount - 1)]);
    }
    const pages = await Promise.all(ranges.map(([from, to]) => readWithRetry(from, to)));
    // Mientras se leen las páginas alguien puede suscribirse o darse de baja y correr las filas: una misma suscripción puede
    // venir en dos páginas. Se envía una sola vez.
    const seen = new Set(subs.map(row => row.id));
    pages.forEach((page, index) => {
      if (!page) {
        unread += ranges[index][1] - ranges[index][0] + 1;
        return;
      }
      for (const row of page.rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        subs.push(row);
      }
    });
    if (unread > 0) console.error(`[push] ${payload.id ?? "?"}: ${unread} de ${totalCount} dispositivos quedaron SIN LEER (y sin aviso) por fallos de lectura`);
  }

  if (subs.length === 0) {
    return { ...NOTHING_SENT, unread };
  }

  let sent = 0;
  let failed = 0;
  const expiredIds: string[] = [];
  // Suscripciones que llegaron con la otra clave (la guardada era incorrecta): se corrige su vapid_key al final.
  const fixedKeys: Record<VapidKeyId, string[]> = { v1: [], v2: [] };
  const byKey: Record<string, number> = {};
  let offered = 0; // suscripciones a las que se les ofreció migrar de clave (lib/push-migration.ts)
  // Qué respondió cada servicio (Apple, Google...) para poder ver por qué un celular no recibe: "apple:201",
  // "apple:403", "fcm:410"... Sin esto un envío rechazado era invisible.
  const outcomes: Record<string, number> = {};
  const errorSamples: string[] = [];
  const serviceOf = (endpoint: string) => {
    let host = "";
    try {
      host = new URL(endpoint).host;
    } catch {
      // Una dirección guardada que ya no se puede leer se cuenta como "otro" y no detiene el resto.
    }
    return host.includes("apple") ? "apple" : host.includes("googleapis") || host.endsWith(".google.com") ? "fcm" : host.includes("mozilla") ? "mozilla" : host.includes("windows") ? "windows" : "otro";
  };

  // Con un máximo de envíos simultáneos: miles de conexiones a la vez agotarían los recursos de la función y
  // retrasarían el aviso a todos. Con pocos dispositivos (lo normal) se envían todos a la vez, igual que antes.
  let next = 0;
  const worker = async () => {
    while (next < subs.length && Date.now() - startedAt < budgetMs) {
      const row = subs[next++];
      if (options.onlyApple && serviceOf(row.endpoint) !== "apple") continue; // red de seguridad: el filtro de lectura ya lo garantiza
      const stored = row.vapid_key ?? "v1";
      // Con el porcentaje de migración en 0 (lo normal) esto es null y el aviso es exactamente el mismo para todos.
      const migrate = migrationFor(row, stored, serviceOf(row.endpoint), CURRENT_VAPID);
      if (migrate) offered++;
      const res = await sendWebPushToSubscription(
        { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth },
        migrate ? { ...payload, migrate } : payload,
        stored,
      );
      byKey[stored] = (byKey[stored] ?? 0) + 1;
      if (res.success && res.keyId && res.keyId !== stored) fixedKeys[res.keyId].push(row.id);
      const outcome = `${serviceOf(row.endpoint)}:${res.success ? "ok" : (res.statusCode ?? "error")}`;
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
      if (res.success) {
        sent++;
      } else {
        failed++;
        if (errorSamples.length < 3) errorSamples.push(`${outcome} ${String(res.error ?? "").slice(0, 120)}`);
        if (res.expired) {
          expiredIds.push(row.id);
        }
      }
    }
  };
  await Promise.allSettled(Array.from({ length: Math.min(MAX_CONCURRENT_SENDS, subs.length) }, worker));

  // Dar de baja las suscripciones caducadas (404/410). Antes se borraban todas en una sola consulta con las direcciones
  // completas: con miles de ellas la petición era demasiado grande, fallaba sin dejar rastro («0 dados de baja») y cada aviso
  // seguía gastando una cuarta parte de los envíos en direcciones muertas. Ahora va por id, en tandas.
  // Esta limpieza ocurre con los avisos ya enviados: si falla, se anota y nada más (un error aquí no debe hacer creer a quien
  // llama que el aviso no salió, porque lo repetiría a todos).
  let cleaned = 0;
  const CLEAN_BATCH = 150;
  try {
    for (let from = 0; from < expiredIds.length; from += CLEAN_BATCH * 4) {
      const batches = [0, 1, 2, 3]
        .map(k => expiredIds.slice(from + k * CLEAN_BATCH, from + (k + 1) * CLEAN_BATCH))
        .filter(batch => batch.length > 0);
      const results = await Promise.all(batches.map(batch => supabase.from("push_subscriptions").delete().in("id", batch)));
      results.forEach((result, k) => {
        if (result.error) console.error("[push] no se pudieron dar de baja suscripciones caducadas:", result.error.message);
        else cleaned += batches[k].length;
      });
    }

    if (columns.includes("vapid_key")) {
      for (const id of ["v1", "v2"] as const) {
        for (let from = 0; from < fixedKeys[id].length; from += CLEAN_BATCH) {
          const { error } = await supabase.from("push_subscriptions").update({ vapid_key: id }).in("id", fixedKeys[id].slice(from, from + CLEAN_BATCH));
          if (error) console.error("[push] no se pudo corregir la clave de suscripciones:", error.message);
        }
      }
    }
  } catch (error) {
    console.error("[push] la limpieza posterior al envío falló:", error);
  }

  const unsent = subs.length - next;
  if (unsent > 0) console.error(`[push] TIEMPO AGOTADO en ${payload.id ?? "?"}: ${unsent} de ${subs.length} dispositivos quedaron sin aviso`);

  console.log(`[push] ${payload.id ?? "?"} M${payload.magnitude ?? "?"}: ${sent}/${subs.length} aceptados, ${failed} rechazados, ${cleaned} dados de baja${unread ? `, ${unread} sin leer` : ""}${offered ? `, migración ofrecida a ${offered}` : ""}`, JSON.stringify(outcomes), "claves", JSON.stringify(byKey), errorSamples.length ? JSON.stringify(errorSamples) : "");
  return { total: subs.length, sent, failed, cleaned, unsent, unread, readFailed: false, outcomes };
}
