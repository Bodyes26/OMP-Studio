// Harness di monitoraggio e reporting per le anteprime dei prototipi UI (ANT-009, ANT-010).
//
// Inietta uno script leggero prima di qualsiasi altro script nel documento HTML servito:
// - Intercetta window 'error' e 'unhandledrejection' catturando messaggio, riga e colonna.
// - Ispeziona #error-boundary per intercettare errori di montaggio React.
// - Attende la quiete del DOM, delle risorse e dei timer brevi, con un tetto di 3 s.
// - Misura le dimensioni reali del documento (scrollWidth/scrollHeight).
// - Se snapshot e' richiesto, carica html-to-image da `/_vendor/` (D-P2: anche a rete
//   spenta) e cattura document.body
//   (html2canvas non funziona: clona la pagina in un iframe, vietato dall'origine opaca della sandbox).
//   La libreria serializza il DOM in un SVG: un commento HTML con "--" (lecito in HTML,
//   vietato in XML) rende l'immagine illeggibile. Le immagini remote non si possono
//   rileggere (la CSP non ha connect-src e quasi nessuna manda gli header CORS), quindi
//   un segnaposto che non e' un GIF valido faceva rifiutare l'intera cattura.
// - Invia l'esito a Studio con window.parent.postMessage.
// - Se l'HTML statico e' richiesto (accesso agenti, R-AGA-18), allega il DOM renderizzato
//   senza script ne' gestori, con una CSP che vieta esecuzione e rete: un artefatto che
//   il client puo' aprire senza eseguire nulla fuori dal sandbox.

// Lo script viene ridotto a una sola riga e iniettato senza a capo: cosi' le righe degli
// errori riportati all'agente coincidono con quelle del suo file in proto/.
// Per questo il corpo non deve contenere commenti `//`.
// In fase di cattura arrivano anche i fallimenti di caricamento di img/script/link: non sono
// ErrorEvent e String(event) darebbe solo "[object Event]", quindi si riporta l'URL.
// Gli errori arrivati dopo l'invio dell'esito (es. caricamento della libreria di snapshot)
// non riguardano il codice dell'agente e vengono ignorati.
/**
 * Attesa di quiete: si chiude quando non c'e' piu' rete in corso e il DOM non
 * cambia da `SETTLE_QUIET_MS`. Il tetto di 3 s resta (ANT-009): oltre, l'esito
 * parte lo stesso. Prima si aspettavano 400 ms fissi a ogni mutazione, che
 * sommavano al tempo di conferma di ogni anteprima (PF-P4).
 */
export const SETTLE_QUIET_MS = 60;
export const SETTLE_CAP_MS = 3000;

/** Decisione pura dell'attesa, riusata dallo script (una sola verita'). */
export function settleFinished(pending: number, quietMs: number, capReached: boolean): boolean {
	return capReached || (pending <= 0 && quietMs >= SETTLE_QUIET_MS);
}

export interface HarnessOptions {
	/** Perche' html-to-image stia offline (PF-P1); `legacy` tiene unpkg. */
	htmlToImageUrl?: string;
	legacy?: boolean;
}

const DEFAULT_HTML_TO_IMAGE = '/_vendor/html-to-image-1.11.13.js';
const LEGACY_HTML_TO_IMAGE = 'https://unpkg.com/html-to-image@1.11.13/dist/html-to-image.js';

