// PreToolUse hook on the media buyer's shell and Meta write tools. The owner lets it act without approval («ok but i
// make changes as media buyer don't wait my approveal»), inside these hard limits; anything else is blocked (exit 2):
//  - Bash: only `/usr/local/sbin/ecms-meta-funnel`, alone (this is the production server);
//  - ads_update_entity: pause an ad or ad set (never the campaign), or set the campaign's lifetime budget ≤ CEILING;
//  - ads_activate_entity: publish/activate inside account ACCOUNT; a campaign only if it is CAMPAIGN;
//  - ads_create_ad_set: only under CAMPAIGN, no budget of its own (the campaign's budget is shared), Egypt only;
//  - ads_create_ad: only with one of the approved creatives (their copy passed the claims check);
//  - ads_create_custom_audience: website, engagement or lookalike audiences only (no uploaded customer lists).
const ACCOUNT = '1321600021826195';
const CAMPAIGN = '120250303493740430';
const CEILING = 4_000_000; // piastres = 40,000 EGP; the owner changes it here
const CREATIVES = new Set([
  '1375315437762878', '2511218266030419', '1540223721245340', '2004330623567068', '1405892604959008', '1868640254318719',
  '1383900743819401', '2292700064861476', '1100261912981705', '1720578329523475', '1669415361449187', '1809884720279008',
  '1086837601016621', '1104942612265214', '1654300006058463', '1148047384823530', '1623624039552392', '1584537429653137',
  '2195723921006148', '1098330409854895', '3130146920524124', '1781655829738597', '1644915440710311', '3593977460778124',
  // books (2026-10-29): books-v15_1x1_v1 video, books-img_4x5_v1 image → /p/books
  '1003555596125157', '4423509487866138',
  // accounting (2026-10-29): accounting-v15_1x1_v1 video, accounting-img_4x5_v1 image → /p/accounting
  '1625378632395875', '1882279546457549',
  // start (2026-10-29): start-v15_1x1_v1 video, start-img_4x5_v1 image → /features/dashboard
  '1780026149956674', '2586145728522618',
  // camera (2026-10-29, after the reception screen's phone fix): camera-v15_1x1_v1 video, camera-img_4x5_v1 image → /features/reception
  '1687995179609598', '1879631439688247',
]);

const deny = (why) => {
  process.stderr.write(`Blocked by /root/ecms-media-buyer/guard.mjs: ${why}`);
  process.exit(2);
};
const allow = () => process.exit(0);
const json = (v) => {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return undefined; }
};

let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const { tool_name: tool = '', tool_input: input = {} } = JSON.parse(raw);
if (tool === 'Bash') {
  if (String(input.command ?? '').trim() === '/usr/local/sbin/ecms-meta-funnel') allow();
  deny('the only shell command is /usr/local/sbin/ecms-meta-funnel, alone; use the Read / Edit / Write tools for files');
}
const name = tool.replace(/^mcp__claude_ai_meta__/, '');
if (String(input.ad_account_id) !== ACCOUNT) deny(`only ad account ${ACCOUNT}`);

if (name === 'ads_update_entity') {
  const fields = json(input.fields);
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) deny('fields must be a JSON object');
  const keys = Object.keys(fields);
  if (keys.length === 1 && keys[0] === 'status' && fields.status === 'PAUSED' && ['ad', 'ad_set'].includes(input.entity_type)) allow();
  if (keys.length === 1 && keys[0] === 'lifetime_budget' && input.entity_type === 'campaign' && String(input.entity_id) === CAMPAIGN) {
    const v = Number(fields.lifetime_budget);
    if (Number.isInteger(v) && v > 0 && v <= CEILING) allow();
    deny(`lifetime_budget must be an integer number of piastres ≤ ${CEILING} (40,000 EGP); only the owner raises the ceiling`);
  }
  deny(`only {"status":"PAUSED"} on an ad or ad set, or {"lifetime_budget": n} on campaign ${CAMPAIGN}`);
}

if (name === 'ads_activate_entity') {
  if (input.entity_type === 'campaign' && String(input.entity_id) !== CAMPAIGN) deny(`the only campaign it may publish is ${CAMPAIGN}`);
  if (!['campaign', 'ad_set', 'ad'].includes(input.entity_type)) deny('entity_type must be campaign, ad_set or ad');
  allow();
}

if (name === 'ads_create_ad_set') {
  if (String(input.campaign_id) !== CAMPAIGN) deny(`new ad sets only under campaign ${CAMPAIGN}`);
  for (const k of ['daily_budget', 'lifetime_budget', 'daily_min_spend_target', 'lifetime_min_spend_target', 'campaign_spec']) {
    if (input[k] !== undefined && input[k] !== null) deny(`no ${k}: the ad set shares the campaign's budget`);
  }
  const targeting = json(input.targeting);
  const geo = targeting?.geo_locations;
  if (!geo || JSON.stringify(geo.countries) !== '["EG"]' || Object.keys(geo).some((k) => !['countries', 'location_types'].includes(k))) {
    deny('targeting.geo_locations must be exactly {"countries":["EG"]} (optionally location_types)');
  }
  allow();
}

if (name === 'ads_create_ad') {
  const creative = json(input.creative);
  const keys = creative && typeof creative === 'object' ? Object.keys(creative) : [];
  if (keys.length === 1 && keys[0] === 'creative_id' && CREATIVES.has(String(creative.creative_id))) allow();
  deny('new ads must use exactly {"creative_id": <one of the approved creatives>}; new copy goes through the owner');
}

if (name === 'ads_create_custom_audience') {
  if (['WEBSITE', 'ENGAGEMENT', 'LOOKALIKE'].includes(input.subtype)) allow();
  deny('only WEBSITE, ENGAGEMENT or LOOKALIKE audiences');
}

deny(`${tool} is not one of the guarded tools this hook allows`);
