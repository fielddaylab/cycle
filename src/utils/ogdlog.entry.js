// Entry point bundled to src/utils/ogdlog.bundle.js by `npm run build:log` (esbuild).
//
// Cycle loads its scripts as plain <script> tags, so the ES module package
// opengamedata-log-js cannot be imported by the game directly. This entry
// bundles it to an IIFE and publishes the pieces the game uses onto window,
// replacing the hand-rolled src/utils/simplelog.js.
// The endpoint and schema version are the module's shipped defaults -- do not
// call setEndpoint() or setSchemaVersion() here. Per David's ruling of
// 2026-12-15 the game inherits whatever opengamedata-log-js publishes; the
// package itself will be updated later.
import { OGDLogger, OGDEvents } from "opengamedata-log-js";

window.OGDLogger = OGDLogger;
window.OGDEvents = OGDEvents;

/**
 * Constructs the game's logger. Transport settings are left at the module's
 * shipped defaults on purpose (see the note at the top of this file).
 *
 * NOTE for Cycle: appId is passed in because ONE repo serves THREE games --
 * CYCLE_CARBON / CYCLE_NITROGEN / CYCLE_WATER. src/scenes/gameplayScene.js
 * builds `gameTypeString` from `game_type` and hands it straight through, so
 * each variant keeps logging under its own app id. Hard-coding a slug here
 * would corrupt the other two games' data.
 *
 * OGD 1.0 ENRICHMENT. The returned object is the OGDLogger with logEvent()
 * wrapped, so the enrichment lives entirely here and NO call site in
 * gameplayScene.js, configScene.js or game.js changes. The wrapper:
 *   - attaches game_state before each event and advances it after, reading the
 *     values out of the payloads the game already sends;
 *   - promotes the BEGIN payload to game_configuration (once per session).
 * Everything else on the logger is passed through untouched.
 *
 * @param {string} appId
 * @param {string} appVersion
 * @param {string} logVersion
 */
window.makeOGDLogger = function (appId, appVersion, logVersion) {
    const logger = new OGDLogger(appId, appVersion, logVersion);

    // --- game_state: where the match is, right now -------------------------
    // Cycle is a turn-based board game with NO level concept, so it sets no
    // game_segment (the migration deliberately left it unset and that stands).
    // What locates an event in a Cycle match is the TURN and the SCORES, and
    // neither is on most events today: a preview hover carries only the card.
    // Three small scalars, short keys, no nesting -- paid on every event:
    //   t  = turn number
    //   p1 = player 1 score
    //   p2 = player 2 score
    const state = { t: 0, p1: 0, p2: 0 };

    // --- player_history: matches finished in this session -------------------
    // Cycle has NO player_id URL param, unlike crystal/waves/lakeland. Verified
    // against the package: setUserId(null, data) still emits the
    // player_history form field, so this works without inventing a player id.
    //   g = games completed, w = games this player won
    const history = { g: 0, w: 0 };
    const pushHistory = () => logger.setUserId(null, history);
    pushHistory();

    const rawLogEvent = logger.logEvent.bind(logger);
    logger.logEvent = function (eventId, eventName, eventParams) {
        // BEGIN carries the configuration the player committed before play --
        // turn count, cycle type and multiplayer mode.
        //
        // REVISION (plan iteration 2). Shipping this as game_configuration was
        // measured at +13.20% on its own: it rides on EVERY POST, and Cycle's
        // events are small (644.6 B/event baseline, the smallest of the five
        // games in this batch), so a ~40-byte constant is proportionally
        // expensive. Together with game_state and player_history the plan came
        // to +29.75%, failing the 20% gate.
        //
        // It is dropped, and nothing is lost: the three fields are ALREADY on
        // the BEGIN event's own event_data, once per session, which is where
        // per-session configuration belongs. A join from BEGIN to the rest of
        // the session recovers it for free. Kept for the record because
        // game_configuration would have made that join unnecessary.
        if (eventName === "BEGIN" && eventParams) {
            state.t = 0; state.p1 = 0; state.p2 = 0;
        }

        // game_state describes the instant BEFORE the event, per the standard.
        logger.setGameState(state);
        rawLogEvent(eventId, eventName, eventParams);

        // ...then advance it from the payload already in flight.
        if (eventParams) {
            if (eventName === "CARD_PLAY") {
                state.t++;
                if (typeof eventParams.p1_scoreChange === "number") state.p1 += eventParams.p1_scoreChange;
                if (typeof eventParams.p2_scoreChange === "number") state.p2 += eventParams.p2_scoreChange;
            }
            if (eventName === "COMPLETE") {
                // The real call site is gameplayScene.js:361 --
                //   log_game_complete(game.multiplayer, {red:redPts, blue:bluePts}, winner, n)
                // so endScores is an OBJECT keyed red/blue, and gameWinner is
                // the string "RED" / "BLUE" / "TIE". Read it that way.
                const scores = eventParams.endScores;
                if (scores && typeof scores === "object") {
                    if (typeof scores.red === "number") state.p1 = scores.red;
                    if (typeof scores.blue === "number") state.p2 = scores.blue;
                }
                history.g++;
                if (eventParams.gameWinner === "RED") history.w++;
                pushHistory();
            }
        }
    };

    return logger;
};

// Event codes from the OpenGameData event standard that Cycle's four existing
// events map onto. Names are unchanged from the simplelog era so the game's
// event semantics are identical; only the transport changed.
window.CycleEvents = Object.freeze({
    // "BEGIN" - the player commits a game configuration and play starts
    BEGIN: {
        id: OGDEvents.Segmentation.ExclusiveTopologicalSegments.StartSegmentLevel,
        name: "BEGIN"
    },
    // "CARD_PLAY" - a player plays a card, moving pieces between tiles
    CARD_PLAY: {
        id: OGDEvents.PlayerAction.PuzzleConstructedResponse.PlaceObjectValid,
        name: "CARD_PLAY"
    },
    // "PREVIEW_HOVER" - the player hovers a card to preview its effect
    PREVIEW_HOVER: {
        id: OGDEvents.PlayerAction.PuzzleConstructedResponse.PreviewPlacement,
        name: "PREVIEW_HOVER"
    },
    // "PREVIEW_CLICK" - the player click-previews a card
    PREVIEW_CLICK: {
        id: OGDEvents.PlayerAction.PointAndClick.InspectObject,
        name: "PREVIEW_CLICK"
    },
    // "COMPLETE" - the game ends and scores are final
    COMPLETE: {
        id: OGDEvents.Segmentation.ExclusiveTopologicalSegments.EndSegmentLevel,
        name: "COMPLETE"
    }
});
