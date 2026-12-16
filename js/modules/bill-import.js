/* 小账本 2.0 · js/modules/bill-import.js —— 微信/支付宝/通用 CSV 账单解析（2.29.0 起，2.32.0 加通用 CSV） */
(function (global) {
  'use strict';

  var XZB = global.XZB || (global.XZB = {});
  var Core = XZB.Core || (XZB.Core = {});

  var HEADER_WINDOW = 40;
  var HEADER_CONFIRM_ROWS = 5;
  var MIN_COLS = 6;
  var MAX_ROWS = 2000;
  var MAX_WARNINGS = 20;
  var NOTE_MAX = 80;

  function stripBom(text) {
    return String(text == null ? '' : text).replace(/^\uFEFF/, '');
  }

  function splitCsvLine(line) {
    var out = [];
    var cur = '';
    var inQuote = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      if (inQuote) {
        if (ch === '"') {
          if (line.charAt(i + 1) === '"') { cur += '"'; i++; }
          else { inQuote = false; }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuote = true;
      } else if (ch === ',') {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  function cellCount(line) {
    return splitCsvLine(line).length;
  }

  function trimCell(v) {
    return String(v == null ? '' : v).replace(/\u3000/g, ' ').trim();
  }

  function normHeader(v) {
    return trimCell(v).replace(/（/g, '(').replace(/）/g, ')');
  }

  function cleanAmount(raw) {
    var s = trimCell(raw).replace(/[¥￥\s,]/g, '');
    if (!s || s === '/') { return NaN; }
    if (!/^-?\d+(\.\d{1,2})?$/.test(s)) { return NaN; }
    var v = Number(s);
    if (!isFinite(v)) { return NaN; }
    return Math.round(v * 100);
  }

  function daysInMonth(year, month) {
    if (month === 2) {
      return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
    }
    if (month === 4 || month === 6 || month === 9 || month === 11) { return 30; }
    return 31;
  }

  function parseDateTime(raw) {
    var s = trimCell(raw);
    var m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    if (!m) { return null; }
    var ye = Number(m[1]);
    var mo = Number(m[2]);
    var da = Number(m[3]);
    if (ye < 1000 || mo < 1 || mo > 12 || da < 1 || da > daysInMonth(ye, mo)) { return null; }
    if (m[4] !== undefined) {
      var hh = Number(m[4]);
      var mi = Number(m[5]);
      var ss = m[6] === undefined ? 0 : Number(m[6]);
      if (hh > 23 || mi > 59 || ss > 59) { return null; }
    }
    var pad = function (n) { return (n < 10 ? '0' : '') + n; };
    return {
      date: m[1] + '-' + pad(mo) + '-' + pad(da),
      time: m[4] !== undefined ? pad(hh) + ':' + m[5] : ''
    };
  }

  function uniqParts(parts) {
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = trimCell(parts[i]);
      if (!p || out.indexOf(p) >= 0) { continue; }
      out.push(p);
      if (out.join(' · ').length > NOTE_MAX) { out.pop(); break; }
    }
    return out.join(' · ').slice(0, NOTE_MAX);
  }

  function splitLogicalLines(text) {
    var raw = stripBom(text).replace(/\r\n?/g, '\n').split('\n');
    var lines = [];
    var lineNos = [];
    var cur = null;
    var startNo = 1;
    var inQuote = false;
    for (var i = 0; i < raw.length; i++) {
      var seg = raw[i];
      if (cur === null) { cur = seg; startNo = i + 1; }
      else { cur += '\n' + seg; }
      for (var j = 0; j < seg.length; j++) {
        if (seg.charAt(j) !== '"') { continue; }
        if (inQuote && seg.charAt(j + 1) === '"') { j++; }
        else { inQuote = !inQuote; }
      }
      if (!inQuote) { lines.push(cur); lineNos.push(startNo); cur = null; }
    }
    var unclosed = cur !== null;
    if (unclosed) { lines.push(cur); lineNos.push(startNo); }
    return { lines: lines, lineNos: lineNos, unclosed: unclosed };
  }

  function splitLines(text) {
    return splitLogicalLines(text).lines;
  }

  function detectSource(text) {
    var t = String(text == null ? '' : text);
    if (t.indexOf('商家订单号') >= 0 || t.indexOf('交易创建时间') >= 0) { return 'alipay'; }
    if (t.indexOf('交易类型') >= 0 && t.indexOf('当前状态') >= 0 && t.indexOf('交易单号') >= 0) { return 'wechat'; }

    if (findGenericHeader(splitLines(t)) >= 0) { return 'generic'; }
    return null;
  }

  function findGenericHeader(lines) {
    var end = Math.min(lines.length, HEADER_WINDOW + HEADER_CONFIRM_ROWS);
    for (var i = 0; i < end; i++) {
      var cells = splitCsvLine(lines[i]);
      if (cells.length < 4) { continue; }
      var mapped = mapColumns(cells);
      if (mapped.ok && mapped.map.category !== undefined) { return i; }
    }
    return -1;
  }

  function findHeaderRow(lines) {
    var limit = Math.min(HEADER_WINDOW, lines.length - HEADER_CONFIRM_ROWS - 1);
    for (var i = 0; i <= limit; i++) {
      var c0 = cellCount(lines[i]);
      if (c0 < MIN_COLS) { continue; }
      var confirmed = true;
      for (var j = 1; j <= HEADER_CONFIRM_ROWS; j++) {
        if (cellCount(lines[i + j]) !== c0) { confirmed = false; break; }
      }
      if (confirmed) { return i; }
    }

    for (var k = 0; k < Math.min(HEADER_WINDOW, lines.length); k++) {
      var cells = splitCsvLine(lines[k]);
      for (var c = 0; c < cells.length; c++) {
        var h = normHeader(cells[c]);
        if (h === '交易时间' || h === '交易创建时间' || h === '交易号') { return k; }
      }
    }
    return -1;
  }

  var SYNONYMS = {
    date: ['交易时间', '交易创建时间', '付款时间', '日期'],
    amount: ['金额(元)', '金额'],
    direction: ['收/支', '收支'],
    item: ['商品', '商品名称', '商品说明'],
    counterparty: ['交易对方'],
    txType: ['交易类型'],
    status: ['当前状态', '交易状态', '状态'],
    payWay: ['支付方式', '付款方式'],
    refNo: ['交易单号', '交易号'],
    note: ['备注'],
    category: ['分类', '类别', '账单分类'],
    account: ['账户', '账号', '付款账户']
  };
  var REQUIRED = ['date', 'amount', 'direction'];

  function mapColumns(headerCells) {
    var map = {};
    for (var c = 0; c < headerCells.length; c++) {
      var name = normHeader(headerCells[c]);
      if (!name) { continue; }
      Object.keys(SYNONYMS).forEach(function (field) {
        if (map[field] !== undefined) { return; }
        if (SYNONYMS[field].indexOf(name) >= 0) { map[field] = c; }
      });
    }
    mapDirectionFallback(headerCells, map);
    for (var r = 0; r < REQUIRED.length; r++) {
      if (map[REQUIRED[r]] === undefined) { return { ok: false, missing: REQUIRED[r] }; }
    }
    return { ok: true, map: map };
  }

  function mapDirectionFallback(headerCells, map) {
    if (map.direction !== undefined) { return; }
    for (var c = 0; c < headerCells.length; c++) {
      if (normHeader(headerCells[c]) === '类型') { map.direction = c; return; }
    }
  }

  function pickCategoryId(name, kind, categories) {
    var want = trimCell(name);
    if (!want || !Array.isArray(categories)) { return ''; }
    var i;
    var j;
    var c;
    for (i = 0; i < categories.length; i++) {
      c = categories[i];
      if (!c || (kind && c.kind !== kind)) { continue; }
      if (trimCell(c.name) === want) { return String(c.id); }
    }
    for (i = 0; i < categories.length; i++) {
      c = categories[i];
      if (!c || (kind && c.kind !== kind)) { continue; }
      var aliases = Array.isArray(c.aliases) ? c.aliases : [];
      for (j = 0; j < aliases.length; j++) {
        if (trimCell(aliases[j]) === want) { return String(c.id); }
      }
    }
    return '';
  }

  function pickAccountId(name, accounts) {
    var want = trimCell(name);
    if (!want || !Array.isArray(accounts)) { return ''; }
    for (var i = 0; i < accounts.length; i++) {
      var a = accounts[i];
      if (!a || a.archived === true) { continue; }
      if (trimCell(a.name) === want) { return String(a.id); }
    }
    return '';
  }

  function statusGate(source, status) {
    var s = trimCell(status);
    if (!s || s === '/') { return null; }
    if (s.indexOf('退款') >= 0) { return '退款相关账单未导入'; }
    if (s.indexOf('关闭') >= 0) { return '交易关闭未导入'; }
    if (s.indexOf('成功') >= 0 || s.indexOf('已存入') >= 0 ||
        s.indexOf('已收钱') >= 0 || s.indexOf('已转账') >= 0) { return null; }
    return '状态非成功：' + s;
  }

  function directionOf(raw) {
    var s = trimCell(raw);
    if (s === '收入') { return 'income'; }
    if (s === '支出') { return 'expense'; }
    return null;
  }

  function parse(text, opts) {
    try {
      var logical = splitLogicalLines(text);
      var lines = logical.lines;
      var lineNos = logical.lineNos;
      var src = detectSource(text);
      if (!src) { return { ok: false, code: 'E_BILL_SOURCE' }; }
      if (opts && opts.source && opts.source !== src) { src = String(opts.source); }

      var headerIdx = src === 'generic' ? findGenericHeader(lines) : findHeaderRow(lines);
      if (headerIdx < 0) { return { ok: false, code: 'E_BILL_HEADER' }; }
      var mapped = mapColumns(splitCsvLine(lines[headerIdx]));
      if (!mapped.ok) { return { ok: false, code: 'E_BILL_HEADER' }; }
      var map = mapped.map;

      var rows = [];
      var skipped = [];
      var warnings = [];
      var truncated = false;

      for (var i = headerIdx + 1; i < lines.length; i++) {
        var lineNo = lineNos[i];
        var line = lines[i];
        if (!trimCell(line)) { continue; }
        if (rows.length >= MAX_ROWS) { truncated = true; break; }
        var cells = splitCsvLine(line);
        var get = function (field) {
          var idx = map[field];
          return idx === undefined ? '' : (cells[idx] || '');
        };

        var dir = directionOf(get('direction'));
        if (!dir) {
          skipped.push({ line: lineNo, reason: '不计收支行（转账/理财等）' });
          continue;
        }
        var amountCents = cleanAmount(get('amount'));
        if (!isFinite(amountCents) || amountCents <= 0) {
          skipped.push({ line: lineNo, reason: '金额无法解析' });
          continue;
        }
        var when = parseDateTime(get('date'));
        if (!when) {
          skipped.push({ line: lineNo, reason: '日期无法解析' });
          continue;
        }
        var status = get('status');
        var gate = statusGate(src, status);
        if (gate) {
          skipped.push({ line: lineNo, reason: gate });
          continue;
        }

        var parts;
        if (src === 'wechat') { parts = [get('txType'), get('counterparty'), get('item')]; }
        else if (src === 'alipay') { parts = [get('counterparty'), get('item')]; }
        else { parts = [get('note'), get('counterparty'), get('item')]; }

        rows.push({
          line: lineNo,
          date: when.date,
          time: when.time,
          type: dir,
          amountCents: amountCents,
          note: uniqParts(parts),
          accountHint: trimCell(get('payWay')),
          refNo: trimCell(get('refNo')),
          status: trimCell(status),
          category: trimCell(get('category')),
          accountName: trimCell(get('account'))
        });
      }

      if (logical.unclosed) {
        warnings.push('账单末尾有引号未闭合，末行可能解析不完整；请检查账单原文');
      }
      if (truncated) {
        warnings.push('账单行数超过 ' + MAX_ROWS + ' 行，已截断；请分段时间导出后再导入');
      }
      if (skipped.length > MAX_WARNINGS) {
        warnings.push('另有 ' + (skipped.length - MAX_WARNINGS) + ' 行跳过，未逐条列出');
      }
      if (!rows.length && !skipped.length) {
        return { ok: false, code: 'E_BILL_EMPTY' };
      }
      return {
        ok: true,
        source: src,
        rows: rows,
        skipped: skipped,
        warnings: warnings,
        headerLine: lineNos[headerIdx]
      };
    } catch (error) {
      return { ok: false, code: 'E_BILL_PARSE' };
    }
  }

  Core.billImport = Object.freeze({
    detectSource: detectSource,
    parse: parse,
    pickCategoryId: pickCategoryId,
    pickAccountId: pickAccountId,
    MAX_ROWS: MAX_ROWS
  });
}(typeof window !== 'undefined' ? window : this));
