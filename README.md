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

Events go to OpenGameData via the `opengamedata-log-js` npm package, bundled
into `src/utils/ogdlog.bundle.js` by `make bundle`. Each variant logs under its
own app id — `CYCLE_CARBON`, `CYCLE_NITROGEN`, `CYCLE_WATER` — derived from
`game_type` at runtime in `src/scenes/gameplayScene.js`.
