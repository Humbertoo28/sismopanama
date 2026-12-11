import { NextRequest, NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase";
import { CURRENT_VAPID, vapidKeyIdFor } from "@/lib/push-service";
import { endpointHost, isPushEndpoint, isPushKeys, keyBytes, parseMinMagnitude, readJsonObject } from "@/lib/push-validation";
import { isAllowedOrigin, isAutomatedBot } from "@/lib/bot-defense";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const INVALID = { error: "Suscripción Push inválida. Se requiere endpoint, p256dh y auth." };

export async function POST(req: NextRequest) {
  // Defensa anti-bot y validación de origen
  const userAgent = req.headers.get("user-agent");
  if (isAutomatedBot(userAgent) || !isAllowedOrigin(req)) {
    return NextResponse.json({ error: "Acceso no autorizado" }, { status: 403 });
  }

  // Rate limiting para prevenir saturación de la base de datos (15 suscripciones/min por IP).
  // Las migraciones de clave que hace el service worker al recibir un aviso (lib/push-migration.ts) llegan todas a la vez y desde las
  // redes de los operadores móviles, donde decenas de teléfonos comparten una IP: tienen su propio cupo, más amplio. Si una se rechazara,
  // ese teléfono quedaría sin registrar (ya cambió de suscripción) hasta que alguien abra la página.
  const clientIp = getClientIp(req);
  const swapping = req.headers.get("x-push-migration") === "1";
  const limit = swapping ? checkRateLimit(`sub-swap:${clientIp}`, 200, 60_000) : checkRateLimit(`sub:${clientIp}`, 15, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Demasiadas peticiones. Por favor intenta más tarde." },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  try {
    // endpoint: dirección del buzón push del navegador. oldEndpoint: la anterior cuando el navegador renovó la
    // suscripción; se traspasa su umbral y se borra.
    const body = await readJsonObject(req);
    const endpoint = body?.endpoint;
    const keys = body?.keys;
    const oldEndpoint = body?.oldEndpoint;

    if (!isPushEndpoint(endpoint) || !isPushKeys(keys) || (oldEndpoint !== undefined && !isPushEndpoint(oldEndpoint))) {
      // Queda constancia de qué se rechazó y por qué, sin guardar nada del dispositivo: solo el dominio, los tamaños de
      // las claves y el tipo de navegador. Así se ve si el filtro de seguridad deja fuera a algún servicio de push legítimo.
      const k = keys as { p256dh?: unknown; auth?: unknown } | null | undefined;
      console.warn("[push] suscripción rechazada", JSON.stringify({
        dominio: endpointHost(endpoint),
        direccionOk: isPushEndpoint(endpoint),
        clavesOk: isPushKeys(keys),
        bytesClaves: { p256dh: keyBytes(k?.p256dh), auth: keyBytes(k?.auth) },
        dominioAnterior: oldEndpoint === undefined ? null : endpointHost(oldEndpoint),
        navegador: (req.headers.get("user-agent") ?? "").slice(0, 90),
      }));
      return NextResponse.json(INVALID, { status: 400 });
    }

    // Con qué clave pública se creó la suscripción (la manda la app). Si es una clave que ya no se usa, la app tiene que
    // crear otra: se le avisa con «stale-key». Sin el dato (versiones viejas de la app), se asume la actual.
    const vapidKey = body?.serverKey === undefined ? CURRENT_VAPID?.id ?? "v1" : vapidKeyIdFor(body.serverKey);
    if (!vapidKey) {
      return NextResponse.json({ error: "La suscripción usa una clave que ya no es válida.", code: "stale-key" }, { status: 409 });
    }

    const supabase = getSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json(
        {
          error: "Supabase no está conectado todavía.",
          configured: false,
        },
        { status: 503 },
      );
    }

    // Una suscripción que llega del service worker tras recibir un aviso (migración de clave, ver lib/push-migration.ts): queda constancia
    // para contar cuántas se han migrado y a qué clave.
    if (body?.via === "sw-migration") console.log(`[push] migración por service worker: ahora ${vapidKey}${oldEndpoint ? ", reemplaza la anterior" : ""}`);

    let threshold = parseMinMagnitude(body?.minMagnitude);
    if (oldEndpoint && oldEndpoint !== endpoint) {
      if (!threshold) {
        const { data: previous } = await supabase
          .from("push_subscriptions")
          .select("min_magnitude")
          .eq("endpoint", oldEndpoint)
          .maybeSingle();
        threshold = Number(previous?.min_magnitude) || 0;
      }
      await supabase.from("push_subscriptions").delete().eq("endpoint", oldEndpoint);
    }

    const row = {
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      min_magnitude: threshold || 3.0,
      last_seen: new Date().toISOString(),
    };
    let { error } = await supabase.from("push_subscriptions").upsert({ ...row, vapid_key: vapidKey }, { onConflict: "endpoint" });
    if (error && /vapid_key/.test(error.message)) {
      // La columna vapid_key todavía no existe en la base (supabase/schema.sql): se guarda sin ella.
      ({ error } = await supabase.from("push_subscriptions").upsert(row, { onConflict: "endpoint" }));
    }

    if (error) {
      console.error("Error guardando suscripción en Supabase:", error);
      return NextResponse.json({ error: "No se pudo guardar la suscripción. Inténtalo de nuevo." }, { status: 500 });
    }

    return NextResponse.json({ success: true, message: "Suscripción registrada exitosamente" });
  } catch (err: unknown) {
    console.error("Error en /api/push/subscribe:", err);
    return NextResponse.json({ error: "No se pudo procesar la suscripción." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const endpoint = (await readJsonObject(req))?.endpoint;
    if (!isPushEndpoint(endpoint)) {
      return NextResponse.json({ error: "Endpoint requerido" }, { status: 400 });
    }

    const supabase = getSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json({ success: true });
    }

    await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
    return NextResponse.json({ success: true, message: "Suscripción eliminada" });
  } catch (err: unknown) {
    console.error("Error en DELETE /api/push/subscribe:", err);
    return NextResponse.json({ error: "No se pudo eliminar la suscripción." }, { status: 500 });
  }
}
