/* ---------------------------------------------------------------------------
 * Sensemaking - runtime for the workshop lab page (ob-ai-lab.html).
 *
 * The lab was written against a small document-store API:
 *   claude.use('db')     doc(path).set/onSnapshot, collection(name).onSnapshot
 *   claude.use('user')   id(), canEdit()
 *   claude.use('sample') json(prompt)  -> AI answer parsed as JSON
 * This file provides that API on top of /api/lab.php on this server.
 *
 * Participants are anonymous: each browser gets a random id kept in
 * localStorage. The instructor is whoever is logged into the portal in the same
 * browser with an instructor account (the portal's session token is reused).
 * Live updates are polling: one cheap request every few seconds that returns
 * "unchanged" unless something was written.
 * ------------------------------------------------------------------------- */
(function (global) {
  'use strict';

  var API = '/api/lab.php';
  var POLL_MS = 3000;
  var PID_KEY = 'oblab.pid';
  var TOKEN_KEY = 'sensmaking.token';
  // ?room=test opens the «تست ai lab» sandbox: same page, separate data.
  var ROOM = (new URLSearchParams(global.location.search).get('room') || '').toLowerCase();
  var ROOM_LABELS = { test: 'تست ai lab' };
  if (!ROOM_LABELS[ROOM]) ROOM = '';
  if (ROOM) {
    document.title = ROOM_LABELS[ROOM] + ' | ' + document.title;
    document.addEventListener('DOMContentLoaded', function () {
      var b = document.createElement('div');
      b.setAttribute('role', 'note');
      b.style.cssText = 'background:#B86A0E;color:#fff;text-align:center;padding:8px 12px;font:600 15px Vazirmatn,Tahoma,sans-serif';
      b.textContent = ROOM_LABELS[ROOM] + ': نسخه آزمایشی با داده نمونه؛ جدا از کلاس اصلی.';
      document.body.insertBefore(b, document.body.firstChild);
    });
  }

  function ls(k, v) {
    try {
      if (v === undefined) return global.localStorage.getItem(k);
      global.localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  function randomId() {
    var a = new Uint8Array(16);
    (global.crypto || global.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  var pid = ls(PID_KEY);
  if (!pid || !/^[a-f0-9]{32}$/.test(pid)) { pid = randomId(); ls(PID_KEY, pid); }

  function call(payload) {
    payload.room = ROOM;
    var headers = { 'Content-Type': 'application/json', 'X-Lab-Participant': pid };
    var t = ls(TOKEN_KEY);
    if (t) headers['Authorization'] = 'Bearer ' + t;
    return fetch(API, { method: 'POST', headers: headers, body: JSON.stringify(payload), cache: 'no-store' })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || j.error) {
            var e = new Error(j.error || ('HTTP ' + r.status));
            e.code = j.code || (r.status === 429 ? 'rate_limited' : 'failed');
            throw e;
          }
          return j;
        });
      });
  }

  /* ------------------------------------------------------------ the store */
  var store = {};          // coll -> id -> data
  var version = null;
  var me = null;           // {uid, editor}
  var listeners = [];      // {kind:'doc'|'coll', coll, id, fn, last}
  var polling = null;

  function docSnap(coll, id) {
    var d = store[coll] && store[coll][id];
    return { id: id, exists: d !== undefined, data: function () { return d; } };
  }
  function collSnap(coll) {
    var m = store[coll] || {};
    return {
      docs: Object.keys(m).map(function (id) {
        return { id: id, data: function () { return m[id]; } };
      })
    };
  }
  function fire(l, force) {
    var raw = l.kind === 'doc'
      ? JSON.stringify((store[l.coll] || {})[l.id])
      : JSON.stringify(store[l.coll] || {});
    if (!force && raw === l.last) return;
    l.last = raw;
    try { l.fn(l.kind === 'doc' ? docSnap(l.coll, l.id) : collSnap(l.coll)); } catch (e) { console.error(e); }
  }
  function refresh() {
    return call({ action: 'state', v: version }).then(function (j) {
      me = { uid: j.uid, editor: !!j.editor };
      if (!j.same) { store = j.docs || {}; version = j.v; listeners.forEach(function (l) { fire(l); }); }
      return j;
    });
  }
  function startPolling() {
    if (polling) return;
    polling = setInterval(function () {
      if (document.hidden) return;
      refresh().catch(function () {});
    }, POLL_MS);
  }
  var ready = refresh().catch(function (e) {
    if (ROOM) {
      // The test room is instructor-only: replace the page with a clear note.
      var show = function () {
        document.body.innerHTML = '';
        var d = document.createElement('div');
        d.setAttribute('role', 'alert');
        d.style.cssText = 'max-width:520px;margin:15vh auto;padding:24px;background:#fff;color:#151A20;border-top:3px solid #B86A0E;border-radius:6px;font:500 16px/1.9 Vazirmatn,Tahoma,sans-serif;direction:rtl;text-align:center';
        d.textContent = e.message || 'این صفحه فقط برای مدرس است.';
        document.body.appendChild(d);
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
    }
    return null;
  });

  function split(path) {
    var p = String(path).split('/');
    return { coll: p[0], id: p.slice(1).join('/') };
  }

  var db = {
    doc: function (path) {
      var s = split(path);
      return {
        set: function (data) {
          return call({ action: 'set', coll: s.coll, id: s.id, data: data }).then(function () { return refresh(); });
        },
        onSnapshot: function (fn, onErr) {
          var l = { kind: 'doc', coll: s.coll, id: s.id, fn: fn, last: undefined };
          listeners.push(l);
          ready.then(function () { fire(l, true); startPolling(); }, onErr);
          return function () { listeners = listeners.filter(function (x) { return x !== l; }); };
        }
      };
    },
    collection: function (name) {
      return {
        onSnapshot: function (fn, onErr) {
          var l = { kind: 'coll', coll: name, fn: fn, last: undefined };
          listeners.push(l);
          ready.then(function () { fire(l, true); startPolling(); }, onErr);
          return function () { listeners = listeners.filter(function (x) { return x !== l; }); };
        }
      };
    },
    reset: function () { return call({ action: 'reset' }).then(function () { version = null; return refresh(); }); }
  };

  var user = {
    id: function () { return ready.then(function () { return me ? me.uid : null; }); },
    canEdit: function () { return ready.then(function () { return !!(me && me.editor); }); }
  };

  var sample = {
    json: function (prompt) {
      return call({ action: 'ai', prompt: String(prompt) }).then(function (j) { return j.result; });
    }
  };

  global.claude = {
    use: function (name) {
      if (name === 'db') return ready.then(function (r) { return r ? db : null; });
      if (name === 'user') return ready.then(function (r) { return r ? user : null; });
      if (name === 'sample') return ready.then(function () { return me && me.editor ? sample : null; });
      return Promise.resolve(null);
    }
  };
})(window);
