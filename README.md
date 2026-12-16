Game log events have not been created/documented. Get Involved! Contact Us!

## Build the project

Cycle is **three games from one repo** — Carbon, Nitrogen and Water — selected by
`src/scenes/config.js`, which is deliberately not committed.

`make` now generates it for you:

```
make build-carbon      # dist/ holding the carbon build
make build-nitrogen    # dist/ holding the nitrogen build
make build-water       # dist/ holding the water build
make build             # all three, into dist-carbon/ dist-nitrogen/ dist-water/
make test              # logger smoke test (all three app ids)
```

CI (`.github/workflows/publish.yml`) runs one `make build-<variant>` per variant
and publishes each to its own Vault preview:

- https://builds.vaultlearninggames.org/fieldday/carbon/&lt;branch&gt;/
- https://builds.vaultlearninggames.org/fieldday/nitrogen/&lt;branch&gt;/
- https://builds.vaultlearninggames.org/fieldday/water/&lt;branch&gt;/

To select a variant by hand instead, run `make config-carbon` (or
`config-nitrogen` / `config-water`), or write `src/scenes/config.js` yourself:

```javascript
var CARBON_GAME   = 0;
var NITROGEN_GAME = 1;
var WATER_GAME    = 2;
const game_type = CARBON_GAME;
//var game_type = NITROGEN_GAME;
//var game_type = WATER_GAME;
```

## Logging

Events go to OpenGameData via the `opengamedata-log-js` npm package (`3.0.0-rc1`),
bundled into `src/utils/ogdlog.bundle.js` by `make bundle`, emitting the
**OpenGameData 1.0 event schema**. Each variant logs under its own app id —
`CYCLE_CARBON`, `CYCLE_NITROGEN`, `CYCLE_WATER` — derived from `game_type` at
runtime in `src/scenes/gameplayScene.js`. The endpoint and schema version are
inherited from the package and are not set by the game.

### OGD 1.0 data schema

Elements the game populates, beyond the required
`game_id` / `session_id` / `timestamp` / `source_version` / `schema_version` / `log_version`:

| Element | Scope | Value |
| --- | --- | --- |
| `event_id` | per event | Standard catalog code; see the table below |
| `event_name` | per event | The game's own event name |
| `event_data` | per event | The payload the game's logging function assembled |
| `game_state` | per event | `{ "t": <int>, "p1": <int>, "p2": <int> }` — see below |
| `game_time` | per event | Seconds since session start (set by the package) |
| `session_sequence_index` | per event | Event ordinal within the session (set by the package) |
| `player_history` | per session | `{ "g": <int>, "w": <int> }` — see below |
| `platform` | per session | `{ "user_agent": "..." }` (set by the package) |

Not sent: **`game_segment`** (Cycle is turn-based and has no level concept — the
turn lives in `game_state` instead), **`game_configuration`** (see the cost note
below), `player_id` (Cycle takes no `player_id` URL parameter), `condition`,
`instance_id`, `authoritative_timestamp`, `private_metadata`.

#### Event codes

| Event name | `event_id` | Standard catalog type |
| --- | --- | --- |
| BEGIN | 3100 | Segmentation → ExclusiveTopologicalSegments → StartSegmentLevel |
| COMPLETE | 3101 | Segmentation → ExclusiveTopologicalSegments → EndSegmentLevel |
| CARD_PLAY | 4101 | PlayerAction → PuzzleConstructedResponse → PlaceObjectValid |
| PREVIEW_HOVER | 4106 | PlayerAction → PuzzleConstructedResponse → PreviewPlacement |
| PREVIEW_CLICK | 4204 | PlayerAction → PointAndClick → InspectObject |

#### `game_state` — where the match stands, just before the event

`game_state` describes the instant **before** the event, per the standard. Three
scalars, deliberately: every field here is paid on every event.

| Key | Type | Meaning |
| --- | --- | --- |
| `t` | int | Turn number within the match. |
| `p1` | int | Red team's score. |
| `p2` | int | Blue team's score. |

All three are derived inside the logging shim from payloads the game already
sends (`p1_scoreChange` / `p2_scoreChange` on CARD_PLAY, `endScores` on
COMPLETE), so no gameplay code changed. This is the point of the field: a
`PREVIEW_HOVER` carries only the card being previewed and says nothing about
whether the player is ahead, behind, or on turn 2 versus turn 19.

#### `player_history` — matches this session

| Key | Type | Meaning |
| --- | --- | --- |
| `g` | int | Matches completed this session. |
| `w` | int | Matches the red team won. |

#### Measured cost, and the field that was dropped

Enrichment was gated on a measurement, not an estimate: `make bytes` replays a
representative session through both the branch-head and the enriched bundle and
sums the real captured POST bodies.

**Measured on the CARBON variant.** All three variants log identical event
shapes — only the app id string differs — so one measurement characterises all
three.

| | bytes | per event |
| --- | --- | --- |
| baseline (`event_id` only) | 78,646 | 644.6 |
| enriched | 91,674 | 751.4 |
| **delta** | **+13,028** | **+16.57%** |

Per field: `game_state` +9.30%, `player_history` +7.29%.

**`game_configuration` was measured and dropped.** Cycle is the one game in this
round where the field is genuinely justified — the player commits a real
configuration before play (turn count 10/20/30, cycle type, multiplayer flag) —
but it measured **+13.18% on its own**. It rides on every POST, and Cycle's
events are small (644.6 B/event, the smallest of the batch), so a ~40-byte
constant is proportionally expensive. Including it took the plan to **+29.75%**,
failing the 20% gate; the revised plan drops it and lands at +16.57%.

Nothing is lost: `numTurns`, `gameType` and `multiplayerMode` are already on the
BEGIN event's own `event_data`, once per session, and a join from BEGIN recovers
them for free. `game_configuration` would only have saved that join.

Representative session: 1 BEGIN + 20 turns × (4 PREVIEW_HOVER + 1 PREVIEW_CLICK
+ 1 CARD_PLAY) + 1 COMPLETE = 122 events. Previews outnumber card plays, as they
do in real play.

