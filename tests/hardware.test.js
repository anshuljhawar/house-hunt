// Hardware stores: the chains wherever they're filed, other stores only when the name says so.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS } = require("../public/categories.js");
const PlaceData = require("../public/places.js");

const cat = CATEGORY_PRESETS.find((c) => c.label === "Hardware store");
const ok = (name, kind) => PlaceData._test.matches(cat, { name, cat: kind }) && !new RegExp(cat.exclude, "i").test(name);

test("hardware stores and chains are found, contractors and suppliers aren't", () => {
  assert.deepStrictEqual(cat.chains, ["home-depot", "menards"]);
  for (const [name, kind] of [["Canadian Tire", "department_store"], ["RONA Calgary (Forest Lawn)", "kitchen_and_bath_store"],
    ["Jc Licht True Value West Loop", "paint_store"], ["Quincaillerie Dante", "shopping"], ["Crafty Beaver Home Center", "hardware_store"],
    ["Lowe's Home Improvement", "hardware_home_and_garden_store"], ["Bar-Ben Hardware Inc", "hardware_store"]])
    assert.ok(ok(name, kind), name);
  for (const [name, kind] of [["Pro Desk at RONA+", "building_supply_store"], ["Calgary Fasteners & Tools Ltd", "hardware_store"],
    ["Kavaleer Renovations", "home_improvement_store"], ["Sherwin-Williams", "hardware_store"], ["Canadian Tire Gas+", "department_store"],
    ["Contemporary Furniture Hardware Ltd", "building_supply_store"], ["RH Chicago | The Gallery", "furniture_store"]])
    assert.ok(!ok(name, kind), name);
});

test("an old banner next to its new one is dropped (Lowe's Canada became RONA+)", async () => {
  const home = { lat: 43.68, lng: -79.76 };
  const tile = `${Math.floor(home.lat)}_${Math.floor(home.lng)}`;
  const open = [["Lowe's", 0, 43.6801, -79.76, 0.9], ["RONA+ Brampton (South)", 1, 43.6802, -79.76, 0.9], ["Lowe's Home Improvement", 1, 43.70, -79.76, 0.9]];
  const files = { "data/places/meta.json": { cats: ["hardware_store", "home_improvement_store"], maxLevel: 0, tiles: [`0_${tile}`] } };
  global.fetch = async (url) => {
    const path = String(url).replace(/^\//, "");
    if (/data\/places\/t\//.test(path)) return { ok: true, json: async () => open };
    return files[path] ? { ok: true, json: async () => files[path] } : { ok: false, status: 404 };
  };
  delete require.cache[require.resolve("../public/places.js")];
  const P = require("../public/places.js");
  const names = (await P.find({ ...cat, chains: undefined }, home, 5000)).map((p) => p.name).sort();
  assert.deepStrictEqual(names, ["Lowe's Home Improvement", "RONA+ Brampton (South)"]);
});

test("farmers markets: weekly markets and market halls, not the stores and stalls in them", () => {
  const fm = CATEGORY_PRESETS.find((c) => c.label === "Farmers market");
  const yes = (name, kind) => PlaceData._test.matches(fm, { name, cat: kind }) && !new RegExp(fm.exclude, "i").test(name);
  for (const [name, kind] of [["Green City Market West Loop", "farmers_market"], ["Vancouver Farmers Markets", "grocery_store"],
    ["Crossroads Market", "flea_market"], ["Pilsen Community Market", "market"], ["Oak Park Farmers' Market", "farmers_market"]])
    assert.ok(yes(name, kind), name);
  for (const [name, kind] of [["Gull Valley Growers", "farmers_market"], ["Nicky's Fruit Market", "farmers_market"],
    ["Alliance Poultry Farm Market", "farmers_market"], ["CRAFTED @ Calgary Farmers' Market", "farmers_market"], ["Bazaar 10", "night_market"]])
    assert.ok(!yes(name, kind), name);
});

test("walk in with a space is a walk-in clinic; a gym's company suffix keeps it", () => {
  const C = require("../public/categories.js");
  const get = (l) => [...C.DEFAULT_CATEGORIES, ...C.CATEGORY_PRESETS].find((c) => c.label === l);
  const shows = (c, name, kind) => PlaceData._test.matches(c, { name, cat: kind }) && !new RegExp(c.exclude, "iu").test(name);
  const clinic = get("Walk-in clinic / doctor"), gym = get("Gym");
  assert.ok(shows(clinic, "Golfdale Walk In Clinic", "family_practice"));
  assert.ok(shows(clinic, "Queen's Medical Centre", "pharmacy"));
  assert.ok(!shows(clinic, "Queen's Drug Mart and Pharmacy", "pharmacy"));
  assert.ok(shows(gym, "Sun Fitness and Therapy Inc.", "gym"));
  assert.ok(!shows(gym, "Hsh Investments Inc", "gym"));
  assert.ok(!shows(gym, "Crossfit Inc", "gym"));
  assert.ok(!shows(gym, "Master George Tae Kwon-Do", "gym"));
  assert.ok(!shows(gym, "Ontario Royals Baseball Club", "gym"));
  assert.ok(shows(gym, "iLoveKickboxing", "gym"));
  const pharmacy = get("Pharmacy");
  assert.ok(!shows(pharmacy, "Wellspring Pharmaceutical Canada Corp", "drugstore"));
  assert.ok(shows(pharmacy, "Neighborhood Chemists Corp.", "pharmacy"));
});

test("a family health team named New Vision is a clinic; an eye clinic is not", () => {
  const C = require("../public/categories.js");
  const c = [...C.DEFAULT_CATEGORIES, ...C.CATEGORY_PRESETS].find((x) => x.label === "Walk-in clinic / doctor");
  const PlaceData = require("../public/places.js");
  const shows = (name, kind) => PlaceData._test.matches(c, { name, cat: kind }) && !new RegExp(c.exclude, "iu").test(name);
  assert.ok(shows("New Vision Family Health Network", "family_practice"));
  assert.ok(!shows("Vision Medical Clinic", "medical_center"));
  assert.ok(!shows("Fraser Northwest Division of Family Practice", "family_practice"));
});
