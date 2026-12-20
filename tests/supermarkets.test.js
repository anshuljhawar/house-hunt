// The Supermarket list: the open data's "grocery_store" also holds factories, offices and strays.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS } = require("../public/categories.js");

const cat = CATEGORY_PRESETS.find((c) => c.label === "Supermarket");
const listed = (name) => !new RegExp(cat.exclude, "i").test(name) && new RegExp(cat.match.name, "i").test(name);

test("grocers and known banners are listed", () => {
  for (const name of ["Fair Mart", "Publix", "IGA Extra", "H-E-B plus!", "Super C", "Marché Extra", "P.A.T. Supermarket 한국식품", "Jewel-Osco", "Smart and Final",
    "Los Altos Ranch Market", "Fry's", "Mike's NOFRILLS Brampton", "T&T Supermarket", "Stop & Shop", "Foodtown of I street", "Épicerie Hiep Phat"]) assert.ok(listed(name), name);
});

test("factories, offices and strays are not", () => {
  for (const name of ["Trustees Of The Rocky Mountain Ufcw Pension Plan C/o Zenith American S", "American Crystal Sugar Company", "Frito-Lay", "Stillwater Office Center",
    "Krazy Kris", "SOF TEST MERCHANT", "WFM Coffee Bar", "Fry's Fuel Center", "Reptile Hut Exotic Pet Store", "Nespresso Boutique", "Zaks Eatery And Market"]) assert.ok(!listed(name), name);
});
