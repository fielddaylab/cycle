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
 * @param {string} appId
 * @param {string} appVersion
 * @param {string} logVersion
 */
window.makeOGDLogger = function (appId, appVersion, logVersion) {
    return new OGDLogger(appId, appVersion, logVersion);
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
