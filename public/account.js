// Your account: the menu under your picture, and the window where you see and edit
// everything you've saved (houses, commute places, categories, pinned places,
// preferences). It works on this browser's copy, which is saved to your account
// when you're signed in (see sync.js and app.js).

const ACCOUNT_SECTIONS = [
  { id: "houses", icon: "🏠", label: "Houses" },
  { id: "commutes", icon: "🚗", label: "Commute places" },
  { id: "categories", icon: "🏷️", label: "Categories" },
  { id: "pins", icon: "📍", label: "Pinned places" },
  { id: "prefs", icon: "⚙️", label: "Preferences" },
  { id: "account", icon: "👤", label: "Account" },
];

const acct = { section: "houses", editing: null, filter: "", sort: "newest", deleteArmed: false };

function sectionCount(id) {
  return { houses: state.history.length, commutes: commutes.list.length, categories: state.categories.length, pins: state.myPlaces.length }[id];
}

const userName = (user) => user.displayName || (user.email ? user.email.split("@")[0] : "You");

function avatar(user, size) {
  const box = el("span", { className: "acct-avatar" });
  box.style.width = box.style.height = `${size}px`;
  box.style.fontSize = `${Math.round(size * 0.42)}px`;
  const initial = () => box.replaceChildren(userName(user)[0].toUpperCase());
  if (user.photoURL) {
    const img = el("img", { src: user.photoURL, alt: "", referrerPolicy: "no-referrer" });
    img.onerror = initial;
    box.append(img);
  } else initial();
  return box;
}

const button = (text, onClick, className = "acct-btn") => {
  const b = el("button", { type: "button", className, textContent: text });
  b.addEventListener("click", onClick);
  return b;
};

const formatDate = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "");

// ---------- the menu under your picture ----------

function renderProfileMenu() {
  const user = Auth.user();
  const menu = $("profile-menu");
  if (!user) { menu.hidden = true; return; }
  const item = (s) => {
    const count = sectionCount(s.id);
    const b = el("button", { type: "button", className: "pm-item" },
      el("span", { className: "pm-icon", textContent: s.icon }),
      el("span", { className: "pm-label", textContent: s.id === "houses" ? "Your houses" : s.label }),
      count === undefined ? "" : el("span", { className: "pm-count", textContent: String(count) }));
    b.addEventListener("click", () => { menu.hidden = true; openAccount(s.id); });
    return b;
  };
  menu.replaceChildren(
    el("div", { className: "pm-head" }, avatar(user, 40),
      el("div", { className: "pm-who" }, el("b", { textContent: userName(user) }), el("span", { textContent: user.email || "" }))),
    el("div", { className: "pm-group" }, ...ACCOUNT_SECTIONS.slice(0, 4).map(item)),
    el("div", { className: "pm-group" }, ...ACCOUNT_SECTIONS.slice(4).map(item)),
    el("div", { className: "pm-group" }, button("Sign out", () => { menu.hidden = true; Auth.signOut(); }, "pm-item pm-signout")));
}

function toggleProfile(open = $("profile-menu").hidden) {
  if (open) renderProfileMenu();
  $("profile-menu").hidden = !open;
}

// ---------- the account window ----------

function openAccount(section = "houses") {
  acct.section = section;
  acct.editing = null;
  acct.deleteArmed = false;
  renderAccountWindow();
  if (!$("account-dialog").open) $("account-dialog").showModal();
}

// Called when saved things change (here, in the sidebar, or from the account).
function refreshAccountViews() {
  if (!$("profile-menu").hidden) renderProfileMenu();
  if ($("account-dialog").open) renderAccountWindow();
}

function renderAccountWindow() {
  const user = Auth.user();
  const head = el("header", { className: "acct-head" },
    user ? avatar(user, 36) : el("span", { className: "acct-avatar guest", textContent: "🏠" }),
    el("div", { className: "acct-title" },
      el("h2", { textContent: user ? userName(user) : "Your things" }),
      el("span", { textContent: user ? user.email || "" : "Saved in this browser" })),
    button("✕", () => $("account-dialog").close(), "acct-close"));
  head.lastChild.setAttribute("aria-label", "Close");

  const nav = el("nav", { className: "acct-nav" }, ...ACCOUNT_SECTIONS.map((s) => {
    const count = sectionCount(s.id);
    const b = el("button", { type: "button", className: `acct-tab${s.id === acct.section ? " active" : ""}` },
      el("span", { className: "pm-icon", textContent: s.icon }),
      el("span", { className: "acct-tab-label", textContent: s.label }),
      count === undefined ? "" : el("span", { className: "pm-count", textContent: String(count) }));
    b.addEventListener("click", () => { acct.section = s.id; acct.editing = null; acct.deleteArmed = false; renderAccountWindow(); });
    return b;
  }));

  const main = el("section", { className: "acct-main" });
  SECTION_VIEWS[acct.section](main);
  $("account-dialog").replaceChildren(head, el("div", { className: "acct-body" }, nav, main));
}

