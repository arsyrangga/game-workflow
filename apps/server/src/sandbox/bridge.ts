/**
 * Skrip yang disisipkan ke index.html game saat dimainkan di iframe sandbox.
 * Menangkap error runtime dan mengirimnya ke jendela induk lewat postMessage.
 */
export const BRIDGE_SCRIPT = `(function () {
  function send(e) { try { parent.postMessage({ __studio: "runtime-error", error: e }, "*"); } catch (_) {} }
  window.addEventListener("error", function (ev) {
    var t = ev.target;
    if (t && t !== window && (t.src || t.href)) { send({ message: "Gagal memuat " + (t.src || t.href), source: "load_asset" }); return; }
    var msg = String(ev.message || "error");
    send({ message: msg, stack: ev.error && ev.error.stack ? String(ev.error.stack) : undefined, source: /shader|webgl|glsl/i.test(msg) ? "shader" : "console" });
  }, true);
  window.addEventListener("unhandledrejection", function (ev) {
    var r = ev.reason;
    send({ message: String(r && r.message ? r.message : r), stack: r && r.stack ? String(r.stack) : undefined, source: "console" });
  });
  var origError = console.error;
  console.error = function () {
    try { send({ message: Array.prototype.map.call(arguments, String).join(" "), source: /shader|webgl|glsl/i.test(String(arguments[0])) ? "shader" : "console" }); } catch (_) {}
    return origError.apply(console, arguments);
  };
})();
`;
