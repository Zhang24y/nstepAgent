#!/bin/zsh
# Start the learning product inside a second desktop shell for the walkthrough: a throwaway home, the
# scripted local model in place of the real one, and the shell's own debugging ports. Nothing of that shell
# reaches a desktop that has one open. In its own process, from before the product's entry loads,
# desktop-shell.cjs keeps every window it creates out of sight, answers its dialogs in its log, and ends the
# shell with a line in its log where there would be an error box. From outside it, desktop-watch.swift has the
# shell killed the moment one of its windows comes onto a display. Nothing here reads or writes ~/.dsh,
# ~/.nstep-agent, or the browser data of another shell. It needs the development shell that `pnpm run
# dev:desktop` leaves behind, and the build the walkthrough walks (Mac only, with the command-line tools that
# compile Swift).
#   nstep-up-desktop.sh
# Then, with the NSTEP_WALK_HOME this was started with (the walkthrough reads the shell's ports from what this
# wrote down; NSTEP_WALK_ATTACH and NSTEP_WALK_MAIN are needed only when they are not in the environment):
#   node nstep-walk.mjs shots
# Environment: NSTEP_WALK_HOME (throwaway directory, used with `-desktop` appended), NSTEP_WALK_MOCK_PORT
# (8155), NSTEP_DESKTOP_DEBUG_PORT (9322: the shell's renderer debugging port; its main process's inspector
# is seven above, its Host's eight).
W=${NSTEP_WALK_HOME:-${TMPDIR:-/tmp}/nstep-walk}-desktop
HERE=${0:A:h}
DSH=${DSH_ROOT:-$HERE/../..}
MOCK_PORT=${NSTEP_WALK_MOCK_PORT:-8155}
DEBUG_PORT=${NSTEP_DESKTOP_DEBUG_PORT:-9322}
APP=$DSH/apps/desktop
ELECTRON="$APP/.desktop-build/development/nstepAgent Dev.app/Contents/MacOS/Electron"
TARGET=mac-$([ "$(uname -m)" = arm64 ] && echo arm64 || echo x64)
[ "$(uname -s)" = Darwin ] || { echo "nstep-up-desktop.sh: the desktop shell here is Mac only"; exit 1 }
[ -x "$ELECTRON" ] || { echo "nstep-up-desktop.sh: no development shell at $ELECTRON; run pnpm run dev:desktop once"; exit 1 }
command -v swiftc >/dev/null 2>&1 || { echo "nstep-up-desktop.sh: no swiftc on the path, so the shell could not be watched from outside; nothing was started"; exit 1 }
for port in $DEBUG_PORT $((DEBUG_PORT + 7)) $((DEBUG_PORT + 8)) $MOCK_PORT; do
  lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1 && { echo "nstep-up-desktop.sh: port $port is taken; nothing was started"; exit 1 }
done
# Certain before the product is started: this development shell runs the file given as `--require` before it
# loads an app. Without that file a shell would put its window on a display, so nothing is started then. The
# file is given no throwaway home here, so what it does is stop the shell, and say why. (It is given by its
# absolute path: Electron looks a bare one up among packages, and a file it cannot find is an error box.)
answer=$("$ELECTRON" --require "$HERE/desktop-shell.cjs" --abi 2>&1)
if [ "$?" != 1 ] || ! print -r -- "$answer" | grep -qF "it was given to a desktop shell that was not started"; then
  echo "nstep-up-desktop.sh: this development shell does not run desktop-shell.cjs before an app, so its window could not be kept out of sight; nothing was started"
  exit 1
fi
# Only a directory this tool created is replaced: nstep-up-desktop.sh leaves its mark in it.
[ -f "$W/.nstep-walk" ] && rm -rf "$W"
if [ -e "$W" ]; then echo "nstep-up-desktop.sh: $W exists and was not created by this tool; left alone"; exit 1; fi
# Node 24 through fnm where it is installed: the scripted model and the shell find the node the development
# launcher gives them.
export PATH="$HOME/.local/bin:$PATH"
command -v fnm >/dev/null 2>&1 && { eval "$(fnm env)" >/dev/null 2>&1; cd "$DSH" && fnm use >/dev/null 2>&1; }
command -v node >/dev/null 2>&1 || { echo "nstep-up-desktop.sh: no node on the path; nothing was started"; exit 1 }
# Stops what this run started and nothing else: the number in a pid file is acted on while the command line
# of the process that carries it still says it is this run's.
stop() {
  if [ -f "$W/shell.pid" ]; then
    pid=$(cat "$W/shell.pid"); rm -f "$W/shell.pid"
    ps -p "$pid" -o command= 2>/dev/null | grep -qF -- "--user-data-dir=$W/user-data" && kill -KILL "$pid" 2>/dev/null
  fi
  if [ -f "$W/mock.pid" ]; then
    pid=$(cat "$W/mock.pid"); rm -f "$W/mock.pid"
    ps -p "$pid" -o command= 2>/dev/null | grep -qF -- "mock-llm.mjs" && kill "$pid" 2>/dev/null
  fi
}
mkdir -p "$W/home/profiles/desktop" "$W/agents" "$W/requests" "$W/user-data"
echo "created by tools/walkthrough/nstep-up-desktop.sh on $(date '+%Y-%m-%d %H:%M')" > "$W/.nstep-walk"
# Compiled before anything is started: it is what holds if nothing in the shell does.
if ! swiftc "$HERE/desktop-watch.swift" -o "$W/desktop-watch" 2> "$W/watch-build.log"; then
  rm -rf "$W"
  echo "nstep-up-desktop.sh: desktop-watch.swift did not compile; nothing was started"
  exit 1
