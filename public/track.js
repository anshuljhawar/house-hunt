// Usage tracking for the site's own admin dashboard: which actions visitors take.
// Each event goes to this site's Worker (/api/event), never to a third party. It carries
// this browser's random visitor ID (the one the free-search counter already uses), a
// random ID for this tab's session, and the signed-in person's ID token if any.
// Browsers that send Global Privacy Control are not tracked.
const Track = (() => {
  const off = navigator.globalPrivacyControl === true;

  function stored(storage, key) {
    try {
      let id = JSON.parse(storage.getItem(key) || "null");
      if (!id) { id = crypto.randomUUID(); storage.setItem(key, JSON.stringify(id)); }
      return id;
    } catch {
      return null;   // storage blocked: no ID, so nothing is sent
    }
  }

  // Same key and format as app.js's store("visitor").
  const visitor = () => stored(localStorage, "hh.visitor");
  const session = () => stored(sessionStorage, "hh.session");

  async function send(event, detail = {}) {
    if (off) return;
    const v = visitor();
    if (!v) return;
    const body = JSON.stringify({
      event, detail, visitor: v, session: session(),
      path: location.pathname,
      referrer: event === "page_view" && document.referrer && !document.referrer.startsWith(location.origin) ? document.referrer : undefined,
    });
    const headers = { "Content-Type": "application/json" };
    try {
      const token = typeof Auth !== "undefined" ? await Auth.token() : null;
      if (token) headers.Authorization = `Bearer ${token}`;
    } catch { /* not signed in */ }
    fetch("/api/event", { method: "POST", headers, body, keepalive: true }).catch(() => { /* tracking never gets in the way */ });
  }

  return { send };
})();
