# discordjs-test-kit

A fake Discord (REST + Gateway) that a stock discord.js bot connects to in
tests. Consumers: sin-bot and the d2armory bot.

`VISION.md` holds the product direction: the north star (a passing bot test
means the bot works on Discord), the guiding principle (test the bot as it
ships), the values (fidelity, speed, tests that read like what users do), the
non-goals and the open questions. Read it when judging whether a change serves
the project.

`GLOSSARY.md` holds the ubiquitous language (Mock, Model, Rule, Gap, Override,
Actor, Dispatch, Interaction run, …). When naming a concept, use its canonical
terms and honor its `_Avoid_` lists, in code names too.
Those terms are for code and contributor docs. The README, the docs site, the skill and
`src/index.ts`'s JSDoc are read by bot authors: write them in plain words, and don't cite ADRs
there.

**Read `docs/adr/`** before changing the area an ADR covers. If a change
contradicts one, say so explicitly rather than silently overriding it.

Before building or changing UI, read DESIGN.md.

## Stack

- TypeScript (ESM), Node 22+ (CI runs 22, 24 and 26: sin-bot is on 22, d2armory on 24, 26 is the current LTS)
- discord.js 14 as a peer dependency; `discord-api-types` for payloads; `ws`
- Vitest | Linter: OxLint | Formatter: OxFmt

## Commands

```
npm run test          # vitest run (contract scenarios run against the mock only)
npm run test:random   # 3,000 new random sequences of actions; npm test runs 20 fixed ones
npm run test:contract # mock vs the real test guild; needs DISCORD_CONTRACT_TOKEN
npm run typecheck     # tsc --noEmit
npm run lint          # oxlint
npm run lint:fix      # oxlint --fix
npm run format        # oxfmt (write)
npm run format:check  # oxfmt (check only)
```

## Layout

- `src/index.ts` — the public API: `createDiscord`, Members, `find`. The only export
- `test/api.types.ts` — type probes: misuses that must not compile
- `src/internal/mock.ts` — `createDiscordMock`, world building, Actors, built-in Routes
- `src/internal/state.ts` — the Model
- `src/internal/rest.ts` — Route matching, Overrides, the Request log, `respond.*`
- `src/internal/journal.ts`, `bot-errors.ts` — what a failed test prints, and the crashes that fail one
- `src/cli.ts` — `discordjs-test-kit check-permissions` (ADR 0009) and `check-failures` (ADR 0011);
  `src/internal/withheld.ts` takes the permission away, `failures.ts` fails the requests
- `src/internal/gateway.ts` — Sessions, identify/resume, intent-filtered Dispatches
- `src/internal/payloads.ts` — permission computation, Gateway payload builders
- `test/fixtures/bot.ts` — a small stock bot the tests drive
- `test/random-actions.test.ts`, `test/random/` — random sequences of what members and the bot do; after
  each, a stock Client's cache must equal a fetch. What the two can't agree on is in `check.ts`, with why
- `contract/` — the same bot-triggered scenarios against the mock and the test guild,
  compared by status and shape; accepted differences in `baseline.json`. `edges.json` holds
  Discord's exact answers to bad requests, and `test/discord-edges.test.ts` the mock to them. Runs nightly
  in Actions (`.github/workflows/contract.yml`); this container can't reach discord.com
- `docs/adoption.md` — what each consumer needs, checked against their repos
- `site/` — the docs site (Astro + Starlight), its own package.json. `cd site && npm ci && npm run dev`.
  Code samples are tests in `test/docs/`; the API reference is generated from `src/index.ts`

## Modelling Discord

- Every Rule cites its source next to the code: a docs.discord.food page,
  Discord's docs, or the discord.js function whose behaviour it relies on.
- A behaviour not checked against real Discord is marked "inferred, not
  checked" until a contract test covers it.
- A new Route or Dispatch comes with a test that drives it through a stock
  `Client`, never by calling the Mock's internals.
- Never answer a request with a guess. Without a Route, it's a Gap.
- How to research a Discord behaviour: `.claude/rules/research.md`.

## Done

New code has tests, and `/finish` passes. Ask first, and wait, only when a
change can't be cheaply undone (a deletion, a release or npm publish), is a
product call, or goes outside the ask. Otherwise state the plan and proceed.

## Honesty Policy

- Never say something works or is complete unless you verified it.
- If unsure, ask. Don't guess, don't take shortcuts.
- If a fix fails twice for the same issue, stop and find the root cause first.

## Git Workflow

See `.claude/rules/git-workflow.md`.

## Code Comments

- Explain WHY, not WHAT. Only when the WHY is non-obvious.
- No filler. No AI-slop comments.

## Mistakes

Record mistakes in `.claude/rules/mistakes.md`.
