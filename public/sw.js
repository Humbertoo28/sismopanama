const CACHE_NAME = "sismo-panama-v12";
const STATIC_ASSETS = [
  "/",
  "/favicon.svg?v=2",
  "/icon-192.png?v=2",
  "/icon-512.png?v=2",
  "/badge-96.png",
  "/leaflet.js",
  "/siren.wav",
  "/fonts/dm-sans-latin.woff2",
  "/fonts/space-grotesk-latin.woff2",
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // Hay un caché de otra versión solo si esto es una actualización (no la primera instalación).
      const upgraded = keys.some((key) => key !== CACHE_NAME);
      await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
      await self.clients.claim();
      if (upgraded) {
        // Una pestaña o ventana abierta antes de esta versión sigue ejecutando el código viejo (otra voz, otra lógica de
        // alertas) y alertaría por su cuenta, además de la nueva: se oyen dos alertas, a veces con voces distintas.
        // Se recargan para que todas usen la misma versión.
        const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        await Promise.all(open.map((client) => (client.navigate ? client.navigate(client.url).catch(() => {}) : null)));
      }
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  // Lo que no es de este dominio (mosaicos del mapa de Google/Esri) lo carga el navegador directamente:
  // si el service worker lo reenviara con fetch(), la CSP (connect-src 'self') lo bloquearía.
  if (url.origin !== self.location.origin) {
    return;
  }
  // Las peticiones a las APIs de sismos siempre van a la red sin caché
  if (url.pathname.startsWith("/api/")) {
    return;
  }
  if (event.request.method !== "GET") {
    return;
  }
  // El manifiesto (nombre e íconos de la app instalada) siempre se pide a la red: guardado en el caché, el teléfono
  // seguía viendo el nombre y los íconos de antes.
  if (url.pathname === "/manifest.json") {
    return;
  }
  // Para navegación HTML, usar Network-First: carga la versión más reciente si hay conexión,
  // y cae al caché solo si el usuario está offline.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return response;
        })
        .catch(() => caches.match(event.request).then((cached) => cached || caches.match("/"))),
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      return cached || fetch(event.request);
    }),
  );
});

// Al tocar la notificación solo se abre una página de este mismo sitio. La dirección viene dentro del push; si
// alguna vez trajera otra (por ejemplo, de un push falsificado), tocarla abriría un sitio ajeno desde la app.
function sameSitePath(raw) {
  try {
    const url = new URL(raw || "/", self.location.origin);
    return url.origin === self.location.origin ? url.pathname + url.search + url.hash : "/";
  } catch {
    return "/";
  }
}

// Receptor de Web Push (funciona incluso con la app cerrada / celular bloqueado)
self.addEventListener("push", (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { body: event.data.text() };
    }
  }

  const title = data.title || "🚨 Alerta Sísmica - Panamá";
  const options = {
    body: data.body || "Se ha registrado un evento sísmico reciente en Panamá.",
    icon: "/icon-192.png?v=2",
    // Android pinta la insignia de un solo color con su transparencia: tiene que ser una silueta PNG.
    badge: "/badge-96.png",
    vibrate: [400, 150, 400, 150, 400],
    tag: data.id ? `sismo-${data.id}` : "sismo-panama-alert",
    renotify: true,
    // Con sonido del sistema. Una notificación web no puede reproducir la sirena propia: eso solo lo hace la
    // página cuando está abierta.
    silent: false,
    requireInteraction: true,
    data: {
      url: sameSitePath(data.url),
      id: data.id,
      timestamp: data.time || Date.now(),
    },
    actions: [
      { action: "explore", title: "Ver Mapa" },
      { action: "close", title: "Cerrar" },
    ],
  };

  event.waitUntil(
    (async () => {
      // Un service worker no puede reproducir audio. Si la app está abierta (aunque sea en segundo plano) se le
      // avisa en el acto para que haga sonar la sirena y la voz, en vez de esperar a su próxima consulta.
      try {
        const isRealQuake =
          data.id &&
          !String(data.id).startsWith("anuncio-") &&
          !String(data.id).startsWith("test-") &&
          typeof data.magnitude === "number" &&
          data.magnitude > 0 &&
          data.magnitude < 9.5;
        if (isRealQuake) {
          const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
          for (const client of open) {
            client.postMessage({
              type: "quake-push",
              quake: { id: data.id, magnitude: data.magnitude, place: data.place, time: data.time, lat: data.lat, lng: data.lng, depth: data.depth },
            });
          }
        }
      } catch {
        // Sin ventanas abiertas no hay a quién avisar.
      }
      // Safari (iPhone) no implementa "renotify": si ya hay una notificación con la misma etiqueta, la nueva la
      // reemplaza EN SILENCIO, sin sonido ni vibración. Se cierra la anterior para que esta entre como nueva.
      try {
        const previous = await self.registration.getNotifications({ tag: options.tag });
        previous.forEach((notification) => notification.close());
      } catch {
        // Sin soporte para listarlas: se muestra igual.
      }
      await self.registration.showNotification(title, options);
      // Solo DESPUÉS de mostrar el aviso, y aislado: nunca puede retrasarlo ni impedirlo (migrateSubscription no lanza errores).
      await migrateSubscription(data.migrate);
    })(),
  );
});

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

