import {
  DiscordAPIError,
  DiscordjsError,
  DiscordjsTypeError,
} from "discord.js";
import { ACTIONS } from "./actions.js";
import { check } from "./check.js";
import { createWorld, Nothing, Random, type World } from "./world.js";

/** One action, with what its choices are drawn from. */
export interface Step {
  action: string;
  seed: number;
  /** The next action comes before this one is over. */
  together: boolean;
}

export interface Sequence {
  admin: boolean;
  steps: Step[];
}

/** Actions that make something others act on. Without more of these, most find nothing. */
const MAKERS = /(create|send|post|start|join|add)\w*$/i;

export function sequenceFrom(
  seed: number,
  length: number,
  names = [...ACTIONS.keys()],
): Sequence {
  const random = new Random(seed);
  const makers = names.filter((name) => MAKERS.test(name));
  const admin = random.chance(60);
  const overlap = random.chance(50) ? 40 : 0;
  return {
    admin,
    steps: Array.from({ length }, () => ({
      action: random.pick(makers.length && random.chance(40) ? makers : names),
      seed: random.int(2 ** 31),
      together: random.chance(overlap),
    })),
  };
}

/** How often each action did something, was refused, or had nothing to act on. */
export type Tally = Map<
  string,
  { done: number; refused: number; skipped: number }
>;

/** A refusal is an answer. Anything else an action throws is a bug in the kit, or here. */
const isRefusal = (error: unknown) =>
  error instanceof DiscordAPIError
    ? error.status < 500
    : error instanceof DiscordjsError ||
      error instanceof DiscordjsTypeError ||
      (error instanceof Error &&
        error.message.startsWith("discordjs-test-kit: "));

async function act(world: World, step: Step, tally?: Tally) {
  const counts = tally?.get(step.action) ?? { done: 0, refused: 0, skipped: 0 };
  tally?.set(step.action, counts);
  const failed = (error: unknown) => {
    if (error instanceof Nothing) counts.skipped++;
    else {
      counts.refused++;
      if (!isRefusal(error)) world.crashes.push(error);
    }
  };
  try {
    const result = ACTIONS.get(step.action)!(world, new Random(step.seed));
    if (!(result instanceof Promise)) return void counts.done++;
    const request = result
      .then(() => void counts.done++, failed)
      .finally(() => {
        world.open.delete(request);
        world.look();
      });
    world.open.add(request);
  } catch (error) {
    failed(error);
  }
}

/** Runs the sequence in a new server. What's wrong after it, and the kit's log of what happened. */
export async function run({ admin, steps }: Sequence, tally?: Tally) {
  const world = await createWorld(admin);
  try {
    for (const step of steps) {
      await act(world, step, tally);
      world.look();
      if (!step.together) {
        await world.settle();
        world.look();
      }
    }
    const wrong = await check(world, {
      inTurn: !steps.some((step) => step.together),
    }).catch((error: Error) => [
      // The kit's own message says what broke in it.
      ...world.mock.rest.unhandled,
      `can't read the server over REST: ${error.stack}`,
    ]);
    return { wrong, log: world.mock.journal.print() };
  } finally {
    world.mock.rest.unhandled.length = 0;
    await world.close();
  }
}

/** The shortest sequence found that still goes wrong: drops ever smaller runs of steps (ddmin). */
export async function shrink(
  sequence: Sequence,
  fails: (sequence: Sequence) => Promise<boolean>,
): Promise<Sequence> {
  let { steps } = sequence;
  for (let size = steps.length >> 1; size >= 1;) {
    let dropped = false;
    for (let at = 0; at < steps.length;) {
      const fewer = steps.toSpliced(at, size);
      if (await fails({ ...sequence, steps: fewer })) {
        steps = fewer;
        dropped = true;
      } else at += size;
    }
    if (size > 1) size >>= 1;
    else if (!dropped) break;
  }
  const inTurn = steps.map((step) => ({ ...step, together: false }));
  return (await fails({ ...sequence, steps: inTurn }))
    ? { ...sequence, steps: inTurn }
    : { ...sequence, steps };
}
