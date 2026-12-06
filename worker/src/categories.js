// Hazard categories (docs/HAZARD_COVERAGE.md §2): presentation grouping only. The official event name and the severity are
// never changed; the category only selects our icon, headline and safety line on the HMI. Unknown events -> "other".
export const CATEGORIES = ['wildfire', 'smoke', 'air_quality', 'flood', 'flash_flood', 'tornado', 'tropical', 'winter', 'wind', 'heat',
  'thunderstorm', 'visibility', 'tsunami', 'earthquake', 'volcano', 'landslide', 'evacuation', 'shelter', 'civil', 'hazmat', 'marine', 'info', 'other'];

const KIND_CATEGORY = { fire: 'wildfire', fire_perimeter: 'wildfire', fire_report: 'wildfire', smoke: 'smoke', aqi: 'air_quality' };

// Exact official names (lower case) that keywords would get wrong or that need a fixed answer.
const EXACT = {
  'storm warning': 'marine', 'storm watch': 'marine', 'hurricane force wind warning': 'marine', 'hurricane force wind watch': 'marine',
  'special marine warning': 'marine', 'brisk wind advisory': 'marine', 'low water advisory': 'marine',
  'storm surge warning': 'flood', 'storm surge watch': 'flood', 'hydrologic outlook': 'flood',
  'extreme wind warning': 'wind', 'lake wind advisory': 'wind', 'extreme fire danger': 'wildfire', 'fire warning': 'wildfire',
  'evacuation immediate': 'evacuation', 'shelter in place warning': 'shelter', 'earthquake warning': 'earthquake',
  'severe weather statement': 'other', 'special weather statement': 'other', 'hazardous weather outlook': 'other',
  'short term forecast': 'other', 'weather advisory': 'other', 'test': 'info', 'administrative message': 'info',
  'blowing snow advisory': 'visibility', 'freezing fog advisory': 'visibility', 'freezing spray advisory': 'marine',
  'air stagnation advisory': 'air_quality',
};

// Ordered keyword rules for names not listed above (first match wins).
const RULES = [
  [/tsunami/, 'tsunami'], [/tornado/, 'tornado'], [/flash flood/, 'flash_flood'], [/evacuat/, 'evacuation'], [/shelter in place/, 'shelter'],
  [/hazardous materials|nuclear|radiolog/, 'hazmat'], [/civil (danger|emergency)|local area emergency/, 'civil'], [/earthquake/, 'earthquake'],
  [/volcan|ashfall/, 'volcano'], [/avalanche|landslide|debris flow/, 'landslide'],
  [/gale|small craft|hazardous seas|freezing spray|marine|high surf|beach|rip current/, 'marine'],
  [/hurricane|tropical|typhoon/, 'tropical'], [/red flag|fire weather|wildfire|forest fire/, 'wildfire'], [/smoke/, 'smoke'],
  [/air quality/, 'air_quality'], [/flood|rainfall/, 'flood'], [/heat/, 'heat'], [/thunderstorm/, 'thunderstorm'],
  [/fog|dust/, 'visibility'],
  [/winter|blizzard|snow|ice storm|freezing|frost|freeze|cold|wind chill|arctic outflow/, 'winter'], [/wind/, 'wind'],
  [/child abduction|law enforcement|911|blue alert|amber/, 'info'],
];

export function categorise(kind, event) {
  if (KIND_CATEGORY[kind]) return KIND_CATEGORY[kind];
  const e = String(event ?? '').trim().toLowerCase();
  if (!e) return 'other';
  if (EXACT[e]) return EXACT[e];
  for (const [re, c] of RULES) if (re.test(e)) return c;
  return 'other';
}
