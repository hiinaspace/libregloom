#!/bin/sh
# Runs inside a cc-job pod (see tools/cluster-test): Playwright suite against the image's chromium.
#   tools/cc-test.sh [--shard i/n] [playwright args or spec files...]
# Uses CC_TEST_WORKERS workers for the functional phase (default CC_JOB_CPU) and CC_VISUAL_WORKERS (default 2) for the @visual phase, private game imports from /w/private if they were sent (otherwise the specs
# that need them skip), and leaves the HTML report, junit.xml and the run log in /w/out/.
set -eu
cd "$(dirname "$0")/.."

[ -n "${NODE_MODULES_DIR:-}" ] || { echo "cc-test: NODE_MODULES_DIR unset (run through cc-job --flake .)" >&2; exit 2; }
# node_modules is read-only in the image, but Vite wants to write node_modules/.vite: link entry by entry.
rm -rf node_modules
mkdir node_modules
for e in "$NODE_MODULES_DIR"/* "$NODE_MODULES_DIR"/.bin; do ln -s "$e" "node_modules/$(basename "$e")"; done
mkdir -p node_modules/.vite

if [ -d private ]; then
  export LIBREGLOOM_CACHE="$PWD/private" LIBREGLOOM_DIGITAL_CACHE="$PWD/private/digital" GH2E_IMPORT="$PWD/private/gh2e"
  echo "cc-test: private imports: $(ls private | tr '\n' ' ')"
else
  echo "cc-test: no private imports; specs that need them will skip"
fi

# Some specs read the checkout's git HEAD, and the job's copy has no .git: make a throwaway one.
git config --global --add safe.directory "$PWD"
if [ ! -d .git ]; then
  git init -q && git add -A >/dev/null 2>&1 && git -c user.name=cc-test -c user.email=cc-test@localhost commit -qm snapshot >/dev/null 2>&1 || true
fi

mkdir -p out
export LIBREGLOOM_OFFLINE="${LIBREGLOOM_OFFLINE-1}"
export PLAYWRIGHT_HTML_OPEN=never
# Two phases: the functional project (no drawing, many workers) then the @visual project (software WebGL, few workers).
# A phase with nothing to run for the given specs passes. Results: out/report, out/junit.xml and out/report-visual, out/junit-visual.xml.
run_phase() { # name workers args...
  name=$1 workers=$2; shift 2
  suffix=""; [ "$name" = functional ] || suffix="-$name"
  PLAYWRIGHT_HTML_OUTPUT_DIR="$PWD/out/report$suffix" PLAYWRIGHT_JUNIT_OUTPUT_FILE="$PWD/out/junit$suffix.xml" \
    npx playwright test --project="$name" --workers "$workers" --pass-with-no-tests --reporter=list,html,junit --output "out/test-results$suffix" "$@" 2>&1
}
# With a GPU slot (cluster-test --gpu intel) the @visual phase renders on it: CC_GPU=1 is ANGLE over Vulkan, CC_GPU=egl is ANGLE over EGL.
if [ -n "${CC_GPU:-}" ]; then export LIBREGLOOM_TEST_GPU="$CC_GPU"; mkdir -p /tmp/xdg && chmod 700 /tmp/xdg && export XDG_RUNTIME_DIR=/tmp/xdg; fi
set +e
{
  run_phase functional "${CC_TEST_WORKERS:-${CC_JOB_CPU:-1}}" "$@"; rc1=$?
  run_phase visual "${CC_VISUAL_WORKERS:-2}" "$@"; rc2=$?
  rc3=0; [ -z "${LIBREGLOOM_FIREFOX:-}" ] || { run_phase firefox 1 "$@"; rc3=$?; }
  echo $((rc1 != 0 || rc2 != 0 || rc3 != 0)) > out/rc
} | tee out/run.log
exit "$(cat out/rc)"
