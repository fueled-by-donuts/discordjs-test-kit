/**
 * Runs the same bot-triggerable scenarios against the mock and, when DISCORD_CONTRACT_TOKEN is
 * set, against the real test guild, then compares response statuses and shapes.
 *
 * A status or error-code difference always fails: the mock answered the bot differently,
 * and that's never accepted unreviewed. Shape differences can be accepted in baseline.json.
 * A new one fails the run; so does a baseline entry that no longer occurs, so the baseline
 * only shrinks. UPDATE_BASELINE=1 rewrites it from the current run's shape differences.
 *
 * A second pass runs admin-scenarios.ts as a second bot invited with moderation permissions
 * (ADMIN_INVITE_PERMISSIONS), when DISCORD_CONTRACT_ADMIN_TOKEN is set, against
 * baseline-admin.json. The first bot keeps its narrow invite so its refusals stay checked.
 *
 * edge-scenarios.ts is compared differently: edges.json holds Discord's answers, message included.
 * A run here checks Discord still gives them, and test/discord-edges.test.ts that the mock does.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { runAccessScenarios } from "./access-scenarios.js";
import { runAdminScenarios } from "./admin-scenarios.js";
import type { Answers } from "./edge-kit.js";
import { runAdminEdgeScenarios, runEdgeScenarios } from "./edge-scenarios.js";
import edges from "./edges.json" with { type: "json" };
import { runMessageScenarios } from "./message-scenarios.js";
import { runRefusalScenarios } from "./refusal-scenarios.js";
import { runRoleScenarios } from "./role-scenarios.js";
import {
  firstDispatches,
  runScenarios,
  type Observation,
} from "./scenarios.js";
import { describe as describeDiff, diffShapes, shapeOf } from "./shape.js";
import {
  ADMIN_INTENTS,
  ADMIN_INVITE_PERMISSIONS,
  discordTarget,
  mockTarget,
  type Target,
} from "./targets.js";

const TOKEN = process.env.DISCORD_CONTRACT_TOKEN;
const GUILD = process.env.DISCORD_CONTRACT_GUILD ?? "1572343051337342976";
const BASELINE = new URL("./baseline.json", import.meta.url);
const REPORT = new URL("./report.json", import.meta.url);
/** The second contract bot, invited with moderation permissions. */
const ADMIN_TOKEN = process.env.DISCORD_CONTRACT_ADMIN_TOKEN;
const ADMIN_BASELINE = new URL("./baseline-admin.json", import.meta.url);
const ADMIN_REPORT = new URL("./report-admin.json", import.meta.url);

const EDGES = new URL("./edges.json", import.meta.url);
const EDGE_REPORT = new URL("./report-edges.json", import.meta.url);

const targets: Target[] = [];
afterAll(async () => {
  for (const t of targets) await t.close();
});

async function observe(target: Target) {
  targets.push(target);
  const responses = {
    ...(await runScenarios(target)),
    ...(await runRoleScenarios(target)),
    ...(await runMessageScenarios(target)),
    ...(await runAccessScenarios(target)),
    ...(await runRefusalScenarios(target)),
  };
  return { responses, dispatches: await dispatchesOf(target) };
}

async function observeAdmin(target: Target) {
  targets.push(target);
  const responses = await runAdminScenarios(target);
  return { responses, dispatches: await dispatchesOf(target) };
}

async function dispatchesOf(target: Target) {
  // Let the gateway deliver what the steps caused.
  await new Promise((r) => setTimeout(r, 1_000));
  return firstDispatches(target);
}

