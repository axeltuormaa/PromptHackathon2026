# Version 2: what changed and why

This is a proposal for the team. It lives on the `version-2` branch of Litantti/PromptHackathon2026, and nothing in it is merged until we agree.

It builds on the Maritime pull request #1 (Dockerfile, `/health` endpoint, Live AI through the Claude subscription instead of an API key). Merge that one first.

## Why

The Atenos challenge is "See the response before you move": decisions with owners, the assumptions behind them, and tripwires that warn in time. Version 1 already played the Vireon case well: the engine, the fact traceability, the setup wizard and the tests were done. Three things would have weakened it in front of the judges:

1. "Best path" looked like the right answer, even though the top option changes with the assumptions.
2. Some "What changed" explanations pointed to the wrong cause, and the screen was heavy.
3. AI did nothing that the rules did not already do.

Version 2 targets these three.

## For the player

### Before the first decision

- **Opening briefing.** Shows the situation in four points, the proposal, and the decisions already in force with their tripwire status. It also lists tripwires that were breached before the game started (US margin 18% against a line of 24.5%, renewals 84% against 90%). These are no longer shown as if round 1 caused them.

### During the game

- **Every change shows its source.** Each meter's change is split into your decision, earlier decisions, news, agents and knock-on effects, and the parts add up. This fixes two wrong explanations:
  - In Q1, alignment −42 and Brno −50 were read as agent damage. Alignment −42 comes from the decision itself, and Brno's drop comes mostly from news in the data.
  - In Q3, renewals seemed to rise from 76% to 80% after both Juniper Reach customers left, because the quarterly renewal news resets the meter.
- **December pay card.** The data says 2027 pay can only change in the December review. Round 1 therefore has a new option: "SEA spearhead + December pay rewrite". Rewriting pay later in the year costs one quarter of friction.
- **Quarter history.** Click a played quarter to look back at it. The board shows:
  - each meter at the end of the quarter, where it started and the change;
  - the decision and the agents' reactions;
  - the domino chain and the news.

  Decision cards are locked while you look back. Esc or "Back to now" returns.
- **Call it first (optional).** Before the agents act, the team calls which agent will cost them most and which meter takes the biggest hit, with a confidence of 50, 70 or 90%. The call is scored after the reveal. This targets overconfidence, one of the biases Atenos names. The OTA book's toolkit has the same idea as its Calibration Tracker.
- **Ask an agent.** Every seat has an Ask button, for example "Tallgrass, what would stop you from cutting prices?" The agent answers in character, from its own information only, in at most three sentences. New questions need Live AI; saved answers replay in any mode.
- **Agents remember earlier quarters (Live AI).** Outside agents (competitors, regulators, customers) see only outside moves and their own. Inside agents (employees, sales, operations) also see the company's internal moves.
- **Tripwire bands.** Each tripwire shows its instrument's own band from `instruments.csv`: holding, weakened or not holding.
- **Lighter screen.**
  - Meters sit in three groups: Money, Market, and Capacity & people.
  - Index meters get plain-language hints.
  - One agent is in focus at a time while the agents act.
  - "Mood" is shown as "position".
  - The info buttons are a single circle.

### Board summary at the end

The summary now starts with what to do before committing.

- **Before you commit.** Shows the strongest version of the chosen market, the moves that help in every case, and the tripwires to fix first.
- **Compare and strengthen.** Every opening is played with every follow-up, in two worlds: a tariff deal in Q2, or no deal in 2027. The summary shows:
  - the strongest and the weakest follow-up;
  - the proposal as written;
  - whether the top option changes with the world.

  "Best path" is now called "Strongest path in this model".
- **Where the points come from.** The score difference to the strongest path, meter by meter, and as rough annual euros from the case data.
- **Tripwire audit.** For each tripwire, the audit shows:
  - whether it warned in time, and a better trigger where it did not;
  - records that said "Armed" while the data was already past the line;
  - tripwires without an owner.
- **Your calls.** Hits, average confidence, Brier score, and whether the team was over- or underconfident.
- **Decision record export.** `decisions.csv`, `assumptions.csv` and `instruments.csv` use the same columns as the Vireon case data, with a dated tripwire-status column. Everything is also available as one JSON file. Each decision carries:
  - owner, impact and reversibility;
  - rationale and expected outcome;
  - the alternative and the better tripwires.

## What the rehearsal reveals about Vireon

### Scores

All 64 paths, played with the game's own engine (rule-based):

| Opening | Weakest follow-up | Strongest follow-up | Strongest without a tariff deal |
|---|---|---|---|
| SEA spearhead | 28 | 52 | 51 |
| SEA spearhead + December pay rewrite | 45 | **58** | 56 |
| US | 38 | 56 | **60** |
| Split | 27 | 57 | 53 |

- The proposal as written (SEA spearhead → 12% tariff surcharge → hold course) scores **34**, and 28 without a tariff deal.
- The strongest path with a deal is SEA spearhead + December pay rewrite → 12% tariff surcharge → Brno temp fitters + overtime: **58**.
- Without a tariff deal, the US opening leads with 60. The top option depends on the world, which is why the summary shows both.
- Brno temp fitters + overtime is in the strongest path of every opening, in both worlds. It is a move to make in every case.
- The follow-ups move the score more than the choice of market. Split ranges from 27 to 57 depending on the follow-ups, while the strongest follow-ups of the four openings lie between 52 and 58. How the plan is executed matters more than where the money goes.

