// TIN PROPHET (sealed research lab) — console-run.js
// Console simplification (16 December 2026; brief section 2 point 4 and section 8): the "Run" view of the
// facilitator's session page, the default. Loaded before app.js, which calls window.LabRunView(core)
// once with its own helpers (core: el, UI, api, fshape, store, renderIfChanged, releaseView, partStatus,
// pollNow, stageName, stageList, turnNumbers, isTurnStage, turnOfStage, stepLabel, timerLeftText,
// retentionBasis, stageAdvance, missingQuestionText, draftTurnNodes).
//
// Top to bottom: a status strip (the session, the stage, the turn clock with pause and extra time, one
// line per side), the one next action with the card it needs in place under it, "Needs you" (only when
// something waits for Control), then tabs that hold the page's existing cards unchanged. The view never
// builds a card: it moves the nodes app.js draws (ctx.parts) into place, and moves only those that are
// out of place, so typing, focus and an open confirmation survive the console's refresh. "All controls"
// puts every card back in the page's old order.
//
// It shows nothing the session page did not already have: every line is read from the same payloads
// (GET /api/sessions/:id, .../ai, .../adjudication), and every action calls a route the existing cards
// already call (POST .../advance, .../timer, .../close), or presses the existing card's own button.
(function () {
  "use strict";

  // The tabs, each tab's cards (its home) and the Run tab's fold; docs/console-map.md is checked against
  // this table (lab-server/test/console-map.test.js).
  var MAP = {
    tabs: [["run", "Run"], ["teams", "Teams and codes"], ["system", "The system"], ["records", "Records"], ["messages", "Messages"], ["settings", "Settings"], ["export", "Export and close"]],
    tabParts: {
      teams: ["liveStrip", "codes", "devices", "phones"],
      system: ["ai", "live", "fallbacks", "adversary", "transcripts", "shifts"],
      records: ["drafts", "earlier", "adjudication", "branch", "claims", "polls", "survey", "notesNote"],
      messages: ["queue", "answered", "hotline", "inject", "notices"],
      settings: ["head", "settings"],
      export: ["exports", "reveal", "debrief", "close"]
    },
    // The cards at the foot of the Run tab, folded, at any stage where they are not in its main list.
    fold: ["stage", "steps", "timer"]
  };

  window.LabRunView = function (core) {
    var el = core.el, UI = core.UI, api = core.api, fshape = core.fshape;

    var TABS = MAP.tabs.map(function (t) { return { id: t[0], label: t[1] }; });
    var TAB_IDS = {};
    TABS.forEach(function (t) { TAB_IDS[t.id] = t; });
    // Each tab's cards, in order (the Run tab's follow the stage: stagePlan).
    var TAB_PARTS = MAP.tabParts;
    // The cards that move between views and tabs (the strip, the next action and "Needs you" stay put).
    var MOVABLE = ["head", "liveStrip", "codes", "devices", "phones", "stage", "steps", "timer", "hotline", "queue", "answered", "drafts", "earlier", "polls",
      "inject", "notices", "branch", "adjudication", "claims", "shifts", "ai", "live", "fallbacks", "adversary", "transcripts", "survey", "reveal",
      "settings", "exports", "close", "debrief", "notesNote"];
    var TITLES = {
      head: "This session", liveStrip: "Live", codes: "Codes and links", devices: "Team devices", phones: "Phones", stage: "Stage", steps: "Steps", timer: "Timer",
      hotline: "Hotline", queue: "Questions and requests", drafts: "Live drafts", earlier: "Earlier turns", polls: "Confidence poll", inject: "Inject",
      notices: "Notices", branch: "Branch", adjudication: "Adjudication", claims: "Claims", shifts: "Assessment shifts", ai: "AI review",
      live: "Live system", fallbacks: "Model fallbacks", adversary: "Adversary move", transcripts: "Assistant transcripts", survey: "Survey",
      reveal: "Debrief reveal", settings: "Settings", exports: "Exports", close: "Close", notesNote: "Observers' notes"
    };
    // The cards at the foot of the Run tab, folded, at any stage where they are not in its main list.
    var FOLD = MAP.fold;

    function sessionPath(s) { return "/api/sessions/" + encodeURIComponent(s.id); }
    function groupSides(s) {
      var sides = fshape.sides(s);
      var keys = Object.keys(sides).length ? Object.keys(sides) : Object.keys(fshape.codes(s).sides);
      return keys.filter(function (k) { return !(sides[k] && sides[k].kind === "simulated"); });
    }
    // Small items (S1): the line that, in a rehearsal, stands where "No consent text is configured …" stands
    // in any other session (also on the Stage card).
    var CONSENT_STAND_IN_LINE = "No consent wording is installed on the lab server: in this rehearsal the phones show the rehearsal stand-in in its place, and nothing entered on them is research data.";
    function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }
    function listWords(items) { return items.length <= 1 ? items.join("") : items.slice(0, -1).join(", ") + " and " + items[items.length - 1]; }

    // A card the session's mode or condition never uses is not shown in the Run view (it says so in
    // All controls): the simulated adversary in a duel, the live system outside condition C.
    function available(name, s) {
      if (name === "adversary") return s.mode === "lab";
      if (name === "ai" || name === "live") return s.condition === "C";
      if (name === "fallbacks") return s.condition === "C" || s.mode === "lab";
      if (name === "debrief") return !!s.debrief;
      // Private answers on phones (stage 3): only in a session that uses them.
      if (name === "phones") return !!s.windows;
      return true;
    }

    // Console polish (D5): no basis is recorded for sending participants' text to the model provider, in a
    // session that sends it (condition C or lab mode, a hosted model), unless it is a rehearsal on the
    // stand-in provider. Shown once, as a banner at the top of the Run view.
    function retentionNeeded(s) {
      var provider = fshape.provider(s);
      return (s.condition === "C" || s.mode === "lab") && core.retentionBasis(s) === "none" && provider !== "local" && !(provider === "mock" && s.settings && s.settings.rehearsal) && s.status !== "closed";
    }

    function reportBackOut(s, n) { var rb = s.reportBacks && s.reportBacks[String(n)]; return !!(rb && !rb.withdrawn); }
    function branchNeeded(s, n) {
      var turns = core.turnNumbers(s);
      return n === 1 && turns.indexOf(2) >= 0 && !(fshape.branch(s).confirmed);
    }
    function adversaryWaiting(s, n) {
      if (s.mode !== "lab") return false;
      var adv = s.adversaryReview && s.adversaryReview[String(n)];
      return !(adv && adv.status === "approved");
    }
    // The simulated adversary's move for turn n is generated and waits for Control's approval.
    function adversaryToApprove(s, n) {
      if (s.mode !== "lab") return false;
      var adv = s.adversaryReview && s.adversaryReview[String(n)];
      return !!(adv && adv.generated && adv.status !== "approved" && adv.status !== "failed");
    }
    // Condition C: the sides whose turn-n assessment is generated and waits for Control's approval (the
    // team cannot go on with it until then).
    function assessmentsToApprove(s, n) {
      if (s.condition !== "C") return [];
      return Object.keys(s.aiReview || {}).filter(function (side) {
        var r = (s.aiReview[side] || {})[String(n)] || {};
        return !!(r.generated && r.status !== "approved" && r.status !== "superseded" && r.status !== "failed");
      });
    }

    // What the Run tab holds at this stage, and which card sits in place under the next action.
    function stagePlan(s) {
      var lab = s.mode === "lab";
      if (s.status === "closed") return { run: ["exports", "close"], inPlace: [] };
      var m = /^(turn|statements)(\d+)$/.exec(s.stage || "");
      if (s.stage === "setup") return { run: ["codes", "devices"], inPlace: [] };
      if (s.stage === "briefing") return { run: ["codes", "devices", "survey"], inPlace: [] };
      if (m && m[1] === "turn") {
        // Review fixes (R3): a lab-mode move waiting for approval is shown in place under the next action.
        var approve = lab && adversaryToApprove(s, Number(m[2]));
        // Private answers on phones (stage 3): the Phones card beside the steps and the clock in a turn.
        return { run: ["steps", "timer"].concat(s.windows ? ["phones"] : [], lab && !approve ? ["adversary"] : []), inPlace: approve ? ["adversary"] : [] };
      }
      if (m) {
        var n = Number(m[2]);
        var inPlace = lab && adversaryWaiting(s, n) ? ["adversary"] : (branchNeeded(s, n) ? ["branch"] : (!reportBackOut(s, n) ? ["adjudication"] : []));
        var run = ["adjudication"].concat(n === 1 && core.turnNumbers(s).indexOf(2) >= 0 ? ["branch"] : [], lab ? ["adversary"] : [], ["claims"], s.windows ? ["phones"] : []);
        return { run: run.filter(function (p) { return inPlace.indexOf(p) < 0; }), inPlace: inPlace };
      }
      if (s.stage === "survey") return { run: ["survey", "polls"], inPlace: [] };
      if (s.stage === "debrief") return { run: ["reveal", "debrief"], inPlace: [] };
      return { run: [], inPlace: [] };
    }

    // ---------------------------------------------------------------- the next action

    // What is still open for Control, in words, for the advance confirmations.
    function outstanding(s) {
      var items = (s.queue && s.queue.items) || [];
      var requests = items.filter(function (i) { return i.type === "request"; }).length;
      var held = items.filter(function (i) { return i.type === "hotline" && i.status === "held"; }).length;
      var out = [];
      if (requests) out.push(plural(requests, "question or request", "questions or requests") + " waiting for an answer");
      if (held) out.push(plural(held, "hotline message") + " held");
      return out.length ? " Still open: " + out.join("; ") + "." : "";
    }

    function missingInTurn(s, n) {
      var out = [];
      groupSides(s).forEach(function (side) {
        var sub = fshape.submission(s, side, n);
        var what = [];
        if (!(sub && sub.record)) what.push("no decision");
        // A turn the lock expiry closed needs no statement (the lock ends the side's turn), as on the server
        // (session.js missingForTurn).
        if (!(sub && (sub.statement || sub.statementDeclined || sub.locked)) && !(s.statementsReleased && s.statementsReleased[String(n)])) what.push("no public statement");
        if (what.length) out.push(fshape.sideName(s, side) + ": " + what.join(" and "));
      });
      if (adversaryWaiting(s, n)) out.push("the simulated adversary's move is not approved");
      return out;
    }

    // Console polish (D8): "both teams" only where there are two; in lab mode one group plays.
    function teamsWord(s, cap) {
      var one = groupSides(s).length === 1;
      var w = one ? "the team" : "both teams";
      return cap ? w.charAt(0).toUpperCase() + w.slice(1) : w;
    }

    function nextPlan(s) {
      var stages = core.stageList(s);
      var idx = stages.indexOf(s.stage);
      var next = idx >= 0 && idx < stages.length - 1 ? stages[idx + 1] : null;
      var rehearsal = !!(s.settings && s.settings.rehearsal);
      var sides = groupSides(s);
      if (s.status === "closed") return { kind: "none", label: "The session is closed", text: "Every code has stopped working. The exports remain available under Export and close, where the session can also be deleted once the exports are safe." };
      var m = /^(turn|statements)(\d+)$/.exec(s.stage || "");
      if (s.stage === "setup") {
        var live = (s.live && s.live.sides) || {};
        var notIn = sides.filter(function (k) { var v = live[k] || {}; return !(v.writer || (v.devices || []).length); }).map(function (k) { return fshape.sideName(s, k); });
        return { kind: "advance", to: "briefing", label: "Open the briefing", question: "Open the briefing for " + teamsWord(s) + "? Each team's screen moves from the waiting screen to its onboarding screen and brief.",
          text: "Each team reads its onboarding screen and brief, then presses Ready. " + (notIn.length ? "No device has signed in yet for " + listWords(notIn) + ": the codes are under Teams and codes." : "Every team has a device signed in.") };
      }
      if (s.stage === "briefing") {
        var notReady = sides.filter(function (k) { return !fshape.ready(s, k); }).map(function (k) { return fshape.sideName(s, k); });
        return { kind: "advance", to: next, label: notReady.length ? "Open " + core.stageName(next) + " anyway" : "Open " + core.stageName(next),
          question: (notReady.length ? listWords(notReady) + (notReady.length === 1 ? " has" : " have") + " not pressed Ready. Open " + core.stageName(next) + " anyway?" : "Open " + core.stageName(next) + " for " + teamsWord(s) + "?") + outstanding(s),
          // Small items (S6, 3): with every team ready the confirmation reads Confirm, as for every other stage move.
          yesLabel: notReady.length ? "Open anyway" : null,
          text: notReady.length ? "Not ready yet: " + listWords(notReady) + ". You can open the turn anyway." : (sides.length === 1 ? "The team has pressed Ready." : "Both teams have pressed Ready.") };
      }
      if (m && m[1] === "turn") {
        var n = Number(m[2]);
        // Review fixes (R3): an approval Control can give comes before going on without it.
        if (adversaryToApprove(s, n)) return { kind: "card", card: "adversary", buttons: ["Approve move"], label: "Approve the adversary's move",
          text: "The simulated adversary's Turn " + n + " move is ready. Read it in the card below, then approve it. The report-back needs it." };
        var toApprove = assessmentsToApprove(s, n).map(function (k) { return fshape.sideName(s, k); });
        if (toApprove.length) return { kind: "jump", card: "ai", label: toApprove.length > 1 ? "Approve the assessments" : "Approve the assessment",
          text: listWords(toApprove) + (toApprove.length > 1 ? " are" : " is") + " waiting for " + (toApprove.length > 1 ? "their" : "its") + " Turn " + n + " assessment: " + (toApprove.length > 1 ? "the teams cannot go on until you approve them." : "the team cannot go on until you approve it.") + " Read it in the AI review card (The system), then approve it." };
        var missing = missingInTurn(s, n);
        // The sides whose turn the lock expiry closed without a public statement (nothing is missing for them).
        var lockedNoStatement = groupSides(s).filter(function (k) { var sub = fshape.submission(s, k, n); return !!(sub && sub.locked && !sub.statement && !sub.statementDeclined); }).map(function (k) { return fshape.sideName(s, k); });
        var decisionsIn = sides.length === 1 ? "The team's decision is in." : "Both teams' decisions are in.";
        var phonesLine = phonesEndingAtReportBack(s, n);
        var inWords = lockedNoStatement.length ? " The clock's lock ended the turn of " + listWords(lockedNoStatement) + " with no public statement." : "";
        // Review fixes (R1): every advance is confirmed. With something missing, the confirmation says what;
        // the server's override (which names what the server finds missing) opens at once if it refuses.
        return { kind: "advance", to: next, openOverride: missing.length > 0,
          label: missing.length ? "Go to Report-back " + n + " anyway" : "Go to Report-back " + n,
          question: missing.length
            ? "Close Turn " + n + " now? Still missing: " + missing.join("; ") + "." + outstanding(s) + phonesLine + " If the server agrees that something is missing, you are then asked to confirm the override."
            : "Close Turn " + n + " and open Report-back " + n + "? " + (inWords ? decisionsIn + inWords : (sides.length === 1 ? "The team's decision and statement are in." : "Both teams' decisions and statements are in.")) + outstanding(s) + phonesLine,
          yesLabel: missing.length ? "Close the turn" : null,
          // Console polish (D7): kept short, so that it stays on a phone's first screen.
          text: (missing.length ? "Still missing: " + missing.join("; ") + ". You can go anyway: you confirm twice, and the override is recorded." : (inWords ? decisionsIn + inWords : (sides.length === 1 ? "The team has committed its decision and its public statement." : "Both teams have committed their decision and their public statement."))) + phonesLine };
      }
      if (m) {
        var t = Number(m[2]);
        if (s.mode === "lab" && adversaryWaiting(s, t)) return { kind: "card", card: "adversary", buttons: ["Approve move", "Generate the move now"], label: "Approve the adversary's move", text: "The simulated adversary's Turn " + t + " move is not approved yet. Read it in the card below, then approve it (or generate it, if it has not been)." };
        if (branchNeeded(s, t)) {
          var b = fshape.branch(s);
          var hasSuggestion = b.suggested && Object.keys(b.suggested).length;
          return { kind: "card", card: "branch", buttons: ["Confirm branch", "Re-confirm branch"], label: "Check the branch", disabled: !hasSuggestion,
            // Small items (S6, 4): the press opens the one question, the Branch card's "Confirm these cells for
            // Turn 2?", so the button does not itself read as a confirmation.
            text: hasSuggestion ? "Turn 2 opens from the cells confirmed here. The suggestion and its rule are below; change a cell only for a reason you can give. Check the branch asks one question, which confirms the cells. Then publish the report-back." : "The branch suggestion is not ready yet: it appears once both sides' Turn 1 is in." };
        }
        if (!reportBackOut(s, t)) return { kind: "card", card: "adjudication", buttons: ["Publish the report-back"], label: "Publish the report-back",
          text: "Each side reads its report-back once it is published. Below: add a narrative or a prepared event if needed, press Preview to read exactly what each side will see, then publish." };
        if (next === "survey") {
          return { kind: "advance", to: next, label: "Open the survey",
            question: (rehearsal ? "Open the survey? Play ends for " + teamsWord(s) + "." : "Open the survey? This ends play for " + teamsWord(s) + ": no turn can be played or changed after it. You can still come back, with a reason, until the first survey answer is in or the debrief is opened; after that play cannot be reopened in this session.") + outstanding(s),
            yesLabel: rehearsal ? null : "End play for " + teamsWord(s),
            text: "The Turn " + t + " report-back is published. Opening the survey ends play: each participant answers on their phone, before any discussion." };
        }
        return { kind: "advance", to: next, label: "Open " + core.stageName(next), question: "Open " + core.stageName(next) + " for " + teamsWord(s) + "?" + outstanding(s),
          text: "The Turn " + t + " report-back is published." + (outstanding(s) ? outstanding(s) : "") };
      }
      if (s.stage === "survey") {
        var c = fshape.counts(s);
        return { kind: "advance", to: next, label: "Open the debrief",
          question: "Open the debrief for " + teamsWord(s) + "?" + (rehearsal ? "" : " Once it is open, play can no longer be reopened in this session.") + (c.survey < c.consented ? " Only " + c.survey + " of " + c.consented + " surveys are in." : ""),
          text: "Surveys in: " + c.survey + " of " + c.consented + " participants who consented." + (c.survey < c.consented ? " Wait for the rest before you open the debrief." : " Every survey is in.") };
      }
      if (s.stage === "debrief") return { kind: "close", label: "Close the session",
        question: "Close this session? All group and observer codes stop working; every terminal and phone will show 'This session has closed'. Tell the room first. Exports remain available.",
        // Small items (S6, 8): the team screens show the whole debrief at once; only the projector goes by section.
        text: "The team screens show the whole debrief at once. The projector goes section by section: show each from the Debrief reveal card below. Download the exports (Export and close) before you close: closing stops every code." };
      return { kind: "none", label: "No next action", text: "" };
    }

    // ---------------------------------------------------------------- "Needs you"

    function needsItems(s, ai) {
      var out = [];
      var sideName = function (k) { return fshape.sideName(s, k); };
      var items = (s.queue && s.queue.items) || [];
      var kinds = { clarification: "question about the materials", rfi: "request for information", third_party: "message to a third party" };
      items.forEach(function (i) {
        if (i.type === "request") out.push({ key: "q:" + i.id, text: sideName(i.side) + " · " + (kinds[i.kind] || i.kind) + (i.turn ? " · Turn " + i.turn : "") + ": “" + String(i.text || "") + "”", button: "Answer", part: "queue", selector: '[id="answer-' + i.id + '"]' });
        else if (i.type === "hotline" && i.status === "held") out.push({ key: "h:" + i.id, text: sideName(i.side) + " · hotline message held: “" + String(i.text || "") + "”", button: "Hold or release", part: "hotline", selector: '[data-message="' + i.id + '"] button' });
      });
      var reasoning = (ai && ai.reasoning) || {};
      Object.keys(reasoning).forEach(function (side) {
        Object.keys(reasoning[side] || {}).forEach(function (tn) {
          var r = reasoning[side][tn] || {};
          if (r.status === "held") out.push({ key: "rs:" + side + ":" + tn, text: sideName(side) + "'s Turn " + tn + " reasoning is held by a check.", button: "Review it", part: "ai", selector: '.reasoning-card[data-side="' + side + '"][data-turn="' + tn + '"]' });
          if (r.status === "unavailable") out.push({ key: "ru:" + side + ":" + tn, text: sideName(side) + "'s Turn " + tn + " reasoning could not be had from the model; the team reads that none is available.", button: "Look", part: "ai", selector: '.reasoning-card[data-side="' + side + '"][data-turn="' + tn + '"]' });
        });
      });
      if (s.condition === "C") Object.keys(s.aiReview || {}).forEach(function (side) {
        Object.keys(s.aiReview[side] || {}).forEach(function (tn) {
          var r = s.aiReview[side][tn] || {};
          if (r.status === "failed") out.push({ key: "af:" + side + ":" + tn, text: sideName(side) + "'s Turn " + tn + " assessment failed to generate.", button: "Look", part: "ai" });
          else if (r.generated && r.status !== "approved" && r.status !== "superseded") out.push({ key: "aa:" + side + ":" + tn, text: sideName(side) + "'s Turn " + tn + " assessment awaits your approval.", button: "Review it", part: "ai" });
        });
      });
      if (s.mode === "lab") Object.keys(s.adversaryReview || {}).forEach(function (tn) {
        var a = s.adversaryReview[tn] || {};
        if (a.status === "failed") out.push({ key: "vf:" + tn, text: "The simulated adversary's Turn " + tn + " move failed to generate.", button: "Look", part: "adversary" });
        else if (a.generated && a.status !== "approved") out.push({ key: "va:" + tn, text: "The simulated adversary's Turn " + tn + " move awaits your approval.", button: "Review it", part: "adversary" });
      });
      var inTurn = core.isTurnStage(s.stage) && s.status !== "closed";
      var live = (s.live && s.live.sides) || {};
      var turn = core.turnOfStage(s.stage);
      var t = s.timer || {};
      var tSides = t.sides || {};
      groupSides(s).forEach(function (side) {
        var v = live[side] || {};
        var m = v.model || {};
        if (inTurn && v.mode !== "any" && !v.writer) out.push({ key: "w:" + side, text: sideName(side) + " has no writing device: the next device that records anything writes.", button: "Team devices", part: "devices" });
        else if (inTurn && v.mode !== "any" && v.writer && !v.writer.connected) out.push({ key: "wc:" + side, text: sideName(side) + "'s writing device (" + v.writer.label + ") is not in contact.", button: "Team devices", part: "devices" });
        if (m.fallbacksThisTurn) out.push({ key: "f:" + side, text: sideName(side) + "'s system fell back to scripted content " + plural(m.fallbacksThisTurn, "time") + " this turn.", button: "Model fallbacks", part: "fallbacks" });
        else if (m.last && m.last.outcome && m.last.outcome !== "ok" && m.usesModel) out.push({ key: "fl:" + side, text: sideName(side) + "'s last model call: " + m.last.kind + ", " + m.last.outcome + ".", button: "Model fallbacks", part: "fallbacks" });
        var sub = turn ? fshape.submission(s, side, turn) : null;
        var expired = !!(tSides[side] && tSides[side].expired) || !!(t.expired || t.expiredAt);
        if (inTurn && expired && !(sub && sub.record)) out.push({ key: "x:" + side, text: "The clock has run out and " + sideName(side) + "'s decision is not in.", button: "Timer", part: "timer", extend: side });
      });
      if ((s.condition === "C" || s.mode === "lab") && s.providerNow && s.providerNow.available === false && s.status !== "closed") out.push({ key: "pv", text: "The model provider is not available on the server now: every call falls back to scripted content.", button: "Live system", part: s.condition === "C" ? "live" : "fallbacks" });
      if (s.stage === "survey") {
        var c = fshape.counts(s);
        if (c.survey < c.consented) out.push({ key: "sv", text: (c.consented - c.survey) + " of " + c.consented + " surveys are still outstanding.", button: "Survey counts", part: "survey" });
      }
      // Small items (S2): calls of this session answered by a model other than the session's own (the
      // refusal fallback's, or another configured or served model), one line per side and turn. Marked seen,
      // a line stays away while its count stands; a new call for that side and turn brings it back. The mark
      // is kept for this console's browser tab (otherCallsSeen).
      otherModelCalls(s).forEach(function (g) {
        if (g.calls <= otherCallsSeen(s, g.side, g.turn)) return;
        out.push({ key: "om:" + g.side + ":" + g.turn, text: sideName(g.side) + " · Turn " + g.turn + ": " + plural(g.calls, "model call") + " answered by a model other than the session's own (" + g.models.join(", ") + "). A session in which another model answered is not a research session.", button: "Model fallbacks", part: "fallbacks", seen: { side: g.side, turn: g.turn, calls: g.calls } });
      });
      // The header's warnings (kept under Settings in this view). Console polish (D5): the missing retention
      // basis is a banner at the top of the page (retentionNeeded), not an item that waits for Control.
      var provider = fshape.provider(s);
      if (s.status !== "closed" && s.settings && s.settings["ai.fallbacks"] === "default" && s.providerNow && s.providerNow.fallbacks === "default" && provider !== "local") out.push({ key: "fb", text: "The refusal fallback is on: another model may answer a call the configured model declines.", button: "Settings", part: "settings" });
      // Small items (S1): in a rehearsal the phones use the server's stand-in, so nothing waits for Control
      // (needsNotes says so, uncounted); in any other session the line stays as it was.
      // Private answers on phones (stage 3, PLAY-10): in a session that uses them, the line says what it
      // stops (the rehearsal stand-in still counts as consent, so a rehearsal has no such line).
      if (s.consentStatus && !s.consentStatus.present && !s.consentStatus.standIn && s.status !== "closed") out.push({ key: "cs", text: s.windows ? "Phones cannot answer: no consent text is loaded. No phone can record consent, so no one can answer the private questions on their phone." : "No consent text is configured on the lab server: participants cannot record consent.", button: "Stage", part: "stage" });
      return out;
    }

    // Small items (S2): the session's calls answered by another model, grouped by side and turn, in order.
    function otherModelCalls(s) {
      var ai = s.ai || {};
      var all = [].concat(ai.servedByOtherModel || [], ai.servedByFallback || []);
      var groups = {}, order = [];
      all.forEach(function (x) {
        if (!x || !x.side) return;
        var k = x.side + ":" + x.turn;
        if (!groups[k]) { groups[k] = { side: x.side, turn: String(x.turn), calls: 0, models: [] }; order.push(k); }
        groups[k].calls++;
        var m = x.model || "model not named";
        if (groups[k].models.indexOf(m) < 0) groups[k].models.push(m);
      });
      return order.map(function (k) { return groups[k]; });
    }
    function otherCallsSeenKey(s, side, turn) { return "otherModelSeen." + s.id + "." + side + "." + turn; }
    function otherCallsSeen(s, side, turn) { return Number(core.store.get(otherCallsSeenKey(s, side, turn))) || 0; }

    // Lines shown with "Needs you" that wait for nothing from Control, so they are not counted.
    function needsNotes(s) {
      var out = [];
      if (s.consentStatus && !s.consentStatus.present && s.consentStatus.standIn && s.status !== "closed") out.push({ key: "csr", text: CONSENT_STAND_IN_LINE });
      return out;
    }

    // ---------------------------------------------------------------- build

    function build(ctx, o) {
      var parts = ctx.parts;
      var R = { view: o.view, tab: TAB_IDS[o.tab] ? o.tab : "run", lastS: null, placeOf: {}, heads: {}, pointers: {}, tabButtons: {}, panels: {} };
      ctx.run = R;

      // The view switch, above both views.
      var bRun = el("button", { type: "button", class: "btn btn-small", id: "viewRun" }, "Run view");
      var bAll = el("button", { type: "button", class: "btn btn-small", id: "viewAll" }, "All controls");
      bRun.addEventListener("click", function () { select("run", R.tab, { user: true }); });
      bAll.addEventListener("click", function () { select("all", R.tab, { user: true }); });
      R.switcher = el("div", { class: "view-switch actions", role: "group", "aria-label": "Console view" }, [bRun, bAll,
        el("span", { class: "muted small view-hint" }, "The Run view shows what the stage needs; All controls shows every card in one long page.")]);
      R.viewButtons = { run: bRun, all: bAll };

      // The tabs: real buttons, one selected; arrow keys, Home and End move between them.
      var tablist = el("div", { class: "run-tabs", role: "tablist", "aria-label": "Console sections" });
      // Console polish (D7): the tabs are one row that scrolls sideways; an end that is cut off is shaded
      // (data-cut), and the selected tab is always scrolled into the row.
      var tabScroller = el("div", { class: "run-tabs-scroll", id: "runTabsScroll" }, [tablist]);
      function markCut() {
        var left = tabScroller.scrollLeft > 2;
        var right = tabScroller.scrollLeft + tabScroller.clientWidth < tabScroller.scrollWidth - 2;
        tabScroller.setAttribute("data-cut", (left ? "start" : "") + (left && right ? " " : "") + (right ? "end" : "") || "none");
      }
      tabScroller.addEventListener("scroll", markCut, { passive: true });
      window.addEventListener("resize", markCut);
      R.markCut = markCut;
      var panelsWrap = el("div", { class: "run-panels" });
      TABS.forEach(function (t) {
        var b = el("button", { type: "button", role: "tab", id: "tab-" + t.id, "aria-controls": "panel-" + t.id, class: "run-tab" }, t.label);
        b.addEventListener("click", function () { select("run", t.id, { user: true }); });
        R.tabButtons[t.id] = b;
        tablist.appendChild(b);
        var p = el("div", { role: "tabpanel", id: "panel-" + t.id, "aria-labelledby": "tab-" + t.id, class: "run-panel screen" });
        R.panels[t.id] = p;
        panelsWrap.appendChild(p);
      });
      tablist.addEventListener("keydown", function (e) {
        var ids = TABS.map(function (t) { return t.id; });
        var i = ids.indexOf(R.tab);
        var to = null;
        if (e.key === "ArrowRight") to = ids[(i + 1) % ids.length];
        else if (e.key === "ArrowLeft") to = ids[(i - 1 + ids.length) % ids.length];
        else if (e.key === "Home") to = ids[0];
        else if (e.key === "End") to = ids[ids.length - 1];
        if (!to) return;
        e.preventDefault();
        select("run", to, { user: true });
        R.tabButtons[to].focus();
      });
      R.inPlace = el("div", { class: "run-inplace screen", id: "runInPlace" });
      R.foldBody = el("div", { class: "screen" });
      R.fold = el("details", { class: "run-fold", id: "runFold" }, [el("summary", null, "Back, the stage list, steps and the clock"), R.foldBody]);
      R.settingsBody = el("div", { class: "screen" });
      R.settingsFold = el("details", { class: "run-fold", id: "settingsFold" }, [el("summary", null, "Every setting of this session"), R.settingsBody]);
      R.settingsFoldFor = null;
      R.stageNote = el("p", { class: "muted small", id: "runStageNote" });
      // Review fixes (R2): "Needs you" sits above the card in place, so it is on the first screen at every stage.
      // Console polish (D5): the retention banner, once, at the top of the view.
      R.banner = el("div", { class: "run-banner", id: "runRetentionBanner", role: "alert" });
      R.banner.hidden = true;
      R.tabsWrap = el("div", { class: "run-tabs-wrap", id: "runTabsWrap" }, [tabScroller, panelsWrap]);
      UI.append(o.runBox, [R.banner, parts.strip, parts.next, parts.needs, R.inPlace, R.tabsWrap]);
      parts.needs.hidden = true;
      R.boxes = o;

      function heading(name) {
        if (name === "answered" || name === "debrief") return null;
        if (!R.heads[name]) R.heads[name] = el("h2", { class: "section-head", id: "run-h-" + name, tabindex: "-1" }, TITLES[name] || name);
        return R.heads[name];
      }
      function pointer(tab, name, where) {
        var key = tab + ":" + name + ":" + where;
        if (!R.pointers[key]) {
          var go = el("button", { type: "button", class: "btn btn-small btn-quiet" }, "Go to it");
          go.addEventListener("click", function () { jump(name); });
          R.pointers[key] = el("p", { class: "muted small run-pointer", "data-part": name }, [(TITLES[name] || name) + (where === "inplace" ? " is shown above, under the next action. " : " is on the Run tab at this stage. "), go]);
        }
        return R.pointers[key];
      }
      // The bottom of the sticky top bar (0 when it scrolls away): a part above it is out of sight.
      function barBottom() {
        var bar = document.querySelector(".topbar");
        if (!bar || !window.getComputedStyle || window.getComputedStyle(bar).position !== "sticky") return 0;
        return Math.max(0, bar.getBoundingClientRect().bottom);
      }
      // Console polish review (R1): after a scroll to the start, a part still under the top bar (taller on a
      // narrow window than the landing offset in lab.css allows for) is moved down just below it.
      function clearBar(node) {
        if (!node || !node.getBoundingClientRect) return;
        var under = barBottom() + 8 - node.getBoundingClientRect().top;
        if (under > 0) window.scrollBy(0, -under);
      }
      // Put `nodes` into `box` in order, moving only the nodes that are out of place.
      function place(box, nodes) {
        nodes = nodes.filter(Boolean);
        for (var i = 0; i < nodes.length; i++) if (box.childNodes[i] !== nodes[i]) box.insertBefore(nodes[i], box.childNodes[i] || null);
        while (box.childNodes.length > nodes.length) box.removeChild(box.lastChild);
      }
      function withHead(name) { return [heading(name), parts[name]]; }

      function layout(s) {
        s = s || R.lastS;
        R.viewButtons.run.setAttribute("aria-pressed", R.view === "run" ? "true" : "false");
        R.viewButtons.all.setAttribute("aria-pressed", R.view === "all" ? "true" : "false");
        R.viewButtons.run.classList.toggle("btn-primary", R.view === "run");
        R.viewButtons.all.classList.toggle("btn-primary", R.view === "all");
        place(o.viewHolder, R.view === "run" ? [o.runBox, o.park] : [o.allBox]);
        if (R.view === "all") {
          place(o.allTop, [parts.head]);
          place(o.allBox, o.allNodes);
          place(o.park, [parts.earlier, parts.notesNote]);
          return;
        }
        place(o.allTop, []);
        TABS.forEach(function (t) {
          var on = t.id === R.tab;
          R.tabButtons[t.id].setAttribute("aria-selected", on ? "true" : "false");
          R.tabButtons[t.id].setAttribute("tabindex", on ? "0" : "-1");
          R.panels[t.id].hidden = !on;
        });
        if (!s) { place(o.park, MOVABLE.map(function (n) { return parts[n]; })); return; }
        var plan = stagePlan(s);
        var ok = function (n) { return available(n, s); };
        var inPlace = plan.inPlace.filter(ok);
        var runMain = plan.run.filter(ok);
        var fold = FOLD.filter(function (n) { return runMain.indexOf(n) < 0 && inPlace.indexOf(n) < 0; });
        var placeOf = {};
        inPlace.forEach(function (n) { placeOf[n] = "inplace"; });
        MOVABLE.forEach(function (n) {
          if (placeOf[n]) return;
          if (!ok(n)) { placeOf[n] = "park"; return; }
          if (R.tab !== "run" && (TAB_PARTS[R.tab] || []).indexOf(n) >= 0) placeOf[n] = R.tab;
          else if (runMain.indexOf(n) >= 0) placeOf[n] = "run";
          else if (fold.indexOf(n) >= 0) placeOf[n] = "fold";
          else {
            var home = TABS.filter(function (t) { return (TAB_PARTS[t.id] || []).indexOf(n) >= 0; })[0];
            placeOf[n] = home ? home.id : "park";
          }
        });
        R.placeOf = placeOf;
        place(R.inPlace, [].concat.apply([], inPlace.map(withHead)));
        R.inPlace.hidden = !inPlace.length;
        // The Run tab: what this stage needs, then the fold.
        R.stageNote.textContent = "At " + core.stageName(s.stage) + (s.status === "closed" ? " (closed)" : "") + ", this tab holds only what the stage needs. The other tabs hold every other card.";
        var runNodes = [R.stageNote];
        runMain.forEach(function (n) { runNodes = runNodes.concat(placeOf[n] === "run" ? withHead(n) : [pointer("run", n, "elsewhere")]); });
        place(R.foldBody, [].concat.apply([], fold.filter(function (n) { return placeOf[n] === "fold"; }).map(withHead)));
        R.fold.hidden = !fold.length;
        runNodes.push(R.fold);
        place(R.panels.run, runNodes);
        // Every other tab: its cards, or a pointer to where a card is shown at this stage.
        TABS.forEach(function (t) {
          if (t.id === "run") return;
          var nodes = [];
          (TAB_PARTS[t.id] || []).filter(ok).forEach(function (n) {
            if (placeOf[n] === t.id) nodes = nodes.concat(n === "settings" ? [R.settingsFold] : withHead(n));
            else if (placeOf[n] === "inplace") nodes.push(pointer(t.id, n, "inplace"));
            else if (placeOf[n] === "run" || placeOf[n] === "fold") nodes.push(pointer(t.id, n, "run"));
          });
          place(R.panels[t.id], nodes);
        });
        // Settings: open until Turn 1 has opened, folded after (Control may open it again).
        var turn1Opened = !!(s.turnReleasedAt && s.turnReleasedAt["1"]) || s.status === "closed";
        if (R.settingsFoldFor !== turn1Opened) { R.settingsFold.open = !turn1Opened; R.settingsFoldFor = turn1Opened; }
        place(R.settingsBody, placeOf.settings === "settings" ? [parts.settings] : []);
        place(o.park, MOVABLE.filter(function (n) { return placeOf[n] === "park"; }).map(function (n) { return parts[n]; }));
      }

      // Choose the view and the tab; remembered for this browser tab, and written into the address when
      // Control chose it (so a reload keeps it).
      function select(view, tab, opts) {
        opts = opts || {};
        var changedView = view !== R.view;
        R.view = view === "all" ? "all" : "run";
        if (TAB_IDS[tab]) R.tab = tab;
        core.store.set("console.view", R.view);
        core.store.set("console.tab." + ctx.id, R.tab);
        if (opts.user) {
          var hash = "#console/session/" + encodeURIComponent(ctx.id) + "/" + R.view + (R.view === "run" && R.tab !== "run" ? "/" + R.tab : "");
          try { history.replaceState(null, "", location.pathname + location.search + hash); } catch (e) { /* the address stays */ }
        }
        layout(null);
        if (opts.user && R.view === "run") {
          // Console polish (D7): the chosen tab in the row's view.
          var b = R.tabButtons[R.tab];
          if (b && b.scrollIntoView) b.scrollIntoView({ block: "nearest", inline: "nearest" });
          markCut();
          // Console polish (D6): a tab chosen while the page is scrolled down lands with its top in view, not
          // deep in the previous tab's scroll: the Run tab at the top of the page (the strip and the next
          // action), any other with the tab row just under the top bar.
          if (!opts.noScroll) {
            var top = R.tabsWrap.getBoundingClientRect().top;
            if (R.tab === "run") { if (window.scrollY > 0) window.scrollTo(0, 0); }
            else if (top < barBottom() || top > (window.innerHeight || 800) * 0.4) { R.tabsWrap.scrollIntoView({ block: "start" }); clearBar(R.tabsWrap); }
          }
        }
        // Console polish (D1): All controls shows the adjudication card's folds open, as the page was.
        if (changedView && ctx.parts.adjudication) {
          ctx.adjFolds = {};
          Array.prototype.forEach.call(ctx.parts.adjudication.querySelectorAll("details.adj-fold"), function (d) { d.open = R.view === "all" || d.hasAttribute("data-open-default"); });
        }
        // The Settings card is grouped in the Run view only: the next poll redraws it (unless it is being edited).
        if (changedView) core.pollNow(true);
      }
      R.select = function (view, tab) { select(view, tab, {}); };

      // Show a card: select the tab that holds it (or open the Run tab's fold), then bring it into view and
      // put the focus on `selector` inside it, else on its heading.
      function jump(name, selector) {
        var where = R.placeOf[name];
        if (where !== "inplace") {
          var tab = where === "run" || where === "fold" ? "run" : (TAB_IDS[where] ? where : null);
          if (!tab) { var home = TABS.filter(function (t) { return (TAB_PARTS[t.id] || []).indexOf(name) >= 0; })[0]; tab = home ? home.id : "run"; }
          select("run", tab, { user: true, noScroll: true });
          if (R.placeOf[name] === "fold") R.fold.open = true;
          if (R.placeOf[name] === "settings" && name === "settings") R.settingsFold.open = true;
        }
        var node = ctx.parts[name];
        var target = selector ? node.querySelector(selector) : null;
        var focusable = target && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName) ? target : null;
        var head = R.heads[name];
        // Console polish (D6): the top of the part (its heading) comes into view first; the field or button
        // it leads to is then brought in only if it would still be below the screen.
        (head || node).scrollIntoView({ block: "start" });
        clearBar(head || node);
        // Console polish review (R1): the field is brought up only as far as the heading stays below the top
        // bar; only a field still out of sight after that is scrolled to, heading or not.
        if (target) {
          var vh = window.innerHeight || document.documentElement.clientHeight;
          var r = target.getBoundingClientRect();
          if (r.bottom > vh) {
            var room = head ? Math.max(0, head.getBoundingClientRect().top - (barBottom() + 8)) : Infinity;
            if (r.bottom - vh <= room) window.scrollBy(0, r.bottom - vh);
            else {
              // Verification fixes (B5): the field cannot come up with the heading still below the bar, so its own
              // item (a request's line and text) is put just below the bar instead, the field under it; only a
              // field too far below its item for both is brought up by itself. Verification fixes (F1): a field
              // that starts on the screen but would stay cut at the foot is brought up the same way, when the
              // heading then goes wholly above the screen (never left behind the bar).
              var item = target.closest ? target.closest(".queue-item") : null;
              var it = item ? item.getBoundingClientRect() : null;
              var top = barBottom() + 8;
              var fits = it && it.top > top && r.bottom - it.top <= vh - top;
              if (r.top > vh - 48) {
                if (fits) window.scrollBy(0, it.top - top);
                else target.scrollIntoView({ block: "nearest" });
              }
              else if (fits && (!head || head.getBoundingClientRect().bottom - (it.top - top) <= 0)) window.scrollBy(0, it.top - top);
              else if (room) window.scrollBy(0, room);
            }
          }
        }
        if (focusable) focusable.focus({ preventScroll: true });
        else if (head) head.focus({ preventScroll: true });
      }
      R.jump = jump;

      R.layout = layout;
      R.update = function (s, ai, adj) {
        R.lastS = s;
        // Small items (S6, 6): after "Answer" from Needs you, once that request is no longer waiting (answered
        // here or on another console), the console goes back to the tab it came from by itself, with a line
        // saying so. Leaving the Messages tab first cancels it.
        var back = R.answerReturn;
        if (back) {
          var waiting = ((s.queue && s.queue.items) || []).some(function (i) { return i.type === "request" && i.id === back.id; });
          if (R.view !== "run" || R.tab !== "messages") R.answerReturn = null;
          else if (!waiting) {
            R.answerReturn = null;
            select("run", back.tab, { user: true });
            var st = core.partStatus(ctx, "next");
            st.textContent = "Answer sent. Back on the " + (TAB_IDS[back.tab] ? TAB_IDS[back.tab].label : "Run") + " tab.";
            R.keepNextStatus = "answered";
            var nb = document.getElementById("nextAction"); if (nb) nb.focus({ preventScroll: true });
          }
        }
        // All controls shows none of the Run view's own parts: they are drawn while the Run view is shown
        // (switching views asks for a fresh poll at once).
        if (R.view === "run") { banner(ctx, s); strip(ctx, s); nextAction(ctx, s); needs(ctx, s, ai); earlier(ctx, s); notesNote(ctx); tabCounts(R, s, ai); R.markCut(); }
        layout(s);
      };
      return R;
    }

    // ---------------------------------------------------------------- the status strip

    // The side's own clock (its deadline is the turn's plus any extra time it was given), in seconds left
    // at the payload's time, or null.
    function sideSecondsLeft(s, side) {
      var v = ((s.timer || {}).sides || {})[side];
      if (!v) return null;
      if (v.running && v.endsAt && s.now) return (Date.parse(v.endsAt) - Date.parse(s.now)) / 1000;
      return typeof v.remainingSeconds === "number" ? v.remainingSeconds : null;
    }
    // The last time notice the platform sent the side in this turn (the Timer card lists them all), and
    // whether its screens have stopped showing it because time was added (as the server's own rule).
    function lastNotice(s, side, turn) {
      var list = (Array.isArray(s.timeNotices) ? s.timeNotices : []).filter(function (x) { return x.side === side && Number(x.turn) === Number(turn) && x.at; });
      if (!list.length) return null;
      var n = list[list.length - 1];
      var left = sideSecondsLeft(s, side);
      return { text: n.text, at: n.at, mark: n.mark, stale: left !== null && left > Number(n.mark) * 60 + 1 };
    }
    // The sides whose own clock differs from the turn clock (extra time for one side).
    function sideClocksDiffer(s) {
      var t = s.timer || {};
      var tSides = t.sides || {};
      return groupSides(s).filter(function (k) { return tSides[k] && (tSides[k].extraSeconds || (t.endsAt && tSides[k].endsAt && tSides[k].endsAt !== t.endsAt)); });
    }

    function sideLine(s, side) {
      var live = ((s.live && s.live.sides) || {})[side] || {};
      var turn = core.turnOfStage(s.stage);
      var bits = [];
      var st = (s.stepNow || {})[side] || live.step || null;
      if (core.isTurnStage(s.stage) && st) bits.push("Turn " + st.turn + ", " + core.stepLabel(st.step) + (st.overdue ? " (suggested time passed)" : ""));
      if (s.stage === "briefing") bits.push(fshape.ready(s, side) ? "ready" : "not ready");
      if (turn) {
        var sub = fshape.submission(s, side, turn);
        bits.push(sub && sub.record ? "decision in" : "no decision yet");
        if (sub && sub.statementDeclined) bits.push("no public statement (chosen)");
        else if (sub && sub.statement) bits.push("statement in");
        else if (!(s.statementsReleased && s.statementsReleased[String(turn)])) bits.push("no statement yet");
      }
      var w = live.writer;
      if (s.status === "closed") return { side: side, name: fshape.sideName(s, side), text: bits.length ? bits.join(" · ") : "the session is closed", warn: false };
      // Review fixes (R7): before play no device holds the writing slot (the first to write takes it), so the
      // line counts the devices signed in rather than warn of no writing device.
      var devices = (live.devices || []).length;
      var playing = core.isTurnStage(s.stage);
      bits.push(live.mode === "any" ? "any device writes" : (w ? "writing device " + w.label + (w.connected ? "" : " (not in contact)")
        : (playing ? "no writing device" : (devices ? plural(devices, "device") + " signed in; the first to write takes the writing slot" : "no device signed in"))));
      // Release 4 (main screen first, A8): the side's Recorder, under the setting recorder named.
      if (s.settings && s.settings.recorder === "named") { var rec = (s.recorder || {})[side]; bits.push(rec && rec.seat ? "Recorder " + rec.seat : "no recorder named"); }
      var q = live.queues || {};
      var waiting = (q.hotlineHeld || 0) + (q.requests || 0) + (q.clarifications || 0);
      bits.push(waiting ? waiting + " waiting for you" : "nothing waiting");
      // Console polish (D10): the platform's last time notice to the side this turn, and whether its screens
      // still show it (extra time given since takes it off them).
      var notice = playing ? lastNotice(s, side, turn) : null;
      if (notice) bits.push("told \u201c" + notice.text + "\u201d at " + String(notice.at).slice(11, 19) + " UTC" + (notice.stale ? " (no longer shown: time was added since)" : ""));
      return { side: side, name: fshape.sideName(s, side), text: bits.join(" · "), warn: !!waiting || (w && !w.connected) || (!w && live.mode !== "any" && core.isTurnStage(s.stage)), waiting: waiting };
    }

    function strip(ctx, s) {
      var t = s.timer || {};
      var settings = s.settings || {};
      var lines = groupSides(s).map(function (k) { return sideLine(s, k); });
      var sim = Object.keys(fshape.sides(s)).filter(function (k) { return fshape.sides(s)[k].kind === "simulated"; });
      var provider = fshape.provider(s);
      var tSides = t.sides || {};
      var differ = core.isTurnStage(s.stage) && s.status !== "closed" ? sideClocksDiffer(s) : [];
      var retentionSeen = retentionNeeded(s) && ctx.run.bannerHidden;
      var narrow = !!(window.matchMedia && window.matchMedia("(max-width: 600px)").matches);
      core.renderIfChanged(ctx, "strip", [s.label, s.id, fshape.scenarioLabel(s), s.scenario && s.scenario.status, s.condition, s.mode, provider, fshape.mockBadge(s), !!settings.rehearsal, s.status, s.stage,
        [t.turnMinutes, t.timeScale || 1, !!t.running, !!t.paused, t.endsAt, !!(t.expired || t.expiredAt)], lines, sim, differ.map(function (k) { var v = tSides[k]; return [k, v.extraSeconds, v.endsAt, !!v.running, !!v.paused, v.remainingSeconds, !!v.expired]; }), retentionSeen, narrow], function (node) {
        var status = core.partStatus(ctx, "strip");
        var inTurn = core.isTurnStage(s.stage) && s.status !== "closed";
        function act(action, body, done) {
          api("POST", sessionPath(s) + "/timer", Object.assign({ action: action }, body || {})).then(function () { status.textContent = done; core.releaseView(ctx, "strip"); core.pollNow(true); }, function (err) { status.textContent = "Timer: " + err.message; });
        }
        var clockButtons = [];
        if (inTurn && !t.endsAt) { var start = el("button", { type: "button", class: "btn btn-small" }, "Start the clock"); start.addEventListener("click", function () { act("start", { minutes: t.turnMinutes || 15 }, "Timer started."); }); clockButtons.push(start); }
        if (inTurn && (t.paused || (t.running && !t.expiredAt))) { var pause = el("button", { type: "button", class: "btn btn-small", id: "runPause" }, t.paused ? "Resume" : "Pause"); pause.addEventListener("click", function () { act(t.paused ? "resume" : "pause", null, t.paused ? "Timer resumed." : "Timer paused."); }); clockButtons.push(pause); }
        if (inTurn && t.endsAt) { var ext = el("button", { type: "button", class: "btn btn-small", id: "runExtend" }, "Add 5 minutes" + UI.onClock(5, t.timeScale)); ext.addEventListener("click", function () { act("extend", { minutes: 5 }, "Timer extended by " + UI.minutesText(5, t.timeScale) + (groupSides(s).length > 1 ? " for both sides." : ".")); }); clockButtons.push(ext); }
        ctx.runClock = el("strong", { class: "mono", id: "runClock" }, core.timerLeftText(t));
        // Console polish (D10): where a side has its own extra time, its own clock beside the turn clock.
        var sideClockNodes = differ.map(function (k) {
          var v = tSides[k] || {};
          var left = el("strong", { class: "mono", id: "runSideClock-" + k });
          var c = core.countdown();
          if (v.running && v.endsAt) c.sync(v.endsAt, s.now); else c.freeze(typeof v.remainingSeconds === "number" ? v.remainingSeconds : null);
          core.onSecond(left, function () {
            var l = c.left();
            left.textContent = v.expired || (v.running && l !== null && l <= 0) ? "time is up" : (v.paused ? "paused, " + UI.mmss(l || 0) + " left" : (l === null ? "not started" : UI.mmss(l)));
          });
          return el("span", { class: "run-side-clock", "data-side": k }, [" · " + fshape.sideName(s, k) + ": ", left, v.extraSeconds ? " (with " + UI.mmss(v.extraSeconds) + " extra)" : ""]);
        });
        UI.append(node, [
          el("div", { class: "run-strip-head" }, [
            el("h1", { id: "runTitle" }, s.label || s.id),
            el("div", { class: "actions run-badges" }, [
              el("span", { class: "badge is-teal" }, fshape.scenarioLabel(s)),
              s.scenario && s.scenario.status === "draft" ? el("span", { class: "badge is-red" }, "DRAFT content") : null,
              el("span", { class: "badge is-amber" }, "Condition " + (s.condition || "?")),
              el("span", { class: "badge" }, (s.mode || "duel") + " mode"),
              fshape.mockBadge(s) ? el("span", { class: "badge is-red", "data-mock": "strip" }, fshape.mockBadge(s)) : null,
              settings.rehearsal ? el("span", { class: "badge is-red" }, "Rehearsal") : null,
              retentionSeen ? el("span", { class: "badge is-red", id: "runRetentionBadge", title: "No basis is recorded for sending participants' text to the model provider" }, "No retention basis") : null,
              s.status === "closed" ? el("span", { class: "badge is-red" }, "Closed") : null
            ])
          ]),
          el("div", { class: "run-strip-clock" }, [
            el("p", null, ["Stage: ", el("strong", { id: "runStage" }, core.stageName(s.stage)), inTurn ? " · Turn clock: " : "", inTurn ? ctx.runClock : null].concat(sideClockNodes)),
            clockButtons.length ? el("div", { class: "actions" }, clockButtons) : null
          ]),
          sidesNode(),
          status
        ]);
        // Console polish (D7): at 600 px and below the side lines fold under one line that sums them up, so
        // the next action and its sentence stay on the first screen; Control opens it on demand (kept open
        // through the strip's redraws).
        function sidesNode() {
          var list = el("ul", { class: "run-sides" }, lines.map(function (l) { return el("li", { "data-side": l.side, class: l.warn ? "is-warn" : null }, [el("strong", null, l.name + ": "), l.text]); }).concat(sim.map(function (k) {
            return el("li", { "data-side": k }, [el("strong", null, fshape.sideName(s, k) + ": "), "played by the simulated adversary"]);
          })));
          if (!narrow) return list;
          var waiting = lines.reduce(function (a, l) { return a + (l.waiting || 0); }, 0);
          var warn = lines.some(function (l) { return l.warn; });
          var fold = el("details", { class: "run-sides-fold" + (warn ? " is-warn" : ""), id: "runSidesFold" }, [el("summary", null, plural(lines.length + sim.length, "side") + (waiting ? " · " + waiting + " waiting for you" : (warn ? " · something to look at" : "")) + " (details)"), list]);
          if (ctx.run.sidesOpen) fold.open = true;
          fold.addEventListener("toggle", function () { ctx.run.sidesOpen = fold.open; });
          return fold;
        }
      });
    }

    // ---------------------------------------------------------------- the retention banner

    // Console polish (D5): shown once at the top of the Run view while the session needs a retention basis
    // and has none. "Hide this banner" hides it for this browser tab; a badge in the status strip and the
    // warning in This session (Settings) remain.
    function banner(ctx, s) {
      var R = ctx.run;
      var key = "console.retentionBanner." + s.id;
      if (R.bannerHidden === undefined) R.bannerHidden = core.store.get(key) === "hidden";
      var show = retentionNeeded(s) && !R.bannerHidden;
      R.banner.hidden = !show;
      if (!show || R.banner.firstChild) return;
      var hide = el("button", { type: "button", class: "btn btn-small btn-quiet", id: "runRetentionHide" }, "Hide this banner");
      hide.addEventListener("click", function () { R.bannerHidden = true; core.store.set(key, "hidden"); R.banner.hidden = true; core.pollNow(true); });
      UI.append(R.banner, [
        el("p", null, [el("strong", { class: "run-banner-long" }, "No basis is recorded for sending participants' text to the model provider. Do not run this session with participants."),
          el("strong", { class: "run-banner-short" }, "No retention basis recorded: not for participants."), " ", hide]),
        el("p", { class: "small run-banner-more" }, "The owner records it on the server (belfer-lab-setup retention); the Pre-flight page says what is recorded. Hidden, it stays as a badge above and under Settings (This session).")
      ]);
    }

    // ---------------------------------------------------------------- the next action

    // Fix S4 (17 December 2026): the phones' questions that going to the report-back ends (the server marks
    // them), while some tables present have not answered them; "" otherwise. Counts only, never a value.
    function phonesEndingAtReportBack(s, n) {
      var w = s.windows;
      if (!w) return "";
      var parts = [];
      Object.keys(w.sides || {}).forEach(function (side) {
        var t = ((w.sides[side] || {}).turns || {})[String(n)];
        if (!t) return;
        (w.windows || []).forEach(function (id) {
          var c = (t.windows || {})[id] || {};
          if (c.endsAtReportBack && c.open && !c.expired && (c.answered || 0) < (c.present || 0)) parts.push(id + " open for " + fshape.sideName(s, side) + ", " + (c.answered || 0) + " of " + (c.present || 0) + " answered");
        });
      });
      return parts.length ? " Phones: " + parts.join("; ") + ". Going to the report-back closes " + (parts.length > 1 ? "them" : "it") + "." : "";
    }

    function nextAction(ctx, s) {
      var R = ctx.run;
      var plan = nextPlan(s);
      var data = Object.assign({}, plan);
      var line = core.partStatus(ctx, "next");
      // Review fixes (R7): "Stage is now X." is shown until the second refresh after the move, then cleared.
      if (R.movedShown) { R.movedShown -= 1; if (!R.movedShown && /^Stage is now /.test(line.textContent)) line.textContent = ""; }
      // Review fixes (R4): a confirmation drawn for a stage another console has since left is closed, and
      // the line says why, so Control is never asked to confirm a move the page no longer shows.
      // Verification fixes (B2): the line claims nothing about who moved the stage (this console may have, from
      // another card); a focus left inside the closed question goes to the next action once it is redrawn.
      var refocus = false, refocusIfLost = false;
      var open = ctx.parts.next.querySelector(".confirm-text");
      if (open && R.nextDrawnFor && R.nextDrawnFor !== s.stage + "|" + s.status) {
        var cancel = Array.prototype.filter.call(open.parentNode.querySelectorAll("button"), function (b) { return b.textContent === "Cancel"; })[0];
        if (cancel) {
          if (open.parentNode.contains(document.activeElement)) refocus = true;
          cancel.click();
          line.textContent = "The stage is now " + core.stageName(s.stage) + ", so the question here was closed. It did nothing.";
          R.keepNextStatus = "refused";
        }
      }
      // Console polish review (R4): a card's own confirmation that the next action opened (D2) is closed
      // once the next action has moved on (another console did it), and the line says what happened.
      var opened = R.cardConfirm;
      if (opened && (!opened.wrap.isConnected || !opened.wrap.querySelector(".confirm-text"))) R.cardConfirm = opened = null;
      if (opened && (opened.label !== plan.label || opened.drawnFor !== s.stage + "|" + s.status)) {
        var no = Array.prototype.filter.call(opened.wrap.querySelectorAll("button"), function (b) { return b.textContent === "Cancel"; })[0];
        R.cardConfirm = null;
        if (no) {
          if (opened.wrap.contains(document.activeElement)) refocus = true;
          // Verification fixes (F7): the focus in the card that holds the question (the narrative box, say)
          // goes to the next action too, once the card is redrawn and the box it was in is gone.
          else if (ctx.parts[opened.card] && ctx.parts[opened.card].contains(document.activeElement)) refocusIfLost = true;
          no.click();
          // Verification fixes (B2): each sentence true whoever made the change. The Publish sentence only once
          // the report-back of the question's own turn is out; a changed stage is named, with no claim about
          // another console; otherwise the step named is no longer the next step.
          var pubTurn = /^statements(\d+)\|/.exec(opened.drawnFor || "");
          line.textContent = opened.card === "adjudication" && /^Publish/.test(opened.label) && pubTurn && reportBackOut(s, Number(pubTurn[1]))
            ? "The report-back was published on another console, so the Publish question here was closed. Anything typed here was not sent: to add it, use Correct in the Adjudication card."
            : opened.drawnFor !== s.stage + "|" + s.status
            ? "The stage is now " + core.stageName(s.stage) + ", so the question here was closed. It did nothing" + (opened.card === "adjudication" ? "; anything typed is still in the Adjudication card." : ".")
            : "\u201c" + opened.label + "\u201d is no longer the next step: it was done or changed while the question was open, so the question here was closed. It did nothing.";
          R.keepNextStatus = "refused";
        }
      }
      core.renderIfChanged(ctx, "next", [data, s.stage, s.status], function (node) {
        var status = core.partStatus(ctx, "next");
        var drawnStage = s.stage;
        R.nextDrawnFor = s.stage + "|" + s.status;
        var button;
        if (plan.kind === "advance") {
          button = UI.confirmButton(plan.label, plan.question, function () { go(); }, { class: "btn-primary btn-next", yesLabel: plan.yesLabel || null });
          button.querySelector("button").id = "nextAction";
        } else if (plan.kind === "close") {
          button = UI.confirmButton(plan.label, plan.question, function () {
            api("POST", sessionPath(s) + "/close", {}).then(function () { status.textContent = "Session closed."; core.releaseView(ctx, "close"); core.pollNow(true); }, function (err) { status.textContent = "Could not close: " + err.message; });
          }, { class: "btn-danger btn-next", yesLabel: "Close the session" });
          button.querySelector("button").id = "nextAction";
        } else if (plan.kind === "jump") {
          button = el("button", { type: "button", class: "btn btn-primary btn-next", id: "nextAction" }, plan.label);
          button.addEventListener("click", function () { ctx.run.jump(plan.card); });
        } else if (plan.kind === "card") {
          button = el("button", { type: "button", class: "btn btn-primary btn-next", id: "nextAction", disabled: !!plan.disabled }, plan.label);
          button.addEventListener("click", function () {
            // The card's own button, so its confirmation, warnings and override are the ones it always had.
            var own = Array.prototype.filter.call(ctx.parts[plan.card].querySelectorAll("button"), function (b) { return plan.buttons.indexOf(b.textContent) >= 0 && !b.disabled; })[0];
            if (!own) { status.textContent = "Use the " + (TITLES[plan.card] || plan.card) + " card below."; ctx.run.jump(plan.card); return; }
            var wrap = own.parentNode;
            own.click();
            // Console polish (D2): the card's own confirmation may open far below (the Adjudication card's
            // Publish): bring it into view and put the focus on its confirming button.
            var question = wrap && wrap.querySelector ? wrap.querySelector(".confirm-text") : null;
            if (question) {
              // Console polish (D3): Escape there gives the focus back to this button, which opened it.
              wrap.returnFocusTo = button;
              R.cardConfirm = { wrap: wrap, label: plan.label, card: plan.card, drawnFor: s.stage + "|" + s.status };
              wrap.scrollIntoView({ block: "center" });
              var yes = wrap.querySelector("button.btn-primary");
              if (yes) yes.focus({ preventScroll: true });
            }
          });
        }
        function go() {
          status.textContent = "";
          core.stageAdvance(ctx, s, { to: plan.to, from: drawnStage, status: status, viewKey: "next", openOverride: !!plan.openOverride,
            done: function () { ctx.run.keepNextStatus = "moved"; UI.announce("Stage is now " + core.stageName(plan.to) + "."); },
            // Review fixes (R4): the refusal's own line is kept when the next action changes with the stage.
            stageChanged: function () { ctx.run.keepNextStatus = "refused"; },
            anywayLabel: "Go anyway (recorded as an override)", anywayQuestion: "Go to " + core.stageName(plan.to) + " anyway?", anywayYes: "Go anyway" });
        }
        UI.append(node, [
          el("p", { class: "kicker" }, "Next"),
          el("div", { class: "actions" }, [button || null]),
          plan.text ? el("p", { class: "run-next-text", id: "nextText" }, plan.text) : null,
          status
        ]);
        // When the next action changes (a card below was used, or another console moved the session on)
        // and it has scrolled out of sight above, bring it back into view. The focus stays where it is.
        var changed = ctx.run.lastNextLabel !== undefined && ctx.run.lastNextLabel !== plan.label;
        ctx.run.lastNextLabel = plan.label;
        // A line about the last action no longer applies once the next action has changed.
        if (changed && !ctx.run.keepNextStatus) status.textContent = "";
        if (ctx.run.keepNextStatus === "moved") ctx.run.movedShown = 2;
        ctx.run.keepNextStatus = false;
        if (changed && ctx.run.view === "run") setTimeout(function () { if (node.getBoundingClientRect().top < 0) ctx.parts.strip.scrollIntoView({ block: "start" }); }, 0);
      });
      if (refocus) { var nb = document.getElementById("nextAction"); if (nb) nb.focus({ preventScroll: true }); }
      if (refocusIfLost) setTimeout(function () {
        var a = document.activeElement;
        if (!a || a === document.body || !a.isConnected) { var nb2 = document.getElementById("nextAction"); if (nb2) nb2.focus({ preventScroll: true }); }
      }, 0);
    }

    // ---------------------------------------------------------------- "Needs you"

    function needs(ctx, s, ai) {
      var items = s.status === "closed" ? [] : needsItems(s, ai);
      var notes = needsNotes(s);
      ctx.parts.needs.hidden = !items.length && !notes.length;
      core.renderIfChanged(ctx, "needs", [items, notes], function (node) {
        notes.forEach(function (n) { node.appendChild(el("p", { class: "muted run-needs-note", "data-note": n.key }, n.text)); });
        if (!items.length) return;
        var status = core.partStatus(ctx, "needs");
        node.appendChild(el("h2", { class: "section-head", id: "needsHead" }, "Needs you (" + items.length + ")"));
        node.appendChild(el("ul", { class: "run-needs-list" }, items.map(function (i) {
          var go = el("button", { type: "button", class: "btn btn-small" }, i.button);
          go.addEventListener("click", function () {
            var from = ctx.run.tab;
            ctx.run.jump(i.part, i.selector);
            // Small items (S6, 6): an answer sent from here returns the console to the tab it came from.
            if (/^q:/.test(i.key) && ctx.run.tab === "messages" && from !== "messages") ctx.run.answerReturn = { id: i.key.slice(2), tab: from };
          });
          var extend = null;
          if (i.extend) {
            var scaleNote = UI.onClock(5, (s.timer || {}).timeScale);
            extend = UI.confirmButton("Give " + fshape.sideName(s, i.extend) + " 5 more minutes" + scaleNote, "Give " + fshape.sideName(s, i.extend) + " five more minutes" + scaleNote + " on its clock? Logged as a clock change; Restore the last change (Timer) undoes it.", function () {
              api("POST", sessionPath(s) + "/timer", { action: "extend", minutes: 5, side: i.extend }).then(function () { status.textContent = "Timer extended for " + fshape.sideName(s, i.extend) + "."; core.releaseView(ctx, "needs"); core.pollNow(true); }, function (err) { status.textContent = "Timer: " + err.message; });
            }, { class: "btn-small btn-quiet" });
          }
          var seen = null;
          if (i.seen) {
            seen = el("button", { type: "button", class: "btn btn-small btn-quiet", "data-seen": i.key }, "Mark as seen");
            seen.addEventListener("click", function () {
              core.store.set(otherCallsSeenKey(s, i.seen.side, i.seen.turn), String(i.seen.calls));
              // Review SR-4: the line goes with Needs you when it was its only item, so the confirmation is written
              // under the next action, where the focus goes, as for an answer sent from here (S6, 6).
              core.partStatus(ctx, "next").textContent = "Marked as seen: the line comes back if another such call is answered for " + fshape.sideName(s, i.seen.side) + " in Turn " + i.seen.turn + ".";
              ctx.run.keepNextStatus = "seen";
              needs(ctx, s, ai);
              var nb = document.getElementById("nextAction"); if (nb) nb.focus({ preventScroll: true });
            });
          }
          return el("li", { "data-need": i.key }, [el("span", null, i.text), " ", go, extend ? " " : null, extend, seen ? " " : null, seen]);
        })));
        node.appendChild(status);
      });
    }

    // ---------------------------------------------------------------- Records: earlier turns, observers' notes

    function earlier(ctx, s) {
      var turn = core.turnOfStage(s.stage);
      var turns = turn ? core.turnNumbers(s).filter(function (n) { return n < turn; }) : [];
      var sideKeys = Object.keys(fshape.sides(s));
      core.renderIfChanged(ctx, "earlier", [turns, s.drafts, s.assessments, s.submissions, s.dissents, s.statements], function (node) {
        if (!turns.length) { node.appendChild(el("p", { class: "muted" }, turn ? "No earlier turn yet." : "Every turn is shown in Live drafts, above.")); return; }
        turns.slice().reverse().forEach(function (tn) {
          var cols = el("div", { class: "side-cols" }, sideKeys.map(function (side) {
            return el("div", { class: "card" }, [el("h3", null, fshape.sideName(s, side))].concat(core.draftTurnNodes(s, side, tn)));
          }));
          node.appendChild(el("details", { class: "earlier-turn", "data-turn": String(tn) }, [el("summary", null, "Turn " + tn), cols]));
        });
      });
    }

    function notesNote(ctx) {
      core.renderIfChanged(ctx, "notesNote", [1], function (node) {
        var go = el("button", { type: "button", class: "btn btn-small btn-quiet" }, "Go to Exports");
        go.addEventListener("click", function () { ctx.run.jump("exports"); });
        UI.append(node, [el("p", { class: "muted" }, "Observers' notes are kept on the server and downloaded as the Observer notes CSV, or with Download all, under Export and close."), el("div", { class: "actions" }, [go])]);
      });
    }

    // The counts on the tabs: what waits under Messages and The system.
    function tabCounts(R, s, ai) {
      var items = (s.queue && s.queue.items) || [];
      var msgs = s.status === "closed" ? 0 : items.filter(function (i) { return i.type === "request" || (i.type === "hotline" && i.status === "held"); }).length;
      var sys = s.status === "closed" ? [] : needsItems(s, ai).filter(function (i) { return ["ai", "adversary", "fallbacks", "live"].indexOf(i.part) >= 0; });
      R.tabButtons.messages.textContent = "Messages" + (msgs ? " (" + msgs + ")" : "");
      R.tabButtons.system.textContent = "The system" + (sys.length ? " (" + sys.length + ")" : "");
    }

    // Console polish review (R2): of a session's step-time overruns (the server's stepOverruns), only the
    // turns still to open. A turn already opened, and a session at the survey, the debrief or closed, can
    // no longer be corrected, so the Pre-flight row leaves them out. Returns null for a session past play.
    function pendingStepOverruns(full) {
      if (!full || full.status === "closed" || ["survey", "debrief", "closed"].indexOf(full.stage) >= 0) return null;
      var opened = full.turnReleasedAt || {};
      return (Array.isArray(full.stepOverruns) ? full.stepOverruns : []).filter(function (x) { return !opened[String(x.turn)]; });
    }

    // nextPlan, stagePlan, sideLine, needsItems, retentionNeeded and pendingStepOverruns are also read by
    // lab-server/test/console-run.test.js.
    var api_ = { build: build, nextPlan: nextPlan, stagePlan: stagePlan, sideLine: sideLine, needsItems: needsItems, needsNotes: needsNotes, retentionNeeded: retentionNeeded, pendingStepOverruns: pendingStepOverruns, CONSENT_STAND_IN_LINE: CONSENT_STAND_IN_LINE };
    return api_;
  };
  window.LabRunView.MAP = MAP;
})();