describe("scenarios against the mock", () => {
  it("run end to end, with no Gaps", async () => {
    const { responses } = await observe(await mockTarget());
    const statuses = Object.fromEntries(
      Object.entries(responses).map(([k, v]) => [k, v.status]),
    );
    expect(statuses).toEqual({
      gatewayBot: 200,
      gateway: 200,
      usersMe: 200,
      getUser: 200,
      getApplication: 200,
      unknownChannel: 404,
      createChannel: 201,
      sendMessage: 200,
      listMessages: 200,
      startThread: 201,
      editMessage: 200,
      getMessage: 200,
      deleteThread: 200,
      deleteThreadWithoutManageChannels: 200,
      pinMessage: 403,
      listPins: 200,
      listPinsLegacy: 200,
      react: 204,
      listReactions: 200,
      removeUserReaction: 204,
      removeEmojiReactions: 204,
      removeOwnReaction: 204,
      removeAllReactions: 204,
      bulkDeleteTooFew: 400,
      bulkDelete: 204,
      deleteMessage: 204,
      editChannel: 200,
      editTopicTooLong: 400,
      editSlowmodeTooHigh: 400,
      replyToUnknownMessage: 400,
      threadNameTooLong: 400,
      createThread: 201,
      joinThread: 204,
      getThreadMember: 200,
      listThreadMembers: 200,
      activeThreads: 200,
      leaveThread: 204,
      addThreadMemberById: 204,
      removeThreadMemberById: 204,
      archiveThread: 200,
      publicArchivedThreads: 200,
      joinedPrivateArchivedThreads: 200,
      listRoles: 200,
      sendComponentsV2: 200,
      sendTyping: 204,
      sendPoll: 200,
      expirePoll: 200,
      pollVoters: 200,
      expireNonPoll: 400,
      sendComponentsV2WithContent: 400,
      typing: 204,
      sendTooManyEmbeds: 400,
      sendEmbedTitleTooLong: 400,
      pollTooManyAnswers: 400,
      pollTooLong: 400,
      sendTooLong: 400,
      sendPollWithoutAnswers: 400,
      listReactionsWithoutHistory: 403,
      bulkDeleteDuplicate: 400,
      pollWithButton: 200,
      pollRemoveButtons: 200,
      pollEditContent: 200,
      sendButtons: 200,
      createChannelSpaced: 201,
      channelNameTrimmed: 1,
      createChannelNameTooLong: 400,
      createEmoji: 201,
      getEmoji: 200,
      editEmoji: 200,
      deleteEmoji: 204,
      createSound: 201,
      getSound: 200,
      editSound: 200,
      botVoiceStateInVoice: 200,
      botVoiceStateById: 200,
      sendSoundboardSound: 204,
      setVoiceStatus: 204,
      clearVoiceStatus: 204,
      deleteSound: 204,
      setOwnNickname: 200,
      getBotMember: 200,
      listMembers: 200,
      setOwnNicknameById: 403,
      searchMembers: 200,
      listGuildChannels: 200,
      listGuilds: 200,
      getGuild: 200,
      renameGuild: 403,
      createInvite: 200,
      inviteReused: 1,
      getInvite: 200,
      listChannelInvites: 200,
      listGuildInvites: 403,
      deleteInvite: 200,
      inviteOver7Days: 400,
      unknownInvite: 404,
      botVoiceState: 404,
      listScheduledEvents: 200,
      listEmojis: 200,
      listAutoModRules: 403,
      pruneCount: 403,
      unknownEmoji: 404,
      listStickers: 200,
      createSticker: 201,
      getGuildSticker: 200,
      getSticker: 200,
      editSticker: 200,
      sendSticker: 200,
      deleteSticker: 204,
      editBotUser: 200,
      editApplication: 200,
      setAppIcon: 200,
      appIconIsAvatar: 1,
      appIconKeepsHash: 1,
      badAppIcon: 400,
      cutAppIcon: 400,
      avatarNotImageData: 200,
      avatarNotImageDataKept: 1,
      avatarEmpty: 200,
      avatarEmptyKept: 0,
      avatarBroken: 200,
      avatarBrokenKept: 0,
      clearAppIcon: 200,
      openDm: 200,
      channelMemberPermissions: 200,
      channelRolePermissions: 200,
      guildMemberPermissions: 200,
      guildRolePermissions: 200,
      unknownMemberPermissions: 404,
      unknownRolePermissions: 404,
      unknownChannelMemberPermissions: 404,
      voiceRegions: 200,
      guildVoiceRegions: 200,
      defaultSounds: 200,
      oauthApplication: 200,
      welcomeScreen: 404,
      editWelcomeScreen: 403,
      onboarding: 200,
      editOnboarding: 403,
      vanityUrl: 403,
      integrations: 403,
      deleteIntegration: 404,
      memberVerification: 403,
      editMemberVerification: 403,
      incidentActions: 403,
      widgetPng: 404,
      roleConnectionMetadata: 200,
      editRoleConnectionMetadata: 200,
      skus: 200,
      entitlements: 200,
      unknownEntitlement: 404,
      deleteUnknownEntitlement: 404,
      consumeUnknownEntitlement: 404,
      createEntitlementUnknownSku: 400,
      unknownSkuSubscriptions: 404,
      setOwnNickLegacy: 200,
      addExistingMember: 403,
      unknownScheduledEvent: 404,
      widgetSettings: 403,
      widgetJson: 403,
      preview: 200,
      unknownSticker: 404,
      listTemplates: 403,
      createTemplate: 403,
      unknownTemplate: 404,
      listSoundboardSounds: 200,
      roleMemberCounts: 200,
      listAppEmojis: 200,
      createAppEmoji: 201,
      getAppEmoji: 200,
      editAppEmoji: 200,
      deleteAppEmoji: 204,
      archivedPrivateThreads: 403,
      channelPositions: 204,
      createScheduledEvent: 200,
      eventSkipsToCompleted: 400,
      getScheduledEvent: 200,
      eventUsers: 200,
      cancelScheduledEvent: 200,
      deleteScheduledEvent: 204,
      listCommandPermissions: 200,
      createGuildCommand: 201,
      listGuildCommands: 200,
      getGuildCommand: 200,
      editGuildCommand: 200,
      bulkGuildCommands: 200,
      deleteGuildCommand: 204,
      createGlobalCommand: 201,
      listGlobalCommands: 200,
      getGlobalCommand: 200,
      editGlobalCommand: 200,
      bulkGlobalCommands: 200,
      deleteGlobalCommand: 204,
      appCommandPermissions: 404,
      createWebhook: 403,
      listGuildWebhooks: 403,
      auditLog: 403,
      denySendMessages: 204,
      sendWithoutPermission: 403,
      typingWithoutSend: 403,
      deleteOverwrite: 204,
      createRole: 200,
      createdRolePosition: 1,
      getRole: 200,
      overwriteGrantingUnheld: 403,
      editRole: 200,
      addRoleToBot: 204,
      removeRoleFromBot: 204,
      rolePositions: 200,
      roleOntoBotTop: 200,
      deleteRole: 204,
      deleteChannel: 200,
      // role-scenarios.ts
      newRolesAnnounceOthers: 0,
      newRolesOrder: 3219,
      moveRole: 200,
      moveRoleAnnounces: 319,
      moveRoleOrder: 2319,
      moveRoleAboveBot: 400,
      moveBotRole: 200,
      moveBotRoleAnnounces: 9,
      roleColors: 1,
      roleColor: 1,
      // message-scenarios.ts
      pingByDefault: 200,
      pingByDefaultReach: 111,
      pingNobodyReach: 0,
      pingUsersReach: 10,
      pingRepliedUserOnlyReach: 0,
      pingEmptyAllowedReach: 0,
      pingInTextDisplayReach: 111,
      componentsV2WithoutFlag: 400,
      pingConflict: 400,
      pingUnknownKind: 400,
      pingWithoutMentionEveryoneReach: 10,
      editAddsPings: 200,
      editAddsPingsReach: 111,
      editSameTextReach: 111,
      reply: 200,
      replyReach: 10,
      replyToMissing: 200,
      replyWithoutHistory: 403,
      sendNothing: 400,
      sendBlank: 400,
      editIntoNothing: 400,
      embedEmpty: 400,
      embedBadUrl: 400,
      embedBadImage: 400,
      embedNull: 400,
      componentNull: 400,
      attachmentNull: 400,
      editEmbedsNullKeeps: 1,
      editEmbedsNullEdits: 0,
      editContentNull: 1,
      sendFile: 200,
      editReplacesFile: 1,
      editRemovesFile: 0,
      sendImageInEmbed: 200,
      sendImageInEmbedFiles: 0,
      sendFileWithoutAttachFiles: 403,
      editFileWithoutAttachFiles: 403,
      fileTypesKnown: 1,
      sendNonce: 200,
      nonceReturnsFirst: 1,
      nonceTooLong: 400,
      ttsWithoutPermission: 0,
      sendStandardSticker: 200,
      sendUnknownSticker: 400,
      standardStickersKnown: 1,
      forward: 200,
      forwardWithContent: 400,
      forwardFromUnknownChannel: 404,
      editForward: 400,
      createForum: 201,
      forumPost: 201,
      forumPostMessageCount: 0,
      forumPostReach: 10,
      // access-scenarios.ts
      accessGainedEvents: 3,
      accessLostByOverwriteEvents: 1,
      accessLostEvents: 1,
      archivedDelete: 400,
      archivedEdit: 400,
      archivedReact: 400,
      archivedTyping: 204,
      categoryChangeEvents: 3,
      categoryChangeLeavesUnsynced: 0,
      categoryChangeReachesOwn: 2,
      categoryChangeReachesSynced: 2,
      categoryChangeStillReachesSynced: 192,
      childClearsDenied: 403,
      childDeniesHeld: 204,
      childDeniesUnheld: 403,
      childKeepsDenied: 204,
      childLiftsDenied: 403,
      childMadeWithUnheld: 201,
      childMadeWithout: 201,
      childPatchKeeps: 200,
      childPatchLifts: 200,
      createHidden: 201,
      customReaction: 200,
      customReactionEvents: 2,
      customReactionHasId: 1,
      editEmbedWithoutEmbedLinks: 200,
      editWithoutSendMessages: 200,
      embedWithoutEmbedLinks: 403,
      getLeftPrivateThread: 403,
      hiddenChannelEvents: 2,
      hiddenDelete: 403,
      hiddenEdit: 403,
      hiddenGet: 403,
      hiddenListed: 0,
      hiddenReact: 403,
      hiddenSend: 403,
      hiddenThreadsListed: 2,
      leavePrivateThread: 204,
      listCustomReaction: 200,
      moveHidden: 204,
      moveSynced: 200,
      moveWithUnheld: 200,
      newInCategoryEmptyOverwrites: 1,
      newInCategoryOverwrites: 1,
      reactCustom: 204,
      rejoinPrivateThread: 403,
      removeCustomReaction: 204,
      sendInLeftPrivateThread: 403,
      systemMessagesInChannel: 28281010,
      systemMessagesInStarted: 31,
      systemMessagesInThread: 14101010,
      systemMessagesList: 200,
      systemMessagesThreadList: 200,
      textWithEmbedWithoutEmbedLinks: 200,
      threadEditWithoutSendInThreads: 200,
      threadEmbedWithoutSendMessages: 200,
      threadOnMessageEvents: 4,
      threadRenameWithoutSendInThreads: 403,
      threadRenamedEvents: 3,
      threadSendWithoutSendInThreads: 403,
      threadSendWithoutSendMessages: 200,
      threadStartedEvents: 4,
      threadTypingWithoutSendInThreads: 403,
      unarchiveWithoutSendInThreads: 403,
      unarchiveWithoutSendMessages: 200,
      ownThreadReopenWithFlags: 200,
      ownThreadSameSettings: 200,
      ownThreadSlowmode: 403,
      ownThreadSlowmodeTooLong: 400,
      ownThreadLock: 200,
      ownThreadLocked: 1,
      voiceChatSend: 200,
      voiceChatRead: 200,
      voiceChatThread: 400,
      connectLostEvents: 1,
      noConnectGet: 403,
      noConnectListed: 1,
      noConnectSend: 403,
      noConnectRead: 403,
      noConnectReadOne: 403,
      noConnectEdit: 403,
      noConnectReact: 403,
      noConnectDeleteMessage: 403,
      noConnectRename: 403,
      noConnectAllowSelf: 403,
      noConnectOverwrites: 403,
      noConnectStatus: 403,
      noConnectInvite: 200,
      noConnectMove: 204,
      noConnectDelete: 403,
      ownLockedDuration: 403,
      ownLockedSend: 403,
      ownLockedEdit: 200,
      ownLockedArchive: 403,
      ownLockedReopen: 200,
      ownThreadUnlock: 403,
      ownThreadUnlocked: 1,
      ownThreadReopenUnlock: 403,
      ownThreadClose: 200,
      ownClosedSend: 403,
      ownClosedEdit: 400,
      ownClosedReopen: 403,
      publicThreadInvitable: 400,
      textThreadPin: 400,
      ownPostPin: 403,
      forumTags: 200,
      forumTagTwice: 400,
      forumTagNameless: 400,
      forumTagLong: 400,
      forumTagBadEmoji: 400,
      forumTagNoSuchEmoji: 400,
      forumTooManyTags: 400,
      forumSettings: 200,
      forumBadLayout: 400,
      stageOutsideCommunity: 400,
      // refusal-scenarios.ts
      createAnnouncementChannel: 400,
      deletePost: 200,
      deletePostCount: 0,
      deleteThreadEmptied: 200,
      deleteThreadEmptiedCount: 0,
      deleteThreadRenamed: 403,
      deleteThreadRenamedCount: 1,
      deleteThreadWrittenIn: 403,
      deleteThreadWrittenInCount: 1,
      forumPostWithoutSend: 403,
      nickByIdTooLong: 400,
      nickLegacyTooLong: 400,
      nickTooLong: 400,
      noHistoryArchived: 403,
      noHistoryGet: 403,
      noHistoryPin: 403,
      noHistoryPins: 200,
      noHistoryPublish: 403,
      noHistoryReact: 204,
      noSendPublish: 403,
      reactWithoutAddReactions: 403,
      sendNothingToCategory: 400,
      sendNothingToForum: 400,
      sendToCategory: 400,
      sendToCategoryWithoutSend: 400,
      sendToForum: 400,
      sendToForumWithoutSend: 400,
      threadNameEmpty: 400,
      threadRenameBlank: 200,
      threadRenameEmpty: 200,
      threadRenameEmptyKeeps: 1,
      threadRenameEmptyNotices: 0,
      threadRenameTooLong: 400,
      voicePinWithoutPin: 400,
    });
    expect(responses.sendWithoutPermission!.body).toMatchObject({
      code: 50013,
    });
  }, 20_000);
});

