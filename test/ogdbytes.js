// Byte measurement for the OGD 1.0 enrichment round -- Cycle (CARBON variant).
//
//   node test/ogdbytes.js          (run `make bundle` first)
//   node test/ogdbytes.js --json   (machine-readable)
//
// Measures MEAN BYTES PER EVENT ON THE WIRE, baseline vs enriched, by capturing
// the ACTUAL POST bodies the real bundled logger sends. Nothing here is an
// estimate: every byte counted comes from a captured request body.
//
// MEASURED VARIANT: CARBON. One repo serves three games (CYCLE_CARBON /
// CYCLE_NITROGEN / CYCLE_WATER) selected by src/scenes/config.js. All three log
// IDENTICAL event shapes -- only the app id string differs -- so this single
// measurement characterises all three. Run `make config-carbon` first.
//
// Baseline  = the OGD1.0 branch HEAD shim, bundled fresh from
//             `git show OGD1.0:src/utils/ogdlog.entry.js` (event_id and
//             game_segment already present from the migration PR; game_state,
//             player_history and game_configuration unset).
// Enriched  = the working-tree shim, i.e. this round's plan as implemented.
//
// Building the baseline from git rather than toggling flags in the enriched shim
// is deliberate: it measures the two real artifacts against each other, so the
// number cannot drift as the implementation changes.
//
// WHY EVENTS ARE DRIVEN ONE PER TICK: the logger flushes on setTimeout(0), and
// in a browser each user action lands in its own task, so a POST usually carries
// ONE event. The per-POST session fields (player_history, game_configuration,
// player_id, platform...) are therefore paid per event in practice. Batching the
// whole session into one POST would badly understate their cost, so the harness
// reproduces the browser's timing instead.
"use strict";
const fs = require("fs");
const vm = require("vm");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const REPO = path.join(__dirname, "..");

// A real browser UA. The package copies navigator.userAgent into `platform`
// automatically, so a short fake UA would shrink the baseline and inflate the
// enrichment percentage.
const REAL_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const ENRICHED_BUNDLE = path.join(REPO, "src", "utils", "ogdlog.bundle.js");
if (!fs.existsSync(ENRICHED_BUNDLE)) {
    console.error("missing " + ENRICHED_BUNDLE + " -- run `make bundle` first");
    process.exit(1);
}

// Bundles the branch-head (pre-enrichment) shim to a temp file, so the baseline
// is the real previous artifact rather than a flag-toggled approximation.
function buildBaselineBundle() {
    const ref = process.env.OGD_BASELINE_REF || "OGD1.0";
    const rel = "src/utils/ogdlog.entry.js";
    const src = execFileSync("git", ["show", ref + ":" + rel], { cwd: REPO, maxBuffer: 1 << 24 });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ogdbase-"));
    // The entry must stay inside the repo: esbuild resolves the bare
    // "opengamedata-log-js" import relative to the entry file.
    const entry = path.join(REPO, "src", "utils", ".ogdlog.baseline.entry.js");
    const out = path.join(tmp, "baseline.bundle.js");
    fs.writeFileSync(entry, src);
    try {
        execFileSync("npx", ["esbuild", entry,
            "--bundle", "--format=iife", "--global-name=OGDLogBundle", "--target=es2017",
            "--alias:firebase/app=./src/utils/firebase-stub.js",
            "--alias:firebase/analytics=./src/utils/firebase-stub.js",
            "--outfile=" + out,
        ], { cwd: REPO, stdio: ["ignore", "ignore", "pipe"] });
    } finally {
        fs.unlinkSync(entry);
    }
    return out;
}

function makeSandbox(bundleSrc) {
    const sent = [];
    class FakeXHR {
        constructor() { this.readyState = 0; this.status = 200; this.responseText = ""; }
        open(m, u) { this.method = m; this.url = u; }
        setRequestHeader() {}
        send(body) {
            sent.push(body);
            // A real XMLHttpRequest assigns onreadystatechange AFTER send()
            // returns, so the 200 must be acknowledged on a later tick. Calling
            // it synchronously here would leave the logger's _flushing latched
            // true and silently capture only the first POST of the session.
            setTimeout(() => {
                this.readyState = 4;
                if (this.onreadystatechange) this.onreadystatechange();
            }, 0);
        }
    }
    FakeXHR.DONE = 4;
    const box = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout, clearTimeout,
        XMLHttpRequest: FakeXHR,
        TextEncoder,
        btoa: (s) => Buffer.from(s, "binary").toString("base64"),
        performance: { now: () => Date.now() },
        navigator: { userAgent: REAL_UA },
        Date, Math, JSON, encodeURIComponent, URLSearchParams,
        location: { search: "?player_id=a123", replace: () => {} },
        document: { cookie: "" },
    };
    box.window = box; box.globalThis = box;
    vm.createContext(box);
    vm.runInContext(bundleSrc, box);
    return { box, sent };
}

