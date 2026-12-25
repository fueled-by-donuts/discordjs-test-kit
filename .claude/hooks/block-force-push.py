"""Reads PreToolUse Bash JSON on stdin; exit 2 blocks. Policy: block-force-push.sh."""
import json
import os
import re
import subprocess
import sys

HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n.*?\n[ \t]*\2[ \t]*(?=\n|$|\))", re.S)
# `git push` where a command can start, so text that mentions one is skipped.
PUSH = re.compile(
    r"(?:^|[\n;&|({`!]|\b(?:do|then|else|if)\b|\b\w*sh\s+-\w*c\s+['\"])\s*"
    r"(?:(?:\w+=\S*|env|sudo|command|time|timeout\s+\S+)\s+)*"
    r"git(?P<opts>(?:\s+-[cC]\s+\S+)*)\s+push\b(?P<args>[^\n;&|)]*)"
)
PROTECTED = ("main", "master")


def block(msg):
    print("Blocked: " + msg, file=sys.stderr)
    sys.exit(2)


def current_branch(cwd, before, opts):
    for step in re.findall(r"(?:^|[\n;&|(])\s*cd\s+([^\s;&|)]+)", before) + re.findall(r"-C\s+(\S+)", opts):
        cwd = os.path.join(cwd, os.path.expanduser(step.strip("'\"")))
    r = subprocess.run(["git", "-C", cwd, "branch", "--show-current"], capture_output=True, text=True)
    return r.stdout.strip()


event = json.load(sys.stdin)
cmd = (event.get("tool_input") or {}).get("command") or ""
cmd = HEREDOC.sub(r"\3", cmd).replace("\\\n", " ")

for m in PUSH.finditer(cmd):
    args = re.sub(r"\d*>.*", "", m["args"]).replace('"', "").replace("'", "").split()
    lease = any(a.startswith("--force-with-lease") for a in args)
    plain = any(a == "--force" or re.fullmatch(r"-[a-zA-Z]*f[a-zA-Z]*", a) or a.startswith("+") for a in args)
    if not (lease or plain):
        continue
    refs = [a for a in args if not a.startswith("-")][1:]
    dest = [r.lstrip("+").split(":")[-1].replace("refs/heads/", "") for r in refs]
    if not refs or "HEAD" in dest:
        dest.append(current_branch(event.get("cwd") or ".", cmd[: m.start("args")], m["opts"]))
    if any(d in PROTECTED for d in dest) or {"--all", "--mirror"} & set(args):
        block("never force-push main/master.")
    if plain:
        block("use 'git push --force-with-lease' instead of plain --force/-f on feature branches (and never force-push main).")
