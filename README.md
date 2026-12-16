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
| `game_configuration` | per session | `{ "nt": <int>, "gt": "<string>", "mp": 0\|1 }` — see below |
| `platform` | per session | `{ "user_agent": "..." }` (set by the package) |

Not sent: **`game_segment`** (Cycle is turn-based and has no level concept — the
turn lives in `game_state` instead), `player_id` (Cycle takes no `player_id` URL
parameter), `condition`, `instance_id`, `authoritative_timestamp`,
`private_metadata`.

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

#### `game_configuration` — what the player committed before play

| Key | Type | Meaning |
| --- | --- | --- |
| `nt` | int | Turn count chosen at setup (10 / 20 / 30). |
| `gt` | string | Cycle type, e.g. `CARBON_GAME`. |
| `mp` | 0\|1 | Multiplayer mode flag. |

#### Measured cost

Enrichment is measured, not estimated: `make bytes` replays a representative
session through both the branch-head and the enriched bundle and sums the real
**captured** POST bodies.

**Measured on the CARBON variant.** All three variants log identical event
shapes — only the app id string differs — so one measurement characterises all
three.

| | bytes | per event |
| --- | --- | --- |
| baseline (`event_id` only) | 78,648 | 644.7 |
| enriched | 102,054 | 836.5 |
| **delta** | **+23,406** | **+29.76%** |

Per field, probed against the baseline on its own: `game_state` +9.27%,
`player_history` +7.32%, `game_configuration` +13.21%.

**On the 20% gate.** An earlier round required enrichment to stay under +20%, and
`game_configuration` was dropped to meet it: at +13.21% it is proportionally
expensive here because it rides every POST and Cycle's events are the smallest in
the batch (644.7 B/event), so a ~40-byte constant costs more in relative terms
than it would anywhere else. On 2026-12-16 David relaxed that gate for this field
by name — "add whatever fields are needed to get a good log" — so the field is
back and the percentage above is reported rather than enforced.

**What restoring it buys is a join, not new information.** `numTurns`, `gameType`
and `multiplayerMode` are also on the BEGIN event's own `event_data`. Carrying
them as `game_configuration` means every row states its own configuration, so
filtering a query by turn count or cycle type needs no join back to the session's
BEGIN row. That is worth real money in analyst time, and it removes a failure
mode: Cycle POSTs one event per request, so a dropped or late BEGIN would
otherwise leave a whole session with no recoverable configuration.

Two fields elsewhere in the same round stay dropped, and the distinction matters:
bacteria's `game_configuration` (grid dimensions) is a build-time constant that
is identical in every row, and pennycookvr's `day` / `margo_mode` are already
carried per-event in `game_state`. Those were removed as **redundant** — paying
twice for a value the log already has — which is good engineering, not
budget-trimming. Cycle's field was removed only to fit the budget, which is why
it comes back and theirs do not.

Representative session: 1 BEGIN + 20 turns × (4 PREVIEW_HOVER + 1 PREVIEW_CLICK
+ 1 CARD_PLAY) + 1 COMPLETE = 122 events in 122 POSTs. Previews outnumber card
plays, as they do in real play.

