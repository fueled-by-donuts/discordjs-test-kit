/**
 * Random sequences of what members and the bot do. discord.js builds its copy of the server from
 * gateway events alone, and a fetch reads the kit's, so after any sequence the two must agree.
 *
 * `npm run test:random` runs 3,000 new ones. RANDOM_SEED, RANDOM_SEQUENCES and RANDOM_STEPS change what
 * runs, and a failure prints the ones that bring it back.
 */
import { expect, it } from "vitest";
import { run, sequenceFrom, shrink, type Tally } from "./random/run.js";

const {
  RANDOM_SEED = "1",
  RANDOM_SEQUENCES = "20",
  RANDOM_STEPS = "40",
} = process.env;
const first =
  RANDOM_SEED === "new" ? Date.now() % 1_000_000_000 : Number(RANDOM_SEED);
const count = Number(RANDOM_SEQUENCES);
const steps = Number(RANDOM_STEPS);

/** What is wrong, without the ids and values that change between runs. */
const kindOf = (wrong: string) =>
  wrong
    .split("\n")[0]!
    .replace(/\d{15,}/g, "<id>")
    .replace(/: .* ≠ .*$/, "")
    .replace(/: \S+ in #.* has .*/, ": permissions");

async function explain(seed: number, wrong: string[]) {
  const kind = kindOf(wrong[0]!);
  const small = await shrink(sequenceFrom(seed, steps), async (sequence) =>
    (await run(sequence)).wrong.some((line) => kindOf(line) === kind),
  );
  const again = await run(small);
  return [
    `RANDOM_SEED=${seed} RANDOM_STEPS=${steps} RANDOM_SEQUENCES=1 npx vitest run test/random-actions.test.ts`,
    `Shortest sequence found, ${small.admin ? "with" : "without"} Administrator:`,
    ...small.steps.map(
      (step) =>
        `  ${step.action} (seed ${step.seed})${step.together ? ", without waiting for it" : ""}`,
    ),
    ...(again.wrong.length ? again.wrong : wrong),
    again.log,
  ].join("\n");
}

it(
  "keeps the bot's copy of the server the same as the kit's, whatever happens",
  { timeout: 60_000 + count * 2_000 },
  async () => {
    const tally: Tally = new Map();
    for (let seed = first; seed < first + count; seed++) {
      const { wrong } = await run(sequenceFrom(seed, steps), tally);
      if (wrong.length) expect.fail(await explain(seed, wrong));
    }
    if (RANDOM_SEED === "new")
      console.log(
        `${count} sequences of ${steps} from seed ${first}. Done, refused, with nothing to act on:\n${[
          ...tally,
        ]
          .map(
            ([name, { done, refused, skipped }]) =>
              `  ${name} ${done}, ${refused}, ${skipped}`,
          )
          .join("\n")}`,
      );
    // A change that leaves most actions with nothing to do would pass for the wrong reason.
    const acted = [...tally.values()].filter(({ done }) => done).length;
    if (count >= 20) expect(acted).toBeGreaterThan(70);
  },
);
