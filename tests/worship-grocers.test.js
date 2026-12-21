// Places of worship, Indian grocers and liquor stores filed under vague categories are recognised by name.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS } = require("../public/categories.js");
const PlaceData = require("../public/places.js");

const listed = (label, name, cat) => PlaceData._test.matches(CATEGORY_PRESETS.find((c) => c.label === label), { name, cat });

test("mosques filed as just a religious organization", () => {
  for (const name of ["Jamia Imameazam Brampton", "Islamic Center of Aurora", "Duluth Jamat Khana", "Clute Musalla", "Centre culturel islamique Ach-choura"])
    assert.ok(listed("Mosque", name, "religious_organization"), name);
  for (const name of ["Islamic Media Foundation", "Jamaica Baptist Association", "Islamic School of Trenton", "Muslim Hands USA", "Holy Trinity"])
    assert.ok(!listed("Mosque", name, "religious_organization"), name);
});

test("Indian grocers by name", () => {
  for (const name of ["Indian Frootland", "Jeevan Groceries", "Namaste Plaza", "Himalayan Grocery"]) assert.ok(listed("Indian grocery store", name, "grocery_store"), name);
  for (const name of ["Indian Trail Country Market", "Petes & Sons West Indian Market", "Publix", "Scottsdale - Indian School"]) assert.ok(!listed("Indian grocery store", name, "grocery_store"), name);
});

test("other faiths' places filed as a religious organization", () => {
  for (const [label, yes, no] of [
    ["Church", ["Redeemer Lutheran Church", "Iglesia Nuevo Pacto", "Paroisse Saint-Esprit de Rosemont", "Antioch Community Church Office"], ["Oregon Synod", "Tzu Chi Foundation", "Desert Outreach Synagogue"]],
    ["Gurdwara", ["Nanaksar Brampton", "Gurudwara Sahib Reno", "Maritime Sikh Society", "Guru Nanak Mission Center Brampton"], ["Sikh 4 Humanity", "Guru Nanak Dental", "Khalsa Collection"]],
    ["Synagogue", ["Chabad of Dallas", "Temple Beth Chai", "Beit Rayim Synagogue & School"], ["Beit Shalom Messianic Synagogue", "Beth El Sisterhood"]],
    ["Buddhist temple", ["Ithaca Zen Center", "Wat Rio Linda Temple", "Chùa Phật Từ", "Guanyin Citta Dharma Door Vancouver Centre", "Won-Buddhism of Vancouver"], ["Superior Senior Citizen Center", "Sanatan Dharma Temple-Hindu"]],
  ]) {
    for (const name of yes) assert.ok(listed(label, name, "religious_organization"), `${label}: ${name}`);
    for (const name of no) assert.ok(!listed(label, name, "religious_organization"), `${label}: ${name}`);
  }
});

test("liquor stores filed as convenience stores", () => {
  for (const name of ["Alamo Liquor", "Wine & Spirits", "Fiesta Market and Liquor"]) assert.ok(listed("Liquor store (LCBO)", name, "convenience_store"), name);
  for (const name of ["Virginia Market", "7-Eleven"]) assert.ok(!listed("Liquor store (LCBO)", name, "convenience_store"), name);
});

test("Ahmadiyya mosques, mosques filed as charities and Indo Pak / Taj grocers are found", () => {
  const { CATEGORY_PRESETS: P } = require("../public/categories.js");
  const PD = require("../public/places.js");
  const mosque = P.find((c) => c.label === "Mosque"), grocer = P.find((c) => c.label === "Indian grocery store");
  assert.ok(PD._test.matches(mosque, { name: "Ahmadiyya Movement In Islam", cat: "place_of_worship" }));
  assert.ok(PD._test.matches(mosque, { name: "Islamic Oasis Center And Mosque", cat: "charity_organization" }));
  assert.ok(!PD._test.matches(mosque, { name: "Helping Hands Charity", cat: "charity_organization" }));
  assert.ok(PD._test.matches(grocer, { name: "Indo Pak Supermarket", cat: "grocery_store" }));
  assert.ok(PD._test.matches(grocer, { name: "Taj Grocers Plano", cat: "grocery_store" }));
  assert.ok(!PD._test.matches(grocer, { name: "Penzeys Spices", cat: "grocery_store" }));
});

test("Hindu temples filed as churches, mosques filed as cultural centres, more South Asian grocers", () => {
  const { CATEGORY_PRESETS: P } = require("../public/categories.js");
  const PD = require("../public/places.js");
  const get = (l) => P.find((c) => c.label === l);
  const hindu = get("Hindu temple"), mosque = get("Mosque"), grocer = get("Indian grocery store");
  assert.ok(PD._test.matches(hindu, { name: "ISKCON Calgary", cat: "christian_place_of_worship" }));
  assert.ok(PD._test.matches(hindu, { name: "Shri Baba Balak Nath Temple", cat: "christian_place_of_worship" }));
  assert.ok(!PD._test.matches(hindu, { name: "Sri Lankan Tamil Church", cat: "christian_place_of_worship" }));
  assert.ok(!PD._test.matches(hindu, { name: "Shiloh Temple", cat: "christian_place_of_worship" }));
  assert.ok(PD._test.matches(mosque, { name: "Ibrahim Islamic Center", cat: "cultural_center" }));
  for (const name of ["Waheguru Fresh Produce and Groceries", "Indo Fiji Supermarket", "Farm And Spice Grocers", "MahaLakshmi Grocery", "Bangla Bazar"])
    assert.ok(PD._test.matches(grocer, { name, cat: "grocery_store" }), name);
  for (const name of ["Ethiopian Spice And Grocery Store", "Jamaica Halal Food Bazar", "Island Market"])
    assert.ok(!PD._test.matches(grocer, { name, cat: "grocery_store" }), name);
});

test("liquor stores named as companies count, liquor boards' offices don't", () => {
  const PD = require("../public/places.js");
  const liquor = CATEGORY_PRESETS.find((c) => c.label === "Liquor store (LCBO)");
  for (const name of ["Daily Liquor Ltd", "Urban Liquor Inc", "Liquor Drops Downtown"]) assert.ok(PD._test.matches(liquor, { name, cat: "liquor_store" }), name);
  for (const name of ["Nb Liquor Corp", "Liquor Stores Ltd Partnership", "Vintage Wine Imports Ltd"]) assert.ok(!PD._test.matches(liquor, { name, cat: "liquor_store" }), name);
});

test("gym chains filed as boot camps or leagues, and chai snack shops, count", () => {
  const PD = require("../public/places.js");
  const gym = CATEGORY_PRESETS.find((c) => c.label === "Gym"), cafe = CATEGORY_PRESETS.find((c) => c.label === "Cafe");
  assert.ok(PD._test.matches(gym, { name: "F45 Training Breckinridge Park", cat: "boot_camp" }));
  assert.ok(PD._test.matches(gym, { name: "Life Time", cat: "sport_league" }));
  assert.ok(!PD._test.matches(gym, { name: "Plano Youth Soccer League", cat: "sport_league" }));
  assert.ok(PD._test.matches(cafe, { name: "Gentleman Chai And Snaks", cat: "indian_restaurant" }));
});
