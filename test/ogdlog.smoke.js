// Runtime smoke test for the OGD 1.0 logger port.
//
//   node test/ogdlog.smoke.js        (run `make bundle` first)
//
// Loads the real built bundle (src/utils/ogdlog.bundle.js) with a minimal
// browser stub, logs Cycle's five real events exactly as
// src/scenes/gameplayScene.js does, and asserts the request the logger would
// send. No network call is made: XMLHttpRequest.send is intercepted, so this
// does not depend on the logging server being reachable.
//
// CYCLE IS THREE GAMES FROM ONE REPO, so the whole request check runs once per
// variant and asserts each sends its own app id (CYCLE_CARBON / CYCLE_NITROGEN /
// CYCLE_WATER), exactly as `gameTypeString` does at the real call site.
const fs = require("fs");
const vm = require("vm");
const path = require("path");

// The game sets NO transport overrides (David's ruling 2026-12-15: games
// inherit the module default, the package is updated later), so the expected
// endpoint and schema are read out of the INSTALLED package rather than
// hard-coded here. This keeps the test correct across package versions: when
// opengamedata-log-js repoints its default, this test follows it.
const PKG_LOGCONSTS = path.join(__dirname, "..", "node_modules",
    "opengamedata-log-js", "src", "LogConsts.js");
function moduleDefaults() {
    const src = fs.readFileSync(PKG_LOGCONSTS, "utf8");
    const endpoint = /OGDLogEndpoint\s*=\s*"([^"]+)"/.exec(src);
    const schemaKey = /SchemaVersion:\s*OGDSchemaVersion\.(\w+)/.exec(src);
    const schemaVal = schemaKey &&
        new RegExp(schemaKey[1] + ':\\s*"([^"]+)"').exec(src);
    if (!endpoint || !schemaVal) {
        console.error("could not read the module defaults out of " + PKG_LOGCONSTS);
        process.exit(1);
    }
    return { endpoint: endpoint[1], schema: schemaVal[1] };
}
const DEFAULTS = moduleDefaults();
const EXPECTED_ENDPOINT = DEFAULTS.endpoint;
const EXPECTED_SCHEMA = DEFAULTS.schema;

// game_type value -> the app id gameplayScene.js builds for it
const VARIANTS = [
    { variant: "carbon", appId: "CYCLE_CARBON" },
    { variant: "nitrogen", appId: "CYCLE_NITROGEN" },
    { variant: "water", appId: "CYCLE_WATER" }
];

const bundle = path.join(__dirname, "..", "src", "utils", "ogdlog.bundle.js");
if (!fs.existsSync(bundle)) {
    console.error("missing " + bundle + " -- run `make bundle` first");
    process.exit(1);
}
const bundleSrc = fs.readFileSync(bundle, "utf8");

let failures = 0;
function check(cond, label) {
    if (cond) { console.log("  ok   " + label); }
    else { console.log("  FAIL " + label); failures++; }
}

