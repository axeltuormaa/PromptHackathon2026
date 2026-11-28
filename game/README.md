# Strategic Response Simulation: six agents

A local, browser-based game for the Atenos challenge *"See the response before you move"*. A leadership team makes one big
decision per round and watches **six agents react, each in its own interest and each building on what the agents before it
just did**, so effects compound: a rival cuts price → the sales team discounts → margin falls → finance tightens approvals.
After three or four rounds a board summary opens with **three things to do before committing**, compares every opening with every
follow-up in two worlds (**compare and strengthen**), audits whether the plan's tripwires would have warned in time, and names the
chain reaction that hurt most, the agent that gained most at the team's expense, what nobody saw coming, signals to watch and
decision points. The outcome downloads as a **decision record** in the case data's own schema (decisions, assumptions, instruments).

It works for **any company**: everything about a company lives in a *scenario* JSON file. Three presets are included:

| Preset | What it is |
|---|---|
| **Vireon** | Built from `vireon-data/*.csv` by `build_facts.py`: where the EUR 6M spearhead budget goes while a US tariff bites. Six agents filled from the data, hand-written rule tables |
| **Nordlys Payroll** | Fictional SaaS company entering Germany (stored as a setup-wizard draft) |
| **Harbor & Pine Grocers** | Fictional grocery chain raising prices after a supplier cost shock (wizard draft) |

…or click **Set up your own company** and fill in the eight-step wizard (about ten minutes; only a name and a question are required).

## Run it

Static, offline, no API key, no npm, no CDN:

```bash
python3 game/build_facts.py                 # rebuilds game/data/facts.json and game/scenarios/vireon.json from vireon-data/
python3 -m http.server -d game 8000         # then open http://localhost:8000
```

With the optional live-AI mode (standard library only; uses your Claude subscription through the Claude Code CLI, no API key):

```bash
claude                                      # log in once with your Claude account (Pro/Max), then /exit
python3 game/server.py                      # serves the game, proxies /api/agent and /api/ask via `claude -p`; http://localhost:8000
```

Then open **Settings** (slider icon, top right) and choose **Live AI**. See *Live AI mode* below.

Handy URLs for demos: `?scenario=vireon&auto=proposed` (plays the proposal as written), `?scenario=vireon&auto=best` (plays the best
path the search finds), `?scenario=nordlys&auto=first`, `?wizard=minimal` (fills only the required wizard fields and plays).

## The loop (this is the whole game)

```
Before round 1     an opening briefing: the situation, the proposal, decisions already in force and tripwires already broken
Round N
 0. CALL IT       optional: the team calls who will cost them most and which meter takes the biggest hit, with a confidence
 1. DECISION      the player picks ONE card from 2–4 options
 2. REACTIONS     the six agents act in a fixed order. Each acts in its OWN interest, sees the world state plus the actions
                  already taken this round by earlier agents, and can build on them
 3. WORLD UPDATE  deterministic code applies the agents' effects to the meters (clamped to each lever's limits), then the
                  scenario's world rules (e.g. "finance tightens approvals"), tripwire alerts and end-of-round events
 4. NEW SITUATION a short "what changed" summary, tripwire alerts, the domino chain, then a NEW decision whose cards depend on
                  what the agents did: some appear, some disappear
```

| # | Agent (fixed slot) | Side | Goal | Levers |
|---|---|---|---|---|
| 1 | **Competitors** | outside | win share, protect own margin | match/undercut price, shorten lead times, poach key accounts, copy the move |
| 2 | **Legislation / regulators** | outside | protect local industry and the public interest | tariffs, local-content rules, approvals, investigations, delays |
| 3 | **Customers** | outside | lowest total cost and supply security | ask for price protection, demand discounts, switch supplier, follow a large customer, delay orders |
| 4 | **Employees** | inside | job security, pay, workload | resign, move teams, slow down, leak rumours, refuse relocation (key people take skills with them) |
| 5 | **Sales teams** | inside | maximise their own bonus under the CURRENT incentive plan | discount to hit volume, chase the best-paid market, ignore the one that doesn't pay, sandbag forecasts |
| 6 | **Operations** | inside | protect capacity, service quality, delivery promises | re-allocate hours and engineers, refuse new load, delay shipments, cut service coverage |

An agent never helps the player out of loyalty. Agents that act later can read the actions of earlier ones (customers see the
rival's price cut; sales see the customers' discount demand; operations see sales' discount and the employees' resignation).
Agents also read the **previous** round (`agentLast` conditions), but a `reactsTo` arrow only ever points at an agent that already
acted *this* round (or at the player).