// ---------------------------------------------------------------------------
// REPRESENTATIVE SESSION, derived from the call sites in
// src/scenes/gameplayScene.js (log_card_play, log_game_complete,
// log_card_preview_hover, log_card_preview_click) plus BEGIN, which arrives via
// configScene.sendLog -> game.log_level_begin.
//
// Cycle is a turn-based board game: each turn the player previews candidate
// cards (hovering to see the arrows an option would draw, sometimes
// click-previewing for a closer look) and then plays one. Previews therefore
// outnumber card plays several times over. A match is 10, 20 or 30 turns; this
// models a 20-turn match, the middle option.
//
// 1 BEGIN, then per turn: 4 PREVIEW_HOVER + 1 PREVIEW_CLICK + 1 CARD_PLAY,
// then 1 COMPLETE at the end.
//
//   1 + 20 * (4 + 1 + 1) + 1 = 122 events.
// ---------------------------------------------------------------------------
const TURNS = 20;

// Builds the session as a list of {kind, make} steps. `make` returns the exact
// payload object the game's own logging functions assemble.
function buildSession() {
    const steps = [];
    steps.push({ kind: "BEGIN", make: () => ({
        numTurns: TURNS, gameType: "CARBON_GAME", multiplayerMode: false,
    })});

    for (let t = 0; t < TURNS; t++) {
        for (let h = 0; h < 4; h++) {
            steps.push({ kind: "PREVIEW_HOVER", make: () => ({
                cardPreviewed: "carbon_card_" + ((t + h) % 12),
                numCardsPreviewed: t * 4 + h + 1,
                timePreviewed: 1.35,
                arrowsShown: true,
            })});
        }
        steps.push({ kind: "PREVIEW_CLICK", make: () => ({
            cardPreviewed: "carbon_card_" + (t % 12),
            numCardsClickPreviewed: t + 1,
            timePreviewed: 2.8,
            arrowsShown: true,
        })});
        steps.push({ kind: "CARD_PLAY", make: () => ({
            playerNum: (t % 2) + 1,
            isHuman: t % 2 === 0,
            fromTile: 14, toTile: 22, goalTile: 31, nextGoalTile: 7,
            colorMoved: "red", numPiecesMoved: 2,
            p1_scoreChange: t % 2 === 0 ? 3 : 0,
            p2_scoreChange: t % 2 === 0 ? 0 : 2,
            arrowsShown: true,
        })});
    }

    // Real call site (gameplayScene.js:361): endScores is an object keyed
    // red/blue and gameWinner is "RED"/"BLUE"/"TIE".
    steps.push({ kind: "COMPLETE", make: () => ({
        gamemode: false,
        endScores: { red: 32, blue: 28 },
        gameWinner: "RED",
        numGamesPlayed: 1,
    })});
    return steps;
}

// Per-field probes, applied to the BASELINE bundle so each field's cost is
// measured in isolation against the unenriched artifact.
//
//  game_state:         the turn and both scores -- a preview hover otherwise
//                      carries no indication of where the match stands.
//  player_history:     matches completed and won this session.
//  game_configuration: RESTORED 2026-12-16. The player commits a real
//                      configuration before play (turn count, cycle type,
//                      multiplayer flag), which is what this element is for.
//                      It measured +13.18% on its own -- it rides every POST
//                      and Cycle's events are the smallest in the batch -- so
//                      plan iteration 2 dropped it to pass the 20% gate. David
//                      then relaxed the gate for this field by name ("add
//                      whatever fields are needed to get a good log"), so it is
//                      back. The same three values are also on BEGIN's
//                      event_data, so what this buys is removing a join, not
//                      new information.
const PROBES = {
    game_state: (lg, st) => lg.setGameState({ t: st.turn, p1: st.p1, p2: st.p2 }),
    player_history: (lg, st) => lg.setUserId(null, { g: st.games, w: st.wins }),
    game_configuration: (lg) => lg.setGameConfiguration({ nt: TURNS, gt: "CARBON_GAME", mp: 0 }),
};

// The fields the shipped plan actually sends.
const SHIPPED = ["game_state", "player_history", "game_configuration"];

