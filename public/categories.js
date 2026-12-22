// Built-in categories and the ready-made ones offered under "Add a category".
// Each category's `match` rules pick places by Overture category and name (see places.js).
// `source: "plazas"` / `"transit"` use the plaza and transit station files instead, and
// `chains` (brand ids) the chains' own store lists (tools/build_chains.py).
// `sizeSplit` colours places by footprint (large and small plazas); `kindSplit` colours
// them by kind (subway, light rail, train).
// `where` (optional) limits a category to countries or provinces, e.g. ["CA"] or ["CA-ON"];
// categories without it show everywhere.
// `google` (optional) lets you top a category up from Google Places on request, when a
// Google key is set up; its `categories`/`name`/`exclude` filter Google's results.

// Words that mark a grocery store as Indian / South Asian, since the data rarely says so.
const INDIAN_NAMES = "\\b(indian?|taj|desi|punjabi?|patel|bombay|apna|swadesh|subzi|sabzi|sabji|mandi|panchvati|masala|asian food|foodasia|kerala|chalo|luxshi|best price|fruiticana|singh|gujarati?|tamil|lanka|sri lankan|iqbal|bazaar|namaste|himalayan?|nepal[ie]?|nepalese|bharat|hindustan|pakistani?|indo[- ]?pak|bangladeshi?|deshi|hyderabadi?|madras|maharaja|shree|shri|ganesh|krishna|jeevan|leela|motherland|kirana|dukaan|raithu|gokul|(maha)?la(x|ksh)mi|triveni|turmeric|waheguru|surabhi|fiji|aggarwal|agarwal|vinayak|bangla|haat|bazar|spice (bazaa?r|hub|mart)|grocers? (&|and) spices?|spices? (&|and) grocer(s|y)|farm and spice)\\b";
// Words that make a retail area or mall sound like one (US data names many after a single store).
const PLAZA_WORDS = "\\b(mall|cent(re|er)|plaza|square|village|commons?|place|outlets?|market(place)?|crossing|corners|galleria|shops|promenade|town cent(re|er)|power cent(re|er)|junction|pointe?)\\b";
// A place that sees patients who walk in or sign up, not one doctor or specialty.
const CLINIC_WORDS = "urgent care|walk[- ]?in\\b|(immediate|express|quick|convenient|prompt) ?care|minute ?clinic|(midwest )?express clinic|family (medicine|medical|practice|physicians?|health|doctors?|care|clinic)|(primary|family) care|medical (clinic|cent(re|er))|health (cent(re|er)|clinic)|medicent(re|er)|clinique m[ée]dicale|m[ée]decine (de )?famil|sans rendez|\\bgmf\\b|\\bclsc\\b|\\bupcc\\b|medical( practice)?$|doctors?'?s? (office|clinic)|general practice|p(a?e)diatrics?$|^one medical|zoom ?care|carbon health";
// The open data's "grocery_store" also holds food factories, offices and strays, so a name has to
// say it sells groceries or be a banner (those in the data at least ten times, December 2026).
const GROCERY_NAME = "market|\\bmart\\b|mart$|march[ée]|marqueta|mercad|grocer|foods?\\b|foodland|super|fresh|fresco|produce\\b|farm|[ée]picerie|alimentation|baza+r|halal|kosher|tienda|tiendita|placita|abarrotes|organic|co-?op\\b|commissary|pantry|fruit|fruter[ií]a|vegetable|trading|meats?\\b|spices|carib|식품|超[市級级]|百佳"
  + "|\\baldi\\b|publix|safeway|kroger|piggly|albertsons|stop ?(&|and|n) ?shop|winn-?dixie|shop-?rite|\\bi\\.?g\\.?a\\b|\\bh-?e-?b\\b|harris teeter|hy-?vee|sobeys|giant|meijer|\\bvons\\b|trader joe|sav(e|-?a-?lot)|price ?(chopper|cutter|less|rite)|jewel|hannaford|ralph.?s|\\blidl\\b|shaw.?s|\\bmetro\\b|bulk barn|no ?frills|wegmans|brookshire|king (soopers|kullen)|pathmark|pick.?n.?save|fred meyer|shop ?(&|.?n.?) ?save|\\bbig y\\b|tom thumb|provigo|\\bqfc\\b|smith.?s|raley|cash ?saver|bashas|coborn|longo|loblaws?|\\bc-?town\\b|family fare|\\btops\\b|lucky|mariano|\\bbi-?lo\\b|randall|\\bmaxi\\b|patel brothers|fareway|pavilions|schnucks|dillons|haggen|strack|homeland|bel air|reasor|gristedes|\\ba ?& ?p\\b|waldbaum|rabba|jay c\\b|thriftway|bravo|roche bro|sam.?s club|ingles|marsh|gelson|fortinos|fine fare|d.?agostino|carrs|\\bcub\\b|freson|adonis|\\bfry.?s\\b|winco|lunds|rouses|rosauers|wholesale club|zehrs|acme|h mart|t ?& ?t|99 ranch|super c\\b|intermarch|bestway|roundy|stater|sprouts|fairway|smart (&|and) final|food ?(town|mart)|kalemart|albertson|mcewan|good fortune|sunterra|fru(i?)ticana|^target$|choices\\b|rachelle b[ée]ry|district h\\b|5 saisons|palengke|general store|pusateri|eataly|dominion";
const GROCERY_CATS = "^(grocery_store|supermarket|international_grocery_store|specialty_foods_store|produce_store|food_and_beverage_store|imported_food_store|health_market|wholesale_grocer|convenience_store|farmers_market)$";
const NOT_CHRISTIAN_ETC = "christian|catholic|baptist|anglican|pentecostal|protestant|jehovah|buddhist|jewish|muslim|latter|orthodox|lutheran|presbyterian|methodist";

// One fixed set of colours for categories, most distinct first. Built-in categories
// use the first ones; each category you add takes the next one not in use.
const CATEGORY_COLORS = [
  "#e6194b", "#f9ab00", "#4363d8", "#3cb44b", "#f58231", "#911eb4", "#00a3b4", "#37474f",
  "#f032e6", "#9a6324", "#000075", "#808000", "#800000", "#9ccc3d", "#469990", "#ff8fab",
  "#6b7280", "#1b5e20", "#a78bfa", "#c2185b",
];