// One row: a title (or the rename box while editing), a line under it, and actions.
function accountRow({ key, lead, title, tag, sub, actions = [], onRename, current }) {
  const editing = acct.editing === key;
  let titleNode;
  if (editing) {
    const input = el("input", { type: "text", className: "acct-input", value: title, maxLength: 80 });
    const save = () => { const v = input.value.trim(); acct.editing = null; if (v && v !== title) onRename(v); else renderAccountWindow(); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); acct.editing = null; renderAccountWindow(); } });
    titleNode = el("div", { className: "acct-edit" }, input, button("Save", save, "acct-btn primary"), button("Cancel", () => { acct.editing = null; renderAccountWindow(); }));
    setTimeout(() => { input.focus(); input.select(); }, 0);
  } else {
    titleNode = el("div", { className: "acct-row-title" }, el("span", { textContent: title }), tag || "", current ? el("span", { className: "acct-pill", textContent: "Showing now" }) : "");
  }
  const rename = onRename && !editing ? [button("Rename", () => { acct.editing = key; renderAccountWindow(); })] : [];
  return el("li", { className: "acct-row" },
    lead || "",
    el("div", { className: "acct-row-main" }, titleNode, sub ? el("div", { className: "acct-row-sub", textContent: sub }) : ""),
    editing ? "" : el("div", { className: "acct-actions" }, ...actions.slice(0, 1), ...rename, ...actions.slice(1)));
}

function sectionHead(main, title, text) {
  main.append(el("h3", { className: "acct-h", textContent: title }));
  if (text) main.append(el("p", { className: "acct-p", textContent: text }));
}

const emptyRow = (text) => el("li", { className: "acct-empty", textContent: text });

// ---------- sections ----------

const houseKey = (h) => `${h.home.lat},${h.home.lng}`;

function saveHouses() {
  store.set("history", state.history);
  renderHistory();
  renderAccountWindow();
}