export function buildPreviewHarnessScript(
	id: string,
	snapshot: boolean,
	staticHtml = false,
	options: HarnessOptions = {}
): string {
	const safeId = JSON.stringify(id);
	const snapshotBool = snapshot ? 'true' : 'false';
	const staticBool = staticHtml ? 'true' : 'false';
	const htmlToImage = JSON.stringify(
		options.htmlToImageUrl ?? (options.legacy ? LEGACY_HTML_TO_IMAGE : DEFAULT_HTML_TO_IMAGE)
	);
	// La funzione viaggia come sorgente: una sola implementazione, verificabile
	// direttamente nei test Node (`settleFinished`).
	const settleDecision = settleFinished.toString().replaceAll('SETTLE_QUIET_MS', String(SETTLE_QUIET_MS));
	return `<script>
(function() {
  var previewId = ${safeId};
  var snapshotRequested = ${snapshotBool};
  var staticRequested = ${staticBool};
  var errors = [];
  var finished = false;
  var lastSnapshot = null;
  var lastSnapshotError = null;
  var framesReady = false;
  var trialStarted = false;
  var trialResult = null;
  var pendingNetwork = 0;
  var SETTLE_QUIET_MS = ${String(SETTLE_QUIET_MS)};
  var SETTLE_CAP_MS = ${String(SETTLE_CAP_MS)};
  var nativeSetTimeout = window.setTimeout.bind(window);
  var nativeClearTimeout = window.clearTimeout.bind(window);
  var liveTimers = {};
  /* Richiamata dell'attesa quando la rete si svuota: la definisce startSettle. */
  var settlePump = null;
  /* Decisione di quiete condivisa con il modulo (PF-P4). */
  var settleFinished = ${settleDecision};

  function pushError(err) {
    if (!err || finished) return;
    errors.push(err);
  }

  window.addEventListener('error', function(event) {
    var target = event.target;
    if (target && target !== window && target.tagName) {
      var url = target.src || target.href || '';
      pushError({ message: 'Failed to load ' + target.tagName.toLowerCase() + (url ? ' ' + url : '') });
      return;
    }
    var msg = event.message || (event.error && event.error.message) || 'Unknown error';
    pushError({
      message: msg,
      source: event.filename || undefined,
      line: typeof event.lineno === 'number' ? event.lineno : undefined,
      column: typeof event.colno === 'number' ? event.colno : undefined
    });
  }, true);

  window.addEventListener('unhandledrejection', function(event) {
    var reason = event.reason;
    var msg = (reason && reason.message) || String(reason || 'Unhandled rejection');
    pushError({
      message: 'Unhandled rejection: ' + msg
    });
  }, true);

  function checkErrorBoundary() {
    try {
      var eb = document.getElementById('error-boundary');
      if (eb) {
        var text = (eb.textContent || '').trim();
        var isVisible = !eb.classList.contains('hidden') && eb.style.display !== 'none';
        if (text && (isVisible || /error|errore/i.test(text))) {
          var exists = errors.some(function(e) { return e.message.indexOf(text) !== -1; });
          if (!exists) {
            pushError({ message: text });
          }
        }
      }
    } catch {}
  }

  /* Misura dichiarata da una tavola di Studio Design, altrimenti null. */
  function boardSize() {
    var meta = document.querySelector('meta[name="studio-design-frame"]');
    var size = meta ? String(meta.getAttribute('content') || '').split(' ') : [];
    return size.length === 2 && Number(size[0]) > 0 && Number(size[1]) > 0 ? { width: Number(size[0]), height: Number(size[1]) } : null;
  }

  function pageSize() {
    var board = boardSize();
    if (board) return board;
    var width = Math.max(
      document.documentElement ? document.documentElement.scrollWidth : 0,
      document.body ? document.body.scrollWidth : 0,
      window.innerWidth || 1280
    );
    var height = Math.max(
      document.documentElement ? document.documentElement.scrollHeight : 0,
      document.body ? document.body.scrollHeight : 0,
      window.innerHeight || 800
    );
    return { width: width, height: height };
  }

  function finishAck() {
    if (finished) return;
    checkErrorBoundary();
    finished = true;
    var size = pageSize();
    var width = size.width;
    var height = size.height;

    /* Tavola di Studio Design: misura dichiarata dal documento (la cattura e'
       grande quanto la tavola, non quanto la finestra) e misure di ogni livello
       [data-op-id], come il measureScript di OpenPaper. */
    var layout = null;
    if (boardSize()) layout = measureDesign();

    function measureDesign() {
      try {
        var world = document.querySelector('[data-op-world]');
        if (!world) return null;
        var wr = world.getBoundingClientRect();
        var round = function(n) { return Math.round(n * 100) / 100; };
        var out = {};
        var nodes = document.querySelectorAll('[data-op-id]');
        for (var i = 0; i < nodes.length; i++) {
          var el = nodes[i];
          var r = el.getBoundingClientRect();
          var parentEl = el.parentElement ? el.parentElement.closest('[data-op-id]') : null;
          var x = r.left - wr.left;
          var y = r.top - wr.top;
          if (parentEl) {
            var pr = parentEl.getBoundingClientRect();
            x = r.left - pr.left - (parentEl.clientLeft || 0);
            y = r.top - pr.top - (parentEl.clientTop || 0);
          }
          out[el.getAttribute('data-op-id')] = { worldX: round(r.left - wr.left), worldY: round(r.top - wr.top), x: round(x), y: round(y), width: round(r.width), height: round(r.height) };
        }
        return out;
      } catch (e) {
        return null;
      }
    }

    function serializeStatic() {
      try {
        var clone = document.documentElement.cloneNode(true);
        var drop = clone.querySelectorAll('script, noscript, iframe, object, embed, base, link, meta[http-equiv]');
        for (var d = 0; d < drop.length; d++) {
          if (drop[d].parentNode) drop[d].parentNode.removeChild(drop[d]);
        }
        var nodes = clone.querySelectorAll('*');
        for (var n = 0; n < nodes.length; n++) {
          var attrs = nodes[n].attributes;
          for (var a = attrs.length - 1; a >= 0; a--) {
            var attrName = String(attrs[a].name).toLowerCase();
            var attrValue = String(attrs[a].value || '').trim().toLowerCase();
            if (attrName.indexOf('on') === 0 || attrValue.indexOf('javascript:') === 0) {
              nodes[n].removeAttribute(attrs[a].name);
            }
          }
        }
        var head = clone.querySelector('head');
        if (!head) {
          head = document.createElement('head');
          clone.insertBefore(head, clone.firstChild);
        }
        var csp = document.createElement('meta');
        csp.setAttribute('http-equiv', 'Content-Security-Policy');
        csp.setAttribute('content', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:");
        head.insertBefore(csp, head.firstChild);
        var charset = document.createElement('meta');
        charset.setAttribute('charset', 'utf-8');
        head.insertBefore(charset, head.firstChild);
        var html = '<!doctype html>' + clone.outerHTML;
        if (html.length > 2000000) return { error: 'Static HTML larger than 2 MB' };
        return { html: html };
      } catch (e) {
        return { error: String((e && e.message) || e) };
      }
    }
    var staticResult = staticRequested ? serializeStatic() : null;

    function networkBytes() {
      try {
        var entries = performance.getEntriesByType ? performance.getEntriesByType('resource') : [];
        var total = 0;
        for (var i = 0; i < entries.length; i++) total += entries[i].transferSize || entries[i].encodedBodySize || 0;
        return total;
      } catch (e) {
        return 0;
      }
    }

    function sendAck(snapshotData, snapshotError) {
      lastSnapshot = snapshotData || null;
      lastSnapshotError = snapshotError || null;
      var payload = {
        type: 'studio-preview-ack',
        version: 1,
        id: previewId,
        ok: errors.length === 0,
        errors: errors,
        width: width,
        height: height,
        bytes: networkBytes()
      };
      if (snapshotData) payload.snapshot = snapshotData;
      if (layout) payload.layout = layout;
      if (window.studioOptions && window.studioOptions.wired) payload.optionsWired = window.studioOptions.wired();
      if (snapshotError) payload.snapshotError = snapshotError;
      if (trialResult) payload.trial = trialResult;
      if (staticResult && staticResult.html) payload.staticHtml = staticResult.html;
      if (staticResult && staticResult.error) payload.staticHtmlError = staticResult.error;
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(payload, '*');
        }
      } catch (err) {
        console.error('Failed to postMessage preview ack', err);
      }
    }

    if (!snapshotRequested) {
      sendAck(null, null);
      return;
    }
    takeSnapshot(null, sendAck);
  }

  /* Le prove di una tavola (SD-039) chiedono piu' immagini: la cattura non
     dipende dalla conferma e lascia il documento com'era. */
  function takeSnapshot(target, deliver) {
    function describeError(err) {
      if (err && typeof err === 'object' && err.type && !err.message) {
        var target = err.target;
        var where = target && target.tagName ? ' on ' + String(target.tagName).toLowerCase() : '';
        return err.type + where;
      }
      return (err && err.message) || String(err);
    }

    function prepareSnapshotDom(root) {
      var comments = [];
      if (typeof document.createTreeWalker === 'function') {
        var walker = document.createTreeWalker(root, 128, null);
        while (walker.nextNode()) comments.push(walker.currentNode);
      }
      for (var c = 0; c < comments.length; c++) {
        if (comments[c].parentNode) comments[c].parentNode.removeChild(comments[c]);
      }
      var imgs = root.querySelectorAll('img');
      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i];
        if (!img.naturalWidth || !img.naturalHeight) continue;
        try {
          var scratch = document.createElement('canvas');
          scratch.width = img.naturalWidth;
          scratch.height = img.naturalHeight;
          scratch.getContext('2d').drawImage(img, 0, 0);
          img.removeAttribute('srcset');
          img.src = scratch.toDataURL('image/png');
        } catch (e) {}
      }
      var canvases = root.querySelectorAll('canvas');
      for (var k = 0; k < canvases.length; k++) {
        try { canvases[k].toDataURL(); }
        catch (e) {
          var blank = document.createElement('canvas');
          blank.width = canvases[k].width || 1;
          blank.height = canvases[k].height || 1;
          if (canvases[k].parentNode) canvases[k].parentNode.replaceChild(blank, canvases[k]);
        }
      }
      var styles = root.querySelectorAll('style');
      for (var s = 0; s < styles.length; s++) {
        /* Solo se serve: riscrivere un foglio fa ripartire le sue animazioni. */
        var css = styles[s].textContent;
        var local = css.replace(/url\(\s*['"]?https?:[^)]+\)/gi, 'none');
        if (local !== css) styles[s].textContent = local;
      }
      var nodes = root.querySelectorAll('*');
      for (var n = 0; n < nodes.length; n++) {
        var el = nodes[n];
        var bgImage = '';
        try { bgImage = getComputedStyle(el).backgroundImage || ''; } catch (e) { bgImage = ''; }
        if (bgImage.indexOf('http:') !== -1) el.style.backgroundImage = 'none';
        var mask = '';
        try { mask = getComputedStyle(el).webkitMaskImage || getComputedStyle(el).maskImage || ''; } catch (e) { mask = ''; }
        if (mask.indexOf('http:') !== -1) {
          el.style.webkitMaskImage = 'none';
          el.style.maskImage = 'none';
        }
      }
    }

    /* Il clone della libreria perde lo scorrimento dei riquadri e lo stato dei
       controlli: lo scorrimento diventa uno spostamento dei figli, tolto dopo. */
    function holdState(root) {
      var undo = [];
      var fields = root.querySelectorAll('input[type="checkbox"], input[type="radio"], option');
      for (var f = 0; f < fields.length; f++) {
        var name = fields[f].tagName === 'OPTION' ? 'selected' : 'checked';
        if (fields[f][name] !== fields[f].hasAttribute(name)) {
          var on = fields[f][name];
          fields[f].toggleAttribute(name, on);
          fields[f][name] = on;
        }
      }
      var all = root.querySelectorAll('*');
      for (var i = 0; i < all.length; i++) {
        var left = all[i].scrollLeft;
        var top = all[i].scrollTop;
        if ((!left && !top) || /^(TEXTAREA|INPUT|SELECT)$/.test(all[i].tagName)) continue;
        for (var c = 0; c < all[i].children.length; c++) {
          var child = all[i].children[c];
          if (!child.style || /^(fixed|sticky)$/.test(getComputedStyle(child).position)) continue;
          undo.push([child, child.getAttribute('style')]);
          child.style.setProperty('transition', 'none', 'important');
          child.style.setProperty('translate', -left + 'px ' + -top + 'px', 'important');
        }
      }
      return function() {
        for (var u = undo.length - 1; u >= 0; u--) {
          if (undo[u][1] === null) undo[u][0].removeAttribute('style');
          else undo[u][0].setAttribute('style', undo[u][1]);
        }
      };
    }

    function capture() {
      var restore = null;
      try {
        var lib = window.htmlToImage;
        if (!lib || !document.body) {
          deliver(null, 'html-to-image unavailable or document.body missing');
          return;
        }
        prepareSnapshotDom(document.body);
        var size = pageSize();
        var crop = null;
        if (target) {
          var box = target.getBoundingClientRect();
          crop = { x: Math.max(0, Math.floor(box.left + window.scrollX - 12)), y: Math.max(0, Math.floor(box.top + window.scrollY - 12)), width: Math.ceil(box.width + 24), height: Math.ceil(box.height + 24) };
        }
        restore = holdState(document.body);
        var shotWidth = Math.min(size.width, 1280);
        var shotHeight = Math.min(size.height, 2400);
        var bg = getComputedStyle(document.body).backgroundColor;
        if (!bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') bg = getComputedStyle(document.documentElement).backgroundColor;
        if (!bg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent') bg = '#ffffff';
        lib.toCanvas(document.body, {
          width: shotWidth,
          height: shotHeight,
          pixelRatio: 1,
          skipFonts: true,
          backgroundColor: bg,
          imagePlaceholder: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
          onImageErrorHandler: function() {},
          filter: function(node) { return node.nodeType !== 8; }
        }).then(function(canvas) {
          restore();
          if (crop && crop.x < canvas.width && crop.y < canvas.height) {
            var part = document.createElement('canvas');
            part.width = Math.min(crop.width, canvas.width - crop.x);
            part.height = Math.min(crop.height, canvas.height - crop.y);
            part.getContext('2d').drawImage(canvas, -crop.x, -crop.y);
            canvas = part;
          }
          var dataUrl = canvas.toDataURL('image/png');
          var mimeType = 'image/png';
          if (dataUrl.length > 500000) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.8);
            mimeType = 'image/jpeg';
          }
          var commaIdx = dataUrl.indexOf(',');
          deliver({ mimeType: mimeType, data: commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl }, null);
        }).catch(function(err) {
          restore();
          deliver(null, 'Snapshot capture error: ' + describeError(err));
        });
      } catch (e) {
        if (restore) restore();
        deliver(null, 'Snapshot exception: ' + describeError(e));
      }
    }

    /* html-to-image aspetta un requestAnimationFrame dopo il decode dell'immagine.
       WebKit sospende i frame di una finestra non visibile (Studio dietro altre
       finestre mentre un agente chiede lo snapshot): la cattura restava appesa
       fino al timeout. Il frame vero vince se arriva; altrimenti basta un timer. */
    if (!framesReady) {
    framesReady = true;
    var nativeFrame = window.requestAnimationFrame ? window.requestAnimationFrame.bind(window) : null;
    window.requestAnimationFrame = function(callback) {
      var fired = false;
      var fallback = nativeSetTimeout(function() {
        if (!fired) { fired = true; callback(performance.now()); }
      }, 100);
      return nativeFrame ? nativeFrame(function(time) {
        if (!fired) { fired = true; nativeClearTimeout(fallback); callback(time); }
      }) : fallback;
    };
    }

    if (window.htmlToImage) {
      capture();
    } else {
      var script = document.createElement('script');
      script.src = ${htmlToImage};
      script.onload = capture;
      script.onerror = function() {
        deliver(null, 'Failed to load html-to-image from ' + ${htmlToImage});
      };
      (document.head || document.documentElement).appendChild(script);
    }
  }

  /* Segnali veri di quiete (PF-P4): la rete in corso conta, cosi' l'esito non
     parte prima che React abbia finito di caricare qualcosa. */
  function trackNetwork(imagesOnly) {
    if (!imagesOnly) {
    try {
      var nativeFetch = window.fetch;
      if (nativeFetch) {
        window.fetch = function() {
          pendingNetwork += 1;
          if (settlePump) settlePump();
          var settle = function() {
            pendingNetwork = Math.max(0, pendingNetwork - 1);
            if (settlePump) settlePump();
          };
          try {
            var pending = nativeFetch.apply(this, arguments);
            if (pending && pending.then) pending.then(settle, settle);
            else settle();
            return pending;
          } catch (e) {
            settle();
            throw e;
          }
        };
      }
    } catch (e) {}
    try {
      var XHR = window.XMLHttpRequest;
      if (XHR && XHR.prototype && XHR.prototype.send) {
        var nativeSend = XHR.prototype.send;
        XHR.prototype.send = function() {
          pendingNetwork += 1;
          var request = this;
          var settle = function() {
            pendingNetwork = Math.max(0, pendingNetwork - 1);
            if (settlePump) settlePump();
          };
          if (request.addEventListener) request.addEventListener('loadend', settle, { once: true });
          if (settlePump) settlePump();
          try {
            return nativeSend.apply(this, arguments);
          } catch (e) {
            /* Mai partita: nessun loadend la chiudera'. */
            if (request.removeEventListener) request.removeEventListener('loadend', settle);
            settle();
            throw e;
          }
        };
      }
    } catch (e) {}
    }
    try {
      var images = imagesOnly ? (document.images || []) : [];
      for (var i = 0; i < images.length; i++) {
        if (images[i].complete) continue;
        pendingNetwork += 1;
        var image = images[i];
        var onImage = function() {
          pendingNetwork = Math.max(0, pendingNetwork - 1);
          if (settlePump) settlePump();
        };
        image.addEventListener('load', onImage, { once: true });
        image.addEventListener('error', onImage, { once: true });
      }
    } catch (e) {}
  }

  /* Timer brevi del documento (fino al tetto di 3 s) contano come lavoro in
     corso: un componente che si aggiorna dopo un setTimeout non viene
     confermato a meta' (revisione P2 di PF-P4). */
  function trackTimers() {
    try {
      window.setTimeout = function(callback, delay) {
        var ms = Number(delay) || 0;
        var extra = Array.prototype.slice.call(arguments, 2);
        if (typeof callback !== 'function' || finished || ms > SETTLE_CAP_MS) {
          return nativeSetTimeout.apply(window, arguments);
        }
        var id = nativeSetTimeout(function() {
          if (liveTimers[id]) {
            delete liveTimers[id];
            pendingNetwork = Math.max(0, pendingNetwork - 1);
          }
          try {
            callback.apply(window, extra);
          } finally {
            /* Il browser consegna ErrorEvent dopo l'uscita dal callback. */
            if (settlePump) nativeSetTimeout(settlePump, 0);
          }
        }, ms);
        liveTimers[id] = true;
        pendingNetwork += 1;
        return id;
      };
      window.clearTimeout = function(id) {
        if (liveTimers[id]) {
          delete liveTimers[id];
          pendingNetwork = Math.max(0, pendingNetwork - 1);
          if (settlePump) settlePump();
        }
        return nativeClearTimeout(id);
      };
    } catch (e) {}
  }
  trackTimers();
  trackNetwork(false);

  function resendAck() {
    /* Richiesta di conferma arrivata quando il documento e' gia' pronto (P2):
       l'iframe visibile risponde invece di lasciar disegnare l'host nascosto. */
    checkErrorBoundary();
    if (lastSnapshotError) sendAck(null, lastSnapshotError);
    else sendAck(lastSnapshot, null);
  }

  window.addEventListener('message', function(event) {
    var data = event.data;
    if (!data || data.type !== 'studio-preview-ack-request' || data.id !== previewId) return;
    if (!finished) return;
    resendAck();
  }, false);

  function startSettle() {
    var settleTimer = null;
    var maxTimeout = null;
    var observer = null;
    var lastMutationAt = Date.now();
    var capReached = false;
    var startedAt = Date.now();

    /* Un cambio del DOM riapre l'attesa breve; quando c'e' rete in corso
       (fetch/XHR/img) si aspetta che finisca, senza sommare un'attesa fissa
       a ogni giro (PF-P4). Il tetto resta di 3 secondi. */
    function pump() {
      if (settleTimer) nativeClearTimeout(settleTimer);
      var quiet = Date.now() - Math.max(lastMutationAt, startedAt);
      if (settleFinished(pendingNetwork, quiet, capReached)) {
        done();
        return;
      }
      var wait = Math.max(SETTLE_QUIET_MS - quiet, 10);
      settleTimer = nativeSetTimeout(pump, wait);
    }

    function resetTimer() {
      lastMutationAt = Date.now();
      pump();
    }

    function done() {
      if (trialStarted) return;
      if (settleTimer) nativeClearTimeout(settleTimer);
      if (maxTimeout) nativeClearTimeout(maxTimeout);
      if (observer) {
        try { observer.disconnect(); } catch {}
      }
      var trial = window.__studioTrial;
      if (!trial || typeof trial.run !== 'function') {
        finishAck();
        return;
      }
      trialStarted = true;
      trial.run({
        capture: function(target) {
          return new Promise(function(resolve, reject) {
            takeSnapshot(target, function(data, error) {
              if (data) resolve(data);
              else reject(new Error(error));
            });
          });
        },
        errors: function() {
          return errors.map(function(e) { return e.message; });
        }
      }).then(function(result) {
        trialResult = result;
      }, function(error) {
        trialResult = { steps: [], shots: [], error: String((error && error.message) || error) };
      }).then(finishAck);
    }

    settlePump = pump;
    trackNetwork(true);

    maxTimeout = nativeSetTimeout(function() {
      capReached = true;
      pump();
    }, SETTLE_CAP_MS);

    if (typeof MutationObserver !== 'undefined' && (document.body || document.documentElement)) {
      try {
        observer = new MutationObserver(function() {
          resetTimer();
        });
        observer.observe(document.body || document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          characterData: true
        });
      } catch {}
    }

    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(function() {
        resetTimer();
      }).catch(function() {
        resetTimer();
      });
    }

    resetTimer();
  }

  if (document.readyState === 'complete') {
    startSettle();
  } else {
    window.addEventListener('load', function() {
      startSettle();
    }, { once: true });
  }
})();
</script>`.replace(/\n\s*/g, ' ');
}

/**
 * Inietta lo script harness come primissimo elemento in `<head>` (o subito dopo `<html>` / `<!DOCTYPE>`),
 * senza a capo aggiuntivi per non spostare i numeri di riga del documento.
 */
export function injectPreviewHarness(html: string, harnessScript: string): string {
	const headMatch = /<head(?:\s+[^>]*)?>/i.exec(html);
	if (headMatch) {
		const insertIndex = headMatch.index + headMatch[0].length;
		return html.slice(0, insertIndex) + harnessScript + html.slice(insertIndex);
	}
	const htmlMatch = /<html(?:\s+[^>]*)?>/i.exec(html);
	if (htmlMatch) {
		const insertIndex = htmlMatch.index + htmlMatch[0].length;
		return html.slice(0, insertIndex) + '<head>' + harnessScript + '</head>' + html.slice(insertIndex);
	}
	const docMatch = /<!doctype(?:\s+[^>]*)?>/i.exec(html);
	if (docMatch) {
		const insertIndex = docMatch.index + docMatch[0].length;
		return html.slice(0, insertIndex) + harnessScript + html.slice(insertIndex);
	}
	return harnessScript + html;
}
