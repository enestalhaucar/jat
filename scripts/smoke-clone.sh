#!/usr/bin/env bash
# Clean-clone smoke test: clones this repo's HEAD into a temp dir, installs, runs the
# quality gates, checks that `preflight example` is red (exit 2) and that every
# `pnpm -s jat <cmd>` mentioned in README.md exists. Never touches the source repo's
# data/ or profiles/ (the clone has its own). Only committed changes are tested.
set -u

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
README_FILE="${README_FILE:-$SRC/README.md}"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/jat-smoke.XXXXXX")"
CLONE="$TMP/jat"
RESULTS=()
FAILED=0

cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

now() { date +%s; }

# step <name> <command...>: runs in $CLONE, records pass/fail and seconds
step() {
  local name="$1"; shift
  local start; start="$(now)"
  echo "==> $name"
  if (cd "$CLONE" && "$@") >"$TMP/step.log" 2>&1; then
    RESULTS+=("PASS  $name ($(( $(now) - start ))s)")
  else
    FAILED=1
    RESULTS+=("FAIL  $name ($(( $(now) - start ))s)")
    echo "--- last output of '$name' ---"
    tail -n 30 "$TMP/step.log"
    echo "------------------------------"
  fi
}

TOTAL_START="$(now)"

echo "==> clone $SRC (HEAD $(git -C "$SRC" rev-parse --short HEAD))"
if ! git clone --quiet "$SRC" "$CLONE"; then
  echo "clone failed" >&2
  exit 1
fi

step "pnpm install --frozen-lockfile" pnpm install --frozen-lockfile --prefer-offline
if [ "$FAILED" -ne 0 ]; then
  printf '%s\n' "${RESULTS[@]}"
  echo "install failed, stopping."
  exit 1
fi

step "jat doctor" pnpm -s jat doctor
step "lint" pnpm -s lint
step "typecheck" pnpm -s typecheck
step "test" pnpm -s test
step "build" pnpm -s build

# preflight example must be red with exit code 2 (README promise: the template never passes)
echo "==> preflight example (expects exit 2)"
START="$(now)"
(cd "$CLONE" && pnpm -s jat preflight example) >"$TMP/preflight.log" 2>&1
CODE=$?
if [ "$CODE" -eq 2 ] && grep -q '"PREFLIGHT_FAILED"' "$TMP/preflight.log"; then
  RESULTS+=("PASS  preflight example exits 2 ($(( $(now) - START ))s)")
else
  FAILED=1
  RESULTS+=("FAIL  preflight example: exit $CODE, expected 2 ($(( $(now) - START ))s)")
  tail -n 10 "$TMP/preflight.log"
fi

# README commands: every `pnpm -s jat <cmd> [<sub>] [--flags]` must exist in --help
echo "==> README commands"
START="$(now)"
README_FAIL=0
CHECKED=0
SEEN="$TMP/seen.txt"
: >"$SEEN"
# one candidate per line: the text after "pnpm -s jat " up to a backtick / end of line
grep -oE 'pnpm -s jat [^`]+' "$README_FILE" | sed -E 's/^pnpm -s jat //' | while IFS= read -r line; do
  words=()
  flags=()
  for tok in $line; do
    case "$tok" in
      --*) flags+=("${tok%%=*}") ;;
      -*|\<*|\"*|\'*|\|*|\&*|*[^a-z-]*) ;;
      *) [ "${#flags[@]}" -eq 0 ] && [ "${#words[@]}" -lt 2 ] && words+=("$tok") ;;
    esac
  done
  [ "${#words[@]}" -eq 0 ] && continue
  echo "${words[*]} ${flags[*]:-}" >>"$SEEN"
done

while IFS= read -r entry; do
  [ -z "$entry" ] && continue
  read -r -a parts <<<"$entry"
  words=(); flags=()
  for p in "${parts[@]}"; do
    case "$p" in --*) flags+=("$p") ;; *) words+=("$p") ;; esac
  done
  # try the two-word form first (e.g. "mail test"); fall back to one word ("preflight")
  help=""
  for n in 2 1; do
    [ "${#words[@]}" -lt "$n" ] && continue
    cmd=("${words[@]:0:$n}")
    if out="$(cd "$CLONE" && pnpm -s jat "${cmd[@]}" --help 2>&1)" && echo "$out" | grep -qE "^Usage: jat ${cmd[*]}( |\$)"; then
      help="$out"; used="${cmd[*]}"; break
    fi
  done
  CHECKED=$((CHECKED + 1))
  if [ -z "$help" ]; then
    echo "  README mentions unknown command: pnpm -s jat ${words[*]}"
    README_FAIL=1
    continue
  fi
  for f in "${flags[@]:-}"; do
    [ -z "$f" ] && continue
    if ! echo "$help" | grep -q -- "$f"; then
      echo "  README uses unknown flag $f for: $used"
      README_FAIL=1
    fi
  done
done < <(sort -u "$SEEN")

if [ "$README_FAIL" -eq 0 ] && [ "$CHECKED" -gt 0 ]; then
  RESULTS+=("PASS  README commands exist ($CHECKED distinct, $(( $(now) - START ))s)")
else
  FAILED=1
  RESULTS+=("FAIL  README commands ($CHECKED checked, $(( $(now) - START ))s)")
fi

# README scripts: pnpm dev / build / start must be package.json scripts
for s in $(grep -oE 'pnpm (dev|build|start|test|lint|typecheck)\b' "$README_FILE" | awk '{print $2}' | sort -u); do
  if ! (cd "$CLONE" && node -e "process.exit(require('./package.json').scripts['$s'] ? 0 : 1)"); then
    FAILED=1
    RESULTS+=("FAIL  README mentions missing script: pnpm $s")
  fi
done

echo
echo "===== smoke-clone summary ($(( $(now) - TOTAL_START ))s total) ====="
printf '%s\n' "${RESULTS[@]}"
if [ "$FAILED" -eq 0 ]; then
  echo "RESULT: GREEN"
  exit 0
fi
echo "RESULT: RED"
exit 1
