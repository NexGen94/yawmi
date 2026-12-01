#!/bin/bash
# W8: every gate on the built mock (design/mock/dist/mock.html), one after another, results in design/mock/shots/W8/.
# Usage (repo root): npm --prefix design/mock/app run build && bash design/mock/tools/review/W8/run-gates.sh
cd "$(git rev-parse --show-toplevel)"
S=design/mock/shots/W8
T=design/mock/tools
mkdir -p $S
echo "== mockcheck --all";   node $T/mockcheck.mjs --all --concurrency 2 --json $S/mockcheck.json > $S/mockcheck.log 2>&1; tail -1 $S/mockcheck.log
echo "== mocksweep (all routes, sizes, schemes, states)"
rm -rf $S/sweep; mkdir -p $S/sweep
node $T/mocksweep.mjs --out $S/sweep --sizes 390,768,1440 --schemes dark,light --states empty,loading,error,offline --state-sizes 390,1440 --state-schemes light --concurrency 4 > $S/sweep.log 2>&1; tail -1 $S/sweep.log
echo "== axe over every route x 390/1440 x dark/light"
(cd $T && node review/a11y/axe-sweep.mjs > ../shots/W8/axe-sweep.log 2>&1); cp design/mock/shots/review-a11y/axe-routes.json $S/axe-routes.json
(cd $T/review/a11y && node summarize.mjs ../../../shots/W8/axe-routes.json 2>&1 | head -4)
echo "== axe on dialogs and states";  node $T/review/W8/axe-states.mjs > $S/axe-states-results.txt 2>&1; tail -1 $S/axe-states-results.txt
echo "== behaviour";   node $T/review/W8/behave.mjs > $S/behave-results.txt 2>&1; echo "PASS $(grep -c '^PASS' $S/behave-results.txt) FAIL $(grep -c '^FAIL' $S/behave-results.txt)"
echo "== depersonalization scan"; node $T/review/W8/scan.mjs > $S/scan-results.txt 2>&1; head -1 $S/scan-results.txt
echo "== Hijri coverage";   node $T/review/W8/hijri-scan.mjs > $S/hijri-scan-results.txt 2>&1; head -2 $S/hijri-scan-results.txt | cut -c1-200
echo "== screenshots";   bash $T/review/W8/shots.sh > $S/shots-log.txt 2>&1; node $T/review/W8/evidence-shots.mjs
echo "== done"
