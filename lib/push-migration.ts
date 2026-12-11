// Migración de la clave VAPID (de v1 a la vigente) SIN que la persona abra la página, hecha por el service worker (public/sw.js) cuando el
// teléfono recibe un aviso. El servidor decide a quién se la ofrece: solo a suscripciones guardadas con una clave distinta de la vigente, de
// ciertos servicios de push, y solo a una porción (porcentaje) estable de ellas, para que no migren todas de golpe y se pueda parar.
//
// La oferta viaja DENTRO del propio aviso (campo `migrate` del payload, cifrado de punta a punta): no hace falta ninguna petición extra. Un
// service worker viejo ignora ese campo; uno nuevo, tras mostrar el aviso, cambia la suscripción a la clave indicada y se la registra al
// servidor con `oldEndpoint` (el servidor traspasa la magnitud mínima y borra la anterior: app/api/push/subscribe/route.ts).
//
// FRENO: con el porcentaje en 0 no se ofrece nada y el aviso es idéntico al de siempre. Se sube por tandas (5 → 25 → 50 → 100) mirando
// los registros («[push] migración por service worker» y la línea `claves` de los avisos). El valor sale de PUSH_MIGRATION_PERCENT si está
// definida (también sirve para parar sin tocar el código) y, si no, de DEFAULT_PERCENT.
export const DEFAULT_PERCENT = 0;

// Servicios de push incluidos. Solo «fcm» (Chrome, Edge y Samsung Internet en Android y escritorio). Se deja fuera a Apple (no se sabe si
// Safari permite crear una suscripción desde el service worker sin abrir la app) y, por ahora, a Mozilla y Windows (pocos dispositivos).
const MIGRATION_SERVICES = new Set(["fcm"]);

export function migrationPercent(): number {
  const raw = process.env.PUSH_MIGRATION_PERCENT;
  const value = raw === undefined || raw.trim() === "" ? DEFAULT_PERCENT : Number(raw);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

// Número fijo de 0 a 99 para cada suscripción (FNV-1a sobre su id): la misma suscripción cae siempre en la misma «tanda».
export function migrationBucket(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 100;
}

export type MigrationOffer = { key: string };

export function migrationFor(
  row: { id: string },
  storedKeyId: string,
  service: string,
  current: { id: string; publicKey: string } | null,
  percent: number = migrationPercent(),
): MigrationOffer | null {
  if (percent <= 0 || !current || storedKeyId === current.id || !MIGRATION_SERVICES.has(service)) return null;
  return migrationBucket(row.id) < percent ? { key: current.publicKey.replace(/=+$/, "") } : null;
}
