/*
 * GUUT Forms embed script. Put a published form on any website with one tag.
 *
 * Inline (the form sits in the page and grows to fit, no inner scrollbar):
 *   <script src="https://YOUR-GUUT-APP/embed.js" data-guut-form="FORM_ID"></script>
 *
 * Pop-up button (a button where the tag is; the form opens over the page):
 *   <script src="https://YOUR-GUUT-APP/embed.js" data-guut-form="FORM_ID" data-mode="popup" data-button="Give feedback"></script>
 *
 * Floating button (fixed in the bottom-right corner of every page it is on):
 *   <script src="https://YOUR-GUUT-APP/embed.js" data-guut-form="FORM_ID" data-mode="floating" data-button="Feedback"></script>
 *
 * Open from your own button or link:
 *   <button data-guut-open="FORM_ID">Contact us</button>   (load embed.js once anywhere on the page)
 *   or in code: GuutForms.open("FORM_ID")
 *
 * Optional attributes: data-color (button colour, default navy), data-height (starting height for inline),
 * data-close-after-submit="3" (seconds before a pop-up closes itself after a response; off by default).
 * Events on window: "guut:submitted" and "guut:open"/"guut:close", each with detail.formId.
 *
 * Responses go to GUUT exactly like the form link: nothing is stored on the host website.
 */
(function () {
  "use strict";
  var me = document.currentScript;
  if (!me || !me.src) return;
  var ORIGIN = new URL(me.src).origin;
  var NAVY = "#001549";

  function formUrl(id) { return ORIGIN + "/?embed=1#/f/" + encodeURIComponent(id); }
  function el(tag, css, attrs) {
    var n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  var mine = []; // frames this copy of the script created (pages may load it more than once)
  function frame(id, height) {
    var f = el("iframe", "width:100%;border:0;display:block;background:transparent;height:" + (height || 600) + "px;transition:height .15s ease", {
      src: formUrl(id), title: "Form", allow: "clipboard-write", "data-guut-frame": id,
    });
    mine.push(f);
    return f;
  }
  function emit(name, id) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: { formId: id } })); } catch (e) { /* old browser */ }
  }

  // The form inside the frame reports its height and when it was submitted.
  var closeAfter = {};
  window.addEventListener("message", function (e) {
      if (e.origin !== ORIGIN || !e.data || typeof e.data !== "object") return;
      for (var i = 0; i < mine.length; i++) {
        var f = mine[i];
        if (f.contentWindow !== e.source) continue;
        if (e.data.type === "guut:height" && f.getAttribute("data-guut-inline") === "1") f.style.height = Math.max(200, Math.ceil(e.data.height)) + "px";
        if (e.data.type === "guut:submitted") {
          var id = f.getAttribute("data-guut-frame");
          emit("guut:submitted", id);
          var secs = closeAfter[id];
          if (secs && overlay && overlay.contains(f)) setTimeout(close, secs * 1000);
        }
      }
  });

  // Pop-up: one overlay at a time, closed with Escape, the close button or a click outside.
  var overlay = null, lastFocus = null, openId = null;
  function close() {
    if (!overlay) return;
    mine = mine.filter(function (f) { return !overlay.contains(f); });
    overlay.remove();
    overlay = null;
    document.documentElement.style.overflow = "";
    document.removeEventListener("keydown", onKey);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
    emit("guut:close", openId);
  }
  function onKey(e) { if (e.key === "Escape") close(); }
  function open(id) {
    if (!id) return;
    close();
    openId = id;
    lastFocus = document.activeElement;
    overlay = el("div", "position:fixed;inset:0;z-index:2147483000;background:rgba(8,12,28,.55);display:flex;align-items:center;justify-content:center;padding:16px", { role: "dialog", "aria-modal": "true", "aria-label": "Form" });
    var box = el("div", "position:relative;width:100%;max-width:680px;height:min(860px,calc(100vh - 32px));background:#f6f7fb;border-radius:16px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.35)");
    var x = el("button", "position:absolute;top:10px;right:10px;z-index:1;width:36px;height:36px;border-radius:50%;border:0;background:#fff;color:#1a1d29;font:700 18px/36px sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.2)", { type: "button", "aria-label": "Close" });
    x.textContent = "×";
    x.onclick = close;
    var f = frame(id);
    f.style.height = "100%";
    box.appendChild(x);
    box.appendChild(f);
    overlay.appendChild(box);
    overlay.addEventListener("mousedown", function (e) { if (e.target === overlay) close(); });
    document.body.appendChild(overlay);
    document.documentElement.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    x.focus();
    emit("guut:open", id);
  }
  function button(label, color, floating) {
    var b = el("button", "font:600 15px/1 -apple-system,'Segoe UI',Roboto,sans-serif;padding:13px 22px;border:0;border-radius:" + (floating ? "999px" : "10px") +
      ";background:" + color + ";color:#fff;cursor:pointer;box-shadow:0 6px 18px rgba(0,21,73,.25)" +
      (floating ? ";position:fixed;right:20px;bottom:20px;z-index:2147482999" : ""), { type: "button" });
    b.textContent = label;
    return b;
  }

  // The first copy of the script on a page owns the global API and the data-guut-open links.
  var first = !window.GuutForms;
  if (first) window.GuutForms = { open: open, close: close };
  if (first) document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-guut-open]") : null;
    if (!t) return;
    e.preventDefault();
    open(t.getAttribute("data-guut-open"));
  });

  var id = me.getAttribute("data-guut-form");
  if (!id) return;
  var mode = (me.getAttribute("data-mode") || "inline").toLowerCase();
  var color = me.getAttribute("data-color") || NAVY;
  var secs = Number(me.getAttribute("data-close-after-submit"));
  if (secs > 0) closeAfter[id] = secs;

  if (mode === "popup" || mode === "floating") {
    var b = button(me.getAttribute("data-button") || "Open form", color, mode === "floating");
    b.onclick = function () { open(id); };
    if (mode === "floating") {
      if (document.body) document.body.appendChild(b);
      else document.addEventListener("DOMContentLoaded", function () { document.body.appendChild(b); });
    } else me.parentNode.insertBefore(b, me);
    return;
  }
  var f = frame(id, Number(me.getAttribute("data-height")) || 600);
  f.setAttribute("data-guut-inline", "1");
  f.setAttribute("scrolling", "no");
  me.parentNode.insertBefore(f, me);
})();
