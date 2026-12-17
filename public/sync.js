// Saving a signed-in visitor's things to their account, so they are the same on every
// device: recent addresses, categories, commute places, pinned places, and distance.
// The Worker keeps them (/api/me); this browser keeps its own copy as before.
const AccountSync = (() => {
  const KEYS = ["categories.v4", "defaultsSeen", "myplaces", "commutes", "history", "radius", "unit"];
  const MAX_HISTORY = 500;

  const byId = (first = [], second = []) => [...first, ...second.filter((x) => !first.some((y) => y.id === x.id))];
  const samePlace = (a, b) => Math.abs(a.home.lat - b.home.lat) < 1e-5 && Math.abs(a.home.lng - b.home.lng) < 1e-5;

  // The first time a browser joins an account, keep what both had: the account's
  // things first, then this browser's extra ones. (Later visits take the account's.)
  function merge(account = {}, local = {}) {
    const out = { ...local, ...account };
    out.myplaces = byId(account.myplaces, local.myplaces);
    out.commutes = byId(account.commutes, local.commutes);
    if (account["categories.v4"]) out["categories.v4"] = byId(account["categories.v4"], local["categories.v4"]);
    out.defaultsSeen = [...new Set([...(account.defaultsSeen || []), ...(local.defaultsSeen || [])])];
    const history = [];
    for (const h of [...(account.history || []), ...(local.history || [])].sort((a, b) => (b.at || 0) - (a.at || 0))) {
      if (!history.some((x) => samePlace(x, h))) history.push(h);
    }
    out.history = history.slice(0, MAX_HISTORY);
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return out;
  }

  return { KEYS, merge };
})();

if (typeof module !== "undefined") module.exports = AccountSync;
