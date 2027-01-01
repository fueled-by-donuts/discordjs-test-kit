# In which order do an answer and its event reach the bot?

Measured 2027-01-01 on the test guild, for section 2 of [context.md](context.md). Three runs from GitHub
Actions ([first](https://github.com/fueled-by-donuts/discordjs-test-kit/actions/runs/53088272826),
[second](https://github.com/fueled-by-donuts/discordjs-test-kit/actions/runs/53090038286),
[third](https://github.com/fueled-by-donuts/discordjs-test-kit/actions/runs/53098025551)), through a stock
discord.js Client, one request at a time. "Answer first" means the bot's `await` went on before the event
arrived. To measure again: `gh workflow run contract.yml -f event_order=45`.

## Answer or event

The gap is the first event minus the answer, in ms: below zero, the event came first.

| Request                                  | Sent | Answer first | Gap p10 / p50 / p90 |
| ---------------------------------------- | ---- | ------------ | ------------------- |
| bulk delete                              | 43   | 43           | 124 / 148 / 202     |
| remove own reaction                      | 258  | 140          | -9 / 1 / 22         |
| delete a message                         | 258  | 114          | -12 / -1 / 20       |
| edit a message                           | 258  | 80           | -22 / -4 / 13       |
| react                                    | 258  | 72           | -28 / -7 / 11       |
| take from a member's role list (`PATCH`) | 28   | 6            | -25 / -14 / 10      |
| edit a channel                           | 86   | 18           | -34 / -13 / 7       |
| give a role to another member            | 43   | 9            | -60 / -13 / 10      |
| unpin                                    | 43   | 8            | -28 / -16 / 7       |
| add to a member's role list (`PATCH`)    | 28   | 5            | -46 / -16 / 11      |
| edit a channel's overwrite               | 43   | 7            | -24 / -12 / 1       |
| archive a thread                         | 86   | 8            | -35 / -15 / 0       |
| take the bot's own role                  | 43   | 4            | -47 / -16 / -4      |
| give the bot a role                      | 43   | 2            | -29 / -13 / -4      |
| take another member's role               | 43   | 2            | -60 / -18 / -7      |
| send a message                           | 258  | 6            | -104 / -44 / -20    |
| send through a webhook, `wait=true`      | 43   | 1            | -69 / -36 / -7      |
| send in a thread                         | 86   | 2            | -77 / -27 / -14     |
| create a channel                         | 86   | 1            | -78 / -50 / -25     |
| delete a channel                         | 86   | 1            | -137 / -63 / -32    |
| start a thread on a message              | 86   | 0            | -215 / -115 / -75   |
| start a thread without a message         | 86   | 0            | -284 / -121 / -64   |
| post in a forum                          | 86   | 0            | -203 / -82 / -44    |
| create an invite                         | 86   | 0            | -176 / -90 / -49    |
| create a role                            | 43   | 0            | -145 / -85 / -37    |
| edit a role                              | 43   | 0            | -174 / -74 / -44    |
| delete a role the bot has                | 29   | 0            | -112 / -69 / -44    |
| delete a role another member has         | 14   | 0            | -170 / -68 / -37    |
| pin                                      | 43   | 0            | -148 / -69 / -43    |

The kit sent the event about 0.3 ms before the answer, whatever the request.

## Several events from one request

| Request                                                    | Order on Discord                                                                         | The kit before            |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------- |
| start a thread on a message                                | `MESSAGE_UPDATE`, `THREAD_CREATE`, `THREAD_MEMBER_UPDATE`, `MESSAGE_CREATE`: 86 of 86    | the same                  |
| start a thread without a message                           | `MESSAGE_CREATE`, `MESSAGE_UPDATE`, `THREAD_CREATE`, `THREAD_MEMBER_UPDATE`: 86 of 86    | the same                  |
| post in a forum                                            | `THREAD_CREATE`, `THREAD_MEMBER_UPDATE`, `MESSAGE_CREATE`: 86 of 86                      | the same                  |
| pin                                                        | `CHANNEL_PINS_UPDATE`, `MESSAGE_UPDATE`, `MESSAGE_CREATE`: 26; the first two swapped: 17 | the more frequent one     |
| unpin                                                      | `CHANNEL_PINS_UPDATE`, `MESSAGE_UPDATE`: 30; swapped: 13                                 | the more frequent one     |
| delete a role somebody has                                 | `GUILD_MEMBER_UPDATE`, `GUILD_ROLE_DELETE`: 39 of 39                                     | `GUILD_ROLE_DELETE` alone |
| delete a role somebody has and a channel's overwrites name | `GUILD_MEMBER_UPDATE`, `CHANNEL_UPDATE`, `GUILD_ROLE_DELETE`: 4 of 4                     | no `GUILD_MEMBER_UPDATE`  |

## What was wrong in the kit

- A bulk delete's event came before the answer. Discord never did that.
- Deleting a role somebody has sent no `GUILD_MEMBER_UPDATE`.

Both are fixed. For every other request, the kit's order is one Discord uses, and the more frequent one,
except for taking back a reaction, where the answer came first in 54%.

## Do bots break in the other orders?

None did. A build of the kit sent the answer first for the requests that had "answer first" above, in two
modes: without sending a message, where that order is rare (2%), then with it. Role lists, webhooks, and
creating or deleting a channel were left out. 23 open-source bots that need no database ran their trial tests
once in the usual order, then twice in each mode.

| Mode                      | Bots that made such requests | Broken |
| ------------------------- | ---------------------------- | ------ |
| all but sending a message | 13                           | 0      |
| sending a message too     | 18                           | 0      |

The other 5 never made one of these requests in their tests. Six of the 23 have a failing test in the usual
order too, on causes unrelated to this. Every error the changed runs had and the usual run hadn't was
checked:

- A button that got no answer: the bot never answers the press that ends its game, whatever the order. Which
  press that is depends on the cards drawn.
- A disabled button: the order of play is drawn at random. It came back in 3 of 5 more runs in the usual order.
- A crash in a music queue: the usual run has it too.
- Two calls to outside services, which the trials block.

So a command that tries the other orders isn't worth adding. Holding every answer until the bot has answered
its interaction, tried earlier, found commands that call Discord before answering in 6 of 11 bots.

With the two fixes above and the usual order for the rest, the 23 bots give the same results as before.

## What this doesn't show

- Interactions weren't measured: replies, edits of a reply and button presses need a person.
- Requests were sent one at a time, from one place. A bot hosted elsewhere may see other gaps.
- The changed order had the event under 1 ms after the answer in most requests. On Discord it was up to 50 ms later,
  and for a bulk delete 105 to 443 ms. A bot that makes another request in that time wasn't tried.
- The trial tests were written against the usual order, and check what members see. A wrong cache that no
  reply shows would pass.