const DEFAULT_CATEGORIES = [
  {
    id: "schools", label: "Schools", icon: "🏫", color: "#f9ab00",
    osm: ["school"], osmWithin: 300, mergeNear: 150, mergeLevels: true, mergeWords: 2,
    ratings: true,   // add test-result ratings where they are published (see schools.js)
    match: { cats: "^((elementary|high|middle|public|private|montessori|religious|charter)_)?school$" },
    // School board offices, unions, early-years centres and the odd jail are filed under schools too.
    exclude: "public schools$|school district|\\bdistrict\\b|holding cent|detention|correctional|jail|board of education|department of education|central office|school board|board office|\\bboard\\b|educators|federation|trustee|student services|learning centres?|preschool|pre-school|early years|early learning|day ?care|child care|przedszkole|tutoring|kumon|driving|nursing|aquatics|swim|ymca|spirit of math|prep cent|medix|career|college of|dance|music|parents of|\\bpt[ao]\\b|booster|alumni|students in recovery|school of (business|law|international|public (policy|health|affairs)|nursing|medicine|management|engineering|social work|dentistry|pharmacy|journalism|architecture|graduate)|commission scolaire|traffic school|admissions|outreach program|art of problem solving|aops|department|seminary|theological|reunion|foundation$|together we are|talent search|\\bat [\\w .]*university$|university -|school of (electrical|building|computer|computing|industrial|mechanical|civil|chemical|aerospace|biomedical|materials|physics|mathematics|biology|chemistry|economics|history|modern languages|literature|public|city|music|health sciences|arts and sciences)|real estate|chess|ajedrez|english (language|spanish)? ?(center|centre|institute|school)?$|language (center|centre|institute)|esl\\b|teatro|theat(er|re)|web secret|ironhack|coding|bootcamp|division of|curriculum|^mdcps$|art education program|county public schools?$|virtual|play fun|tennis|yoga|pilates|fitness|beauty|barber|cosmetology|flight|martial|karate|taekwondo|\\bcpr\\b|first aid|real estate|^(?!.*(cent(er|re)|school|board|acad)).*\\beducation$|(code|golf|basketball|sound|performing arts) academy|\\bschool of education|regional office|\\baro$|summer school|parent university|community engagement|hyperloop|tata center|^(?!.*(school|academy|charter|lab|prep)).*\\buniversit(y|e|é)$|\\bdist\\.? ?\\d+|parent group|orchestra$|\\bchoir$|marching band",
  },
  {
    id: "walmart", label: "Walmart", icon: "🛒", color: "#4363d8",
    // From Walmart's own store list: the open data also has pickup lockers, offices and closed stores.
    // Tried filling the list's few gaps from the open data: it brought back closed stores
    // (Chicago's, downtown Houston's) and cost more precision than it gained.
    chains: ["walmart"],
  },
  {
    id: "community", label: "Community centre", icon: "🏛️", color: "#911eb4",
    osm: ["community_centre"], mergeNear: 150,
    exclude: "\\bschool\\b|church|[ée]glise|jardins? communautaire|cares\\b|masjid|mosque|chabad|synagogue|\\btemple\\b|gurdwara|child ?care|day ?care|garderie|wealth|insurance|realty|health cent|rescue mission|john howard|parish|employment|training|\\btrail\\b|garage|parking|\\bstation\\b|market|movie|caf[ée]|energy services|kitchen|hostel|development cent|suspension|teen ?zone|^gym\\b|student association|autism|wholeness|ventureclub|islamic|vet cent|alumni|universit|\\bat viu\\b|\\bfloor\\b|idnyc|space cent(er|re)|8 ball|cockpit|global learning|^the met$|jung center|department of|^y[mw]ca of (greater|metro|metropolitan|central|the)\\b|administrative offices|ymca residences|\\bprogram\\b|fireworks|celebration",
    google: { phrase: "community centre", categories: "community_center|sports_complex|recreation", name: "community cent|recreation|rec cent" },
    match: [
      // Overture files odd things here ("Zulu Time Aircraft Services", "Soul Mate"); the name has to sound like one.
      { cats: "^community_center$", name: "communit|cent(re|er)|recreation|\\brec\\b|ymca|ywca|\\bhall\\b|club|associat|loisirs|communautaire|maison|neighbou?rhood|house|league|civic|senior|youth|cultur|arena|pavilion|lodge|legion|vfw|aquatic|leisure|gym|field ?house|multicultural|friendship|hub\\b|\\bpatro\\b|\\bctr\\b|\\bcomm\\b|\\by\\b|commonpoint|bakerripley|casa d|scadding" },
      { cats: "^(sports_and_recreation|sport_or_fitness_facility|recreation_center)$", name: "community|recreation|rec(\\.|reation)? cent|ymca|leisure|loisirs|communautaire" },
      // Named as one but filed elsewhere (event venue, social service, gym): "Centre communautaire
      // Monseigneur-Marcoux", "Centre de loisirs St-Esprit", "Settegast Community Center".
      {
        name: "\\b(community|recreation|civic|seniors'?|leisure) (centre|center)\\b|\\b(centre|center) (communautaire|de loisirs|r[ée]cr[ée]atif|culturel et communautaire)\\b|^loisirs\\b|\\bymca\\b",
        excludeCats: "place_of_worship|church|school|store|shop|restaurant|garden|real_estate|apartment|lawyer|medical|clinic|dentist|bank|insurance",
      },
    ],
  },
  {
    id: "plazas", label: "Plazas", icon: "🏬", color: "#00a3b4",
    source: "plazas", fallbackName: "Retail plaza (unnamed)",
    // Named retail areas count only if the name sounds like a plaza; unnamed ones (15,000 m² and up) all count.
    plazaName: PLAZA_WORDS,
    google: { phrase: "shopping plaza", categories: "shopping_mall|plaza" },
    sizeSplit: { area: 30000, big: { label: "large", color: "#006d7a" }, small: { label: "small", color: "#4dd4e6" } },
  },
  {
    id: "malls", label: "Shopping mall", icon: "🛍️", color: "#f58231",
    google: { phrase: "shopping mall", categories: "shopping_mall", name: "mall|centre|center|outlet", exclude: "terminal|station|parking" },
    // Shops and offices inside malls are often filed as "shopping_mall"; keep names that sound
    // like one, and those its shops are named after ("CrossIron Mills", "CF Markville").
    match: { cats: "^shopping_mall$", name: `${PLAZA_WORDS}|\\bshoppes\\b|\\b(les )?(galeries|promenades|halles|carrefour) `, tenants: true },
    osm: ["mall"], osmWithin: 500, mergeNear: 300, mergeShort: true,
    exclude: "terminal|station|parking|dental|clinic|medical|office|\\bofc\\b|customer service|management|administration|bitcoin|\\batm\\b|party city|charming charlie|pharmacy|townhouses?|apartments?|condo|\\barea$|\\bwest shops$|^cent(er|re) &|inc\\b|ltd\\b|business improvement|\\bbid\\b|video|jewel|garment|design (living )?cent|home and design|^td centre|silver city|professional plaza|^\\d+ penn plaza$|rivi[eè]re-du-loup",
  },
  {
    id: "library", label: "Library", icon: "📚", color: "#3cb44b",
    // Overture's library category also holds firms' and agencies' in-house collections
    // ("Holland & Knight"), so its entries must be named as libraries; OpenStreetMap
    // supplies the public libraries Overture lacks.
    match: { cats: "^library$", name: "librar|biblioth[eè]que|biblioteca|\\bbranch\\b|\\bbpl\\b|\\btpl\\b|\\bepl\\b|\\bcpl\\b|idea store|learning centre" },
    osm: ["library"], mergeNear: 150,
    // Public libraries: not university, law, hospital or museum collections, or book-swap boxes.
    exclude: "universit|\\bcollege (library|$)|\\bcollege$|community college|\\blaw\\b|legal|lawyers|hospital|medical|health|clinical|museum|seminary|archives?\\b|institute|research|faculty|department|astronomy|zine|little (free )?library|free library|bookcase|book (box|exchange)|massey|innis|uhn\\b|\\bllp\\b|friends\\b|counsel|internal revenue|ophthalm|\\bfans\\b|engineer|company|\\bcorp|\\binc\\b|\\bltd\\b|foundation|theolog|divinity|special collections|resource (center|centre|library)|learning (center|centre|commons)|media cent|school library|high school|corrections|\\bepa\\b|state library of|government|interior library|storage annex|patient|association for|library systems?\\b|division library|legislative|reference library|society library|\\bmd library|earth resources|council\\b|guild\\b|association of|\\bpresents$|tool library|\\btoy\\b|game lending|fabric|textile|fashion library|bridgeman|pj library|library service\\b|solomon cordwell|commonwealth edison|study hall|theatres library|children's room|teen'?scape|digital library|rare book|\\bhec\\b|\\bsait\\b|library of congress,|at the library of congress|international collections|auditorium$|\\broom @|study cent(er|re)",
  },
  {
    // Subway, light rail, streetcar and train stations from the agencies' timetables.
    // Train stations are sparse, so this looks at least 10 km out whatever radius is chosen.
    id: "transit", label: "Transit station", icon: "🚆", color: "#37474f",
    source: "transit", minRadius: 10000,
    kindSplit: {
      subway: { label: "subway", color: "#283593" },
      "light rail": { label: "light rail / streetcar", color: "#8d6e63" },
      train: { label: "train", color: "#37474f" },
    },
  },
  {
    id: "grocery-chains", label: "Costco, FreshCo, No Frills, Fortinos", icon: "🧺", color: "#f032e6",
    where: ["CA"],
    // Costco, No Frills and Fortinos from their store lists; FreshCo has none, so it comes from the open data.
    chains: ["costco", "no-frills", "fortinos"],
    exclude: "tire|gas|fuel|pharmacy|optical|liquor|car wash|photo|hearing|business cent|\\bat freshco|pane fresco|bakery",
    match: { cats: "grocery_store|supermarket|warehouse_club_store|warehouse|superstore|discount_store|wholesale", name: "\\bfresh ?co\\b" },
    // OpenStreetMap has the western FreshCos (former Safeways) the open data lacks.
    // OpenStreetMap's pins are the better ones where both have a store.
    osm: ["supermarket"], osmName: "\\bfresh ?co\\b", osmWithin: 400, osmPins: true,
  },
  {
    id: "grocery-chains-us", label: "Costco, Target, Trader Joe's, Whole Foods", icon: "🧺", color: "#f032e6",
    where: ["US"],
    chains: ["costco", "target", "trader-joes", "whole-foods"],
  },
];

