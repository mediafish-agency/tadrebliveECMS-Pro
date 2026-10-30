#!/bin/bash
# One short Claude run a day, after the SEO check: reads the reports, writes plan-<day>.md (scripts/seo/review/CLAUDE.md).
set -u
DIR=/var/lib/ecms/seo-daily
DAY=$(TZ=Africa/Cairo date +%F)
cd /root/ecms-seo-review || exit 1
[ -f "$DIR/$DAY.md" ] || { echo "no SEO report for $DAY"; exit 1; }
JSON=$(ls -t "$DIR"/20*.json | head -8 | tr '\n' ' ')
LAST=$(ls -t "$DIR"/plan-*.md 2>/dev/null | grep -v "plan-$DAY.md" | head -1)
/root/.local/bin/claude -p "Today is $DAY. Follow CLAUDE.md. Today's report: $DIR/$DAY.md. JSON reports, newest first: $JSON. Last plan: ${LAST:-none}. Write $DIR/plan-$DAY.md." \
  --model sonnet --permission-mode dontAsk --tools Read,Write --strict-mcp-config \
  --allowedTools 'Read(//root/ecms-seo-review/**)' 'Read(//var/lib/ecms/seo-daily/**)' 'Edit(//var/lib/ecms/seo-daily/plan-*.md)'
[ -s "$DIR/plan-$DAY.md" ] || { echo "no plan written for $DAY"; exit 1; }