### Things the documents do not say outright

- **The incentive plan pulls away from SEA.** 5 of the 6 parts of the 2027 incentive plan pull away from SEA. The sales director's bonus pays 60% on US bookings, and new Singapore hires get no commission for 6 months. Without a pay rewrite, team alignment falls from 50 to 8 in Q1.
- **The duty tripwire never fires.** It requires a US duty below 5%, and a tariff deal returns the duty to exactly 5%. The instrument's own band says "not holding" below 6%.
- **The lost-on-price tripwire is looser than its own instrument.** The instrument's band is "not holding" below 25%; the tripwire fires only below 20%.
- **Brno's "Armed" status rests on an old reading.** The reading is 35 days old, while the cadence is 31 days. The weekly data shows 368 hours a week against a need of 462.
- **Tripwires without owners.** Five tripwires have no owner: the SEA proposal's three tripwires, its one-market-focus assumption and the budget assumption.

### In euros

- 1 percentage point of US separator margin ≈ €0.14M a year (net revenue €13.7M over the last 12 months).
- 1 percentage point of US win rate ≈ 2.2 deals ≈ €0.39M of list value a year (217 closed deals, average €182k).
- The service contracts of the four customers who asked for price protection are worth €0.54M a year. The renewal windows are worth €3.2M, €2.2M and €1.7M a year.

### Limits of the model

Say these out loud in the pitch.

- This is not a forecast. The effect sizes are documented model assumptions, listed under `rules` in the scenario.
- The AI proposes and the code sets the limits: every AI action is validated and clamped to the lever limits.
- Team alignment and Brno capacity are drivers, not outcomes. Alignment is partly counted twice, because its consequences also show up in the sales agent's actions. Do not reweight the model at the last minute; show the score breakdown instead.
- In play, the tariff deal is always announced in Q2. The prediction market gave a deal within 12 months 27% on the case date, which is why the summary also runs a world with no deal.

## Pitch (3 min)

1. **Problem (20 s):** the leadership team is about to approve the SEA proposal with €6M.
2. **Demo (90 s, saved AI run):** the decision, the agents' reactions and the domino chain. One live question to an agent.
3. **What the rehearsal revealed (40 s):** 5 of the 6 parts of the incentive plan pull away from SEA, Brno is "Armed" on an old reading, the duty tripwire does not fire even when the tariff ends, and tripwires have no owner.
4. **Outcome (30 s):** a strengthened decision (SEA + rewriting the incentive plan in December + Brno temp fitters), tripwires that actually fire, and an export to the decision ledger.

## Likely questions from the judges

- **Where do the numbers come from?** The info buttons and the Facts drawer: 193 facts from the CSV files, with the model constants listed under `rules`.
- **What does the AI do that the rules do not?** It speaks in character from its own facts, answers questions, remembers earlier quarters and reacts to situations that have no rule, within the lever limits.
- **Why 34/100?** Show the score breakdown. The better question is which conditions take 34 to 58: the same market, with 2027 pay rewritten in December, the surcharge and the Brno temps.
- **Why only three quarters?** We play from December to September, because the organisers' data covers service renewals for this period, and all four customers who asked for price protection renew within it.
- **How does a leadership team use this?** In a 60-minute meeting: the briefing; three rounds of call → decision → reveal → discussion; the board summary; and the export to the decision ledger.

## Under the hood

- `js/core/engine.js`:
  - splits each change by source (`describeChanges`);
  - instrument bands (`bandStatus`);
  - breaches that existed before the game (`breachedAtStart`).
- `js/core/summary.js`: path search across both worlds, no-regret moves, tripwire audit, euros and calibration.
- `js/core/ledger.js` (new): the decision record and the CSV export.
- `js/core/agents.js`: `previousRounds` in each agent's context.
- `game/server.py`:
  - `POST /api/ask` runs on the same `claude -p` pipeline, and answers are cached in `game/cache/`.
  - Every missing file used to crash the reply instead of returning 404. This bug is also in main.
- Scenario: new fields `briefing`, `worlds`, `money` and `ledger`, signal bands, assumption `better`, meter `hint`, and decision `owner`, `impact` and `reversibility`.
- `build_facts.py` now produces 193 facts.
- Tests: new engine checks. `node game/tests/node_shim.mjs game/tests/engine_test.mjs` runs the tests under Node, so macOS is not needed.

## Try it

```
git fetch origin pull/2/head:v2
git checkout v2
python3 game/server.py        # http://localhost:8000
```

Rule-based play needs nothing else. Live AI and Ask need Claude Code installed and logged in (`claude`). The generated `vireon.json` and `facts.json` are committed, so `build_facts.py` is only needed after a change to the data or the rules.

## Left out on purpose

- Splitting the competitors into three separate agents.
- A real-time mode where every member of the leadership team answers on their own device.
- AI-generated scenarios from free text.
- Reweighting the model.

## Still open

- Record a real Live AI run into `game/cache/`, so the demo can replay it offline.
- Test Ask an agent with a real Claude login. So far it has been tested with a mock.
- Check in real Live AI runs:
  - whether the legislation agent announces the tariff deal (`deal_live`) too early;
  - whether agents still reach for the maximum effect on their levers.
- The rationale in the decision record is template text. It could be written by AI.
