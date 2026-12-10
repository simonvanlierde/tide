#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/tide-tag-release.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/bin"
# The fake never calls git, signs a tag, pushes, or records inherited variables.
# Every commit holds the stamp TEST_STAMP; the last one to change it is stamp-commit.
cat >"$scratch/bin/git" <<'GIT'
#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  fetch | diff | verify-tag) exit 0 ;;
  show)
    case "$2" in
      *:CHANGELOG.md) echo '## [0.5.0] - 2026-11-10' ;;
      *:package.json) printf '{"version":"%s"}\n' "$TEST_MANIFEST_VERSION" ;;
      *:.github/release-review) [[ -n ${TEST_STAMP:-} ]] && echo "$TEST_STAMP" || exit 128 ;;
      *) exit 2 ;;
    esac ;;
  log) echo stamp-commit ;;
  describe) echo v0.4.0 ;;
  rev-parse)
    if [[ $2 == --quiet ]]; then exit 1; fi
    echo fixture-commit ;;
  tag | push) echo "$1" >>"$TEST_ACTIONS" ;;
  *) exit 2 ;;
esac
GIT
chmod +x "$scratch/bin/git"
# tag-release.sh runs verify-tag.sh and review-stamp.sh from its own folder; stubs there stand
# in for the signature check and the tree hash. main hashes to fixture-stamp, and stamp-commit
# to TEST_STAMP_COMMIT_HASH.
mkdir "$scratch/scripts"
cp "$script_dir/tag-release.sh" "$scratch/scripts/tag-release.sh"
printf '#!/usr/bin/env bash\nexit 0\n' >"$scratch/scripts/verify-tag.sh"
chmod +x "$scratch/scripts/verify-tag.sh"
cat >"$scratch/scripts/review-stamp.sh" <<'STAMP'
#!/usr/bin/env bash
if [[ ${1:-} == stamp-commit ]]; then echo "$TEST_STAMP_COMMIT_HASH"; else echo fixture-stamp; fi
STAMP
chmod +x "$scratch/scripts/review-stamp.sh"

run() {
  env -i PATH="$scratch/bin:$PATH" TEST_ACTIONS="$scratch/actions" "$@" \
    bash "$scratch/scripts/tag-release.sh" 0.5.0
}

# Usage: refused CASE EXPECTED-MESSAGE VAR=VALUE...
refused() {
  local case=$1 message=$2
  shift 2
  if run "$@" >"$scratch/output" 2>&1; then
    echo "FAIL: $case was accepted" >&2
    exit 1
  fi
  grep -F "$message" "$scratch/output" || {
    echo "FAIL: $case was refused without \"$message\":" >&2
    cat "$scratch/output" >&2
    exit 1
  }
  [[ ! -e $scratch/actions ]] || {
    echo "FAIL: $case reached tag or push" >&2
    exit 1
  }
}

refused 'a mismatched manifest' 'package.json on origin/main has version 0.4.0, expected 0.5.0' \
  TEST_MANIFEST_VERSION=0.4.0 TEST_STAMP=fixture-stamp
refused 'a release without a review stamp' 'no release review recorded' \
  TEST_MANIFEST_VERSION=0.5.0
refused 'a main that moved after the review' 'main changed after the release review: review git diff stamp-commit fixture-commit' \
  TEST_MANIFEST_VERSION=0.5.0 TEST_STAMP=old-stamp TEST_STAMP_COMMIT_HASH=old-stamp
refused 'a stamp squash-merged onto a moved main' 'the stamp commit stamp-commit also holds changes the review did not see: review the whole release (git diff v0.4.0 fixture-commit)' \
  TEST_MANIFEST_VERSION=0.5.0 TEST_STAMP=old-stamp TEST_STAMP_COMMIT_HASH=other-stamp

run TEST_MANIFEST_VERSION=0.5.0 TEST_STAMP=fixture-stamp
printf 'tag\npush\n' >"$scratch/expected"
cmp "$scratch/expected" "$scratch/actions"
echo 'PASS: a manifest mismatch, a missing stamp or a stamp for another tree stops before tagging; a matching release reaches tag and push'
