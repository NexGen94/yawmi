#!/bin/bash
# W8 screenshots of every new or changed screen at 390/768/1440, light and dark (outside Git: shots/ is ignored)
# Usage (from the repo root): bash design/mock/tools/review/W8/shots.sh
cd "$(git rev-parse --show-toplevel)"
OUT=design/mock/shots/W8
mkdir -p $OUT
shot() { # name route [extra args]
  local n=$1 r=$2; shift 2
  node design/mock/tools/mockshot.mjs --route "$r" --out "$OUT/$n" --sizes 390,768,1440 --schemes light,dark "$@" 2>&1 | node -e "
let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const a=JSON.parse(s);console.log('$n',a.map(x=>x.width+x.scheme[0]+':ov'+x.horizontalOverflowPx+'/ct'+x.contrastFailures).join(' '))}catch(e){console.log('$n FAILED',s.slice(0,200))}})"
}
shot calendar-month "calendar?view=month"
shot calendar-week "calendar?view=week"
shot calendar-agenda "calendar?view=agenda"
shot habits-list habits
shot habits-first habits/first
shot habits-new habits/new
shot habit-year habits/english-min --full
shot home home
shot review-week review
shot day day
shot focus-breathe focus
node design/mock/tools/mockshot.mjs --route home --out "$OUT/shortcuts-dialog" --sizes 768,1440 --schemes light,dark --click "[aria-keyshortcuts='?']" 2>&1 | grep -cE "horizontalOverflowPx\": 0" | sed "s/^/shortcuts-dialog zero-overflow shots: /"
shot rest-dialog habits --click "button:has-text('يوم راحة')"
