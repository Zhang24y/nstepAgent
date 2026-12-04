#!/bin/zsh
# Stop the walkthrough's server and scripted model, then erase its throwaway home. Only the two
# processes this tool started are stopped, and only a directory this tool created is erased: the
# product's own server and data, and a dsh in daily use, are left alone.
#   nstep-reset.sh          # after nstep-up.sh
#   nstep-reset.sh --real   # after nstep-up.sh --real
REAL=
[ "$1" = "--real" ] && REAL=1
W=${NSTEP_WALK_HOME:-${TMPDIR:-/tmp}/nstep-walk}
if [ -n "$REAL" ]; then W=$W-real; fi
for name in server mock; do
  if [ -f "$W/$name.pid" ]; then kill "$(cat "$W/$name.pid")" 2>/dev/null; rm -f "$W/$name.pid"; fi
done
perl -e 'select(undef,undef,undef,1.2)'
# Only a directory this tool created is erased: nstep-up.sh leaves its mark in it.
if [ -f "$W/.nstep-walk" ]; then rm -rf "$W"; echo "walkthrough reset: $W"
elif [ -e "$W" ]; then echo "walkthrough reset: $W was not created by nstep-up.sh; left alone"; exit 1
else echo "walkthrough reset: nothing to erase"; fi
