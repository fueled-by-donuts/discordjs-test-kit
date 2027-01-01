# What testing research changes in the kit

Made 2026-12-31. The papers are in [tree.md](tree.md): four citation trees, 100 papers. For those
marked "text", the numbers were checked in the full text; the others were read by abstract only.

## What would find bugs the kit misses today?

### 1. Make each of the bot's requests fail, one at a time

- Filibuster starts from tests that pass and replays them with each remote call failing. It found
  every bug in its set, four of them rebuilt from talks by Audible, Expedia, Mailchimp and Netflix.
  The authors put the missing tests down to two things: they take long to write, or nobody thought of
  the failure.
  ([Meiklejohn 2021](https://doi.org/10.1145/3472883.3487005), single study on rebuilt apps, text)
- Of the catastrophic failures studied in five distributed systems, 92% came from mishandling an error
  the software had reported, and 58% could have been found by simple tests of the error handling.
  ([Yuan 2014](https://www.usenix.org/system/files/conference/osdi14/osdi14-paper-yuan.pdf), single
  study, servers and not bots, text)
- Replaying a suite with an external resource that throws detected 65% of the reported faults of that
  kind, and 77% of what it flagged had been fixed by the developers.
  ([Zhang 2012](https://doi.org/10.1109/icse.2012.6227157), single study, abstract)

**For the kit:** `check-permissions` already replays a suite with one thing taken away. The same can be
done with one request failing. Three failures differ for a bot: a 5xx (discord.js sends it again, three
times), a closed connection (the bot gets the error), and a request Discord applied whose answer was lost.
In the last one discord.js sends a reset or timed-out request again whatever its method
(`shouldRetry` in `@discordjs/rest`), so a message may be posted twice.

Filibuster's authors also found that a test's own assertions fail in those runs, so they have to be
rewritten. `check-permissions` avoids that: it judges by crashes and unanswered members, not by assertions.

### 2. Deliver events in the other orders Discord allows

- NodeRacer delays callbacks only where the program allows another order. In 159 existing tests, 8
  failed: 5 from 3 bugs, 2 flaky tests, 1 false alarm.
  ([Endo 2020](https://doi.org/10.1109/icst46399.2020.00022), single study, text)
- AjaxRacer swaps the order of answers from the server. Of its 72 reports on 20 websites, 7 were false.
  ([Adamsen 2018](https://doi.org/10.1145/3236024.3236038), single study, text)

**For the kit:** it sends its events and answers in one order, so a bot that only works in that order
passes. Both papers stay precise by using only orders that can happen. For the kit, those have to be seen
on the test guild first. An order nobody saw would be a guess.

Measured since, in [event-order.md](event-order.md): the order varies for 19 of 29 requests, and none of the
18 trial bots that made them broke in the other one.

### 3. Random actions, checked against an independent view

- A model and random action sequences found Dropbox briefly deleting a new file and bringing deleted ones
  back. Dropbox reproduced both. A failing sequence is cut down to the shortest one that still fails.
  ([Hughes 2016](https://www.cis.upenn.edu/~bcpierce/papers/mysteriesofdropbox.pdf), single study, text)
- RESTler sends sequences of requests where one uses what another made. It found 28 bugs in GitLab.
  ([Atlidakis 2019](https://doi.org/10.1109/icse.2019.00083), single study, abstract)
- In Yuan's study, 77% of the failures needed more than one event, and 90% needed three at most (text).

**For the kit:** its tests are flows somebody thought of. discord.js keeps its own copy of the server from
events alone, and REST answers from the Model. After any sequence of actions the two must agree, so the
kit can be checked this way without Discord.

## What does research say about the kit's approach?

- Mocks drift from the service they stand for, and nothing in a mocking framework keeps them equal.
  ([Solms 2016](https://doi.org/10.1145/2987491.2987534), opinion and design, abstract). The nightly
  contract run is the answer to this, so nothing changes.
- Stand-ins for a service that ignore its state answer less accurately than those that keep it.
  ([Hossain 2025](https://arxiv.org/pdf/2510.18519), preprint, abstract). This supports ADR 0002.

## Looked at and left out

- **Breaking the code on purpose to grade the tests**: done twice already, for the kit and for trial bots.
- **Flaky tests**: waiting on something asynchronous is the largest cause (45% of 161 fixes,
  [Luo 2014](https://mir.cs.illinois.edu/marinov/publications/LuoETAL14FlakyTestsAnalysis.pdf), text).
  Running under load finds more than repeating does
  ([Silva 2020](https://doi.org/10.1109/icsme46990.2020.00037), abstract). ADR 0007 came from such runs.
- **Answers with a field removed**: this closed 10 of 48 mobile apps
  ([Espinha 2014](https://arxiv.org/pdf/1407.4266), text). discord.js reads the answers for the bot, so
  this would test discord.js.

## What the papers don't answer

- None of them studies Discord bots. The searches found studies of chatbots that understand language,
  which is another problem. How often any of this breaks a bot has to be measured on the trial bots.
- Most of the mock studies are about Java unit tests, not a running stand-in for a whole service.
- The tree on event order is incomplete. A first tree on random testing went to UML state
  machines and was dropped for the one kept here.