interface Observed {
  responses: Record<string, Observation>;
  dispatches: Record<string, unknown>;
}

/**
 * Fails on any status or code difference, and on a shape difference that isn't in `baselineFile`
 * or a baseline entry that no longer occurs.
 */
function agree(
  discord: Observed,
  mock: Observed,
  baselineFile: URL,
  reportFile: URL,
) {
  const differences: string[] = [];
  const statusDifferences: string[] = [];
  const compare = (
    section: string,
    a: Record<string, unknown>,
    b: Record<string, unknown>,
  ) => {
    for (const key of Object.keys(a).sort()) {
      if (!(key in b)) {
        differences.push(`${section}.${key}: Discord has it, mock doesn't`);
        continue;
      }
      for (const d of diffShapes(shapeOf(a[key]), shapeOf(b[key])))
        differences.push(`${section}.${key}.${describeDiff(d)}`);
    }
  };
  const statusOf = (r: Record<string, Observation>) =>
    Object.fromEntries(
      Object.entries(r).map(([k, v]) => [
        k,
        {
          status: v.status,
          // An error's code is a number; an invite's `code` is its string id, not compared.
          code: (({ code }) => (typeof code === "number" ? code : null))(
            (v.body ?? {}) as { code?: unknown },
          ),
        },
      ]),
    );
  for (const [key, real] of Object.entries(statusOf(discord.responses))) {
    const ours = statusOf(mock.responses)[key];
    if (JSON.stringify(real) !== JSON.stringify(ours))
      statusDifferences.push(
        `status.${key}: Discord ${JSON.stringify(real)}, mock ${JSON.stringify(ours)}`,
      );
  }
  compare(
    "rest",
    Object.fromEntries(
      Object.entries(discord.responses).map(([k, v]) => [k, v.body]),
    ),
    Object.fromEntries(
      Object.entries(mock.responses).map(([k, v]) => [k, v.body]),
    ),
  );
  compare("gateway", discord.dispatches, mock.dispatches);
  // An event the mock sends and Discord doesn't would let a bot's handler run in tests only.
  for (const t of Object.keys(mock.dispatches).sort())
    if (!(t in discord.dispatches))
      differences.push(`gateway.${t}: mock sends it, Discord doesn't`);

  writeFileSync(
    reportFile,
    JSON.stringify({ statusDifferences, differences, discord, mock }, null, 2),
  );
  // The report artifact holds everything; the log gets the summary so it's readable
  // without downloading.
  console.log(
    JSON.stringify(
      {
        statuses: {
          discord: statusOf(discord.responses),
          mock: statusOf(mock.responses),
        },
        discordDispatches: Object.keys(discord.dispatches),
        statusDifferences,
        differences,
      },
      null,
      2,
    ),
  );
  if (process.env.UPDATE_BASELINE)
    writeFileSync(baselineFile, JSON.stringify(differences, null, 2) + "\n");
  expect(statusDifferences).toEqual([]);
  if (process.env.UPDATE_BASELINE) return;
  const baseline: string[] = existsSync(baselineFile)
    ? JSON.parse(readFileSync(baselineFile, "utf8"))
    : [];
  expect({
    new: differences.filter((d) => !baseline.includes(d)),
    fixed: baseline.filter((d) => !differences.includes(d)),
  }).toEqual({ new: [], fixed: [] });
}

