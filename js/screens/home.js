/* 小账本 2.0 · js/screens/home.js */
(function (global) {
  'use strict';

  var XZB = (global.XZB = global.XZB || {});
  var registry = XZB.screens;
  if (!registry || typeof registry.register !== 'function') {
    if (global.console && global.console.warn) {
      global.console.warn('[小账本] home 屏：屏幕注册表未就绪，跳过注册');
    }
    return;
  }

  var Core = XZB.core || XZB.Core || {};
  var dates = Core.dates || null;
  var stats = Core.stats || null;
  var recurrence = Core.recurrence || null;

  var firstPaint = true;

  var PULL_HEIGHT = 64;
  var PULL_VISUAL_MAX = PULL_HEIGHT;
  var PULL_TRIGGER = 60;
  var PULL_READY = Math.round(PULL_TRIGGER * 0.7);

  var MONTH_RE = /^\d{4}-\d{2}$/;
  var PLAN_HASH = '#/plan';

  var TEXT_OVER = '已超支';

  function uiApi() { return XZB.ui || XZB.UI || {}; }
  function kit() { return uiApi().kit || null; }
  function sheetApi() { return uiApi().sheet || null; }
  function toastApi() { return uiApi().toast || null; }
  function appApi() { return XZB.app || XZB.App || null; }
  function routerApi() { return XZB.router || XZB.Router || null; }

  function appendKids(node, kids) {
    if (kids === undefined || kids === null || kids === false) { return; }
    if (Array.isArray(kids)) {
      for (var i = 0; i < kids.length; i += 1) { appendKids(node, kids[i]); }
      return;
    }
    if (kids && typeof kids.nodeType === 'number') { node.appendChild(kids); return; }
    node.appendChild(document.createTextNode(String(kids)));
  }

  function el(tag, attrs, kids) {
    var k = kit();
    var options = attrs && typeof attrs === 'object' ? attrs : {};
    var node;
    if (k && typeof k.el === 'function') {
      node = k.el(tag, attrs, kids);
    } else {
      node = document.createElement(String(tag || 'div'));
      var className = options.className || options['class'];
      if (className) { node.className = String(className); }
      if (options.text !== undefined && options.text !== null) {
        node.textContent = String(options.text);
      }
      appendKids(node, kids !== undefined && kids !== null ? kids : options.children);
    }
    if (node && typeof node.setAttribute === 'function') {
      Object.keys(options).forEach(function (name) {
        if (name === 'className' || name === 'class' || name === 'text' || name === 'children' ||
          name === 'html' || name === 'style' || name === 'dataset' || name === 'aria' || name === 'role') {
          return;
        }
        var value = options[name];
        if (value === undefined || value === null || value === false) { return; }
        var next = value === true ? '' : String(value);
        if (typeof node.getAttribute === 'function' && node.getAttribute(name) === next) { return; }
        node.setAttribute(name, next);
      });
      if (options.role) { node.setAttribute('role', String(options.role)); }
    }
    return node;
  }

  function iconNode(name, size) {
    var k = kit();
    if (k) { return k.icon(name || 'ellipsis', size || 20); }
    var span = el('span', { className: 's-home-glyph' });
    span.textContent = String(name || '·').slice(0, 1);
    return span;
  }

  function moneyNode(cents, options) {
    var k = kit();
    if (k) { return k.money(cents, options); }
    return el('span', { text: String(cents) });
  }

  function btnNode(label, options) {
    var k = kit();
    if (k && typeof k.btn === 'function') { return k.btn(label, options); }
    var href = options && options.href;
    var node = el(href ? 'a' : 'button', { className: 'c-btn c-btn--secondary', text: label });
    if (href) { node.setAttribute('href', href); }
    return node;
  }

  function fmt(cents, options) {
    var money = Core.money || null;
    if (money && typeof money.formatCents === 'function') {
      return money.formatCents(cents, options);
    }
    return String(cents);
  }

  function toast(message, options) {
    var t = toastApi();
    if (t && typeof t.show === 'function') { t.show(message, options || {}); }
  }

  function reducedMotion() {
    try {
      return !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (error) {
      return false;
    }
  }

  function warn(message, detail) {
    if (global.console && typeof global.console.warn === 'function') {
      if (detail === undefined) { global.console.warn(message); }
      else { global.console.warn(message, detail); }
    }
  }

  function readDb(ctx) {
    if (ctx && ctx.db) { return ctx.db; }
    var app = appApi();
    if (app && typeof app.db === 'function') { return app.db() || {}; }
    return {};
  }

  function rows(db, key) {
    if (!db) { return []; }
    return Array.isArray(db[key]) ? db[key] : [];
  }

  function activeBookId(db) {
    var app = appApi();
    var state = app && app.state;
    var id = '';
    if (state && state.ui && typeof state.ui.activeBookId === 'string') {
      id = state.ui.activeBookId;
    }
    if (!id) {
      var books = rows(db, 'books');
      for (var i = 0; i < books.length; i += 1) {
        if (books[i] && books[i].archived !== true && typeof books[i].id === 'string') {
          id = books[i].id;
          break;
        }
      }
    }
    return typeof id === 'string' ? id : '';
  }

  function todayStr() {
    if (dates && typeof dates.todayStr === 'function') { return dates.todayStr(); }
    return '';
  }

  function monthOf(dateText) {
    return String(dateText || '').slice(0, 7);
  }

  function monthLabel(month) {
    var parts = String(month || '').split('-');
    if (parts.length !== 2) { return ''; }
    return Number(parts[0]) + ' 年 ' + Number(parts[1]) + ' 月';
  }

  function humanDate(dateText) {
    if (dates && typeof dates.formatHuman === 'function') {
      return dates.formatHuman(dateText);
    }
    return String(dateText || '');
  }

  function daysInMonth(month) {
    var parts = String(month || '').split('-');
    if (parts.length !== 2) { return 30; }
    var y = Number(parts[0]);
    var m = Number(parts[1]);
    if (!y || !m) { return 30; }
    return new Date(y, m, 0).getDate();
  }

  function dailyCents(remainingCents, daysLeft) {
    var left = Number(daysLeft) || 0;
    if (left <= 0) { return 0; }
    var rest = Math.max(0, Number(remainingCents) || 0);
    return Math.floor(rest / left);
  }

  function daysLeftOf(month, today) {
    var left = daysInMonth(month) - (Number(String(today || '').slice(8, 10)) || 1) + 1;
    return left > 0 ? left : 0;
  }

  function homeBaseHash() {
    var router = routerApi();
    if (router && typeof router.hash === 'function') {
      try { return router.hash({ view: 'home', sub: '', params: {} }); } catch (error) {  }
    }
    return '#/home';
  }

  function readSummary(db, month, scope) {
    var out = stats && typeof stats.monthSummary === 'function'
      ? stats.monthSummary(db, month, scope)
      : { incomeCents: 0, expenseCents: 0, netCents: 0, count: 0 };
    if (!out || typeof out !== 'object') {
      out = { incomeCents: 0, expenseCents: 0, netCents: 0, count: 0 };
    }
    return out;
  }

  function readBudget(db, month, scope) {
    var out = stats && typeof stats.budgetProgress === 'function'
      ? stats.budgetProgress(db, month, scope)
      : { totalCents: 0, spentCents: 0, remainingCents: 0, pct: 0, state: 'none' };
    if (!out || typeof out !== 'object') {
      out = { totalCents: 0, spentCents: 0, remainingCents: 0, pct: 0, state: 'none' };
    }
    if (out.month === undefined) { out.month = month; }
    return out;
  }

  var FIT_TIERS = [
    { min: 12, cls: 's-home-head__value--tight' },
    { min: 11, cls: 's-home-head__value--smaller' },
    { min: 10, cls: 's-home-head__value--small' },
    { min: 8, cls: 's-home-head__value--compact' }
  ];
  function fitValueClass(node) {
    if (!node || !node.classList) { return; }
    var len = String(node.textContent || '').length;
    for (var i = 0; i < FIT_TIERS.length; i++) {
      node.classList.remove(FIT_TIERS[i].cls);
    }

    for (var j = 0; j < FIT_TIERS.length; j++) {
      if (len >= FIT_TIERS[j].min) { node.classList.add(FIT_TIERS[j].cls); break; }
    }
    return node;
  }

  function paintValue(node, cents) {
    if (!node) { return; }
    while (node.firstChild) { node.removeChild(node.firstChild); }
    node.appendChild(moneyNode(Math.abs(Number(cents) || 0)));
    fitValueClass(node);
  }

  function summaryColumn(label, cents, kind, refs) {
    var col = el('div', { className: 's-home-head__col s-home-head__col--' + kind });
    col.appendChild(el('span', { className: 's-home-head__label', text: label }));
    var value = el('span', { className: 's-home-head__value' });
    value.appendChild(moneyNode(Math.abs(Number(cents) || 0)));
    fitValueClass(value);
    col.appendChild(value);
    if (refs) { refs[kind] = value; }
    return col;
  }

  function buildHead(book, month, summary, view) {
    var bookName = book && book.name ? String(book.name) : '日常账本';
    var head = el('header', { className: 's-home-head' });
    head.setAttribute('data-home-head', '1');

    var top = el('div', { className: 's-home-head__top' });

    var entry = el('a', {
      className: 's-home-head__books c-pressable',
      href: '#/books',
      'aria-label': '账本 ' + bookName + '，切换到账本列表'
    });
    entry.appendChild(iconNode('book', 24));
    top.appendChild(entry);

    var brand = el('h1', { className: 's-home-head__brand', text: '小账本' });

    brand.classList.add('app-title');
    brand.setAttribute('tabindex', '-1');
    top.appendChild(brand);

    var assistantEntry = el('a', {
      className: 's-home-head__spacer c-pressable',
      href: '#/assistant',
      'aria-label': '打开小助手，一句话记账'
    });
    assistantEntry.appendChild(iconNode('sparkles', 24));
    top.appendChild(assistantEntry);
    head.appendChild(top);

    var sum = el('div', { className: 's-home-head__summary' });
    sum.setAttribute('data-home-summary', '1');

    var meta = el('div', { className: 's-home-head__meta' });
    var monthText = el('span', {
      className: 's-home-head__label',
      text: (monthLabel(month) || '本月') + ' · 本月支出'
    });
    meta.appendChild(monthText);
    meta.appendChild(el('span', { className: 's-home-head__book', text: bookName }));

    var budgetLink = el('a', {
      className: 's-home-head__budget-link',
      href: PLAN_HASH,
      'aria-label': '本月未设置预算，去设置本月预算'
    });
    budgetLink.appendChild(document.createTextNode('设置预算'));
    meta.appendChild(budgetLink);
    if (view) { view.budgetLink = budgetLink; }
    var hasBudget = !!(view && view.budget && Number(view.budget.totalCents) > 0);
    budgetLink.hidden = hasBudget;
    sum.appendChild(meta);

    var hero = el('div', { className: 's-home-head__hero' });
    var expenseValue = el('span', { className: 's-home-head__value' });
    expenseValue.appendChild(moneyNode(Math.abs(Number(summary.expenseCents) || 0)));
    fitValueClass(expenseValue);
    hero.appendChild(expenseValue);
    sum.appendChild(hero);

    var refs = { month: monthText, expense: expenseValue };
    var foot = el('p', { className: 's-home-head__foot' });
    foot.appendChild(el('span', { text: '收入 ' }));
    var incomeValue = el('span', { className: 's-home-head__foot-num' });
    incomeValue.appendChild(moneyNode(Math.abs(Number(summary.incomeCents) || 0)));
    foot.appendChild(incomeValue);
    foot.appendChild(el('span', { text: ' · 结余 ' }));
    refs.balance = el('span', { className: 's-home-head__foot-num' });
    refs.balance.appendChild(moneyNode(Number(summary.netCents) || 0));
    foot.appendChild(refs.balance);
    refs.income = incomeValue;
    sum.appendChild(foot);
    head.appendChild(sum);
    if (view) { view.head = refs; }
    return head;
  }

  function openBudgetStatus(view) {
    if (view && (view.dead || view.destroyed)) { return; }
    var sheet = sheetApi();
    if (!sheet || typeof sheet.open !== 'function') { return; }
    sheet.open({ title: '本月预算', content: budgetSheetContent(view) });
  }

  function budgetSheetContent(view) {
    var list = [];
    var budget = (view && view.budget) || {};
    var totalCents = Number(budget.totalCents) || 0;
    var spentCents = Number(budget.spentCents) || 0;

    if (totalCents <= 0) {

      list.push(sheetRow({
        title: '本月未设置预算',
        sub: '设置后这里显示已用、剩余与日均可用'
      }));
      list.push(btnNode('去设置月度预算', { variant: 'secondary', href: PLAN_HASH }));
      return list;
    }

    var remainingCents = totalCents - spentCents;
    var pct = Number(budget.pct) || 0;
    var overCents = spentCents - totalCents;
    var danger = budget.state === 'over' || overCents > 0;
    var month = String(budget.month || (view && view.month) || '');
    var left = daysLeftOf(month, view && view.today);

    list.push(sheetRow({
      title: '已用',
      sub: '预算 ' + fmt(totalCents),
      value: moneyNode(spentCents),
      strong: true
    }));

    list.push(sheetRow({
      title: '剩余',
      sub: '占预算 ' + pctText(pct) + '%',
      value: moneyNode(remainingCents),
      expense: remainingCents < 0
    }));

    list.push(sheetRow({
      title: '日均可用',
      sub: '本月还剩 ' + left + ' 天',
      value: moneyNode(dailyCents(remainingCents, left))
    }));

    if (danger || pct >= 80 || budget.state === 'warn') {
      list.push(budgetWarnRow(danger, pct));
    }

    if (assistantEntryOn(view)) {
      list.push(btnNode('问问小助手怎么调整', {
        variant: 'secondary',
        href: budgetAskHash(month)
      }));
    }
    return list;
  }

  function pctText(pct) {
    return String(Math.round((Number(pct) || 0) * 10) / 10);
  }

  function assistantEntryOn(view) {
    var prefs = (view && view.ctx && view.ctx.prefs) || (appApi() && appApi().prefs);
    var v = null;
    if (prefs && typeof prefs.get === 'function') {
      try { v = prefs.get('assistant.contextualEntry'); } catch (error) { v = null; }
    }
    return v !== false;
  }

  function budgetAskHash(month) {
    var q = '本月预算还能用多少？照这样花月底会超吗？';
    return '#/assistant?from=home&m=' + encodeURIComponent(String(month || '')) + '&q=' + encodeURIComponent(q);
  }

  function sheetRow(options) {
    var o = options || {};

    var row = el('div', { className: 'c-row' });
    var main = el('div', { className: 'c-row__main' });
    main.appendChild(el('span', { className: 'c-row__title', text: o.title }));
    if (o.sub) { main.appendChild(el('span', { className: 'c-row__sub', text: o.sub })); }
    row.appendChild(main);
    if (o.value) {
      var className = 'c-row__value u-tabular';
      if (o.strong) { className += ' c-row__value--strong'; }
      if (o.expense) { className += ' c-row__value--expense'; }
      var slot = el('span', { className: className });
      slot.appendChild(o.value);
      row.appendChild(slot);
    }
    return row;
  }

  function budgetWarnRow(danger, pct) {
    var k = kit();

    var row = el('div', { className: 'c-row' });
    var tile = k && typeof k.tile === 'function'
      ? k.tile('warning', { tone: danger ? 'danger' : 'warn' })
      : el('span', { className: 'c-tile c-tile--' + (danger ? 'danger' : 'warn') });
    tile.setAttribute('aria-hidden', 'true');
    row.appendChild(tile);

    var main = el('div', { className: 'c-row__main' });
    main.appendChild(el('span', { className: 'c-row__title', text: danger ? TEXT_OVER : '预警' }));
    row.appendChild(main);

    row.appendChild(el('span', {
      className: 'c-badge ' + (danger ? 'c-badge--danger' : 'c-badge--warn'),
      text: danger
        ? TEXT_OVER + ' ' + Math.max(0, Math.round((Number(pct) || 0) - 100)) + '%'
        : '已用 ' + Math.round(Number(pct) || 0) + '%'
    }));
    return row;
  }

  function buildBudget(view) {
    var budget = (view && view.budget) || {};
    var totalCents = Number(budget.totalCents) || 0;
    if (totalCents <= 0) { return null; }

    var spentCents = Number(budget.spentCents) || 0;
    var remainingCents = totalCents - spentCents;
    var overCents = Math.max(0, spentCents - totalCents);
    var pct = Number(budget.pct) || 0;
    var danger = overCents > 0 || budget.state === 'over';
    var k = kit();

    var card = el('div', {
      className: 's-home-budget c-pressable' + (danger ? ' s-home-budget--danger' : ''),
      role: 'button',
      tabindex: '0',
      'data-home-budget': '1',
      'aria-label': '本月预算已用百分之' + Math.round(pct) + '，打开预算状态'
    });
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');

    function activate() {
      if (view.dead || view.destroyed) { return; }
      openBudgetStatus(view);
    }
    card.addEventListener('click', activate);
    card.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') { return; }
      event.preventDefault();
      activate();
    });

    var head = el('div', { className: 's-home-budget__head' });
    head.appendChild(el('span', { className: 's-home-budget__title', text: '本月预算' }));
    if (danger) {
      head.appendChild(el('span', { className: 'c-badge c-badge--danger', text: TEXT_OVER }));
    } else {
      head.appendChild(el('span', {
        className: 's-home-budget__remain',
        text: '剩 ' + fmt(Math.max(0, remainingCents))
      }));
    }
    card.appendChild(head);

    var nums = el('p', { className: 's-home-budget__nums' });
    nums.appendChild(el('span', { className: 's-home-budget__nums-key', text: '已用 ' }));
    var spentNode = el('span', { className: 's-home-budget__nums-spent' });
    spentNode.appendChild(moneyNode(spentCents, { size: 'md' }));
    nums.appendChild(spentNode);
    nums.appendChild(el('span', {
      className: 's-home-budget__nums-total',
      text: ' / ' + fmt(totalCents)
    }));
    card.appendChild(nums);

    if (k) { card.appendChild(k.bar(pct, danger ? 'danger' : '')); }

    var today = String((view && view.today) || '');
    var month = monthOf(today);
    if (danger) {
      card.appendChild(el('p', {
        className: 's-home-budget__daily-text',
        text: '已用 ' + pctText(pct) + '% · 超出 ' + fmt(overCents)
      }));
    } else if (remainingCents > 0 && String(budget.month || month) === month) {
      var left = daysLeftOf(month, today);
      card.appendChild(el('p', {
        className: 's-home-budget__daily-text',
        text: '每天可花 ' + fmt(dailyCents(remainingCents, left)) + ' · 还剩 ' + left + ' 天'
      }));
    }
    return card;
  }

  function buildDue(list) {
    if (!list.length) { return null; }
    var earliest = list[0];
    var sum = 0;
    for (var i = 0; i < list.length; i += 1) {
      if (String(list[i].dueDate) < String(earliest.dueDate)) { earliest = list[i]; }
      sum += Math.abs(Number(list[i].amountCents) || 0);
    }

    var section = el('section', { className: 's-home-due', 'aria-label': '待入账定期账单' });
    var main = el('div', { className: 's-home-due__main' });

    var holder = el('span', { className: 's-home-due__icon' });
    holder.setAttribute('aria-hidden', 'true');
    holder.appendChild(iconNode('repeat', 24));
    main.appendChild(holder);

    var body = el('div', { className: 's-home-due__body' });
    body.appendChild(el('p', {
      className: 's-home-due__title',
      text: list.length + ' 笔定期账单待入账'
    }));
    body.appendChild(el('p', {
      className: 's-home-due__sub',
      text: '最早应付 ' + humanDate(earliest.dueDate) + (sum > 0 ? ' · 共 ' + fmt(sum) : '')
    }));
    main.appendChild(body);
    section.appendChild(main);

    section.appendChild(el('a', { className: 's-home-due__link', href: '#/plan', text: '去处理' }));
    return section;
  }

  function findEntity(list, id) {
    var items = Array.isArray(list) ? list : [];
    if (!id) { return null; }
    for (var i = 0; i < items.length; i += 1) {
      if (items[i] && items[i].id === id) { return items[i]; }
    }
    return null;
  }

  function buildHabit(view) {
    var habitCore = XZB.Core && XZB.Core.habit;
    if (!habitCore || typeof habitCore.suggestHabits !== 'function') { return null; }
    var app = appApi();
    var prefs = (view && view.ctx && view.ctx.prefs) || (app && app.prefs) || null;
    var now = new Date();
    var tip = habitCore.suggestHabits(view.db, prefs, now);
    if (!tip) { return null; }

    var cat = findEntity(view.db && view.db.categories, tip.categoryId);
    var acc = findEntity(view.db && view.db.accounts, tip.accountId);
    var catName = cat && cat.name ? String(cat.name) : '这笔';
    var subParts = ['上次 ' + fmt(Math.abs(Number(tip.amountCents) || 0))];
    if (acc && acc.name) { subParts.push(String(acc.name)); }
    if (tip.lastDate) { subParts.push(humanDate(tip.lastDate)); }

    var section = el('section', { className: 's-home-habit', 'aria-label': '习惯记账建议' });
    var iconBox = el('span', { className: 's-home-habit__icon' });
    iconBox.setAttribute('aria-hidden', 'true');
    iconBox.appendChild(iconNode(cat && cat.icon ? cat.icon : 'tag', 24));
    section.appendChild(iconBox);

    var main = el('div', { className: 's-home-habit__body' });
    main.appendChild(el('p', { className: 's-home-habit__title', text: '该记「' + catName + '」了吗？' }));
    main.appendChild(el('p', { className: 's-home-habit__sub', text: subParts.join(' · ') }));
    section.appendChild(main);

    var pre = {
      type: tip.type,
      amountCents: tip.amountCents,
      categoryId: tip.categoryId,
      accountId: tip.accountId,
      note: tip.note
    };
    var go = btnNode('记一下', {
      variant: 'secondary',
      href: '#/add?pre=' + encodeURIComponent(JSON.stringify(pre))
    });
    go.classList.add('s-home-habit__go');
    section.appendChild(go);

    var skip = el('button', { className: 's-home-habit__skip', type: 'button', text: '忽略' });
    skip.addEventListener('click', function () {
      habitCore.dismiss(prefs, tip, new Date());
      section.hidden = true;
    });
    section.appendChild(skip);
    return section;
  }

  function ledgerPlaceholder() {
    var k = kit();
    if (k && typeof k.empty === 'function') {
      return k.empty({
        icon: 'list',
        iconSize: 36,
        title: '明细暂时不可用',
        text: '刷新页面后再试'
      });
    }
    return el('div', { className: 'c-empty', text: '明细暂时不可用' });
  }

  function mountLedger(host, ctx, view) {
    var ledger = null;
    if (registry && typeof registry.get === 'function') {
      try { ledger = registry.get('ledger'); } catch (error) { ledger = null; }
    }
    if (!ledger || typeof ledger.render !== 'function') {
      warn('[home] 明细模块缺失');
      host.appendChild(ledgerPlaceholder());
      return null;
    }
    var options = {
      embedded: true,
      baseHash: homeBaseHash(),
      stickyTop: 0,
      onMonthChange: function (month) { refreshMonth(view, month); },
      onBudgetStatus: function () { openBudgetStatus(view); }
    };
    try {
      return ledger.render(host, ctx, options) || null;
    } catch (error) {
      if (global.console && typeof global.console.error === 'function') {
        global.console.error('[home] 嵌入明细渲染失败', error);
      }
      while (host.firstChild) { host.removeChild(host.firstChild); }
      host.appendChild(ledgerPlaceholder());
      return null;
    }
  }

  function refreshMonth(view, month) {
    if (!view || view.dead || view.destroyed) { return; }
    var next = String(month || '');
    if (!MONTH_RE.test(next) || next === view.month) { return; }
    view.month = next;

    if (view.head && view.head.month) {
      view.head.month.textContent = (monthLabel(next) || '本月') + ' · 本月支出';
    }
    var summary = readSummary(view.db, next, view.scope);
    paintValue(view.head && view.head.income, summary.incomeCents);
    paintValue(view.head && view.head.expense, summary.expenseCents);
    if (view.head && view.head.balance) {
      while (view.head.balance.firstChild) { view.head.balance.removeChild(view.head.balance.firstChild); }
      view.head.balance.appendChild(moneyNode(Number(summary.netCents) || 0));
    }

    view.budget = readBudget(view.db, next, view.scope);
    if (view.budgetLink) {
      view.budgetLink.hidden = Number(view.budget.totalCents) > 0;
    }
    var prev = view.budgetCard;
    var nextCard = buildBudget(view);
    if (prev && prev.parentNode) {
      if (nextCard) { prev.parentNode.replaceChild(nextCard, prev); }
      else { prev.parentNode.removeChild(prev); }
    } else if (nextCard && view.inner) {
      var anchor = view.inner.firstChild;
      view.inner.insertBefore(nextCard, anchor);
    }
    view.budgetCard = nextCard || null;
  }

  function bindPullRefresh(scroller, pull, contentEls, host, isDead) {
    var app = appApi();
    if (!scroller || !pull || !contentEls || !contentEls.length) { return null; }
    if (!app || typeof app.refresh !== 'function') { return null; }

    var startX = 0;
    var startY = 0;
    var tracking = false;
    var pulled = false;
    var ready = false;
    var busy = false;
    var raf = 0;
    var pending = null;
    var settleTimer = 0;
    var settleDone = null;
    var lastText = pull.textContent;
    var reduced = false;
    try {
      reduced = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (error) { reduced = false; }

    function dead() {
      return typeof isDead === 'function' && isDead() === true;
    }

    function setText(text) {
      if (text === lastText) { return; }
      lastText = text;
      pull.textContent = text;
    }

    function paint(y) {
      var offset = y > 0 ? y : 0;
      pull.style.transform = 'translate3d(0,' + (offset - PULL_HEIGHT) + 'px,0)';
      for (var i = 0; i < contentEls.length; i += 1) {
        contentEls[i].style.transform = 'translate3d(0,' + offset + 'px,0)';
      }
    }

    function flush() {
      raf = 0;
      if (pending === null) { return; }
      var y = pending;
      pending = null;
      if (dead()) { return; }
      paint(y);
    }

    function queue(y) {
      pending = y;
      if (raf) { return; }
      if (typeof global.requestAnimationFrame === 'function') {
        raf = global.requestAnimationFrame(flush);
      } else {
        raf = global.setTimeout(flush, 16);
      }
    }

    function cancelFrame() {
      if (!raf) { return; }
      if (typeof global.cancelAnimationFrame === 'function') { global.cancelAnimationFrame(raf); }
      else { global.clearTimeout(raf); }
      raf = 0;
      pending = null;
    }

    function flushNow() {
      if (pending === null) { return; }
      var y = pending;
      cancelFrame();
      paint(y);
    }

    function clearSettling() {
      if (settleTimer) { global.clearTimeout(settleTimer); settleTimer = 0; }
      if (settleDone && typeof pull.removeEventListener === 'function') {
        pull.removeEventListener('transitionend', settleDone);
      }
      settleDone = null;
      if (host && host.classList) { host.classList.remove('is-pull-settling'); }
    }

    function resetTransforms() {
      pull.style.transform = '';
      for (var i = 0; i < contentEls.length; i += 1) { contentEls[i].style.transform = ''; }
    }

    function settle() {
      cancelFrame();
      clearSettling();
      if (dead()) { return; }
      if (reduced) {
        resetTransforms();
        return;
      }

      void pull.offsetHeight;
      if (host && host.classList) { host.classList.add('is-pull-settling'); }
      paint(0);

      settleTimer = global.setTimeout(function () {
        settleTimer = 0;
        clearSettling();
        resetTransforms();
      }, 260);
    }

    function onStart(event) {
      if (busy || dead() || scroller.scrollTop > 0) { return; }
      var touch = event.touches && event.touches[0];
      if (!touch) { return; }
      clearSettling();
      startX = touch.clientX;
      startY = touch.clientY;
      tracking = true;
      pulled = false;
      ready = false;
    }

    function onMove(event) {
      if (!tracking || busy) { return; }
      var touch = event.touches && event.touches[0];
      if (!touch) { return; }
      if (scroller.scrollTop > 0) {
        tracking = false;
        pulled = false;
        ready = false;
        queue(0);
        setText('下拉刷新');
        return;
      }
      var dy = touch.clientY - startY;
      var dx = touch.clientX - startX;
      if (dy <= 0) {
        if (pulled) {
          pulled = false;
          ready = false;
          queue(0);
          setText('下拉刷新');
        }
        return;
      }
      if (!pulled) {

        if (dy < 8 || Math.abs(dx) > dy) { return; }
        pulled = true;
        if (host && host.classList) { host.classList.add('is-pulling'); }
      }

      if (event.cancelable) {
        try { event.preventDefault(); } catch (error) {  }
      }
      var visual = Math.min(PULL_VISUAL_MAX, Math.round(dy * 0.7));
      ready = visual >= PULL_READY;
      queue(visual);
      setText(ready ? '松开刷新' : '下拉刷新');
    }

    function onEnd() {
      if (!tracking || busy) { return; }
      tracking = false;
      flushNow();
      if (host && host.classList) { host.classList.remove('is-pulling'); }
      if (!pulled || !ready) {
        setText('下拉刷新');
        settle();
        return;
      }
      busy = true;
      setText('正在刷新…');

      cancelFrame();
      paint(PULL_READY);
      if (host) { host.setAttribute('aria-busy', 'true'); }
      var result = null;
      try { result = app.refresh(); } catch (error) { result = null; }
      var finish = function () {
        busy = false;
        if (host) { host.removeAttribute('aria-busy'); }

        if (!dead()) { settle(); }
        if (result && result.ok === false) {
          toast('刷新失败，请稍后重试', { type: 'danger' });
        } else {
          toast('已刷新', { type: 'success' });
        }
      };
      if (result && typeof result.then === 'function') { result.then(finish, finish); }
      else { global.setTimeout(finish, 360); }
    }

    function onCancel() {
      tracking = false;
      if (host && host.classList) { host.classList.remove('is-pulling'); }
      ready = false;
      if (!busy) { setText('下拉刷新'); settle(); }
    }

    scroller.addEventListener('touchstart', onStart, { passive: true });

    scroller.addEventListener('touchmove', onMove, { passive: false });
    scroller.addEventListener('touchend', onEnd, { passive: true });
    scroller.addEventListener('touchcancel', onCancel, { passive: true });

    return function unbind() {
      scroller.removeEventListener('touchstart', onStart, { passive: true });
      scroller.removeEventListener('touchmove', onMove, { passive: false });
      scroller.removeEventListener('touchend', onEnd, { passive: true });
      scroller.removeEventListener('touchcancel', onCancel, { passive: true });
      cancelFrame();
      clearSettling();
      if (host) {
        host.classList.remove('is-pulling');
        host.removeAttribute('aria-busy');
      }
    };
  }

  var REMINDER_TITLE_NAME = '巴克';
  var REMINDER_DELAY_MS = 320;
  var reminderChecked = false;
  var activeReminder = null;

  function hasTxOn(db, date) {
    var rows = db && Array.isArray(db.transactions) ? db.transactions : [];
    for (var i = 0; i < rows.length; i += 1) {
      var item = rows[i];
      if (item && item.date === date && item.deleted !== true) { return true; }
    }
    return false;
  }

  function dayLabel(date) {
    var m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(date || ''));
    if (!m) { return ''; }
    return Number(m[1]) + '月' + Number(m[2]) + '日';
  }

  function removeReminder() {
    if (!activeReminder || !activeReminder.parentNode) { activeReminder = null; return; }
    activeReminder.parentNode.removeChild(activeReminder);
    activeReminder = null;
  }

  function markReminderShown(today) {
    var app = appApi();
    if (!app || !app.reminder || typeof app.reminder.save !== 'function') { return; }
    try {
      var pending = app.reminder.save({ lastDate: today });
      if (pending && typeof pending.catch === 'function') {
        pending.catch(function () {  });
      }
    } catch (error) {  }
  }

  function goAdd() {
    var router = XZB.router;
    if (router && typeof router.hash === 'function') {
      try {
        global.location.hash = router.hash({ view: 'add', sub: '', params: {} });
        return;
      } catch (error) {  }
    }
    global.location.hash = '#/add';
  }

  function buildReminder(today) {
    var doc = global.document;
    function mk(tag, className, text) {
      var item = doc.createElement(tag);
      if (className) { item.className = className; }
      if (text != null) { item.textContent = text; }
      return item;
    }

    var mask = mk('div', 'c-reminder-mask');
    mask.setAttribute('data-reminder', '1');
    var card = mk('div', 'c-reminder-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', 'c-reminder-title');

    var ico = mk('div', 'c-reminder-ico');

    var icoSvg = iconNode('book', 24);
    if (icoSvg) {
      ico.appendChild(icoSvg);
    } else {
      ico.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"'
        + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
        + '<rect x="4.8" y="3" width="14.4" height="18" rx="3"/>'
        + '<path d="M8.4 3v18"/><path d="M11.8 8.6h4.4M11.8 12.4h4.4"/></svg>';
    }

    var title = mk('h2', 'c-reminder-title', REMINDER_TITLE_NAME + '，今天记账了吗？');
    title.id = 'c-reminder-title';

    var sub = mk('p', 'c-reminder-sub');
    var label = dayLabel(today);
    sub.appendChild(doc.createTextNode(label ? label + '还没有流水' : '今天还没有流水'));
    sub.appendChild(mk('br'));
    sub.appendChild(doc.createTextNode('三十秒就能补上'));

    var primary = mk('button', 'c-reminder-primary', '去记一笔');
    primary.setAttribute('type', 'button');
    var ghost = mk('button', 'c-reminder-ghost', '今天先不记了');
    ghost.setAttribute('type', 'button');

    primary.addEventListener('click', function () {
      removeReminder();
      markReminderShown(today);
      goAdd();
    });
    ghost.addEventListener('click', function () {
      removeReminder();
      markReminderShown(today);
    });

    card.appendChild(ico);
    card.appendChild(title);
    card.appendChild(sub);
    card.appendChild(primary);
    card.appendChild(ghost);
    mask.appendChild(card);
    return mask;
  }

  function scheduleReminder(view) {
    if (reminderChecked) { return; }
    reminderChecked = true;
    var app = appApi();
    if (!app || !app.reminder || typeof app.reminder.get !== 'function') { return; }
    var today = (view && view.today) || todayStr();
    global.setTimeout(function () {
      if (!view || view.dead || view.destroyed) { return; }
      var pending;
      try { pending = app.reminder.get(); } catch (error) { return; }
      if (!pending || typeof pending.then !== 'function') { return; }
      pending.then(function (state) {
        if (!view || view.dead || view.destroyed) { return; }
        var has = hasTxOn(view.db, today);
        var show = false;
        try {
          show = typeof app.reminder.shouldPrompt === 'function'
            ? app.reminder.shouldPrompt(state, today, has)
            : false;
        } catch (error) { show = false; }
        if (!show) { return; }
        var doc = global.document;
        if (!doc || !doc.body) { return; }
        if (doc.querySelector('[data-reminder="1"]')) { return; }
        activeReminder = buildReminder(today);
        doc.body.appendChild(activeReminder);
      }).catch(function () {  });
    }, REMINDER_DELAY_MS);
  }

  function render(root, ctx) {
    root = root || document.createElement('div');
    var db = readDb(ctx);
    var today = todayStr();
    var month = monthOf(today);
    var bookId = activeBookId(db);

    var books = rows(db, 'books');
    var book = null;
    for (var i = 0; i < books.length; i += 1) {
      if (books[i] && books[i].id === bookId) { book = books[i]; break; }
    }
    if (!book && books.length) { book = books[0] || null; }

    var scope = bookId ? { bookId: bookId } : undefined;

    var params = (ctx && ctx.params) || {};

    var view = {
      dead: false,
      destroyed: false,
      db: db,
      ctx: ctx,
      scope: scope,
      today: today,
      month: month,
      budget: null,
      controller: null,
      head: null,
      inner: null,
      budgetCard: null
    };
    var summary = readSummary(db, month, scope);
    view.budget = readBudget(db, month, scope);

    var due = recurrence && typeof recurrence.dueInstances === 'function'
      ? recurrence.dueInstances(db, today) || []
      : [];
    if (bookId) {
      due = due.filter(function (item) { return !item.bookId || item.bookId === bookId; });
    }

    var viewBody = el('div', { className: 's-home-view' });
    viewBody.setAttribute('data-home-view', '1');
    root.appendChild(viewBody);

    var pull = el('div', {
      className: 's-home-pull',
      text: '下拉刷新',
      role: 'status',
      'aria-live': 'polite'
    });
    viewBody.appendChild(pull);
    var head = buildHead(book, month, summary, view);
    viewBody.appendChild(head);

    var inner = el('div', { className: 's-home-inner' });
    view.inner = inner;

    var habitCard = buildHabit(view);
    if (habitCard) { inner.appendChild(habitCard); }

    var budgetCard = buildBudget(view);
    view.budgetCard = budgetCard;
    if (budgetCard) { inner.appendChild(budgetCard); }

    var dueCard = buildDue(due);
    if (dueCard) { inner.appendChild(dueCard); }

    var ledgerHost = el('div');
    inner.appendChild(ledgerHost);

    viewBody.appendChild(inner);
    root.appendChild(viewBody);

    var unbindPull = bindPullRefresh(
      root.closest ? root.closest('.app-screen') : null,
      pull,
      [head, inner],
      viewBody,
      function () { return view.dead; }
    );

    var targetScroll = Number(ctx && ctx.scrollTop) || 0;
    ctx.afterMount = function () {
      scheduleReminder(view);
      global.setTimeout(function () {
        if (view.dead || view.destroyed) { return; }
        view.controller = mountLedger(ledgerHost, ctx, view);
        if (targetScroll > 0) {
          var screenEl = ledgerHost.closest ? ledgerHost.closest('.app-screen') : null;
          if (screenEl) {
            try { screenEl.scrollTop = targetScroll; } catch (error) {  }
          }
        }
      }, 0);
    };

    if (String(params.focus || '') === 'budget') {
      global.setTimeout(function () {
        if (view.dead || view.destroyed) { return; }
        var target = view.budgetCard || view.budgetLink;
        if (!target) { return; }
        try { target.focus(); } catch (error) { warn('[home] 预算入口聚焦失败', error); }
        if (typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'center', behavior: 'auto' });
        }
      }, 0);
    }

    if (firstPaint && kit() && !reducedMotion()) {
      kit().stagger([habitCard, budgetCard, dueCard].filter(Boolean), { step: 34 });
      firstPaint = false;
    }

    if (due.length > 0) {
      inner.setAttribute('data-due-count', String(due.length));
    }

    return {

      destroy: function () {
        if (view.destroyed) { return; }
        view.destroyed = true;
        var controller = view.controller;
        view.controller = null;
        if (controller && typeof controller.destroy === 'function') {
          try { controller.destroy(); } catch (error) { warn('[home] 销毁嵌入明细失败', error); }
        }
        if (typeof unbindPull === 'function') { unbindPull(); }
        removeReminder();
        view.dead = true;
      }
    };
  }

  var screen = {
    title: '首页',
    immersive: true,
    subtitle: '',
    render: render
  };

  XZB.screens.register('home', screen);
}(window));