// ---------- Migración de la clave VAPID sin abrir la página ----------
// El servidor (lib/push-migration.ts) puede incluir en un aviso `migrate: { key }` para una parte de las suscripciones hechas con la clave
// vieja. Aquí, ya mostrado el aviso, se cambia la suscripción a esa clave y se le dice al servidor (que traspasa la magnitud mínima y borra
// la anterior). Sin `migrate` no hace nada. Si algo falla, el teléfono se queda como estaba: nunca sin suscripción si se puede evitar.
const MIGRATION_LIMIT_MS = 20000;

function base64urlOf(buffer) {
  let binary = "";
  new Uint8Array(buffer).forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function migrateSubscription(migrate) {
  try {
    const target = migrate && typeof migrate.key === "string" ? migrate.key.replace(/=+$/, "") : "";
    // Una clave pública VAPID (P-256 sin comprimir) son 65 bytes: 87 caracteres en base64url. Cualquier otra cosa se ignora.
    if (!/^[A-Za-z0-9_-]{80,100}$/.test(target)) return;
    await Promise.race([moveToKey(target), new Promise((resolve) => setTimeout(resolve, MIGRATION_LIMIT_MS))]);
  } catch {
    // La migración nunca debe afectar al aviso, que ya se mostró; la página la reintenta al abrirse (syncPushSubscription).
  }
}

// Registra la suscripción en el servidor, con hasta 4 intentos (1 + 2 + 4 s de espera, dentro del límite de 20 s). Un 4xx (salvo 429) no se
// reintenta: repetirlo no lo arregla.
async function registerSubscription(sub, serverKey, oldEndpoint) {
  const json = sub.toJSON();
  const body = JSON.stringify({ endpoint: json.endpoint, keys: json.keys, serverKey, oldEndpoint, via: "sw-migration" });
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch("/api/push/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Push-Migration": "1" },
        body,
      });
      if (res.ok) return true;
      if (res.status < 500 && res.status !== 429) return false;
    } catch {
      // Sin red por un momento: se reintenta.
    }
    if (attempt < 4) await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** (attempt - 1))); // 1, 2 y 4 s
  }
  return false;
}

async function moveToKey(target) {
  const reg = self.registration;
  const old = await reg.pushManager.getSubscription();
  const oldKey = old && old.options && old.options.applicationServerKey;
  if (!old || !oldKey) return;
  const current = base64urlOf(oldKey);
  if (current === target) return; // ya usa la clave nueva
  const oldEndpoint = old.endpoint;
  // El navegador no deja crear una suscripción con otra clave mientras exista la anterior: hay que borrarla primero. Si no se pudo, no se toca nada.
  if (!(await old.unsubscribe())) return;
  let sub = null;
  let used = target;
  try {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(target) });
  } catch {
    // No se pudo con la clave nueva (¿este navegador no lo permite desde el service worker?): se vuelve a crear con la de antes, para no dejar
    // al teléfono sin avisos.
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: oldKey });
      used = current;
    } catch {
      return;
    }
  }
  await registerSubscription(sub, used, oldEndpoint);
}

// Android e iPhone renuevan de vez en cuando el "buzón" push del navegador. Si el servidor se queda con el
// anterior, el aviso se envía a un destino que ya no existe y el celular deja de recibir alertas sin que
// nadie lo note. Aquí se crea la suscripción nueva y se le dice al servidor, que traspasa el umbral.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const old = event.oldSubscription;
        let sub = event.newSubscription;
        if (!sub) {
          let key = old && old.options && old.options.applicationServerKey;
          if (!key) {
            const res = await fetch("/api/push/vapid-public-key");
            const { publicKey } = await res.json();
            key = urlBase64ToUint8Array(publicKey);
          }
          sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        }
        const json = sub.toJSON();
        // Con qué clave del servidor quedó la suscripción, para que el servidor firme con esa (ver lib/push-service.ts).
        const used = sub.options && sub.options.applicationServerKey;
        const serverKey = used
          ? btoa(String.fromCharCode(...new Uint8Array(used))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
          : undefined;
        await fetch("/api/push/subscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys, serverKey, oldEndpoint: old ? old.endpoint : undefined }),
        });
      } catch {
        // Sin red o sin permiso: la página lo reintenta al abrirse (syncPushSubscription).
      }
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action === "close") {
    return;
  }
  const urlToOpen = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url && "focus" in client) {
          if ("navigate" in client && urlToOpen !== "/") {
            client.navigate(urlToOpen);
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(urlToOpen);
      }
    }),
  );
});
