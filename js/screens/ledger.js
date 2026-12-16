/* 小账本 2.0 · js/screens/ledger.js · owner: 前端#2（T10 明细 / F31 照片角标·详情照片区·大图入口） */
(function (global) {
  'use strict';

  var XZB = (global.XZB = global.XZB || {});
  var registry = XZB.screens;
  if (!registry || typeof registry.register !== 'function') {
    if (global.console && global.console.warn) {
      global.console.warn('[小账本] ledger 屏：屏幕注册表未就绪，跳过注册');
    }
    return;
  }

  var Core = XZB.core || XZB.Core || {};
  var dates = Core.dates || null;
  var money = Core.money || null;
  var schema = Core.schema || null;
  var storeCore = Core.store || null;

  var PAGE_SIZE = 50;
  var MAX_AUTO_ROWS = 400;
  var SEARCH_DEBOUNCE = 120;
  var LONG_PRESS_MS = 520;
  var SWIPE_OPEN = -96;
  var SWIPE_SLOP = 8;
  var LOAD_AHEAD = 320;
  var TYPE_KEYS = ['all', 'expense', 'income', 'transfer'];
  var TYPE_LABEL = { all: '全部', expense: '支出', income: '收入', transfer: '转账' };
  var TITLE_MAX = 24;

  var PHOTO_MAX_FALLBACK = 999;
  function photoMaxPerTx() {
    var Core = XZB && XZB.Core ? XZB.Core : null;
    var limits = Core && Core.schema ? Core.schema.LIMITS : null;
    var value = limits ? limits.txPhotos : null;
    return Number.isInteger(value) && value > 0 ? value : PHOTO_MAX_FALLBACK;
  }
  var PHOTO_ID_MAX = 64;
  var ICON_ALIAS = {
    game: 'fun',
    housing: 'house',
    utilities: 'bolt',
    dining: 'food',
    entertainment: 'fun',
    education: 'book',
    medical: 'health',
    comm: 'phone'
  };

  function uiApi() { return XZB.ui || XZB.UI || {}; }
  function domApi() { return uiApi().dom || null; }
  function iconsApi() { return uiApi().icons || null; }
  function toastApi() { return uiApi().toast || null; }
  function sheetApi() { return uiApi().sheet || null; }
  function appApi() { return XZB.app || XZB.App || null; }

  function photosApi() {
    var app = appApi();
    var photos = app && app.photos ? app.photos : null;
    if (!photos || typeof photos.get !== 'function') { return null; }
    return photos;
  }

  function blobUrlApi() {
    var ui = uiApi();
    return ui.bloburl || ui.blobUrl || null;
  }

  function photoViewerApi() {
    var ui = uiApi();
    return ui.photoViewer || ui.photo_viewer || null;
  }

  function messageOf(code, fallback) {
    var table = storeCore && storeCore.MESSAGES ? storeCore.MESSAGES : null;
    if (table && code && table[code]) { return table[code]; }
    if (fallback) { return String(fallback); }
    return '操作失败，请重试';
  }

  function appendAll(node, kids) {
    if (kids === undefined || kids === null || kids === false) { return node; }
    if (Array.isArray(kids)) {
      for (var i = 0; i < kids.length; i += 1) { appendAll(node, kids[i]); }
      return node;
    }
    if (kids && typeof kids.nodeType === 'number') {
      node.appendChild(kids);
      return node;
    }
    node.appendChild(document.createTextNode(String(kids)));
    return node;
  }

  function el(tag, attrs, kids) {
    var d = domApi();
    if (d && typeof d.el === 'function') { return d.el(tag, attrs, kids); }

    var node = document.createElement(String(tag || 'div'));
    var options = attrs && typeof attrs === 'object' ? attrs : {};
    var className = options.className || options['class'];
    if (className) { node.className = String(className); }
    Object.keys(options).forEach(function (key) {
      if (key === 'className' || key === 'class' || key === 'text' || key === 'children') { return; }
      if (key === 'aria' && options.aria && typeof options.aria === 'object') {
        Object.keys(options.aria).forEach(function (name) {
          var value = options.aria[name];
          if (value === undefined || value === null || value === false) { return; }
          node.setAttribute('aria-' + name, value === true ? 'true' : String(value));
        });
        return;
      }
      if (key === 'dataset' && options.dataset && typeof options.dataset === 'object') {
        Object.keys(options.dataset).forEach(function (name) {
          var value = options.dataset[name];
          if (value === undefined || value === null) { return; }
          node.setAttribute('data-' + name, String(value));
        });
        return;
      }
      var value = options[key];
      if (value === undefined || value === null || value === false) { return; }
      node.setAttribute(key, value === true ? '' : String(value));
    });
    if (options.text !== undefined && options.text !== null) {
      node.textContent = String(options.text);
    }
    appendAll(node, kids !== undefined && kids !== null ? kids : options.children);
    return node;
  }

  function frag(kids) {
    var d = domApi();
    if (d && typeof d.frag === 'function') { return d.frag(kids); }
    var fragment = document.createDocumentFragment();
    appendAll(fragment, kids);
    return fragment;
  }

  function clearNode(node) {
    if (!node) { return; }
    var d = domApi();
    if (d && typeof d.clear === 'function') { d.clear(node); return; }
    while (node.firstChild) { node.removeChild(node.firstChild); }
  }

  function svgFromMarkup(markup) {
    var text = String(markup || '');
    if (!text) { return null; }
    if (text.indexOf('xmlns=') < 0) {
      text = text.replace(/<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    var DP = global.DOMParser;
    if (!DP || !document.importNode) { return null; }
    try {
      var doc = new DP().parseFromString(text, 'image/svg+xml');
      var root = doc && doc.documentElement;
      if (!root || String(root.nodeName).toLowerCase() !== 'svg') { return null; }
      if (!root.namespaceURI) { return null; }
      return document.importNode(root, true);
    } catch (error) {
      return null;
    }
  }

  function iconNode(name, size) {
    var icons = iconsApi();
    var key = ICON_ALIAS[name] || name || 'ellipsis';
    var px = Number(size) || 20;
    if (icons && typeof icons.icon === 'function') {
      var built = svgFromMarkup(icons.icon(key, { size: px }));
      if (built) { return built; }
    }
    if (icons && typeof icons.node === 'function') {
      var node = icons.node(key, { size: px });
      if (node) { return node; }
    }
    return el('span', { className: 's-ledger-glyph', text: String(name || '·').slice(0, 1) });
  }

  function toast(message, options) {
    var t = toastApi();
    if (t && typeof t.show === 'function') { t.show(String(message), options || {}); }
  }

  function assign(target) {
    for (var i = 1; i < arguments.length; i += 1) {
      var source = arguments[i];
      if (!source) { continue; }
      var keys = Object.keys(source);
      for (var k = 0; k < keys.length; k += 1) { target[keys[k]] = source[keys[k]]; }
    }
    return target;
  }

  function kitApi() {
    return global.XZB && XZB.ui && XZB.ui.kit ? XZB.ui.kit : null;
  }

  function photoIdList(tx) {
    var kit = kitApi();
    if (kit && typeof kit.photoIdList === 'function') {
      try { return kit.photoIdList(tx); } catch (error) {  }
    }
    var raw = tx && tx.photoIds;
    if (!Array.isArray(raw) || !raw.length) { return []; }
    var max = photoMaxPerTx();
    var out = [];
    for (var i = 0; i < raw.length && out.length < max; i += 1) {
      var id = raw[i];
      if (typeof id !== 'string') { continue; }
      id = id.trim();
      if (!id || id.length > PHOTO_ID_MAX) { continue; }
      if (out.indexOf(id) < 0) { out.push(id); }
    }
    return out;
  }

  function badgePlan(tx) {
    var kit = kitApi();
    if (kit && typeof kit.badgePlan === 'function') {
      try {
        var plan = kit.badgePlan(tx);
        if (plan) { return plan; }
        return null;
      } catch (error) {  }
    }
    var count = photoIdList(tx).length;
    if (!count) { return null; }
    return { count: count, showCount: count > 1, text: count > 99 ? '99+' : String(count), label: '含 ' + count + ' 张照片' };
  }

  function photoSlots(ids, records) {

    var pack = ids && !Array.isArray(ids) && typeof ids === 'object' ? ids : null;
    var list = pack ? (Array.isArray(pack.ids) ? pack.ids : []) : (Array.isArray(ids) ? ids : []);
    var recs = pack ? pack.records : records;
    var kit = kitApi();
    if (kit && typeof kit.photoSlots === 'function') {
      try { return kit.photoSlots(list, recs); } catch (error) {  }
    }
    var out = [];
    var max = photoMaxPerTx();
    for (var i = 0; i < list.length && i < max; i += 1) {
      var rec = recs && recs[i];
      if (!rec || typeof rec !== 'object') { out.push(null); continue; }
      var thumb = rec.thumb && typeof rec.thumb === 'object' ? rec.thumb : null;
      var full = rec.blob && typeof rec.blob === 'object' ? rec.blob : null;
      var blob = thumb || full;
      if (!blob) { out.push(null); continue; }
      out.push({
        id: String(list[i]),
        blob: blob,
        thumb: thumb,
        full: full || thumb,
        compressed: rec.compressed !== false,
        bytes: typeof rec.bytes === 'number' ? rec.bytes : undefined,
        index: i
      });
    }
    return out;
  }

  function readableSlots(slots) {
    var out = [];
    if (!Array.isArray(slots)) { return out; }
    for (var i = 0; i < slots.length; i += 1) {
      if (slots[i]) { out.push(slots[i]); }
    }
    return out;
  }

  function ownsUrl(hadBefore, url) {
    return hadBefore !== true && !!url;
  }

  var photoKeys = [];
  var photoDetailOpen = false;
  var photoViewerOpen = false;

  function notePhotoKey(key) {
    if (key && photoKeys.indexOf(key) < 0) { photoKeys.push(key); }
  }

  function photoKeyOf(photoId, variant) {
    var id = photoId === undefined || photoId === null ? '' : String(photoId);
    if (!id) { return ''; }
    var bloburl = blobUrlApi();
    if (bloburl && typeof bloburl.key === 'function') {
      try {
        var made = bloburl.key(id, variant);
        return made ? String(made) : '';
      } catch (error) { return ''; }
    }
    return '';
  }

  function thumbKeyOf(photoId) {
    var bloburl = blobUrlApi();
    if (bloburl && typeof bloburl.thumbKey === 'function') {
      try {
        var key = bloburl.thumbKey(photoId);
        return key ? String(key) : '';
      } catch (error) {  }
    }
    return photoKeyOf(photoId, 'thumb');
  }

  function fullKeyOf(photoId) {
    var bloburl = blobUrlApi();
    if (bloburl && typeof bloburl.fullKey === 'function') {
      try {
        var key = bloburl.fullKey(photoId);
        return key ? String(key) : '';
      } catch (error) {  }
    }
    return photoKeyOf(photoId, 'full');
  }

  function livePhotoKeySet() {
    var set = Object.create(null);
    var doc = global.document;
    if (!doc || typeof doc.querySelectorAll !== 'function') { return set; }
    var nodes = doc.querySelectorAll('[data-photo-key]');
    for (var i = 0; i < nodes.length; i += 1) {
      var key = nodes[i] && typeof nodes[i].getAttribute === 'function'
        ? nodes[i].getAttribute('data-photo-key')
        : '';
      if (key) { set[key] = true; }
    }
    return set;
  }

  function flushPhotoUrls() {
    if (!photoKeys.length) { return 0; }
    if (photoDetailOpen || photoViewerOpen) { return 0; }
    var live = livePhotoKeySet();
    var bloburl = blobUrlApi();
    var kept = [];
    var released = 0;
    for (var i = 0; i < photoKeys.length; i += 1) {
      var key = photoKeys[i];
      if (live[key]) { kept.push(key); continue; }
      if (bloburl && typeof bloburl.release === 'function') {
        try { bloburl.release(key); } catch (error) {  }
      }
      released += 1;
    }
    photoKeys = kept;
    return released;
  }

  function photoUrlOf(key, blob) {
    var bloburl = blobUrlApi();
    if (!bloburl || typeof bloburl.urlOf !== 'function' || !key) { return ''; }
    if (!/(:thumb|:full)$/.test(String(key))) { return ''; }
    var hadBefore = typeof bloburl.has === 'function' ? bloburl.has(key) === true : false;
    var url = '';
    try {
      url = bloburl.urlOf(String(key), blob);
    } catch (error) { url = ''; }
    url = url ? String(url) : '';
    if (ownsUrl(hadBefore, url)) { notePhotoKey(String(key)); }
    return url;
  }

  function photoErrorText() {
    return messageOf('E_PHOTO_NOT_FOUND', '照片不存在或已被清理');
  }

  function removePhotoFromTx(st, tx, photoId) {
    var photos = photosApi();
    if (!photos || typeof photos.removeWithUndo !== 'function') { return; }
    try {
      photos.removeWithUndo({ txId: tx && tx.id, ids: [String(photoId || '')] });
    } catch (error) {  }
  }

  function openViewerFor(st, tx, ids, index) {

    var max = photoMaxPerTx();
    var list = Array.isArray(ids) && ids.length ? ids.slice(0, max) : photoIdList(tx);
    var viewer = photoViewerApi();
    var photos = photosApi();
    if (!viewer || typeof viewer.open !== 'function' || !photos || !list.length) {
      toast(photoErrorText(), { type: 'danger' });
      return;
    }
    photos.get(list).then(function (result) {
      if (st && st.dead) { return; }
      var records = result && Array.isArray(result.records) ? result.records : [];
      var slots = photoSlots(list, records);
      var items = [];
      for (var i = 0; i < slots.length; i += 1) {

        if (!slots[i]) { continue; }

        var big = slots[i].full || slots[i].blob;
        if (!big) { continue; }
        items.push({ id: slots[i].id, blob: big, compressed: slots[i].compressed, bytes: slots[i].bytes });
      }
      if (!items.length) {
        toast(photoErrorText(), { type: 'danger' });
        return;
      }

      var wantedIndex = Math.max(0, Number(index) || 0);
      var wantedId = list[wantedIndex] !== undefined ? String(list[wantedIndex]) : '';
      var start = 0;
      if (wantedId) {
        for (var s = 0; s < items.length; s += 1) {
          if (String(items[s].id) === wantedId) { start = s; break; }
        }
      }
      if (start < 0 || start >= items.length) { start = 0; }
      photoViewerOpen = true;
      try {
        viewer.open({
          items: items,
          index: start,
          source: 'ledger',
          onDelete: function (photoId) { removePhotoFromTx(st, tx, photoId); },
          onClose: function () { photoViewerOpen = false; flushPhotoUrls(); }
        });
      } catch (error) {
        photoViewerOpen = false;
        toast(photoErrorText(), { type: 'danger' });
      }
    }, function () {
      if (st && st.dead) { return; }
      toast(photoErrorText(), { type: 'danger' });
    });
  }

  function buildDetailPhoto(st, tx, ids, slot, index, total) {
    var variant = slot.thumb ? 'thumb' : 'full';
    var key = variant === 'thumb' ? thumbKeyOf(slot.id) : fullKeyOf(slot.id);
    var url = key ? photoUrlOf(key, slot.blob) : '';
    var btn = el('button', {
      className: 's-ledger-detail__photo',
      type: 'button',
      'aria-label': '查看照片 ' + (index + 1) + '，共 ' + total + ' 张'
    });
    if (key) { btn.setAttribute('data-photo-key', key); }
    if (key) { btn.setAttribute('data-photo-id', String(slot.id)); }
    if (url) {

      var img = el('img', { alt: '', src: url, draggable: 'false' });

      img.decoding = 'async';
      img.addEventListener('error', function () {

        if (img.parentNode === btn) { btn.removeChild(img); }
        btn.setAttribute('data-photo-error', '1');
        btn.setAttribute('aria-label', '照片不可用');
      });
      btn.appendChild(img);
    } else {
      btn.setAttribute('data-photo-error', '1');
      btn.setAttribute('aria-label', '照片不可用');
    }
    btn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      openViewerFor(st, tx, ids, index);
    });
    return btn;
  }

  function attachDetailPhotos(st, tx, list, body) {
    var ids = photoIdList(tx);

    var row = el('div', { className: 's-ledger-detail__row s-ledger-detail__row--photos' });
    row.appendChild(el('span', { className: 's-ledger-detail__key', text: '照片' }));
    var val = el('span', { className: 's-ledger-detail__val' });
    val.setAttribute('aria-live', 'polite');
    var retryBtn = el('button', {
      className: 's-ledger-detail__retry c-btn c-btn--text',
      type: 'button',
      text: '重试',
      'aria-label': '重试读取照片'
    });
    retryBtn.hidden = true;
    row.appendChild(val);
    row.appendChild(retryBtn);
    list.appendChild(row);

    if (!ids.length) {

      val.textContent = '未添加';
      retryBtn.hidden = true;
      return null;
    }

    var grid = el('div', { className: 's-ledger-detail__photos' });
    body.appendChild(grid);

    var photos = photosApi();
    var seq = 0;
    var busy = false;

    function fail() {
      retryBtn.hidden = false;
      clearNode(grid);
      grid.setAttribute('aria-busy', 'false');
      val.textContent = '照片加载失败';
    }

    function applyResult(result, mine) {
      if (!st || st.dead || mine !== seq) { return; }
      var records = result && Array.isArray(result.records) ? result.records : null;
      if (!result || result.ok !== true || !records || records.length !== ids.length) {
        fail();
        return;
      }
      var slots = photoSlots(ids, records);
      if (!slots || slots.length !== ids.length) { fail(); return; }
      var readable = readableSlots(slots);
      if (!readable.length) { fail(); return; }
      clearNode(grid);
      grid.setAttribute('aria-busy', 'false');
      retryBtn.hidden = true;
      var originals = 0;
      var readableIds = [];
      for (var i = 0; i < readable.length; i += 1) {
        readableIds.push(readable[i].id);
        if (readable[i].compressed === false) { originals += 1; }
      }
      for (var j = 0; j < readable.length; j += 1) {
        grid.appendChild(buildDetailPhoto(st, tx, readableIds, readable[j], j, readable.length));
      }
      var missing = ids.length - readable.length;
      val.textContent = ids.length + ' 张'
        + (missing > 0 ? '，缺失 ' + missing + ' 张' : '')
        + (originals > 0 ? '（含 ' + originals + ' 张原件）' : '');
    }

    function load() {
      if (!st || st.dead) { return; }
      if (!photos || typeof photos.get !== 'function') { fail(); return; }
      busy = true;
      seq += 1;
      var mine = seq;
      retryBtn.hidden = true;
      clearNode(grid);
      grid.setAttribute('aria-busy', 'true');
      val.textContent = '照片加载中';
      var skeletonCount = Math.min(ids.length, 3);
      for (var i = 0; i < skeletonCount; i += 1) {
        var skel = el('span', { className: 's-ledger-detail__photo-skel c-skeleton' });
        skel.setAttribute('aria-hidden', 'true');
        grid.appendChild(skel);
      }
      var pending;
      try { pending = photos.get(ids.slice()); } catch (error) { pending = null; }
      Promise.resolve(pending).then(function (result) {
        busy = false;
        applyResult(result, mine);
      }, function () {
        busy = false;
        if (!st || st.dead || mine !== seq) { return; }
        fail();
      });
    }

    retryBtn.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();

      load();
    });

    load();
    return { row: row, grid: grid, val: val, ids: ids, retry: retryBtn };
  }

  function today() {
    if (dates && typeof dates.todayStr === 'function') { return dates.todayStr(); }
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function monthOf(dayStr) {
    var text = String(dayStr || '');
    return text.length >= 7 ? text.slice(0, 7) : today().slice(0, 7);
  }

  function isValidMonth(text) {
    if (dates && typeof dates.isValidMonthStr === 'function') { return dates.isValidMonthStr(text); }
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(text || ''));
  }

  function monthLabel(month) {
    var parts = String(month || '').split('-');
    if (parts.length !== 2) { return String(month || ''); }
    return parts[0] + '年' + Number(parts[1]) + '月';
  }

  function dayLabel(dayStr) {
    var human = dates && typeof dates.formatHuman === 'function'
      ? dates.formatHuman(dayStr)
      : String(dayStr || '');
    var week = dates && typeof dates.weekdayCN === 'function' ? dates.weekdayCN(dayStr) : '';
    if (!human) { human = String(dayStr || ''); }
    return week ? human + ' ' + week : human;
  }

  function centsText(cents, withSymbol) {
    var n = Math.round(Number(cents) || 0);
    var neg = n < 0 ? '-' : '';
    n = Math.abs(n);
    var yuan = Math.floor(n / 100);
    var frac = n % 100;
    return neg + (withSymbol ? '¥' : '') + String(yuan) + '.' +
      (frac < 10 ? '0' : '') + String(frac);
  }

  function fmt(cents, options) {
    if (money && typeof money.formatCents === 'function') { return money.formatCents(cents, options); }
    return centsText(cents, true);
  }

  function parseYuan(text) {
    var raw = String(text === null || text === undefined ? '' : text).trim();
    if (!raw) { return null; }
    raw = raw.replace(/\u00a5/g, '').replace(/,/g, '').trim();
    if (!raw) { return null; }
    if (money && typeof money.parseToCents === 'function') {
      var result = money.parseToCents(raw, { allowNegative: false });
      if (result && result.ok) { return result.cents; }
      return null;
    }
    var num = Number(raw);
    return isFinite(num) ? Math.round(num * 100) : null;
  }

  function readDb(ctx) {
    if (ctx && ctx.db) { return ctx.db; }
    var app = appApi();
    if (app && typeof app.db === 'function') {
      try {
        var result = app.db();
        if (result) { return result; }
      } catch (error) {  }
    }
    if (app && app.state && app.state.db) { return app.state.db; }
    return {};
  }

  function rows(db, key) {
    var value = db ? db[key] : null;
    return Array.isArray(value) ? value : [];
  }

  function indexById(list) {
    var map = {};
    for (var i = 0; i < list.length; i += 1) {
      var item = list[i];
      if (item && item.id) { map[item.id] = item; }
    }
    return map;
  }

  function activeBookId(db) {
    var app = appApi();
    var id = '';
    if (app && app.state && app.state.ui && app.state.ui.activeBookId) {
      id = String(app.state.ui.activeBookId);
    }
    if (!id) {
      var settings = db && db.settings ? db.settings : null;
      if (settings && settings.activeBookId) { id = String(settings.activeBookId); }
      else if (settings && settings.currentBookId) { id = String(settings.currentBookId); }
    }
    if (id) { return id; }
    var books = rows(db, 'books');
    for (var i = 0; i < books.length; i += 1) {
      if (books[i] && books[i].archived !== true && !books[i].deleted) { return String(books[i].id); }
    }
    return books.length && books[0] && books[0].id ? String(books[0].id) : '';
  }

  function bookNameOf(db, bookId) {
    var books = rows(db, 'books');
    for (var i = 0; i < books.length; i += 1) {
      if (books[i] && books[i].id === bookId) { return String(books[i].name || '当前账本'); }
    }
    return '当前账本';
  }

  function compareTx(a, b) {
    if (a.date !== b.date) { return a.date < b.date ? 1 : -1; }
    var at = String(a.time || '');
    var bt = String(b.time || '');
    if (at !== bt) { return at < bt ? 1 : -1; }
    var ac = String(a.createdAt || '');
    var bc = String(b.createdAt || '');
    if (ac !== bc) { return ac < bc ? 1 : -1; }
    return 0;
  }

  function collectAll(db, bookId) {
    var source = rows(db, 'transactions');
    var out = [];
    for (var i = 0; i < source.length; i += 1) {
      var tx = source[i];
      if (!tx || tx.deleted === true) { continue; }
      if (bookId && tx.bookId && tx.bookId !== bookId) { continue; }
      out.push(tx);
    }
    out.sort(compareTx);
    return out;
  }

  function categoryName(tx, maps) {
    if (!tx) { return '未分类'; }
    if (tx.type === 'transfer') { return '转账'; }
    var cat = maps.categories[tx.categoryId];
    return cat && cat.name ? String(cat.name) : '未分类';
  }

  function accountName(account) {
    return account && account.name ? String(account.name) : '账户';
  }

  function searchText(tx, maps) {
    var cents = Math.abs(Number(tx.amountCents) || 0);
    var catName = categoryName(tx, maps);
    var from = accountName(maps.accounts[tx.accountId]);
    var to = tx.toAccountId ? accountName(maps.accounts[tx.toAccountId]) : '';
    var parts = [
      catName,
      String(tx.note || ''),

      Array.isArray(tx.tags) ? tx.tags.join(' ') : '',
      from,
      to,
      fmt(cents),
      centsText(cents, false),
      String(cents),
      String(tx.date || '')
    ];
    return parts.join(' ').toLowerCase().replace(/\s+/g, ' ');
  }

  function matchQuery(tx, query, maps) {
    if (!query) { return true; }
    var needle = String(query).toLowerCase().replace(/\s+/g, ' ').trim();
    if (!needle) { return true; }
    var hay = searchText(tx, maps);
    if (hay.indexOf(needle) >= 0) { return true; }
    var bare = needle.replace(/^\u00a5/, '');
    return bare !== needle && hay.indexOf(bare) >= 0;
  }

  var SEARCH_SCOPE_CAP = 200;

  function applyFilters(st) {
    var out = [];
    var list = st.all;

    var allTime = st.scopeAll === true && !!String(st.query || '').trim();
    for (var i = 0; i < list.length; i += 1) {
      var tx = list[i];
      if (!allTime && st.month && String(tx.date || '').slice(0, 7) !== st.month) { continue; }
      if (st.type !== 'all' && tx.type !== st.type) { continue; }
      if (st.categoryIds.length && st.categoryIds.indexOf(tx.categoryId) < 0) { continue; }
      if (st.reimburseOnly && tx.reimburse !== 'pending') { continue; }
      if (st.day && tx.date !== st.day) { continue; }
      var cents = Math.abs(Number(tx.amountCents) || 0);
      if (st.minCents !== null && cents < st.minCents) { continue; }
      if (st.maxCents !== null && cents > st.maxCents) { continue; }
      if (!matchQuery(tx, st.query, st.maps)) { continue; }
      out.push(tx);
      if (allTime && out.length >= SEARCH_SCOPE_CAP) { break; }
    }
    return out;
  }

  function totalsOf(list) {
    var expense = 0;
    var income = 0;
    var transfer = 0;
    for (var i = 0; i < list.length; i += 1) {
      var tx = list[i];
      var cents = Math.abs(Number(tx.amountCents) || 0);
      if (tx.type === 'income') { income += cents; }
      else if (tx.type === 'transfer') { transfer += cents; }
      else { expense += cents; }
    }
    return {
      expense: expense,
      income: income,
      transfer: transfer,
      net: income - expense,
      count: list.length
    };
  }

  function dayTotalsOf(list) {
    var map = {};
    for (var i = 0; i < list.length; i += 1) {
      var tx = list[i];
      var date = String(tx.date || '');
      if (!map[date]) { map[date] = { expense: 0, income: 0, transfer: 0, count: 0 }; }
      var cents = Math.abs(Number(tx.amountCents) || 0);
      if (tx.type === 'income') { map[date].income += cents; }
      else if (tx.type === 'transfer') { map[date].transfer += cents; }
      else { map[date].expense += cents; }
      map[date].count += 1;
    }
    return map;
  }

  function hasFilters(st) {
    return st.reimburseOnly === true || !!st.day || st.type !== 'all' ||
      st.categoryIds.length > 0 ||
      st.minCents !== null ||
      st.maxCents !== null ||
      !!st.query;
  }

  function filterCount(st) {
    var count = 0;
    if (st.reimburseOnly) { count += 1; }
    if (st.day) { count += 1; }
    if (st.type !== 'all') { count += 1; }
    if (st.categoryIds.length) { count += 1; }
    if (st.minCents !== null || st.maxCents !== null) { count += 1; }
    return count;
  }

  var persisted = null;
  var live = null;
  var cleanups = [];

  var URL_KEYS = ['detail', 'month', 'flag', 'date', 'ca', 'scope'];
  var EMBED_CLASS = 's-ledger--embedded';
  var EMBED_ATTR = 'data-ledger-embed';

  var lastState = null;
  var lastUrlKey = '';

  function runCleanups() {
    while (cleanups.length) {
      var fn = cleanups.pop();
      try { fn(); } catch (error) {  }
    }
  }

  function normalizeOptions(options) {
    var source = options && typeof options === 'object' ? options : {};
    return {
      embedded: source.embedded === true,
      baseHash: typeof source.baseHash === 'string' && source.baseHash ? source.baseHash : null,
      stickyTop: typeof source.stickyTop === 'number' && isFinite(source.stickyTop) ? source.stickyTop : null,
      onMonthChange: typeof source.onMonthChange === 'function' ? source.onMonthChange : null,
      onBudgetStatus: typeof source.onBudgetStatus === 'function' ? source.onBudgetStatus : null
    };
  }

  function mountRoot(root, options) {
    if (!root || !root.classList) { return; }
    root.classList.add('s-ledger');
    if (options && options.embedded === true) {
      root.classList.add(EMBED_CLASS);
      if (typeof root.setAttribute === 'function') { root.setAttribute(EMBED_ATTR, '1'); }
      return;
    }
    root.classList.remove(EMBED_CLASS);
    if (typeof root.removeAttribute === 'function') { root.removeAttribute(EMBED_ATTR); }
  }

  function readUrlParams(ctx) {
    var query = ctx && ctx.query && typeof ctx.query === 'object' ? ctx.query : {};
    var params = ctx && ctx.params && typeof ctx.params === 'object' ? ctx.params : {};
    var raw = {};
    URL_KEYS.forEach(function (key) {
      var value = query[key];
      if (value === undefined || value === null) { value = params[key]; }
      raw[key] = value === undefined || value === null ? '' : String(value);
    });
    return raw;
  }

  function urlKeyOf(raw) {
    return URL_KEYS.map(function (key) {
      return String(raw && raw[key] !== undefined && raw[key] !== null ? raw[key] : '');
    }).join('\u0001');
  }

  function urlMonthOf(text) {
    var value = String(text || '');
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) { return value.slice(0, 7); }
    return isValidMonth(value) ? value : '';
  }

  function sameIdList(a, b) {
    if (!a || !b || a.length !== b.length) { return false; }
    for (var i = 0; i < a.length; i += 1) {
      if (String(a[i]) !== String(b[i])) { return false; }
    }
    return true;
  }

  function stateFromSaved(saved, defaults) {
    var src = saved && typeof saved === 'object' ? saved : {};
    return {
      month: isValidMonth(src.month) ? src.month : defaults.month,
      query: String(src.query || ''),
      type: TYPE_KEYS.indexOf(src.type) >= 0 ? src.type : 'all',
      categoryIds: Array.isArray(src.categoryIds) ? src.categoryIds.slice(0) : [],
      minCents: typeof src.minCents === 'number' ? src.minCents : null,
      maxCents: typeof src.maxCents === 'number' ? src.maxCents : null,
      reimburseOnly: src.reimburseOnly === true,
      day: typeof src.day === 'string' ? src.day : '',
      scopeAll: src.scopeAll === true
    };
  }

  function scopeAllAtSeed(seed, reuse, urlScopeAll) {
    if (reuse) { return seed.scopeAll === true; }
    return seed.scopeAll === true || urlScopeAll === true;
  }

  function savePersisted(st) {
    var prev = persisted && persisted.bookId === st.bookId ? persisted : null;
    var derived = st.urlDerived || {};
    var month = st.month;
    var categoryIds = st.categoryIds.slice(0);
    var reimburseOnly = st.reimburseOnly === true;

    if (derived.month && derived.month === st.month) {
      month = prev && isValidMonth(prev.month) ? prev.month : monthOf(today());
    }
    if (derived.categoryIds && sameIdList(derived.categoryIds, st.categoryIds)) {
      categoryIds = prev && Array.isArray(prev.categoryIds) ? prev.categoryIds.slice(0) : [];
    }
    if (derived.reimburseOnly === true && reimburseOnly === true) {
      reimburseOnly = prev ? prev.reimburseOnly === true : false;
    }
    var scopeAll = st.scopeAll === true;

    if (derived.scopeAll === true && scopeAll === true) {
      scopeAll = prev ? prev.scopeAll === true : false;
    }
    persisted = {
      bookId: st.bookId,
      month: month,
      query: st.query,
      type: st.type,
      categoryIds: categoryIds,
      minCents: st.minCents,
      maxCents: st.maxCents,
      reimburseOnly: reimburseOnly,
      scopeAll: scopeAll
    };
  }

  function rememberState(st) {
    lastState = {
      bookId: st.bookId,
      month: st.month,
      query: st.query,
      type: st.type,
      categoryIds: st.categoryIds.slice(0),
      minCents: st.minCents,
      maxCents: st.maxCents,
      reimburseOnly: st.reimburseOnly === true,
      day: st.day || '',

      scopeAll: st.scopeAll === true
    };
    lastUrlKey = st.urlKey || '';
  }

  function notifyMonth(st) {
    if (!st || st.dead || st.embedded !== true) { return; }
    var handler = st.opts && st.opts.onMonthChange;
    if (typeof handler !== 'function') { return; }
    if (st.notifiedMonth === st.month) { return; }
    st.notifiedMonth = st.month;
    try { handler.call(null, st.month); } catch (error) {  }
  }

  function createState(root, ctx, options) {
    var opts = options && typeof options === 'object' ? options : normalizeOptions(null);
    var db = readDb(ctx);
    var bookId = activeBookId(db);
    var nowToday = today();
    var defaults = {
      month: monthOf(nowToday),
      query: '',
      type: 'all',
      categoryIds: [],
      minCents: null,
      maxCents: null,
      reimburseOnly: false,
      day: ''
    };

    var raw = readUrlParams(ctx);
    var urlKey = urlKeyOf(raw);
    var urlMonth = urlMonthOf(raw.month);

    var urlDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : '';
    if (urlDate && !urlMonth) { urlMonth = urlDate.slice(0, 7); }
    var urlFlag = raw.flag === 'reimburse';
    var urlCa = raw.ca && raw.ca !== '' ? raw.ca : '';
    var urlScopeAll = raw.scope === 'all';

    var seed = defaults;
    var reuse = !!(lastState && lastState.bookId === bookId && lastUrlKey === urlKey);
    if (reuse) {
      seed = stateFromSaved(lastState, defaults);
    } else if (persisted && persisted.bookId === bookId) {
      seed = stateFromSaved(persisted, defaults);
    }

    var month = seed.month;
    var day = seed.day;
    var reimburseOnly = seed.reimburseOnly === true;
    var categoryIds = seed.categoryIds;
    var urlDerived = {};
    if (!reuse) {
      if (urlMonth) { month = urlMonth; urlDerived.month = urlMonth; }
      if (urlDate) { day = urlDate; urlDerived.day = urlDate; }
      if (urlFlag) { reimburseOnly = true; urlDerived.reimburseOnly = true; }
      if (urlCa) { categoryIds = [urlCa]; urlDerived.categoryIds = [urlCa]; }
      if (urlScopeAll) { urlDerived.scopeAll = true; }
    }

    var st = {
      root: root,
      ctx: ctx || {},
      opts: opts,
      db: db,
      bookId: bookId,
      bookName: bookNameOf(db, bookId),

      embedded: opts.embedded === true,
      baseHash: opts.baseHash,
      urlKey: urlKey,
      urlDerived: urlDerived,
      notifiedMonth: '',
      month: isValidMonth(month) ? month : defaults.month,
      query: seed.query,
      type: seed.type,
      categoryIds: categoryIds,
      minCents: seed.minCents,
      maxCents: seed.maxCents,
      reimburseOnly: reimburseOnly,
      day: day,
      scopeAll: scopeAllAtSeed(seed, reuse, urlScopeAll),
      today: nowToday,
      all: [],
      filtered: [],
      maps: { categories: {}, accounts: {} },
      dayTotals: {},
      page: 1,
      rendered: 0,
      stickTop: 0,
      openItem: null,
      dead: false,
      destroyed: false,
      nodes: {},
      cleanups: [],

      photoRows: [],
      renderToken: 0,

      detailConsumed: false,
      detailParam: '',
      detailAction: false
    };
    return st;
  }

  function iconButton(className, iconName, label) {
    var btn = el('button', { className: className, type: 'button', 'aria-label': label }, [iconNode(iconName, 18)]);
    btn.title = label;
    return btn;
  }

  function buildHeader(st) {
    var bar = el('div', { className: 's-ledger-bar' });

    var sticky = el('div', { className: 's-ledger-sticky' });

    var row = el('div', { className: 's-ledger-monthrow' });

    var bookLink = el('a', {
      className: 's-ledger-book c-pressable',
      href: '#/books',
      'aria-label': '切换账本，当前 ' + st.bookName
    }, [
      iconNode('book', 16),
      el('span', { className: 's-ledger-book__name u-ellipsis', text: st.bookName })
    ]);
    row.appendChild(bookLink);
    var monthBtn = el('button', {
      className: 's-ledger-month',
      type: 'button',
      'aria-label': '选择月份'
    }, [
      el('span', { className: 's-ledger-month__text', text: monthLabel(st.month) }),
      iconNode('chevron-down', 14)
    ]);

    var statText = el('span', { className: 's-ledger-stats-link__text u-tabular', text: '统计' });

    var statsLink = st.embedded
      ? el('span', { className: 's-ledger-stats-link s-ledger-summary' }, [statText])
      : el('a', {
        className: 's-ledger-stats-link s-ledger-summary',
        href: '#/stats',
        'aria-label': '查看本月统计'
      }, [statText]);
    row.appendChild(monthBtn);
    row.appendChild(statsLink);
    sticky.appendChild(row);
    bar.appendChild(sticky);

    var search = el('div', { className: 's-ledger-search' });
    var searchBox = el('label', { className: 's-ledger-search__box' });
    searchBox.appendChild(iconNode('search', 16));
    var input = el('input', {
      className: 's-ledger-search__input',
      type: 'search',
      placeholder: '搜索备注、分类、金额',
      'aria-label': '搜索流水',
      autocomplete: 'off',
      spellcheck: 'false'
    });
    if (st.query) { input.value = st.query; }
    searchBox.appendChild(input);
    var cancel = el('button', { className: 's-ledger-search__cancel', type: 'button', text: '取消' });
    search.appendChild(searchBox);
    search.appendChild(cancel);
    bar.appendChild(search);

    var chipsRow = el('div', { className: 's-ledger-chipsrow' });
    var tools = el('div', { className: 's-ledger-tools', role: 'group', 'aria-label': '筛选工具' });
    var chips = el('div', { className: 's-ledger-chips', 'aria-label': '快速筛选' });
    var searchBtn = iconButton('s-ledger-searchbtn', 'search', '搜索流水');
    var chipNodes = {};
    TYPE_KEYS.forEach(function (key) {
      var chip = el('button', {
        className: 's-ledger-chip',
        type: 'button',
        dataset: { type: key },
        'aria-pressed': 'false',
        text: TYPE_LABEL[key]
      });
      chips.appendChild(chip);
      chipNodes[key] = chip;
    });

    var reimburseChip = el('button', {
      className: 's-ledger-chip s-ledger-chip--flag',
      type: 'button',
      'aria-pressed': 'false',
      text: '待报销'
    });
    chips.appendChild(reimburseChip);

    var filterBtn = el('button', {
      className: 's-ledger-filter',
      type: 'button',
      'aria-label': '更多筛选'
    }, [iconNode('filter', 14), el('span', { className: 's-ledger-filter__label', text: '筛选' })]);
    var badge = el('span', { className: 's-ledger-filter__badge u-tabular', text: '0' });
    filterBtn.appendChild(badge);

    tools.appendChild(searchBtn);
    tools.appendChild(filterBtn);
    chipsRow.appendChild(chips);
    chipsRow.appendChild(tools);
    bar.appendChild(chipsRow);

    chips.addEventListener('focusin', function (event) {
      var chip = event.target && event.target.closest ? event.target.closest('.s-ledger-chip') : null;
      if (chip && typeof chip.scrollIntoView === 'function') {
        try { chip.scrollIntoView({ inline: 'nearest', block: 'nearest' }); } catch (error) {  }
      }
    });

    var activebar = buildActivebar(st);

    if (activebar) { bar.appendChild(activebar); }

    var activeRow = el('div', { className: 's-ledger-activechips' });
    activeRow.hidden = true;
    bar.appendChild(activeRow);

    st.nodes.bar = bar;
    st.nodes.sticky = sticky;
    st.nodes.monthBtn = monthBtn;
    st.nodes.monthText = monthBtn.firstChild;
    st.nodes.statText = statText;
    st.nodes.input = input;
    st.nodes.cancel = cancel;
    st.nodes.search = search;
    st.nodes.searchBox = searchBox;
    st.nodes.searchBtn = searchBtn;
    st.nodes.chips = chips;
    st.nodes.chipsRow = chipsRow;
    st.nodes.tools = tools;
    st.nodes.chipNodes = chipNodes;
    st.nodes.filterBtn = filterBtn;
    st.nodes.badge = badge;
    st.nodes.reimburseChip = reimburseChip;
    st.nodes.activeRow = activeRow;

    if (activebar) {
      st.nodes.activebar = activebar;
      st.nodes.activebarText = activebar.querySelector('.s-ledger-activebar__text');
      st.nodes.activebarClear = activebar.querySelector('.s-ledger-activebar__clear');

      bindActivebarClear(st, activebar);
    }

    monthBtn.addEventListener('click', function () { openMonthSheet(st); });
    chipNodes.all.addEventListener('click', function () { setType(st, 'all'); });
    chipNodes.expense.addEventListener('click', function () { setType(st, 'expense'); });
    chipNodes.income.addEventListener('click', function () { setType(st, 'income'); });
    chipNodes.transfer.addEventListener('click', function () { setType(st, 'transfer'); });
    reimburseChip.addEventListener('click', function () {
      if (st.dead) { return; }
      st.reimburseOnly = !st.reimburseOnly;
      paint(st);
    });
    searchBtn.addEventListener('click', function () {
      openSearch(st);
      input.focus();
    });
    filterBtn.addEventListener('click', function () { openFilterSheet(st); });

    return bar;
  }

  function activebarVisible(st) {
    return st.type !== 'all' || st.reimburseOnly === true || String(st.query || '').trim() !== '';
  }

  function activebarParts(st) {
    var parts = [];
    if (st.type !== 'all' && TYPE_LABEL[st.type]) { parts.push(TYPE_LABEL[st.type]); }
    if (st.reimburseOnly === true) { parts.push('仅待报销'); }
    var monthNo = Number(String(st.month || '').split('-')[1]);
    if (isFinite(monthNo) && monthNo > 0) { parts.push(monthNo + ' 月'); }
    var query = String(st.query || '').trim();
    if (query) { parts.push('搜索「' + query + '」'); }
    return parts;
  }

  function bindActivebarClear(st, barNode) {
    if (!barNode) { return; }
    barNode.addEventListener('click', function () {
      if (st.dead) { return; }
      st.type = 'all';
      st.reimburseOnly = false;
      st.query = '';
      if (st.nodes.input) { st.nodes.input.value = ''; }
      syncCancel(st);
      paint(st);
    });
  }

  function listBarOf(st) {
    var row = st.nodes.chipsRow || st.nodes.chips;
    return (row && row.parentNode) || st.nodes.bar;
  }

  function buildActivebar(st) {
    if (!activebarVisible(st)) { return null; }
    var bar = el('div', {
      className: 's-ledger-activebar',
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true'
    }, [
      el('span', { className: 's-ledger-activebar__text' }),
      el('button', {
        className: 's-ledger-activebar__clear',
        type: 'button',
        'aria-label': '清除筛选',
        text: '清除'
      })
    ]);
    return bar;
  }

  function syncActivebar(st) {
    var bar = st.nodes.activebar;
    if (!bar) {

      if (!activebarVisible(st)) { return; }
      var fresh = buildActivebar(st);
      if (!fresh) { return; }
      st.nodes.activebar = fresh;
      st.nodes.activebarText = fresh.querySelector('.s-ledger-activebar__text');
      st.nodes.activebarClear = fresh.querySelector('.s-ledger-activebar__clear');
      bindActivebarClear(st, fresh);

      var anchorNode = st.nodes.chipsRow || st.nodes.chips;
      if (anchorNode && anchorNode.parentNode) {
        anchorNode.parentNode.insertBefore(fresh, anchorNode.nextSibling);
      } else {
        listBarOf(st).appendChild(fresh);
      }
      bar = fresh;
      scheduleMeasure(st);
    }
    if (!activebarVisible(st)) {
      var hadBar = !!bar.parentNode;
      if (bar.parentNode) { bar.parentNode.removeChild(bar); }
      st.nodes.activebar = null;
      st.nodes.activebarText = null;
      st.nodes.activebarClear = null;
      if (hadBar) { scheduleMeasure(st); }
      return;
    }
    var anchor = st.nodes.chipsRow || st.nodes.chips;
    if (!bar.parentNode && anchor && anchor.parentNode) {
      anchor.parentNode.insertBefore(bar, anchor.nextSibling);
      scheduleMeasure(st);
    }
    if (st.nodes.activebarText) {
      st.nodes.activebarText.textContent = '筛选：' + activebarParts(st).join(' · ');
    }
  }

  function buildScope(st) {
    var box = el('div', { className: 's-ledger-scope' });
    box.appendChild(el('span', { className: 's-ledger-scope__label', text: '搜索范围' }));
    var seg = el('div', { className: 'c-segmented s-ledger-scope__seg', role: 'group', 'aria-label': '搜索范围' });
    [['month', '本月'], ['all', '全部时间']].forEach(function (item) {
      var active = (item[0] === 'all') === (st.scopeAll === true);
      var btn = el('button', {
        className: 'c-segmented__item' + (active ? ' is-active' : ''),
        type: 'button',
        text: item[1],
        'aria-pressed': active ? 'true' : 'false',
        dataset: { scope: item[0] }
      });
      btn.addEventListener('click', function () {
        if (st.dead) { return; }
        st.scopeAll = item[0] === 'all';
        paint(st);
      });
      seg.appendChild(btn);
    });
    box.appendChild(seg);
    st.nodes.scopeBox = box;
    return box;
  }

  function buildDays(st) {
    var days = el('div', { className: 's-ledger-days' });
    st.nodes.days = days;
    return days;
  }

  function buildMore(st) {
    var more = el('div', { className: 's-ledger-more' });
    var btn = el('button', { className: 's-ledger-more__btn', type: 'button', text: '加载更多' });
    btn.addEventListener('click', function () {
      if (st.dead) { return; }
      loadMore(st);
    });
    more.appendChild(btn);
    st.nodes.more = more;
    st.nodes.moreBtn = btn;
    return more;
  }

  function buildEmpty(st, hasAny) {
    var box = el('div', { className: 's-ledger-empty' });
    var iconBox = el('span', { className: 's-ledger-empty__icon' });
    iconBox.appendChild(iconNode(hasAny ? 'search' : 'wallet', 40));
    box.appendChild(iconBox);
    box.appendChild(el('p', {
      className: 's-ledger-empty__title',
      text: hasAny ? '没有匹配的记录' : '这个月还没有流水'
    }));

    box.appendChild(el('p', {
      className: 's-ledger-empty__text',
      text: hasAny
        ? '换个关键词，或清除筛选看看全部流水。'
        : (st.embedded ? '使用底部『记一笔』新增流水' : '换个账本或月份，也可以现在记一笔。')
    }));

    if (hasAny || !st.embedded) {
      var cta = el('button', {
        className: 'c-btn c-btn--secondary s-ledger-empty__cta',
        type: 'button',
        text: hasAny ? '清除筛选' : '记一笔'
      });
      cta.addEventListener('click', function () {
        if (st.dead) { return; }
        if (hasAny) { clearFilters(st, true); return; }
        navigate(st, '#/add');
      });
      box.appendChild(cta);
    }
    return box;
  }

  function categorySlot(st, categoryId) {
    var categories = rows(st.db, 'categories');
    for (var i = 0; i < categories.length; i += 1) {
      if (categories[i] && categories[i].id === categoryId) { return (i % 12) + 1; }
    }
    return 12;
  }

  function mediaCellNode(spec) {
    var kit = kitApi();
    if (kit && typeof kit.mediaCell === 'function') {
      try { return kit.mediaCell(spec); } catch (error) {  }
    }
    var s = spec || {};
    var kind = s.media === 'thumb' || s.media === 'skeleton' || s.media === 'icon' || s.media === 'placeholder'
      ? s.media
      : (s.url ? 'thumb' : (s.icon ? 'icon' : 'placeholder'));
    var cell = el('span', { className: 'c-photo-cell c-photo-cell--' + kind });
    if (kind === 'thumb' && s.url) {
      var img = el('img', { className: 'c-photo-cell__img', alt: '', src: String(s.url) });
      cell.appendChild(img);
      if (Number(s.count) > 1) {
        var badge = el('span', { className: 'c-photo-badge', text: Number(s.count) > 99 ? '99+' : String(s.count) });
        badge.setAttribute('aria-hidden', 'true');
        cell.appendChild(badge);
      }
      return cell;
    }
    if (kind === 'skeleton') {
      cell.appendChild(el('span', { className: 'c-photo-skel' }));
      cell.appendChild(el('span', { className: 'u-sr-only', text: '照片加载中' }));
      return cell;
    }
    if (kind === 'icon') {
      var tile = el('span', { className: 'c-tile c-tile--lg' + (s.tone ? ' c-tile--' + s.tone : '') });
      tile.appendChild(iconNode(s.icon || 'ellipsis', 32));
      cell.appendChild(tile);
      return cell;
    }
    cell.appendChild(el('span', { className: 'c-photo-empty', text: '照片不可用' }));
    return cell;
  }

  function renderIconMedia(cell, iconName, slot) {
    clearNode(cell);
    cell.removeAttribute('data-photo-key');
    cell.setAttribute('data-photo-state', 'idle');
    var kit = kitApi();
    if (kit && typeof kit.mediaCell === 'function') {
      try {

        var shell = el('span', { className: 'c-photo-cell c-photo-cell--icon' });
        var tile = el('span', { className: 's-ledger-item__cat c-tile c-tile--lg c-tile--cat-' + slot });
        tile.appendChild(iconNode(iconName, 32));
        shell.appendChild(tile);
        cell.appendChild(shell);
        return;
      } catch (error) {  }
    }
    cell.appendChild(mediaCellNode({ media: 'icon', icon: iconName, tone: 'cat-' + slot }));
  }

  function renderSkeletonMedia(cell) {
    clearNode(cell);
    cell.removeAttribute('data-photo-key');
    cell.setAttribute('data-photo-state', 'loading');
    cell.appendChild(mediaCellNode({ media: 'skeleton' }));
  }

  function renderUnavailableMedia(cell) {
    clearNode(cell);
    cell.removeAttribute('data-photo-key');
    cell.setAttribute('data-photo-state', 'failed');
    cell.appendChild(mediaCellNode({ media: 'placeholder' }));

    cell.setAttribute('aria-label', '照片不可用');
  }

  function renderThumbMedia(cell, ref, slot) {
    var variant = slot.thumb ? 'thumb' : 'full';
    var key = variant === 'thumb' ? thumbKeyOf(slot.id) : fullKeyOf(slot.id);
    var url = key ? photoUrlOf(key, slot.blob) : '';
    if (!url) { renderUnavailableMedia(cell); return; }
    clearNode(cell);
    cell.removeAttribute('aria-label');
    cell.setAttribute('data-photo-key', key);
    cell.setAttribute('data-photo-state', 'ready');
    var node = mediaCellNode({
      media: 'thumb',
      url: url,
      photoId: slot.id,
      variant: variant,
      count: ref.photoIds.length,
      alt: ''
    });
    var img = node.querySelector ? node.querySelector('img') : null;
    if (img) {

      img.decoding = 'async';
      img.addEventListener('error', function () {

        if (!cell.isConnected) { return; }
        clearNode(cell);
        cell.removeAttribute('data-photo-key');
        renderUnavailableMedia(cell);
      });
    }
    cell.appendChild(node);
  }

  function failPhotoRows(refs) {
    for (var i = 0; i < refs.length; i += 1) {
      var ref = refs[i];
      if (!ref || !ref.cell || !ref.cell.isConnected) { continue; }

      if (!ref.photoIds || !ref.photoIds.length) { continue; }
      renderUnavailableMedia(ref.cell);
    }
  }

  function loadPhotosForRows(st, refs) {
    if (!st || st.dead || !refs || !refs.length) { return; }
    var ids = [];
    var seen = Object.create(null);
    var byId = Object.create(null);
    for (var i = 0; i < refs.length; i += 1) {
      var ref = refs[i];
      if (!ref || !ref.photoIds || !ref.photoIds.length) { continue; }
      for (var j = 0; j < ref.photoIds.length; j += 1) {
        var id = String(ref.photoIds[j]);
        if (seen[id]) { continue; }
        seen[id] = true;
        byId[id] = ids.length;
        ids.push(id);
      }
    }
    if (!ids.length) { return; }

    var token = st.renderToken;
    var photos = photosApi();
    if (!photos || typeof photos.get !== 'function') {
      failPhotoRows(refs);
      return;
    }
    var pending;
    try { pending = photos.get(ids.slice()); } catch (error) { pending = null; }
    Promise.resolve(pending).then(function (result) {

      if (!st || st.dead || st.renderToken !== token) { return; }
      var records = result && Array.isArray(result.records) ? result.records : null;
      if (!result || result.ok !== true || !records || records.length !== ids.length) {
        failPhotoRows(refs);
        return;
      }
      var slots = photoSlots(ids, records);
      if (!slots || slots.length !== ids.length) { failPhotoRows(refs); return; }
      for (var k = 0; k < refs.length; k += 1) {
        var rowRef = refs[k];
        if (!rowRef || !rowRef.cell || !rowRef.cell.isConnected) { continue; }

        if (!rowRef.photoIds || !rowRef.photoIds.length) { continue; }
        var chosen = null;
        var missingInRow = 0;
        for (var m = 0; m < rowRef.photoIds.length; m += 1) {
          var pos = byId[String(rowRef.photoIds[m])];
          if (pos !== undefined && slots[pos]) {
            if (!chosen) { chosen = slots[pos]; }
          } else {
            missingInRow += 1;
          }
        }
        if (chosen) {
          renderThumbMedia(rowRef.cell, rowRef, chosen);
          if (missingInRow > 0) {
            rowRef.cell.setAttribute('data-photo-state', 'partial');

            rowRef.cell.appendChild(el('span', { className: 'u-sr-only', text: '缺失 ' + missingInRow + ' 张' }));
          }
        } else {
          renderUnavailableMedia(rowRef.cell);
        }
      }
    }, function () {
      if (!st || st.dead || st.renderToken !== token) { return; }
      failPhotoRows(refs);
    });
  }

  function inlineEditApi() {
    var ui = XZB.ui || XZB.UI || {};
    return ui.inlineEdit || null;
  }

  function shiftDayStr(dayStr, delta) {
    var p = String(dayStr || '').split('-');
    if (p.length !== 3) { return String(dayStr || ''); }
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + delta);
    var mm = String(d.getMonth() + 1); if (mm.length < 2) { mm = '0' + mm; }
    var dd = String(d.getDate()); if (dd.length < 2) { dd = '0' + dd; }
    return d.getFullYear() + '-' + mm + '-' + dd;
  }

  function commitInlinePatch(st, tx, patch, successText) {
    var IE = inlineEditApi();
    var app = appApi();
    var commit = st && st.ctx && typeof st.ctx.commit === 'function' ? st.ctx.commit : (app && app.commit);
    if (!IE || typeof commit !== 'function') {
      toast('保存失败，请重试', { type: 'danger' });
      return Promise.resolve({ ok: false, code: 'E_COMMIT' });
    }
    var nowIso = dates && typeof dates.nowIso === 'function' ? dates.nowIso() : new Date().toISOString();
    var scroller = st && st.root && st.root.closest ? st.root.closest('.app-screen') : null;
    var scrollTop = scroller ? scroller.scrollTop : 0;
    var txId = String(tx.id || '');
    var rowSel = '.s-ledger-item[data-id="' + txId.replace(/"/g, '\\"') + '"]';

    var d0 = global.document;
    if (d0) {
      var oldRow = d0.querySelector(rowSel);
      if (oldRow) { oldRow.setAttribute('data-pre-edit', '1'); }
    }
    var mutator = IE.buildTxPatchMutator(txId, patch, nowIso,
      schema && typeof schema.normalizeTransaction === 'function' ? schema.normalizeTransaction : null);
    var pending;
    try {
      pending = commit(mutator, { label: '行内编辑' });
    } catch (error) {
      toast('保存失败，请重试', { type: 'danger' });
      return Promise.resolve({ ok: false, code: 'E_COMMIT' });
    }
    return Promise.resolve(pending).then(function (result) {
      if (!result || !result.ok) {

        toast(messageOf(result && result.code, result && result.message), { type: 'danger' });
        return { ok: false, code: result && result.code };
      }
      toast(successText, { type: 'success' });

      var deadline = Date.now() + 500;
      var raf = typeof global.requestAnimationFrame === 'function'
        ? function (fn) { global.requestAnimationFrame(fn); }
        : function (fn) { global.setTimeout(fn, 16); };
      function restore() {
        var d = global.document;
        if (!d) { return; }
        var row = d.querySelector(rowSel + ':not([data-pre-edit])');
        if (row) {
          var sc = d.querySelector('.app-screen');
          if (sc) { sc.scrollTop = scrollTop; }
          IE.flashRow(row);
          return;
        }
        if (Date.now() < deadline) { raf(restore); }
      }
      restore();
      return { ok: true };
    }, function () {
      toast('保存失败，请重试', { type: 'danger' });
      return { ok: false, code: 'E_COMMIT' };
    });
  }

  function openCatZone(st, tx) {
    var IE = inlineEditApi();
    var sheet = sheetApi();
    if (!IE || !sheet || typeof sheet.open !== 'function') {
      navigate(st, '#/add?id=' + encodeURIComponent(String(tx.id || '')) + '&pick=cat');
      return;
    }
    var cats = IE.categoriesForKind(rows(st.db, 'categories'), tx.type).filter(function (c) {

      return c.id !== 'ca_other_expense' || c.id === tx.categoryId;
    });
    var kit = kitApi();
    var body = el('div', { className: 's-ledger-catpick' });
    body.appendChild(el('p', { className: 's-ledger-catpick__hint', text: '点新分类即保存 · 点当前分类取消' }));
    var grid = el('div', { className: 's-ledger-catpick__grid' });
    var handle = null;
    cats.forEach(function (cat) {
      var current = cat.id === tx.categoryId;
      var name = String(cat.name || '未命名');
      var cell = el('button', {
        type: 'button',
        className: 's-ledger-catpick__cell' + (current ? ' is-current' : ''),
        'aria-pressed': current ? 'true' : 'false',
        'aria-label': (current ? '当前种类：' : '改为：') + name
      });
      var tone = kit && typeof kit.categoryTone === 'function' ? kit.categoryTone(cat) : categorySlot(st, cat.id);
      var tile = el('span', { className: 's-ledger-catpick__ico c-tile c-tile--lg c-tile--cat-' + tone });
      tile.appendChild(iconNode(cat.icon || 'tag', 24));
      cell.appendChild(tile);
      cell.appendChild(el('span', { className: 's-ledger-catpick__name', text: name }));
      cell.addEventListener('click', function () {
        if (handle && typeof handle.close === 'function') { handle.close(current ? 'cancel' : 'picked'); }
        if (!current) {
          commitInlinePatch(st, tx, { categoryId: cat.id }, '种类已改为「' + name + '」');
        }
      });
      grid.appendChild(cell);
    });
    body.appendChild(grid);
    var manage = el('button', { type: 'button', className: 's-ledger-catpick__manage', text: '管理分类' });
    manage.addEventListener('click', function () {
      if (handle && typeof handle.close === 'function') { handle.close('manage'); }
      navigate(st, '#/settings/categories?kind=' + (tx.type === 'income' ? 'income' : 'expense'));
    });
    body.appendChild(manage);
    handle = sheet.open({
      title: '更换种类',
      content: body,
      className: 's-ledger-catpick-sheet',
      actions: [{ label: '取消', kind: 'text' }]
    });
  }

  function openNoteZone(st, tx, host) {
    var IE = inlineEditApi();
    if (!IE || host.classList.contains('is-editing')) { return; }
    host.classList.add('is-editing');
    var before = IE.normalizeNote(tx.note);
    var handle = null;
    function cleanup() {
      if (handle) { handle.destroy(); handle = null; }
      host.classList.remove('is-editing');
    }
    handle = IE.mountNoteInput(host, tx.note, {
      onCommit: function (text) {
        var note = IE.normalizeNote(text);
        cleanup();
        if (note !== before) {
          commitInlinePatch(st, tx, { note: note }, note ? '批注已更新' : '批注已清空');
        }
      },
      onCancel: cleanup
    });
    if (!handle) { host.classList.remove('is-editing'); }
  }

  function openAmountZone(st, tx, trail, amountNode, timeNode) {
    var IE = inlineEditApi();
    if (!IE || amountNode.hidden) { return; }
    amountNode.hidden = true;
    var sign = tx.type === 'transfer' ? '¥' : (tx.type === 'income' ? '+¥' : '-¥');
    var before = Math.abs(Number(tx.amountCents) || 0);
    var handle = null;
    function cleanup() {
      if (handle) { handle.destroy(); handle = null; }
      amountNode.hidden = false;
    }
    handle = IE.mountAmountInput(trail, before, sign, {
      onCommit: function (cents) {
        cleanup();
        if (cents !== before) { commitInlinePatch(st, tx, { amountCents: cents }, '金额已更新'); }
      },
      onCancel: cleanup,
      onInvalid: function (info) {

        if (info && info.via === 'enter') { return; }
        cleanup();
        toast('金额无效', { type: 'warning' });
      }
    }, timeNode);
    if (!handle) { amountNode.hidden = false; }
  }

  function buildTimeFields(tx) {
    var box = el('div', { className: 's-ledger-timeform' });
    var dField = el('div', { className: 's-ledger-pop__field' });
    dField.appendChild(el('label', { text: '日期' }));
    var dInput = el('input', { type: 'date', value: String(tx.date || '') });
    dField.appendChild(dInput);
    box.appendChild(dField);
    var quick = el('div', { className: 's-ledger-pop__quick' });
    [['今天', 0], ['昨天', -1], ['前天', -2]].forEach(function (pair) {
      var b = el('button', { type: 'button', text: pair[0] });
      b.addEventListener('click', function () { dInput.value = shiftDayStr(today(), pair[1]); });
      quick.appendChild(b);
    });
    box.appendChild(quick);
    var tField = el('div', { className: 's-ledger-pop__field' });
    tField.appendChild(el('label', { text: '时间' }));
    var tInput = el('input', { type: 'time', value: String(tx.time || '00:00') });
    tField.appendChild(tInput);
    box.appendChild(tField);
    return { box: box, dInput: dInput, tInput: tInput };
  }

  function timeZonePatch(tx, form, IE) {
    var d = String(form.dInput.value || '');
    var t = String(form.tInput.value || '');
    if (!IE.isValidDateStr(d) || !IE.isValidTimeStr(t)) {
      toast('日期或时间无效', { type: 'warning' });
      return null;
    }
    if (d === String(tx.date || '') && t === String(tx.time || '')) { return null; }
    return { date: d, time: t };
  }

  function openTimeZone(st, tx, anchor) {
    var IE = inlineEditApi();
    if (!IE) { return; }
    var sheet = sheetApi();
    var coarse = false;
    var narrow = false;
    try { coarse = !!(global.matchMedia && global.matchMedia('(pointer: coarse)').matches); } catch (error) { coarse = false; }
    try { narrow = global.document.documentElement.clientWidth < 480; } catch (error) { narrow = false; }
    if ((coarse || narrow) && sheet && typeof sheet.open === 'function') {
      var form = buildTimeFields(tx);
      sheet.open({
        title: '修改日期时间',
        content: form.box,
        className: 's-ledger-timesheet',
        actions: [
          { label: '取消', kind: 'text' },
          {
            label: '保存',
            kind: 'primary',
            onClick: function () {
              var patch = timeZonePatch(st, tx, form, IE);
              if (!patch) {

                var d = String(form.dInput.value || '');
                var t = String(form.tInput.value || '');
                return !( !IE.isValidDateStr(d) || !IE.isValidTimeStr(t) );
              }
              commitInlinePatch(st, tx, patch, '日期时间已更新');
              return true;
            }
          }
        ]
      });
      return;
    }
    IE.openPopover(anchor, 252, function (pop) {
      var head = el('p', { className: 's-ledger-pop__title' });
      head.appendChild(el('span', { text: '修改日期时间' }));
      var closeBtn = el('button', { type: 'button', className: 's-ledger-pop__close', text: '关闭' });
      closeBtn.addEventListener('click', function () { IE.closePopover(); });
      head.appendChild(closeBtn);
      pop.appendChild(head);
      var form = buildTimeFields(tx);
      pop.appendChild(form.box);
      var save = el('button', { type: 'button', className: 's-ledger-pop__save', text: '保存' });
      save.addEventListener('click', function () {
        var d = String(form.dInput.value || '');
        var t = String(form.tInput.value || '');
        if (!IE.isValidDateStr(d) || !IE.isValidTimeStr(t)) {
          toast('日期或时间无效', { type: 'warning' });
          return;
        }
        IE.closePopover();
        var patch = timeZonePatch(st, tx, form, IE);
        if (patch) { commitInlinePatch(st, tx, patch, '日期时间已更新'); }
      });
      pop.appendChild(save);
    });
  }

  function buildItem(st, tx) {
    var maps = st.maps;
    var isTransfer = tx.type === 'transfer';
    var isIncome = tx.type === 'income';
    var cents = Math.abs(Number(tx.amountCents) || 0);
    var cat = maps.categories[tx.categoryId] || null;
    var title = isTransfer ? '转账' : (cat && cat.name ? String(cat.name) : '未分类');

    var fromAcc = tx.accountId ? (maps.accounts[tx.accountId] || null) : null;
    var fromName = fromAcc ? accountName(fromAcc) : '未指定账户';
    var fromMuted = !fromAcc;
    var toName = '';
    var toMuted = false;
    if (isTransfer) {
      var toAcc = tx.toAccountId ? (maps.accounts[tx.toAccountId] || null) : null;
      toName = toAcc ? accountName(toAcc) : '未指定账户';
      toMuted = !toAcc;
    }
    var noteText = tx.note === undefined || tx.note === null ? '' : String(tx.note).trim();
    var sub1 = isTransfer ? fromName + ' \u2192 ' + toName : fromName;
    var sub = noteText ? sub1 + ' \u00b7 ' + noteText : sub1;
    var iconName = isTransfer ? 'transfer' : (cat && cat.icon ? String(cat.icon) : 'ellipsis');
    var slot = isTransfer ? 2 : categorySlot(st, tx.categoryId);
    var photoIds = photoIdList(tx);

    var wrap = el('div', {
      className: 's-ledger-item s-ledger-item--' + String(tx.type || 'expense'),
      dataset: { id: String(tx.id || '') }
    });

    var actions = el('div', { className: 's-ledger-item__actions' });
    var editBtn = el('button', {
      className: 's-ledger-item__act',
      type: 'button',
      'aria-label': '编辑这条流水'
    }, [iconNode('edit', 18), el('span', { className: 's-ledger-item__act-label', text: '编辑' })]);
    var delBtn = el('button', {
      className: 's-ledger-item__act s-ledger-item__act--danger',
      type: 'button',
      'aria-label': '删除这条流水'
    }, [iconNode('trash', 18), el('span', { className: 's-ledger-item__act-label', text: '删除' })]);
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);
    wrap.appendChild(actions);

    var surface = el('div', { className: 's-ledger-item__surface' });
    var amountText = isTransfer ? fmt(cents) : (isIncome ? '+' : '-') + fmt(cents);
    var mainLabel = title + ' ' + (isTransfer ? fmt(cents) : (isIncome ? '收入 ' : '支出 ') + fmt(cents));
    var kit = kitApi();
    if (photoIds.length) {
      mainLabel = kit && typeof kit.photoAriaLabel === 'function'
        ? kit.photoAriaLabel(mainLabel, photoIds.length)
        : mainLabel + '，含 ' + photoIds.length + ' 张照片';
    }

    var IE = inlineEditApi();
    var main = el('div', {
      className: 's-ledger-item__main',
      role: 'group',
      tabindex: '0',
      'aria-label': mainLabel + '，回车查看详情'
    });
    main.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') { return; }
      if (event.target !== main) { return; }
      event.preventDefault();
      openDetailSheet(st, tx);
    });

    var catZoneOn = !!IE && !isTransfer && !photoIds.length;
    var media = el(catZoneOn ? 'button' : 'span', {
      className: 's-ledger-item__media c-row__media' + (catZoneOn ? ' s-ledger-item__zone s-ledger-item__zone--media' : ''),
      type: catZoneOn ? 'button' : undefined,
      'aria-label': catZoneOn ? '更换种类：' + title : undefined,
      dataset: { id: String(tx.id || '') }
    });
    if (photoIds.length) { renderSkeletonMedia(media); }
    else { renderIconMedia(media, iconName, slot); }
    if (catZoneOn) {
      media.addEventListener('click', function (event) {
        event.stopPropagation();
        openCatZone(st, tx);
      });
    }
    main.appendChild(media);

    var mainText = el('span', { className: 's-ledger-item__text c-row__main' });
    var textZoneOn = !!IE && !isTransfer;
    var textZone = textZoneOn ? el('button', {
      type: 'button',
      className: 's-ledger-item__zone s-ledger-item__zone--text',
      'aria-label': '修改批注：' + title
    }) : null;
    var textHost = textZone || mainText;
    textHost.appendChild(el('span', {
      className: 's-ledger-item__title c-row__title u-ellipsis',
      text: title
    }));
    var subLine = el('span', { className: 's-ledger-item__sub c-row__sub u-ellipsis' });

    var sub1Node = el('span', {
      className: 's-ledger-item__sub1' + (fromMuted || toMuted ? ' s-ledger-item__sub1--muted' : '')
    });
    if (tx.reimburse === 'pending') {
      sub1Node.appendChild(el('span', { className: 's-ledger-item__flag', text: '待报' }));
    }
    sub1Node.appendChild(document.createTextNode(sub1));

    var sub2Node = el('span', { className: 's-ledger-item__sub2', text: noteText });
    if (!noteText) { sub2Node.hidden = true; }

    subLine.appendChild(document.createTextNode(sub));

    var sublineNode = el('span', { className: 's-ledger-item__subline' });
    sublineNode.appendChild(sub1Node);
    sublineNode.appendChild(sub2Node);
    textHost.appendChild(sublineNode);
    textHost.appendChild(subLine);
    if (textZone) {
      mainText.appendChild(textZone);
      textZone.addEventListener('click', function (event) {
        event.stopPropagation();
        openNoteZone(st, tx, mainText);
      });
    }
    main.appendChild(mainText);

    var trail = el('span', { className: 's-ledger-item__trail s-ledger-item__value c-row__value' });
    var amountNode = el(IE ? 'button' : 'span', {
      className: 's-ledger-item__amount u-tabular' + (IE ? ' s-ledger-item__zone s-ledger-item__zone--amount' : ''),
      type: IE ? 'button' : undefined,
      'aria-label': IE ? '修改金额' : undefined,
      text: amountText
    });
    trail.appendChild(amountNode);
    var timeNode = null;
    if (tx.time) {
      timeNode = el(IE ? 'button' : 'span', {
        className: 's-ledger-item__time u-tabular' + (IE ? ' s-ledger-item__zone s-ledger-item__zone--time' : ''),
        type: IE ? 'button' : undefined,
        'aria-label': IE ? '修改日期时间' : undefined,
        text: String(tx.time)
      });
      trail.appendChild(timeNode);
    }
    if (IE) {
      amountNode.addEventListener('click', function (event) {
        event.stopPropagation();
        openAmountZone(st, tx, trail, amountNode, timeNode);
      });
      if (timeNode) {
        timeNode.addEventListener('click', function (event) {
          event.stopPropagation();
          openTimeZone(st, tx, timeNode);
        });
      }
    }
    main.appendChild(trail);
    surface.appendChild(main);
    wrap.appendChild(surface);

    editBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      navigate(st, '#/add?id=' + encodeURIComponent(String(tx.id || '')));
    });
    delBtn.addEventListener('click', function (event) {
      event.stopPropagation();
      attemptDelete(st, tx, 'swipe');
    });

    main.addEventListener('click', function (event) {
      event.preventDefault();
      openDetailSheet(st, tx);
    });
    bindGesture(st, wrap, surface, tx);

    if (st && Array.isArray(st.photoRows)) {
      st.photoRows.push({ tx: tx, cell: media, photoIds: photoIds });
    }
    return wrap;
  }

  function daySumVisible(totals) {
    if (!totals || typeof totals !== 'object') { return true; }
    var count = totals.count;
    if (typeof count !== 'number' || !isFinite(count)) { return true; }
    return count >= 2;
  }

  function buildDayGroup(st, date, totals) {
    var group = el('div', { className: 's-ledger-day', dataset: { day: date } });
    var head = el('div', { className: 's-ledger-day__head' });
    head.appendChild(el('span', { className: 's-ledger-day__date', text: dayLabel(date) }));

    if (daySumVisible(totals)) {
      var parts = [];
      if (totals && totals.expense > 0) { parts.push('支出 ' + fmt(totals.expense)); }
      if (totals && totals.income > 0) { parts.push('收入 ' + fmt(totals.income)); }
      if (totals && totals.transfer > 0) { parts.push('转账 ' + fmt(totals.transfer)); }
      head.appendChild(el('span', {
        className: 's-ledger-day__sum u-tabular',
        text: parts.length ? parts.join(' \u00b7 ') : '无金额'
      }));
    }
    if (st.stickTop > 0) { head.style.top = String(st.stickTop) + 'px'; }
    group.appendChild(head);

    var rowsBox = el('div', { className: 's-ledger-day__rows' });
    group.appendChild(rowsBox);
    group.__rows = rowsBox;
    return group;
  }

  function closeSwiped(st) {
    if (!st.openItem) { return; }
    var wrap = st.openItem;
    st.openItem = null;
    wrap.classList.remove('is-active');
    var surface = wrap.querySelector('.s-ledger-item__surface');
    if (surface) { surface.style.transform = ''; }
  }

  function bindGesture(st, wrap, surface, tx) {
    var startX = 0;
    var startY = 0;
    var baseX = 0;
    var delta = 0;
    var active = false;
    var dragging = false;
    var moved = false;
    var longFired = false;
    var longTimer = 0;

    var touchAxis = '';
    var touchX = 0;
    var touchY = 0;

    function onTouchStart(event) {
      touchAxis = '';
      if (st.dead || !event.touches || event.touches.length !== 1) { return; }
      if (event.target && event.target.closest && event.target.closest('.s-ledger-item__actions')) {
        touchAxis = 'y';
        return;
      }
      touchX = event.touches[0].clientX;
      touchY = event.touches[0].clientY;
    }

    function onTouchMove(event) {
      if (st.dead || touchAxis === 'y') { return; }
      if (!event.touches || event.touches.length !== 1) { return; }
      var ax = Math.abs(event.touches[0].clientX - touchX);
      var ay = Math.abs(event.touches[0].clientY - touchY);
      if (touchAxis === 'x') {

        if (ay >= 10 && ay > ax * 1.5) {
          touchAxis = 'y';
          if (dragging) {

            dragging = false;
            active = false;
            clearLong();
            surface.style.transition = '';
            setX(baseX);
          }
          return;
        }
        if (event.cancelable) { event.preventDefault(); }
        return;
      }

      if (ax >= 8 && ax > ay * 1.5) {
        touchAxis = 'x';
        if (event.cancelable) { event.preventDefault(); }
        return;
      }
      if (ay >= 8 && ay > ax) {
        touchAxis = 'y';
      }
    }

    function onTouchEnd() {
      touchAxis = '';
    }

    function clearLong() {
      if (longTimer) { global.clearTimeout(longTimer); longTimer = 0; }
    }

    function setX(px) {
      surface.style.transform = px ? 'translateX(' + Math.round(px) + 'px)' : '';
    }

    function open() {
      if (st.openItem && st.openItem !== wrap) { closeSwiped(st); }
      st.openItem = wrap;
      wrap.classList.add('is-active');
      setX(SWIPE_OPEN);
    }

    function close() {
      if (st.openItem === wrap) { st.openItem = null; }
      wrap.classList.remove('is-active');
      setX(0);
    }

    function cancelRow() {
      if (!active && !dragging) { return; }
      active = false;
      dragging = false;
      moved = true;
      clearLong();
      surface.style.transition = '';
      close();
    }

    wrap.addEventListener('pointerdown', function (event) {
      if (st.dead) { return; }
      if (event.pointerType === 'mouse' && event.button !== 0) { return; }
      if (event.target && event.target.closest && event.target.closest('.s-ledger-item__actions')) { return; }
      if (st.embedded) { st.rowCancel = cancelRow; }
      active = true;
      dragging = false;
      moved = false;
      longFired = false;
      startX = event.clientX;
      startY = event.clientY;
      baseX = wrap.classList.contains('is-active') ? SWIPE_OPEN : 0;
      delta = baseX;
      clearLong();
      longTimer = global.setTimeout(function () {
        longTimer = 0;
        if (st.dead || dragging || !active) { return; }
        longFired = true;
        openActionSheet(st, tx);
      }, LONG_PRESS_MS);
    });

    wrap.addEventListener('pointermove', function (event) {
      if (!active || st.dead) { return; }
      var dx = event.clientX - startX;
      var dy = event.clientY - startY;
      if (!dragging) {
        if (touchAxis !== 'x' && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          active = false;
          clearLong();
          return;
        }
        if (Math.abs(dx) < SWIPE_SLOP) { return; }
        dragging = true;
        clearLong();
        surface.style.transition = 'none';
        try { wrap.setPointerCapture(event.pointerId); } catch (error) {  }
      }
      var next = baseX + dx;
      if (next > 0) { next = 0; }
      if (next < SWIPE_OPEN) { next = SWIPE_OPEN; }
      delta = next;
      moved = true;
      setX(delta);
    });

    function finish() {
      if (!active) { return; }
      active = false;
      clearLong();
      surface.style.transition = '';
      if (dragging) {
        dragging = false;
        if (delta <= SWIPE_OPEN / 2) { open(); } else { close(); }
      }

      global.setTimeout(function () { moved = false; longFired = false; }, 0);
    }

    wrap.addEventListener('pointerup', finish);
    wrap.addEventListener('pointercancel', function () {
      clearLong();
      var wasDragging = dragging;
      var wasDelta = delta;
      active = false;
      dragging = false;
      surface.style.transition = '';

      if (wasDragging && touchAxis === 'x') {
        if (wasDelta <= SWIPE_OPEN / 2) { open(); } else { close(); }
      } else {
        close();
      }
      onTouchEnd();
    });

    wrap.addEventListener('touchstart', onTouchStart, { passive: false });
    wrap.addEventListener('touchmove', onTouchMove, { passive: false });
    wrap.addEventListener('touchend', onTouchEnd, { passive: true });
    wrap.addEventListener('touchcancel', onTouchEnd, { passive: true });

    wrap.addEventListener('click', function (event) {
      if (event.target && event.target.closest && event.target.closest('.s-ledger-item__actions')) { return; }
      if (longFired || moved) {
        longFired = false;
        moved = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (wrap.classList.contains('is-active')) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }, true);

    st.cleanups.push(clearLong);
  }

  function bindTakeover(st, scroller) {
    var request = global.requestAnimationFrame; var cancel = global.cancelAnimationFrame;
    var sx = 0; var sy = 0; var top0 = 0; var ey = 0; var et = 0; var y = 0; var hist = [];
    var taken = false; var aborted = false; var div = 0; var frame = 0; var inertia = 0;
    function clock() { return global.performance.now(); }
    function maxTop() { var m = scroller.scrollHeight - scroller.clientHeight; return m > 0 ? m : 0; }
    function stop() { if (inertia) { cancel(inertia); inertia = 0; } }
    function onDown(e) {
      if (st.dead || !st.root || !st.root.contains || !st.root.contains(e.target)) { return; }
      stop();
      sx = e.clientX; sy = e.clientY; y = sy; top0 = scroller.scrollTop;
      taken = false; aborted = false; div = 0; hist.length = 0;
    }
    function onMove(e) {
      if (st.dead) { return; }
      if (!taken && !aborted) {
        var ax = Math.abs(e.clientX - sx);
        var ay = Math.abs(e.clientY - sy);
        var vertical = ay >= 30 && ay > ax * 1.5;

        if (vertical && !(top0 <= 0 && e.clientY > sy) && Math.abs(scroller.scrollTop - top0) <= ay * 0.35) {
          div += 1;
          if (div >= 2) { taken = true; ey = e.clientY; et = scroller.scrollTop; if (st.rowCancel) { st.rowCancel(); } }
        } else if (vertical) { aborted = true; } else { div = 0; }
      }
      if (!taken) { return; }
      y = e.clientY;
      hist.push({ y: y, t: clock() });
      if (hist.length > 5) { hist.shift(); }
      if (frame) { return; }
      frame = request(function () {
        frame = 0;
        var n = et - (y - ey);
        scroller.scrollTop = n < 0 ? 0 : (n > maxTop() ? maxTop() : n);
      });
    }
    function onUp() {
      if (frame) { cancel(frame); frame = 0; }
      if (!taken) { return; }
      taken = false;
      var last = hist[hist.length - 1];
      if (!last || clock() - last.t > 60) { return; }
      var span = last.t - hist[0].t;
      if (span <= 0 || span > 160) { return; }
      var v = (hist[0].y - last.y) / span;
      if (v > 2.4) { v = 2.4; } else if (v < -2.4) { v = -2.4; }
      if (Math.abs(v) < 0.02) { return; }
      var cap = Math.round(scroller.clientHeight * 0.5);
      var moved = 0;
      var prev = clock();
      (function step(t) {
        var dt = t - prev; prev = t;
        if (dt > 40) { dt = 40; }
        var cur = scroller.scrollTop;
        var m = maxTop();
        var n = cur + v * dt;
        v *= Math.pow(0.75, dt / 16.7);
        if (n <= 0) { n = 0; v = 0; } else if (n >= m) { n = m; v = 0; }
        moved += Math.abs(n - cur);
        scroller.scrollTop = n;
        inertia = (Math.abs(v) > 0.02 && moved < cap && !st.dead) ? request(step) : 0;
      })(prev);
    }
    scroller.addEventListener('pointerdown', onDown, { passive: true });
    scroller.addEventListener('pointermove', onMove, { passive: true });
    scroller.addEventListener('pointerup', onUp, { passive: true });
    scroller.addEventListener('pointercancel', onUp, { passive: true });
    return function () {
      stop();
      st.rowCancel = null;
      scroller.removeEventListener('pointerdown', onDown);
      scroller.removeEventListener('pointermove', onMove);
      scroller.removeEventListener('pointerup', onUp);
      scroller.removeEventListener('pointercancel', onUp);
    };
  }

  function navigate(st, hash) {
    if (st.ctx && typeof st.ctx.go === 'function') {
      st.ctx.go(hash);
      return;
    }
    global.location.hash = hash;
  }

  function liveParams(st) {
    var params = {};
    if (isValidMonth(st.month)) { params.month = st.month; }
    if (st.reimburseOnly === true) { params.flag = 'reimburse'; }
    if (st.categoryIds.length === 1) { params.ca = st.categoryIds[0]; }
    if (st.day && String(st.day).slice(0, 7) === st.month) { params.date = st.day; }
    if (st.scopeAll === true && st.query) { params.scope = 'all'; }
    return params;
  }

  function baseHashOf(st) {
    if (!st) { return '#/home'; }
    var routerApi = XZB.router || XZB.Router || null;
    var view = st.embedded === true ? 'home' : 'ledger';
    var sub = '';
    var extra = {};
    var base = typeof st.baseHash === 'string' ? st.baseHash : '';
    var route = null;
    if (base && routerApi && typeof routerApi.parse === 'function') {
      try { route = routerApi.parse(base); } catch (error) { route = null; }
    }
    if (route && route.view) {

      if (st.embedded !== true) { view = String(route.view); }
      sub = String(route.sub || '');
      extra = route.params && typeof route.params === 'object' ? route.params : {};
    }

    var params = {};
    Object.keys(extra).forEach(function (key) {
      if (key === 'detail' || URL_KEYS.indexOf(key) >= 0) { return; }
      params[key] = extra[key];
    });
    var liveQuery = liveParams(st);
    Object.keys(liveQuery).forEach(function (key) { params[key] = liveQuery[key]; });
    if (routerApi && typeof routerApi.hash === 'function') {
      try { return routerApi.hash({ view: view, sub: sub, params: params }); } catch (error) {  }
    }
    return '#/' + view;
  }

  function clearDetailParam(st) {
    if (!st || !st.detailParam) { return; }
    var ctx = st.ctx;
    st.detailParam = '';
    if (!ctx || typeof ctx.replace !== 'function') { return; }
    var target = baseHashOf(st);
    if (!target) { return; }
    try { ctx.replace(target); } catch (error) {  }
  }

  function openDetailSheet(st, tx) {
    var sheet = sheetApi();
    if (!sheet || typeof sheet.open !== 'function') { return; }
    var maps = st.maps;
    var cents = Math.abs(Number(tx.amountCents) || 0);
    var body = el('div', { className: 's-ledger-detail' });

    var amountLine = el('p', { className: 's-ledger-detail__amount u-tabular' });
    var sign = tx.type === 'income' ? '+' : (tx.type === 'transfer' ? '' : '-');
    amountLine.textContent = sign + fmt(cents);
    if (tx.type === 'income') { amountLine.classList.add('s-ledger-detail__amount--income'); }
    else if (tx.type === 'expense') { amountLine.classList.add('s-ledger-detail__amount--expense'); }
    body.appendChild(amountLine);

    var isTransfer = tx.type === 'transfer';
    var from = maps.accounts[tx.accountId];
    var to = tx.toAccountId ? maps.accounts[tx.toAccountId] : null;
    var lines = [
      ['分类', isTransfer ? '转账' : categoryName(tx, maps)],
      ['账户', isTransfer
        ? (from ? from.name : '—') + ' → ' + (to ? to.name : '—')
        : (from ? from.name : '—')],
      ['时间', String(tx.date || '') + (tx.time ? ' ' + String(tx.time) : '')]
    ];

    if (tx.note) { lines.push(['备注', String(tx.note)]); }
    if (Array.isArray(tx.tags) && tx.tags.length) { lines.push(['标签', '#' + tx.tags.join(' #')]); }
    var reimburseState = tx.type === 'expense' ? String(tx.reimburse || 'none') : 'none';
    if (reimburseState === 'pending' || reimburseState === 'done') {
      lines.push(['报销', reimburseState === 'done' ? '已报销' : '待报销（垫付）']);
    }
    var list = el('div', { className: 's-ledger-detail__list' });
    lines.forEach(function (pair) {
      var row = el('div', { className: 's-ledger-detail__row' });
      row.appendChild(el('span', { className: 's-ledger-detail__key', text: pair[0] }));
      var value = el('span', {
        className: 's-ledger-detail__val' + (pair[0] === '备注' ? ' s-ledger-detail__val--note' : ''),
        text: pair[1]
      });
      row.appendChild(value);

      if (pair[0] === '报销') {
        var act = el('button', {
          className: 's-ledger-detail__act',
          type: 'button',
          text: reimburseState === 'done' ? '撤销' : '标记已报销'
        });
        act.addEventListener('click', function () {
          setReimburseState(st, tx, reimburseState === 'done' ? 'pending' : 'done');
        });
        row.appendChild(act);
      }
      list.appendChild(row);
    });
    body.appendChild(list);

    var photoArea = attachDetailPhotos(st, tx, list, body);

    photoDetailOpen = false;
    sheet.open({
      title: '这笔流水',
      content: body,
      onClose: function (reason) {
        photoDetailOpen = false;
        flushPhotoUrls();
        if (reason === 'replaced' || reason === 'route') { st.detailAction = false; return; }
        if (st.detailAction) { st.detailAction = false; return; }
        clearDetailParam(st);
      },
      actions: [
        { label: '取消', kind: 'text' },
        {
          label: '复制为新记录',
          kind: 'default',
          onClick: function () { copyTx(st, tx); }
        },
        {
          label: '编辑',
          kind: 'default',
          onClick: function () {
            st.detailAction = true;
            navigate(st, '#/add?id=' + encodeURIComponent(String(tx.id || '')));
          }
        },
        {
          label: '删除',
          kind: 'danger',
          onClick: function () {
            st.detailAction = true;
            attemptDelete(st, tx, 'detail');
          }
        }
      ]
    });
    photoDetailOpen = !!photoArea && photoIdList(tx).length > 0;
  }

  /* 长按沿用同一张详情面板 */
  function openActionSheet(st, tx) {
    openDetailSheet(st, tx);
  }

  function copyTx(st, tx) {
    var app = appApi();
    var commit = st.ctx && typeof st.ctx.commit === 'function' ? st.ctx.commit : (app && app.commit);
    if (typeof commit !== 'function') {
      toast('复制失败，请重试', { type: 'danger' });
      return;
    }

    var todayValue = today();
    var source = assign({}, tx, {
      id: undefined,
      date: todayValue,
      time: dates && typeof dates.nowTime === 'function' ? dates.nowTime() : '',
      deleted: false,
      deletedAt: null,
      reimburse: tx.type === 'expense' && tx.reimburse === 'pending' ? 'pending' : 'none'
    });

    source.photoIds = [];
    var entity = null;
    if (schema && typeof schema.createTransaction === 'function') {
      entity = schema.createTransaction(source);
    }
    if (!entity) {
      toast('复制失败，请重试', { type: 'danger' });
      return;
    }

    try { entity.photoIds = []; } catch (error) {  }
    commit(function (working) {
      var list = working && working.transactions ? working.transactions : null;
      if (!list) { return { abort: true, code: 'E_STORE_TX', message: messageOf('E_STORE_TX') }; }
      list.push(entity);
      return { value: { id: entity.id } };
    }, { label: '复制流水' }).then(function (result) {
      if (!result || !result.ok) {
        toast(messageOf(result && result.code, result && result.message), { type: 'danger' });
        return;
      }
      toast('已复制为新记录', {
        type: 'success',
        action: {
          label: '撤销',
          onClick: function () {
            if (app && typeof app.undo === 'function') { app.undo(); }
          }
        }
      });
    }, function () {
      toast('复制失败，请重试', { type: 'danger' });
    });
  }

  function setReimburseState(st, tx, next) {
    var app = appApi();
    var commit = (st && st.ctx && typeof st.ctx.commit === 'function') ? st.ctx.commit : (app && app.commit);
    if (typeof commit !== 'function' || !tx || !tx.id) {
      toast('操作失败，请重试', { type: 'danger' });
      return Promise.resolve(false);
    }
    var nowIso = dates && typeof dates.nowIso === 'function' ? dates.nowIso() : new Date().toISOString();
    var txId = String(tx.id);
    var pending = commit(function (working) {
      var list = working && working.transactions ? working.transactions : null;
      if (!list) { return { abort: true, code: 'E_STORE_TX' }; }
      for (var i = 0; i < list.length; i += 1) {
        if (list[i] && list[i].id === txId) {
          list[i].reimburse = next;
          list[i].reimburseAt = next === 'done' ? nowIso : (list[i].reimburseAt || null);
          return { value: { id: txId } };
        }
      }
      return { abort: true, code: 'E_TX_NOT_FOUND' };
    }, { label: next === 'done' ? '标记已报销' : '撤销报销' });
    return Promise.resolve(pending).then(function (result) {
      if (!result || !result.ok) {
        toast('操作失败，请重试', { type: 'danger' });
        return false;
      }
      toast(next === 'done' ? '已标记报销' : '已撤销报销', {
        type: 'success',
        action: {
          label: '撤销',
          onClick: function () { if (app && typeof app.undo === 'function') { app.undo(); } }
        }
      });
      if (sheetApi() && typeof sheetApi().close === 'function') { sheetApi().close('reimburse'); }
      return true;
    }, function () {
      toast('操作失败，请重试', { type: 'danger' });
      return false;
    });
  }

  /* ---------------- M6：删除两段式（先确认，再软删）---------------- */

  function deleteAmountText(tx) {
    var cents = Math.abs(Number(tx && tx.amountCents) || 0);
    if (tx && tx.type === 'income') { return '+' + fmt(cents); }
    if (tx && tx.type === 'transfer') { return fmt(cents); }
    return '-' + fmt(cents);
  }

  function attemptDelete(st, tx, source) {
    var sheet = sheetApi();
    if (!sheet || typeof sheet.open !== 'function' || !tx) { return; }
    var category = tx.type === 'transfer' ? '转账' : categoryName(tx, st.maps);
    var body = el('div', { className: 's-ledger-delete' });
    body.appendChild(el('p', {
      className: 's-ledger-delete__target',
      text: category + ' ' + deleteAmountText(tx)
    }));
    body.appendChild(el('p', {
      className: 's-ledger-delete__hint',
      text: '删除后 5 秒内可以撤销'
    }));

    var busy = false;
    var settled = false;
    var reopenDetail = false;
    var handle = null;

    function setBusy(on) {
      busy = on;
      if (!handle || !handle.element || typeof handle.element.querySelectorAll !== 'function') { return; }
      var buttons = handle.element.querySelectorAll('.c-btn');
      for (var i = 0; i < buttons.length; i += 1) {
        buttons[i].disabled = on === true;
        if (on) { buttons[i].setAttribute('aria-disabled', 'true'); }
        else { buttons[i].removeAttribute('aria-disabled'); }
      }
    }

    handle = sheet.open({
      title: '删除这条记录？',
      content: body,
      className: 's-ledger-delete-sheet',
      onClose: function (reason) {
        if (settled || busy) { return; }
        if (st) { st.detailAction = false; }
        if (reopenDetail) {

          reopenDetail = false;
          if (st && !st.dead) { openDetailSheet(st, tx); }
          return;
        }
        if (reason === 'replaced' || reason === 'route') { return; }

        clearDetailParam(st);
      },
      actions: [
        {
          label: '取消',
          kind: 'text',
          onClick: function () { return busy ? false : true; }
        },
        {
          label: '删除',
          kind: 'danger',
          onClick: function () {
            if (busy) { return false; }
            setBusy(true);
            doDelete({ txId: tx.id, st: st, source: source }).then(function (result) {
              if (result && result.ok) {
                settled = true;
                if (st) { st.detailAction = false; }
                if (handle && typeof handle.close === 'function') { handle.close('deleted'); }
                return;
              }

              setBusy(false);
              if (source === 'detail' && st && !st.dead) {
                reopenDetail = true;
                if (handle && typeof handle.close === 'function') { handle.close('failed'); }
              }
            });
            return false;
          }
        }
      ]
    });
    setBusy(false);
  }

  function doDelete(options) {
    var opts = options || {};
    var txId = String(opts.txId || '');
    var st = opts.st || live;
    var app = appApi();
    var commit = st && st.ctx && typeof st.ctx.commit === 'function' ? st.ctx.commit : (app && app.commit);
    if (typeof commit !== 'function') {
      toast('删除失败，请重试', { type: 'danger' });
      return Promise.resolve({ ok: false, code: 'E_COMMIT' });
    }
    var nowIso = dates && typeof dates.nowIso === 'function' ? dates.nowIso() : new Date().toISOString();
    var hadDetail = !!(st && st.detailParam);

    var pending;
    try {
      pending = commit(function (working) {
        var list = working && working.transactions ? working.transactions : null;
        if (!list) { return { abort: true, code: 'E_STORE_TX', message: messageOf('E_STORE_TX') }; }
        var target = null;
        for (var i = 0; i < list.length; i += 1) {
          if (list[i] && list[i].id === txId) { target = list[i]; break; }
        }
        if (!target || target.deleted === true) {
          return { abort: true, code: 'E_TX_NOT_FOUND', message: '记录已删除或不存在' };
        }
        if (schema && typeof schema.normalizeTransaction === 'function') {
          var patch = {};
          var keys = Object.keys(target);
          for (var k = 0; k < keys.length; k += 1) { patch[keys[k]] = target[keys[k]]; }
          patch.deleted = true;
          patch.deletedAt = nowIso;
          patch.updatedAt = nowIso;

          list[i] = schema.normalizeTransaction(patch, nowIso);
        } else {
          target.deleted = true;
          target.deletedAt = nowIso;
          target.updatedAt = nowIso;
        }
        return { value: { id: txId } };
      }, { label: '删除流水' });
    } catch (error) {
      toast('删除失败，请重试', { type: 'danger' });
      return Promise.resolve({ ok: false, code: 'E_COMMIT' });
    }

    return Promise.resolve(pending).then(function (result) {
      if (!result || !result.ok) {
        var text = result && result.code === 'E_TX_NOT_FOUND'
          ? '记录已删除或不存在'
          : messageOf(result && result.code, result && result.message);
        toast(text, { type: 'danger' });
        return { ok: false, code: result && result.code };
      }
      toast('已删除', {
        type: 'success',
        action: {
          label: '撤销',
          onClick: function () {
            if (app && typeof app.undo === 'function') {
              var undone = app.undo();

              if (undone && typeof undone.then === 'function') {
                undone.then(function () { if (st && !st.dead) { paint(st); } }, function () {  });
              } else if (st && !st.dead) {
                paint(st);
              }
            }
          }
        }
      });

      if (hadDetail) { clearDetailParam(st); }
      else if (st && !st.dead) { paint(st); }
      return { ok: true };
    }, function () {
      toast('删除失败，请重试', { type: 'danger' });
      return { ok: false, code: 'E_COMMIT' };
    });
  }

  function setMonth(st, month, scrollTop) {
    if (!isValidMonth(month) || month === st.month) {
      if (isValidMonth(month) && scrollTop) { scrollToTop(st); }
      return;
    }
    st.month = month;
    if (st.nodes.monthText) { st.nodes.monthText.textContent = monthLabel(month); }
    paint(st);
    if (scrollTop) { scrollToTop(st); }
  }

  function scrollToTop(st) {
    var scroller = st.scroller || (st.root.closest ? st.root.closest('.app-screen') : null);
    if (scroller) { scroller.scrollTop = 0; }
  }

  function openMonthSheet(st) {
    var sheet = sheetApi();
    if (!sheet || typeof sheet.open !== 'function') { return; }
    var viewYear = Number(String(st.month).split('-')[0]);
    var content = el('div', { className: 's-ledger-monthgrid' });
    var head = el('div', { className: 's-ledger-monthgrid__head' });
    var prevY = iconButton('s-ledger-arrow', 'chevron-left', '上一年');
    var nextY = iconButton('s-ledger-arrow', 'chevron-right', '下一年');
    var yearLabel = el('span', { className: 's-ledger-monthgrid__year u-tabular', text: String(viewYear) + '年' });
    head.appendChild(prevY);
    head.appendChild(yearLabel);
    head.appendChild(nextY);
    content.appendChild(head);
    var grid = el('div', { className: 's-ledger-monthgrid__grid' });
    content.appendChild(grid);
    var handle = sheet.open({
      title: '选择月份',
      content: content,
      actions: [{ label: '取消', kind: 'text' }]
    });

    function draw() {
      yearLabel.textContent = String(viewYear) + '年';
      clearNode(grid);
      for (var m = 1; m <= 12; m += 1) {
        var value = viewYear + '-' + pad2(m);
        var cell = el('button', {
          className: 's-ledger-monthgrid__cell',
          type: 'button',
          dataset: { month: value },
          text: String(m) + '月'
        });
        if (value === st.month) { cell.classList.add('is-active'); }
        (function (target) {
          cell.addEventListener('click', function () {
            if (handle && typeof handle.close === 'function') { handle.close(); }
            setMonth(st, target, true);
          });
        })(value);
        grid.appendChild(cell);
      }
    }
    prevY.addEventListener('click', function () { viewYear -= 1; draw(); });
    nextY.addEventListener('click', function () { viewYear += 1; draw(); });
    draw();
  }

  function setType(st, type) {
    if (TYPE_KEYS.indexOf(type) < 0 || st.type === type) { return; }
    st.type = type;
    paint(st);
  }

  function clearFilters(st, includeQuery) {
    st.type = 'all';
    st.reimburseOnly = false;
    st.day = '';
    st.categoryIds = [];
    st.minCents = null;
    st.maxCents = null;
    if (includeQuery) {
      st.query = '';
      if (st.nodes.input) { st.nodes.input.value = ''; }
      syncCancel(st);
    }
    paint(st);
  }

  function openFilterSheet(st, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var sheet = sheetApi();
    if (!sheet || typeof sheet.open !== 'function') { return; }
    var draft = {
      type: st.type,
      categoryIds: st.categoryIds.slice(0),
      minCents: st.minCents,
      maxCents: st.maxCents
    };
    var content = el('div', { className: 's-ledger-filterpane' });

    var typeGroup = el('section', { className: 's-ledger-fgroup' });
    typeGroup.appendChild(el('h3', { className: 's-ledger-fgroup__title', text: '类型' }));
    var seg = el('div', { className: 's-ledger-fseg', role: 'group', 'aria-label': '类型' });
    var segNodes = {};
    TYPE_KEYS.forEach(function (key) {
      var item = el('button', {
        className: 's-ledger-fseg__item',
        type: 'button',
        dataset: { type: key },
        'aria-pressed': key === draft.type ? 'true' : 'false',
        text: TYPE_LABEL[key]
      });
      if (key === draft.type) { item.classList.add('is-active'); }
      item.addEventListener('click', function () {
        draft.type = key;
        Object.keys(segNodes).forEach(function (name) {
          var active = name === key;
          segNodes[name].classList.toggle('is-active', active);
          segNodes[name].setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        paintCategories();
      });
      segNodes[key] = item;
      seg.appendChild(item);
    });
    typeGroup.appendChild(seg);
    content.appendChild(typeGroup);

    var categories = rows(st.db, 'categories').filter(function (item) {
      return item && item.hidden !== true && item.deleted !== true;
    });
    var catGroup = el('section', { className: 's-ledger-fgroup' });
    catGroup.appendChild(el('h3', { className: 's-ledger-fgroup__title', text: '分类' }));
    var searchBox = el('div', { className: 's-ledger-fsearch' });
    var catInput = el('input', {
      className: 's-ledger-fsearch__input',
      type: 'search',
      placeholder: '搜索分类',
      'aria-label': '搜索分类',
      autocomplete: 'off'
    });
    searchBox.appendChild(iconNode('search', 14));
    searchBox.appendChild(catInput);
    catGroup.appendChild(searchBox);
    var selectedBox = el('div', { className: 's-ledger-fchips s-ledger-fchips--selected' });
    catGroup.appendChild(selectedBox);
    var catBox = el('div', { className: 's-ledger-fchips s-ledger-fchips--cats' });
    catGroup.appendChild(catBox);
    var expandBtn = el('button', { className: 's-ledger-fexpand', type: 'button', text: '展开全部' });
    catGroup.appendChild(expandBtn);
    content.appendChild(catGroup);

    function frequentCategoryIds() {
      var ids = [];
      var seen = {};
      var app = appApi();
      var prefs = app && app.prefs ? app.prefs : null;
      if (prefs && typeof prefs.get === 'function') {
        var favs = prefs.get('favoriteCategoryIds', []);
        for (var f = 0; f < (favs || []).length; f += 1) {
          if (favs[f] && !seen[favs[f]]) { seen[favs[f]] = true; ids.push(String(favs[f])); }
        }
      }
      var counts = {};
      for (var i = 0; i < st.all.length; i += 1) {
        var tx = st.all[i];
        if (!tx || !tx.categoryId) { continue; }
        counts[tx.categoryId] = (counts[tx.categoryId] || 0) + 1;
      }
      var ranked = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
      for (var r = 0; r < ranked.length; r += 1) {
        if (!seen[ranked[r]]) { seen[ranked[r]] = true; ids.push(ranked[r]); }
      }
      return ids;
    }

    var expanded = false;
    var keyword = '';
    var FREQ_SHOW = 12;

    function poolOf() {
      return categories.filter(function (cat) {
        if (draft.type !== 'all' && cat.kind !== draft.type) { return false; }
        if (keyword && String(cat.name || '').indexOf(keyword) < 0) { return false; }
        return true;
      });
    }

    function catChip(cat) {
      var on = draft.categoryIds.indexOf(cat.id) >= 0;
      var chip = el('button', {
        className: 's-ledger-fchip' + (on ? ' is-active' : ''),
        type: 'button',
        'aria-pressed': on ? 'true' : 'false',
        text: String(cat.name || '未命名')
      });
      chip.addEventListener('click', function () {
        var nowOn = draft.categoryIds.indexOf(cat.id) >= 0;
        toggleId(draft.categoryIds, cat.id, !nowOn);
        paintSelected();
        paintCategories();
        syncApply();
      });
      return chip;
    }

    function paintSelected() {
      clearNode(selectedBox);
      selectedBox.hidden = draft.categoryIds.length === 0;
      draft.categoryIds.forEach(function (id) {
        var cat = st.maps.categories[id];
        var chip = el('button', {
          className: 's-ledger-fchip is-active',
          type: 'button',
          'aria-label': '移除分类 ' + (cat && cat.name ? cat.name : id)
        }, [
          el('span', { text: cat && cat.name ? String(cat.name) : id }),

          (function () {
            var x = el('span', { className: 's-ledger-fchip__x' });
            var ico = iconNode('close', 14);
            if (ico) { x.appendChild(ico); } else { x.textContent = '×'; }
            return x;
          }())
        ]);
        chip.addEventListener('click', function () {
          toggleId(draft.categoryIds, id, false);
          paintSelected();
          paintCategories();
          syncApply();
        });
        selectedBox.appendChild(chip);
      });
    }

    function paintCategories() {
      clearNode(catBox);
      var pool = poolOf();
      if (!pool.length) {
        catBox.appendChild(el('p', {
          className: 's-ledger-fempty',
          text: keyword ? '没有叫「' + keyword + '」的分类' : '这个类型还没有分类'
        }));
        expandBtn.hidden = true;
        return;
      }
      if (expanded || keyword) {
        [['自定义分类', false], ['系统分类', true]].forEach(function (pair) {
          var list = pool.filter(function (cat) { return (cat.system === true) === pair[1]; });
          if (!list.length) { return; }
          catBox.appendChild(el('p', { className: 's-ledger-fgrouplabel', text: pair[0] }));
          list.forEach(function (cat) { catBox.appendChild(catChip(cat)); });
        });
        expandBtn.hidden = true;
        return;
      }
      var freq = frequentCategoryIds();
      var ordered = [];
      var seenIds = {};
      freq.forEach(function (id) {
        for (var i = 0; i < pool.length; i += 1) {
          if (pool[i].id === id && !seenIds[id]) { seenIds[id] = true; ordered.push(pool[i]); }
        }
      });
      pool.forEach(function (cat) {
        if (!seenIds[cat.id]) { seenIds[cat.id] = true; ordered.push(cat); }
      });
      var shown = ordered.slice(0, FREQ_SHOW);
      shown.forEach(function (cat) { catBox.appendChild(catChip(cat)); });
      expandBtn.hidden = ordered.length <= FREQ_SHOW;
    }

    expandBtn.addEventListener('click', function () {
      expanded = true;
      paintCategories();
    });
    catInput.addEventListener('input', function () {
      keyword = String(catInput.value || '').trim();
      paintCategories();
    });

    var rangeGroup = el('section', { className: 's-ledger-fgroup' });
    rangeGroup.appendChild(el('h3', { className: 's-ledger-fgroup__title', text: '金额区间（元）' }));
    var range = el('div', { className: 's-ledger-frange' });
    var minInput = el('input', {
      className: 's-ledger-frange__input',
      type: 'text',
      inputmode: 'decimal',
      placeholder: '最低',
      'aria-label': '最低金额',
      value: draft.minCents === null ? '' : String(draft.minCents / 100)
    });
    var maxInput = el('input', {
      className: 's-ledger-frange__input',
      type: 'text',
      inputmode: 'decimal',
      placeholder: '最高',
      'aria-label': '最高金额',
      value: draft.maxCents === null ? '' : String(draft.maxCents / 100)
    });
    range.appendChild(minInput);
    range.appendChild(el('span', { className: 's-ledger-frange__sep', text: '\u2013' }));
    range.appendChild(maxInput);
    rangeGroup.appendChild(range);
    content.appendChild(rangeGroup);

    var handle = sheet.open({
      title: '筛选',
      content: content,
      actions: [
        {
          label: '清空',
          kind: 'text',
          onClick: function () {
            if (handle && typeof handle.close === 'function') { handle.close(); }
            clearFilters(st, true);
          }
        },
        {
          label: '应用',
          kind: 'primary',
          onClick: function () {
            var min = parseYuan(minInput.value);
            var max = parseYuan(maxInput.value);
            if (min !== null && max !== null && min > max) {
              var swap = min;
              min = max;
              max = swap;
            }
            draft.minCents = min;
            draft.maxCents = max;
            st.type = draft.type;
            st.categoryIds = draft.categoryIds.slice(0);
            st.minCents = draft.minCents;
            st.maxCents = draft.maxCents;
            paint(st);
            scrollToTop(st);
          }
        }
      ]
    });

    var applyBtn = null;
    if (handle && handle.element) {
      applyBtn = handle.element.querySelector('.c-sheet__footer .c-btn--primary');
    }
    function syncApply() {
      if (!applyBtn) { return; }
      var n = draft.categoryIds.length +
        (draft.type !== 'all' ? 1 : 0) +
        ((draft.minCents !== null || draft.maxCents !== null) ? 1 : 0);
      applyBtn.textContent = n > 0 ? '应用（' + n + '）' : '应用';
    }
    paintSelected();
    paintCategories();
    syncApply();

    if (opts.focusCategory) {
      global.setTimeout(function () {
        if (st.dead) { return; }
        try {
          if (typeof catGroup.scrollIntoView === 'function') { catGroup.scrollIntoView({ block: 'center' }); }
        } catch (error) {  }
        if (typeof catInput.focus === 'function') { catInput.focus(); }
      }, 0);
    }
    return handle;
  }

  function toggleId(list, id, next) {
    var index = list.indexOf(id);
    if (next && index < 0) { list.push(id); }
    if (!next && index >= 0) { list.splice(index, 1); }
  }

  function renderSummary(st) {
    if (st && st.nodes && st.nodes.statText && !st.nodes.statText.textContent) {
      st.nodes.statText.textContent = '统计';
    }
  }

  function renderChips(st) {
    var nodes = st.nodes.chipNodes;
    var keys = Object.keys(nodes);
    for (var i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      var active = st.type === key;
      nodes[key].classList.toggle('is-active', active);
      nodes[key].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    if (st.nodes.reimburseChip) {
      var flagOn = st.reimburseOnly === true;
      st.nodes.reimburseChip.classList.toggle('is-active', flagOn);
      st.nodes.reimburseChip.setAttribute('aria-pressed', flagOn ? 'true' : 'false');
    }
    var count = filterCount(st);
    st.nodes.filterBtn.classList.toggle('is-active', count > 0);
    st.nodes.badge.textContent = String(count);
    st.nodes.badge.classList.toggle('is-hidden', count === 0);
    renderActiveChips(st);
  }

  function renderActiveChips(st) {
    var row = st.nodes.activeRow;
    if (!row) { return; }
    clearNode(row);
    var defs = [];
    if (st.day) {
      defs.push({ key: 'day', label: dates && typeof dates.formatHuman === 'function' ? dates.formatHuman(st.day) : st.day });
    }
    if (st.reimburseOnly) {
      defs.push({ key: 'reimburse', label: '待报销' });
    }
    if (st.categoryIds.length) {
      var cat = st.maps.categories[st.categoryIds[0]];
      defs.push({
        key: 'categories',
        label: st.categoryIds.length === 1
          ? (cat && cat.name ? String(cat.name) : '1 个分类')
          : st.categoryIds.length + ' 个分类'
      });
    }
    if (st.minCents !== null || st.maxCents !== null) {
      var minText = st.minCents === null ? '0' : String(st.minCents / 100);
      var maxText = st.maxCents === null ? '∞' : String(st.maxCents / 100);
      defs.push({ key: 'range', label: '¥' + minText + '–' + maxText });
    }
    if (!defs.length) {
      row.hidden = true;
      return;
    }
    row.hidden = false;
    defs.forEach(function (def) {
      var chip = el('button', {
        className: 's-ledger-achip',
        type: 'button',
        'aria-label': '移除筛选 ' + def.label
      }, [
        el('span', { className: 's-ledger-achip__text', text: def.label }),

        (function () {
          var x = el('span', { className: 's-ledger-achip__x' });
          var ico = iconNode('close', 14);
          if (ico) { x.appendChild(ico); } else { x.textContent = '×'; }
          return x;
        }())
      ]);
      chip.addEventListener('click', function () {
        if (st.dead) { return; }
        removeFilterKey(st, def.key);
      });
      row.appendChild(chip);
    });
    var clear = el('button', {
      className: 's-ledger-achip s-ledger-achip--clear',
      type: 'button',
      text: '清除全部'
    });
    clear.addEventListener('click', function () {
      if (st.dead) { return; }
      clearFilters(st, true);
    });
    row.appendChild(clear);
  }

  function removeFilterKey(st, key) {
    if (key === 'day') { st.day = ''; }
    else if (key === 'reimburse') { st.reimburseOnly = false; }
    else if (key === 'categories') { st.categoryIds = []; }
    else if (key === 'range') { st.minCents = null; st.maxCents = null; }
    paint(st);
  }

  function openSearch(st) {
    if (st.dead || !st.nodes.search) { return; }
    var wasOpen = st.nodes.search.classList.contains('is-open');
    st.nodes.search.classList.add('is-open');

    if (!wasOpen) { scheduleMeasure(st); }
  }

  function syncCancel(st) {
    if (!st.nodes.cancel) { return; }
    var focused = document.activeElement === st.nodes.input;
    var open = !!st.query || focused || (st.nodes.search && st.nodes.search.classList.contains('is-open'));
    st.nodes.cancel.classList.toggle('is-hidden', !open);
    st.nodes.search && st.nodes.search.classList.toggle('is-active', open);
    if (!open) {
      var wasOpen = !!(st.nodes.search && st.nodes.search.classList.contains('is-open'));
      st.nodes.search && st.nodes.search.classList.remove('is-open');

      if (wasOpen) { scheduleMeasure(st); }
    }
  }

  function titleParts(st) {
    var parts = [];
    if (st.query) { parts.push('\u201c' + st.query + '\u201d'); }
    if (st.type !== 'all') { parts.push(TYPE_LABEL[st.type]); }
    if (st.categoryIds.length === 1) {
      var cat = st.maps.categories[st.categoryIds[0]];
      parts.push(cat && cat.name ? String(cat.name) : '1 个分类');
    } else if (st.categoryIds.length > 1) {
      parts.push(st.categoryIds.length + ' 个分类');
    }
    if (st.minCents !== null || st.maxCents !== null) {
      var minText = st.minCents === null ? '0' : String(st.minCents / 100);
      var maxText = st.maxCents === null ? '\u221e' : String(st.maxCents / 100);
      parts.push('\u00a5' + minText + '\u2013' + maxText);
    }
    parts.push(st.month === monthOf(today()) ? '本月' : monthLabel(st.month));
    return parts;
  }

  function titleOf(st) {
    if (!hasFilters(st)) { return '明细'; }
    var text = titleParts(st).join(' \u00b7 ');
    if (text.length > TITLE_MAX) { text = text.slice(0, TITLE_MAX) + '\u2026'; }
    return text;
  }

  function applyTitle(st, text) {
    if (!st.ctx || typeof st.ctx.setTitle !== 'function') { return; }
    st.ctx.setTitle(text);
  }

  function syncTitle(st) {

    if (st && st.embedded === true) { return; }
    var text = titleOf(st);
    applyTitle(st, text);

    global.setTimeout(function () {
      if (st.dead) { return; }
      var route = XZB.router && XZB.router.current ? XZB.router.current() : null;
      if (!route || route.view !== 'ledger') { return; }
      applyTitle(st, text);
    }, 0);
  }

  function measureSticky(st) {
    if (!st || !st.nodes) { return; }
    var stickyTop = 0;
    if (st.nodes.sticky && typeof global.getComputedStyle === 'function') {
      try { stickyTop = parseFloat(global.getComputedStyle(st.nodes.sticky).top) || 0; } catch (error) { stickyTop = 0; }
    } else if (st.opts && typeof st.opts.stickyTop === 'number' && isFinite(st.opts.stickyTop)) {
      stickyTop = st.opts.stickyTop;
    } else {
      var scroller = st.scroller;
      var nav = scroller && scroller.querySelector ? scroller.querySelector('.app-nav') : null;
      stickyTop = nav ? nav.offsetHeight : 0;
    }
    var stickyHeight = st.nodes.sticky ? st.nodes.sticky.offsetHeight : 0;
    st.stickTop = stickyTop + stickyHeight;
    if (!st.nodes.days) { return; }
    var heads = st.nodes.days.querySelectorAll('.s-ledger-day__head');
    for (var i = 0; i < heads.length; i += 1) {
      heads[i].style.top = String(st.stickTop) + 'px';
    }
  }

  function syncStuck(st) {
    if (!st || st.dead || !st.nodes || !st.nodes.days) { return; }
    var heads = st.nodes.days.querySelectorAll('.s-ledger-day__head');
    var states = [];
    var i;
    for (i = 0; i < heads.length; i += 1) {
      var top = parseFloat(heads[i].style.top);
      if (!isFinite(top)) { continue; }
      states.push({ head: heads[i], stuck: heads[i].getBoundingClientRect().top <= top + 1 });
    }
    for (i = 0; i < states.length; i += 1) {
      states[i].head.classList.toggle('is-stuck', states[i].stuck);
    }
  }

  function scheduleMeasure(st) {
    var tries = 0;
    function tick() {
      if (st.dead) { return; }
      measureSticky(st);
      tries += 1;
      var ready = !!(st.nodes.sticky && st.nodes.sticky.offsetHeight > 0);
      if (!ready && tries < 10) { global.setTimeout(tick, 40); }
    }
    global.setTimeout(tick, 0);
  }

  function appendPage(st) {
    var days = st.nodes.days;
    if (!days) { return 0; }
    var end = Math.min(st.filtered.length, st.page * PAGE_SIZE);
    if (end <= st.rendered) { return 0; }
    var start = st.rendered;
    var fragment = frag();
    var currentRows = null;
    var currentDate = '';
    var lastGroup = days.lastElementChild;
    if (st.rendered > 0 && lastGroup && lastGroup.getAttribute('data-day') === st.filtered[start].date) {
      currentDate = st.filtered[start].date;
      currentRows = lastGroup.__rows || lastGroup.lastElementChild;
    }
    var added = 0;
    for (var i = start; i < end; i += 1) {
      var tx = st.filtered[i];
      var date = String(tx.date || '');
      if (date !== currentDate || !currentRows) {
        var group = buildDayGroup(st, date, st.dayTotals[date]);
        fragment.appendChild(group);
        currentDate = date;
        currentRows = group.__rows;
      }
      currentRows.appendChild(buildItem(st, tx));
      added += 1;
    }
    days.appendChild(fragment);
    st.rendered = end;

    var refs = st.photoRows.splice(0);
    loadPhotosForRows(st, refs);
    return added;
  }

  function loadMore(st) {
    if (st.dead) { return; }
    if (st.rendered >= st.filtered.length) { updateMore(st); return; }
    st.page += 1;
    appendPage(st);
    updateMore(st);
  }

  function updateMore(st) {
    if (!st.nodes.more) { return; }
    if (!st.filtered.length) {
      st.nodes.more.classList.add('is-hidden');
      return;
    }
    st.nodes.more.classList.remove('is-hidden');
    var remain = st.filtered.length - st.rendered;
    if (remain > 0) {
      st.nodes.moreBtn.disabled = false;
      st.nodes.moreBtn.classList.remove('is-disabled');

      if (st.rendered >= MAX_AUTO_ROWS) {
        st.nodes.moreBtn.textContent = '继续加载（还有 ' + remain + ' 笔）';
        if (st.nodes.moreHint) { st.nodes.moreHint.textContent = '已显示 ' + st.rendered + ' 笔，继续加载或缩小筛选范围'; }
      } else {
        st.nodes.moreBtn.textContent = '加载更多（还有 ' + remain + ' 笔）';
        if (st.nodes.moreHint) { st.nodes.moreHint.textContent = ''; }
      }
    } else {
      st.nodes.moreBtn.disabled = true;
      st.nodes.moreBtn.classList.add('is-disabled');
      st.nodes.moreBtn.textContent = '没有更多了';
    }
  }

  function raf(fn) {
    if (global.requestAnimationFrame) { return global.requestAnimationFrame(fn); }
    return global.setTimeout(fn, 16);
  }

  function consumeDetailParam(st) {
    if (!st || st.dead || st.detailConsumed) { return; }
    var params = st.ctx && st.ctx.params ? st.ctx.params : null;
    var raw = params ? params.detail : '';
    if (raw === undefined || raw === null || raw === '') { return; }
    st.detailConsumed = true;
    var txId = String(raw);
    try { txId = decodeURIComponent(txId); } catch (error) {  }
    var db = readDb(st.ctx);
    var list = rows(db, 'transactions');
    var target = null;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && String(list[i].id) === txId && list[i].deleted !== true) { target = list[i]; break; }
    }
    if (!target) {

      st.detailParam = txId;
      toast('记录已删除或不存在', { type: 'danger' });
      clearDetailParam(st);
      return;
    }
    st.detailParam = txId;
    openDetailSheet(st, target);
  }

  function scheduleAfterPaint(st) {
    var token = st.renderToken;
    var attempts = 0;
    function tick() {
      if (!st || st.dead || st.renderToken !== token) { return; }
      if (!st.root || st.root.isConnected !== true) {
        attempts += 1;
        if (attempts < 30) { raf(tick); }
        return;
      }
      flushPhotoUrls();
      consumeDetailParam(st);
    }
    raf(tick);
  }

  function paint(st) {
    if (st.dead) { return; }

    syncActivebar(st);

    st.renderToken += 1;
    st.photoRows.length = 0;
    st.maps = {
      categories: indexById(rows(st.db, 'categories')),
      accounts: indexById(rows(st.db, 'accounts'))
    };
    st.filtered = applyFilters(st);

    if (st.nodes.scopeBox) {
      st.nodes.scopeBox.hidden = !String(st.query || '').trim();
      if (!String(st.query || '').trim()) { st.scopeAll = false; }
    }
    st.dayTotals = dayTotalsOf(st.filtered);
    st.page = 1;
    st.rendered = 0;
    st.openItem = null;
    clearNode(st.nodes.days);
    flushPhotoUrls();
    renderSummary(st);
    renderChips(st);
    syncTitle(st);
    savePersisted(st);
    rememberState(st);
    if (!st.filtered.length) {
      st.nodes.days.appendChild(buildEmpty(st, hasFilters(st)));
      updateMore(st);
      notifyMonth(st);
      scheduleMeasure(st);
      scheduleAfterPaint(st);
      return;
    }
    appendPage(st);
    updateMore(st);
    notifyMonth(st);
    scheduleMeasure(st);
    scheduleAfterPaint(st);
  }

  function bindSearch(st) {
    var input = st.nodes.input;
    var cancel = st.nodes.cancel;
    var timer = 0;

    input.addEventListener('input', function () {
      if (timer) { global.clearTimeout(timer); }
      timer = global.setTimeout(function () {
        timer = 0;
        if (st.dead) { return; }
        st.query = String(input.value || '').trim();
        syncCancel(st);
        paint(st);
      }, SEARCH_DEBOUNCE);
    });
    input.addEventListener('focus', function () {
      st.nodes.search && st.nodes.search.classList.add('is-active');
      cancel.classList.remove('is-hidden');
    });
    input.addEventListener('blur', function () { syncCancel(st); });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      } else if (event.key === 'Escape') {
        input.value = '';
        st.query = '';
        syncCancel(st);
        paint(st);
      }
    });
    cancel.addEventListener('click', function () {
      if (timer) { global.clearTimeout(timer); timer = 0; }
      input.value = '';
      st.query = '';
      syncCancel(st);
      paint(st);
      input.blur();
    });
    st.cleanups.push(function () {
      if (timer) { global.clearTimeout(timer); timer = 0; }
    });
    syncCancel(st);
  }

  function bindScroll(st) {
    var tries = 0;
    function pick() {
      if (st.dead) { return null; }
      return st.root && st.root.closest ? st.root.closest('.app-screen') : null;
    }
    function attach(scroller) {
      st.scroller = scroller;
      var ticking = false;
      var request = global.requestAnimationFrame || function (fn) { return global.setTimeout(fn, 16); };

      function onScroll() {
        if (ticking) { return; }
        ticking = true;
        request(function () {
          ticking = false;
          if (st.dead) { return; }

          var remain = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
          if (st.openItem) { closeSwiped(st); }
          syncStuck(st);
          if (remain < LOAD_AHEAD && st.rendered < MAX_AUTO_ROWS) { loadMore(st); }
        });
      }

      scroller.addEventListener('scroll', onScroll, { passive: true });
      st.cleanups.push(function () { scroller.removeEventListener('scroll', onScroll); });

      if (st.embedded) { st.cleanups.push(bindTakeover(st, scroller)); }
    }
    function retry() {
      if (st.dead) { return; }
      var scroller = pick();
      if (scroller) { attach(scroller); return; }
      tries += 1;
      if (tries < 30) { raf(retry); }
    }
    retry();
  }

  function bindResize(st) {
    var timer = 0;
    function onResize() {
      if (timer) { global.clearTimeout(timer); }
      timer = global.setTimeout(function () {
        timer = 0;
        if (st.dead) { return; }
        measureSticky(st);
        syncStuck(st);
      }, 180);
    }

    function onViewport() {
      if (st.dead) { return; }
      measureSticky(st);
    }
    global.addEventListener('resize', onResize);
    var vv = global.visualViewport || null;
    var vvBound = !!(vv && typeof vv.addEventListener === 'function');
    if (vvBound) { vv.addEventListener('resize', onViewport); }

    var observer = null;
    var tries = 0;
    function watchScroller() {
      if (st.dead || observer) { return; }
      var Ctor = global.ResizeObserver;
      if (!Ctor) { return; }
      var scroller = st.scroller || (st.root && st.root.closest ? st.root.closest('.app-screen') : null);
      if (!scroller) {
        tries += 1;
        if (tries < 30) { raf(watchScroller); }
        return;
      }
      try {
        observer = new Ctor(function () { if (!st.dead) { measureSticky(st); } });
        observer.observe(scroller);
      } catch (error) { observer = null; }
    }
    watchScroller();

    st.cleanups.push(function () {
      if (timer) { global.clearTimeout(timer); timer = 0; }
      global.removeEventListener('resize', onResize);
      if (vvBound) { try { vv.removeEventListener('resize', onViewport); } catch (error) {  } }
      if (observer) { try { observer.disconnect(); } catch (error) {  } }
    });
  }

  function bindStickyObserver(st) {
    var Ctor = global.ResizeObserver;
    if (!Ctor || !st.nodes.sticky) { return; }
    var observer = null;
    try {
      observer = new Ctor(function () { if (!st.dead) { measureSticky(st); } });
      observer.observe(st.nodes.sticky);
    } catch (error) { observer = null; }
    if (!observer) { return; }
    st.cleanups.push(function () { try { observer.disconnect(); } catch (error) {  } });
  }

  function teardownState(st) {
    if (!st) { return; }
    st.dead = true;
    var list = st.cleanups || [];
    st.cleanups = [];
    while (list.length) {
      var fn = list.pop();
      try { fn(); } catch (error) {  }
    }
  }

  function destroyScreen(st) {
    if (!st || st.destroyed === true) { return; }
    st.destroyed = true;
    teardownState(st);
    try { flushPhotoUrls(); } catch (error) {  }
    if (live === st) { live = null; }
  }

  function scrollToList(st) {
    if (!st || st.dead) { return; }
    var node = st.root;
    if (!node || typeof node.getBoundingClientRect !== 'function') { return; }
    var scroller = st.scroller || (node.closest ? node.closest('.app-screen') : null);
    if (scroller && typeof scroller.getBoundingClientRect === 'function') {
      var delta = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      if (delta > 0) {
        var max = Math.max(0, (scroller.scrollHeight || 0) - (scroller.clientHeight || 0));
        scroller.scrollTop = Math.min(max, (scroller.scrollTop || 0) + delta);
        return;
      }
    }
    if (typeof node.scrollIntoView === 'function') {
      try { node.scrollIntoView({ block: 'start' }); } catch (error) {  }
    }
  }

  function focusSearch(st) {
    if (!st || st.dead) { return; }
    openSearch(st);
    var input = st.nodes.input;
    if (input && typeof input.focus === 'function') {
      try { input.focus({ preventScroll: false }); } catch (error) { input.focus(); }
    }
    scrollToList(st);
  }

  function toggleReimburse(st) {
    if (!st || st.dead) { return; }
    st.reimburseOnly = st.reimburseOnly !== true;
    if (st.nodes.reimburseChip) {
      st.nodes.reimburseChip.setAttribute('aria-pressed', st.reimburseOnly ? 'true' : 'false');
      st.nodes.reimburseChip.classList.toggle('is-active', st.reimburseOnly);
    }
    paint(st);
    scrollToList(st);
  }

  function buildController(st, opts) {
    var controller = {
      destroy: function () { destroyScreen(st); },
      embedded: st.embedded === true,
      focusSearch: function () { focusSearch(st); },
      openBudgetStatus: function () {

        var handler = opts.onBudgetStatus;
        if (typeof handler !== 'function') { return; }
        handler.call(opts);
      },
      openCategoryFilter: function () {

        if (!st || st.dead) { return; }
        openFilterSheet(st, { focusCategory: true });
      },
      root: st.root,
      scrollToList: function () { scrollToList(st); },
      toggleReimburse: function () { toggleReimburse(st); }
    };

    if (typeof Object.defineProperty === 'function') {
      Object.defineProperty(controller, 'month', {
        enumerable: true,
        configurable: true,
        get: function () { return String(st.month || ''); }
      });
    } else {
      controller.month = String(st.month || '');
    }
    return controller;
  }

  function render(root, ctx, options) {
    if (!root) { return null; }
    var opts = normalizeOptions(options);

    if (live) { teardownState(live); }
    runCleanups();

    flushPhotoUrls();

    mountRoot(root, opts);

    var st = createState(root, ctx, opts);
    live = st;
    st.all = collectAll(st.db, st.bookId);
    st.maps = {
      categories: indexById(rows(st.db, 'categories')),
      accounts: indexById(rows(st.db, 'accounts'))
    };

    var bar = buildHeader(st);
    var scopeBox = buildScope(st);
    var days = buildDays(st);
    var more = buildMore(st);

    root.appendChild(bar);
    root.appendChild(scopeBox);
    root.appendChild(days);
    root.appendChild(more);

    bindSearch(st);
    paint(st);
    bindScroll(st);
    scheduleMeasure(st);
    bindResize(st);
    bindStickyObserver(st);
    st.cleanups.push(function () { st.dead = true; });

    var controller = buildController(st, opts);
    st.controller = controller;

    if (!st.embedded) {
      var app = appApi();
      var prefs = app && app.prefs ? app.prefs : null;
      if (prefs && typeof prefs.get === 'function' && !prefs.get('ledgerHintShown', false)) {
        try { prefs.set('ledgerHintShown', true); } catch (error) {  }
        global.setTimeout(function () {
          if (!st.dead) { toast('点流水看详情 · 左滑可直接编辑 / 删除', { type: 'info' }); }
        }, 600);
      }
    }
    return controller;
  }

  var screen = {
    title: '明细',
    subtitle: '全部流水',
    render: render,

    photoTestKit: {
      photoIdList: photoIdList,
      badgePlan: badgePlan,
      photoSlots: photoSlots,
      ownsUrl: ownsUrl,
      photoUrlOf: photoUrlOf,
      flushPhotoUrls: flushPhotoUrls,
      openViewerFor: openViewerFor,
      attachDetailPhotos: attachDetailPhotos,
      buildItem: buildItem,
      buildDetailPhoto: buildDetailPhoto,
      removePhotoFromTx: removePhotoFromTx,
      photoErrorText: photoErrorText
    }
  };

  XZB.screens.register('ledger', screen);
}(window));
