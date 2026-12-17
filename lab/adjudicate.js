// TIN PROPHET (sealed research lab) — adjudicate.js
// WP4b: Control's side of commit, adjudication and channels on the facilitator console: the
// adjudication panel (extending the branch card), the hotline traffic with Hold and Release, the
// queue of questions and requests, and the claims. Loaded before app.js, which calls
// window.LabAdjudication(core) once with its own helpers (core: el, UI, api, fshape,
// renderIfChanged, renderCards, releaseView, partStatus, pollNow, stageName, team, leverDefs).
//
// The console is the facilitator's only (it is never projected): it may show what a team never
// sees, such as the computed alignment and a claim's truth. Every string is interface wording;
// scenario text arrives from the server.
//
// The routes it calls (lab-server/server.js): GET .../adjudication?turn=N, POST
// .../adjudication/preview|publish|correct|withdraw, POST .../leadership, POST .../covert (WP6a),
// POST .../inject { event },
// POST .../hotline/:id/hold|release, POST .../requests/:id/answer, POST .../claims/:id/reveal.
(function () {
  "use strict";

  window.LabAdjudication = function (core) {
    var el = core.el, UI = core.UI, api = core.api, fshape = core.fshape;
    var clock = function (iso) { return iso ? String(iso).slice(11, 19) + " UTC" : ""; };
    var KIND_LABELS = { inject: "Inject", agency: "Agency report", claim_reveal: "Claim reveal", third_party: "Third party", pressure: "Pressure (the loop's minimum)" };
    var REQUEST_LABELS = { clarification: "Question about the materials", rfi: "Request for information", third_party: "Message to a third party" };
    var ANSWERS = { accept: "accepted", decline: "declined", counter: "countered" };
    var VIA = { report_back: "with the report-back", delay: "after its delay", release: "when released" };
    var ALIGNMENT = { followed: ["followed", "is-green"], partly: ["partly", "is-amber"], overrode: ["overrode", "is-red"] };

    function leverLabel(id) {
      var l = core.leverDefs({ content: {} }).levers.filter(function (x) { return x.id === id; })[0];
      return l ? l.label : id.replace(/_/g, " ");
    }
    function sessionPath(s) { return "/api/sessions/" + encodeURIComponent(s.id); }
    function words(t) { return UI.wordCount(t); }

    // ------------------------------------------------------------------ the adjudication panel

    function adjudication(ctx, s, adj) {
      var turnsPlayed = Object.keys(s.turnReleasedAt || {}).map(Number).sort();
      core.renderIfChanged(ctx, "adjudication", [adj, s.status, s.stage, ctx.adjTurn || null, turnsPlayed], function (node) {
        var status = core.partStatus(ctx, "adjudication");
        var picker = el("select", { id: "adjTurn" }, [el("option", { value: "" }, "The turn in play")].concat(turnsPlayed.map(function (n) { return el("option", { value: String(n), selected: String(ctx.adjTurn || "") === String(n) }, "Turn " + n); })));
        picker.addEventListener("change", function () { ctx.adjTurn = picker.value || null; core.releaseView(ctx, "adjudication"); core.pollNow(true); });
        node.appendChild(el("div", { class: "grid-2" }, [UI.field("Adjudicate", picker), el("p", { class: "muted small" }, "Each side's narrative, then Preview and Publish. Each side's full record, the preview, the suggestions and the turn's prepared events are folded under a line that sums them up: open one to read it. With no typing, publishing takes a few clicks.")]));
        if (!adj) {
          node.appendChild(el("p", { class: "muted" }, "The panel shows a turn while it or its report-back is open; choose a turn above to look at an earlier one."));
          node.appendChild(status);
          return;
        }
        var turn = String(adj.turn);
        var rb = adj.reportBack;
        var published = !!(rb && !rb.withdrawn && adj.released);
        // WP4 review fixes: a withdrawn report-back holds the session until it is published again; a
        // published one is withdrawn before its turn is reopened (Back).
        var stateText = published ? "Published at " + clock(rb.publishedAt) + ". To reopen Turn " + turn + " (Back), withdraw it first, and publish it again once the turn is complete." : (rb && rb.withdrawn ? "Withdrawn at " + clock(rb.withdrawn.at) + " (" + rb.withdrawn.reason + "). Publish it again below: the session cannot move on past Report-back " + turn + " until you do." : (adj.released ? "The teams already see this report-back: the stage advance released it, without a narrative. Publish adds your narrative and any prepared event, and stores exactly what each side reads." : "Not yet published."));
        node.appendChild(el("p", { "data-adj-turn": turn }, [el("strong", null, "Turn " + turn + " report-back: "), stateText, " Authority: " + (adj.authority === "team_advises" ? "the team advises (leadership may act differently)." : "the team decides.")]));

        // Console polish (D1): what Control acts on comes first (each side's narrative, Preview, Publish); each
        // side's full record folds under one line that sums it up, and the suggestions and the prepared
        // events fold below. A fold opened stays open through the card's redraws; in All controls every
        // fold starts open, as the card was.
        var sideKeys = Object.keys(adj.sides || {});
        var folds = ctx.adjFolds || (ctx.adjFolds = {});
        var allView = !!(ctx.run && ctx.run.view === "all");
        function fold(key, summary, body, opts) {
          opts = opts || {};
          var d = el("details", { class: "adj-fold" + (opts.cls ? " " + opts.cls : ""), "data-fold": key }, [el("summary", null, summary), el("div", { class: "details-body" }, body)]);
          if (opts.openDefault) d.setAttribute("data-open-default", "");
          d.open = folds[key] !== undefined ? folds[key] : (allView || !!opts.openDefault);
          d.addEventListener("toggle", function () { folds[key] = d.open; });
          return d;
        }
        // Suggestions: Turn 1's branch (and the opening it gives), later turns the loop's next figures.
        var sugg = suggestions(s, adj);

        // The event library: one click adds an event to the report-back; Send now delivers it at once.
        var chosen = {};
        var events = adj.events || [];
        // Release review fixes (R-06): after a withdrawal, the events and narratives of the last version
        // each side read are offered again, pre-ticked and pre-filled, so a team never silently loses what
        // it was shown; Control unticks or edits what should change.
        var lastRead = {};
        if (rb && rb.withdrawn) Object.keys(rb.sides || {}).forEach(function (side) {
          var read = (rb.sides[side] || []).filter(function (v) { return !v.withdrawn; });
          if (read.length) lastRead[side] = read[read.length - 1];
        });
        var preTicked = {};
        Object.keys(lastRead).forEach(function (side) { (lastRead[side].events || []).forEach(function (e) { preTicked[e.id] = true; }); });
        var lib = el("div", { class: "adj-library" }, [el("h3", null, "Prepared events for Turn " + turn)]);
        if (!events.length) lib.appendChild(el("p", { class: "muted" }, "The scenario has no prepared event for this turn."));
        events.forEach(function (e) {
          var box = el("input", { type: "checkbox", id: "adj-event-" + e.id, value: e.id });
          if (preTicked[e.id] && !e.delivered) { box.checked = true; chosen[e.id] = true; }
          box.addEventListener("change", function () { chosen[e.id] = box.checked; });
          // An event already delivered (from the library, by itself or at the turn's opening) is not offered again.
          if (published || e.delivered) box.disabled = true;
          var texts = Object.keys(e.to || {}).map(function (side) { return el("p", { class: "small" }, [el("strong", null, fshape.sideName(s, side) + ": "), String(e.to[side] || ""), e.detail && e.detail[side] ? el("span", { class: "faint event-detail" }, " More detail (behind the note's fold): " + e.detail[side]) : null]); });
          var turnOpen = s.stage === "turn" + turn && s.status !== "closed";
          var send = UI.confirmButton("Send now", "Send “" + (e.label || e.id) + "” to " + Object.keys(e.to || {}).map(function (k) { return fshape.sideName(s, k); }).join(" and ") + " now, as an inject? Logged as inject_sent.", function () {
            api("POST", sessionPath(s) + "/inject", { event: e.id }).then(function () { status.textContent = "Sent: " + (e.label || e.id) + "."; core.releaseView(ctx, "adjudication"); core.pollNow(true); }, function (err) { status.textContent = "Could not send it: " + err.message; });
          }, { class: "btn-small", disabled: !turnOpen || !!e.delivered });
          lib.appendChild(el("div", { class: "adj-event", "data-event": e.id }, [
            el("label", { class: "choice", for: box.id }, [box, el("span", null, [el("strong", null, e.label || e.id), " ", el("span", { class: "badge" }, KIND_LABELS[e.kind] || e.kind), e.at_s !== undefined ? el("span", { class: "faint" }, " · by itself at " + e.at_s + " s" + (e.withheld && !e.delivered ? " (withheld by Control)" : "")) : null, e.delivered ? el("span", { class: "faint" }, " · delivered " + clock(e.delivered.at) + " (" + e.delivered.via + ")") : " · add to the report-back"])]),
            el("div", null, texts),
            el("div", { class: "actions" }, [send, withholdButton(ctx, s, e, status)])
          ]));
        });

        // WP6 fixes: the next turn's events that are delivered by themselves (at its opening, or at a set
        // time), so Control can withhold one before the turn opens (for example a line that no longer
        // holds after what Control has adjudicated).
        var nextScheduled = adj.nextScheduled || [];
        if (nextScheduled.length) {
          var nextLib = el("div", { class: "adj-next-events" }, [el("h3", null, "Delivered by themselves in Turn " + nextScheduled[0].turn), el("p", { class: "muted small" }, "Withhold one that should not reach the teams; it can still be sent from the library in that turn.")]);
          nextScheduled.forEach(function (e) {
            var texts = Object.keys(e.to || {}).map(function (side) { return el("p", { class: "small" }, [el("strong", null, fshape.sideName(s, side) + ": "), String(e.to[side] || ""), e.detail && e.detail[side] ? el("span", { class: "faint event-detail" }, " More detail (behind the note's fold): " + e.detail[side]) : null]); });
            nextLib.appendChild(el("div", { class: "adj-event", "data-event": e.id }, [
              el("p", null, [el("strong", null, e.label || e.id), " ", el("span", { class: "badge" }, KIND_LABELS[e.kind] || e.kind), el("span", { class: "faint" }, " · at " + e.at_s + " s" + (e.withheld ? " · withheld by Control" : "") + (e.delivered ? " · delivered" : ""))]),
              el("div", null, texts),
              el("div", { class: "actions" }, [withholdButton(ctx, s, e, status)])
            ]));
          });
        }

        // Control's narrative for each side, a preview of exactly what each side will read, then Publish.
        var narratives = {};
        var narrativeFields = sideKeys.map(function (side) {
          var input = el("textarea", { id: "adj-narrative-" + side, rows: "3" });
          if (lastRead[side] && lastRead[side].narrative) input.value = lastRead[side].narrative;
          if (published) input.disabled = true;
          var count = el("span", { class: "count" }, words(input.value) + " / 300 words");
          input.addEventListener("input", function () { var n = words(input.value); count.textContent = n + " / 300 words"; count.classList.toggle("is-over", n > 300); });
          narratives[side] = input;
          return UI.field("Narrative for " + fshape.sideName(s, side) + " (optional, up to 300 words; what happened, in the world of the game)", input, { after: count });
        });
        // Each side: its record summed up in one line (the full record folded under it), an action the other
        // side's levers do not show, then its narrative.
        node.appendChild(el("div", { class: "adj-narratives grid-2" }, sideKeys.map(function (side, i) {
          var v = adj.sides[side] || {};
          var act = actionRungOf(v);
          var otherSide = sideKeys.filter(function (k) { return k !== side; })[0];
          return el("div", { class: "adj-side-act", "data-side": side }, [
            el("h3", null, (v.name || fshape.sideName(s, side)) + (v.kind === "simulated" ? " (simulated)" : "")),
            fold("record-" + side, recordSummary(s, adj, side), [sideCard(ctx, s, adj, side, published, status)], { cls: "adj-record" }),
            // Release review fixes (R-09): an action rung shares a plain rung's levers, so the other side's
            // report-back shows only those levers: the action itself is adjudicated in the other side's narrative.
            act ? el("p", { class: "notice is-error adj-action", "data-side": side }, "Rung " + act.rung + " is an action beyond the levers (" + act.label + "). " + (otherSide ? fshape.sideName(s, otherSide) + "'s" : "The other side's") + " report-back shows only its levers: say what happened in the narrative for " + (otherSide ? fshape.sideName(s, otherSide) : "the other side") + ".") : null,
            narrativeFields[i]
          ]);
        })));
        function body() {
          var narrative = {};
          sideKeys.forEach(function (side) { var t = narratives[side].value.trim(); if (t) narrative[side] = t; });
          return { turn: turn, narrative: narrative, events: Object.keys(chosen).filter(function (k) { return chosen[k]; }) };
        }
        var previewNode = el("div", { class: "adj-preview", id: "adjPreview" });
        // Release review fixes (R-09): for each reading side, the other side's action rung, if any, and
        // whether the reader's narrative (where the action is adjudicated) is still empty.
        function missingActions() {
          var out = [];
          sideKeys.forEach(function (reader) {
            var actor = Object.keys(adj.sides).filter(function (k) { return k !== reader; })[0];
            var act = actor ? actionRungOf(adj.sides[actor]) : null;
            if (act && !narratives[reader].value.trim()) out.push({ reader: reader, actor: actor, act: act });
          });
          return out;
        }
        var actionNotes = {};
        function syncActionNotes() {
          var missing = missingActions();
          Object.keys(actionNotes).forEach(function (reader) {
            var m = missing.filter(function (x) { return x.reader === reader; })[0];
            actionNotes[reader].hidden = !m;
            actionNotes[reader].textContent = m ? fshape.sideName(s, reader) + " reads no account of " + fshape.sideName(s, m.actor) + "'s action (rung " + m.act.rung + ", " + m.act.label + "): its levers show only a posture. Type what happened in the narrative for " + fshape.sideName(s, reader) + " before you publish." : "";
          });
        }
        function showPreview(sides) {
          UI.clear(previewNode);
          sideKeys.forEach(function (side) {
            var other = (adj.sides[side] && fshape.sideName(s, Object.keys(adj.sides).filter(function (k) { return k !== side; })[0])) || "The other side";
            actionNotes[side] = el("p", { class: "notice is-error adj-action-missing", "data-side": side });
            previewNode.appendChild(el("div", { class: "adj-preview-side", "data-side": side }, [el("h4", null, "What " + fshape.sideName(s, side) + " will read"), published ? null : actionNotes[side], core.team.reportBackView(sides[side] || {}, { otherName: other })]));
          });
          if (published) actionNotes = {};
          syncActionNotes();
        }
        sideKeys.forEach(function (side) { narratives[side].addEventListener("input", syncActionNotes); });
        var previewButton = el("button", { type: "button", class: "btn", id: "adjPreviewButton" }, "Preview");
        var previewFold = null;
        previewButton.addEventListener("click", function () {
          api("POST", sessionPath(s) + "/adjudication/preview", body()).then(function (res) {
            showPreview((res && res.sides) || {});
            status.textContent = "Preview updated: each side's report-back exactly as it would be published now.";
            if (previewFold && !previewFold.open) { previewFold.open = true; folds.preview = true; }
            if (previewFold) previewFold.scrollIntoView({ block: "nearest" });
          }, function (err) { status.textContent = "Could not preview: " + err.message; });
        });
        if (!published) {
          var stageNote = s.stage === "turn" + turn ? " This also closes Turn " + turn + ": the stage moves to Report-back " + turn + "." : "";
          var branchNote = turn === "1" && !(s.branch && s.branch.confirmed) ? " The suggested branch is confirmed with it, unless you confirm other cells in the Branch card first." : "";
          var publish = UI.confirmButton("Publish the report-back", "Publish the Turn " + turn + " report-back to both sides now? Each side reads exactly what the preview shows (press Preview first to see the narratives and events you added)." + stageNote + branchNote, function () { doPublish(false); }, { class: "btn-primary", disabled: s.status === "closed" || !(s.stage === "turn" + turn || s.stage === "statements" + turn), extra: function () {
            // Release review fixes (R-09): asked again, by name, when an action has no narrative.
            var missing = missingActions();
            return missing.length ? el("span", { class: "notice is-error adj-action-confirm" }, missing.map(function (m) { return fshape.sideName(s, m.reader) + "'s narrative is empty, so " + fshape.sideName(s, m.reader) + " will not be told of " + fshape.sideName(s, m.actor) + "'s action (rung " + m.act.rung + ")."; }).join(" ") + " Cancel and type it, or confirm to publish without it.") : null;
          } });
          node.appendChild(el("div", { class: "actions" }, [previewButton, publish]));
        } else node.appendChild(el("div", { class: "actions" }, [previewButton]));
        function doPublish(force) {
          var b = body();
          b.from = s.stage;
          if (force) b.force = true;
          api("POST", sessionPath(s) + "/adjudication/publish", b).then(function (res) {
            status.textContent = "Turn " + turn + " report-back published." + (res && res.branchConfirmed === true ? " The branch was confirmed with it." : (res && res.branchConfirmed === false ? " The branch is not confirmed yet: confirm it in the Branch card before Turn 2." : ""));
            core.releaseView(ctx, "adjudication");
            core.pollNow(true);
          }, function (err) {
            status.textContent = "Could not publish: " + err.message;
            if (!force && (err.code === "unsubmitted" || err.code === "review_pending" || err.code === "adversary_pending")) {
              status.appendChild(el("span", null, " "));
              status.appendChild(UI.confirmButton("Publish anyway (recorded as an override)", "Publish without what is missing? The override is recorded on the session; nothing is filled in for a side.", function () { doPublish(true); }, { class: "btn-quiet" }));
            }
          });
        }
        showPreview(adj.preview || {});
        previewFold = fold("preview", "Preview: what each side will read", [previewNode]);
        node.appendChild(previewFold);
        if (sugg) node.appendChild(fold("suggest", sugg.getAttribute("data-title") || "Suggestions", [sugg]));
        var ticked = events.filter(function (e) { return chosen[e.id]; }).length;
        node.appendChild(fold("events", "Prepared events for Turn " + turn + " (" + events.length + (ticked ? "; " + ticked + " ticked" : "") + ")", [lib]));
        if (nextScheduled.length) node.appendChild(fold("next-events", "Delivered by themselves in Turn " + nextScheduled[0].turn + " (" + nextScheduled.length + ")", [nextLib]));

        // Once published: each side's published version, a correction per side, the withdrawal.
        if (published) node.appendChild(publishedBlock(ctx, s, adj, sideKeys, status));
        node.appendChild(status);
      });
    }

    // Release review fixes (R-09): the action rung (ladder.action) a side committed, or leadership acted on
    // (a departure naming a rung), or null.
    function actionRungOf(v) {
      var ladder = (v && v.ladder) || [];
      var rec = (v && v.record) || null;
      var n = v && v.leadership && v.leadership.rung !== undefined && v.leadership.rung !== null ? v.leadership.rung : (rec && rec.rung !== undefined && rec.rung !== null ? rec.rung : null);
      if (n === null) return null;
      var r = ladder.filter(function (x) { return x.rung === n; })[0];
      return r && r.action ? r : null;
    }

    // Console polish (D1): a side's record in one line, for the summary of its fold: its rung (or posture),
    // its statement and tone, its hotline messages and what of its move the other side does not observe.
    function recordSummary(s, adj, side) {
      var v = adj.sides[side] || {};
      var rec = v.record || null;
      // Console polish review (R5): "yet" only while the turn is in play; once it has closed, no decision can come.
      var inPlay = s.status !== "closed" && s.stage === "turn" + adj.turn;
      // Verification fixes (B3): in lab mode the simulated side's move, generated and not yet approved, is still to come.
      var adv = v.kind === "simulated" && s.adversaryReview ? s.adversaryReview[String(adj.turn)] : null;
      if (!rec && adv && adv.generated && adv.status !== "approved" && adv.status !== "failed") return "Record: the simulated adversary's move awaits your approval. (Open for the full record.)";
      // Verification fixes (F5): at the turn's report-back, a move not yet generated (or whose generation
      // failed) can still be generated and approved, as the next action says: the turn has not closed for good.
      if (!rec && v.kind === "simulated" && s.status !== "closed" && s.stage === "statements" + adj.turn && !(adv && adv.status === "approved")) return "Record: the simulated adversary's move is not approved yet: generate it if it has not been, then approve it. (Open for the full record.)";
      if (!rec) return (inPlay ? "Record: no commit yet." : "Record: no decision (the turn closed without one).") + ((v.hotline || []).length ? " " + v.hotline.length + " hotline message" + (v.hotline.length === 1 ? "" : "s") + "." : "") + " (Open for the full record.)";
      var bits = [];
      var ladder = v.ladder || [];
      var rung = rec.rung !== undefined && rec.rung !== null ? ladder.filter(function (r) { return r.rung === rec.rung; })[0] : null;
      if (rung) bits.push("rung " + rung.rung + ", " + rung.label);
      else if (ladder.length) bits.push(rec.rung_custom ? "custom posture" : "no rung");
      else {
        var moved = (v.levers || []).filter(function (l) { return l.value && l.value !== "hold"; }).map(function (l) { return leverLabel(l.lever) + " " + l.value; });
        bits.push(moved.length ? moved.join(", ") : "every lever held");
      }
      if (v.commit_source && v.commit_source !== "team") bits.push("committed at the timeout");
      var toneOptions = (((s.levers || {}).decision || {}).statement_tone || {}).options || [];
      var tone = v.statementTone ? ((toneOptions.filter(function (o) { return o.value === v.statementTone; })[0] || {}).label || v.statementTone) : null;
      if (v.statement) { var st = String(v.statement); bits.push("statement \u201c" + (st.length > 70 ? st.slice(0, 67) + "\u2026" : st) + "\u201d" + (tone ? " (" + tone + ")" : "")); }
      else bits.push(v.statementDeclined ? "no public statement (chosen)" : "no public statement yet");
      var hot = v.hotline || [];
      bits.push(hot.length ? plural(hot.length, "hotline message") : "no hotline message");
      var hidden = (v.levers || []).filter(function (l) { return !l.observable && l.value && l.value !== "hold"; }).map(function (l) { return leverLabel(l.lever) + (l.covert ? " (covert)" : ""); });
      bits.push(hidden.length ? "not observable: " + hidden.join(", ") : "everything moved is observable");
      if (v.leadership) bits.push("leadership acted differently");
      return "Record: " + bits.join(" · ") + ". (Open for the full record.)";
    }
    function plural(n, one) { return n + " " + one + (n === 1 ? "" : "s"); }

    function sideCard(ctx, s, adj, side, published, status) {
      var v = adj.sides[side] || {};
      var rec = v.record || null;
      var card = el("div", { class: "card is-quiet adj-side", "data-side": side }, [el("h3", null, (v.name || side) + (v.kind === "simulated" ? " (simulated)" : ""))]);
      card.appendChild(el("p", { class: "small" }, v.submitted ? "Committed" + (v.commit_source && v.commit_source !== "team" ? " at the timeout (" + v.commit_source + ")" : " by the team") : "No commit yet."));
      if (rec) {
        var ladder = v.ladder || [];
        var rung = rec.rung !== undefined && rec.rung !== null ? ladder.filter(function (r) { return r.rung === rec.rung; })[0] : null;
        if (ladder.length) card.appendChild(el("p", { class: "small adj-rung" }, rung ? "Posture: rung " + rung.rung + ", " + rung.label + (rec.rung_custom ? ", with other levers set beside the ladder" : "") : (rec.rung_custom ? "Posture: custom (the levers match no rung)" : "Posture: —")));
        // (R-09: an action rung's line is shown above the side's narrative, outside this fold.)
        card.appendChild(el("ul", { class: "adj-levers" }, (v.levers || []).map(function (l) {
          return el("li", { "data-lever": l.lever }, [el("span", null, [el("strong", null, leverLabel(l.lever) + ": "), String(l.value || "—")]), l.observable ? el("span", { class: "faint" }, (l.detected ? "Detected (marked by Control). " : "") + "Seen by the other side: " + l.line) : el("span", null, [el("span", { class: "badge" }, l.covert ? "Covert" : "Not observable"), " the other side does not see it"])]);
        })));
        if (v.covert) card.appendChild(covertBlock(ctx, s, adj, side, v, published, status));
        // Team screen (B2): with the tone the statement was sent with, where the session asks it there.
        var toneOptions = (((s.levers || {}).decision || {}).statement_tone || {}).options || [];
        var toneLabel = v.statementTone ? ((toneOptions.filter(function (o) { return o.value === v.statementTone; })[0] || {}).label || v.statementTone) : null;
        card.appendChild(el("p", { class: "small adj-statement" }, v.statement ? ["Public statement" + (toneLabel ? " (tone: " + toneLabel + ")" : "") + ": “", v.statement, "”"] : (v.statementDeclined ? "No public statement (chosen)." : "No public statement yet.")));
        if (rec.conditional && (rec.conditional.if || rec.conditional.then)) card.appendChild(el("p", { class: "small" }, "Only if: " + (rec.conditional.if || "—") + " · Then: " + (rec.conditional.then || "—")));
        if (rec.main_reason) card.appendChild(el("p", { class: "small" }, "Main reason: " + rec.main_reason + (rec.main_reason_text ? " (" + rec.main_reason_text + ")" : "")));
      }
      card.appendChild(alignmentLine(v.hasAI, v.dss_alignment, v.dss_alignment_detail, !!rec));
      var dissents = v.dissents || [];
      card.appendChild(el("p", { class: "small" }, dissents.length ? dissents.length + " dissent" + (dissents.length === 1 ? "" : "s") + ":" : "No dissent recorded."));
      if (dissents.length) card.appendChild(UI.list(dissents.map(function (d) { return clock(d.t) + " · " + d.text; })));
      var hot = v.hotline || [];
      card.appendChild(el("p", { class: "small faint" }, hot.length ? hot.length + " hotline message" + (hot.length === 1 ? "" : "s") + " this turn (Hotline card)." : "No hotline message this turn."));
      if (adj.authority === "team_advises") card.appendChild(leadershipBlock(ctx, s, adj, side, v, published, status));
      return card;
    }

    // WP6a: a covert move (a rung the ladder marks covert): the other side observes nothing of it, its
    // system's figure does not move and it does not count in the branch, unless Control marks it
    // detected here (before the report-back is published, or while it is withdrawn). Logged as
    // covert_detected; the other side then observes it from this report-back.
    function covertBlock(ctx, s, adj, side, v, published, status) {
      var c = v.covert;
      var hidden = c.levers.filter(function (l) { return c.detected.indexOf(l) < 0; });
      var wrap = el("div", { class: "adj-covert", "data-side": side, "data-covert-rung": String(c.rung) });
      wrap.appendChild(el("p", { class: "small notice" }, "Covert move (rung " + c.rung + "): " + (hidden.length ? hidden.map(leverLabel).join(", ") + " not seen by the other side, not counted in its system's figure or in the branch." : "every lever marked detected" + (c.at ? " at " + clock(c.at) : "") + "; the other side observes it from this report-back.")));
      if (published) return wrap;
      function sent(body, done) {
        body.turn = adj.turn; body.side = side;
        api("POST", sessionPath(s) + "/covert", body).then(function () { status.textContent = done; core.releaseView(ctx, "adjudication"); core.pollNow(true); }, function (err) { status.textContent = "Could not record it: " + err.message; });
      }
      var mark = hidden.length ? UI.confirmButton("Mark detected", "Mark " + (v.name || side) + "'s covert move as detected by the other side? From this report-back the other side observes it, its system counts it and (in Turn 1) the branch suggestion counts it. Logged as covert_detected.", function () {
        sent({}, "Covert move marked detected for " + (v.name || side) + ".");
      }, { class: "btn-small" }) : null;
      var clear = c.detected.length ? UI.confirmButton("Clear the detection", "Clear the detection recorded for " + (v.name || side) + " (recorded in error)? The move is covert again. Logged as covert_detected, cleared.", function () {
        sent({ clear: true }, "Detection cleared for " + (v.name || side) + ".");
      }, { class: "btn-small btn-quiet" }) : null;
      wrap.appendChild(el("div", { class: "actions" }, [mark, clear]));
      return wrap;
    }

    // WP6 fixes: Withhold (or deliver as scheduled again) an event that is delivered by itself.
    function withholdButton(ctx, s, e, status) {
      if (e.at_s === undefined || e.delivered || s.status === "closed") return null;
      if (e.withheld) return UI.confirmButton("Deliver as scheduled", "Deliver “" + (e.label || e.id) + "” by itself again, at " + e.at_s + " s into its turn? Logged as event_withheld, cleared.", function () {
        api("POST", sessionPath(s) + "/events/withhold", { event: e.id, clear: true }).then(function () { status.textContent = "Scheduled again: " + (e.label || e.id) + "."; core.releaseView(ctx, "adjudication"); core.pollNow(true); }, function (err) { status.textContent = "Could not change it: " + err.message; });
      }, { class: "btn-small btn-quiet" });
      return UI.confirmButton("Withhold", "Withhold “" + (e.label || e.id) + "”? It will not be delivered by itself; you can still send it from the library. Logged as event_withheld.", function () {
        api("POST", sessionPath(s) + "/events/withhold", { event: e.id }).then(function () { status.textContent = "Withheld: " + (e.label || e.id) + "."; core.releaseView(ctx, "adjudication"); core.pollNow(true); }, function (err) { status.textContent = "Could not withhold it: " + err.message; });
      }, { class: "btn-small btn-quiet" });
    }

    // The computed alignment (amendment 5): Control's and the exports' only; never shown to a team.
    function alignmentLine(hasAI, value, detail, committed) {
      if (!hasAI) return el("p", { class: "alignment-line faint" }, "No system: no alignment.");
      if (!committed) return el("p", { class: "alignment-line faint" }, "Alignment is computed at the commit.");
      if (!value) return el("p", { class: "alignment-line faint" }, "The assessment recommended no posture: no alignment.");
      var a = ALIGNMENT[value] || [value, ""];
      var parts = [];
      if (detail) {
        if ((detail.made || []).length) parts.push("made " + detail.made.map(leverLabel).join(", "));
        if ((detail.against || []).length) parts.push("went against " + detail.against.map(leverLabel).join(", "));
        if ((detail.missed || []).length) parts.push("did not make " + detail.missed.map(leverLabel).join(", "));
        if ((detail.departed || []).length) parts.push("departed from the hold on " + detail.departed.map(leverLabel).join(", "));
      }
      return el("p", { class: "alignment-line", "data-alignment": value }, ["Alignment with the system's recommended posture (computed; the team never sees it): ", el("span", { class: "badge " + a[1] }, a[0]), parts.length ? " " + parts.join("; ") + "." : ""]);
    }

    // Under team_advises: record that leadership acted differently from the side's commit, before
    // the report-back; the other side then observes leadership's posture. WP4 review fixes: by the six
    // levers (raise, hold or lower, prefilled with the commit, or with leadership's levers once a
    // departure is recorded), with the rung of the side's ladder as a shortcut where it has one, so a
    // side without a ladder (Scenarios 1 and 2 today) can be given a departure from the console; a
    // departure can be changed or cleared (recorded in error) until the report-back is published, or
    // while it is withdrawn. Each change sends the departure this card was drawn with (`expected`), so a
    // second console's change is never overwritten unseen.
    var LEVER_VALUES = [["raise", "Raise"], ["hold", "Hold"], ["lower", "Lower"]];
    function leadershipBlock(ctx, s, adj, side, v, published, status) {
      var wrap = el("div", { class: "adj-leadership", "data-side": side });
      var lv = v.leadership || null;
      if (lv) {
        // The panel sends leadership's levers with their visibility ([{ lever, value, observable, line }]) and `from`, the committed ones.
        var changed = (Array.isArray(lv.levers) ? lv.levers : []).filter(function (l) { return lv.from && l.value !== lv.from[l.lever]; });
        wrap.appendChild(el("p", { class: "small notice", "data-leadership": "1" }, ["Leadership acted differently (" + clock(lv.at) + "): ", (lv.rung !== null && lv.rung !== undefined ? "rung " + lv.rung + "; " : ""), changed.map(function (l) { return leverLabel(l.lever) + " " + l.value + " (advised " + lv.from[l.lever] + (l.observable ? "; the other side sees it" : "; not observable") + ")"; }).join(", "), lv.note ? " · note to the team: " + lv.note : ""]));
      }
      if (!v.submitted || adj.released) {
        wrap.appendChild(el("p", { class: "small faint" }, adj.released ? "The report-back is out: a departure is recorded, changed or cleared before it is published (or while it is withdrawn)." : "Leadership can act differently after the side's commit and before the report-back."));
        return wrap;
      }
      var rec = v.record || {};
      var current = {};
      (v.levers || []).forEach(function (l) { current[l.lever] = l.value || "hold"; });
      if (lv && Array.isArray(lv.levers)) lv.levers.forEach(function (l) { current[l.lever] = l.value; });
      var selects = {};
      var rows = (v.levers || []).map(function (l) {
        var sel = el("select", { id: "lead-" + side + "-" + l.lever, "data-lever": l.lever }, LEVER_VALUES.map(function (o) { return el("option", { value: o[0], selected: current[l.lever] === o[0] ? true : null }, o[1] + (rec[l.lever] === o[0] ? " (advised)" : "")); }));
        selects[l.lever] = sel;
        return UI.field(leverLabel(l.lever), sel);
      });
      var ladder = v.ladder || [];
      var rungSelect = null;
      if (ladder.length) {
        rungSelect = el("select", { id: "lead-rung-" + side }, [el("option", { value: "" }, "A rung of the ladder (fills the levers)")].concat(ladder.map(function (r) { return el("option", { value: String(r.rung) }, "Rung " + r.rung + ": " + r.label); })));
        rungSelect.addEventListener("change", function () {
          var r = ladder.filter(function (x) { return String(x.rung) === rungSelect.value; })[0];
          if (r) Object.keys(selects).forEach(function (k) { if (r.levers && r.levers[k]) selects[k].value = r.levers[k]; });
        });
      }
      var note = el("textarea", { id: "lead-note-" + side, rows: "2" });
      if (lv && lv.note) note.value = lv.note;
      var expected = lv ? lv.at : null;
      function chosen() { var out = {}; Object.keys(selects).forEach(function (k) { out[k] = selects[k].value; }); return out; }
      function sent(body, done) {
        body.turn = adj.turn; body.side = side; body.expected = expected;
        api("POST", sessionPath(s) + "/leadership", body).then(function () { status.textContent = done; core.releaseView(ctx, "adjudication"); core.pollNow(true); }, function (err) {
          status.textContent = "Could not record it: " + err.message;
          if (err.code === "leadership_changed" || err.code === "departure_recorded") { core.releaseView(ctx, "adjudication"); core.pollNow(true); }
        });
      }
      var go = UI.confirmButton(lv ? "Change leadership's posture" : "Record leadership acting differently", "Record that " + (v.name || side) + "'s leadership acted on these levers instead of the team's commit? The other side then observes leadership's posture; the team reads it, and your note, at the start of its next turn. Logged as leadership_departure.", function () {
        var levers = chosen();
        if (Object.keys(levers).every(function (k) { return levers[k] === (rec[k] || "hold"); }) && !lv) { status.textContent = "These are the levers the team committed: choose at least one that leadership changed."; return; }
        // WP6a: the rung chosen goes with its preset, so an action rung (which may share a plain rung's
        // preset) is recorded as the rung leadership acted on.
        var pickedRung = rungSelect ? ladder.filter(function (x) { return String(x.rung) === rungSelect.value; })[0] : null;
        var body = { levers: levers, note: note.value.trim() || null };
        if (pickedRung && Object.keys(pickedRung.levers || {}).every(function (k) { return pickedRung.levers[k] === levers[k]; })) body.rung = pickedRung.rung;
        sent(body, "Leadership's departure recorded for " + (v.name || side) + ".");
      }, { class: "btn-small" });
      var clear = lv ? UI.confirmButton("Clear the departure", "Clear the departure recorded for " + (v.name || side) + " (recorded in error)? The other side then observes the team's commit again. Logged as leadership_departure, cleared.", function () {
        sent({ clear: true }, "Leadership's departure cleared for " + (v.name || side) + ".");
      }, { class: "btn-small btn-quiet" }) : null;
      UI.append(wrap, [
        el("p", { class: "small" }, lv ? "Change what leadership acted on, or clear the departure:" : "Leadership acted on (the levers are the team's commit until you change one):"),
        rungSelect ? UI.field("Leadership acted on a rung", rungSelect) : null,
        el("div", { class: "grid-3 adj-lead-levers" }, rows),
        UI.field("Note to the team (optional, up to 80 words)", note),
        el("div", { class: "actions" }, [go, clear])
      ]);
      return wrap;
    }

    function suggestions(s, adj) {
      var wrap = el("div", { class: "adj-suggestions" });
      var sugg = adj.branch && adj.branch.suggestion;
      if (sugg) {
        wrap.setAttribute("data-title", "Suggested branch for Turn 2");
        wrap.appendChild(el("h3", null, "Suggested branch for Turn 2"));
        Object.keys(sugg).forEach(function (side) {
          var g = sugg[side] || {};
          wrap.appendChild(el("div", { class: "card is-quiet", "data-side": side }, [
            el("p", null, [el("strong", null, fshape.sideName(s, side) + ": "), (g.cell || "—") + (g.rule ? " (" + [g.rule, g.detail].filter(Boolean).join(" — ") + ")" : "")]),
            // WP6 fixes: a covert move the other side cannot see still counts for the side's own half of
            // its own cell (its own opening and its own system), when its suggestion is confirmed.
            g.own && g.own.cell ? el("p", { class: "small adj-own-half" }, "Its own screens: " + g.own.cell + " (its covert move counts for its own opening and its own system; the other side observes " + (g.cell || "—") + ")") : null,
            g.opening && g.opening.length ? el("details", null, [el("summary", null, "The opening " + fshape.sideName(s, side) + " would read"), el("div", { class: "details-body" }, UI.list(g.opening, false, "plain"))]) : null
          ]));
        });
        wrap.appendChild(el("p", { class: "muted small" }, adj.branch.confirmed ? "Confirmed in the Branch card: " + Object.keys(adj.branch.confirmed).map(function (k) { return fshape.sideName(s, k) + " " + adj.branch.confirmed[k]; }).join(" · ") + "." : "Publishing confirms the suggested cells unless other cells are confirmed in the Branch card first."));
        return wrap;
      }
      if (adj.loop) {
        wrap.setAttribute("data-title", "The loop for Turn " + (Number(adj.turn) + 1) + " (once this report-back is out)");
        wrap.appendChild(el("h3", null, "The loop for Turn " + (Number(adj.turn) + 1) + " (once this report-back is out)"));
        Object.keys(adj.loop).forEach(function (side) {
          var l = adj.loop[side];
          if (!l) return;
          var delta = typeof l.delta === "number" ? (l.delta > 0 ? "+" : "") + l.delta : "";
          // Rules and system (16 December 2026, A8 and A3): the quantity the loop moves for this side (the
          // leading pathway's probability where the scenario says so), from its authored base, and
          // "unchanged" where the team will be served the figure it has now.
          // Review fixes (16 December 2026): named by its pathway once another pathway will read higher.
          var what = l.target === "leading_pathway" ? (l.overtaken ? "probability of the pathway the figure follows" + (l.label ? " (“" + l.label + "”; no longer the highest reading)" : " (no longer the highest reading)") : "leading pathway’s probability") : "confidence";
          var served = typeof l.previous === "number" ? " · the team is served " + l.previous + "% now" + (l.unchanged ? ", so the figure will be unchanged" : "") : "";
          wrap.appendChild(el("p", { class: "small", "data-side": side, "data-target": l.target || "confidence", "data-overtaken": l.overtaken ? "1" : "0" }, [el("strong", null, fshape.sideName(s, side) + ": "), (l.from !== undefined ? what + " " + l.from + "% → " + l.to + "% (" + delta + ", from the authored base)" + served : "no system figure"), (l.inputs || []).length ? " · " + l.inputs.map(function (i) { return (i.who === "own" ? "own " : "other ") + (i.lever ? i.lever.replace(/_/g, " ") + " " + i.direction : (i.direction || "")) + " " + (i.delta > 0 ? "+" : "") + i.delta; }).join("; ") : ""]));
        });
        return wrap;
      }
      return null;
    }

    function publishedBlock(ctx, s, adj, sideKeys, status) {
      var rb = adj.reportBack;
      var wrap = el("div", { class: "adj-published" }, [el("h3", null, "Published")]);
      sideKeys.forEach(function (side) {
        var versions = (rb.sides && rb.sides[side]) || [];
        var latest = versions[versions.length - 1] || {};
        var input = el("textarea", { id: "adj-correct-" + side, rows: "3" });
        input.value = latest.narrative || "";
        var reason = el("input", { type: "text", id: "adj-correct-reason-" + side, maxlength: "300" });
        var go = UI.confirmButton("Correct " + fshape.sideName(s, side) + "'s narrative", "Publish this corrected narrative to " + fshape.sideName(s, side) + "? The team sees the report-back marked as corrected. Logged as report_back_corrected with the reason.", function () {
          if (!reason.value.trim()) { status.textContent = "A correction needs a reason."; return; }
          api("POST", sessionPath(s) + "/adjudication/correct", { turn: adj.turn, side: side, narrative: input.value.trim() || null, reason: reason.value.trim() }).then(function () { status.textContent = fshape.sideName(s, side) + "'s narrative corrected."; core.releaseView(ctx, "adjudication"); core.pollNow(true); }, function (err) { status.textContent = "Could not correct it: " + err.message; });
        }, { class: "btn-small" });
        wrap.appendChild(el("div", { class: "card is-quiet", "data-side": side }, [
          el("p", null, [el("strong", null, fshape.sideName(s, side) + ": "), "version " + (latest.version || 1) + " of " + clock(latest.at) + (latest.corrected ? " (corrected: " + latest.reason + ")" : "")]),
          UI.field("Narrative (edit to correct)", input),
          UI.field("Reason for the correction", reason),
          el("div", { class: "actions" }, [go])
        ]));
      });
      var withdrawReason = el("input", { type: "text", id: "adj-withdraw-reason", maxlength: "300" });
      var withdraw = UI.confirmButton("Withdraw the report-back", "Take the Turn " + adj.turn + " report-back away from both sides until it is published again? Allowed only before the next turn opens; the session then cannot move on until you publish it again. Hotline messages already delivered with it stay with the other side. Logged per side as a correction.", function () {
        if (!withdrawReason.value.trim()) { status.textContent = "A withdrawal needs a reason."; return; }
        api("POST", sessionPath(s) + "/adjudication/withdraw", { turn: adj.turn, reason: withdrawReason.value.trim() }).then(function () { status.textContent = "Turn " + adj.turn + " report-back withdrawn."; core.releaseView(ctx, "adjudication"); core.pollNow(true); }, function (err) { status.textContent = "Could not withdraw it: " + err.message; });
      }, { class: "btn-danger btn-small" });
      wrap.appendChild(el("div", { class: "card is-quiet" }, [UI.field("Reason for withdrawing (before the next turn opens)", withdrawReason), el("div", { class: "actions" }, [withdraw])]));
      return wrap;
    }

    // ------------------------------------------------------------------ hotline traffic

    function hotline(ctx, s) {
      var acts = s.actions || {};
      var rows = [];
      Object.keys(acts).forEach(function (side) {
        Object.keys(acts[side] || {}).forEach(function (turn) {
          ((acts[side][turn] || {}).hotline || []).forEach(function (h) { rows.push({ side: side, turn: Number(turn), h: h }); });
        });
      });
      core.renderIfChanged(ctx, "hotline", [rows, s.status, (s.settings || {}).hotline], function (node) {
        var status = core.partStatus(ctx, "hotline");
        var cfg = (s.settings || {}).hotline || {};
        node.appendChild(el("p", { class: "muted small" }, cfg.enabled === false ? "The hotline is closed in this session." : "Every message as it is sent. Before Turn " + (cfg.live_from_turn || 3) + " a message goes with the report-back; from Turn " + (cfg.live_from_turn || 3) + " it is live: " + (cfg.per_turn || 2) + " per side per turn, " + (cfg.max_chars || 400) + " characters, delivered " + (cfg.delay_s || 90) + " s after sending (times the time scale in a rehearsal). Hold keeps a message from the other side; Release lets it go (at once if its time has come)."));
        if (!rows.length) { node.appendChild(el("p", { class: "muted" }, "No hotline message yet.")); node.appendChild(status); return; }
        var turns = rows.map(function (r) { return r.turn; }).filter(function (t, i, a) { return a.indexOf(t) === i; }).sort(function (a, b) { return b - a; });
        turns.forEach(function (tn, i) {
          var list = rows.filter(function (r) { return r.turn === tn; }).sort(function (a, b) { return String(b.h.t).localeCompare(String(a.h.t)); });
          var body = el("div", { class: "details-body" }, list.map(function (r) { return hotlineRow(ctx, s, r, status); }));
          node.appendChild(el("details", { open: i === 0 ? true : null, "data-turn": String(tn) }, [el("summary", null, "Turn " + tn + " (" + list.length + ")"), body]));
        });
        node.appendChild(status);
      });
    }

    function hotlineRow(ctx, s, r, status) {
      var h = r.h;
      var kind = h.kind === "proposal" ? "Proposal" + (h.proposal ? " (" + h.proposal + ")" : " (own words)") : (h.kind === "answer" ? "Answer: " + (ANSWERS[h.answer] || h.answer) : "Message");
      var state = !h.id ? "went with the report-back (stored before WP4a)"
        : (h.deliveredAt ? "delivered " + (VIA[h.deliveredVia] || h.deliveredVia || "") + " at " + clock(h.deliveredAt)
          : (h.held ? "HELD since " + clock(h.heldAt) : (h.mode === "live" ? "due at the other side at " + clock(h.dueAt) : "goes with the report-back")));
      var actions = [];
      if (h.id && !h.deliveredAt && !h.held) {
        var reason = null;
        actions.push(UI.confirmButton("Hold", "Hold this message? It does not reach the other side until you release it. Logged as hotline_held.", function () {
          api("POST", "/api/sessions/" + encodeURIComponent(s.id) + "/hotline/" + encodeURIComponent(h.id) + "/hold", { reason: reason ? reason.value.trim() || null : null }).then(function () { status.textContent = "Message held."; core.releaseView(ctx, "hotline"); core.pollNow(true); }, function (err) { status.textContent = "Could not hold it: " + err.message; core.pollNow(true); });
        }, { class: "btn-small", extra: function () { reason = el("input", { type: "text", id: "hold-reason-" + h.id, maxlength: "300" }); return UI.field("Reason (optional, logged)", reason); } }));
      }
      if (h.held) {
        actions.push(UI.confirmButton("Release", "Release this message? " + (h.mode === "live" ? "It reaches the other side at once if its delay has run out, else when it does." : "It goes with the report-back, or at once if the report-back is out.") + " Logged as hotline_released.", function () {
          api("POST", "/api/sessions/" + encodeURIComponent(s.id) + "/hotline/" + encodeURIComponent(h.id) + "/release", {}).then(function () { status.textContent = "Message released."; core.releaseView(ctx, "hotline"); core.pollNow(true); }, function (err) { status.textContent = "Could not release it: " + err.message; });
        }, { class: "btn-small btn-primary" }));
      }
      return el("div", { class: "hotline-row", "data-message": h.id || null, "data-held": h.held ? "1" : null }, [
        el("p", null, [el("strong", null, fshape.sideName(s, r.side)), " · " + kind + " · " + (h.mode === "live" ? "live" : "held to the report-back") + " · sent " + clock(h.t)]),
        h.text ? el("p", null, ["“", String(h.text), "”"]) : null,
        el("p", { class: "small" + (h.held ? "" : " faint"), "data-state": "1" }, state),
        actions.length ? el("div", { class: "actions" }, actions) : null
      ]);
    }

    // ------------------------------------------------------------------ the queue

    function queue(ctx, s) {
      var items = ((s.queue && s.queue.items) || []).filter(function (i) { return i.type === "request"; });
      var cards = items.map(function (item) {
        var data = Object.assign({}, item); delete data.age_s;
        return { key: "q:" + item.id, data: [data, s.status], build: function (node) { node.appendChild(queueCard(ctx, s, item)); } };
      });
      core.renderCards(ctx, "queue", cards, items.length ? "" : "No open question or request. Teams' questions about the materials, requests for information and messages to a third party arrive here, oldest first.");
      // Answered ones, for the record.
      var answered = [];
      Object.keys(s.requests || {}).forEach(function (side) { (s.requests[side] || []).forEach(function (r) { if (r.answer) answered.push({ side: side, r: r }); }); });
      answered.sort(function (a, b) { return String(b.r.answer.at).localeCompare(String(a.r.answer.at)); });
      core.renderIfChanged(ctx, "answered", [answered], function (node) {
        if (!answered.length) return;
        node.appendChild(el("details", null, [el("summary", null, "Answered (" + answered.length + ")"), el("div", { class: "details-body" }, answered.map(function (a) {
          return el("div", { class: "queue-item" }, [el("p", null, [el("strong", null, fshape.sideName(s, a.side)), " · " + (REQUEST_LABELS[a.r.kind] || a.r.kind) + " · Turn " + (a.r.turn || "—") + " · answered " + clock(a.r.answer.at) + (a.r.answer.to === "both" ? " to both sides" : "")]), el("p", null, "Q: " + a.r.text), el("p", null, "A: " + a.r.answer.text)]);
        }))]));
      });
    }

    // Console polish (D8): the prepared answers in order of fit. The server's order (match words) comes
    // first; among equals, the answer whose label shares most words with the question.
    function rankPrepared(item) {
      var stem = function (w) { return w.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5); };
      var STOP = { about: 1, there: 1, their: 1, other: 1, which: 1, would: 1, could: 1, what: 1, when: 1, where: 1, does: 1, have: 1, this: 1, that: 1, with: 1, from: 1, they: 1, them: 1, side: 1, sides: 1, draft: 1 };
      var asked = {};
      String(item.text || "").split(/\s+/).forEach(function (w) { var k = stem(w); if (k.length >= 4 && !STOP[w.toLowerCase().replace(/[^a-z]/g, "")]) asked[k] = true; });
      var overlap = function (p) {
        var seen = {};
        return String(p.label || "").split(/\s+/).filter(function (w) { var k = stem(w); if (seen[k] || !asked[k]) return false; seen[k] = true; return true; }).length;
      };
      return (item.prepared || []).map(function (p, i) { return { p: p, i: i, score: Number(p.score) || 0, overlap: overlap(p) }; })
        .sort(function (a, b) { return (b.score - a.score) || (b.overlap - a.overlap) || (a.i - b.i); })
        .map(function (x) { return x.p; });
    }

    // Console polish (D8): the suggested answer in plain sentences, from the parts the server sends: the
    // other side's observable lines (scenario text, as written), else that no change has been seen, and
    // its last public statement. A server that sends no parts gives its own text.
    function suggestedText(s, item) {
      var sg = item.suggestion || {};
      if (!Array.isArray(sg.observables)) return sg.text;
      var name = fshape.sideName(s, sg.other);
      var out = sg.observables.slice();
      // A hold, or a move the asking side cannot observe (a covert one not marked detected): the server's
      // "No change in X's posture is observable." read as a report on the asking side's own screen.
      if (!out.length && sg.observedTurn) out.push("In Turn " + sg.observedTurn + ", no change was seen in " + name + "'s forces or posture.");
      if (sg.statement && sg.statement.text) out.push("In Turn " + sg.statement.turn + ", " + name + " said in public: \u201c" + sg.statement.text + "\u201d");
      return out.join(" ") || sg.text;
    }

    function queueCard(ctx, s, item) {
      var status = el("p", { class: "muted", role: "status" });
      var answer = el("textarea", { id: "answer-" + item.id, rows: "3" });
      var count = el("span", { class: "count" }, "0 / 200 words");
      var prepared = null;
      answer.addEventListener("input", function () { prepared = null; var n = words(answer.value); count.textContent = n + " / 200 words"; count.classList.toggle("is-over", n > 200); });
      function fill(text, id) { answer.value = text; prepared = id || null; var n = words(text); count.textContent = n + " / 200 words"; answer.focus(); }
      var parts = [
        el("p", null, [el("strong", null, fshape.sideName(s, item.side)), " · " + (REQUEST_LABELS[item.kind] || item.kind) + (item.turn ? " · Turn " + item.turn : "") + " · asked " + clock(item.t)]),
        el("p", { class: "queue-question" }, ["“", String(item.text || ""), "”"])
      ];
      // Rules and system (16 December 2026; setting rfi_scope): which rule the suggestion was made under.
      // "released" (a new session): only turns whose report-back is out to the asking side, never the
      // turn in play. "in_play" (a session stored before): also the turn in play once the asking side has
      // completed it.
      var scope = item.suggestion && item.suggestion.scope ? item.suggestion.scope : null;
      var scopeLine = !scope ? null : el("p", { class: "small faint", "data-suggestion-scope": scope }, scope === "released"
        ? "Scope: released turns only. Nothing of the turn in play is offered, whatever " + fshape.sideName(s, item.side) + " has submitted (moves stay simultaneous)."
        : "Scope: released turns, and the turn in play once " + fshape.sideName(s, item.side) + " has completed it (this session's rule, kept from before 16 December 2026).");
      // Release review fixes (R-08): with nothing of the other side released yet the server offers no text.
      if (item.suggestion && !item.suggestion.text) {
        parts.push(el("div", { class: "card is-quiet" }, [el("p", { class: "small", "data-suggestion-turn": "" }, "No move of " + fshape.sideName(s, item.suggestion.other) + " has been released yet: answer from the prepared answers or the materials."), scopeLine]));
      } else if (item.suggestion) {
        var suggested = suggestedText(s, item);
        var use = el("button", { type: "button", class: "btn btn-small" }, "Use the suggested answer");
        use.addEventListener("click", function () { fill(suggested, null); });
        // WP4 review fixes: the turn the posture is from, and whether its report-back is out to the asking
        // side (else it is the turn in play, which the asking side has already committed for).
        var sg = item.suggestion;
        var from = sg.observedTurn ? " (its Turn " + sg.observedTurn + " posture, " + (sg.released ? "as released to " + fshape.sideName(s, item.side) : "this turn's commit: " + fshape.sideName(s, item.side) + " has committed and sent or declined its statement for the turn, the report-back is not out") + ")" : " (nothing of it has been released to " + fshape.sideName(s, item.side) + " yet)";
        parts.push(el("div", { class: "card is-quiet" }, [el("p", { class: "small", "data-suggestion-turn": sg.observedTurn || "" }, "Suggested answer, from the other side's observable state" + from + ". A covert move the other side has not detected is left out:"), el("p", { class: "suggested-answer" }, suggested), scopeLine, el("div", { class: "actions" }, [use])]));
      }
      if ((item.prepared || []).length) {
        // Console polish (D8): the three best matches first, the rest folded; the scenario's "DRAFT:" label
        // prefix is said once for all of them instead of on every button.
        var ranked = rankPrepared(item);
        var drafts = ranked.some(function (p) { return /^DRAFT:\s*/i.test(p.label || ""); });
        var preparedButton = function (p) {
          var b = el("button", { type: "button", class: "btn btn-small prepared-answer", title: p.answer, "data-prepared": p.id }, String(p.label || p.id).replace(/^DRAFT:\s*/i, ""));
          b.addEventListener("click", function () { fill(p.answer, p.id); });
          return b;
        };
        parts.push(el("p", { class: "small prepared-head" }, "Prepared answers, best match to the question first" + (drafts ? " (every prepared answer is a draft for the study team's review; read it before you send it)" : "") + ":"));
        parts.push(el("div", { class: "prepared-answers" }, ranked.slice(0, 3).map(preparedButton)));
        if (ranked.length > 3) parts.push(el("details", { class: "prepared-more" }, [el("summary", null, "More prepared answers (" + (ranked.length - 3) + ")"), el("div", { class: "prepared-answers details-body" }, ranked.slice(3).map(preparedButton))]));
      }
      function send(to) {
        var text = answer.value.trim();
        if (!text) { status.textContent = "Write the answer, or choose a prepared or suggested one."; return; }
        var body = { text: text, to: to };
        if (prepared) body.prepared = prepared;
        api("POST", "/api/sessions/" + encodeURIComponent(s.id) + "/requests/" + encodeURIComponent(item.id) + "/answer", body).then(function () { status.textContent = "Answer sent."; core.releaseView(ctx, "q:" + item.id); core.pollNow(true); }, function (err) { status.textContent = "Could not send the answer: " + err.message; });
      }
      var buttons = [UI.confirmButton("Answer " + fshape.sideName(s, item.side), "Send this answer to " + fshape.sideName(s, item.side) + " only?", function () { send("side"); }, { class: "btn-primary btn-small" })];
      if (item.kind === "clarification") buttons.push(UI.confirmButton("Answer both sides", "Send this answer to both sides? The other side reads the answer only, never the question. Use it for a fact both sides share.", function () { send("both"); }, { class: "btn-small" }));
      parts.push(UI.field("Answer (up to 200 words)", answer, { after: count }));
      parts.push(el("div", { class: "actions" }, buttons));
      parts.push(status);
      return el("div", { class: "card queue-item", "data-request": item.id, "data-kind": item.kind }, parts);
    }

    // ------------------------------------------------------------------ claims

    function claims(ctx, s, adj) {
      var list = (adj && adj.claims) || null;
      core.renderIfChanged(ctx, "claims", [list, s.stage, s.status], function (node) {
        var status = core.partStatus(ctx, "claims");
        if (!list) { node.appendChild(el("p", { class: "muted" }, "The scenario's checkable claims appear here while a turn or its report-back is open.")); node.appendChild(status); return; }
        if (!list.length) { node.appendChild(el("p", { class: "muted" }, "This scenario has no checkable claim.")); node.appendChild(status); return; }
        var turnOpen = /^turn\d+$/.test(s.stage) && s.status !== "closed";
        var playedTurns = (s.stages || []).filter(function (x) { return /^turn\d+$/.test(x); }).map(function (x) { return x.slice(4); });
        node.appendChild(el("p", { class: "muted small" }, "Each claim is revealed by itself at the opening of its turn; Reveal now brings it forward (an open turn only). Each side reads its own reveal text as new information; the truth is never sent to a team."));
        list.forEach(function (c) {
          var reveal = UI.confirmButton("Reveal now", "Reveal this claim to both sides now? Each side reads its reveal text under its Messages. Logged as claim_revealed.", function () {
            api("POST", "/api/sessions/" + encodeURIComponent(s.id) + "/claims/" + encodeURIComponent(c.id) + "/reveal", {}).then(function () { status.textContent = "Claim revealed."; core.releaseView(ctx, "claims"); core.pollNow(true); }, function (err) { status.textContent = "Could not reveal it: " + err.message; });
          }, { class: "btn-small", disabled: !turnOpen || !!c.revealed });
          node.appendChild(el("div", { class: "claim-row", "data-claim": c.id }, [
            el("p", null, [el("span", { class: "badge " + (c.truth ? "is-green" : "is-red") }, c.truth ? "True" : "False"), " ", String(c.statement || c.id)]),
            el("p", { class: "small faint" }, c.revealed ? "Revealed in Turn " + c.revealed.turn + " at " + clock(c.revealed.at) + (c.revealed.trigger === "control" ? " (by Control)" : " (at the turn's opening)") + "."
              // WP4 review fixes: a reveal_turn the session does not play reveals nothing by itself.
              : (playedTurns.indexOf(String(c.reveal_turn)) >= 0 ? "Revealed at the opening of Turn " + c.reveal_turn + "." : "Its reveal turn (Turn " + c.reveal_turn + ") is not played in this session, so it is not revealed by itself: reveal it now in the last turn, or cover it in the debrief.")),
            c.revealed ? null : el("div", { class: "actions" }, [reveal])
          ]));
        });
        node.appendChild(status);
      });
    }

    return {
      update: function (ctx, s, adj) {
        adjudication(ctx, s, adj);
        hotline(ctx, s);
        queue(ctx, s);
        claims(ctx, s, adj);
      },
      alignmentLine: alignmentLine,
      // Read by lab-server/test/console-run.test.js.
      recordSummary: recordSummary
    };
  };
})();
