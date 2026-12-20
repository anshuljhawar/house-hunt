// Vets: clinics and hospitals you can take a pet to, not shops, shelters or suppliers.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS } = require("../public/categories.js");
const PlaceData = require("../public/places.js");

const vet = CATEGORY_PRESETS.find((c) => c.label === "Vet / animal hospital");
const listed = (name) => PlaceData._test.matches(vet, { name, cat: "veterinarian" });

test("vet clinics are listed", () => {
  for (const name of ["Brampton Animal Hospital", "Hôpital Vétérinaire Victoria Verdun", "Banfield Pet Hospital", "Night Owl Bird Hospital", "The Urban Vet"]) assert.ok(listed(name), name);
});

test("other animal businesses aren't", () => {
  for (const name of ["Vetco Vaccination Clinic", "Jim W. Airhart, D.v.m.", "Mobile Vet House Calls", "Garland Animal Shelter & Adoption Center", "University of Calgary Faculty of Veterinary Medicine"]) assert.ok(!listed(name), name);
});
