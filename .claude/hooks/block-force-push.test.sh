#!/bin/bash
# Pipes PreToolUse Bash JSON to block-force-push.sh. Run: bash .claude/hooks/block-force-push.test.sh

cd "$(dirname "$0")" || exit 1
TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT
git init -q -b main "$TMPDIR/on-main"
git init -q -b feat/x "$TMPDIR/on-feature"

fail=0
check() { # name, expected (allow|block), command, cwd (default: a feature branch)
  local got=allow
  jq -nc --arg c "$3" --arg d "$TMPDIR/${4:-on-feature}" '{tool_input: {command: $c}, cwd: $d}' |
    ./block-force-push.sh 2>/dev/null
  case $? in 0) ;; 2) got=block ;; *) got=error ;; esac
  if [ "$got" = "$2" ]; then echo "ok   $1"; else echo "FAIL $1: expected $2, got $got"; fail=1; fi
}

check "rebase onto main, then lease push" allow "git fetch origin main && git rebase origin/main && git push --force-with-lease"
check "lease push of a named branch" allow "git push --force-with-lease origin feat/main-menu 2>&1 | tail -1"
check "lease push, then a PR against main" allow "git push --force-with-lease origin feat/x && gh pr create --base main"
check "a heredoc that mentions a force push" allow "cat > notes.md <<'X'
git push --force origin main
X"
check "a grep that mentions a force push" allow "grep -rn 'git push --force' .claude"
check "plain push to main" allow "git push origin main"
check "another command's -f" allow "rm -f x && git push origin feat/x"

check "lease push to main" block "git push --force-with-lease origin main"
check "forced refspec to main" block "git push origin +HEAD:refs/heads/main"
check "lease push of HEAD:master" block "git push --force-with-lease origin HEAD:master"
check "bare lease push while on main" block "git push --force-with-lease" on-main
check "cd into a checkout on main first" block "cd ../on-main && git push --force-with-lease"
check "-C into a checkout on main" block "git -C ../on-main push --force-with-lease"
check "lease push of every branch" block "git push --force-with-lease --all origin"
check "inside bash -c" block "bash -c 'git push --force origin main'"
check "behind a prefix" block "GIT_TRACE=1 timeout 60 git push -f origin main"
check "plain --force on a feature branch" block "git push --force origin feat/x"
check "plain -f on a feature branch" block "git push -uf origin feat/x"
check "--force next to a lease" block "git push --force-with-lease --force origin feat/x"
check "second push in the command" block "git push origin feat/x; git push -f origin feat/x"

exit $fail
