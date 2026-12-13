
const CACHE_NAME = "my-dividend-v7";

const APP_FILES = [
    "./",
    "./index.html",
    "./style.css",
    "./app.js",
    "./manifest.webmanifest"
];

/* ==================================================
   安裝
================================================== */

self.addEventListener("install", function(event) {
    self.skipWaiting();

    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(function(cache) {
                return cache.addAll(APP_FILES);
            })
    );
});

/* ==================================================
   啟用：刪除所有舊版本快取
================================================== */

self.addEventListener("activate", function(event) {
    event.waitUntil(
        caches.keys()
            .then(function(names) {
                return Promise.all(
                    names.map(function(name) {
                        if (name !== CACHE_NAME) {
                            return caches.delete(name);
                        }
                    })
                );
            })
            .then(function() {
                return self.clients.claim();
            })
    );
});

/* ==================================================
   網路請求
================================================== */

self.addEventListener("fetch", function(event) {
    if (event.request.method !== "GET") {
        return;
    }

    const url = new URL(event.request.url);

    /* =========================================
       dividends.json

       永遠優先讀最新資料
       不准被舊快取卡住
    ========================================= */

    if (
        url.pathname.endsWith("/data/dividends.json")
    ) {
        event.respondWith(
            fetch(
                event.request,
                {
                    cache: "no-store"
                }
            )
                .then(function(response) {
                    return response;
                })
                .catch(function() {
                    return caches.match(event.request);
                })
        );

        return;
    }

    /* =========================================
       其他 App 檔案：

       網路優先，斷網才用快取
    ========================================= */

    event.respondWith(
        fetch(event.request)
            .then(function(response) {
                const copy = response.clone();

                caches.open(CACHE_NAME)
                    .then(function(cache) {
                        cache.put(
                            event.request,
                            copy
                        );
                    });

                return response;
            })
            .catch(function() {
                return caches.match(event.request);
            })
    );
});

