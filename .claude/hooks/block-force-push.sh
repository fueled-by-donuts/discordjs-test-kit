#!/bin/bash
# Gate force-pushes so the rebase-only flow works without dead-ends.
#
# Our flow is rebase-only: we never merge `main` into a feature branch (that
# clutters history with merge commits). But rebasing a branch that's already
# been pushed REWRITES history, and the only way to update the PR afterwards is
# a force-push. `--force-with-lease` is the safe one — it aborts if the remote
# moved since the last fetch, so it can't silently clobber another agent's work.
#
# Policy: allow `--force-with-lease` on feature branches; block plain
# `--force`/`-f` (no lease) anywhere; block ANY force-push to main/master.
# See .claude/rules/git-workflow.md.
#
# Each `git push` is judged on its own arguments. `main` elsewhere in the command
# (a rebase onto origin/main, a PR body, a heredoc) is not a push to main.
exec python3 "$(dirname "$0")/block-force-push.py"
