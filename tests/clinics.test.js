// The "Walk-in clinic / doctor" list: clinics you could go to, not single doctors or specialists.
const test = require("node:test");
const assert = require("node:assert");
const { CATEGORY_PRESETS } = require("../public/categories.js");

const cat = CATEGORY_PRESETS.find((c) => c.label === "Walk-in clinic / doctor");
const listed = (name, kind) => !new RegExp(cat.exclude, "i").test(name)
  && cat.match.some((r) => new RegExp(r.cats).test(kind) && (!r.name || new RegExp(r.name, "i").test(name)));

test("clinics are listed, whichever category they're filed under", () => {
  for (const [name, kind] of [
    ["CareNow Urgent Care", "outpatient_care_facility"], ["ZoomCare", "urgent_care_clinic"], ["Yorktown Family Medicine", "family_practice"],
    ["Nuwest Medical Centre", "hospital"], ["Olde Town Medical Centre & Pharmacy", "family_practice"], ["CLSC de Rosemont", "community_health_center"],
    ["Clinique Médicale de Sillery", "outpatient_care_facility"], ["MinuteClinic at CVS", "walk_in_clinic"], ["One Medical", "internal_medicine"],
    ["MD Connected", "walk_in_clinic"], ["ABC Pediatrics", "pediatric_clinic"], ["Mamaway Wiidokdaadwin Primary Care Team", "family_practice"],
    ["NextCare Urgent Care, Phoenix (E Camelback Rd)", "emergency_department"], ["Green Pharmacy Walk-in Clinic", "pharmacy"],
  ]) assert.ok(listed(name, kind), name);
});

test("single doctors, specialists, hospitals and strays are not", () => {
  for (const [name, kind] of [
    ["Nora Siegal MD", "doctors_office"], ["Dr. Kayal Thevathasan", "doctors_office"], ["Kelly Elaine Miller, Crnp", "doctors_office"],
    ["Lice Knowing You", "public_health_clinic"], ["Penn Heart and Vascular Testing Perelman", "doctors_office"], ["Spokane Allergy & Asthma Clinic", "doctors_office"],
    ["Camden VA Clinic", "primary_care_or_general_clinic"], ["Dell Seton Medical Center", "hospital"], ["Foothills Medical Centre", "hospital"],
    ["Uptown Dogs", "urgent_care_clinic"], ["Shawn Allen, Pa-c", "urgent_care_clinic"], ["Jasmine Spa", "public_health_clinic"],
    ["Jim's Urgent Care Auto Repair", "automotive_repair"], ["Urgent Care Parking", "parking"], ["BluePearl Pet Urgent Care", "animal_hospital"],
  ]) assert.ok(!listed(name, kind), name);
});

test("Quebec clinics filed as hospitals or public health clinics", () => {
  for (const [name, c] of [["Clinique Angus", "hospital"], ["Polyclinique Masson", "hospital"], ["Cité Médicale Villeray", "hospital"], ["Clinique TELUS Santé", "public_health_clinic"], ["CLSC de Parc-Extension", "outpatient_care_facility"]])
    assert.ok(listed(name, c), name);
  for (const [name, c] of [["Clinique du Sommeil", "hospital"], ["Clinique Santé Voyage Vac-San", "public_health_clinic"], ["Clinique de Physiatrie et de Médecine du Sport de Montreal", "outpatient_care_facility"], ["Clinique Podiatrique Saint-Michel", "hospital"]])
    assert.ok(!listed(name, c), name);
});
