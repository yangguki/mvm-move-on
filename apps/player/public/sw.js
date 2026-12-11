const CACHE_NAME = "mvn-player-v2";
const scopePath = new URL(self.registration.scope).pathname;
const base = scopePath.endsWith("/") ? scopePath : `${scopePath}/`;
const SHELL_FILES = [base, `${base}index.html`];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.includes("/api/") || url.pathname.includes("/player/v1/")) {
    return;
  }
  const h = url.hostname;
  if (
    h === "www.youtube.com" ||
    h === "youtube.com" ||
    h === "www.youtube-nocookie.com" ||
    h === "youtube-nocookie.com" ||
    h === "img.youtube.com" ||
    h === "i.ytimg.com" ||
    h.endsWith(".googlevideo.com") ||
    h.endsWith(".ytimg.com")
  ) {
    return;
  }
  if (event.request.method !== "GET" || url.origin !== self.location.origin) {
    return;
  }
  // 기본 음원(/audio/*)은 <audio>가 Range(206) 요청을 보내므로 SW 캐시(put 불가)를 거치지 않고 브라우저에 맡긴다.
  if (url.pathname.includes("/audio/")) {
    return;
  }
  // 해시가 붙은 정적 번들(/assets/)은 내용이 바뀌면 파일명이 바뀌므로 캐시 우선.
  // 그 외(index.html 등 셸)는 네트워크 우선 + 오프라인 시에만 캐시 폴백:
  // 셸을 캐시 우선으로 두면 재배포 후 옛 index.html 이 삭제된 번들(404)을 참조해
  // 앱 JS가 안 떠서 "코드 발급 중... ------" 에서 멈춘다.
  if (url.pathname.includes("/assets/")) {
    event.respondWith(
      caches.match(event.request).then(
        (cached) =>
          cached ||
          fetch(event.request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
            }
            return res;
          })
      )
    );
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || Response.error()))
  );
});
