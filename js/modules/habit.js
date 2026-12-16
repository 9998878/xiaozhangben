/* 小账本 2.0 · js/modules/habit.js —— 习惯记账建议（2.28.10） */
(function (global) {
  'use strict';

  var XZB = global.XZB || (global.XZB = {});
  var Core = XZB.Core || (XZB.Core = {});

  var WINDOW_DAYS = 28;
  var MIN_DAYS = 3;
  var TRIGGER_MINUTES = 90;
  var DISMISS_DAYS = 7;
  var DISMISS_KEY = 'habitDismiss';

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function dayKey(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function addDaysStr(dateStr, n) {
    var d = new Date(String(dateStr) + 'T00:00:00');
    if (isNaN(d.getTime())) { return ''; }
    d.setDate(d.getDate() + n);
    return dayKey(d);
  }

  function minutesOfTime(t) {
    var parts = String(t || '').split(':');
    var h = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    if (!isFinite(h) || !isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) { return -1; }
    return h * 60 + m;
  }

  function circularDiff(a, b) {
    var d = Math.abs(a - b) % 1440;
    return d > 720 ? 1440 - d : d;
  }

  function readDismissed(prefs) {
    var raw = prefs && typeof prefs.get === 'function' ? prefs.get(DISMISS_KEY, null) : null;
    return raw && typeof raw === 'object' ? raw : {};
  }

  function asDate(value) {
    if (value && typeof value.getTime === 'function') { return value; }
    return value == null ? new Date() : new Date(value);
  }

  function suggestHabits(db, prefs, now) {
    try {
      var txs = db && Array.isArray(db.transactions) ? db.transactions : [];
      var nowDate = asDate(now);
      var today = dayKey(nowDate);
      var cutoff = addDaysStr(today, -(WINDOW_DAYS - 1));
      var nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
      var dismissed = readDismissed(prefs);

      var groups = Object.create(null);
      for (var i = 0; i < txs.length; i++) {
        var tx = txs[i];
        if (!tx || tx.deleted === true) { continue; }
        if (tx.type !== 'expense') { continue; }
        if (tx.excludeStats === true) { continue; }
        var catId = typeof tx.categoryId === 'string' ? tx.categoryId : '';
        if (!catId) { continue; }
        var date = typeof tx.date === 'string' ? tx.date : '';
        if (!date || date < cutoff || date > today) { continue; }
        var mins = minutesOfTime(tx.time);
        if (mins < 0) { continue; }
        var key = 'expense:' + catId;
        var g = groups[key];
        if (!g) {
          g = groups[key] = { key: key, categoryId: catId, days: {}, minutes: [], latest: null };
        }

        g.minutes.push(mins);
        if (!g.days[date]) {
          g.days[date] = true;
        }
        if (!g.latest || date > g.latest.date ||
            (date === g.latest.date && String(tx.time || '') > String(g.latest.time || ''))) {
          g.latest = tx;
        }
      }

      var candidates = [];
      Object.keys(groups).forEach(function (k) {
        var g = groups[k];
        var votes = Object.keys(g.days).length;
        if (votes < MIN_DAYS) { return; }
        var hit = false;
        for (var j = 0; j < g.minutes.length; j++) {
          if (circularDiff(nowMinutes, g.minutes[j]) <= TRIGGER_MINUTES) { hit = true; break; }
        }
        if (!hit) { return; }
        var latest = g.latest || {};
        if (latest.date === today) { return; }
        var until = dismissed[g.key];
        if (typeof until === 'string' && until >= today) { return; }
        candidates.push({
          key: g.key,
          type: 'expense',
          categoryId: g.categoryId,
          amountCents: Math.round(Number(latest.amountCents) || 0),
          accountId: typeof latest.accountId === 'string' ? latest.accountId : '',
          note: typeof latest.note === 'string' ? latest.note : '',
          bookId: typeof latest.bookId === 'string' ? latest.bookId : '',
          lastDate: latest.date,
          votes: votes
        });
      });

      if (!candidates.length) { return null; }
      candidates.sort(function (a, b) {
        if (a.lastDate !== b.lastDate) { return a.lastDate < b.lastDate ? 1 : -1; }
        return a.votes < b.votes ? 1 : (a.votes > b.votes ? -1 : 0);
      });
      return candidates[0];
    } catch (error) {
      return null;
    }
  }

  function dismiss(prefs, suggestion, now) {
    try {
      if (!prefs || typeof prefs.set !== 'function' || !suggestion || !suggestion.key) { return; }
      var nowDate = asDate(now);
      var all = readDismissed(prefs);
      all[suggestion.key] = addDaysStr(dayKey(nowDate), DISMISS_DAYS);
      prefs.set(DISMISS_KEY, all);
    } catch (error) {

    }
  }

  Core.habit = Object.freeze({
    suggestHabits: suggestHabits,
    dismiss: dismiss,
    WINDOW_DAYS: WINDOW_DAYS,
    MIN_DAYS: MIN_DAYS,
    TRIGGER_MINUTES: TRIGGER_MINUTES,
    DISMISS_DAYS: DISMISS_DAYS
  });
}(typeof window !== 'undefined' ? window : this));
