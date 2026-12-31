---
status: accepted
---

# A New Refusal Ships in a Minor, and the README Says So

Decided with JP 2026-12-31, for 1.0.

**The problem.** Fidelity keeps improving after 1.0: the Mock will start refusing what Discord refuses, and a test that passed goes red though its bot didn't change. ADR 0006 puts the facade under semver but says nothing about the Mock's answers. Semver leaves it to each project to declare its public API.

**The decision.** The Mock's answers aren't part of the public API. Discord decides them.

- **Patch**: isn't meant to turn a passing test red. A request the Mock wrongly refused, a crash in the kit, docs.
- **Minor**: can turn a passing test red, where Discord refuses or does something else than the Mock did. Each one is listed under "May fail tests that passed" in the changelog.
- **Major**: a name, an option or a command is removed or changed so that a test must be edited to compile or run.

The README tells bot authors this, and how to take patches only.

## Considered Options

**Patches too.** Rejected: nobody could then update without risking a red suite.

**A minor, off by default until the next major.** Rejected: a bot broken on Discord would stay green until someone opted in, and each Rule would need a switch.

**Majors only.** Rejected: a major every few weeks, or fixes held back while tests pass on bots that don't work.

## Consequences

- `^1.0.0` takes minors, so a project without a lockfile can go red on a fresh install.
- ESLint has the same policy for a fix that reports more errors: github.com/eslint/eslint#semantic-versioning-policy.
