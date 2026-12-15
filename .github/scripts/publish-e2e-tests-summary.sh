#!/usr/bin/env bash
set -euo pipefail

SUITE="${SUITE:-}"
SUITE_PREFIX=""
if [ -n "$SUITE" ]; then
  SUITE_PREFIX=" — ${SUITE}"
fi

LOG_FILE="${E2E_LOG_FILE:-$RUNNER_TEMP/e2e-tests${SUITE:+-${SUITE}}.log}"
TEST_STEP_OUTCOME="${TEST_STEP_OUTCOME:-unknown}"

# ── Size budgets (bytes) ──────────────────────────────────────────────
# GitHub rejects a step summary larger than 1024 KiB, so every large
# section has its own budget and the whole file has a global guard.
# The guard matters because $GITHUB_STEP_SUMMARY can already hold content
# from earlier steps of the job (e.g. load-crd-upgrade-baseline-image.sh).
JEST_MAX_BYTES=307200            # 300 KiB
JEST_FALLBACK_MAX_BYTES=51200    # 50 KiB
DIAG_MAX_BYTES=307200            # 300 KiB
SUMMARY_MAX_BYTES=921600         # 900 KiB global guard
NOTICE_RESERVE_BYTES=1024                             # room for notice + fences

ARTIFACT_NAME="e2e-logs-${SUITE:-all}-${GITHUB_RUN_ID:-<run id>}"

file_size() {
  LC_ALL=C wc -c < "$1" 2>/dev/null | tr -d '[:space:]' || true
}

# append_capped <max_bytes> <file>
# Appends <file> to the step summary. If it does not fit in <max_bytes>
# (or in what is left under the global guard), keeps the LAST bytes, cut at
# a line boundary, and prefixes a notice pointing at the logs artifact.
# Never fails on a missing or empty file.
append_capped() {
  local max="$1" file="$2"
  [ -s "$file" ] || return 0

  local current remaining size kept omitted
  current=$(file_size "$GITHUB_STEP_SUMMARY")
  remaining=$(( SUMMARY_MAX_BYTES - ${current:-0} - NOTICE_RESERVE_BYTES ))
  [ "$remaining" -lt "$max" ] && max="$remaining"

  size=$(file_size "$file")

  local body="$file"
  if [ "$max" -le 0 ]; then
    {
      echo "> ⚠️ Truncated: $(( (size + 1023) / 1024 )) KiB omitted (summary size limit reached)."
      echo "> Full output in artifact \`${ARTIFACT_NAME}\`."
    } >> "$GITHUB_STEP_SUMMARY"
    return 0
  fi

  if [ "$size" -gt "$max" ]; then
    body="${file}.capped"
    # Keep the tail. Drop the first line only if the cut landed inside it,
    # i.e. the byte just before the kept range is not a newline.
    if [ "$(LC_ALL=C tail -c $((max + 1)) "$file" | LC_ALL=C head -c 1 | od -An -c | tr -d ' ')" = '\n' ]; then
      LC_ALL=C tail -c "$max" "$file" > "$body" || true
    else
      LC_ALL=C tail -c "$max" "$file" | LC_ALL=C tail -n +2 > "$body" || true
    fi
    kept=$(file_size "$body")
    omitted=$(( (size - kept + 1023) / 1024 ))
    {
      echo "> ⚠️ Truncated: ${omitted} KiB omitted. Full output in artifact"
      echo "> \`${ARTIFACT_NAME}\`."
      echo ""
    } >> "$GITHUB_STEP_SUMMARY"
  fi

  {
    echo '```'
    cat "$body"
    echo '```'
  } >> "$GITHUB_STEP_SUMMARY"
  [ "$body" = "$file" ] || rm -f "$body"
  return 0
}

{
  echo "## E2E Tests Summary${SUITE_PREFIX}"
  echo ""
  echo "- Test step outcome: \`${TEST_STEP_OUTCOME}\`"
  echo "- Suite: \`${SUITE:-all}\`"
  if [ "${TEST_STEP_OUTCOME}" = "success" ]; then
    echo "- Result: ✅ E2E tests passed"
  else
    echo "- Result: ❌ E2E tests failed"
  fi
  echo ""
} >> "$GITHUB_STEP_SUMMARY"

if [ ! -f "$LOG_FILE" ]; then
  echo "No e2e log file was generated." >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi

# Strip ANSI escape codes from the log.
CLEAN_LOG="$RUNNER_TEMP/e2e-clean${SUITE:+-${SUITE}}.log"
sed 's/\x1b\[[0-9;]*[a-zA-Z]//g' "$LOG_FILE" > "$CLEAN_LOG"

# On failure, dagger dumps a clean "Stderr:" section at the end
# containing the full jest output without TUI prefixes.
# Extract the last jest block (FAIL/PASS → Ran all test suites) from there.
STDERR_LINE=$(grep -n "^Stderr:$" "$CLEAN_LOG" | tail -1 | cut -d: -f1 || true)

