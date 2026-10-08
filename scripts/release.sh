#!/usr/bin/env bash
# Build a self-contained production release into .deploy/ (run locally on linux-x64).
# Never build on the 1 GB VPS. Output: .deploy/{api,web,VERSION}
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); cd "$ROOT"
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH

npm run build:shared
rm -rf apps/api/dist && npm run build:api
(cd apps/web && node ../../scripts/sync-taiga-icons.mjs && npx ng build --configuration production)

rm -rf .deploy && mkdir -p .deploy/api/vendor .deploy/web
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
# VERSION: the commit, then the release markers (capabilities later tooling checks before it relies on them; a marker
# is never dropped, every later release keeps it):
#   grep -Eq '^markers=(.* )?admin-base-capable( |$)' /srv/ecms/current/VERSION
#   admin-base-capable  the web app runs under /admin as well as at the root (docs/SAAS-DESIGN.md §1.3): Caddy's 308s
#                       to /admin need it live, and no rollback may go below it while they are on (docs/OPS.md)
MARKERS=(admin-base-capable)
{ git rev-parse --short HEAD; echo "markers=${MARKERS[*]}"; } > .deploy/VERSION
du -sh .deploy/api .deploy/web
