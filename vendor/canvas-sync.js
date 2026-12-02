/* ---------------------------------------------------------------------------
 * Sensemaking - login and saving for the typed exercise canvases.
 *
 * Used by ob-canvases.html, thirty-percent-board.html, role-redesign-board.html:
 *   <script src="vendor/canvas-sync.js" data-board="thirty-percent"
 *           data-key="thirty-pct-board-v1"></script>
 *   <script type="text/plain" id="board-main"> ...the page's own code... </script>
 *
 * The page's code runs only after login. Before it runs, the participant's
 * saved canvas is fetched from /api/canvas.php and exposed as CanvasSync.data;
 * with data-key it is also written to localStorage[key + ":" + code], which is
 * where the boards read their state from. The page calls CanvasSync.push(state)
 * whenever it saves; pushes are debounced and sent to the server.
 *
 * Login: username is a number 1111-9999, password is the same number.
 * An instructor logged into the portal in the same browser also gets a picker
 * to open any participant's canvas read-only (?view=1234).
 * ------------------------------------------------------------------------- */
(function (global) {
  'use strict';

  var me = document.currentScript;
  var BOARD = me.getAttribute('data-board');
  var KEY = me.getAttribute('data-key');
  var API = 'api/canvas.php';
  var USER_KEY = 'canvas.user';
  var TOKEN_KEY = 'sensmaking.token';
  var DEBOUNCE_MS = 800;

  function ls(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  var toEn = function (s) { return String(s || '').replace(/[۰-۹]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'.indexOf(d); }).replace(/[٠-٩]/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'.indexOf(d); }).trim(); };
  var fa = function (s) { return String(s).replace(/\d/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; }); };
  function validCode(u, p) { return /^\d{4}$/.test(u) && Number(u) >= 1111 && u === p; }

  function call(payload) {
    var h = { 'Content-Type': 'application/json' };
    var t = ls(TOKEN_KEY);
    if (t) h.Authorization = 'Bearer ' + t;
    return fetch(API, { method: 'POST', headers: h, body: JSON.stringify(payload), cache: 'no-store' })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || j.error) { var e = new Error(j.error || ('HTTP ' + r.status)); e.status = r.status; throw e; }
          return j;
        });
      });
  }

  /* ------------------------------------------------------------- styles */
  var css = document.createElement('style');
  css.textContent =
    '.cs-gate{position:fixed;inset:0;z-index:9999;background:rgba(5,15,23,.72);display:grid;place-items:center;padding:16px;font-family:Vazirmatn,Tahoma,sans-serif;direction:rtl}' +
    '.cs-gate form{background:#fff;color:#151A20;border-radius:8px;padding:24px 22px;width:min(360px,100%);display:flex;flex-direction:column;gap:12px;box-shadow:0 10px 40px rgba(0,0,0,.35)}' +
    '.cs-gate h2{margin:0;font-size:20px}.cs-gate p{margin:0;font-size:13px;color:#4E5964;line-height:1.7}' +
    '.cs-gate label{display:flex;flex-direction:column;gap:4px;font-size:14px;font-weight:600}' +
    '.cs-gate input{font:inherit;font-size:18px;padding:10px 12px;border:1px solid #CDD2D8;border-radius:6px;direction:ltr;text-align:center;letter-spacing:.2em}' +
    '.cs-gate button{font:inherit;font-weight:600;font-size:16px;padding:11px;border:0;border-radius:6px;background:#B86A0E;color:#fff;cursor:pointer}' +
    '.cs-gate .err{color:#C8102E;font-size:13px;min-height:1.2em}' +
    '.cs-bar{position:fixed;left:12px;bottom:12px;z-index:9998;display:flex;flex-wrap:wrap;gap:8px;align-items:center;max-width:calc(100vw - 24px);background:#151A20;color:#E3EBF0;border-radius:8px;padding:7px 10px;font:500 13px Vazirmatn,Tahoma,sans-serif;direction:rtl;box-shadow:0 4px 16px rgba(0,0,0,.3)}' +
    '.cs-bar b{font-weight:700}.cs-bar .st{color:#9FD8B0}.cs-bar .st.bad{color:#FFB4A9}.cs-bar .st.busy{color:#F2C47A}' +
    '.cs-bar button,.cs-bar select{font:inherit;font-size:12px;background:transparent;color:#E3EBF0;border:1px solid #4E5964;border-radius:5px;padding:3px 8px;cursor:pointer}' +
    '.cs-bar select option{color:#151A20}' +
    '.cs-view{position:sticky;top:0;z-index:9997;background:#0B6E7C;color:#fff;text-align:center;padding:8px;font:600 14px Vazirmatn,Tahoma,sans-serif}' +
    '@media print{.cs-bar,.cs-gate,.cs-view{display:none!important}}';
  document.head.appendChild(css);

  /* -------------------------------------------------------------- state */
  var params = new URLSearchParams(location.search);
  var view = toEn(params.get('view') || '');
  if (!/^\d{4}$/.test(view)) view = '';
  var code = ls(USER_KEY);
  if (!validCode(code || '', code || '')) code = null;

  var CS = global.CanvasSync = {
    board: BOARD,
    user: null,        // the code whose canvas is open
    data: null,        // that canvas as saved on the server, or null
    readOnly: false,
    push: function () {},
    // Instructor only (portal session in this browser): every saved canvas of this board.
    list: function () { return ls(TOKEN_KEY) ? call({ action: 'list', board: BOARD }) : Promise.reject(new Error('no session')); }
  };

  var bar, stEl, pending = null, timer = null, inflight = false;

  function status(text, cls) { if (stEl) { stEl.textContent = text; stEl.className = 'st' + (cls ? ' ' + cls : ''); } }

  function flush() {
    if (!pending || inflight) return;
    var data = pending; pending = null; inflight = true;
    status('در حال ذخیره…', 'busy');
    call({ action: 'set', board: BOARD, user: code, pass: code, data: data })
      .then(function () { status('ذخیره شد ✓'); })
      .catch(function (e) {
        if (!pending) pending = data;
        status(e.status === 413 ? 'متن خیلی بلند است؛ ذخیره نشد' : 'ذخیره نشد؛ دوباره تلاش می‌کنیم…', 'bad');
        if (e.status !== 413) { clearTimeout(timer); timer = setTimeout(flush, 5000); }
      })
      .then(function () { inflight = false; if (pending) { clearTimeout(timer); timer = setTimeout(flush, DEBOUNCE_MS); } });
  }

  function makeBar() {
    bar = document.createElement('div');
    bar.className = 'cs-bar';
    bar.setAttribute('role', 'status');
    var who = document.createElement('span');
    who.innerHTML = 'کاربر <b>' + fa(code) + '</b>';
    stEl = document.createElement('span');
    var out = document.createElement('button');
    out.type = 'button'; out.textContent = 'خروج';
    out.addEventListener('click', function () {
      flush();
      ls(USER_KEY, null);
      location.href = location.pathname;
    });
    bar.append(who, stEl, out);
    document.body.appendChild(bar);
    status(CS.data ? 'بوم ذخیره‌شده شما باز شد' : 'هر تغییری خودکار ذخیره می‌شود');
    instructorPicker();
  }

  function instructorPicker() {
    if (!ls(TOKEN_KEY)) return;
    call({ action: 'list', board: BOARD }).then(function (j) {
      var sel = document.createElement('select');
      sel.setAttribute('aria-label', 'دیدن بوم شرکت‌کنندگان');
      var o0 = document.createElement('option');
      o0.value = ''; o0.textContent = 'مدرس: بوم‌های همه (' + fa(j.rows.length) + ')';
      sel.appendChild(o0);
      j.rows.forEach(function (r) {
        var o = document.createElement('option');
        o.value = r.code; o.textContent = 'کاربر ' + fa(r.code);
        if (r.code === view) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        location.href = location.pathname + (sel.value ? '?view=' + sel.value : '');
      });
      bar.insertBefore(sel, bar.lastChild);
    }).catch(function () {});
  }

  function runMain() {
    var src = document.getElementById('board-main');
    var s = document.createElement('script');
    s.textContent = src.textContent;
    src.parentNode.insertBefore(s, src.nextSibling);
  }

  function open(dataRow) {
    CS.data = dataRow;
    if (KEY) {
      var k = KEY + ':' + CS.user;
      if (dataRow) ls(k, JSON.stringify(dataRow));
      else if (CS.readOnly) ls(k, null);
    }
    if (CS.readOnly) {
      var v = document.createElement('div');
      v.className = 'cs-view';
      v.textContent = 'بوم کاربر ' + fa(CS.user) + (dataRow ? '' : ' (هنوز چیزی ذخیره نکرده)') + ' | فقط برای دیدن؛ تغییرها ذخیره نمی‌شوند.';
      document.body.insertBefore(v, document.body.firstChild);
    } else {
      CS.push = function (state) {
        pending = JSON.parse(JSON.stringify(state));
        status('تغییر ذخیره‌نشده…', 'busy');
        clearTimeout(timer); timer = setTimeout(flush, DEBOUNCE_MS);
      };
    }
    runMain();
    makeBar();
  }

  function start() {
    if (view && ls(TOKEN_KEY)) {
      CS.user = view; CS.readOnly = true;
      call({ action: 'list', board: BOARD })
        .then(function (j) { var r = j.rows.filter(function (x) { return x.code === view; })[0]; open(r ? r.data : null); })
        .catch(function () { alert('برای دیدن بوم دیگران باید با حساب مدرس در پورتال وارد شده باشید.'); location.href = location.pathname; });
      return;
    }
    if (!code) { fromPortal(); return; }
    CS.user = code;
    call({ action: 'get', board: BOARD, user: code, pass: code })
      .then(function (j) { open(j.data); })
      .catch(function () {
        // Offline: open from this browser's copy; pushes retry until the server answers.
        var local = KEY ? ls(KEY + ':' + code) : null;
        open(local ? JSON.parse(local) : null);
        status('اتصال به سرور برقرار نشد؛ دوباره تلاش می‌کنیم', 'bad');
      });
  }

  // Someone already signed into the portal with a workshop code (1111-9999)
  // is not asked to sign in again.
  function fromPortal() {
    if (!ls(TOKEN_KEY)) { gate(); return; }
    var h = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + ls(TOKEN_KEY) };
    fetch('api/auth.php', { method: 'POST', headers: h, body: JSON.stringify({ action: 'me' }), cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var m = j && j.user && /^(\d{4})@/.exec(j.user.email || '');
        if (m && Number(m[1]) >= 1111) { code = m[1]; ls(USER_KEY, code); start(); } else gate();
      })
      .catch(gate);
  }

  function gate() {
    var g = document.createElement('div');
    g.className = 'cs-gate';
    g.innerHTML =
      '<form novalidate><h2>ورود به بوم تمرین</h2>' +
      '<p>یک عدد چهاررقمی بین ۱۱۱۱ تا ۹۹۹۹ انتخاب کنید و به خاطر بسپارید. رمز هم همان عدد است. با همین عدد از هر دستگاهی دوباره به بوم خودتان برمی‌گردید.</p>' +
      '<label>نام کاربری<input name="u" inputmode="numeric" autocomplete="username" maxlength="4" required></label>' +
      '<label>رمز<input name="p" type="password" inputmode="numeric" autocomplete="current-password" maxlength="4" required></label>' +
      '<div class="err" role="alert"></div><button type="submit">ورود</button></form>';
    document.body.appendChild(g);
    var f = g.querySelector('form'), err = g.querySelector('.err');
    f.u.focus();
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var u = toEn(f.u.value), p = toEn(f.p.value);
      if (!validCode(u, p)) { err.textContent = 'نام کاربری عددی از ۱۱۱۱ تا ۹۹۹۹ است و رمز همان عدد.'; return; }
      err.textContent = '';
      f.querySelector('button').disabled = true;
      call({ action: 'login', user: u, pass: p })
        .then(function () { ls(USER_KEY, u); code = u; g.remove(); start(); })
        .catch(function (x) { err.textContent = x.status === 401 ? x.message : 'اتصال برقرار نشد. دوباره امتحان کنید.'; f.querySelector('button').disabled = false; });
    });
  }

  // Last-moment save when the tab is closed or hidden.
  function beacon() {
    if (!pending || !code || CS.readOnly) return;
    try {
      navigator.sendBeacon(API, new Blob([JSON.stringify({ action: 'set', board: BOARD, user: code, pass: code, data: pending })], { type: 'application/json' }));
      pending = null;
    } catch (e) {}
  }
  addEventListener('pagehide', beacon);
  document.addEventListener('visibilitychange', function () { if (document.hidden) beacon(); });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(window);