describe("admin scenarios against the mock", () => {
  it("run end to end, with no Gaps", async () => {
    const { responses } = await observeAdmin(
      await mockTarget(ADMIN_INVITE_PERMISSIONS, ADMIN_INTENTS),
    );
    const statuses = Object.fromEntries(
      Object.entries(responses).map(([k, v]) => [k, v.status]),
    );
    expect(statuses).toEqual({
      banOwner: 403,
      bulkBanOwner: 400,
      createAutomodRule: 200,
      createTemplate: 200,
      createWebhook: 200,
      deleteAutomodRule: 204,
      deleteChannel: 200,
      deleteTemplate: 200,
      deleteWebhook: 204,
      deleteWebhookMessage: 204,
      deleteWebhookWithToken: 204,
      editAutomodRule: 200,
      editTemplate: 200,
      editWebhook: 200,
      editWebhookMessage: 200,
      editWebhookWithToken: 200,
      editWidgetSettings: 200,
      executeWebhook: 200,
      getAutomodRule: 200,
      getWebhook: 200,
      getWebhookMessage: 200,
      getWebhookWithToken: 200,
      getWidgetSettings: 200,
      hookArchivedAfter: 0,
      hookArchivedDelete: 204,
      createDenyingManageRoles: 403,
      createDenyingSend: 201,
      moveBelowZero: 400,
      positionBelowZero: 400,
      textUserLimit: -1,
      textWithVoiceFields: 201,
      voiceBitrateTooHigh: 400,
      voiceBitrateTooLow: 400,
      voiceCreate: 201,
      voiceEdit: 200,
      voiceEditedPosition: 41,
      voiceEditedVideoQuality: 1,
      voiceLimitTooHigh: 400,
      voiceNullLimit: 200,
      voicePosition: 40,
      voiceQualityUnknown: 400,
      voiceRegionUnknown: 400,
      voiceVideoQuality: 2,
      hookArchivedEdit: 200,
      hookArchivedSend: 200,
      hookForumBadTag: 200,
      othersThreadSame: 200,
      othersThreadRename: 403,
      othersThreadArchive: 403,
      othersThreadLock: 403,
      othersThreadDuration: 403,
      unknownAutoModRule: 404,
      editUnknownAutoModRule: 404,
      deleteUnknownAutoModRule: 404,
      hookForumBoth: 400,
      hookForumLongName: 400,
      hookForumNothing: 400,
      hookForumPost: 200,
      hookForumPostEvents: 12,
      hookForumPostOwner: 1,
      hookForumPostMembers: 0,
      hookForumPostStarts: 1,
      hookForumReply: 200,
      hookLockedArchivedAfter: 0,
      hookLockedArchivedSend: 200,
      hookLockedSend: 200,
      hookNoThread: 400,
      hookOtherThread: 400,
      hookPrivateThread: 200,
      hookThread: 200,
      hookThreadDelete: 204,
      hookThreadDeleteWithout: 404,
      hookThreadEdit: 200,
      hookThreadEditWithout: 404,
      hookThreadGet: 200,
      hookThreadGetWithout: 404,
      hookThreadIsThere: 1,
      hookThreadNameInText: 400,
      listAutomodRules: 200,
      listBans: 200,
      listChannelWebhooks: 200,
      listGuildWebhooks: 200,
      listPins: 200,
      listTemplates: 200,
      lockPermissionsByEdit: 200,
      lockPermissionsByPosition: 403,
      moveIntoCategory: 204,
      pinMessage: 204,
      pinMessageLegacy: 204,
      pinnedNotices: 1,
      pruneCount: 200,
      syncTemplate: 200,
      unknownBan: 404,
      unpinMessage: 204,
      unpinMessageLegacy: 204,
      webhookFile: 200,
      webhookNothing: 400,
      webhookPingNobodyReach: 0,
      webhookPingReach: 10,
      webhookRefusedName: 400,
      webhookAvatar: 200,
      webhookAvatarKept: 1,
      webhookAvatarOnMessage: 1,
      webhookAvatarBroken: 200,
      webhookAvatarBrokenKept: 0,
      webhookAvatarRemoved: 0,
      threadSlowmode: 403,
      privateThreadInvitable: 200,
      pinPost: 403,
      pinPostFlags: 0,
      archivePinnedPost: 200,
      archivePinnedPostFlags: 0,
      reopenPostPinned: 403,
      reopenPostPinnedFlags: 0,
      nickOwnerTooLong: 400,
      noHistoryPin: 403,
      noHistoryUnpin: 403,
      othersThreadDelete: 403,
      timeoutOwnerTooLong: 400,
      voicePin: 400,
      voiceUnpin: 400,
    });
  }, 20_000);
});

