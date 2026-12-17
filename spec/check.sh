#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

tla_version=1.7.4
jar=".tla/tla2tools-$tla_version.jar"

if [ ! -f "$jar" ]; then
  mkdir -p .tla
  curl -fsSL -o "$jar" "https://github.com/tlaplus/tlaplus/releases/download/v$tla_version/tla2tools.jar"
fi

expected_to_hold=(
  BridgeCalls-ReadOnlyUnchanged
  BridgeCalls-MutatingUnchanged
  BridgeHosting-GraceOnTakeOver
)

expected_to_fail=(
  BridgeCalls-BecameMutating
  BridgeCalls-BecameReadOnly
  BridgeHosting-Today
  BridgeHosting-UntimedHandover
  BridgeHosting-ProtocolBumpOldExtension
  BridgeHosting-ProtocolBumpOldHost
)

metadir="$(mktemp -d)"
trap 'rm -rf "$metadir"' EXIT

mismatches=0

check() {
  local config="$1" expected="$2" module output outcome
  module="${config%%-*}"
  output="$(java -XX:+UseParallelGC -cp "$jar" tlc2.TLC -config "$config.cfg" -workers auto -cleanup -metadir "$metadir/$config" "$module.tla" 2>&1 || true)"
  if grep -q 'No error has been found' <<<"$output"; then
    outcome=holds
  elif grep -q -e 'is violated' -e 'were violated' <<<"$output"; then
    outcome=fails
  else
    outcome=broken
  fi
  if [ "$outcome" = "$expected" ]; then
    printf '%-42s %s, as expected\n' "$config" "$outcome"
  else
    printf '%-42s %s, expected %s\n' "$config" "$outcome" "$expected"
    printf '%s\n' "$output"
    mismatches=$((mismatches + 1))
  fi
}

for config in "${expected_to_hold[@]}"; do check "$config" holds; done
for config in "${expected_to_fail[@]}"; do check "$config" fails; done

exit "$mismatches"