fi
# The desktop shell composes its own profile under profiles/desktop, and its patch layer names the scripted
# model as the product's default. The provider is the walkthrough overlay, on this run's own port.
{ grep -v '^#' "$HERE/mock-llm.patch.yml" | sed "s#127.0.0.1:8055/v1#127.0.0.1:$MOCK_PORT/v1#"
  printf -- '- id: agent-default-model\n  config:\n    provider: nstep-mock\n    model: nstep-mock-model\n'
} > "$W/home/profiles/desktop/cordis.patch.yml"
NSTEP_MOCK_FULL=1 NSTEP_MOCK_DUMP="$W/requests" node "$HERE/mock-llm.mjs" "$MOCK_PORT" > "$W/mock.log" 2>&1 &
echo $! > "$W/mock.pid"
cd "$APP" || { stop; echo "nstep-up-desktop.sh: no desktop application at $APP"; exit 1; }
# NSTEP_WALK_SHELL names the throwaway home to desktop-shell.cjs, which runs in a shell started on that home
# alone, and NSTEP_WALK_WATCHER the compiled watcher that file starts beside the shell, before the product's
# entry loads. From outside the shell, from its first moment: the shell is killed the moment one of its windows
# is on a display.
env DSH_HOME="$W/home" DSH_AGENTS_HOME="$W/agents" DSH_DESKTOP_DEV_APP=1 DSH_DESKTOP_HOST_INSPECT_PORT=$((DEBUG_PORT + 8)) \
  DSH_DESKTOP_OPEN_DEVTOOLS=0 ELECTRON_ENABLE_LOGGING=1 NSTEP_MOCK_API_KEY=mock-key NSTEP_WALK_SHELL="$W" \
  NSTEP_WALK_WATCHER="$W/desktop-watch" \
  DSH_DESKTOP_PRIMARY_RUNTIME_DIR="$APP/.desktop-build/targets/$TARGET/runtime/primary-runtime" \
  "$ELECTRON" --require "$HERE/desktop-shell.cjs" --inspect=127.0.0.1:$((DEBUG_PORT + 7)) \
  --remote-debugging-port=$DEBUG_PORT --user-data-dir="$W/user-data" "$APP" > "$W/shell.log" 2>&1 &
shell=$!
echo $shell > "$W/shell.pid"
chmod 600 "$W/shell.log"
# The page is up when the Host says so. A shell that fails ends itself (desktop-shell.cjs), and is not waited for.
for i in $(seq 1 120); do
  grep -qiE "dsh web: |did not activate|it stops here" "$W/shell.log" 2>/dev/null && break
  kill -0 $shell 2>/dev/null || break
  perl -e 'select(undef,undef,undef,0.5)'
done
sed -E 's/(token=)[^ &]+/\1<TOKEN>/' "$W/shell.log" | grep -iE "dsh web: |did not activate|walkthrough shell: |walkthrough watch: " | cut -c1-240 | tail -8
# The shell is not left running without its watcher beside it.
if ! grep -qiE "dsh web: " "$W/shell.log" || grep -qiE "it stops here" "$W/shell.log" || ! kill -0 $shell 2>/dev/null \
  || ! pgrep -f -- "$W/desktop-watch watch $shell" >/dev/null 2>&1; then
  stop
  echo "nstep-up-desktop.sh: the shell did not reach its page, or its watcher is not beside it; what was left of it was stopped"
  exit 1
fi
# Confirmed from the two outside positions before the shell is left to the walkthrough: no window of it is on a
# display, and inside it the preloaded file left its mark on the home of this run.
if ! "$W/desktop-watch" visible $shell; then
  stop
  echo "nstep-up-desktop.sh: a window of this shell is on a display; the shell was stopped"
  exit 1
fi
if ! node --input-type=module -e "const { evaluateInDesktopMain } = await import('$HERE/lib.mjs'); if (await evaluateInDesktopMain($((DEBUG_PORT + 7)), '(() => globalThis.__nstepWalkShell === true && process.env.DSH_HOME === process.env.NSTEP_WALK_SHELL + \"/home\")()') !== true) { process.exitCode = 1 }" 2> "$W/check.log"; then
  stop
  cut -c1-300 "$W/check.log"
  echo "nstep-up-desktop.sh: the shell on these ports could not be confirmed as the walkthrough's; it was stopped"
  exit 1
fi
# The walkthrough takes the shell's ports from here, so that it cannot be pointed at another desktop shell.
printf 'NSTEP_WALK_ATTACH=http://127.0.0.1:%s\nNSTEP_WALK_MAIN=%s\n' "$DEBUG_PORT" "$((DEBUG_PORT + 7))" > "$W/ports"
echo "walkthrough desktop shell: NSTEP_WALK_ATTACH=http://127.0.0.1:$DEBUG_PORT NSTEP_WALK_MAIN=$((DEBUG_PORT + 7)) (home $W)"
