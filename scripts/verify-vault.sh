#!/usr/bin/env bash
# Local, credential-free verification for TrackU vault changes.
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
IOS_VAULT="$REPO_ROOT/../TrackU-iOS-Vault"
TMP_DERIVED="$(mktemp -d "${TMPDIR:-/tmp}/tracku-vault-derived.XXXXXX")" || exit 1
trap 'rm -rf "$TMP_DERIVED"' EXIT
trap 'exit 130' HUP INT TERM

failed=0
run_check() {
  label="$1"
  shift
  printf '\n== %s ==\n' "$label"
  if "$@"; then
    printf 'RESULT: PASS — %s\n' "$label"
  else
    status=$?
    printf 'RESULT: FAIL (exit %s) — %s\n' "$status" "$label"
    failed=1
  fi
}

cd "$REPO_ROOT" || exit 1
run_check 'Node tests' node --test tests/*.test.mjs
run_check 'Web build' npm run build
run_check 'Postgres integration checks' bash scripts/test-tracku-postgres.sh
run_check 'Supabase vault-lock type check' deno check --no-lock --node-modules-dir=none supabase/functions/vault-lock/index.ts
run_check 'Vault interoperability' bash "$IOS_VAULT/scripts/test-vault-interop.sh"
for configuration in Debug Release; do
run_check "iOS $configuration build (unsigned, isolated DerivedData)" xcodebuild \
  -project "$IOS_VAULT/TrackU.xcodeproj" \
  -scheme TrackU \
  -destination 'generic/platform=iOS' \
  -onlyUsePackageVersionsFromResolvedFile -skipPackageUpdates \
  -configuration "$configuration" \
  -derivedDataPath "$TMP_DERIVED" \
  -clonedSourcePackagesDirPath "$IOS_VAULT/build/SourcePackages" \
  CODE_SIGNING_ALLOWED=NO build
done

if [ "$failed" -ne 0 ]; then
  printf '\nOne or more verification checks failed.\n'
  exit 1
fi
printf '\nAll verification checks passed.\n'
