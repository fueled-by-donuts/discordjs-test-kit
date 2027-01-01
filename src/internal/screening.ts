import type { APIUser } from "discord-api-types/v10";
import { REQUIRED } from "./limits.js";
import type { DiscordMock } from "./mock.js";
import { featuresOf } from "./payloads.js";
import { respond, type RestResponse } from "./rest.js";
import type { GuildRecord } from "./state.js";

// A server that makes new members accept its rules first: Membership Screening, or member
// verification. docs.discord.food/resources/guild#member-verification-object: Guild Member Add comes
// with `pending` true, the member is "initially restricted from doing any actions in the guild", and a
// Guild Member Update brings `pending` false once they complete it. "Bot users will always bypass" it.
// Discord's support article on it can't be read by a script, so two things are inferred: that a role
// given meanwhile doesn't let them act, and that leaving is still open to them.
//
// The bot turns it on with Modify Guild Member Verification. What that answers, and when it sends a
// Guild Update, is the test guild's of 2027-01-01 (workflow run 53099014038).

/** The rules a server makes new members accept (resources/guild#member-verification-object). */
export type Screening = {
  enabled: boolean;
  version: string;
  description: string | null;
  form_fields: TermsField[];
};

type TermsField = {
  field_type: "TERMS";
  label: string;
  description: string | null;
  automations: string[] | null;
  required: boolean;
  values: string[];
};

/** Refuses what a member does in `guild` before they accept its rules. */
export function requireAcceptedRules(guild: GuildRecord, user: APIUser) {
  if (guild.members.get(user.id)?.pending)
    throw new Error(
      `discordjs-test-kit: ${user.username} can't do anything in ${guild.name} before accepting its rules: call acceptRules() first`,
    );
}

/** `user` accepts the rules of `guild`. */
export function acceptRules(
  mock: DiscordMock,
  guild: GuildRecord,
  user: APIUser,
) {
  const member = guild.members.get(user.id);
  if (!member?.pending)
    throw new Error(
      `discordjs-test-kit: ${user.username} has no rules to accept in ${guild.name}: join them with acceptedRules: false, or after the bot turned the rules on`,
    );
  member.pending = false;
  mock.announceMember(guild, member);
}

type Wrong = { code: string; message: string };
const tooLong = (value: unknown): Wrong[] =>
  String(value ?? "").length > 300
    ? [
        {
          code: "BASE_TYPE_MAX_LENGTH",
          message: "Must be 300 or fewer in length.",
        },
      ]
    : [];

const invalidForm = (errors: Record<string, unknown>): RestResponse => ({
  status: 400,
  body: { message: "Invalid Form Body", code: 50035, errors },
});

/** What's wrong with one rules field. Discord nests it in a list of its own, without the field's index. */
function fieldErrors(field: Record<string, unknown>) {
  const errors: Record<string, unknown> = {};
  const { label, values } = field;
  const labelErrors = label == null ? [REQUIRED] : tooLong(label);
  if (labelErrors.length)
    errors.label = { _errors: [{ _errors: labelErrors }] };
  if (!Array.isArray(values))
    errors.values = { _errors: [{ _errors: [REQUIRED] }] };
  else if (values.length < 1 || values.length > 16)
    errors.values = {
      _errors: [
        {
          _errors: [
            {
              code: "BASE_TYPE_BAD_LENGTH",
              message: "Must be between 1 and 16 in length.",
            },
          ],
        },
      ],
    };
  else {
    const each = values.flatMap((value, i) => {
      const wrong = tooLong(value);
      return wrong.length ? [[String(i), { _errors: wrong }]] : [];
    });
    if (each.length)
      errors.values = { _errors: [Object.fromEntries(each) as unknown] };
  }
  return Object.keys(errors).length ? errors : undefined;
}

const FIELD_TYPES = ["TERMS", "TEXT_INPUT", "PARAGRAPH", "MULTIPLE_CHOICE"];

/** The object both Routes answer: it doesn't say whether the rules are on. */
export const screeningPayload = ({
  version,
  description,
  form_fields,
}: Screening) => ({ version, description, form_fields });

/**
 * Modify Guild Member Verification, by a bot with Manage Server. Questions staff read answers to
 * (any field but TERMS) are a Gap, since approving who applies isn't modelled.
 */
export function editScreening(
  mock: DiscordMock,
  guild: GuildRecord,
  body: Record<string, unknown>,
  announce: () => void,
): RestResponse {
  const wrongDescription = tooLong(body.description);
  if (wrongDescription.length)
    return invalidForm({ description: { _errors: wrongDescription } });
  const fields = body.form_fields as Record<string, unknown>[] | undefined;
  for (const field of fields ?? []) {
    const type = String(field.field_type);
    if (!FIELD_TYPES.includes(type))
      return invalidForm({
        form_fields: {
          _errors: [
            {
              code: "MEMBER_VERIFICATION_INVALID_FIELD_TYPE",
              message: `Invalid form field type ${type}.`,
            },
          ],
        },
      });
    if (type !== "TERMS")
      return mock.rest.gap(`a member verification question of type ${type}`);
    const wrong = fieldErrors(field);
    if (wrong) return invalidForm({ form_fields: wrong });
  }

  const features = () => featuresOf(guild).join();
  const before = features();
  const now = () => new Date().toISOString().replace("Z", "+00:00");
  // That a change of `enabled` alone makes a guild without rules one with none written is inferred.
  const screening: Screening = (guild.screening ??= {
    enabled: false,
    version: now(),
    description: null,
    form_fields: [],
  });
  if (body.description !== undefined)
    screening.description = body.description as string | null;
  if (fields) {
    const sent = fields.map((field): TermsField => ({
      field_type: "TERMS",
      label: String(field.label),
      description: (field.description as string | null | undefined) ?? null,
      automations: (field.automations as string[] | null | undefined) ?? null,
      required: field.required === true,
      values: field.values as string[],
    }));
    // The same rules again keep their version, and so does a new description.
    if (JSON.stringify(sent) !== JSON.stringify(screening.form_fields)) {
      screening.form_fields = sent;
      screening.version = now();
    }
  }
  if (body.enabled !== undefined) screening.enabled = body.enabled === true;
  if (body.enabled !== undefined || features() !== before) announce();
  // docs.discord.food: turning it off approves who was still to answer, unless `bulk_action` says
  // otherwise. Not checked.
  if (body.enabled === false)
    for (const member of guild.members.values())
      if (member.pending) acceptRules(mock, guild, member.user);
  return respond.json(screeningPayload(screening));
}