// A fresh sandbox per variant: the package keeps app state in module-level
// OGDLogConsts, so reusing one context across three app ids would not prove
// each variant independently.
function loadBundle() {
    const sent = [];
    class FakeXHR {
        constructor() { this.readyState = 0; this.status = 0; this.responseText = ""; }
        open(method, url) { this.method = method; this.url = url; }
        setRequestHeader(k, v) { this.headers = Object.assign(this.headers || {}, { [k]: v }); }
        send(body) { sent.push({ method: this.method, url: this.url, headers: this.headers, body }); }
    }
    FakeXHR.DONE = 4;

    const sandbox = {
        console, setTimeout, clearTimeout,
        XMLHttpRequest: FakeXHR,
        TextEncoder,
        btoa: (s) => Buffer.from(s, "binary").toString("base64"),
        performance: { now: () => 1234.5 },
        navigator: { userAgent: "node-smoke-test" },
        Date, Math, JSON, encodeURIComponent,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(bundleSrc, sandbox);
    return { sandbox, sent };
}

// --- bundle surface, checked once ------------------------------------------
{
    const { sandbox } = loadBundle();
    const { OGDLogger, OGDEvents, CycleEvents, makeOGDLogger } = sandbox;
    check(!!OGDLogger, "bundle exposes window.OGDLogger");
    check(!!OGDEvents, "bundle exposes window.OGDEvents");
    check(!!CycleEvents, "bundle exposes window.CycleEvents");
    check(typeof makeOGDLogger === "function", "bundle exposes window.makeOGDLogger");
    check(Object.values(CycleEvents).every(e => typeof e.id === "number"),
        "every mapped event has a real numeric OGDEvents code (no undefined paths)");
    check(Object.values(CycleEvents).every(e => typeof e.name === "string" && e.name.length > 0),
        "every mapped event has an event name");
}

// --- the full request check, once per variant -------------------------------
let perVariantUrls = [];
for (const { variant, appId } of VARIANTS) {
    console.log("\n--- " + variant + " (" + appId + ")");
    const { sandbox, sent } = loadBundle();
    const { CycleEvents, makeOGDLogger } = sandbox;

    // exactly how src/scenes/gameplayScene.js constructs it: the app id is the
    // runtime `gameTypeString`, never a hard-coded slug
    const logger = makeOGDLogger(appId, "1", "1");

    check(logger.getSchemaVersion() === EXPECTED_SCHEMA,
        "schema version is the module default \"" + EXPECTED_SCHEMA +
        "\" (the game calls no setSchemaVersion())");

    // BEGIN travels configScene -> game.log_level_begin -> this logger
    logger.logEvent(CycleEvents.BEGIN.id, CycleEvents.BEGIN.name,
        { numTurns: 20, gameType: variant, multiplayerMode: true });
    logger.logEvent(CycleEvents.PREVIEW_HOVER.id, CycleEvents.PREVIEW_HOVER.name,
        { cardPreviewed: "card_3", numCardsPreviewed: 1, timePreviewed: 1.2, arrowsShown: true });
    logger.logEvent(CycleEvents.PREVIEW_CLICK.id, CycleEvents.PREVIEW_CLICK.name,
        { cardPreviewed: "card_3", numCardsClickPreviewed: 1, timePreviewed: 2.4, arrowsShown: true });
    logger.logEvent(CycleEvents.CARD_PLAY.id, CycleEvents.CARD_PLAY.name,
        { playerNum: 1, isHuman: true, fromTile: "t1", toTile: "t2", goalTile: "t9",
          nextGoalTile: "t10", colorMoved: "red", numPiecesMoved: 2,
          p1_scoreChange: 3, p2_scoreChange: 0, arrowsShown: true });
    logger.logEvent(CycleEvents.COMPLETE.id, CycleEvents.COMPLETE.name,
        { gamemode: true, endScores: { red: 12, blue: 9 }, gameWinner: "red", numGamesPlayed: 1 });
    logger.flush();

    check(sent.length === 1, "logger produced exactly one batched request");
    const req = sent[0];
    const params = new URLSearchParams(req.body);
    const events = JSON.parse(Buffer.from(params.get("data"), "base64").toString("utf8"));
    const url = new URL(req.url);
    perVariantUrls.push(url.searchParams.get("game_id"));

    check(req.method === "POST", "POSTs");
    check(url.origin + url.pathname === EXPECTED_ENDPOINT,
        "endpoint is the module default " + EXPECTED_ENDPOINT +
        " (the game calls no setEndpoint())");
    check(url.searchParams.get("game_id") === appId,
        "game_id=" + appId + " -- gameTypeString passed through, not hard-coded");
    check(params.get("log_version") === "1", "log_version sent as a session form field");
    check(params.get("game_version") === "1", "game_version preserves the slog app version (1)");
    check(params.get("session_id") && params.get("session_id").length === 17, "17-digit session_id");
    check(events.length === 5, "all five events in the batch");
    check(JSON.stringify(events.map(e => e.event_name)) ===
          JSON.stringify(["BEGIN", "PREVIEW_HOVER", "PREVIEW_CLICK", "CARD_PLAY", "COMPLETE"]),
          "event names unchanged from the simplelog era");
    check(events.every(e => typeof e.event_id === "number"), "every event carries a numeric event_id");
    check(events.every(e => "event_data" in e), "every event carries event_data (log.php rejects v1.0 events without it)");
    check(events.every(e => "session_sequence_index" in e), "session_sequence_index present");
    check(JSON.parse(events[0].event_data).gameType === variant,
        "BEGIN still carries its own gameType payload field (" + variant + ")");
}

console.log("");
check(new Set(perVariantUrls).size === 3,
    "the three variants log under three DISTINCT app ids: " + perVariantUrls.join(", "));

// The wire schema_version must equal the module default too, since the game
// configures nothing. (Historical note: LogUtils.BuildOGDUrl() writes the
// constant OGDSchemaVersion.V1_0 rather than the configured value; with the
// game setting no override, configured and wire values agree either way.)
{
    const { sandbox, sent } = loadBundle();
    const logger = sandbox.makeOGDLogger("CYCLE_CARBON", "1", "1");
    logger.logEvent(sandbox.CycleEvents.BEGIN.id, sandbox.CycleEvents.BEGIN.name, {});
    logger.flush();
    const onWire = new URL(sent[0].url).searchParams.get("schema_version");
    check(onWire === EXPECTED_SCHEMA,
        "schema_version=" + EXPECTED_SCHEMA + " on the query string (module default)");
    console.log("\nendpoint in use (module default, not overridden): " + EXPECTED_ENDPOINT);
    console.log("schema configured: " + logger.getSchemaVersion() + " / on the wire: " + onWire);
}

console.log(failures === 0 ? "\nPASS" : "\n" + failures + " FAILURE(S)");
process.exit(failures === 0 ? 0 : 1);