describe.skipIf(!TOKEN)("mock against real Discord", () => {
  it(
    "agrees on statuses, error codes and shapes",
    // About two minutes on a quiet day; each 429 can wait up to 3 retries, and a timeout skips the cleanup.
    { timeout: 360_000 },
    async () => {
      const discord = await observe(await discordTarget(TOKEN!, GUILD));
      const mock = await observe(await mockTarget());
      agree(discord, mock, BASELINE, REPORT);
    },
  );
});

describe.skipIf(!ADMIN_TOKEN)("admin bot: mock against real Discord", () => {
  it(
    "agrees on statuses, error codes and shapes",
    { timeout: 360_000 },
    async () => {
      const real = await discordTarget(ADMIN_TOKEN!, GUILD, ADMIN_INTENTS);
      const discord = await observeAdmin(real);
      // The mock bot gets the real one's role permissions, whatever the invite granted.
      const mock = await observeAdmin(
        await mockTarget(real.botRolePermissions, ADMIN_INTENTS),
      );
      agree(discord, mock, ADMIN_BASELINE, ADMIN_REPORT);
    },
  );
});

describe.skipIf(!TOKEN || !ADMIN_TOKEN)("Discord's recorded answers", () => {
  it(
    "are still the ones it gives",
    // Both bots at once. Each stops asking after four and a half minutes, then cleans up.
    { timeout: 360_000 },
    async () => {
      const bot = await discordTarget(TOKEN!, GUILD);
      targets.push(bot);
      const admin = await discordTarget(ADMIN_TOKEN!, GUILD, ADMIN_INTENTS);
      targets.push(admin);
      const sorted = (answers: Answers) =>
        Object.fromEntries(Object.entries(answers).sort());
      const [botAnswers, adminAnswers] = await Promise.all([
        runEdgeScenarios(bot),
        runAdminEdgeScenarios(admin),
      ]);
      const now = { bot: sorted(botAnswers), admin: sorted(adminAnswers) };
      const text = JSON.stringify(now, null, 2) + "\n";
      writeFileSync(EDGE_REPORT, text);
      if (process.env.UPDATE_BASELINE) writeFileSync(EDGES, text);
      else expect(now).toEqual(edges);
    },
  );
});
