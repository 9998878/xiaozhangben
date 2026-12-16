/* 小账本 2.48.0 · Service Worker（导航强制回源，版本探针永远走网络） · 缓存名：小账本2-v2.48.0（英文缓存键 xzb2-v2.48.0） */
(function (global) {
  'use strict';

  var CACHE_LABEL = '小账本2-v2.48.0';

  var CACHE_NAME = 'xzb2-v2.48.0';

  var VERSION = CACHE_NAME.slice('xzb2-v'.length);

  var META_CACHE = 'xzb2-meta';

  var MISSING_KEY = '/precache-missing.json';

  var NAV_TIMEOUT_MS = 15000;

  var PRECACHE = [
    './',
    './manifest.webmanifest',
    './icons/icon-180.png',
    './icons/icon-192.png',
    './icons/icon-512.png',
    './splash/splash-1170x2532.png',
    './splash/splash-1284x2778.png',
    './splash/splash-1179x2556.png',
    './splash/splash-1290x2796.png',
    './splash/splash-1320x2868.png',
    './splash/splash-1206x2622.png',
    './splash/splash-1125x2436.png',
    './splash/splash-828x1792.png',
    './splash/splash-1242x2688.png',
    './splash/splash-1242x2208.png',
    './js/screens/home.js',
    './js/screens/add.js',
    './js/screens/ledger.js',
    './js/screens/stats.js',
    './js/screens/calendar.js',
    './js/screens/report.js',
    './js/screens/accounts.js',
    './js/screens/books.js',
    './js/screens/plan.js',
    './js/screens/settings.js',
    './js/screens/assistant.js',
    './js/modules/keypad.js',
    './js/modules/icon-picker.js',
    './js/modules/charts.js',
    './js/modules/nl.js',
    './js/modules/core-assistant.js',
    './js/modules/insight-qa.js',
    './js/modules/ai-insights.js',
    './js/modules/habit.js',
    './js/modules/bill-import.js',
    './js/modules/audit.js',
    './js/modules/inline-edit.js'
  ];

  function isHttpUrl(url) {
    return url.protocol === 'http:' || url.protocol === 'https:';
  }

  function isSameOriginHttp(request) {
    var url;
    try {
      url = new URL(request.url);
    } catch (error) {
      return false;
    }
    if (!isHttpUrl(url)) return false;
    if (url.origin !== global.location.origin) return false;
    return true;
  }

  function fetchWithTimeout(request, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error('NETWORK_TIMEOUT'));
      }, timeoutMs);
      fetch(request).then(function (response) {
        clearTimeout(timer);
        resolve(response);
      }, function (error) {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  function normalizeKey(request) {
    var url = new URL(request.url, global.location.href);

    url.searchParams.delete('r');
    return url.href;
  }

  function putInCache(key, response) {
    if (!response || !response.ok) return;
    var copy = response.clone();
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.put(key, copy);
    }).catch(function () {

    });
  }

  async function saveMissing(failed) {
    var meta = await caches.open(META_CACHE);
    if (!failed.length) {
      await meta.delete(MISSING_KEY);
      return;
    }
    var body = JSON.stringify({ v: CACHE_NAME, list: failed });
    await meta.put(MISSING_KEY, new Response(body, {
      headers: { 'content-type': 'application/json' }
    }));
  }

  async function addFresh(cache, url) {
    var request = new Request(url, { cache: 'reload' });
    var response = await fetch(request);
    if (!response || !response.ok) {
      throw new Error('E_PRECACHE_FAILED ' + url);
    }
    await cache.put(request, response);
  }

  function precacheKey(url) {
    if (url.indexOf('./js/') === 0) { return url + '?v=' + VERSION; }
    return url;
  }

  async function precache() {
    var cache = await caches.open(CACHE_NAME);
    var failed = [];
    for (var i = 0; i < PRECACHE.length; i += 1) {
      var key = precacheKey(PRECACHE[i]);
      try {
        await addFresh(cache, key);
      } catch (error) {
        failed.push(key);
      }
    }
    try {
      await saveMissing(failed);
    } catch (error) {

    }
  }

  function cleanupCaches() {
    return caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key === CACHE_NAME) return Promise.resolve(false);

        if (key === META_CACHE) return Promise.resolve(false);

        if (key.indexOf('xzb2-') !== 0) return Promise.resolve(false);
        return caches.delete(key);
      }));
    });
  }

  async function retryMissing() {
    var meta = await caches.open(META_CACHE);
    var hit = await meta.match(MISSING_KEY);
    if (!hit) return;
    var record = await hit.json();

    if (!record || record.v !== CACHE_NAME) {
      await meta.delete(MISSING_KEY);
      return;
    }
    var list = record && Array.isArray(record.list) ? record.list : [];
    if (!list.length) {
      await meta.delete(MISSING_KEY);
      return;
    }
    var cache = await caches.open(CACHE_NAME);
    var failed = [];
    for (var i = 0; i < list.length; i += 1) {
      try {
        await addFresh(cache, list[i]);
      } catch (error) {
        failed.push(list[i]);
      }
    }
    if (!failed.length) {
      await meta.delete(MISSING_KEY);
    }
  }

  function scheduleRetryMissing() {
    var run = function () {
      retryMissing().catch(function () {

      });
    };
    if (typeof global.requestIdleCallback === 'function') {
      global.requestIdleCallback(run);
    } else {
      setTimeout(run, 2000);
    }
  }

  function navigationKey() {
    return new URL('./', global.location.href).href;
  }

  function matchNavigation(key) {
    return caches.match(key).then(function (hit) {
      if (hit) return hit;
      return offlineResponse();
    });
  }

  function offlineResponse() {

    var html = '<!doctype html><meta charset="utf-8">' +
      '<title>小账本</title><body><p>离线缓存尚未就绪，请联网打开一次后再试。</p></body>';
    return new Response(html, {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    });
  }

  function freshNavigationRequest(request) {
    try {
      return new Request(request, { cache: 'no-cache' });
    } catch (error) {
      try {
        return new Request(request.url, { cache: 'no-cache', credentials: 'same-origin' });
      } catch (error2) {
        return request;
      }
    }
  }

  function networkFirst(request) {
    var key = navigationKey();
    var fresh = freshNavigationRequest(request);
    return fetchWithTimeout(fresh, NAV_TIMEOUT_MS).then(function (response) {
      putInCache(key, response);
      return response;
    }).catch(function () {
      return matchNavigation(key);
    });
  }

  function cacheFirst(request) {
    var key = normalizeKey(request);
    var reqVersion = new URL(key).searchParams.get('v');
    if (reqVersion && reqVersion !== VERSION) {
      return fetch(request);
    }
    return caches.match(key).then(function (hit) {
      if (hit) return hit;

      return caches.match(key, { ignoreSearch: true });
    }).then(function (hit) {
      if (hit) return hit;
      return fetch(request).then(function (response) {
        if (response && response.ok && response.type === 'basic') {
          putInCache(key, response);
        }
        return response;
      });
    });
  }

  global.addEventListener('install', function (event) {
    event.waitUntil(precache().then(function () {
      return global.skipWaiting();
    }));
  });

  global.addEventListener('activate', function (event) {
    event.waitUntil(cleanupCaches().then(function () {
      return global.clients.claim();
    }).then(function () {
      scheduleRetryMissing();
    }));
  });

  global.addEventListener('fetch', function (event) {
    var request = event.request;

    if (request.method !== 'GET') return;
    if (!isSameOriginHttp(request)) return;

    if (/\/version\.json(\?|$)/.test(request.url)) return;
    if (request.mode === 'navigate') {
      event.respondWith(networkFirst(request));
      return;
    }
    event.respondWith(cacheFirst(request));
  });
}(self));
