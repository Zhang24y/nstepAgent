#!/bin/zsh
# Stop the walkthrough's processes, then erase its throwaway home: the server and scripted model of
# nstep-up.sh, the desktop shell and scripted model of nstep-up-desktop.sh, or the server of
# nstep-up.sh --real. Only the processes this tool started are stopped, and only a directory this tool
# created is erased: the product's own server and data, and a dsh in daily use, are left alone.
#   nstep-reset.sh            # after nstep-up.sh
#   nstep-reset.sh --real     # after nstep-up.sh --real
#   nstep-reset.sh --desktop  # after nstep-up-desktop.sh
REAL=
DESKTOP=
[ "$1" = "--real" ] && REAL=1
[ "$1" = "--desktop" ] && DESKTOP=1
W=${NSTEP_WALK_HOME:-${TMPDIR:-/tmp}/nstep-walk}
PORT=${NSTEP_WALK_PORT:-3099}
MOCK_PORT=${NSTEP_WALK_MOCK_PORT:-8055}
if [ -n "$REAL" ]; then W=$W-real; PORT=${NSTEP_REAL_PORT:-3098}; fi
if [ -n "$DESKTOP" ]; then W=$W-desktop; MOCK_PORT=${NSTEP_WALK_MOCK_PORT:-8155}; fi
# A number in a pid file is acted on only while the command line of the process that carries it still says
# the process is this run's: a number left behind by a run that crashed, or reused by the system since, names
# something else and is left alone. Every mark must be on that command line.
stop() {
  [ -f "$W/$1" ] || return 0
  local pid=$(cat "$W/$1") line
  rm -f "$W/$1"
  line=$(ps -p "$pid" -o command= 2>/dev/null) || return 0
  shift
  for mark in "$@"; do print -r -- "$line" | grep -qF -- "$mark" || return 0; done
  kill "$pid" 2>/dev/null
}
stop server.pid "apps/cli/src/bin.ts" "--port $PORT"
stop mock.pid "mock-llm.mjs $MOCK_PORT"
stop shell.pid "--user-data-dir=$W/user-data"
perl -e 'select(undef,undef,undef,1.2)'
# What is left of a shell that did not end on the term signal is named by the browser data of this run alone.
if pgrep -f -- "--user-data-dir=$W/user-data" >/dev/null 2>&1; then pkill -KILL -f -- "--user-data-dir=$W/user-data"; fi
# The watcher of a desktop shell is started by the shell itself and ends with it; one that is still there is stopped.
pkill -f -- "$W/desktop-watch watch" 2>/dev/null
# Only a directory this tool created is erased: the up scripts leave their mark in it.
if [ -f "$W/.nstep-walk" ]; then rm -rf "$W"; echo "walkthrough reset: $W"
elif [ -e "$W" ]; then echo "walkthrough reset: $W was not created by this tool; left alone"; exit 1
else echo "walkthrough reset: nothing to erase"; fi