// Where an address is, from its last parts ("…, Ontario, L7A 1M8, Canada"): the country
// and, in Canada, the province, as codes like "CA" and "CA-ON". Unknown parts are null.
const PROVINCES = {
  "ontario": "ON", "quebec": "QC", "québec": "QC", "british columbia": "BC", "alberta": "AB", "manitoba": "MB",
  "saskatchewan": "SK", "nova scotia": "NS", "new brunswick": "NB", "newfoundland and labrador": "NL",
  "prince edward island": "PE", "yukon": "YT", "northwest territories": "NT", "nunavut": "NU",
};
function regionOf(address) {
  const parts = String(address || "").split(",").map((p) => p.trim().toLowerCase());
  const last = parts[parts.length - 1] || "";
  const country = last === "canada" ? "CA" : /^(united states|usa|united states of america)$/.test(last) ? "US" : null;
  const province = country === "CA" ? parts.map((p) => PROVINCES[p]).find(Boolean) : null;
  return { country, sub: province ? `CA-${province}` : null };
}

// Whether a category belongs at this address. Unknown places get everything.
function appliesHere(cat, region) {
  if (!cat.where || !region || !region.country) return true;
  return cat.where.some((w) => w === region.country || w === region.sub);
}

// Ready-made categories offered as you type in "Add a category". Each fills in the icon
// and uses precise rules instead of a loose word search.
// A faith's places of worship. The open data files many as just a religious organization, or
// under Christianity (24,000 churches, a third of the mosques); those go by their name.
const worship = (faith, name) => [{ cats: `^${faith}_place_of_worship$` },
  { cats: "^(religious_organization|place_of_worship|christian_place_of_worship|social_or_community_service|community_center|cultural_center|social_and_human_service|charity_organization|non_profit_organization)$", name }];
