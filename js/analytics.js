// Besucher-Zählung für DeineSchrift. Ohne Zustimmung wird nichts gesendet.
// Bewusst keine Sitzungsaufnahmen: nur Seitenaufrufe, Land, Gerät und Klick-Positionen in %.
(function () {
  var KEY = 'ds-consent';
  var VID = 'ds-vid';
  var ENDPOINT = '/api/collect';

  function read(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function store(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { /* Speicher gesperrt: dann eben nicht merken */ }
  }

  // Widerruf auf der Datenschutz-Seite: Entscheidung auf „nein“, Besucher-Kennung löschen.
  function wireRevoke() {
    var btn = document.getElementById('ds-widerruf');
    if (!btn) return;
    btn.addEventListener('click', function () {
      store(KEY, 'no');
      try { localStorage.removeItem(VID); } catch (e) {}
      var box = document.getElementById('ds-consent');
      if (box) box.remove();
      var st = document.getElementById('ds-widerruf-status');
      if (st) st.textContent = 'Erledigt: Ab jetzt wird nichts mehr gezählt.';
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireRevoke);
  else wireRevoke();

  // Browser mit „Global Privacy Control“ gelten als Widerspruch: nichts senden, kein Banner.
  if (navigator.globalPrivacyControl) return;
  function send(events) {
    // Nach einem Widerruf sofort nichts mehr senden (außer der Entscheidung selbst)
    events = events.filter(function (e) { return e.type === 'consent' || read(KEY) === 'yes'; });
    if (!events.length) return;
    try {
      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(events),
        keepalive: true,
      }).catch(function () {});
    } catch (e) {}
  }
  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function track(vid) {
    var r = null;
    try {
      var h = document.referrer && new URL(document.referrer).host;
      r = h && h !== location.host ? h : null;
    } catch (e) {}
    var utm = new URLSearchParams(location.search).get('utm_source');
    send([{ type: 'pv', path: location.pathname, vid: vid, ref: r, utm: utm }]);

    var buf = [];
    document.addEventListener('click', function (e) {
      var de = document.documentElement;
      if (!de.scrollWidth || !de.scrollHeight) return;
      buf.push({
        type: 'click',
        path: location.pathname,
        vid: vid,
        x: +((e.pageX / de.scrollWidth) * 100).toFixed(2),
        y: +((e.pageY / de.scrollHeight) * 100).toFixed(2),
      });
    }, true);
    function flush() { if (buf.length) send(buf.splice(0)); }
    setInterval(flush, 10000);
    addEventListener('pagehide', flush);
  }

  function startTracking() {
    var vid = read(VID);
    if (!vid) { vid = newId(); store(VID, vid); }
    track(vid);
  }

  function decide(val, box) {
    store(KEY, val);
    send([{ type: 'consent', path: location.pathname, val: val }]);
    if (box) box.remove();
    if (val === 'yes') startTracking();
  }

  function button(text, primary) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.style.cssText = 'font:inherit;padding:9px 14px;border-radius:8px;cursor:pointer;border:1px solid ' +
      (primary ? '#2f6f5e' : '#c9c4b8') + ';background:' + (primary ? '#2f6f5e' : '#fff') +
      ';color:' + (primary ? '#fff' : '#1d1d1b');
    return b;
  }

  function showBanner() {
    var box = document.createElement('div');
    box.id = 'ds-consent';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Einwilligung zur Besucher-Statistik');
    box.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;max-width:460px;margin:0 auto;z-index:9999;' +
      'background:#f8f6f1;color:#1d1d1b;border:1px solid #d6d2c8;border-radius:12px;padding:16px;' +
      'font:15px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.15)';

    var h = document.createElement('h2');
    h.textContent = 'Besuche zählen?';
    h.style.cssText = 'margin:0 0 6px;font-size:17px';
    var p = document.createElement('p');
    p.textContent = 'Wir würden gern zählen, welche Seiten besucht werden, um DeineSchrift zu verbessern. Keine Cookies, keine Namen, keine IP-Adresse; nach 90 Tagen gelöscht. ';
    p.style.margin = '0 0 12px';
    var more = document.createElement('a');
    more.href = '/datenschutz#statistik';
    more.textContent = 'Details';
    more.style.color = 'inherit';
    p.appendChild(more);
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    var no = button('Alles ablehnen', false);
    var yes = button('Akzeptieren', true);
    no.onclick = function () { decide('no', box); };
    yes.onclick = function () { decide('yes', box); };
    row.append(no, yes);
    box.append(h, p, row);
    document.body.appendChild(box);
  }

  var c = read(KEY);
  if (c === 'yes') startTracking();
  else if (c === null) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showBanner);
    else showBanner();
  }
})();
