/* Browser shim: emulates PyWebView's window.pywebview.api on top of the plugin's
 * HTTP sidecar so the unmodified desktop UI (ui_app.html) runs inside the DSH sidebar. */
(function () {
  var BASE = "/dsh-shenghao-console";

  function call(method) {
    var args = Array.prototype.slice.call(arguments, 1);
    return fetch(BASE + "/api/call", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: method, args: args }),
    })
      .then(function (r) { return r.json(); })
      .then(function (body) {
        if (!body || body.ok === false) throw new Error((body && body.error) || (method + " failed"));
        return body.result;
      });
  }

  window.pywebview = {
    api: new Proxy({}, {
      get: function (_t, prop) {
        if (typeof prop !== "string") return undefined;
        return function () { return call.apply(null, [prop].concat(Array.prototype.slice.call(arguments))); };
      },
    }),
  };

  function connectEvents() {
    var es = new EventSource(BASE + "/api/events");
    es.onmessage = function (ev) {
      try { (0, eval)(JSON.parse(ev.data)); } catch (e) { console.warn("[shx]", e); }
    };
    es.onerror = function () {
      es.close();
      setTimeout(connectEvents, 2000);
    };
  }
  connectEvents();

  function ready() {
    try { window.dispatchEvent(new Event("pywebviewready")); } catch (e) {}
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
  else setTimeout(ready, 0);
})();