const CATEGORY_PRESETS = [
  // OpenStreetMap's hospitals replace the open data's, which lists departments, entrances and closed hospitals.
  { label: "Hospital", icon: "🏥", osm: ["hospital"], osmOnly: true, osmWithin: 400,
    match: { cats: "^(hospital|emergency_department)$", name: "hospital|health sciences|emergency|medical cent(re|er)" },
    exclude: "^emergency$|grounds$|veterinar|animal|\\b(cat|dog|pet|equine|horse)s?\\b|horror|haunted|parking|heli(port|pad)|foundation|\\bunion\\b|\\blocal \\d|co-?op\\b|housing|council|association|hospitals of|general store|gift shop|cafeteria|volunteer|residency|alerting|lottery|\\bdoll" },
  // The open data has ten doctors, specialists and hospital departments for each clinic, so a name
  // has to say it's one you could go to; only walk_in_clinic is trusted as it is.
  { label: "Walk-in clinic / doctor", icon: "🩺", mergeNear: 60, osm: ["clinic", "doctors"], osmName: CLINIC_WORDS, match: [
    { cats: "^walk_in_clinic$" },
    { cats: "^community_health_center$", name: "health cent|clinic|clsc|community health" },
    { cats: "^urgent_care_clinic$", name: "care\\b|clini|health|med|doctor|\\bdocs?\\b" },
    { cats: "^(doctors_office|family_practice|primary_care_or_general_clinic|medical_center|public_health_clinic|pediatric_clinic|internal_medicine|emergency_or_urgent_care_facility|outpatient_care_facility|medical_service_organization|health_care)$",
      name: CLINIC_WORDS },
    // Medical centres filed as pharmacies ("Queen's Medical Centre"), when the name has no pharmacy word.
    { cats: "^(pharmacy|drugstore)$", name: "^(?!.*(pharm|farmac|prescri|drug|\\brx\\b|apothe|chemist|dispens)).*(medical (cent(re|er)|clinic|group)|walk[- ]?in|family (health|medical|practice))" },
    // In Canada a "Medical Centre" is a clinic, often filed as a hospital; in the US it is one.
    { cats: "^hospital$", name: "medical centre|community health cent|walk[- ]?in\\b|urgent care|medical clinic|family (medicine|practice|physicians)|clinique m[ée]dicale" },
    // Quebec's clinics often show up as hospitals or public health clinics: "Clinique Angus", "Polyclinique Masson".
    { cats: "^(hospital|public_health_clinic|medical_center|medical_service_organization|outpatient_care_facility|health_care)$", name: "^(poly)?clinique\\b|cit[ée] m[ée]dicale|^centre m[ée]dical|\\bgmf\\b|telus sant[ée]|\\bclsc\\b" },
    // Named as one but filed elsewhere: "NextCare Urgent Care" under emergency departments.
    { cats: ".", name: "\\b(urgent|immediate) care\\b|walk[- ]?in (medical )?clinic|clinique sans rendez" },
    ],
    // One person ("Nora Siegal MD"), then everything that isn't general care.
    exclude: "^dr\\.? (?!.*(clinic|cent(re|er)|practice))|\\b(m\\.? ?d|d\\.? ?o|n\\.?p|np-?c|pa-?c|arnp|fnp|aprn|facp|faap|ph\\.?d|dds|dmd|rn)\\b\\.?\\s*(,|$|\\(|-|p\\.?a\\b|p\\.?c\\b|inc|llc|ltd)"
      + "|ortho|cardi|heart|reproduct|procr[ée]at|ophtalm|dentaire|denturo|minceur|maigrir|apn[ée]e|sommeil|respiratoire|greffe|perfusion|ost[ée]opath(e|ie)\\b|psy|nutrition|audit|oreille|optom|lunett|podo|kin[ée]si|ergoth|physiat|pied\\b|varices|esth[ée]t|voyage|commotion|sporti(f|ve)|m[ée]decine du sport|lipid|femmes?\\b|ortho|cardi|heart|derm|\\bskin|\\beyes?\\b|eyecare|eyewear|^(?!.*(family (health|medical|practice|doctors?)|walk[- ]?in)).*vision|division of family|ophth|opto?m|optical|imaging|radiolog|x-?ray|ultraso|mammo|diagnos|laborator|\\blabs?\\b|oncolog|cancer|\\bveins?\\b|vascular|\\bpain\\b|spin(e|al)|sleep|allerg|asthma|gastro|digest|endocr|diabet|neuro|brain|psych|mental|behavio|counsel|autis"
      + "|therap|physio|chiro|rehab|recovery|addict|methadone|suboxone|detox|fertil|\\bivf\\b|surroga|egg donation|wom[ae]n|ob-?/?gyn|obstet|gyn[ae]?ec|birth|naissance|midwi|matern|urolog|kidney|renal|dialysis|nephro|infus|infectious|surg|podiat|\\bfoot\\b|ankle|plastic|cosmetic|[ae]?esthe|weight|bariat|\\bspa\\b|naturo|holisti|acupunct|massage|massoth|chinese medicine|hospice|palliative|home (health|care)|nursing|\\badult (day|medical)|day health|\\bva\\b|veteran"
      + "|trauma|transplant|intensive|emergency (dep|med)|laser|\\bhair|hormone|testosterone|\\bm[ea]n'?s\\b|covid|vaccin|travel|occupational|veterin|v[ée]t[ée]rin|animal|\\bpets?\\b|dental|dentist|denti|^(?!.*(medical|clinic)).*pharmacy$|^rexall|^shoppers|anesth|patholog|pulmon|\\blungs?\\b|liver|rheum|arthr|hematol|genetic|\\bent\\b|audiolog|hearing|speech|cannabis|marijuana|research|trials?\\b|staffing|billing|supply|equipment|consult|foundation|association|insurance|\\boffice building|\\bbldg\\b|residenc|day ?care|montessori|herbalife|fitness|coaching|virtual|tele(health|med)|classroom|building$|admin(istration$| offices?)|inpatient|eating disorder|auto repair|\\bparking\\b|\\bonline\\b|house calls|collaborative|workforce|alliance$|academy|chapter|concierge|breast|sexual|menstrual|integrative|natur(al|e) |\\bt ?c ?m\\b|injur|amaigriss|\\bcanna|student|rental|\\blocal \\d|canabo|^foothills medical centre$|\\bdogs?\\b|early intervention|\\bwound|hyperbaric|stroke|nutrition" },
  // `inside`: chains with a pharmacy in nearly every store (13 of 13 checked on Google Maps,
  // December 2026). Not Target (small city stores have no CVS), Loblaws City Market or Quebec's grocers.
  { label: "Pharmacy", icon: "💊", osm: ["pharmacy"],
    inside: [{ brand: "publix", name: "Publix Pharmacy" }, { brand: "walmart", name: "Walmart Pharmacy", only: "supercent|neighborhood market|^walmart$" },
      { brand: "costco", name: "Costco Pharmacy", only: "^costco( wholesale)?$|warehouse" }, { brand: "heb", name: "H-E-B Pharmacy" }, { brand: "meijer", name: "Meijer Pharmacy" },
      { brand: "safeway", name: "Safeway Pharmacy" }, { brand: "loblaw", name: "Superstore Pharmacy", only: "superstore|zehrs|fortinos|extra foods" }], chains: ["walgreens", "shoppers-drug-mart", "pharmasave", "jean-coutu", "kroger-pharmacy", "mckesson-pharmacy", "pharmachoice"],
    nameNeeds: "pharm|drug|rx\\b|coutu|pjc|apothe|chemist|\\bmed|health|sant[ée]|mart\\b|care\\b|clini|shopp|cvs|rexall|walgreens|walmart|costco|kroger|safeway|guardian|ida\\b|proxim|brunet|prix\\b", match: { cats: "^(pharmacy|drugstore)$" }, exclude: "pharmaceuticals?\\b.*\\b(corp|inc|ltd|canada|limited)\\b|^(?!.*(pharmacy|phamacy|drug|chemist|\\brx\\b)).*\\bcorp\\.?$|^(?!.*(pharm|farmac|prescri|drug|rx\\b|apothe|chemist|dispens|guardian|ida\\b|rexall|shoppers|walgreens|cvs|coutu|pjc)).*(medical cent(re|er)|health group|clinic|medical$)|kushbuddy|well\\.ca|pot luck|outlet$|international ltd|care principle|laboratoire|biotech|technolog|insurance|permit|locum|remplacement|re[cç]u de vente|herbes\\b|parapharmac|\\bbuilding$|^groupe\\b|\\bltée?\\b|\\bmd$|r\\.?ph\\b|bcop|salon|beauty|^(?!.*pharmac).*(\\bpharma\\b(?! ?plus)|vitamin)|glaxo|solvay|dispensar(y|ies)\\b|health clinic$|suboxone|landscap|laborator|central fill|online pharmacy|herbal|group of companies|nuclear medicine|aesthetic|insulin|wholesale|distribut|warehouse|oportun|cannabis|tokyo smoke|pharmaceutical sciences|pharmacy systems|\\bschool of pharmacy\\b" },
  { label: "Dentist", icon: "🦷", match: { cats: "^(dental_clinic|general_dentistry|pediatric_dentistry|cosmetic_dentistry)$" },
    exclude: "dental (supply|supplies|lab|laborator)|henry schein|patterson dental|sinclair dental|benco dental|office solutions|tooth gems|laborator|\\blabs?\\b|laboratoire|practice (development|management|sales)|dental management|joinery|suppl(y|ies)|equipment|omnident|\\bconsult|\\bschool of\\b" },
  { label: "Daycare", icon: "🧸", osm: ["childcare"], registers: ["licensed_daycare", "daycare_2022", "daycare_bc"], chains: ["kindercare", "goddard", "primrose", "childtime"], match: { cats: "^(child_care_and_day_care|day_care_preschool|preschool)$" }, exclude: "accounting|nutrition|weecare|cottageclass|conservation|\\bcbd\\b|^the children's place$|way south$|stranger things|science labs|au pair|start a daycare|tutor|day camp|nann(y|ies)|sitter|caregivers|resource and research|lillio|himama|software|learning care group|staffing|\\bconnection$|brush party|strong families" },
  // OpenStreetMap maps whole campuses; the open data lists every department, office and lab.
  { label: "University / college", icon: "🎓", osm: ["university"], osmOnly: true, osmWithin: 500, match: { cats: "^college_university$" },
    exclude: "^\\d+ [\\w ]+ (street|st|avenue|ave|road|rd)$|study cent(er|re)|^royal-victoria$|lighthouse labs|pizza|studio\\b|athletic|recreation|student (campus )?cent|department|faculty|\\bdivision\\b|office|admissions|financial aid|students'? (union|association)|alumni|\\blab(oratory)?\\b|gallery|research|cent(er|re) (for|of)|institute for|program|class of|parking|residence|\\bhall$|building|\\bbldg\\b|thesis|tutor|friends of" },
  // Not business parks, nor names ending in a city and state ("Park Hollow, Plano, Texas": a
  // neighbourhood, a page, or a park OpenStreetMap has under its own name).
  { label: "Park", icon: "🌳", osm: ["park"], osmWithin: 400, exclude: "^[^@]+ ?@ ?[^@]+park|\\bat [\\w .'-]+ park$|swing set|miniature train|\\bcaf[eé]\\b|pavill?ion\\b|\\bbox \\d|outfield|water habitat|\\bstatue\\b|fountain$|cemetery|cimeti[eè]re|^vancouver city$|^river north$|^chicago park$|\\binc\\.?$|stretching area|picnic area \\d|baseball diamonds|^\\d+[a-z]+$|^courtyard\\b|parking|\\bpool$|(industrial|business|commerce|corporate|executive|professional|office|technology|research|trailer|mobile home|rv) park|(,| )\\s*(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|wisconsin|wyoming|ontario|qu[ée]bec|alberta|manitoba|saskatchewan|nova scotia|new brunswick|british columbia|tx|bc|az|fl|ca)$", match: { cats: "^(park|national_park|state_park|provincial_park)$" } },
  { label: "Playground", icon: "🛝", osm: ["playground"], osmWithin: 150, mergeNear: 80, match: { cats: "^playground$" },
    exclude: "dental|\\bclinic\\b|playhouse$|tumbletown|gorilla forest|mcdonald|playplace|jungle|we rock|zoom recreation|kid zone|dog house|masters of play|adventure alley|playground paradise|trampoline|sky zone|growing bodies|big kids|sod room|\\bkids island|indoor|party|\\binc\\b" },
  { label: "Dog park", icon: "🐕", osm: ["dog_park"], mergeNear: 120, match: { cats: "^dog_park$" },
    exclude: "\\bbeer\\b|substation|skiptown|happy dogs|dog's life|urban yard|cityruns|puppy|zoomies|academy|kennel|hotel|spa\\b|walk(ing|er)|daycare|day care|dogtopia|rescue|chasing tails|doggone|aquatic|petsmart|patio|apartments?|\\btower\\b|@|sitting|groom|boarding|training" },
  { label: "Gym", icon: "🏋️", chains: ["planet-fitness", "goodlife", "anytime-fitness", "orangetheory", "snap-fitness", "crunch", "golds-gym"], match: [{ cats: "^gym$" }, { cats: "^(community_center|sport_or_fitness_facility|sports_and_recreation|health_care)$", name: "\\bymca\\b" }, { cats: "^(sport_league|boot_camp|sports_club_and_league|fitness_trainer|sport_or_fitness_facility)$", name: "^(life time|f45 training|orangetheory|anytime fitness|planet fitness|goodlife fitness|la fitness|24 hour fitness|snap fitness|equinox|crunch fitness|eos fitness|gold's gym|fit4less|crossfit\\b)" }], exclude: "foosball|^bell canada|sandler training|treadmill repair|equipment (sales|repair)|golf shop|^(?!.*(fit(ness|ns)?\\b|ilovekickboxing|9 ?round|\\bcko\\b|\\bgym\\b|crossfit|strength|conditioning)).*(tae ?kwon|taekwondo|karate|kung ?fu|jiu|judo|muay|kickbox|martial|dojo|wushu|aikido|hapkido|krav|baseball|softball|soccer|hockey|lacrosse|volleyball|basketball|cheer|gymnastic|dance|ballet|skat(e|ing))|boat ride|resource|child ?care|day ?care|preschool|early learning|housing|residence|head ?start|administrat|offices?\\b|association of|^y[mw]ca of [a-z ]+$|\\bwork$|\\brink$|training facility|private gym|lofts? at|^(?!.*(park|recreation|community|ymca|ywca)).*(gym|fitness cent(er|re)) ?@|tea building|^hyrox$|work ?out room|weight room|^gym at\\b|^\\d+(?! ?(hour|hr|on 1|star|tonnes|round)\\b) (?!(fitness|gym)\\b).*\\b(gym|fitness)|\\b(hotel|marriott|hyatt|hilton|meridien|sheraton|westin|courtyard|holiday inn|four seasons|fairmont)\\b|apartments?\\b|residences?\\b|condo|physical therapy|physio|chiropract|\\bwear\\b|apparel|employee|dead animal|league of|invitational|^(?!.*(fitness|\\bgym|crossfit|athletic|strength|training|conditioning)).*\\b(inc|ltd|llc)\\.?$|^crossfit,? inc|international,? (inc|llc)|leaders alliance|centres,? inc" },
  { label: "Vet / animal hospital", icon: "🐾", osm: ["veterinary"], mergeNear: 40, match: { cats: "^(veterinarian|animal_hospital|emergency_pet_hospital)$",
      name: "vet\\b|vets\\b|vet(erin|rin|ern|care)|v[ée]t[ée]rinaire|(animal|pet|cat|dog|feline|bird|avian|equine|small animal)s?\\b.*(hospital|clinic|cent(re|er)|medical|health|care|doctor|emergency|er\\b)|h[ôo]pital|clinique|banfield|\\bvca\\b|petfolk|bluepearl|medvet|cityvet|vetsavers" },
    exclude: "vetco|vaccin|faculty|practice solutions|lost pets|mobile|house ?calls?|groom|boarding|kennel|daycare|shelter|rescue|crematori|cremation|laborator|\\blabs?\\b|supply|supplies|pharma|wholesale|distribut|insurance|association|college|school|technician|consult|hospice|\\bveterans?\\b|humane society|foundation|equine|\\blarge animal\\b|\\bdairy\\b|\\bfarm" },
  // The open data's golf courses are mostly golf shops, indoor simulators and course designers.
  { label: "Golf course", icon: "⛳", osm: ["golf_course"], osmOnly: true, osmWithin: 600, match: { cats: "^golf_course$" },
    exclude: "golfzon|golf almighty|lounge|golf 247|golfuture|dogleg|paramount golf|swing|virtual|indoor|simulator|coach|academy|associates|design|\\b(inc|ltd|corp|llc)\\b|tour\\b|properties|strategies|five iron|play18|ezlinks|malbon|tee box|driving range|mini|putt|resort|t e r f" },
  // The open data files live theatres, museum shows and film companies as cinemas too.
  { label: "Cinema", icon: "🎬", osm: ["cinema"], osmFirst: 300, match: { cats: "^(movie_theater|drive_in_theater)$",
    name: "cinema|cine|movie|film|imax|\\bamc\\b|regal|cinemark|landmark|marcus|harkins|showplace|alamo|screen|picture|drive-?in|silver ?city|galaxy|odeon|famous|icon|theat(re|er)s?\\b" },
    exclude: "headquarters|production|studios?\\b(?! movie)|digital media|films$|company|cineflix|cinemasolve|playhouse|dance|museum|3-?d (shark|dino)|t-rex|sky theat|(?<!movie )grill|talent|corporation|\\b(llc|inc|ltd)\\b|room$|library|business cent|cultural|stage|movie information|famous players|rainbow cinema|festival|society|school|church|dreams|division|office|commission|bureau|\\b(corp|ltee)\\b|academy|archive|co-?op|concepts|film collection|distribut|\\bdist\\b|film (and|&) (tv|music)|filmmaker|^th[eé][aâ]tre\\b(?!.*(cin[eé]|movie|imax))|theat(re|er) (co|group|company)\\b|puppet|summer theat|orientation|history walk|\\bheadqu|movies? (in|under|at) (the|a)\\b|in the parks?|summer movies|outdoor (movie|cinema)|(movie|film) club|film series|cinema in |secret movie|happiness factory|telefilm" },
  // Not company registrations ("Hsh Investments Inc", unless the name says food), offices, clinics, bare addresses.
  { label: "Restaurant", icon: "🍽️", match: { cats: "restaurant$" },
    exclude: "friends of the|restaurant group|hospitality group|^(?!.*(restaurant|resto|caf[eé]|coffee|espresso|pizz|bar\\b|grill|kitchen|cuisine|bistro|diner|eatery|bakery|sushi|ramen|thai|chicken|burger|taco|noodle|tea|deli|food|bbq|pho\\b|curry|donut|bagel|wing|steak|seafood|fish|shawarma|kebab|falafel|dumpling|pasta|trattoria|taqueria|cantina|pubs?\\b|spicy|greens|toast|yummy|tavern|brew|smokehouse|creamery|sandwich|sub\\b|poke|juice|crepe|waffle|pancake|ice cream|gelato|breakfast|brunch|bibimbap|bento|house\\b|rice\\b|barbecue|hot ?pot|chocolate|bread|donair|pie\\b|oyster|kimchi|grind|cook|subs\\b|snack|eat|cheese|bullfrog|chef|dining|cafe)).*\\b(llc|l\\.l\\.c|inc|ltd|corp|corporation|limited|enterprises?|holdings|investments?|development|group)\\b\\.?$|consult|tax services|pardon services|x-ray|ultrasound|imaging|condo|fabrication|marketing|realty|insurance|dental|clinic|^\\d+ [\\w .'-]+ (street|st|avenue|ave|road|rd|boulevard|blvd)\\.?$" },
  { label: "Cafe", icon: "☕", match: [{ cats: "^(cafe|coffee_shop)$" },
    // Chai bars and cafés filed as restaurants, diners or bakeries.
    { cats: "^(diner|indian_restaurant|pakistani_restaurant|restaurant|bakery|breakfast_and_brunch_restaurant|tea_room|ice_cream_shop|bubble_tea_shop|dessert_shop)$", name: "\\bchai (bar|wala|walla|house|shop|point|cafe|caf[ée]|spot|stop|corner|lounge|station|king|(&|and) snac?ks?)\\b|kulhad|chaa?i+wala|\\bcaf[eé]\\b|\\bcoffee\\b|espresso" }],
    exclude: "food services?\\b|tunnel of terror|fight club|^(?!.*(restaurant|resto|caf[eé]|coffee|espresso|pizz|bar\\b|grill|kitchen|cuisine|bistro|diner|eatery|bakery|sushi|ramen|thai|chicken|burger|taco|noodle|tea|deli|food|bbq|pho\\b|curry|donut|bagel|wing|steak|seafood|fish|shawarma|kebab|falafel|dumpling|pasta|trattoria|taqueria|cantina|pubs?\\b|spicy|greens|toast|yummy|tavern|brew|smokehouse|creamery|sandwich|sub\\b|poke|juice|crepe|waffle|pancake|ice cream|gelato|breakfast|brunch|bibimbap|bento|house\\b|rice\\b|barbecue|hot ?pot|chocolate|bread|donair|pie\\b|oyster|kimchi|grind|cook|subs\\b|snack|eat|cheese|bullfrog|chef|dining|cafe)).*\\b(llc|l\\.l\\.c|inc|ltd|corp|corporation|limited|enterprises?|holdings|investments?|development|group)\\b\\.?$|regional office|^office$|services$|fournitures|salon\\b|imports$|smoke|cannabis|weed|vape|hookah|shisha|^(?!.*(coffee|espresso)).*\\b(internet|cyber)|\\bnet ?caf[eé]|^(?!.*(caf[eé]|coffee|espresso|eatery|bake)).*catering|roasters? (supply|wholesale)|vending|equipment|management (llc|inc)" },
  // From Tim Hortons' own store list (All The Places); the open data only if that list is missing.
  { label: "Tim Hortons", icon: "🍩", chains: ["tim-hortons"], listOnly: true, match: { name: "tim hortons" } },
  {
    label: "Indian grocery store", icon: "🥭",
    exclude: "west indian|indian (trail|mound|school|river|head|creek|lake|hills?|wells|valley|land|springs?|rocks|summer|point|orchard)|\\bw indian|caribbean|africa|ethiopia|jamaica|gourmet|restaurant|sweets|tandoor|cuisine|kitchen|grill|curry$|vape|mediterranean|minimarket|\\bmomo\\b|\\bvideo\\b|batter house|deli (&|and) grocery|delivery|\\b(corp|corporation)$",
    match: [
      { cats: "^indian_grocery_store$" },
      { cats: GROCERY_CATS, name: INDIAN_NAMES },
      // Some Indian grocers are filed as restaurants; a grocery-style name gives them away.
      { cats: "^(indian_restaurant|restaurant|pakistani_restaurant|sri_lankan_restaurant)$", name: "\\b(bazaar|grocer(s|y)?|supermarket|sabzi|subzi|sabji|mandi)\\b" },
    ],
  },
  { label: "Supermarket", icon: "🛒", osm: ["supermarket"], chains: ["publix", "safeway", "aldi", "no-frills", "fortinos", "whole-foods", "trader-joes", "loblaw", "albertsons", "iga", "meijer",
    "heb", "sprouts", "save-on-foods", "stop-and-shop", "wegmans", "winn-dixie", "hannaford", "ingles", "shoprite", "giant-eagle", "kroger"], exclude: "food truck|damaged freight|coffee|juice bar|fuel|storage cent|storehouse|frito|beef jerky|pension|pick-?up$|\\bsugar\\b|meatball|factory|packag|lettuce|\\beatery\\b|clothing|foundation|association|impex|poultry|carnicer[ií]a|meat shops?|^(?!.*(market|grocer|food|supermarket|mart\\b|fresh|produce|halal|kosher|fruit|store|[ée]picerie|march[ée]|alimentation|bazaa?r|trading|\\bco\\b)).*\\b(inc|ltd|llc|corp|enterprises)\\b\\.?$|kombucha|\\bnuts$|import export|[ée]pices$|\\boli(ve|ves)\\b|tomate|d[öo]ner|\\bjus\\b|juice|boucherie|butcher|fruits au travail|\\blimited$|^entreprises\\b|capital inc|chop suey|\\bsales$|sandwich|\\bwholesaler?s?\\b|lawyers|\\b(llc|corp|corporation)\\b\\.?$|d[ée]panneur|carry ?out|bodega\\b|mushroom|cheese|honey|chocolat|caviar|waffle|burger|cakes?\\b|bakes\\b|\\bsalt\\b|cereals|bitcoin|\\batm\\b|pet suppl|creative|logos|cook'?s supply|edu group|ham and|munchies|spice shop|brewery|tortilleria|\\bnews\\b|labels?\\b|staffing|vaccin|seqirus|akkodis|episcopal|church|kroger co\\b|^\\d+ [nsew]\\.? |gourmet creations|oils? (&|and) vinegar|vom fass|\\bwines?\\b(?!.*(market|grocer))|mini ?(mart|market)|\\bdeli\\b|convenience|variety|tuck shop|snack|catering|restaurant|sushi|coffee|\\bcaf[eé]\\b|grill|importers?\\b|pharmac|wholesale|distribut|\\bbar\\b|bakery|butcher|liquor", match: { cats: "^(grocery_store|supermarket)$", name: GROCERY_NAME } },
  { label: "Costco", icon: "📦", chains: ["costco"], nearestWithin: 40000 },
  // Home Depot and Menards from their store lists; the open data's hardware_store also files
  // contractors, paint and fastener suppliers, so a name has to say it's a hardware store.
  { label: "Hardware store", icon: "🔨", chains: ["home-depot", "menards"], mergeNear: 150, mergeWords: 2, renamed: { "^lowe'?s\\b": "\\brona\\b" },
    match: [
      { cats: "^(hardware_store|home_improvement_store|building_supply_store|do_it_yourself_store|hardware_home_and_garden_store|lumber_store|shopping)$",
        name: "\\b(hardware|quincaillerie)\\b|\\bhome (center|centre)\\b" },
      // The chains, wherever they're filed ("RONA Calgary (Forest Lawn)" as a kitchen store).
      { cats: "^(hardware_store|home_improvement_store|building_supply_store|do_it_yourself_store|hardware_home_and_garden_store|lumber_store|shopping|department_store|paint_store|kitchen_and_bath_store|retail)$",
        name: "^(the )?home depot\\b|^lowe'?s\\b|\\brona\\b|^canadian tire\\b|\\bhome hardware\\b|\\bace hardware\\b|\\btrue value\\b|^menards\\b|^bmr\\b|^harbor freight\\b|^northern tool\\b|^kent building\\b|^timber mart\\b|^do it best\\b" },
    ],
    exclude: "pro desk|comptoir pro|garden cent|centre de jardinage|kitchen design|home services|regional office|corporate|head office|\\bgas\\+?$|gas bar|furniture hardware|decorative hardware|cabinet|\\bdoors?\\b|fastener|industrial|wholesale|distribut|software|computer|plumbing|hvac|electri|builders hardware|marine hardware|\\bbath\\b|\\bauto\\b|car wash|tire (&|and) auto|tire centre$|tirelink|lock ?(&|and)? ?safe|locksmith|warehouse$|restoration hardware|^rh\\b" },
  // Weekly markets and market halls. farmers_market also files farm stands, fruit stores and
  // vendors inside a market ("Gull Valley Growers"), so the name has to say market.
  { label: "Farmers market", icon: "🧺", mergeNear: 150, mergeWords: 1,
    match: [
      { cats: "^(farmers_market|public_market|market|flea_market)$", name: "farm[a-z']*'? (and \\w+ )?market|march[ée] (public|fermier|des fermiers|jean-talon|atwater)|public market|community market|green city market|crossroads market|\\bmarket hall\\b" },
      { cats: ".", name: "\\bfarmers'? ?markets?\\b|farmer's market|march[ée] fermier" },
    ],
    exclude: "fruit market|meat|poultry|produce|supermarket|food mart|market place$|\\bdeli\\b|best market|kitchen|restaurant|cafe|\\bbar\\b|\\bpizz|burger|taco|insurance|realty|\\bat (the )?.*market|@" },
  { label: "Liquor store (LCBO)", icon: "🍷", chains: ["lcbo", "saq", "total-wine"], match: [{ cats: "^(liquor_store|beer_wine_spirits_store)$" },
      { cats: "^(convenience_store|grocery_store|food_and_beverage_store|specialty_foods_store)$", name: "\\bliquors?\\b|(wine|beer)s? (&|and|n|\\+) (spirits|wines?|beer)" }],
    exclude: "associ[ée]s|make wine|wine ?making|champagne pommery|wine svc|basket$|importat|\\bagence\\b|^(?!.*\\bliquor).*\\b(ltd|inc|corp|llc)\\b\\.?|brand|delivery|liquor corp\\b|partnership|parking|food hall|coffee|joint|brokers|lemonade|agency|importer|winestyr|reserve$" },
  { label: "Gas station", icon: "⛽", chains: ["shell", "chevron", "exxon-mobil", "speedway", "sunoco", "irving", "pioneer", "kroger-fuel", "circle-k", "seven-eleven", "quiktrip"], osm: ["fuel"], match: { cats: "^(gas_station|fueling_station|truck_gas_station)$" }, exclude: "for sale|head office|cardlock|fuel island|fuel site|fueling network|pacific pride|^ryder\\b|trucking|\\bdistribut|^(?!.*\\bgas\\b).*(lave.?auto|car ?wash)|d[ée]panneur|groupe p[ée]trolier|^corporation\\b|esso canada$|\\bauto$|\\b(corp|corporation|inc|ltd|llc|group|company)\\b\\.?$|engineering|warehous|logistics|management|property|airbnb|motorcycle|scooter|engine div|propane|petroleum (corp|marketing)|clean energy|101gas" },
  { label: "EV charging", icon: "🔌", osm: ["charging_station"], osmWithin: 60, chains: ["flo", "circuit-electrique", "electrify-america", "blink", "ionna", "rivian"], match: { cats: "^ev_charging_station$" } },
  { label: "Bank", icon: "🏦", osm: ["bank"], chains: ["chase", "bank-of-america", "wells-fargo", "td", "bmo", "cibc", "scotiabank", "pnc", "us-bank", "rbc"], nameNeeds: "bank|banco|emp(lo|ol)yees|banque|caisse|fcu\\b|\\bcu\\b|\\bbr\\b|jewel|credit|union|savings|trust|federal|financ|desjardins|tangerine|hsbc|rbc|\\btd\\b|bmo|cibc|scotia|chase|wells|citi|pnc|atb|vancity|meridian|servus|first|national|branch|succursale",
    match: { cats: "^(bank|bank_or_credit_union)$" }, exclude: "^effort trust|property management|realty|mortgage (broker|agent)s?\\b|bankrupt|insolven|trustee|primerica|debt (solutions|advisors|consolidation)|^(?!.*(pnc|bank|credit union)).*financial s(vc|ervices)|private (bank|trust)|bank card|bankers\\b|& co\\.?$|credit repair|world markets|administrative|\\bfloor\\b|services aux entreprises|lenders|syndicat|copropri|bureau de change|insta ?ch[eè]ques|cash in 24|repr[ée]sentati|associ[ée]s|acad[ée]mie|f[ée]d[ée]ration|banque du canada|^bank of canada|guichet seulement|\\babm\\b|placement|financement|gestion priv[ée]e|groupe financier|services financiers|\\band co$|wealth|advis|digital factory|video banking|raymond james|securities|holdings|mortgage|financial planner|merchant solutions|\\bcapital\\b|insurance|investment|currency exchange|money mart|western union|moneygram|ria money|remit|payday|cash (store|advance)|brinks|stadium|tower$|bancorp|financial services group|\\batm\\b(?! ?\\))(?!.*branch)|cash at a[bt]m only|corpfinance|\\b(inc|ltd|llc)\\.?$" },
  { label: "Post office", icon: "📮", osm: ["post_office"], osmOnly: true, chains: ["usps-post-office", "canada-post"], match: { cats: "^post_office$" },
    exclude: "shipping$|pick ?up|envoy|顺丰|chit chats|ship(ping)? (&|and)|& print|parcel|ups store|\\bups\\b|fedex|dhl|purolator|collection (point|box)|mail ?box|access point|annex|vehicle maintenance|processing|distribution|souvenir|stationer|\\bold .*post office|former" },
  // Terminals, not stops: the open data's bus stations are mostly single stops.
  { label: "Bus station", icon: "🚌", osm: ["bus_station"], osmOnly: true, match: { cats: "^bus_station$" },
    exclude: "pick-?up|drop-?off|bus stop|\\bstop\\b|\\bat\\b|shuttle|limousine|bus bay|tap royal|-[A-Z ]+ (RD|ST|AVE)\\b" },
  // Rail stations from the agencies' timetables, like the built-in Transit station: the
  // open data has each station several times over (a platform, a concourse, each line).
  { label: "Train station", icon: "🚉", source: "transit", minRadius: 10000 },
  { label: "Police station", icon: "👮", osm: ["police"], osmFirst: 500, match: { cats: "^police_station$", name: "police|sheriff|\\brcmp\\b|\\bgrc\\b|gendarmerie|constable|patrol|public safety|precinct|detachment|poste de quartier|\\bspvm\\b|\\bopp\\b|\\b[a-z]{1,3}pd\\b|\\bpd\\b|division|district (station|police)" },
    exclude: "crime lab|internal affairs|\\blab\\b|jail|detention|complaints?|advisory|central booking|police radio|gang unit|homeland|extension office|housing|brown santa|law firm|athletic league|foundation|accountability|supply|property room|evidence|garage|for council|property clerk|warrants?\\b|economic crime|dog services|special victims|emergency service unit|\\bsquad\\b|^department of public safety$|code enforcement|campus safety|postal inspection|fraternal|lodge|pension|union|association|board\\b|review|commission|arbitration|chaplain|shooting range|academy|training|classroom|records|support\\b|licensing|gun registration|impound|recruit|join|reserve|former|marriage|\\binc\\b|solutions|\\b(fbi|atf|dea)\\b|bureau|drug enforcement|immigration|marshal|customs|court" },
  { label: "Fire station", icon: "🚒", osm: ["fire_station"], osmFirst: 600, match: { cats: "^fire_station$", name: "fire (station|stn|hall|house|dep|rescue|company|co\\b)|firehall|firehouse|station (no\\.? ?|#)?\\d|caserne|pompiers|\\b[fv]d\\b|engine (company|co\\.?|\\d)|ladder \\d" },
    exclude: "logistics|administ|task force|cafe|caf[ée]|restaurant|grill|pub\\b|brewing|protection services|sprinkler|extinguisher|prevention|marshal|equipment|supply|apparel|clubhouse|survive alive|air mask|office$|dispatch|training|academy|administration|inspection|public education|support service|ems division|emergency management|historic|museum|safety\\b(?! station)|narfire|\\binc\\b" },
  {
    label: "Hindu temple", icon: "🛕", osm: ["worship_hindu", "worship_jain"],
    exclude: "church|chapel|yeshiva|synagogue|masjid|mosque|gurdwara|\\bjesus\\b|christ\\b|buddhist",
    match: [
      { cats: "^(hindu|jain)_place_of_worship$" },
      // "Temple" alone isn't enough: many US churches are called Temple.
      { cats: "place_of_worship|religious_organization", name: "mandir|hindu|iskcon|hare krishna|swaminarayan|baps|vedic|devasthanam|venkateswara|balaji|ganesh|shiva|siva|krishna|murugan|durga|sai baba|vishnu|hanuman|\\b(sri|shri)\\b", excludeCats: NOT_CHRISTIAN_ETC + "|sikh" },
      // Some are filed as churches ("ISKCON Calgary", "Shri Baba Balak Nath Temple"); only names no church would carry.
      { cats: "^christian_place_of_worship$", name: "mandir|hindu|iskcon|hare krishna|swaminarayan|\\bbaps\\b|vedic|devasthanam|venkateswara|balaji|murugan|durga|sai baba|hanuman|balak nath|\\b(sri|shri|shree)\\b.*\\btemple\\b" },
    ],
  },
  { label: "Gurdwara", icon: "🪯", osm: ["worship_gurdwara"], match: worship("sikh", "gur(u)?dwara|sikh (temple|society|cent(re|er)|sabha|sangat|association|religious society)|singh sabha|nanaksar|khalsa (darbar|diwan)|dasmesh darbar|guru (nanak|gobind|ravidass?|ram das|har\\w+|teg bahadur|arjan dev)( ji| sahib)? (mission|nishkam|darbar|cent(re|er)|sikh)"),
    exclude: "academy|\\bschool\\b|parade|federation|humanity|seva food|collection|dharma$|missionary|museum$|institute" },
  { label: "Mosque", icon: "🕌", osm: ["worship_mosque"], exclude: "institute of islamic|information cent|^fondation|community foundation|\\bschool\\b|academy|cemetery|funeral|student|\\bmsa\\b|media|relief|charit|aid\\b|hands\\b|social services|council|thrift|restaurant|halal|market",
    match: worship("muslim", "masjid|mosqu[ée]e?\\b|musall?a\\b|\\bjam(i?a|e|ia)\\b.*(islam|muslim|imam)|jamat ?khana|imam ?b(argah|ara)|islamic (cent|society|association|community)|(centre|association|soci[ée]t[ée]) (culturel(le)? |communautaire )?(islami|musulman)|muslim (cent|community|association|society)|hussaini(a|yya)?\\b|ahmadiyya|salat cent") },
  { label: "Church", icon: "⛪", osm: ["worship_church"], mergeNear: 150, mergeWords: 2, exclude: "memorial page|celebrate recovery|jurisdiction|\\bsynod\\b|\\bconference\\b|head ?quarters|\\boffice (of|for)\\b|(national|district|regional) office|synagogue|gurdwara|church (supply|furniture|insurance|growth|planting|planters)|wedding|dance ministry|gift (market|shop)|^connections at|religious education|\\bdiocese\\b|daughters of|wesley foundation|canterbury association|\\bhdfc\\b|youth ministr|young adult ministr|^jeunesse\\b|properties$|holdings$|realty|buddhist|\\bradio\\b|event venue|banquet|parishioners|young adults|youth group|food (pantry|bank)|thrift|\\bmissions\\b|book ?store|day ?care|\\bschool\\b|academy|cemetery|funeral", match: [
    { cats: "(christian|catholic|baptist|anglican|pentecostal|protestant|orthodox|lutheran|presbyterian|methodist)[a-z_]*_place_of_worship$" },
    { cats: "^(religious_organization|place_of_worship)$", name: "\\bchurch\\b(?! (outside|plant))|[ée]glise|iglesia|\\bchapel\\b|\\b(roman )?catholic parish|paroisse|cathedral|cath[ée]drale|basili(ca|que)|kingdom hall" },
  ] },
  { label: "Synagogue", icon: "🕍", osm: ["worship_synagogue"], exclude: "^(?!.*(synagog|congregation|shul)).*hevra kadisha|^the coach$|church|ministr|messianic|sisterhood|brotherhood|^(?!.*(synagog|congregation|temple)).*(\\bschool\\b|academy)|pre-?school|camp\\b|cemetery", match: worship("jewish", "synagog|congregation (beth|b'?nai|shaar|adath|anshe|ohev|am|or|kol)\\b|\\bshul\\b|chabad|\\btemple (beth|b'?nai|emanu|israel|sinai|sholom|shalom)\\b") },
  { label: "Buddhist temple", icon: "☸️", osm: ["worship_buddhist"], match: worship("buddhist", "buddh(ist|a\\b|aram|aja|aman|avan)|\\bzen (cent|temple|group)|^wat \\w|\\bch[uù]a \\w|fo guang|dharma (cent|temple|realm|door)|pagoda|guan ?yin (citta|temple)|kwan ?um|tzu chi|won[- ]buddhism"),
    exclude: "hindu|yoga|foundation|digital resource|academy|\\binc\\.?$|garden$|statue|monument|book|shop|store|institute" },
];

// Two categories with one name show the same places twice, so a list keeps one of each
// (by id, then by name, ignoring case). When a built-in and one you added share a name,
// the built-in stays, since it follows the app's current rules; otherwise the first one does.
const nameKey = (label) => String(label || "").trim().toLowerCase();
function oneOfEach(list) {
  const builtIn = (c) => DEFAULT_CATEGORIES.some((d) => d.id === c.id);
  const out = [];
  for (const c of list) {
    if (out.some((x) => x.id === c.id)) continue;
    const i = out.findIndex((x) => nameKey(x.label) === nameKey(c.label));
    if (i < 0) out.push(c);
    else if (builtIn(c) && !builtIn(out[i])) out[i] = { ...c, enabled: c.enabled || out[i].enabled };
  }
  return out;
}

if (typeof module !== "undefined") module.exports = { CATEGORY_COLORS, DEFAULT_CATEGORIES, CATEGORY_PRESETS, INDIAN_NAMES, regionOf, appliesHere, nameKey, oneOfEach };
