#!/usr/bin/env bash
# Build a self-contained production release into .deploy/ (run locally on linux-x64).
# Never build on the 1 GB VPS. Output: .deploy/{api,web,ops,VERSION}
#   api/  the API (dist/main.js) and ecms-site, the public-site renderer (dist/site/main.js), with their node_modules
#   web/  the SPA build, including the site bundles ecms-site links (site.css, site.js: unhashed, docs/CONTRACTS.md; site.js
#         and site-tags.js also as site-<sha8>.js, site-tags-<sha8>.js: scripts/site-bundles.mjs)
#   ops/  site-check.mjs, the ecms-site health check scripts/deploy.sh runs on the VPS
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH

npm run build:shared
rm -rf apps/api/dist && npm run build:api
# the API build emits ecms-site too (tsconfig.build.json covers src/site); build it on its own if that ever changes
[[ -f apps/api/dist/site/main.js ]] || npm run build:site
[[ -f apps/api/dist/site/main.js ]] || { echo "no apps/api/dist/site/main.js: ecms-site did not build"; exit 1; }
(cd apps/web && node ../../scripts/sync-taiga-icons.mjs && node ../../scripts/sync-learning-assets.mjs && npx ng build --configuration production)
for f in index.html site.css site.js center.css; do
  [[ -f apps/web/dist/web/browser/$f ]] || { echo "no apps/web/dist/web/browser/$f: the web build is incomplete"; exit 1; }
done
# site-tags.js (Phase 7: the consent-gated vendor tags ecms-site links on the marketing pages), once the source has it
[[ ! -f apps/web/src/site/site-tags.js || -f apps/web/dist/web/browser/site-tags.js ]] ||
  { echo "no apps/web/dist/web/browser/site-tags.js: the web build is incomplete"; exit 1; }

rm -rf .deploy && mkdir -p .deploy/api/vendor .deploy/web .deploy/ops
npm pack -w @ecms/shared --pack-destination .deploy/api/vendor >/dev/null
mv .deploy/api/vendor/*.tgz .deploy/api/vendor/ecms-shared.tgz
node -e '
  const fs = require("fs");
  const api = JSON.parse(fs.readFileSync("apps/api/package.json", "utf8"));
  const deps = { ...api.dependencies, "@ecms/shared": "file:./vendor/ecms-shared.tgz" };
  fs.writeFileSync(".deploy/api/package.json", JSON.stringify({ name: "ecms-api", version: "0.1.0+" + require("child_process").execSync("git rev-parse --short HEAD").toString().trim(), private: true, type: "module", dependencies: deps }, null, 2));
'
cp -r apps/api/dist apps/api/drizzle .deploy/api/
(cd .deploy/api && npm install --omit=dev --no-audit --no-fund --ignore-scripts --loglevel=error)
cp -r apps/web/dist/web/browser/. .deploy/web/
# site.js / site-tags.js also under their content's address (site-<sha8>.js): what ecms-site links, so a URL never names
# other bytes than its SRI's — deploy.sh copies the live release's into the next one before the switch (Phase 7)
node scripts/site-bundles.mjs .deploy/web
for f in site.js site-tags.js; do
  [[ ! -f .deploy/web/$f ]] || compgen -G ".deploy/web/${f%.js}-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f].js" >/dev/null ||
    { echo "no content-addressed copy of $f in .deploy/web (scripts/site-bundles.mjs)"; exit 1; }
done
cp deploy/site-check.mjs .deploy/ops/
# VERSION: the commit, then the release markers (capabilities later tooling checks before it relies on them; a marker
# is never dropped, every later release keeps it):
#   grep -Eq '^markers=(.* )?admin-base-capable( |$)' /srv/ecms/current/VERSION
#   admin-base-capable  the web app runs under /admin as well as at the root (docs/SAAS-DESIGN.md §1.3): Caddy's 308s
#                       to /admin need it live, and no rollback may go below it while they are on (docs/OPS.md)
#   center-sites        ecms-site renders the centers' websites (the center renderer, site-kit/blocks/center: Phase 3
#                       S2): Caddy's center_site state needs it live (deploy-caddy.sh's pre-flight), and no rollback may
#                       go below it while that state is on (docs/OPS.md §4.7, §5). Stamped when the build has it.
#   console-host        the API can serve the console on its own host (CONSOLE_HOST, Phase 7): Caddy's console block
#                       (platform_console) and the marketing state need it live (deploy-caddy.sh's pre-flight), and no
#                       rollback may go below it while they are on (docs/OPS.md §4.8, §5). Stamped when the build has it.
# (ecms-site needs no marker: scripts/deploy.sh checks the release for dist/site/main.js itself.)
MARKERS=(admin-base-capable)
compgen -G 'apps/api/dist/site-kit/blocks/center/*.js' >/dev/null && MARKERS+=(center-sites)
grep -qs 'CONSOLE_HOST' apps/api/dist/core/tenancy/console-host.js && MARKERS+=(console-host)
{ git rev-parse --short HEAD; echo "markers=${MARKERS[*]}"; } > .deploy/VERSION
du -sh .deploy/api .deploy/web