## Using it

- **Main screen:** the six agents sit at a table, three **outside** the company and three **inside**. Each seat has an icon, a name, a **position** bar (the agent's score: how well the game is going for it) and a speech bubble. After you decide, the agents flip one at a time; a thin arrow and a "reacting to …" line show who they react to. Each bubble holds a headline, one quote and meter chips. ⓘ on a bubble shows *why it benefits them*, its objective, the lever and its limits, the source (rule, template, AI) and the facts used.
- **Domino chain:** a strip below the table summarises the round as a short sequence of icons (rival cuts price → sales discount → finance tightens approvals → win rate −5).
- **Decision panel:** two to four cards, each with a cost and a one-line description. ⓘ shows the expected *direction* of the effects and which agents are likely to push back. It never reveals exact outcomes. Cards that appeared because of what the agents did carry a **new** badge.
- **Before you decide:** until round 1 is played, the *What changed* panel holds the opening briefing (`briefing` in the scenario): the situation in four points, the proposal, the decisions already in force with their tripwire status, and the tripwires already breached before the first decision (so they are not read as round-1 consequences).
- **What changed:** every meter's change is split by source (*your decision · earlier decisions · news · agents · knock-on*), so a new quarter that resets a number is not read as the agents' doing. *Biggest causes* ranks whatever cost most, whatever its source. The domino chain ends with what the agents and knock-ons did, not the decision's own effects. Watched signals show their instrument's own band (holding, weakened, not holding) next to the tripwire, and flag a tripwire that stays quiet while its instrument already says "not holding".
- **Call it first** (optional, above *Decide*): who will cost you most this round, which meter takes the biggest hit, and how sure you are (50/70/90%). The call is scored after the reveal; the board summary shows hits, average confidence and the Brier score. In a leadership meeting everyone calls it alone first, then the spread is shown.
- **Ask an agent:** the *Ask* button on each seat opens a question box. The agent answers in character, in at most three sentences, only from its own facts and what it has seen so far (needs Live AI; answers are cached in `game/cache` and replay offline in any mode).
- **Quarter history:** played quarters in the top bar and the *Rounds so far* rows are buttons. Opening one redraws the board from that round's saved record (meters at the end of the quarter with the change over it, the decision, the reactions, the domino chain, news and alerts). The viewed quarter is outlined and the current one filled; a *Viewing Q2 · Back to now* note sits next to the quarters, the decision cards are locked, and Esc, the current quarter or the link return to now.
- **Meters** come in three labelled groups (money, market, capacity and people); index meters carry a one-line plain-language hint. While the agents act, the one deciding is in focus and the others are dimmed.
- **Every number has an ⓘ.** Click (or hover) for the plain-language meaning, why it matters, the formula and the source facts. **?** opens a glossary, **Facts** the scenario's fact list with sources.
- **Board summary** (end screen), in this order: **Before you commit** (the strongest version of the chosen market, no-regret moves, the tripwires to fix); the score with the point difference by meter; **Compare and strengthen** (every opening with its strongest and weakest follow-up, in every world in `worlds`, the proposal as written, no-regret moves, and whether the top option changes with the world); the **tripwire audit** (did each tripwire warn in time, against its instrument's own bands, and a better trigger; records that said "Armed" while the data was past the line; tripwires without an owner); **your calls** (calibration); your path vs the strongest path in this model, with a rough **euro view** (scenario `money`); **the chain reaction that hurt you most**; **who gained most at your expense** (all six positions); things you didn't see coming; signals to watch; decision points; the **decision record** (`decisions.csv`, `assumptions.csv`, `instruments.csv` in the case data's columns, or all as JSON). **Export summary** prints only the summary (use *Save as PDF*).

## Files

```
game/
  index.html, css/style.css       one-page app (start · wizard · game · summary), print styles
  js/main.js                      app shell: start screen, routing, settings (3 modes), glossary, facts drawer, autoplay helpers
  js/core/base.js                 lookups and the condition language (shared)
  js/core/engine.js               the round engine: state, decisions and menus, begin → act → finish, alerts, domino chain, score
  js/core/agents.js               the six slots, generic rule-based behaviour, action validation and clamping, agent score, AI context
  js/core/summary.js              board summary: path search, compare and strengthen (worlds), tripwire audit, calibration, euros, chain, winner, surprises, signals, decision points
  js/core/ledger.js               the decision record in the case data's schema (decisions / assumptions / instruments CSV)
  js/core/validate.js             scenario normalization + friendly errors
  js/core/limits.js               documented limits
  js/wizard/model.js              wizard templates (six agents, later cards, meters, events) and draft → scenario builder
  js/ui/{board,domino,summary,wizard,info,icons,dom}.js   UI modules; info.js is the reusable ⓘ popover
  schema/scenario.schema.json     the scenario schema (JSON Schema, schema v2)
  scenarios/index.json            preset list; add yours here
  scenarios/vireon.json           generated by build_facts.py (do not edit by hand)
  scenarios/nordlys.json, harborpine.json   wizard drafts (partial agents allowed); built when loaded
  build_facts.py, vireon_scenario.py   vireon-data/*.csv → data/facts.json + scenarios/vireon.json
  server.py                       optional local server: live-AI proxy (one agent per call) + run cache (standard library)
  cache/                          saved live-AI runs (created by server.py), replayed offline
  tests/engine_test.mjs, ui_smoke.mjs   headless tests (see Tests); tests/node_shim.mjs runs them under Node
```

## The scenario schema (v2)

Full definition: [`schema/scenario.schema.json`](schema/scenario.schema.json). `js/core/validate.js` fills defaults and explains
problems in plain language (the wizard's review step and the file importer show them). Files in the old format (moves and actors)
are refused with a message.

| Section | What it holds |
|---|---|
| `company` | `name` (required), `industry`, `size`, `markets`, `description` |
| `decision` | the frame: `move` being tested, `horizon`, `rounds` (3–4 work best), `roundLabels`, `roundNotes` |
| `meters` (3–7) | `id`, `name`, `icon`, `unit`, `start`, `min`, `max`, `red`, optional `amber` and `good`, `higherIsBetter`, `role`, `explanation`, `why`, `formula`, `facts` |
| `signals` | watched indicators that are not scored; tripwires, levers and events can set them |
| **`agents`** | **exactly six**, one per category, in the fixed order (see below) |
| **`decisions`** | the opening decision (`round: 1`, two to four `options`) and the later menus (see below) |
| `worldRules` | deterministic knock-ons after all agents acted: `when`, `label`, `text`, `effects`, `reactsTo` |
| `assumptions` | the tripwires: `statement`, `owner`, `meter` or `signal`, `threshold`, `direction`, `decision`, `recordedStatus` |
| `events` | news at the start of a round (`phase: "start"`) or a surprise after the world update; `round` is a number or `"random"` |
| `facts` | `id`, `label`, `value`, `unit`, `source`: everything the ⓘ popovers and the agents' private information cite |
| `scoring.weights`, `proposedPath` (one option id per round), `insights`, `decisionPoints`, `initialFlags`, `rules` | as before |
| `briefing` | optional opening briefing: `title`, `asOf`, `points` (strings), `proposal`, `decisions` (`title`, `owner`, `statusLabel`, `status`, `tone`), `facts` |
| `worlds` | optional alternative worlds for the summary: `id`, `label`, `note`, `flags` (merged into `initialFlags`). The game is played in the first |
| `money` | optional euro run-rates: `note`, `meters.<id>` = `eurPerUnit`, `per`, `basis`, `facts` |
| `ledger` | optional decision-record extras: `decisionId`, `replacesDecision`, `informationBasis`, `newAssumptions`, `instruments` (rows in the case data's columns) |
| extras | signals: `bands` (`worsens`, `weakened`, `notHolding`, `text`, `facts`); assumptions: `better` (a better trigger); meters: `hint`; options: `owner`, `impact`, `reversibility` |

### An agent

```jsonc
{
  "category": "sales",                       // fixed slot; the id is the category
  "name": "Sales teams & Harbor Ridge",      // the scenario's name for it; optional "short" for the seat
  "objective": "Maximise their own bonus under the 2027 plan: 60% on US bookings, a 1.5x accelerator in North America only.",
  "cares": [ {"meter": "winrate", "weight": 0.5, "wants": "up"}, {"meter": "alignment", "weight": 0.25} ],   // the mood
  "private": { "facts": ["inc.sales_bonus", "inc.accelerator"], "notes": ["Plan changes only in the December review."] },
  "levers": [
    { "id": "discount", "kind": "discount", "name": "Discount to hit volume", "summary": "…",
      "effects": [ {"meter": "margin", "min": -4, "max": 0}, {"meter": "winrate", "min": 0, "max": 4} ],   // limits enforced in code
      "headline": "…", "quote": "…", "why": "…", "chain": "sales discount",                              // optional wording
      "sets": {"flag": true}, "signals": [{"signal": "prob", "set": 62}] }                                 // optional fixed side effects
  ],
  "rules": [ /* rule table, see "How to add an agent behaviour" */ ]
}
```

- **Position (agent score)** = 100 × Σ weightᵢ·nᵢ ÷ Σ weightᵢ, where nᵢ is how good the meter is *for the player* (0 at the red line, 1 at the healthy value), mirrored when the agent `wants` it `down`. A rival is happy when your win rate is low.
- **Levers** list the meters they may touch with `min`/`max`. Every action, whether from a rule, a template or live AI, is clamped to these limits and limited to these meters.
- Each agent also gets an implicit `hold` lever ("watch and wait").

### An agent action (what every mode produces)

```json
{ "agent": "sales", "action": "discount", "headline": "Sales discount to meet the rival's price",
  "quote": "Keelson is cheaper. I need room to close.", "why_it_benefits_them": "Losing on price costs bonus; a discount protects it.",
  "effects": [ {"meter": "margin", "delta": -2.5}, {"meter": "winrate", "delta": 2} ],
  "reacts_to": ["competitors"], "fact_ids": ["price.us_vs_local"], "confidence": 0.9 }
```

`headline` ≤ 12 words, `quote` and `why` one sentence each. `normalizeAction()` in `js/core/agents.js` is the single gate:
unknown levers are rejected, foreign meters dropped, deltas clamped, `reacts_to` limited to agents that already acted this round, fact ids filtered.

### Decisions and options

`decisions[]` holds the opening decision (`round: 1`) and later *menus*. The engine offers the open decision with the highest
`priority`; within it only options whose `requires` holds exist, ordered by urgency (`priority` + every `boost` whose condition
holds), at most four, and an option marked `fallback` (hold course) keeps its seat. So the cards depend on what the agents did:

```jsonc
{ "id": "brno_fix", "name": "Add Brno temp fitters + overtime", "category": "operations", "cost": "EUR 0.25M a quarter",
  "summary": "2 temp fitters + 30 h/week overtime.", "effects": [ {"meter": "brno", "delta": 85.4}, {"meter": "budget", "delta": -0.25} ],
  "ongoing": [ {"meter": "budget", "delta": -0.25} ],                       // applied at the start of every later round
  "requires": {"meter": "brno", "below": 440}, "priority": 50,
  "boost": [ {"when": {"agentLast": "operations", "lever": "delay_shipments"}, "add": 60} ],   // urgent because operations delayed shipments
  "pushback": ["employees"], "pushbackWhy": {"employees": "Fitters may resent temps."} }
```

**Conditions** (options, rules, events, insights): `{all:[…]}` `{any:[…]}` `{not:c}` · `{flag:k}` `{flag:k, is:v}` · `{played:id}`
`{playedNow:id}` `{playedBefore:id}` `{notPlayed:id}` · `{round:n}` `{roundAtLeast:n}` `{roundAtMost:n}` · `{meter:id, below:x}`
`{meter:id, above:x}` (same for `signal`; meters include this round's effects so far) · `{alternative:id}` `{event:id}` `{alerted:assumptionId}` ·
**`{agent:id, lever?, hurt?}`** (this agent already acted this round) · **`{agentLast:id, …}`** (previous round) · **`{agentEver:id, …}`**.
`lever` matches a lever id or kind (string or list); `hurt: true` only counts actions that cost the player.

### Score

`score = 100 × Σ(weightᵢ × nᵢ) ÷ Σ weightᵢ`, where `nᵢ = clamp((end − red) ÷ (good − red), 0, 1)` (mirrored for lower-is-better meters).
The summary's alternative is the **strongest path in this model**: the best of every path through the option menus (a few hundred
rule-based simulations). If your path is already the strongest it compares with the proposal as written, or with holding course.
*Compare and strengthen* re-runs every path in each of the scenario's `worlds`, so a ranking that depends on an assumption shows up
as such; the score's point difference is shown meter by meter.

## How to add an agent behaviour

1. **Add a lever** to the agent in the scenario: an `id`, a `kind` from the vocabulary in the schema, and the meters it may touch with `min`/`max`.
2. **Add a rule** to the agent's `rules`. The first rule whose `when` holds is the agent's action, so order rules from specific to general and end with a catch-all `hold`:

   ```json
   { "id": "s_disc_comp", "lever": "discount",
     "when": { "all": [ { "agent": "competitors", "lever": ["undercut", "match"] }, { "not": { "played": "incentives" } } ] },
     "headline": "Sales discount to meet the rival's price", "quote": "Keelson is cheaper. I need room to close.",
     "why": "Losing on price costs bonus; a discount protects it.",
     "effects": [ { "meter": "margin", "delta": -2.5 }, { "meter": "winrate", "delta": 2 } ],
     "reactsTo": ["competitors"], "facts": ["price.us_vs_local"], "chain": "sales discount" }
   ```

   `when` can read the state (`meter`, `flag`, `round`, the player's choices) **and the earlier agents' actions this round** (`agent`), which is what makes effects compound in rule-based mode too. Keep each effect inside the lever's limits (the validator warns when it is not).
3. **Optionally add a world rule** for a knock-on that no single agent owns (`worldRules`): `{ "when": {"agent": "sales", "lever": "discount"}, "label": "Finance tightens approvals", "effects": [ {"meter": "winrate", "delta": -2} ] }`.
4. **Without a rule**, a generic template for the category acts (`GENERIC` in `js/core/agents.js`), picking a lever by `kind` from the state and the earlier actions and using the lever's `delta` defaults (or half of its limit). This is what every wizard company runs on; levers can carry their own `headline`/`quote`/`why`/`chain` wording, and `KIND_TEXT` in `agents.js` is the default wording per kind.
5. Run `tests/engine_test.mjs`: it plays every preset, asserts no rule or template action was clamped, and checks the chains.

The wizard's step 4 (**Fill the six agents**) does the same without JSON: name, objective, cares-about weights, what the agent can see, and levers (with editable effects) from a template per category. Step 5 (**Later cards**) holds the later decision cards, each tagged with the agent it answers (it moves up the menu when that agent just hurt you). Presets can be stored as wizard drafts (`scenarios/nordlys.json`): partial agents are completed from the templates and `overrides` patch levers by kind.

## Live AI mode (optional)

`server.py` proxies **one agent per call** to Claude through the Claude Code CLI (`claude -p`, model `CLAUDE_MODEL`, default `sonnet`),
using the Claude subscription `claude` is logged in with; every `ANTHROPIC_*` variable is removed from its environment, so usage is never
billed to an API account. It runs in an empty folder without tools or MCP servers. The browser calls the six agents one by one in the fixed
order. Each prompt contains **only that agent's information** (its `private.facts` and `notes`, never the rule tables or other agents'
facts), the world state, the player's decision, the actions already taken this round, and **`previousRounds`**: the player's earlier
decisions, the news and the earlier actions it could have seen. Outside agents see only outside moves and their own; inside agents also
see the internal moves and knock-ons. The prompt asks for consistency with earlier quarters and for deltas sized to the situation (a
lever's min/max is the limit, not the default). The reply is validated and its effects clamped to the lever limits in the browser; on any
failure (not logged in, timeout, invalid JSON, unusable action) that agent falls back to its rules, the rest of the round continues, and
the bubble's ⓘ says why.

**Ask an agent** (`POST /api/ask`) sends one question with the same agent context; the answer comes back as plain text in character and
is cached under `asks` in `game/cache/<scenario>.json`.

**Cache and replay.** Every round of a live run is saved by `server.py` to `game/cache/<scenario>.json` (keyed by the path of option ids,
e.g. `budget_sea>us_surcharge`) and listed in `game/cache/index.json`. In **Settings → Replay a saved AI run**, the same decisions replay the saved
agent actions offline with any static file server (`python3 -m http.server -d game`); a round the cache does not know uses the rules.
Commit the `cache/` folder to ship a demo run with the repository.

## Add a preset

1. Build it in the wizard and click **Export scenario JSON** (or **Save draft file**), or write it against the schema.
2. Save it as `game/scenarios/<id>.json` and add `{ "id", "file", "name", "tagline", "icon" }` to `game/scenarios/index.json`.
3. Run the engine test: it loads every preset in the index, plays the proposed path and checks the summary.

To generate a preset from data (as Vireon is), write a script like `vireon_scenario.py` that turns facts into the scenario and call it from
your build script, so every number traces back to a source file.

## The Vireon preset

`build_facts.py` reads every CSV with the standard library and writes 193 facts (`data/facts.json`); `vireon_scenario.py` turns them
into `scenarios/vireon.json`. Seven meters (US margin, service renewals, Brno capacity, growth budget, team alignment, US win rate, SEA
traction), six agents filled from the data, 14 option cards, 48 agent rules, two world rules, two worlds (tariff deal in Q2 / no deal in 2027). Modelling constants (and which are game
assumptions, not data) are listed in the scenario's `rules`.

1. **Competitors:** Tallgrass (8-week lead times), Keelson, Bramwell. They quote the four price-protection customers, undercut where the 12% surcharge opens a gap, sell speed when Brno ships late, and Tallgrass cuts list prices 3% as the duty falls.
2. **Legislation:** US trade policy (15% tariff; a deal is announced in Q2 and the duty falls from 1 August) and Southeast Asian regulators (local-content rules in Indonesia and Thailand).
3. **Customers:** the four price-protection customers (Brindlemoor, Rushholt, two Juniper Reach contracts) and the service accounts renewing in December.
4. **Employees:** the Brno separator fitters (two already left) and the 27-person Singapore team.
5. **Sales teams:** `incentive_plan_2027.csv` (60% US bookings bonus, US-only 1.5x accelerator, flat SEA quotas, no commission for new SEA hires for six months), plus Harbor Ridge's rebate and its demand for more commission.
6. **Operations:** Brno hours (368/week vs 462 needed for the 8,120 hours of open orders), Tampere assembly and US service coverage under the hiring freeze.

Round 1 is the budget decision, with four cards: SEA, **SEA + December pay rewrite** (the December review is the only regular window to
change 2027 pay; a rewrite later in the game costs a quarter of friction, rule `OFFCYCLE_FRICTION`), US, and a split. Later menus draw on 10 cards (Brno temp fitters, rewrite the incentive plan, price protection, the tariff
surcharge, drop it, US final assembly, renewal discounts, Harbor Ridge rebate, move EUR 2M to the US after the tariff deal, hold course); the four most urgent
cards for the situation are offered.

**Proposal as written** (SEA budget, then the surcharge, then hold course) scores **34/100** and shows: sales chasing the US (alignment 8, then 0 after the deal); Brno at 360 h/week
against 462 needed with orders slipping and the Brno tripwire firing while the record says "Armed"; customers cascading (Juniper Reach lapse in Q2 and Q3 after the surcharge, rivals undercut, sales discount, operations refuse the volume, finance tightens approvals).
The strongest path in the model is **SEA + December pay rewrite → the surcharge → Brno temps: 58**; the weakest follow-up of that opening still
scores 45, against 28 for SEA without the pay rewrite. Strongest follow-ups by opening: SEA 52 (mid-year rewrite + Brno), split 57, US 56;
**without a tariff deal** the US opening leads with 60. The Brno temps are in the strongest path of every opening in both worlds (no-regret).
The tripwire audit shows that the proposal's duty tripwire (below 5%) never fires although its own instrument says "not holding" below 6%:
a deal returns the duty to exactly 5%.

## Tests

From the repository root on macOS (no installs; uses the built-in JavaScriptCore shell):

```bash
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
$JSC -m game/tests/engine_test.mjs                                   # all presets, chains, menus, AI-action validation, wizard scenario
$JSC -m game/tests/ui_smoke.mjs -- "scenario=vireon&auto=proposed"   # full UI run (also: nordlys, harborpine, auto=best|first)
$JSC -m game/tests/ui_smoke.mjs -- "wizard=minimal"                  # wizard with only required fields → game → summary
$JSC -m game/tests/ui_smoke.mjs -- "wizard=agents"                   # from scratch: edit an agent, 4 rounds, summary
$JSC -m game/tests/ui_smoke.mjs -- start                             # start screen, popovers, glossary, settings, preset
$JSC -m game/tests/ui_smoke.mjs -- "scenario=vireon&auto=first&ai=1" # live-AI path with a mocked server (incl. outage fallback and cache saving)
$JSC -m game/tests/ui_smoke.mjs -- "scenario=vireon&replay=1"        # replay of a saved AI run
```

On Linux or Windows, run the same scripts with Node: `node game/tests/node_shim.mjs game/tests/engine_test.mjs` (and
`node game/tests/node_shim.mjs game/tests/ui_smoke.mjs "scenario=vireon&auto=proposed"`).

The UI test uses a small DOM shim: it catches runtime errors, unbalanced HTML and `undefined`/`NaN` in rendered text, but not layout.
