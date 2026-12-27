#!/usr/bin/env bash
# Start after checkout, then join from a later step after Node and pnpm setup.
set -euo pipefail
result="${RUNNER_TEMP:?}/ci-submodules"

case "${1:-}" in
  full|oss|coverage)
    paths=()
    if [[ $1 == oss ]]; then
      paths=(-- src/engine/ootk)
    fi
    update=(git submodule update --init --recursive --jobs 3)
    first=(--depth 1)
    if [[ $1 == coverage ]]; then
      # OOTK and vendor are excluded from coverage. Only Pro is required.
      update=(bash .github/ci-coverage-source.sh)
      first=(--filter=blob:none)
    fi
    # Redirect all streams so the runner can finish this step immediately.
    (
      status=0
      if ! timeout --kill-after=5s 30s "${update[@]}" "${first[@]}" "${paths[@]}"; then
        echo '::warning::Submodule checkout failed or timed out. Retrying once.'
        # An interrupted clone can already have the pinned HEAD but no files. Git
        # then skips it and reports success, so start again from nothing.
        if [[ $1 != coverage ]]; then
          git submodule deinit --quiet --force --all || true
          rm -rf .git/modules
        fi
        timeout --kill-after=5s 90s "${update[@]}" "${paths[@]}" || status=$?
      fi
      # Exit codes are not enough: the files must match the pinned commits.
      if [[ $1 != coverage && $status == 0 ]]; then
        git submodule foreach --quiet --recursive \
          'test -z "$(git status --porcelain --untracked-files=no)" || { echo "::error::Incomplete checkout of $displaypath"; exit 1; }' || status=$?
      fi
      # Publish only after git exits. A missing result must never count as success.
      echo "$status" > "$result.tmp"
      mv "$result.tmp" "$result.status"
    ) </dev/null > "$result.log" 2>&1 &
    ;;
  wait)
    # Both checkout attempts are bounded, even if the background shell dies.
    until [[ -f $result.status ]]; do
      if (( SECONDS >= 140 )) || [[ ! -f $result.log ]]; then
        echo '::error::Submodule checkout did not report a result.'
        exit 1
      fi
      sleep 0.1
    done
    cat "$result.log"
    [[ $(< "$result.status") == 0 ]]
    ;;
  *)
    echo "Usage: $0 full|oss|coverage|wait" >&2
    exit 2
    ;;
esac
