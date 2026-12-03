#!/usr/bin/env bash
# Prove a StarNet.app's bundle seal, and that nothing writes into the bundle after install (GH #198).
#
# A field report (v0.15.0 aarch64) said an app copied out of the official DMG failed
# `codesign --verify --deep --strict` with "code or signature have been modified". The release train proves the
# DMG's own signature, its stapled ticket and Gatekeeper's verdict on the app INSIDE the image; it never re-checked
# the seal of an installed copy after the app had run. Any byte written under Contents/ (a cache, a log, a chmod,
# an updater staging folder) after signing breaks the seal with exactly that error. This script turns that into a
# check a runner (or a person on a Mac) can repeat:
#
#   check    <StarNet.app> [expected-team] [label]
#            strict deep codesign verify; Developer ID Application authority; TeamIdentifier (equal to expected-team
#            when given); identifier ai.skynet.harness; Gatekeeper `spctl -a -t exec` accepted as Notarized Developer ID.
#            Prints "team=<id>" on success so a caller can pin later checks to the team the bundle was signed with.
#   snapshot <StarNet.app> <out-file>
#            one sorted line per file, executable bit and link under the bundle: its sha256, "x", or its link target.
#   diff     <before-snapshot> <after-snapshot> [label]
#            names every file added, removed or changed between two snapshots; exit 1 when any did.
set -euo pipefail

usage="usage: verify-macos-app-seal.sh check <app> [expected-team] [label] | snapshot <app> <out-file> | diff <before> <after> [label]"
mode=${1:?$usage}
BUNDLE_ID=${STARNET_BUNDLE_ID:-ai.skynet.harness}

fail() {
  echo "::error::$*"
  exit 1
}

check() {
  local app=${1:?$usage} expected label out cs spctl_out spctl_status team
  expected=$(printf '%s' "${2:-}" | tr -d '[:space:]')
  label=${3:-$(basename "$app")}
  [ -d "$app" ] || fail "[$label] app bundle does not exist: $app"
  out=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/app-seal.XXXXXX")

  # (1) the seal: every nested executable and every sealed resource matches what was signed.
  if ! codesign --verify --deep --strict --verbose=2 "$app" > "$out/verify.txt" 2>&1; then
    cat "$out/verify.txt"
    fail "[$label] codesign --verify --deep --strict rejects $app: its contents differ from what was signed."
  fi
  cat "$out/verify.txt"

  # (2) who signed it: a Developer ID Application identity of the expected team, for StarNet's bundle id.
  codesign -dvvv "$app" > "$out/cs.txt" 2>&1 || true
  cs=$(cat "$out/cs.txt")
  grep -q '^Authority=Developer ID Application' "$out/cs.txt" ||
    { printf '%s\n' "$cs" | sed -n '1,30p'; fail "[$label] $app is not signed by a Developer ID Application identity."; }
  team=$(sed -n 's/^TeamIdentifier=//p' "$out/cs.txt" | head -1)
  case "$team" in
    ""|"not set") fail "[$label] $app carries no TeamIdentifier." ;;
  esac
  if [ -n "$expected" ] && [ "$team" != "$expected" ]; then
    fail "[$label] $app TeamIdentifier '$team' is not the expected team '$expected'."
  fi
  grep -q "^Identifier=$BUNDLE_ID\$" "$out/cs.txt" ||
    fail "[$label] $app identifier is not $BUNDLE_ID."

  # (3) Gatekeeper's verdict for launching it, the check a user's Mac makes.
  spctl_status=0
  spctl -a -t exec -vv "$app" > "$out/spctl.txt" 2>&1 || spctl_status=$?
  spctl_out=$(cat "$out/spctl.txt")
  printf '%s\n' "$spctl_out"
  if [ "$spctl_status" -ne 0 ] || ! grep -q ': accepted' "$out/spctl.txt" ||
      ! grep -q 'source=Notarized Developer ID' "$out/spctl.txt"; then
    fail "[$label] Gatekeeper does not accept $app as a Notarized Developer ID app (spctl exit $spctl_status)."
  fi

  echo "team=$team"
  echo "::notice::[$label] bundle seal intact: codesign --deep --strict valid, Developer ID team $team, Gatekeeper accepted (Notarized Developer ID)"
}

snapshot() {
  local app=${1:?$usage} dest=${2:?$usage}
  [ -d "$app" ] || fail "app bundle does not exist: $app"
  # one tab-separated line per entry, keyed by kind and path relative to the bundle (paths may hold spaces):
  #   file:<rel> <sha256>   exec:<rel> x (the executable bit)   link:<rel> <target> (never followed)
  (
    cd "$app"
    find . -type f -print0 | xargs -0 shasum -a 256 |
      awk '{ h = $1; p = substr($0, length($1) + 3); sub(/^\*/, "", p); sub(/^\.\//, "", p); print "file:" p "\t" h }'
    find . -type f -perm -u+x -print | awk '{ sub(/^\.\//, ""); print "exec:" $0 "\tx" }'
    find . -type l -print | while IFS= read -r link; do
      printf 'link:%s\t%s\n' "${link#./}" "$(readlink "$link")"
    done
  ) | LC_ALL=C sort > "$dest"
  [ -s "$dest" ] || fail "snapshot of $app is empty"
  echo "snapshot: $(grep -c '^file:' "$dest") files, $(grep -c '^link:' "$dest" || true) links of $app -> $dest"
}

diff_snapshots() {
  local before=${1:?$usage} after=${2:?$usage} label=${3:-bundle} report changed
  [ -s "$before" ] || fail "[$label] before-snapshot is missing or empty: $before"
  [ -s "$after" ] || fail "[$label] after-snapshot is missing or empty: $after"
  report=$(awk -F '\t' '
    NR == FNR { was[$1] = $2; next }
    { if (!($1 in was)) print "added:   " $1; else if (was[$1] != $2) print "changed: " $1; seen[$1] = 1 }
    END { for (k in was) if (!(k in seen)) print "removed: " k }' "$before" "$after" | LC_ALL=C sort)
  if [ -n "$report" ]; then
    printf '%s\n' "$report"
    changed=$(printf '%s\n' "$report" | wc -l | tr -d ' ')
    fail "[$label] $changed entr(y/ies) under the bundle differ between $before and $after: something wrote into the signed app."
  fi
  echo "::notice::[$label] bundle unchanged: $(wc -l < "$after" | tr -d ' ') entries identical"
}

case "$mode" in
  check) shift; check "$@" ;;
  snapshot) shift; snapshot "$@" ;;
  diff) shift; diff_snapshots "$@" ;;
  *) echo "::error::unknown mode '$mode' — $usage"; exit 1 ;;
esac