# Dagger prints live logs and then repeats command stderr at the end.
# Prefer the final clean stderr block for summaries to avoid duplicates.
SUMMARY_LOG="$RUNNER_TEMP/e2e-summary-source${SUITE:+-${SUITE}}.log"
if [ -n "$STDERR_LINE" ]; then
  tail -n +$((STDERR_LINE + 1)) "$CLEAN_LOG" > "$SUMMARY_LOG"
else
  sed 's/^.*| //' "$CLEAN_LOG" > "$SUMMARY_LOG"
fi

JEST_OUTPUT=$(awk '
  /^(PASS|FAIL) /{capture=1; skip_console=0; print; next}
  !capture{next}
  /^Ran all test suites/{print; capture=0; skip_console=0; print ""; next}
  /^(Test Suites:|Tests:|Snapshots:|Time:)/{skip_console=0; print; next}
  /^[[:space:]]+console\.(debug|error|info|log|warn)$/{skip_console=1; next}
  skip_console && (/^[[:space:]]/ || /^$/){next}
  skip_console{skip_console=0}
  /^[[:space:]]/{print; next}
  /^$/{print; next}
' "$SUMMARY_LOG")

JEST_FILE="$RUNNER_TEMP/e2e-jest${SUITE:+-${SUITE}}.txt"
if [ -n "$JEST_OUTPUT" ]; then
  printf '%s\n' "$JEST_OUTPUT" > "$JEST_FILE"
  echo "### Jest output" >> "$GITHUB_STEP_SUMMARY"
  append_capped "$JEST_MAX_BYTES" "$JEST_FILE"
elif [ "${TEST_STEP_OUTCOME}" != "success" ]; then
  {
    echo "### Jest final output"
    echo "No Jest output block found. Showing final error lines only."
  } >> "$GITHUB_STEP_SUMMARY"
  grep -E '(^FAIL |^FATAL ERRORS:|^Error:|ERROR|Error:|DLH|failed|Failure)' "$SUMMARY_LOG" | tail -80 > "$JEST_FILE" || true
  if [ -s "$JEST_FILE" ]; then
    append_capped "$JEST_FALLBACK_MAX_BYTES" "$JEST_FILE"
  else
    echo "No matching error lines." >> "$GITHUB_STEP_SUMMARY"
  fi
fi
rm -f "$JEST_FILE"

# ── Lifecycle timeline ────────────────────────────────────────────────
LIFECYCLE_FILE="$RUNNER_TEMP/e2e-lifecycle${SUITE:+-${SUITE}}.txt"
sed 's/^.*| //' "$CLEAN_LOG" \
  | grep '\[E2E_LIFECYCLE\].*failed' \
  | sed 's/^.*\[E2E_LIFECYCLE\]/[E2E_LIFECYCLE]/' \
  | awk '!seen[$0]++' \
  | tail -40 > "$LIFECYCLE_FILE" || true

if [ -s "$LIFECYCLE_FILE" ]; then
  {
    echo ""
    echo "### Failed resource lifecycle"
    echo ""
    echo "| Status | Phase | Resource |"
    echo "|---|---|---|"
    awk '
      {
        line=$0
        sub(/^\[E2E_LIFECYCLE\] /, "", line)
        phase=line
        sub(/ .*/, "", phase)
        resource=line
        sub(/^[^ ]+ +/, "", resource)
        icon="❌"
        gsub(/\|/, "\\\\|", resource)
        printf "| %s | `%s` | `%s` |\n", icon, phase, resource
      }
    ' "$LIFECYCLE_FILE"
  } >> "$GITHUB_STEP_SUMMARY"
fi

# ── Diagnostic blocks ─────────────────────────────────────────────────
# Extract every E2E_DIAGNOSTIC_BEGIN … E2E_DIAGNOSTIC_END block and
# deduplicate live Dagger output vs repeated stderr output.
DIAG_FILE="$RUNNER_TEMP/e2e-diagnostics${SUITE:+-${SUITE}}.txt"
sed 's/^.*| //' "$CLEAN_LOG" \
  | awk '
    /\[E2E_DIAGNOSTIC_BEGIN\]/{in_block=1; block=""}
    in_block{block=block $0 "\n"}
    /\[E2E_DIAGNOSTIC_END\]/{
      if (!seen[block]++) printf "%s\n", block
      in_block=0
    }
  ' > "$DIAG_FILE"

if [ -s "$DIAG_FILE" ]; then
  {
    echo ""
    echo "### Failure diagnostics"
  } >> "$GITHUB_STEP_SUMMARY"
  append_capped "$DIAG_MAX_BYTES" "$DIAG_FILE"
fi
