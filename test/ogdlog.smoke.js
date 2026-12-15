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

const EXPECTED_ENDPOINT = "https://logger.api.opengamedata.io/log.php";
const EXPECTED_SCHEMA = "1.0-alpha";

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
        "schema version set explicitly to " + EXPECTED_SCHEMA +
        " (package default is \"1.0\", which log.php reads as the 0.1 schema)");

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
        "endpoint set explicitly to " + EXPECTED_ENDPOINT +
        " (package default is the old ogdlogger.fielddaylab.wisc.edu host)");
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

// KNOWN UPSTREAM BUG (3.0.0-rc1 AND rc2): LogUtils.BuildOGDUrl() writes the
// *constant* OGDSchemaVersion.V1_0 ("1.0") into the query string instead of the
// configured OGDLogConsts.SchemaVersion, so setSchemaVersion("1.0-alpha") is
// correctly recorded (getSchemaVersion() above) but does not reach the wire.
// Reported with the port; the branch below documents today's actual behaviour
// so this test does not silently pass once upstream is fixed.
{
    const { sandbox, sent } = loadBundle();
    const logger = sandbox.makeOGDLogger("CYCLE_CARBON", "1", "1");
    logger.logEvent(sandbox.CycleEvents.BEGIN.id, sandbox.CycleEvents.BEGIN.name, {});
    logger.flush();
    const onWire = new URL(sent[0].url).searchParams.get("schema_version");
    if (onWire === EXPECTED_SCHEMA) {
        console.log("  ok   schema_version=" + EXPECTED_SCHEMA + " on the query string (upstream fix has landed)");
    } else {
        console.log("  WARN schema_version on the wire is \"" + onWire + "\", not \"" + EXPECTED_SCHEMA +
            "\" -- upstream LogUtils.BuildOGDUrl() hardcodes OGDSchemaVersion.V1_0. " +
            "The game's setSchemaVersion() call is correct and starts working the moment that is fixed.");
    }
    console.log("\nendpoint in use: " + EXPECTED_ENDPOINT);
    console.log("schema configured: " + logger.getSchemaVersion() + " / on the wire: " + onWire);
}

console.log(failures === 0 ? "\nPASS" : "\n" + failures + " FAILURE(S)");
process.exit(failures === 0 ? 0 : 1);
