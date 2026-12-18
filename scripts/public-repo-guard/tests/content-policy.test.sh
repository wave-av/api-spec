#!/usr/bin/env bash
# Fixture tests for content-policy.sh.
#
# Deliberately fixture-only: the gate is NEVER proved by writing a real leak into
# this public tree. The load-bearing case is `.rgignore` / `.ignore`: rg honors
# those even with `--no-ignore-vcs`, so a fork PR that adds `.rgignore` with `*`
# used to skip every BLOCK rule. `.guardignore` remains the documented path
# exemption and must still work.
#
# Run: bash scripts/public-repo-guard/tests/content-policy.test.sh
set -uo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/content-policy.sh"
command -v rg >/dev/null 2>&1 || { echo "content-policy tests: rg required"; exit 2; }

PASS=0; FAIL=0

# expect <exit-code> <name> <setup-fn>
# setup-fn receives a clean temp ROOT as $1 and populates it.
expect() {
  local want="$1" name="$2" setup="$3" root out rc
  root="$(mktemp -d)"
  "$setup" "$root"
  out="$(bash "$SCRIPT" "$root" 2>&1)"; rc=$?
  rm -rf "$root"
  if [[ "$rc" == "$want" ]]; then
    PASS=$((PASS+1)); printf '  ok   %s\n' "$name"
  else
    FAIL=$((FAIL+1)); printf '  FAIL %s — want exit %s, got %s\n%s\n' "$name" "$want" "$rc" "$out"
  fi
}

setup_clean() { printf 'hello\n' > "$1/readme.txt"; }

# Fictional Stripe account-shaped token. Not a live account; length matches the BLOCK rule.
setup_leak() { printf 'acct_TESTFIXTURE00000\n' > "$1/notes.txt"; }

setup_rgignore() {
  printf 'acct_TESTFIXTURE00000\n' > "$1/notes.txt"
  printf '*\n' > "$1/.rgignore"
}

setup_dotignore() {
  printf 'acct_TESTFIXTURE00000\n' > "$1/notes.txt"
  printf '*\n' > "$1/.ignore"
}

setup_guardignore() {
  printf 'acct_TESTFIXTURE00000\n' > "$1/notes.txt"
  printf 'notes.txt\n' > "$1/.guardignore"
}

echo "content-policy fixtures"

expect 0 'clean tree' setup_clean
expect 1 'stripe-account leak is BLOCK' setup_leak
expect 1 '.rgignore must not hide a BLOCK leak' setup_rgignore
expect 1 '.ignore must not hide a BLOCK leak' setup_dotignore
expect 0 '.guardignore still exempts a documented path' setup_guardignore

# Mutation proof: the scanner must pass --no-ignore (not only --no-ignore-vcs).
if grep -qE -- '--no-ignore([^-]|$)' "$SCRIPT"; then
  PASS=$((PASS+1)); printf '  ok   script passes --no-ignore\n'
else
  FAIL=$((FAIL+1)); printf '  FAIL script must pass --no-ignore so .rgignore/.ignore cannot skip the scan\n'
fi

WF="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/.github/workflows/public-repo-guard.yml"
if grep -q 'scripts/public-repo-guard/tests/content-policy.test.sh' "$WF"; then
  PASS=$((PASS+1)); printf '  ok   public-repo-guard.yml runs this fixture suite\n'
else
  FAIL=$((FAIL+1)); printf '  FAIL public-repo-guard.yml must run content-policy.test.sh\n'
fi

echo "  ---"
if (( FAIL > 0 )); then
  echo "  $PASS passed, $FAIL FAILED"; exit 1
fi
echo "  $PASS passed, 0 failed"
