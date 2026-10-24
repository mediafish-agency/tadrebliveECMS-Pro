// PreToolUse hook on ads_update_entity: the media buyer may only pause an ad, or set the campaign's lifetime budget up to
// the ceiling. Anything else (DELETED, targeting, other accounts or campaigns, a higher budget) is blocked (exit 2).
const ACCOUNT = '1321600021826195';
const CAMPAIGN = '120250303493740430';
const CEILING = 4_000_000; // piastres = 40,000 EGP; the owner changes it here

const deny = (why) => {
  process.stderr.write(`Blocked by /root/ecms-media-buyer/guard.mjs: ${why}`);
  process.exit(2);
};
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const input = JSON.parse(raw).tool_input ?? {};
let fields = input.fields;
if (typeof fields === 'string') {
  try { fields = JSON.parse(fields); } catch { fields = null; }
}
if (String(input.ad_account_id) !== ACCOUNT) deny(`only ad account ${ACCOUNT}`);
if (!fields || typeof fields !== 'object' || Array.isArray(fields)) deny('fields must be a JSON object');
const keys = Object.keys(fields);
if (keys.length === 1 && keys[0] === 'status' && fields.status === 'PAUSED' && input.entity_type === 'ad') process.exit(0);
if (keys.length === 1 && keys[0] === 'lifetime_budget' && input.entity_type === 'campaign' && String(input.entity_id) === CAMPAIGN) {
  const v = Number(fields.lifetime_budget);
  if (Number.isInteger(v) && v > 0 && v <= CEILING) process.exit(0);
  deny(`lifetime_budget must be an integer number of piastres ≤ ${CEILING} (40,000 EGP); ask the owner to raise the ceiling`);
}
deny('only {"status":"PAUSED"} on an ad (never the ad set or campaign), or {"lifetime_budget": n} on campaign ' + CAMPAIGN);
