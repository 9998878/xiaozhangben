/* 小账本 2.0 · js/modules/ai-insights.js · owner: backend（AI 月度解读 · 第 1 轮：聚合层） */
(function (global) {
  'use strict';

  var XZB = global.XZB || (global.XZB = {});
  XZB.version = XZB.version || '2.2.0';
  var Core = XZB.Core || (XZB.Core = {});
  if (!XZB.core) { XZB.core = Core; }

  var UNCAT_ID = 'ca_other_expense';

  var BUCKET_NECESSARY = [
    'ca_food',
    'ca_home',
    'ca_transport',
    'ca_health',
    'ca_comm',
    'ca_veggie',
    'ca_fruit',
    'ca_daily',
    'ca_repair',
    'ca_elder',
    'ca_kids',
    'ca_auto',

    'ca_express',
    'ca_laundry',
    'ca_bathing',
    'ca_haircut',
    'ca_electricity',
    'ca_settings'
  ];

  var BUCKET_DEVELOPMENT = [
    'ca_study', 'ca_office', 'ca_sports', 'ca_tools',

    'ca_books',
    'ca_aifee',
    'ca_documents'
  ];

  var BUCKET_ENJOYMENT = [
    'ca_fun', 'ca_game', 'ca_snack', 'ca_shopping', 'ca_clothes', 'ca_beauty',
    'ca_socialize', 'ca_social', 'ca_travel', 'ca_smoke', 'ca_lottery',
    'ca_pet', 'ca_digital', 'ca_appliance', 'ca_household', 'ca_family', 'ca_donate',

    'ca_gift_money',
    'ca_gift',
    'ca_topup'
  ];

  var ONE_TIME_SET = { ca_bonus: 1, ca_redpacket: 1, ca_other_income: 1 };

  var STABLE_SET = { ca_salary: 1, ca_parttime: 1, ca_invest: 1 };
  var ONE_TIME_MEDIAN_MULT = 2;
  var ONE_TIME_MEDIAN_MIN = 3;
  var ONE_TIME_MAX = 5;

  var BIG_TX_CENTS = 50000;
  var ANOMALY_DAILY_MULT = 3;
  var ANOMALY_MAX = 5;

  var BUDGET_CHAIN_MONTHS = 2;

  var SMALL_GROUPS = [
    { key: 'milkTea', label: '奶茶', patterns: ['奶茶'] },
    { key: 'takeout', label: '外卖', patterns: ['外卖'] },
    { key: 'taxi', label: '打车', patterns: ['打车'] },

    { key: 'gameTopup', label: '游戏充值', patterns: ['游戏充值'], pinCategoryId: 'ca_game' },
    { key: 'live', label: '直播', patterns: ['直播'] },
    { key: 'blindbox', label: '盲盒', patterns: ['盲盒'] }
  ];

  var TYPE_INCOME = 'income';
  var TYPE_EXPENSE = 'expense';
  var TYPE_TRANSFER = 'transfer';

  var BUFFER_TYPES = { cash: 1, debit: 1, savings: 1, wechat: 1, alipay: 1 };

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function isLeapYear(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

  function daysInMonthOf(y, m) {
    if (m === 2) { return isLeapYear(y) ? 29 : 28; }
    if (m === 4 || m === 6 || m === 9 || m === 11) { return 30; }
    return 31;
  }

  function isValidMonthKey(mk) {
    if (typeof mk !== 'string' || !/^(\d{4})-(\d{2})$/.test(mk)) { return false; }
    var mm = Number(mk.slice(5, 7));
    return mm >= 1 && mm <= 12;
  }

  function isValidDateStr(s) {
    if (typeof s !== 'string' || !/^(\d{4})-(\d{2})-(\d{2})$/.test(s)) { return false; }
    var y = Number(s.slice(0, 4));
    var mm = Number(s.slice(5, 7));
    var dd = Number(s.slice(8, 10));

    return y >= 1000 && mm >= 1 && mm <= 12 && dd >= 1 && dd <= daysInMonthOf(y, mm);
  }

  function shiftMonth(mk, delta) {
    var y = Number(mk.slice(0, 4));
    var mm = Number(mk.slice(5, 7));
    var t = y * 12 + (mm - 1) + delta;
    var ny = Math.floor(t / 12);
    return ny + '-' + pad2(t - ny * 12 + 1);
  }

  function intOf(value) {
    var n = Number(value);
    return isFinite(n) ? Math.round(n) : 0;
  }

  function round1(x) { return Math.round(x * 10) / 10; }

  function pctOf(part, total) {
    return total > 0 ? round1(part / total * 100) : 0;
  }

  function medianOf(sortedAsc) {
    var n = sortedAsc.length;
    if (!n) { return null; }
    var mid = n >> 1;
    return (n % 2 === 1) ? sortedAsc[mid] : (sortedAsc[mid - 1] + sortedAsc[mid]) / 2;
  }

  function todayInfo() {
    var D = XZB.core && XZB.core.dates;
    if (D && typeof D.todayStr === 'function') {
      var s = D.todayStr();
      if (typeof s === 'string' && isValidDateStr(s)) {
        return { month: s.slice(0, 7), day: Number(s.slice(8, 10)) };
      }
    }
    var now = new Date();
    return { month: now.getFullYear() + '-' + pad2(now.getMonth() + 1), day: now.getDate() };
  }

  function pickBucketList(raw, fallback) {
    if (!Array.isArray(raw)) { return fallback.slice(); }
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      if (typeof raw[i] === 'string' && raw[i]) { out.push(raw[i]); }
    }
    return out.length ? out : fallback.slice();
  }

  function resolveBuckets(settings) {
    var override = (settings && typeof settings === 'object' && !Array.isArray(settings))
      ? settings.aiBuckets : null;
    return {
      necessary: pickBucketList(override && override.necessary, BUCKET_NECESSARY),
      development: pickBucketList(override && override.development, BUCKET_DEVELOPMENT),
      enjoyment: pickBucketList(override && override.enjoyment, BUCKET_ENJOYMENT)
    };
  }

  function buildBucketIndex(buckets) {
    var idx = Object.create(null);
    var keys = ['necessary', 'development', 'enjoyment'];
    for (var k = 0; k < keys.length; k++) {
      var list = buckets[keys[k]];
      for (var i = 0; i < list.length; i++) {
        var id = list[i];
        if (id === UNCAT_ID) { continue; }
        if (!idx[id]) { idx[id] = keys[k]; }
      }
    }
    return idx;
  }

  function buildCategoryIndex(categories) {
    var idx = Object.create(null);
    var list = Array.isArray(categories) ? categories : [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c && typeof c.id === 'string' && c.id) { idx[c.id] = c; }
    }
    return idx;
  }

  function categoryNameOf(catIndex, categoryId) {
    var c = catIndex[categoryId];
    return (c && typeof c.name === 'string' && c.name) ? c.name : '未分类';
  }

  function buildAccountIndex(accounts) {
    var idx = Object.create(null);
    var list = Array.isArray(accounts) ? accounts : [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      if (a && typeof a.id === 'string' && a.id) {
        idx[a.id] = {
          type: typeof a.type === 'string' ? a.type : '',
          archived: a.archived === true
        };
      }
    }
    return idx;
  }

  function matchSmallGroup(store, note, categoryId, amount, catIndex) {
    for (var g = 0; g < SMALL_GROUPS.length; g++) {
      var def = SMALL_GROUPS[g];
      var hit = false;
      if (note) {
        for (var p = 0; p < def.patterns.length; p++) {
          if (note.indexOf(def.patterns[p]) >= 0) { hit = true; break; }
        }
      }
      if (!hit && def.pinCategoryId && categoryId === def.pinCategoryId) { hit = true; }
      if (!hit) {

        var c = catIndex[categoryId];
        if (c && c.system !== true && Array.isArray(c.aliases)) {
          for (var a = 0; a < c.aliases.length && !hit; a++) {
            var alias = typeof c.aliases[a] === 'string' ? c.aliases[a] : '';
            for (var q = 0; q < def.patterns.length; q++) {
              if (alias && alias.indexOf(def.patterns[q]) >= 0) { hit = true; break; }
            }
          }
        }
      }
      if (hit) {
        var e = store[def.key];
        if (!e) { store[def.key] = e = { count: 0, cents: 0 }; }
        e.count += 1;
        e.cents += amount;
        return;
      }
    }
  }

  function buildMonthlyMetrics(db, month, bookId) {

    if (!db || typeof db !== 'object' || !Array.isArray(db.transactions)) { return null; }
    var mKey = isValidMonthKey(month) ? month : '';
    if (!mKey) { return null; }
    var bid = (typeof bookId === 'string' && bookId) ? bookId : '';
    if (!bid) { return null; }

    var catIndex = buildCategoryIndex(db.categories);
    var accIndex = buildAccountIndex(db.accounts);
    var bucketOf = buildBucketIndex(resolveBuckets(db.settings));

    var prev1 = shiftMonth(mKey, -1);
    var prev2 = shiftMonth(mKey, -2);
    var today = todayInfo();

    var dimCur = daysInMonthOf(Number(mKey.slice(0, 4)), Number(mKey.slice(5, 7)));
    var elapsedCur = mKey < today.month ? dimCur
      : (mKey === today.month ? Math.max(1, Math.min(dimCur, today.day)) : 0);
    var prevSamePeriodCents = 0;
    var prevSameCats = Object.create(null);
    var dailyCur = Object.create(null);

    function newBucket() {
      return {
        incomeCents: 0,
        expenseCents: 0,
        creditSpendCents: 0,
        repaymentCents: 0,
        cats: Object.create(null)
      };
    }
    var cur = newBucket();
    var p1 = newBucket();
    var p2 = newBucket();

    var incomeTxs = [];
    var expenseTxs = [];
    var smallCur = Object.create(null);
    var smallPrev = Object.create(null);
    var datesSeen = Object.create(null);
    var pendingReimburseCount = 0;
    var txCount = 0;
    var incomeRecordCount = 0;
    var earliestMonth = '';

    var txs = db.transactions;
    for (var i = 0; i < txs.length; i++) {
      var tx = txs[i];
      if (!tx || tx.deleted === true) { continue; }
      var type = tx.type;
      if (type !== TYPE_INCOME && type !== TYPE_EXPENSE && type !== TYPE_TRANSFER) { continue; }
      var amount = intOf(tx.amountCents);
      if (amount <= 0) { continue; }
      var date = typeof tx.date === 'string' ? tx.date : '';
      if (!isValidDateStr(date)) { continue; }
      if (tx.bookId !== bid) { continue; }

      var mk = date.slice(0, 7);
      var bucket = (mk === mKey) ? cur : (mk === prev1 ? p1 : (mk === prev2 ? p2 : null));

      if (mk === mKey && type !== TYPE_TRANSFER) { txCount += 1; }

      if (mk === mKey && type === TYPE_INCOME) { incomeRecordCount += 1; }
      if (mk === mKey) { datesSeen[date] = 1; }

      if (earliestMonth === '' || mk < earliestMonth) { earliestMonth = mk; }

      var categoryId = typeof tx.categoryId === 'string' ? tx.categoryId : '';
      var fromType = accIndex[typeof tx.accountId === 'string' ? tx.accountId : ''];
      var fromIsCredit = !!(fromType && fromType.type === 'credit');

      if (mk === mKey && tx.reimburse === 'pending') { pendingReimburseCount += 1; }

      if (tx.excludeStats === true) { continue; }

      if (!bucket) { continue; }

      if (type === TYPE_EXPENSE) {
        bucket.expenseCents += amount;
        var catRow = bucket.cats[categoryId];
        if (!catRow) { bucket.cats[categoryId] = catRow = { cents: 0, count: 0 }; }
        catRow.cents += amount;
        catRow.count += 1;
        if (fromIsCredit) { bucket.creditSpendCents += amount; }
        if (mk === mKey) {
          expenseTxs.push({
            date: date,
            cents: amount,
            note: typeof tx.note === 'string' ? tx.note : '',
            categoryId: categoryId
          });
          var dayRow = dailyCur[date];
          if (!dayRow) { dailyCur[date] = dayRow = { cents: 0, count: 0 }; }
          dayRow.cents += amount;
          dayRow.count += 1;
          matchSmallGroup(smallCur, tx.note, categoryId, amount, catIndex);
        } else if (mk === prev1) {
          if (elapsedCur > 0 && Number(date.slice(8, 10)) <= elapsedCur) {
            prevSamePeriodCents += amount;
            var sameCatRow = prevSameCats[categoryId];
            if (!sameCatRow) { prevSameCats[categoryId] = sameCatRow = { cents: 0, count: 0 }; }
            sameCatRow.cents += amount;
            sameCatRow.count += 1;
          }
          matchSmallGroup(smallPrev, tx.note, categoryId, amount, catIndex);
        }
      } else if (type === TYPE_INCOME) {
        bucket.incomeCents += amount;
        if (mk === mKey) {
          incomeTxs.push({ categoryId: categoryId, cents: amount, date: date });
        }
        if (fromIsCredit) { bucket.repaymentCents += amount; }
      } else {
        var toAcc = typeof tx.toAccountId === 'string' ? tx.toAccountId : '';
        if (accIndex[toAcc] && accIndex[toAcc].type === 'credit') {
          bucket.repaymentCents += amount;
        } else if (fromIsCredit) {

          bucket.creditSpendCents += amount;
        }
      }
    }

    var stableByCat = Object.create(null);
    for (i = 0; i < incomeTxs.length; i++) {
      var cid = incomeTxs[i].categoryId;
      if (!ONE_TIME_SET[cid] && STABLE_SET[cid]) {
        if (!stableByCat[cid]) { stableByCat[cid] = []; }
        stableByCat[cid].push(incomeTxs[i].cents);
      }
    }

    var medianThreshold = Object.create(null);
    for (var sc in stableByCat) {
      if (!Object.prototype.hasOwnProperty.call(stableByCat, sc)) { continue; }
      var arr = stableByCat[sc].sort(function (a, b) { return a - b; });
      if (arr.length >= ONE_TIME_MEDIAN_MIN) {
        var med = medianOf(arr);
        medianThreshold[sc] = med * ONE_TIME_MEDIAN_MULT;
      }
    }
    var oneTimeCents = 0;
    var oneTimeAll = [];
    for (i = 0; i < incomeTxs.length; i++) {
      var it = incomeTxs[i];
      var flag = !!ONE_TIME_SET[it.categoryId] ||
        (medianThreshold[it.categoryId] !== undefined && it.cents > medianThreshold[it.categoryId]);
      if (flag) { oneTimeCents += it.cents; oneTimeAll.push(it); }
    }
    oneTimeAll.sort(function (a, b) { return b.cents - a.cents; });
    var oneTimeItems = [];
    for (i = 0; i < oneTimeAll.length && oneTimeItems.length < ONE_TIME_MAX; i++) {
      oneTimeItems.push({
        categoryId: oneTimeAll[i].categoryId,
        name: categoryNameOf(catIndex, oneTimeAll[i].categoryId),
        cents: oneTimeAll[i].cents,
        date: oneTimeAll[i].date
      });
    }
    var stableCents = cur.incomeCents - oneTimeCents;

    var necessaryCents = 0;
    var developmentCents = 0;
    var enjoymentCents = 0;
    var uncatCents = 0;
    var necessaryByCat = [];
    for (var ckey in cur.cats) {
      if (!Object.prototype.hasOwnProperty.call(cur.cats, ckey)) { continue; }
      var row = cur.cats[ckey];
      var bucketName = bucketOf[ckey];
      if (ckey === UNCAT_ID || !bucketName) { uncatCents += row.cents; continue; }
      if (bucketName === 'necessary') {
        necessaryCents += row.cents;
        necessaryByCat.push({ categoryId: ckey, name: categoryNameOf(catIndex, ckey), cents: row.cents });
      } else if (bucketName === 'development') {
        developmentCents += row.cents;
      } else {
        enjoymentCents += row.cents;
      }
    }
    necessaryByCat.sort(function (a, b) { return b.cents - a.cents; });
    for (i = 0; i < necessaryByCat.length; i++) {
      necessaryByCat[i].pct = pctOf(necessaryByCat[i].cents, necessaryCents);
    }

    var cbs = Array.isArray(db.categoryBudgets) ? db.categoryBudgets : [];
    var cbLimit = Object.create(null);
    for (i = 0; i < cbs.length; i++) {
      var cb = cbs[i];
      if (!cb || cb.bookId !== bid || typeof cb.month !== 'string' || !isValidMonthKey(cb.month)) { continue; }
      var cbCat = typeof cb.categoryId === 'string' ? cb.categoryId : '';
      if (!cbCat) { continue; }
      var k = cb.month + '|' + cbCat;
      if (cbLimit[k] === undefined) { cbLimit[k] = intOf(cb.amountCents); }
    }
    function spentOf(bucketRef, catId) {
      var r = bucketRef.cats[catId];
      return r ? r.cents : 0;
    }
    var overCategories = [];
    for (i = 0; i < cbs.length; i++) {
      var cb2 = cbs[i];
      if (!cb2 || cb2.bookId !== bid || cb2.month !== mKey) { continue; }
      var overCatId = typeof cb2.categoryId === 'string' ? cb2.categoryId : '';
      if (!overCatId) { continue; }
      var limit = intOf(cb2.amountCents);
      if (limit <= 0) { continue; }
      var spent = spentOf(cur, overCatId);
      if (spent <= limit) { continue; }
      var chain = 1;
      var lim1 = cbLimit[prev1 + '|' + overCatId];
      if (lim1 !== undefined && lim1 > 0 && spentOf(p1, overCatId) > lim1) {
        chain += 1;
        var lim2 = cbLimit[prev2 + '|' + overCatId];
        if (lim2 !== undefined && lim2 > 0 && spentOf(p2, overCatId) > lim2) { chain += 1; }
      }
      overCategories.push({
        categoryId: overCatId,
        name: categoryNameOf(catIndex, overCatId),
        limitCents: limit,
        spentCents: spent,
        overCents: spent - limit,
        overPct: pctOf(spent - limit, limit),
        consecutiveMonths: chain
      });
    }
    overCategories.sort(function (a, b) { return b.overCents - a.overCents; });

    var seenCats = Object.create(null);
    for (var ck in cur.cats) { if (Object.prototype.hasOwnProperty.call(cur.cats, ck)) { seenCats[ck] = 1; } }
    for (ck in p1.cats) { if (Object.prototype.hasOwnProperty.call(p1.cats, ck)) { seenCats[ck] = 1; } }
    var momItems = [];
    for (ck in seenCats) {
      if (!Object.prototype.hasOwnProperty.call(seenCats, ck)) { continue; }
      var cCur = spentOf(cur, ck);
      var cPrev = spentOf(p1, ck);
      momItems.push({
        categoryId: ck,
        name: categoryNameOf(catIndex, ck),
        currentCents: cCur,
        prevCents: cPrev,
        deltaCents: cCur - cPrev,
        deltaPct: cPrev > 0 ? round1((cCur - cPrev) / cPrev * 100) : null
      });
    }
    momItems.sort(function (a, b) {
      return (Math.abs(b.deltaCents) - Math.abs(a.deltaCents)) || (b.currentCents - a.currentCents);
    });

    var samePeriodItems = null;
    if (elapsedCur > 0 && elapsedCur < dimCur) {
      var sameSeen = Object.create(null);
      for (var sc1 in cur.cats) { if (Object.prototype.hasOwnProperty.call(cur.cats, sc1)) { sameSeen[sc1] = 1; } }
      for (var sc2 in prevSameCats) { if (Object.prototype.hasOwnProperty.call(prevSameCats, sc2)) { sameSeen[sc2] = 1; } }
      samePeriodItems = [];
      for (var sc3 in sameSeen) {
        if (!Object.prototype.hasOwnProperty.call(sameSeen, sc3)) { continue; }
        var sameCur = spentOf(cur, sc3);
        var samePrevRow = prevSameCats[sc3];
        var samePrev = samePrevRow ? samePrevRow.cents : 0;
        samePeriodItems.push({
          categoryId: sc3,
          name: categoryNameOf(catIndex, sc3),
          currentCents: sameCur,
          prevCents: samePrev,
          deltaCents: sameCur - samePrev,
          deltaPct: samePrev > 0 ? round1((sameCur - samePrev) / samePrev * 100) : null
        });
      }
      samePeriodItems.sort(function (a, b) {
        return (Math.abs(b.deltaCents) - Math.abs(a.deltaCents)) || (b.currentCents - a.currentCents);
      });
    }

    function totalDelta(curCents, prevCents) {
      return {
        currentCents: curCents,
        prevCents: prevCents,
        deltaCents: curCents - prevCents,
        deltaPct: prevCents !== 0 ? round1((curCents - prevCents) / Math.abs(prevCents) * 100) : null
      };
    }

    var ma3 = null;
    if (earliestMonth !== '' && earliestMonth <= prev2) {
      var inc3 = p2.incomeCents + p1.incomeCents + cur.incomeCents;
      var exp3 = p2.expenseCents + p1.expenseCents + cur.expenseCents;
      ma3 = {
        months: [prev2, prev1, mKey],
        incomeCents: Math.round(inc3 / 3),
        expenseCents: Math.round(exp3 / 3),
        netCents: Math.round((inc3 - exp3) / 3)
      };
    }

    var dailyAvgCents = cur.expenseCents / (elapsedCur > 0 ? elapsedCur : 1);
    var thrDaily = dailyAvgCents * ANOMALY_DAILY_MULT;
    var anomalyHits = [];
    for (i = 0; i < expenseTxs.length; i++) {
      if (expenseTxs[i].cents > thrDaily || expenseTxs[i].cents > BIG_TX_CENTS) {
        anomalyHits.push(expenseTxs[i]);
      }
    }
    anomalyHits.sort(function (a, b) { return b.cents - a.cents; });
    var anomalies = [];
    for (i = 0; i < anomalyHits.length && anomalies.length < ANOMALY_MAX; i++) {

      anomalies.push({
        date: anomalyHits[i].date,
        cents: anomalyHits[i].cents,
        categoryName: categoryNameOf(catIndex, anomalyHits[i].categoryId)
      });
    }

    var smallFrequent = [];
    for (i = 0; i < SMALL_GROUPS.length; i++) {
      var def2 = SMALL_GROUPS[i];
      var curEntry = smallCur[def2.key];
      var prevEntry = smallPrev[def2.key];
      var curCents = curEntry ? curEntry.cents : 0;
      var prevCents = prevEntry ? prevEntry.cents : 0;
      if ((!curEntry || curEntry.count === 0) && prevCents === 0) { continue; }
      smallFrequent.push({
        key: def2.key,
        label: def2.label,
        count: curEntry ? curEntry.count : 0,
        totalCents: curCents,
        momPct: prevCents > 0 ? round1((curCents - prevCents) / prevCents * 100) : null
      });
    }
    smallFrequent.sort(function (a, b) { return b.totalCents - a.totalCents; });

    var availableCashCents = 0;
    var statsApi = XZB.core && XZB.core.stats;

    var statsMissing = !(statsApi && typeof statsApi.accountBalances === 'function');
    if (!statsMissing) {
      var balances = statsApi.accountBalances(db);
      var accList = Array.isArray(db.accounts) ? db.accounts : [];
      for (i = 0; i < accList.length; i++) {
        var acc = accList[i];
        if (!acc || typeof acc.id !== 'string' || !acc.id || acc.archived === true) { continue; }
        if (BUFFER_TYPES[acc.type]) {
          availableCashCents += typeof balances[acc.id] === 'number' ? balances[acc.id] : 0;
        }
      }
    }

    var dim = daysInMonthOf(Number(mKey.slice(0, 4)), Number(mKey.slice(5, 7)));
    var lastCheckedDay;
    if (mKey < today.month) { lastCheckedDay = dim; }
    else if (mKey === today.month) { lastCheckedDay = Math.min(dim, today.day); }
    else { lastCheckedDay = 0; }
    var missingDays = 0;
    for (var d = 1; d <= lastCheckedDay; d++) {
      if (!datesSeen[mKey + '-' + pad2(d)]) { missingDays += 1; }
    }

    var incomeCents = cur.incomeCents;
    var expenseCents = cur.expenseCents;
    var netCents = incomeCents - expenseCents;

    var topCategories = [];
    for (var topId in cur.cats) {
      if (!Object.prototype.hasOwnProperty.call(cur.cats, topId)) { continue; }
      var topRow = cur.cats[topId];
      topCategories.push({
        categoryId: topId,
        name: categoryNameOf(catIndex, topId),
        cents: topRow.cents,
        count: topRow.count,
        pct: pctOf(topRow.cents, expenseCents)
      });
    }
    topCategories.sort(function (a, b) { return b.cents - a.cents; });
    topCategories = topCategories.slice(0, 5);

    var peakDay = null;
    for (var dayKey in dailyCur) {
      if (!Object.prototype.hasOwnProperty.call(dailyCur, dayKey)) { continue; }
      var dayTotal = dailyCur[dayKey];
      if (!peakDay || dayTotal.cents > peakDay.cents) {
        peakDay = { date: dayKey, cents: dayTotal.cents, count: dayTotal.count };
      }
    }

    var projectedExpenseCents = elapsedCur > 0 ? Math.round(expenseCents / elapsedCur * dimCur) : null;
    var period = {
      daysInMonth: dimCur,
      elapsedDays: elapsedCur,
      isPartial: elapsedCur > 0 && elapsedCur < dimCur,
      avgDailyExpenseCents: elapsedCur > 0 ? Math.round(expenseCents / elapsedCur) : null,
      projectedExpenseCents: projectedExpenseCents,
      prevSamePeriodExpenseCents: elapsedCur > 0 ? prevSamePeriodCents : null,
      samePeriodDeltaCents: elapsedCur > 0 ? expenseCents - prevSamePeriodCents : null,
      samePeriodDeltaPct: elapsedCur > 0 && prevSamePeriodCents > 0
        ? round1((expenseCents - prevSamePeriodCents) / prevSamePeriodCents * 100) : null
    };

    var totalBudget = null;
    var budgets = Array.isArray(db.budgets) ? db.budgets : [];
    for (i = 0; i < budgets.length; i++) {
      var totalBg = budgets[i];
      if (!totalBg || totalBg.bookId !== bid || totalBg.month !== mKey) { continue; }
      var totalLimit = intOf(totalBg.totalCents);
      if (totalLimit <= 0) { continue; }
      totalBudget = {
        limitCents: totalLimit,
        spentCents: expenseCents,
        remainingCents: totalLimit - expenseCents,
        usedPct: pctOf(expenseCents, totalLimit),
        projectedExpenseCents: projectedExpenseCents,
        projectedOverCents: projectedExpenseCents === null ? null : Math.max(0, projectedExpenseCents - totalLimit)
      };
      break;
    }

    return {
      month: mKey,
      period: period,
      cashflow: {
        incomeCents: incomeCents,
        expenseCents: expenseCents,
        netCents: netCents,
        savingsRate: incomeCents > 0 ? round1(netCents / incomeCents * 100) : null,
        creditInflowCents: cur.creditSpendCents
      },
      income: {
        stableCents: stableCents,
        oneTimeCents: oneTimeCents,
        oneTimeItems: oneTimeItems
      },
      necessary: {
        totalCents: necessaryCents,
        covered: stableCents >= necessaryCents,
        byCategory: necessaryByCat
      },
      structure: {
        necessaryCents: necessaryCents,
        developmentCents: developmentCents,
        enjoymentCents: enjoymentCents,
        necessaryPct: pctOf(necessaryCents, expenseCents),
        developmentPct: pctOf(developmentCents, expenseCents),
        enjoymentPct: pctOf(enjoymentCents, expenseCents),
        uncategorizedPct: pctOf(uncatCents, expenseCents)
      },
      budget: {
        total: totalBudget,
        overCategories: overCategories
      },
      topCategories: topCategories,
      peakDay: peakDay,
      trends: {
        mom: {
          month: mKey,
          prevMonth: prev1,
          income: totalDelta(cur.incomeCents, p1.incomeCents),
          expense: totalDelta(cur.expenseCents, p1.expenseCents),
          net: totalDelta(netCents, p1.incomeCents - p1.expenseCents),
          items: momItems
        },
        samePeriodItems: samePeriodItems,
        ma3: ma3,
        anomalies: anomalies
      },
      smallFrequent: smallFrequent,
      debt: {
        monthlyRepaymentCents: cur.repaymentCents,
        repaymentToIncomeRatio: incomeCents > 0 ? round1(cur.repaymentCents / incomeCents * 100) : null,

        loanToLoanSuspect: cur.creditSpendCents > 0 && cur.repaymentCents > 0 && netCents < 0
      },
      buffer: {
        availableCashCents: availableCashCents,
        monthlyNecessaryCents: necessaryCents,
        monthsCovered: (necessaryCents > 0 && !statsMissing) ? round1(availableCashCents / necessaryCents) : null
      },
      dataQuality: {
        uncategorizedPct: pctOf(uncatCents, expenseCents),
        missingDays: missingDays,
        pendingReimburseCount: pendingReimburseCount,
        incomeRecorded: incomeRecordCount > 0,

        incomeCoveragePct: pctOf(cur.incomeCents, expenseCents),
        txCount: txCount
      }
    };
  }

  var INSIGHT_TIMEOUT_MS = 45000;
  var INSIGHT_MAX_TOKENS = 1500;

  var INSIGHT_RETRY_AFTER_CAP = 15000;
  function insightDelay(ms) {
    var wait = Math.max(0, Number(ms) || 0);

    if (!wait || typeof setTimeout !== 'function') { return Promise.resolve(); }
    return new Promise(function (resolve) { setTimeout(resolve, wait); });
  }
  var INSIGHT_MAX_ITEMS = 5;
  var INSIGHT_EVIDENCE_MAX = 6;
  var AI_LEVELS = { red: 1, orange: 1, yellow: 1, info: 1 };
  var AI_CATEGORIES = { '结余与负债':1, '必要支出':1, '支出结构':1, '连续超支':1, '高频小额':1, '负债红旗':1, '应急缓冲':1, '一次性收支':1, '数据质量':1 };
  var AI_MOM_TOP = 8;

  var AI_SYSTEM_LINES = [
    '你是「小账本」的月度账务顾问。说话像朋友，不摆财务架子，面向不懂术语的普通用户，全程简体中文。',
    '用户消息是一个月的聚合账单 JSON。只输出一个 JSON 对象，形如 {"summary":"…","items":[…]}；禁止 markdown 围栏，禁止任何解释文字。',
    'summary：1-2 句、60 字以内。先给这个月一句整体判断（比上月花得多还是少、主要花在哪、有没有异常高峰），用大白话，不要堆数字。',
    'items 每条形如 {"level":"red|orange|yellow|info","category":"九选一","title":"一句话说清是什么","evidence":["带数字的依据"],"suggestion":"下月做什么"}；category 只能取：结余与负债、必要支出、支出结构、连续超支、高频小额、负债红旗、应急缓冲、一次性收支、数据质量。',
    '条数只给 2-4 条：挑最值得说的，不要凑数，不要把一件事拆成两条；有做得好的地方可以给 1 条 info（如「外卖比上月少花 120 元」）。',
    '2.32.9 月中口径：period.isPartial=true 时，用 period.prevSamePeriodExpense（上月同期）比较，不要拿本月已过去天数对比上月整月；projectedExpense 只是按当前日均外推，必须说「按当前节奏预计」。',
    '先看 topCategories 和 trends.items；period.isPartial=true 时分类变化改用 trends.samePeriodItems，说清哪一类贡献了变化；peakDay 只说明哪天支出最集中，不要把单日高峰直接说成冲动消费。budget.total 有值时才给预算建议，建议金额不得低于已花金额；projectedOver>0 只说「按当前节奏可能超预算」，不要说已经超支。',
    'evidence 每条都要引用用户数据里已有的数字，且至少一条带对比（同期／环比／占比／连续月数／与近 3 个月均值比）；禁止编造，禁止自己再算新数，禁止出现交易 id。',
    '能让数字更好懂时做生活化换算（如「相当于 24 杯奶茶」），但只能用数据里已有的小类金额，不能凭空估。',
    'suggestion 必须落到「下月一个动作 + 一个数字」（如「外卖每周限 3 次，一个月大约省 200 元」），禁止「注意节约」这类空话。',
    '重要：收入口径不完整时不要断言「入不敷出」。dataQuality.incomeRecorded 为 false（只记了支出没记收入）时，summary 先点明「本月只记了支出」，禁止说「支出超过收入／必要支出超过稳定收入」，也不要把结余为负当红旗；incomeRecorded 为 true 但 incomeCoveragePct < 50（收入只覆盖不到一半支出）时，指出「收入可能没记全」，同样不把结余为负当红旗。两种情况都把重点放在钱花到哪、比上月变化、哪类涨得多。',
    '数据不足降级：未分类占比 > 20 或缺记天数 > 5 时，最多再补 1 条数据质量提示，其余只保留高置信结论。',
    '金额单位是元（2 位小数）；字段值为 null 表示数据不足或该项不适用，不要当成 0，也不要臆造数值填充。',
    'level：red 当月必须处理；orange 需要调整；yellow 留意；info 一般说明或值得肯定。'
  ];

  function yuanText(cents) {
    return (Math.round(Number(cents) || 0) / 100).toFixed(2);
  }

  function momDeltaToYuan(d) {
    if (!d || typeof d !== 'object') { return null; }
    return {
      current: yuanText(d.currentCents),
      prev: yuanText(d.prevCents),
      delta: yuanText(d.deltaCents),
      deltaPct: typeof d.deltaPct === 'number' ? d.deltaPct : null
    };
  }

  function toInsightPayload(m) {
    var cash = m.cashflow && typeof m.cashflow === 'object' ? m.cashflow : {};
    var income = m.income && typeof m.income === 'object' ? m.income : {};
    var necessary = m.necessary && typeof m.necessary === 'object' ? m.necessary : {};
    var structure = m.structure && typeof m.structure === 'object' ? m.structure : {};
    var budget = m.budget && typeof m.budget === 'object' ? m.budget : {};
    var trends = m.trends && typeof m.trends === 'object' ? m.trends : {};
    var mom = trends.mom && typeof trends.mom === 'object' ? trends.mom : {};
    var debt = m.debt && typeof m.debt === 'object' ? m.debt : {};
    var buffer = m.buffer && typeof m.buffer === 'object' ? m.buffer : {};
    var dq = m.dataQuality && typeof m.dataQuality === 'object' ? m.dataQuality : {};

    var oneTimeItems = [];
    var srcOneTime = Array.isArray(income.oneTimeItems) ? income.oneTimeItems : [];
    for (var i = 0; i < srcOneTime.length; i += 1) {
      oneTimeItems.push({ name: srcOneTime[i].name, amount: yuanText(srcOneTime[i].cents), date: srcOneTime[i].date });
    }

    var byCategory = [];
    var srcNecessary = Array.isArray(necessary.byCategory) ? necessary.byCategory : [];
    for (var j = 0; j < srcNecessary.length; j += 1) {
      byCategory.push({ name: srcNecessary[j].name, amount: yuanText(srcNecessary[j].cents), pct: srcNecessary[j].pct });
    }

    var overCategories = [];
    var srcOver = Array.isArray(budget.overCategories) ? budget.overCategories : [];
    for (var k = 0; k < srcOver.length; k += 1) {
      overCategories.push({
        name: srcOver[k].name,
        limit: yuanText(srcOver[k].limitCents),
        spent: yuanText(srcOver[k].spentCents),
        over: yuanText(srcOver[k].overCents),
        overPct: srcOver[k].overPct,
        consecutiveMonths: srcOver[k].consecutiveMonths
      });
    }

    var momItems = [];
    var srcMom = Array.isArray(mom.items) ? mom.items : [];
    for (var t = 0; t < srcMom.length && momItems.length < AI_MOM_TOP; t += 1) {
      momItems.push({
        name: srcMom[t].name,
        current: yuanText(srcMom[t].currentCents),
        prev: yuanText(srcMom[t].prevCents),
        delta: yuanText(srcMom[t].deltaCents),
        deltaPct: typeof srcMom[t].deltaPct === 'number' ? srcMom[t].deltaPct : null
      });
    }

    var samePeriodPayload = null;
    var srcSamePeriod = Array.isArray(trends.samePeriodItems) ? trends.samePeriodItems : null;
    if (srcSamePeriod) {
      samePeriodPayload = [];
      for (var sp = 0; sp < srcSamePeriod.length && samePeriodPayload.length < AI_MOM_TOP; sp++) {
        samePeriodPayload.push({
          name: srcSamePeriod[sp].name,
          current: yuanText(srcSamePeriod[sp].currentCents),
          prev: yuanText(srcSamePeriod[sp].prevCents),
          delta: yuanText(srcSamePeriod[sp].deltaCents),
          deltaPct: typeof srcSamePeriod[sp].deltaPct === 'number' ? srcSamePeriod[sp].deltaPct : null
        });
      }
    }

    var ma3Src = trends.ma3 && typeof trends.ma3 === 'object' ? trends.ma3 : null;
    var ma3 = ma3Src ? {
      months: Array.isArray(ma3Src.months) ? ma3Src.months.slice(0, 3) : [],
      income: yuanText(ma3Src.incomeCents),
      expense: yuanText(ma3Src.expenseCents),
      net: yuanText(ma3Src.netCents)
    } : null;

    var anomalies = [];
    var srcAnom = Array.isArray(trends.anomalies) ? trends.anomalies : [];
    for (var a = 0; a < srcAnom.length && anomalies.length < 5; a += 1) {

      anomalies.push({ date: srcAnom[a].date, amount: yuanText(srcAnom[a].cents), categoryName: srcAnom[a].categoryName });
    }

    var small = [];
    var srcSmall = Array.isArray(m.smallFrequent) ? m.smallFrequent : [];
    for (var s = 0; s < srcSmall.length; s += 1) {
      small.push({
        label: srcSmall[s].label,
        count: srcSmall[s].count,
        total: yuanText(srcSmall[s].totalCents),
        momPct: srcSmall[s].momPct
      });
    }

    var momByCat = Object.create(null);
    var srcMomAll = Array.isArray(mom.items) ? mom.items : [];
    var useSamePeriod = m.period && m.period.isPartial === true && samePeriodPayload !== null;
    var srcCompare = useSamePeriod ? srcSamePeriod : srcMomAll;
    var comparePayload = useSamePeriod ? samePeriodPayload : momItems;
    for (var mi = 0; mi < comparePayload.length; mi++) {
      var srcTopMom = srcCompare[mi];
      if (srcTopMom && srcTopMom.categoryId) { momByCat[srcTopMom.categoryId] = comparePayload[mi]; }
    }
    var topCats = [];
    var srcTopCats = Array.isArray(m.topCategories) ? m.topCategories : [];
    for (var tc = 0; tc < srcTopCats.length; tc++) {
      var top = srcTopCats[tc];
      var topMom = momByCat[top.categoryId] || null;
      topCats.push({
        name: top.name,
        current: yuanText(top.cents),
        count: top.count,
        pct: top.pct,
        prev: topMom ? topMom.prev : null,
        delta: topMom ? topMom.delta : null,
        deltaPct: topMom ? topMom.deltaPct : null
      });
    }
    var srcPeriod = m.period && typeof m.period === 'object' ? m.period : null;
    var periodPayload = srcPeriod ? {
      daysInMonth: srcPeriod.daysInMonth,
      elapsedDays: srcPeriod.elapsedDays,
      isPartial: srcPeriod.isPartial === true,
      avgDailyExpense: srcPeriod.avgDailyExpenseCents === null ? null : yuanText(srcPeriod.avgDailyExpenseCents),
      projectedExpense: srcPeriod.projectedExpenseCents === null ? null : yuanText(srcPeriod.projectedExpenseCents),
      prevSamePeriodExpense: srcPeriod.prevSamePeriodExpenseCents === null ? null : yuanText(srcPeriod.prevSamePeriodExpenseCents),
      samePeriodDelta: srcPeriod.samePeriodDeltaCents === null ? null : yuanText(srcPeriod.samePeriodDeltaCents),
      samePeriodDeltaPct: srcPeriod.samePeriodDeltaPct
    } : null;
    var srcTotalBudget = m.budget && m.budget.total && typeof m.budget.total === 'object' ? m.budget.total : null;
    var totalBudgetPayload = srcTotalBudget ? {
      limit: yuanText(srcTotalBudget.limitCents),
      spent: yuanText(srcTotalBudget.spentCents),
      remaining: yuanText(srcTotalBudget.remainingCents),
      usedPct: srcTotalBudget.usedPct,
      projectedExpense: srcTotalBudget.projectedExpenseCents === null ? null : yuanText(srcTotalBudget.projectedExpenseCents),
      projectedOver: srcTotalBudget.projectedOverCents === null ? null : yuanText(srcTotalBudget.projectedOverCents)
    } : null;

    return {
      month: m.month,
      unit: '元，保留2位小数',
      period: periodPayload,
      topCategories: topCats,
      peakDay: m.peakDay && typeof m.peakDay === 'object' ? {
        date: m.peakDay.date,
        amount: yuanText(m.peakDay.cents),
        count: m.peakDay.count
      } : null,
      cashflow: {
        income: yuanText(cash.incomeCents),
        expense: yuanText(cash.expenseCents),
        net: yuanText(cash.netCents),
        savingsRatePct: cash.savingsRate,
        creditInflow: yuanText(cash.creditInflowCents)
      },
      income: {
        stable: yuanText(income.stableCents),
        oneTime: yuanText(income.oneTimeCents),
        oneTimeItems: oneTimeItems
      },
      necessary: {
        total: yuanText(necessary.totalCents),
        covered: necessary.covered === true,
        byCategory: byCategory
      },
      structure: {
        necessary: yuanText(structure.necessaryCents),
        development: yuanText(structure.developmentCents),
        enjoyment: yuanText(structure.enjoymentCents),
        necessaryPct: structure.necessaryPct,
        developmentPct: structure.developmentPct,
        enjoymentPct: structure.enjoymentPct,
        uncategorizedPct: structure.uncategorizedPct
      },
      budget: { total: totalBudgetPayload, overCategories: overCategories },
      trends: {
        prevMonth: mom.prevMonth,
        incomeMom: momDeltaToYuan(mom.income),
        expenseMom: momDeltaToYuan(mom.expense),
        netMom: momDeltaToYuan(mom.net),
        items: momItems,
        samePeriodItems: samePeriodPayload,
        ma3: ma3,
        anomalies: anomalies
      },
      smallFrequent: small,
      debt: {
        monthlyRepayment: yuanText(debt.monthlyRepaymentCents),
        repaymentToIncomePct: debt.repaymentToIncomeRatio,
        loanToLoanSuspect: debt.loanToLoanSuspect === true
      },
      buffer: {
        availableCash: yuanText(buffer.availableCashCents),
        monthlyNecessary: yuanText(buffer.monthlyNecessaryCents),
        monthsCovered: buffer.monthsCovered
      },
      dataQuality: {
        uncategorizedPct: dq.uncategorizedPct,
        missingDays: dq.missingDays,
        pendingReimburseCount: dq.pendingReimburseCount,
        incomeRecorded: dq.incomeRecorded === true,
        incomeCoveragePct: dq.incomeCoveragePct,
        txCount: dq.txCount
      }
    };
  }

  function choiceTextOf(json) {
    if (!json || typeof json !== 'object') { return ''; }
    var choices = Array.isArray(json.choices) ? json.choices : [];
    var first = choices.length ? choices[0] : null;
    if (!first) { return ''; }
    var message = first.message && typeof first.message === 'object' ? first.message : null;
    if (message) {
      if (typeof message.content === 'string') { return message.content; }
      if (Array.isArray(message.content)) {
        var parts = [];
        for (var i = 0; i < message.content.length; i += 1) {
          var seg = message.content[i];
          if (typeof seg === 'string') { parts.push(seg); }
          else if (seg && typeof seg === 'object' && typeof seg.text === 'string') { parts.push(seg.text); }
        }
        return parts.join('');
      }
    }
    return typeof first.text === 'string' ? first.text : '';
  }

  function insightFromValue(v) {
    if (Array.isArray(v)) { return { summary: '', items: v }; }
    if (v && typeof v === 'object' && Array.isArray(v.items)) {
      return {
        summary: typeof v.summary === 'string' ? v.summary : '',
        items: v.items
      };
    }
    return null;
  }

  function parseInsightResult(text) {
    var raw = typeof text === 'string' ? text : '';
    if (!raw) { return null; }
    var stripped = raw.replace(/^\s*`{3,}\s*json\s*/i, '').replace(/`{3,}\s*$/, '');
    var direct = null;
    try { direct = JSON.parse(stripped); } catch (e) { direct = null; }
    var parsed = insightFromValue(direct);
    if (parsed) { return parsed; }
    var objStart = stripped.indexOf('{');
    var objEnd = stripped.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      var obj = null;
      try { obj = JSON.parse(stripped.slice(objStart, objEnd + 1)); } catch (e2) { obj = null; }
      parsed = insightFromValue(obj);
      if (parsed) { return parsed; }
    }
    var arrStart = stripped.indexOf('[');
    var arrEnd = stripped.lastIndexOf(']');
    if (arrStart >= 0 && arrEnd > arrStart) {
      var arr = null;
      try { arr = JSON.parse(stripped.slice(arrStart, arrEnd + 1)); } catch (e3) { arr = null; }
      parsed = insightFromValue(arr);
      if (parsed) { return parsed; }
    }
    return null;
  }

  function clipText(value, max) {
    return value.length > max ? value.slice(0, max) : value;
  }

  function normalizeSummary(value) {
    var s = typeof value === 'string' ? value : '';
    s = s.replace(/\s+/g, ' ').trim();
    return s ? clipText(s, 90) : '';
  }

  function normalizeInsightItems(arr) {
    var out = [];
    var list = Array.isArray(arr) ? arr : [];
    for (var i = 0; i < list.length && out.length < INSIGHT_MAX_ITEMS; i += 1) {
      var it = list[i];
      if (!it || typeof it !== 'object' || Array.isArray(it)) { continue; }
      var title = typeof it.title === 'string' ? it.title : '';
      var suggestion = typeof it.suggestion === 'string' ? it.suggestion : '';
      if (!title.trim() || !suggestion.trim()) { continue; }
      var level = typeof it.level === 'string' && Object.prototype.hasOwnProperty.call(AI_LEVELS, it.level) ? it.level : 'info';
      var category = typeof it.category === 'string' && Object.prototype.hasOwnProperty.call(AI_CATEGORIES, it.category) ? it.category : '';
      var evidence = [];
      var srcEv = Array.isArray(it.evidence) ? it.evidence : [];
      for (var k = 0; k < srcEv.length && evidence.length < INSIGHT_EVIDENCE_MAX; k += 1) {
        if (typeof srcEv[k] === 'string' && srcEv[k].trim()) {
          evidence.push(clipText(srcEv[k].trim(), 120));
        }
      }
      out.push({
        level: level,
        category: category,
        title: clipText(title.trim(), 60),
        evidence: evidence,
        suggestion: clipText(suggestion.trim(), 200)
      });
    }
    return out;
  }

  function localExpenseCompare(m) {
    var p = m && m.period && typeof m.period === 'object' ? m.period : null;
    if (p && p.isPartial === true && typeof p.prevSamePeriodExpenseCents === 'number') {
      return {
        isPartial: true,
        currentCents: Number(m.cashflow && m.cashflow.expenseCents) || 0,
        prevCents: Number(p.prevSamePeriodExpenseCents) || 0,
        deltaCents: Number(p.samePeriodDeltaCents) || 0,
        deltaPct: typeof p.samePeriodDeltaPct === 'number' ? p.samePeriodDeltaPct : null
      };
    }
    var mom = m && m.trends && m.trends.mom && m.trends.mom.expense;
    if (!mom || typeof mom !== 'object') { return null; }
    return {
      isPartial: false,
      currentCents: Number(mom.currentCents) || 0,
      prevCents: Number(mom.prevCents) || 0,
      deltaCents: Number(mom.deltaCents) || 0,
      deltaPct: typeof mom.deltaPct === 'number' ? mom.deltaPct : null
    };
  }

  function compareLabel(cmp) { return cmp && cmp.isPartial ? '上月同期' : '上月'; }

  function buildLocalSummary(metrics) {
    var m = metrics && typeof metrics === 'object' ? metrics : null;
    if (!m || !m.dataQuality || !(Number(m.dataQuality.txCount) > 0)) { return ''; }
    var cash = m.cashflow && typeof m.cashflow === 'object' ? m.cashflow : {};
    var expenseCents = Number(cash.expenseCents) || 0;
    var out = '本月支出 ' + yuanText(expenseCents) + ' 元';
    var cmp = localExpenseCompare(m);
    if (cmp && cmp.prevCents > 0) {
      if (cmp.deltaCents < 0) { out += '，比' + compareLabel(cmp) + '少花 ' + yuanText(-cmp.deltaCents) + ' 元'; }
      else if (cmp.deltaCents > 0) { out += '，比' + compareLabel(cmp) + '多花 ' + yuanText(cmp.deltaCents) + ' 元'; }
      else { out += '，与' + compareLabel(cmp) + '持平'; }
    } else if (m.period && typeof m.period.avgDailyExpenseCents === 'number') {
      out += '，日均 ' + yuanText(m.period.avgDailyExpenseCents) + ' 元';
    }
    var tops = Array.isArray(m.topCategories) ? m.topCategories : [];
    if (tops.length && tops[0] && tops[0].cents > 0) {
      out += '；' + tops[0].name + '最多，占 ' + Number(tops[0].pct || 0).toFixed(1) + '%';
    }
    var dq = m.dataQuality;
    var coverage = typeof dq.incomeCoveragePct === 'number' ? dq.incomeCoveragePct : null;
    if (dq.incomeRecorded === false) { out += '。没记收入，结余先不判断'; }
    else if (coverage !== null && coverage < 50) { out += '。收入可能没记全，结余先不判断'; }
    return out.length > 90 ? out.slice(0, 89) + '…' : out;
  }

  function buildFallbackInsights(metrics) {
    var m = metrics && typeof metrics === 'object' && !Array.isArray(metrics) ? metrics : null;
    if (!m || !m.cashflow || typeof m.cashflow !== 'object') { return []; }
    var out = [];
    var cash = m.cashflow;
    var incomeCents = Number(cash.incomeCents) || 0;
    var expenseCents = Number(cash.expenseCents) || 0;
    var netCents = Number(cash.netCents) || 0;

    var incomeRecorded = !(m.dataQuality && m.dataQuality.incomeRecorded === false);

    var coverage = (m.dataQuality && typeof m.dataQuality.incomeCoveragePct === 'number')
      ? m.dataQuality.incomeCoveragePct : null;
    var incomeSolid = incomeRecorded && (coverage === null || coverage >= 50);

    if (netCents < 0 && incomeSolid) {
      var enjoyCents = m.structure && m.structure.enjoymentCents > 0 ? Number(m.structure.enjoymentCents) : 0;
      out.push({
        level: 'red',
        category: '结余与负债',
        title: '本月支出超过收入 ' + yuanText(-netCents) + ' 元',
        evidence: [
          '本月收入 ' + yuanText(incomeCents) + ' 元',
          '本月支出 ' + yuanText(expenseCents) + ' 元',
          '结余 ' + yuanText(netCents) + ' 元，为负'
        ],
        suggestion: enjoyCents > 0
          ? '本月享受型支出 ' + yuanText(enjoyCents) + ' 元，下月先砍掉其中一半（约 ' + yuanText(enjoyCents / 2) + ' 元），先试两周。'
          : '对照本月账单找出金额最大的一笔非必要支出，下月先取消或减半，先试两周。'
      });
    }

    if (incomeSolid && m.debt && typeof m.debt === 'object' && m.debt.loanToLoanSuspect === true) {
      out.push({
        level: 'red',
        category: '负债红旗',
        title: '疑似以贷养贷',
        evidence: [
          '本月还款 ' + yuanText(m.debt.monthlyRepaymentCents) + ' 元',
          '本月信用卡新增透支 ' + yuanText(cash.creditInflowCents) + ' 元',
          '当月结余为负（' + yuanText(netCents) + ' 元）'
        ],
        suggestion: '本月停止新增信用卡消费，日常改用储蓄卡支付；把透支额排进下月预算逐步还上。'
      });
    }

    if (incomeSolid && m.necessary && typeof m.necessary === 'object' && m.necessary.covered === false) {
      var necessary = m.necessary;
      var byCat = Array.isArray(necessary.byCategory) ? necessary.byCategory : [];
      var topName = byCat.length && byCat[0] && typeof byCat[0].name === 'string' && byCat[0].name ? byCat[0].name : '';

      var stableCents = m.income && typeof m.income === 'object' ? (Number(m.income.stableCents) || 0) : 0;
      out.push({
        level: 'red',
        category: '必要支出',
        title: '必要支出超过了稳定收入',
        evidence: [
          '必要支出合计 ' + yuanText(necessary.totalCents) + ' 元',
          '稳定收入 ' + yuanText(stableCents) + ' 元',
          '缺口 ' + yuanText((Number(necessary.totalCents) || 0) - stableCents) + ' 元'
        ],
        suggestion: topName
          ? '先保障「' + topName + '」等刚需，非必要支出等下月结余转正后再安排。'
          : '先保障必要开支，非必要支出等下月结余转正后再安排。'
      });
    }

    if (incomeSolid && m.buffer && typeof m.buffer === 'object' && typeof m.buffer.monthsCovered === 'number' && m.buffer.monthsCovered < 1) {
      out.push({
        level: 'orange',
        category: '应急缓冲',
        title: '应急金撑不到 1 个月必要支出',
        evidence: [
          '可用现金 ' + yuanText(m.buffer.availableCashCents) + ' 元',
          '本月必要支出 ' + yuanText(m.buffer.monthlyNecessaryCents) + ' 元',

          '现金只够覆盖 ' + (m.buffer.monthsCovered < 0 ? '0.0' : m.buffer.monthsCovered.toFixed(1)) + ' 个月'
        ],
        suggestion: '先攒出 1 个月必要支出（约 ' + yuanText(m.buffer.monthlyNecessaryCents) + ' 元）作为应急金，结余优先存这笔。'
      });
    }

    if (!incomeRecorded && expenseCents > 0) {
      out.push({
        level: 'info',
        category: '数据质量',
        title: '本月只记了支出，没有收入记录',
        evidence: [
          '本月支出 ' + yuanText(expenseCents) + ' 元',
          '本月收入记录 0 笔'
        ],
        suggestion: '把生活费、红包、兼职这类收入也记进来（记一笔时选「收入」），结余、能撑几个月才判断得准。'
      });
    } else if (!incomeSolid && coverage !== null && expenseCents > 0) {
      out.push({
        level: 'info',
        category: '数据质量',
        title: '收入可能没记全',
        evidence: [
          '本月收入 ' + yuanText(incomeCents) + ' 元，只覆盖支出 ' + coverage.toFixed(1) + '%',
          '本月支出 ' + yuanText(expenseCents) + ' 元'
        ],
        suggestion: '把本月剩下的生活费、红包也补记成收入，结余才算得准；只看支出结构的话，下面的分类结论仍然可用。'
      });
    }

    var bt = m.budget && m.budget.total && typeof m.budget.total === 'object' ? m.budget.total : null;
    var bp = m.period && typeof m.period === 'object' ? m.period : null;
    if (bt && bp && bp.isPartial === true && Number(bt.projectedOverCents) > 0) {
      var remainDays = Math.max(1, (Number(bp.daysInMonth) || 0) - (Number(bp.elapsedDays) || 0));
      var remainCents = Number(bt.remainingCents) || 0;
      out.push({
        level: 'orange',
        category: '连续超支',
        title: '按当前节奏，月底可能超总预算',
        evidence: [
          '已花 ' + yuanText(bt.spentCents) + ' 元，总预算 ' + yuanText(bt.limitCents) + ' 元',
          '按当前日均预计全月 ' + yuanText(bt.projectedExpenseCents) + ' 元，可能超 ' + yuanText(bt.projectedOverCents) + ' 元'
        ],
        suggestion: remainCents > 0
          ? '剩余预算 ' + yuanText(remainCents) + ' 元，接下来每天先控制在 ' + yuanText(remainCents / remainDays) + ' 元以内。'
          : '总预算已用完，接下来先暂停非必要支出，别靠信用卡补缺口。'
      });
    } else if (bt && (!bp || bp.isPartial !== true) && Number(bt.spentCents) > Number(bt.limitCents)) {
      out.push({
        level: 'orange',
        category: '连续超支',
        title: '本月总预算超了',
        evidence: [
          '实际支出 ' + yuanText(bt.spentCents) + ' 元，预算 ' + yuanText(bt.limitCents) + ' 元',
          '超出 ' + yuanText((Number(bt.spentCents) || 0) - (Number(bt.limitCents) || 0)) + ' 元'
        ],
        suggestion: '下月总预算先按本月实际 ' + yuanText(bt.spentCents) + ' 元设，执行一个月后再逐步往下调。'
      });
    }

    var cmp = localExpenseCompare(m);
    if (cmp && cmp.prevCents > 0 && cmp.deltaCents < 0) {
      out.push({
        level: 'info',
        category: '支出结构',
        title: '比' + compareLabel(cmp) + '少花了',
        evidence: [
          '本期支出 ' + yuanText(cmp.currentCents) + ' 元，' + compareLabel(cmp) + ' ' + yuanText(cmp.prevCents) + ' 元',
          '少花 ' + yuanText(-cmp.deltaCents) + ' 元' + (cmp.deltaPct === null ? '' : '（' + Math.abs(cmp.deltaPct).toFixed(1) + '%）')
        ],
        suggestion: '下月预算先按本期实际 ' + yuanText(cmp.currentCents) + ' 元试行，保持现在的节奏。'
      });
    }

    var trendBox = m.trends && typeof m.trends === 'object' ? m.trends : {};
    var momList = bp && bp.isPartial === true && Array.isArray(trendBox.samePeriodItems)
      ? trendBox.samePeriodItems
      : (trendBox.mom && Array.isArray(trendBox.mom.items) ? trendBox.mom.items : []);
    var change = null;
    for (var ci = 0; ci < momList.length; ci++) {
      if (Math.abs(Number(momList[ci].deltaCents) || 0) >= 5000) { change = momList[ci]; break; }
    }
    if (change) {
      var changeUp = Number(change.deltaCents) > 0;
      out.push({
        level: changeUp ? 'yellow' : 'info',
        category: '支出结构',
        title: '「' + change.name + '」是本月变化最大的分类',
        evidence: [
          '本月 ' + yuanText(change.currentCents) + ' 元，' + compareLabel(cmp) + ' ' + yuanText(change.prevCents) + ' 元',
          (changeUp ? '多花 ' : '少花 ') + yuanText(Math.abs(Number(change.deltaCents) || 0)) + ' 元' +
            (typeof change.deltaPct === 'number' ? '（' + Math.abs(change.deltaPct).toFixed(1) + '%）' : '')
        ],
        suggestion: changeUp
          ? '先看这类明细是否有一次性支出；下月预算可先从本月实际 ' + yuanText(change.currentCents) + ' 元设起。'
          : '这个下降值得保持；下月这类预算先按本月实际 ' + yuanText(change.currentCents) + ' 元设。'
      });
    } else {
      var topList = Array.isArray(m.topCategories) ? m.topCategories : [];
      if (topList.length && Number(topList[0].cents) > 0) {
        out.push({
          level: 'info',
          category: '支出结构',
          title: '「' + topList[0].name + '」是本月最大支出',
          evidence: [
            '共 ' + yuanText(topList[0].cents) + ' 元，占总支出 ' + Number(topList[0].pct || 0).toFixed(1) + '%',
            '本月共记 ' + (Number(topList[0].count) || 0) + ' 笔'
          ],
          suggestion: '下月先只盯这一类，预算按本月实际 ' + yuanText(topList[0].cents) + ' 元设，其他类不同时收紧。'
        });
      }
    }

    var smallList = Array.isArray(m.smallFrequent) ? m.smallFrequent : [];
    if (smallList.length && Number(smallList[0].count) >= 5 && Number(smallList[0].totalCents) > 0) {
      var sf = smallList[0];
      var weeklyLimit = Math.max(1, Math.ceil((Number(sf.count) || 0) / 4) - 1);
      out.push({
        level: 'yellow',
        category: '高频小额',
        title: '「' + sf.label + '」这类小额支出比较密集',
        evidence: [
          '本月 ' + (Number(sf.count) || 0) + ' 笔，合计 ' + yuanText(sf.totalCents) + ' 元',
          typeof sf.momPct === 'number' ? '比上月变化 ' + sf.momPct.toFixed(1) + '%' : '上月没有同口径金额，暂不做百分比比较'
        ],
        suggestion: '下月把「' + sf.label + '」先控制在每周 ' + weeklyLimit + ' 次以内，月底对照笔数复盘。'
      });
    }

    var peak = m.peakDay && typeof m.peakDay === 'object' ? m.peakDay : null;
    if (peak && bp && Number(bp.avgDailyExpenseCents) > 0 && Number(peak.cents) >= Number(bp.avgDailyExpenseCents) * 2 && Number(peak.cents) >= 10000) {
      out.push({
        level: 'info',
        category: '支出结构',
        title: peak.date + ' 是本月支出最集中的一天',
        evidence: [
          '当天 ' + (Number(peak.count) || 0) + ' 笔，合计 ' + yuanText(peak.cents) + ' 元',
          '本月日均支出 ' + yuanText(bp.avgDailyExpenseCents) + ' 元'
        ],
        suggestion: '如果这类大额每月都有，下月单独预留 ' + yuanText(peak.cents) + ' 元，不要摊进日常零花。'
      });
    }

    return out.slice(0, 4);
  }

  function requestAiInsights(metrics, opts) {
    return Promise.resolve().then(function () {
      var o = opts && typeof opts === 'object' ? opts : {};
      var m = metrics && typeof metrics === 'object' && !Array.isArray(metrics) ? metrics : null;
      if (!m || !m.dataQuality || typeof m.dataQuality !== 'object' || typeof m.month !== 'string') {
        return { ok: false, reason: 'bad' };
      }
      if (!(Number(m.dataQuality.txCount) > 0)) { return { ok: false, reason: 'empty' }; }
      var assistant = XZB.core && XZB.core.assistant ? XZB.core.assistant : null;
      var llm = assistant && assistant.llm && typeof assistant.llm.chat === 'function' ? assistant.llm : null;
      var cfgView = null;
      if (llm && typeof llm.getConfig === 'function') {
        var got = llm.getConfig();
        if (got && got.ok === true && got.cfg && typeof got.cfg === 'object') { cfgView = got.cfg; }
      }
      if (!llm || !cfgView || cfgView.ready !== true) { return { ok: false, reason: 'config' }; }

      var messages = [
        { role: 'system', content: AI_SYSTEM_LINES.join('\n') },
        { role: 'user', content: JSON.stringify(toInsightPayload(m)) }
      ];
      var currentOpts = {
        timeoutMs: INSIGHT_TIMEOUT_MS,
        maxTokens: INSIGHT_MAX_TOKENS,
        extraBody: { enable_thinking: false }
      };
      var retried = false;
      var noThinkingTried = false;

      function step(res) {
        if (res && res.ok === true) {
          var parsed = parseInsightResult(choiceTextOf(res.json));
          if (!parsed) { return { ok: false, reason: 'bad' }; }
          return {
            ok: true,
            summary: normalizeSummary(parsed.summary),
            items: normalizeInsightItems(parsed.items)
          };
        }
        var code = res && typeof res.code === 'string' ? res.code : '';

        if (res && res.status === 400 && !noThinkingTried) {
          noThinkingTried = true;
          currentOpts.extraBody = {};
          return llm.chat(messages, currentOpts).then(step);
        }

        if ((code === 'E_AS_NET_TIMEOUT' || code === 'E_AS_NET_RATE') && !retried) {
          retried = true;
          if (typeof o.onRetry === 'function') {
            try { o.onRetry(); } catch (error) {  }
          }
          var wait = code === 'E_AS_NET_RATE' ? Math.min(Number(res && res.retryAfterMs) || 0, INSIGHT_RETRY_AFTER_CAP) : 0;
          return insightDelay(wait).then(function () { return llm.chat(messages, currentOpts); }).then(step);
        }
        if (code === 'E_AS_NET_TIMEOUT') { return { ok: false, reason: 'timeout' }; }
        if (code === 'E_AS_NET_RATE') { return { ok: false, reason: 'rate' }; }

        if (code === 'E_AS_NOT_CONFIGURED' || code === 'E_AS_AI_DISABLED' || code === 'E_AS_NOT_ACKED'
          || code === 'E_AS_NET_MIXED' || code === 'E_AS_NET_CONFIG' || code === 'E_AS_NET_OFFLINE') { return { ok: false, reason: 'config' }; }
        return { ok: false, reason: 'bad' };
      }

      return llm.chat(messages, currentOpts).then(step);
    }).catch(function () {
      return { ok: false, reason: 'bad' };
    });
  }

  var api = {
    buildMonthlyMetrics: buildMonthlyMetrics,
    requestAiInsights: requestAiInsights,
    buildFallbackInsights: buildFallbackInsights,
    buildLocalSummary: buildLocalSummary
  };
  Core.aiInsights = Object.freeze(api);
  if (XZB.core && XZB.core !== Core) { XZB.core.aiInsights = Core.aiInsights; }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(
  typeof window !== 'undefined'
    ? window
    : (typeof globalThis !== 'undefined' ? globalThis : this)
);
