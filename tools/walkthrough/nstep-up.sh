#!/bin/zsh
# Boot the learning product for the walkthrough: its `nstep` profile in a throwaway home. Nothing here
# reads or writes ~/.dsh, ~/.nstep-agent, or the port of a dsh in daily use.
#   nstep-up.sh            # the scripted local model in place of the real one, on port 3099
#   nstep-up.sh --real     # the product as shipped, on the local model gateway, on port 3098; costs model calls
# Both log to $W/server.log and print the server's lines with the token masked. Then:
#   node nstep-walk.mjs shots && node nstep-contrast.mjs shots      # after nstep-up.sh
#   node nstep-scenario.mjs scenarios/piano-sight-reading.json scenario-shots   # after nstep-up.sh --real
# Environment: NSTEP_WALK_HOME (throwaway directory), NSTEP_WALK_PORT (3099), NSTEP_WALK_MOCK_PORT
# (8055), NSTEP_REAL_PORT (3098), DSH_ROOT (the project root; default ../.. above this directory).
REAL=
[ "$1" = "--real" ] && REAL=1
W=${NSTEP_WALK_HOME:-${TMPDIR:-/tmp}/nstep-walk}
HERE=${0:A:h}
DSH=${DSH_ROOT:-$HERE/../..}
PORT=${NSTEP_WALK_PORT:-3099}
MOCK_PORT=${NSTEP_WALK_MOCK_PORT:-8055}
if [ -n "$REAL" ]; then W=$W-real; PORT=${NSTEP_REAL_PORT:-3098}; fi
if [ -z "$REAL" ]; then
  for port in $PORT $MOCK_PORT; do
    lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1 && { echo "nstep-up.sh: port $port is taken; nothing was started"; exit 1 }
  done
fi
# Node 24 through fnm where it is installed.
export PATH="$HOME/.local/bin:$PATH"
command -v fnm >/dev/null 2>&1 && { eval "$(fnm env)" >/dev/null 2>&1; cd "$DSH" && fnm use >/dev/null 2>&1; }
mkdir -p "$W/home/profiles/nstep" "$W/agents" "$W/requests"
echo "created by tools/walkthrough/nstep-up.sh on $(date '+%Y-%m-%d %H:%M')" > "$W/.nstep-walk"
# What the learner changes in Settings lives in the profile's own patch layer: here, the scripted
# model as the default. An overlay passed with --patch must not set it, because the configuration
# editor refuses an entry that a command-line overlay overrides.
overlay=()
mock_key=()
if [ -z "$REAL" ]; then
  cat > "$W/home/profiles/nstep/cordis.patch.yml" <<'YAML'
- id: agent-default-model
  config:
    provider: nstep-mock
    model: nstep-mock-model
YAML
  NSTEP_MOCK_FULL=1 NSTEP_MOCK_DUMP="$W/requests" node "$HERE/mock-llm.mjs" "$MOCK_PORT" > "$W/mock.log" 2>&1 &
  echo $! > "$W/mock.pid"
  # The overlay names the scripted model's address, so it is written for the port of this run.
  sed "s#127.0.0.1:8055/v1#127.0.0.1:$MOCK_PORT/v1#" "$HERE/mock-llm.patch.yml" > "$W/mock-llm.patch.yml"
  overlay=(--patch "$W/mock-llm.patch.yml")
  # The scripted route names a credential like a real one; its key is this fixed value.
  mock_key=(NSTEP_MOCK_API_KEY=mock-key)
fi
cd "$DSH" || exit 1
env $mock_key DSH_HOME="$W/home" DSH_AGENTS_HOME="$W/agents" \
  node --heapsnapshot-near-heap-limit=1 --report-on-fatalerror --import tsx/esm apps/cli/src/bin.ts \
  nstep $overlay --no-open --port "$PORT" > "$W/server.log" 2>&1 &
echo $! > "$W/server.pid"
for i in $(seq 1 80); do
  grep -qiE "dsh web: |did not activate|Error:" "$W/server.log" 2>/dev/null && break
  perl -e 'select(undef,undef,undef,0.5)'
done
sed -E 's/(token=)[^ &]+/\1<TOKEN>/' "$W/server.log" | cut -c1-240 | head -12
