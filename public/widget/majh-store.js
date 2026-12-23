/*
  MAJH store widget (migration 198). On a store's own website:
    <script src="https://majhevents.com/widget/majh-store.js" data-key="pk_store_..." data-store="your-store" async></script>
  Adds a round button that opens the store's MAJH panel (events, free tables, booking, the Guardians) in a frame.
  The key only works on the websites the store listed under Website widget on MAJH. No cookies are set on the host page.
*/
(function () {
  var me = document.currentScript || document.querySelector('script[src*="/widget/majh-store.js"]');
  if (!me || window.__majhStoreWidget) return;
  window.__majhStoreWidget = true;
  var key = me.getAttribute("data-key") || "";
  var store = me.getAttribute("data-store") || "";
  var color = me.getAttribute("data-color") || "#f59e0b";
  var base = new URL(me.src).origin;
  if (!key || !store) { console.warn("MAJH widget: data-key and data-store are required"); return; }

  var btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("aria-label", "Events, tables and help from " + store);
  btn.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483000;width:60px;height:60px;border-radius:50%;border:3px solid " + color + ";padding:0;overflow:hidden;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.3);background:#111";
  var img = document.createElement("img");
  img.src = base + "/guardians/tigress.png";
  img.alt = "";
  img.style.cssText = "width:100%;height:100%;object-fit:cover";
  btn.appendChild(img);

  var frame = null;
  function open() {
    if (!frame) {
      frame = document.createElement("iframe");
      frame.title = "MAJH store panel";
      frame.src = base + "/embed/store/" + encodeURIComponent(store) + "?key=" + encodeURIComponent(key) + "&host=" + encodeURIComponent(location.origin);
      frame.style.cssText = "position:fixed;right:16px;bottom:88px;z-index:2147483000;width:380px;max-width:calc(100vw - 32px);height:600px;max-height:calc(100vh - 120px);border:1px solid #ddd;border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,.35);background:#fff";
      frame.setAttribute("allow", "clipboard-write");
      document.body.appendChild(frame);
    } else {
      frame.style.display = frame.style.display === "none" ? "block" : "none";
    }
  }
  btn.addEventListener("click", open);
  function mount() { document.body.appendChild(btn); }
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount);
})();