const SECTION_VIEWS = {
  houses(main) {
    sectionHead(main, "Houses", "Every house you've searched. Rename one to remember it (\"Mom's place\", \"Offer #2\"); named houses are always kept.");
    const search = el("input", { type: "search", className: "acct-input", placeholder: "Search your houses", value: acct.filter });
    const sort = el("select", { className: "acct-select" },
      ...[["newest", "Newest first"], ["oldest", "Oldest first"], ["name", "A to Z"], ["city", "By city"]].map(([v, t]) => el("option", { value: v, textContent: t, selected: acct.sort === v })));
    const list = el("ul", { className: "acct-list" });
    const draw = () => {
      const q = acct.filter.trim().toLowerCase();
      let houses = state.history.filter((h) => !q || `${h.name || ""} ${h.label}`.toLowerCase().includes(q));
      const nameOf = (h) => h.name || streetFromLabel(h.label);
      const cityOf = (h) => h.home.city || cityFromLabel(h.label);
      if (acct.sort === "oldest") houses = [...houses].reverse();
      if (acct.sort === "name") houses = [...houses].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      if (acct.sort === "city") houses = [...houses].sort((a, b) => cityOf(a).localeCompare(cityOf(b)) || nameOf(a).localeCompare(nameOf(b)));
      list.replaceChildren(...(houses.length ? houses.map((h) => {
        const city = cityOf(h);
        let tag = "";
        if (city) {
          tag = el("span", { className: "city-tag", textContent: city });
          const [bg, fg] = cityColor(city);
          tag.style.background = bg;
          tag.style.color = fg;
        }
        const current = state.home && h.home.lat === state.home.lat && h.home.lng === state.home.lng;
        return accountRow({
          key: `house:${houseKey(h)}`,
          title: nameOf(h), tag, current,
          sub: `${h.at ? `Searched ${formatDate(h.at)} · ` : ""}${h.name ? h.label : h.label.split(",").slice(1).join(",").trim()}`,
          onRename: (v) => { h.name = v; saveHouses(); },
          actions: [
            button("Open", () => { $("account-dialog").close(); const label = shortLabel(h.label, h.name); $("address").value = label; showAddressClear(); setHome(h.home, label); }, "acct-btn primary"),
            button("Remove", () => { state.history = state.history.filter((x) => x !== h); saveHouses(); }, "acct-btn danger"),
          ],
        });
      }) : [emptyRow(state.history.length ? "No houses match." : "No houses yet. Search for an address to start.")]));
    };
    search.addEventListener("input", () => { acct.filter = search.value; draw(); });
    sort.addEventListener("change", () => { acct.sort = sort.value; draw(); });
    main.append(el("div", { className: "acct-toolbar" }, search, sort), list);
    draw();
  },

  commutes(main) {
    sectionHead(main, "Commute places", "Places you travel to often. Each house shows the drive and transit time to them.");
    const list = el("ul", { className: "acct-list" }, ...(commutes.list.length ? commutes.list.map((c) => accountRow({
      key: `commute:${c.id}`,
      lead: el("span", { className: "acct-lead", textContent: "🚗" }),
      title: c.label, sub: c.typed || c.address,
      onRename: (v) => { c.label = v; store.set("commutes", commutes.list); renderCommutes(); renderAccountWindow(); },
      actions: [button("Remove", () => { commutes.list = commutes.list.filter((x) => x !== c); store.set("commutes", commutes.list); renderCommutes(); renderAccountWindow(); }, "acct-btn danger")],
    })) : [emptyRow("No commute places yet.")]));
    const name = el("input", { type: "text", className: "acct-input", placeholder: "Name, e.g. Work", maxLength: 40 });
    const address = el("input", { type: "text", className: "acct-input", placeholder: "Address", required: true });
    const note = el("span", { className: "acct-note" });
    const form = el("form", { className: "acct-add" }, name, address, el("button", { type: "submit", className: "acct-btn primary", textContent: "Add" }));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!address.value.trim()) return;
      note.textContent = "Looking up the address…";
      const before = commutes.list.length;
      await addCommute(name.value.trim(), address.value.trim());
      if (commutes.list.length > before) renderAccountWindow();
      else note.textContent = $("commute-error").textContent || "Couldn't add that place.";
    });
    main.append(list, el("h4", { className: "acct-h4", textContent: "Add a commute place" }), form, note);
  },

  categories(main) {
    sectionHead(main, "Categories", "What to look for around each house, in the order shown in the sidebar.");
    const custom = (c) => !DEFAULT_CATEGORIES.some((d) => d.id === c.id);
    const move = (c, by) => {
      const i = state.categories.indexOf(c), j = i + by;
      if (j < 0 || j >= state.categories.length) return;
      [state.categories[i], state.categories[j]] = [state.categories[j], state.categories[i]];
      saveCategories(); renderCategories(); renderAccountWindow();
    };
    const list = el("ul", { className: "acct-list" }, ...state.categories.map((c, i) => {
      const badge = el("span", { className: "badge", textContent: c.icon });
      badge.style.background = `${c.color}26`;
      badge.style.borderColor = c.color;
      const shown = el("input", { type: "checkbox", checked: c.enabled, title: "Show on the map" });
      shown.addEventListener("change", () => { toggleCategory(c, shown.checked); renderAccountWindow(); });
      const up = button("↑", () => move(c, -1), "acct-btn icon");
      const down = button("↓", () => move(c, 1), "acct-btn icon");
      up.title = "Move up"; down.title = "Move down";
      up.disabled = i === 0; down.disabled = i === state.categories.length - 1;
      return accountRow({
        key: `cat:${c.id}`,
        lead: el("label", { className: "acct-switch", title: "Show on the map" }, shown, badge),
        title: c.label,
        sub: `${custom(c) ? "Added by you" : "Built in"}${c.enabled ? "" : " · hidden"}`,
        onRename: custom(c) ? (v) => {
          const same = categoryNamed(v, c);
          if (same) { alert(`${same.label} is already on your list. Pick another name.`); renderAccountWindow(); return; }
          c.label = v; saveCategories(); renderCategories(); renderAccountWindow();
        } : null,
        actions: [up, down, button("Remove", () => { removeCategory(c); renderAccountWindow(); }, "acct-btn danger")],
      });
    }));
    main.append(list);
    // A built-in you re-added yourself under the same name counts as there.
    const missing = DEFAULT_CATEGORIES.filter((d) => !state.categories.some((c) => c.id === d.id) && !categoryNamed(d.label));
    if (missing.length) {
      main.append(el("div", { className: "acct-footer" }, button(`Bring back ${missing.length} built-in ${missing.length === 1 ? "category" : "categories"}`, () => {
        for (const d of missing) {
          const cat = { ...d, enabled: true };
          state.categories.push(cat);
          if (state.home) fetchCategory(cat);
        }
        saveCategories(); renderCategories(); renderAccountWindow();
      })));
    }
    main.append(el("p", { className: "acct-p muted", textContent: "To add a category, use \"Add a category\" in the sidebar." }));
  },

  pins(main) {
    sectionHead(main, "Pinned places", "Places you pinned yourself because the map data was missing them.");
    const catOf = (id) => state.categories.find((c) => c.id === id);
    const refetch = (...ids) => { if (state.home) for (const id of new Set(ids)) { const cat = catOf(id); if (cat) fetchCategory(cat); } };
    const list = el("ul", { className: "acct-list" }, ...(state.myPlaces.length ? state.myPlaces.map((p) => {
      const cat = catOf(p.catId);
      const select = el("select", { className: "acct-select small", title: "Category" },
        ...state.categories.map((c) => el("option", { value: c.id, textContent: `${c.icon} ${c.label}`, selected: c.id === p.catId })));
      select.addEventListener("change", () => { const old = p.catId; p.catId = select.value; store.set("myplaces", state.myPlaces); refetch(old, p.catId); renderAccountWindow(); });
      return accountRow({
        key: `pin:${p.id}`,
        lead: el("span", { className: "acct-lead", textContent: cat ? cat.icon : "📍" }),
        title: p.name, sub: p.address,
        onRename: (v) => { p.name = v; store.set("myplaces", state.myPlaces); refetch(p.catId); renderAccountWindow(); },
        actions: [select, button("Remove", () => { state.myPlaces = state.myPlaces.filter((x) => x !== p); store.set("myplaces", state.myPlaces); refetch(p.catId); renderAccountWindow(); }, "acct-btn danger")],
      });
    }) : [emptyRow("No pinned places. Use \"Pin a missing place\" in the sidebar to add one.")]));
    main.append(list);
  },

  prefs(main) {
    sectionHead(main, "Preferences");
    const field = (label, control, hint) => el("div", { className: "acct-field" },
      el("label", { textContent: label }), control, hint ? el("span", { className: "acct-note", textContent: hint }) : "");
    const radius = el("select", { className: "acct-select" }, ...[...$("radius").options].map((o) => el("option", { value: o.value, textContent: o.textContent, selected: o.value === $("radius").value })));
    const unit = el("select", { className: "acct-select" }, ...[...$("unit").options].map((o) => el("option", { value: o.value, textContent: o.textContent, selected: o.value === $("unit").value })));
    const apply = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event("change")); };
    radius.addEventListener("change", () => apply("radius", radius.value));
    unit.addEventListener("change", () => apply("unit", unit.value));
    main.append(el("div", { className: "acct-fields" },
      field("Search area", radius, "How far around each house to look."),
      field("Distances in", unit)));
  },

  account(main) {
    const user = Auth.user();
    if (!user) {
      sectionHead(main, "Account", "You're not signed in. Your houses and settings are saved in this browser only.");
      main.append(button("Sign in to keep them on every device", () => { $("account-dialog").close(); openSignIn(); }, "acct-btn primary"));
      return;
    }
    const provider = (user.providerData[0] || {}).providerId === "google.com" ? "Google" : "Email link";
    sectionHead(main, "Account");
    const fact = (k, v) => el("div", { className: "acct-fact" }, el("span", { textContent: k }), el("b", { textContent: v }));
    main.append(el("div", { className: "acct-facts" },
      fact("Name", user.displayName || "Not set"),
      fact("Email", user.email || ""),
      fact("Signed in with", provider),
      fact("Saved", sync.lastSaved ? `to your account at ${new Date(sync.lastSaved).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "to your account")));
    main.append(el("p", { className: "acct-p", textContent: "Your houses, commute places, categories, pinned places and preferences are saved to your account, so they're the same on every device you sign in on." }));
    main.append(el("div", { className: "acct-footer" }, button("Sign out", () => { $("account-dialog").close(); Auth.signOut(); })));
    const del = button(acct.deleteArmed ? "Yes, delete everything saved to my account" : "Delete saved data", async () => {
      if (!acct.deleteArmed) { acct.deleteArmed = true; renderAccountWindow(); return; }
      try {
        await meApi("DELETE");
        sync.uid = null;   // stop saving again until the next sign-in
        store.set("accountUid", null);
        acct.deleteArmed = false;
        $("account-dialog").close();
        setStatus("Deleted what was saved to your account. This browser still has its own copy.");
      } catch (err) { del.textContent = `Couldn't delete: ${err.message}`; }
    }, "acct-btn danger solid");
    main.append(el("div", { className: "acct-danger" },
      el("h4", { className: "acct-h4", textContent: "Delete saved data" }),
      el("p", { className: "acct-p", textContent: "Removes everything saved to your account. This browser keeps its own copy, and you stay signed in." }),
      del));
  },
};

document.addEventListener("click", (e) => {
  const menu = $("profile-menu");
  if (!menu.hidden && !menu.contains(e.target) && e.target !== $("account-button") && !$("account-button").contains(e.target)) menu.hidden = true;
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("profile-menu").hidden) $("profile-menu").hidden = true; });
// Clicking the dimmed area around the window closes it.
$("account-dialog").addEventListener("click", (e) => { if (e.target === $("account-dialog")) $("account-dialog").close(); });
