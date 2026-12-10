#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
scratch=$(mktemp -d "${TMPDIR:-/tmp}/tide-tag-release.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/bin"
# The fake never calls git, signs a tag, pushes, or records inherited variables.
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
  rev-parse)
    if [[ $2 == --quiet ]]; then exit 1; fi
    echo fixture-commit ;;
  tag | push) echo "$1" >>"$TEST_ACTIONS" ;;
  *) exit 2 ;;
esac
GIT
chmod +x "$scratch/bin/git"
# tag-release.sh runs verify-tag.sh from its own folder; a stub there stands in for the signature check.
mkdir "$scratch/scripts"
cp "$script_dir/tag-release.sh" "$scratch/scripts/tag-release.sh"
printf '#!/usr/bin/env bash\nexit 0\n' >"$scratch/scripts/verify-tag.sh"
chmod +x "$scratch/scripts/verify-tag.sh"
printf '#!/usr/bin/env bash\necho fixture-stamp\n' >"$scratch/scripts/review-stamp.sh"
chmod +x "$scratch/scripts/review-stamp.sh"

if env -i PATH="$scratch/bin:$PATH" TEST_MANIFEST_VERSION=0.4.0 TEST_ACTIONS="$scratch/actions" \
  bash "$scratch/scripts/tag-release.sh" 0.5.0 >"$scratch/output" 2>&1; then
  echo 'FAIL: a mismatched manifest was accepted' >&2
  exit 1
fi
grep -F 'package.json on origin/main has version 0.4.0, expected 0.5.0' "$scratch/output"
[[ ! -e $scratch/actions ]] || {
  echo 'FAIL: a mismatched manifest reached tag or push' >&2
  exit 1
}

if env -i PATH="$scratch/bin:$PATH" TEST_MANIFEST_VERSION=0.5.0 TEST_ACTIONS="$scratch/actions" \
  bash "$scratch/scripts/tag-release.sh" 0.5.0 >"$scratch/output" 2>&1; then
  echo 'FAIL: a release without a review stamp was accepted' >&2
  exit 1
fi
grep -F 'no release review recorded' "$scratch/output"
[[ ! -e $scratch/actions ]] || {
  echo 'FAIL: a release without a review stamp reached tag or push' >&2
  exit 1
}

env -i PATH="$scratch/bin:$PATH" TEST_MANIFEST_VERSION=0.5.0 TEST_STAMP=fixture-stamp TEST_ACTIONS="$scratch/actions" \
  bash "$scratch/scripts/tag-release.sh" 0.5.0
printf 'tag\npush\n' >"$scratch/expected"
cmp "$scratch/expected" "$scratch/actions"
echo 'PASS: a manifest mismatch or a missing review stamp stops before tagging; a matching version reaches tag and push'