// Drives the representative session through one bundle. `probes` is only used
// for per-field attribution against the baseline bundle; the enriched bundle is
// driven with no probes at all, since it enriches itself.
function runSession(bundleSrc, probes) {
    const { box, sent } = makeSandbox(bundleSrc);
    // Cycle has no `slog` wrapper: the game calls logEvent() directly.
    const logger = box.makeOGDLogger("CYCLE_CARBON", "1", "1");
    const steps = buildSession();
    const st = { turn: 0, p1: 0, p2: 0, games: 0, wins: 0 };

    return steps.reduce((p, step) => p.then(() => {
        const params = step.make();
        for (const f of probes) PROBES[f](logger, st);
        const evt = box.CycleEvents[step.kind];
        logger.logEvent(evt.id, evt.name, params);

        // keep the probe's simulated state moving, as the real game would
        if (step.kind === "CARD_PLAY") {
            st.turn++; st.p1 += params.p1_scoreChange; st.p2 += params.p2_scoreChange;
        }
        if (step.kind === "COMPLETE") { st.p1 = 32; st.p2 = 28; st.games++; st.wins++; }
        // two ticks: one for the logger's flush timer, one for the XHR ack
        return new Promise((r) => setTimeout(r, 0)).then(() => new Promise((r) => setTimeout(r, 0)));
    }), Promise.resolve()).then(() => {
        logger.flush();
        return new Promise((r) => setTimeout(r, 0));
    }).then(() => {
        const bytes = sent.reduce((n, b) => n + Buffer.byteLength(b, "utf8"), 0);
        const events = sent.reduce((n, b) => {
            const d = new URLSearchParams(b).get("data");
            return n + JSON.parse(Buffer.from(d, "base64").toString("utf8")).length;
        }, 0);
        return { bytes, events, posts: sent.length };
    });
}

async function main() {
    const baselineSrc = fs.readFileSync(buildBaselineBundle(), "utf8");
    const enrichedSrc = fs.readFileSync(ENRICHED_BUNDLE, "utf8");

    const baseline = await runSession(baselineSrc, []);
    const enriched = await runSession(enrichedSrc, []);

    // Sanity: the two bundles must describe the same session, or the comparison
    // is meaningless.
    if (baseline.events !== enriched.events) {
        console.error("baseline and enriched disagree on event count (" +
            baseline.events + " vs " + enriched.events + ") -- the shim is dropping events");
        process.exit(1);
    }

    // Per-field contribution: each field probed onto the baseline on its own.
    const perField = {};
    for (const f of Object.keys(PROBES)) {
        const r = await runSession(baselineSrc, [f]);
        perField[f] = r.bytes - baseline.bytes;
    }

    const delta = enriched.bytes - baseline.bytes;
    const pct = (delta / baseline.bytes) * 100;
    const out = {
        game: "CYCLE_CARBON",
        session: {
            events: baseline.events, posts: baseline.posts,
            description: "1 BEGIN + " + TURNS + " turns x (4 PREVIEW_HOVER + 1 PREVIEW_CLICK" +
                " + 1 CARD_PLAY) + 1 COMPLETE  [CARBON variant; all three variants log identical shapes]",
        },
        baseline_bytes: baseline.bytes,
        enriched_bytes: enriched.bytes,
        delta_bytes: delta,
        delta_pct: Number(pct.toFixed(2)),
        baseline_bytes_per_event: Number((baseline.bytes / baseline.events).toFixed(1)),
        enriched_bytes_per_event: Number((enriched.bytes / enriched.events).toFixed(1)),
        per_field_bytes: perField,
        gate: pct < 20 ? "under 20%" : "over 20% (gate relaxed 2026-12-16; reported, not enforced)",
    };

    if (process.argv.includes("--json")) {
        console.log(JSON.stringify(out, null, 2));
    } else {
        console.log("CYCLE_CARBON -- OGD 1.0 enrichment, measured from captured POST bodies\n");
        console.log("  session:           " + out.session.events + " events in " + out.session.posts + " POSTs");
        console.log("                     " + out.session.description);
        console.log("  baseline:          " + out.baseline_bytes + " B  (" + out.baseline_bytes_per_event + " B/event)");
        console.log("  enriched:          " + out.enriched_bytes + " B  (" + out.enriched_bytes_per_event + " B/event)");
        console.log("  delta:             +" + out.delta_bytes + " B  (+" + out.delta_pct + "%)");
        console.log("\n  per-field contribution (added to baseline alone):");
        for (const [k, v] of Object.entries(perField)) {
            console.log("    " + k.padEnd(20) + "+" + v + " B  (+" +
                ((v / baseline.bytes) * 100).toFixed(2) + "%)" +
                (SHIPPED.includes(k) ? "   SHIPPED" : "   dropped"));
        }
        console.log("\n  20% gate: " + out.gate);
    }
    return 0;
}

main().then((c) => process.exit(c)).catch((e) => { console.error(e); process.exit(1); });
