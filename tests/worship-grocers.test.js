// Mosques and Indian grocers filed under vague categories are recognised by name.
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
