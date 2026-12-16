/*
 * spy.js — loaded BEFORE tags.instrumented.js.
 *
 * 1. Configures the tag (demo key, endpoint).
 * 2. Exposes window.__ddSpy, which the instrumented tag calls at each tap point.
 * 3. Intercepts the tag's network calls so NOTHING is sent to DataDome: requests to the
 *    collection endpoint are captured and answered locally with a fake 200 response.
 */
(function () {
  "use strict";

  var ENDPOINT = "https://api-js.datadome.co/js/";

  window.ddjskey = "05B30BD9055986BD2EE8F5A199D973";
  // ?sbh=1 turns on "session by header" mode, used by sites where cookies are unreliable
  // (apps, cross-site). In that mode the tag injects x-datadome-clientid into requests.
  if (/[?&]sbh=1\b/.test(location.search)) window.ddSbh = true;

  window.ddoptions = {
    endpoint: ENDPOINT,
    ajaxListenerPath: location.host,
  };

  var bus = new EventTarget();
  var t0 = performance.now();

  function emit(type, detail) {
    bus.dispatchEvent(new CustomEvent(type, { detail: detail }));
  }

  function now() {
    return Math.round(performance.now() - t0);
  }

  var spy = {
    bus: bus,
    endpoint: ENDPOINT,
    signals: [],          // every key/value accepted into the encrypted buffer, in order
    latest: new Map(),    // key -> last value
    ciphertexts: [],      // jspl strings produced by the encryptor
    payloads: [],         // full request bodies built by the tag
    requests: [],         // every network request seen (tag + page)
    tasks: [],            // scheduler log
    tagStats: null,       // the tag's own EventStats instance
    mirror: null,         // our EventStats instance built from the tag's constructor
    tagCounters: null,    // the tag's eventCounters object
    tracker: null,        // set by the tag patch (DataDomeEventsTracking instance)

    // --- tap points called by the instrumented tag -----------------------------------

    signal: function (key, value) {
      // Same acceptance rules as the tag's internal store.
      if (typeof key !== "string" || !key.length) return;
      if (value && ["number", "string", "boolean"].indexOf(typeof value) === -1) return;
      if (value === undefined || key === "xt1") return;
      var rec = { i: spy.signals.length, t: now(), key: key, value: value };
      spy.signals.push(rec);
      spy.latest.set(key, value);
      emit("signal", rec);
    },

    encrypted: function (cipher) {
      var rec = { t: now(), cipher: cipher, signalCount: spy.signals.length };
      spy.ciphertexts.push(rec);
      emit("encrypted", rec);
      return cipher;
    },

    stats: function (instance, isFormMode) {
      if (!isFormMode && !spy.tagStats) {
        spy.tagStats = instance;
        startMirror(instance.constructor);
      }
      return instance;
    },

    counters: function (obj) {
      spy.tagCounters = obj;
      return obj;
    },

    payload: function (jsType, body, cipher, cid) {
      var rec = {
        t: now(),
        jsType: jsType,
        body: body,
        fields: parseForm(body),
        cipherLength: cipher ? cipher.length : 0,
        cid: cid || null,
        signalsAtSend: spy.signals.slice(),
      };
      spy.payloads.push(rec);
      emit("payload", rec);
    },

    task: function (id, phase) {
      var rec = { t: now(), id: id || "(anon)", phase: phase };
      spy.tasks.push(rec);
      emit("task", rec);
    },

    // --- helpers for the UI ----------------------------------------------------------

    /** Runs the tag's own analyzers over everything seen so far, without disturbing them. */
    snapshot: function () {
      if (!spy.mirror) return null;
      var m = spy.mirror;
      return {
        mouse: safeCompute(m.mouseAnalyzer),
        keys: safeCompute(m.keysAnalyzer),
        pointer: safeCompute(m.pointerAnalyzer),
        scroll: safeCompute(m.scrollAnalyzer),
        touch: safeCompute(m.touchAnalyzer),
      };
    },

    /** Makes the tag send its behaviour report ("le") now instead of after 10 s. */
    sendNow: function () {
      if (spy.tracker && typeof spy.tracker.collect === "function") spy.tracker.collect();
    },

    elapsed: now,
  };

  window.__ddSpy = spy;

  // ---------------------------------------------------------------------------------------
  // Mirror: a second EventStats built from the tag's own constructor. The tag removes its
  // listeners once it has sent the report, so the mirror keeps the live view going.

  var mirrorCounts = { mousemove: 0, pointermove: 0, click: 0, scroll: 0, touchstart: 0, touchend: 0, touchcancel: 0, touchmove: 0, keydown: 0, keyup: 0 };
  spy.mirrorCounts = mirrorCounts;

  function startMirror(EventStats) {
    try {
      spy.mirror = new EventStats({ t: function () {} });
    } catch (e) {
      return;
    }
    Object.keys(mirrorCounts).forEach(function (type) {
      document.addEventListener(
        type,
        function (ev) {
          mirrorCounts[type]++;
          spy.mirror.handleEvent(ev);
          emit("rawevent", ev);
        },
        { passive: true, capture: true },
      );
    });
    emit("mirror", null);
  }

  // computeSignals() mutates analyzer state, so run it on a copy.
  function cloneAnalyzer(a) {
    var c = new a.constructor();
    Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (typeof v === "function") return;
      if (Array.isArray(v)) c[k] = v.map(function (x) { return Array.isArray(x) ? x.slice() : x; });
      else c[k] = v;
    });
    return c;
  }

  function safeCompute(a) {
    try {
      return cloneAnalyzer(a).computeSignals();
    } catch (e) {
      return {};
    }
  }

  function parseForm(body) {
    var out = {};
    if (typeof body !== "string") return out;
    body.split("&").forEach(function (pair) {
      var i = pair.indexOf("=");
      var k = i < 0 ? pair : pair.slice(0, i);
      var v = i < 0 ? "" : pair.slice(i + 1);
      try { v = decodeURIComponent(v); } catch (e) {}
      try { v = decodeURIComponent(v); } catch (e) {} // ddk/Referer/request are double-encoded
      out[k] = v;
    });
    return out;
  }

  function isEndpoint(url) {
    return typeof url === "string" && url.indexOf(ENDPOINT) === 0;
  }

  function fakeCookie() {
    var id = "";
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    for (var i = 0; i < 48; i++) id += chars[Math.floor(Math.random() * chars.length)];
    return "datadome=DEMO_" + id + "; Max-Age=86400; Path=/; SameSite=Lax";
  }

  function recordRequest(rec) {
    rec.t = now();
    spy.requests.push(rec);
    emit("request", rec);
  }

  // ---------------------------------------------------------------------------------------
  // Network interception. Installed before the tag, so the tag's own XHR/fetch wrappers sit
  // on top of these — which means we see the headers the tag injects.

  if (navigator.sendBeacon) {
    var origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (url, data) {
      if (isEndpoint(url)) {
        var p = data instanceof URLSearchParams ? data.toString() : String(data);
        recordRequest({ via: "sendBeacon", method: "POST", url: url, headers: {}, body: p, blocked: true });
        return true;
      }
      return origBeacon(url, data);
    };
  }

  var XHR = XMLHttpRequest.prototype;
  var origOpen = XHR.open;
  var origSetHeader = XHR.setRequestHeader;
  var origSend = XHR.send;

  XHR.open = function (method, url) {
    this.__spy = { via: "XMLHttpRequest", method: method, url: String(url), headers: {} };
    return origOpen.apply(this, arguments);
  };

  XHR.setRequestHeader = function (name, value) {
    if (this.__spy) this.__spy.headers[name] = value;
    return origSetHeader.apply(this, arguments);
  };

  XHR.send = function (body) {
    var info = this.__spy;
    if (info && isEndpoint(info.url)) {
      info.body = typeof body === "string" ? body : String(body);
      info.blocked = true;
      var response = JSON.stringify({ status: 200, cookie: fakeCookie() });
      info.fakeResponse = response;
      recordRequest(info);
      var xhr = this;
      setTimeout(function () {
        Object.defineProperty(xhr, "readyState", { value: 4, configurable: true });
        Object.defineProperty(xhr, "status", { value: 200, configurable: true });
        Object.defineProperty(xhr, "responseText", { value: response, configurable: true });
        Object.defineProperty(xhr, "response", { value: response, configurable: true });
        if (typeof xhr.onreadystatechange === "function") xhr.onreadystatechange();
        xhr.dispatchEvent(new Event("readystatechange"));
        xhr.dispatchEvent(new Event("load"));
        xhr.dispatchEvent(new Event("loadend"));
        emit("cookie", document.cookie);
      }, 120);
      return;
    }
    if (info) {
      info.body = body == null ? null : String(body);
      recordRequest(info);
      var self = this;
      this.addEventListener("loadend", function () {
        info.status = self.status;
        info.responseHeaders = self.getAllResponseHeaders();
        emit("request-done", info);
      });
    }
    return origSend.apply(this, arguments);
  };

  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : input && (input.url || input.href) || String(input);
    var headers = {};
    try {
      var h = new Headers((init && init.headers) || (input instanceof Request ? input.headers : undefined));
      h.forEach(function (v, k) { headers[k] = v; });
    } catch (e) {}
    var info = { via: "fetch", method: (init && init.method) || (input instanceof Request ? input.method : "GET"), url: url, headers: headers };
    if (isEndpoint(url)) {
      info.blocked = true;
      recordRequest(info);
      return Promise.resolve(new Response(JSON.stringify({ status: 200 }), { status: 200 }));
    }
    recordRequest(info);
    return origFetch.apply(this, arguments).then(function (res) {
      info.status = res.status;
      var rh = [];
      res.headers.forEach(function (v, k) { rh.push(k + ": " + v); });
      info.responseHeaders = rh.join("\n");
      emit("request-done", info);
      return res;
    });
  };
})();
