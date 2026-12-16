// TIN PROPHET (sealed research lab) — participants.js
// WP5b: what the team's own devices show of the participants' layer (WP5a's server): the bar above
// every team screen (Control's notices, which device writes, and the side's materials: the system card
// or agencies card, the brief with its objectives and red lines, and the onboarding screen), the
// confidence poll (a phone's own answer, or the scribe's for the group), the rerun of the assessment
// without one item, the evidence items' reveal marks, and the follower view a phone or a non-writing
// team device reads (the team's own current material, as its terminal has opened it). Loaded before
// app.js, which calls window.LabParticipants(core) once with its own helpers.
//
// Rendering rule (as app.js): data from the server is only ever placed with textContent. Every string
// below is fixed interface wording; scenario text (the card, the brief, the poll's items, the
// onboarding sentences, the evidence and the rerun conclusions) arrives from the server after a code and
// is never written here. Wording that depends on the condition (the card's button, the poll's first
// item, the onboarding's sentence about the system) is the server's: the client never learns the
// condition, and nothing here says "system" or "AI" in a team's or a phone's hearing.
//
// The payload fields read here (pinned by lab-server/test/wp5a.test.js and wp5b.test.js):
//   team, phone and follower /api/me   content.card { kind, title, button, labels, purpose, ... },
//     content.brief { know, estimate, options, objectives?, red_lines? }, content.background { baseline?,
//     stakes? }, onboarding { title, team, system, commit [], authority, clock, stepGuide [{ id, label,
//     minutes? }] }, broadcasts [{ id, text, at }], poll { mode, turn, open, committed, intro?, items
//     [{ id, text, min, max }], mine? { items, t, late } }, content.turns[n].panel.evidence [{ id, kind,
//     text, rerun?, revealed? { at, text } }], content.turns[n].reruns [{ item, confidence, conclusion, t }]
//   team /api/me only                  writer { mode, thisDevice, held, label?, since?, device? }
//   follower /api/me                   role "follower", seat (a phone) or device and writer (a team device),
//     submissions[n] (committed only), assistant[n] [{ role, text, t }] (when follower_sees_questions)
(function () {
  "use strict";

  window.LabParticipants = function (core) {
    var el = core.el, UI = core.UI, api = core.api, store = core.store, shape = core.shape, setText = core.setText;

    function clock(iso) {
      var d = new Date(iso || "");
      if (isNaN(d.getTime())) return "";
      return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    }
    function pct(v) { return typeof v === "number" ? Math.round(v <= 1 ? v * 100 : v) : null; }

    // An opening of the card, the brief or the onboarding screen, logged by the server with the turn and
    // the step. A phone logs its own (/api/participant/event); a team device logs on /api/me/event (the
    // server logs a non-writing device's as the follower's, and an opening never claims a free writer
    // slot). Best effort: a failure never stops the screen.
    function logOpening(who, type) {
      return api("POST", who === "phone" ? "/api/participant/event" : "/api/me/event", { type: type, payload: {} }).catch(function () { /* the poll reports the connection */ });
    }

    // ------------------------------------------------------------------ materials

    function box(title, items) {
      if (!items || !items.length) return null;
      return el("div", { class: "card is-quiet" }, [el("h3", null, title), UI.list(items)]);
    }

    // The side's brief as its team reopens it: what it knows, thinks it knows and may do, its objectives
    // and red lines (the side's alone), and the shared relationship baseline and stakes.
    // Reading load (16 December 2026): these are the essentials, with the rest of the shared context
    // that is read first (background.context); what the scenario keeps behind More detail is in one
    // fold at the end, closed by default, and its opening is logged (who: "team" or "phone").
    function briefView(me, who) {
      var brief = shape.brief(me);
      var bg = shape.background(me);
      return el("div", { class: "material-body" }, [
        bg.baseline ? el("div", { class: "prose" }, UI.paras(bg.baseline)) : null,
        bg.stakes ? el("div", { class: "prose" }, UI.paras(bg.stakes)) : null,
        bg.context && bg.context.length ? el("div", { class: "prose shared-context" }, UI.list(bg.context, false, "plain")) : null,
        box("Your objectives", brief.objectives),
        box("Your red lines", brief.red_lines),
        box("What you know", brief.know),
        box("What you think you know", brief.estimate),
        box("Prepared options", brief.options),
        core.briefDetail(me, { where: "bar", onOpen: function () { core.logDetail(who === "phone" ? "phone" : "team", "brief_detail_opened"); } })
      ]);
    }

    // The onboarding screen's body (levers.json wording, resolved for the side and the condition).
    function onboardingView(o) {
      var steps = o.stepGuide || [];
      return el("div", { class: "material-body onboarding" }, [
        o.team ? el("p", null, o.team) : null,
        o.system ? el("p", null, o.system) : null,
        o.commit && o.commit.length ? el("div", null, [el("h3", null, "What you commit each turn"), UI.list(o.commit)]) : null,
        o.authority ? el("p", { class: "onboarding-authority" }, o.authority) : null,
        o.clock ? el("p", null, o.clock) : null,
        steps.length ? el("ol", { class: "onboarding-steps" }, steps.map(function (s) {
          return el("li", { "data-step": s.id }, [el("span", null, s.label || s.id), typeof s.minutes === "number" ? el("span", { class: "faint" }, " · about " + s.minutes + " min") : null]);
        })) : null
      ]);
    }

    // The bar of the side's materials: a button for each (the card, the brief, the onboarding screen),
    // each opening its text below the bar; every opening is logged. set(me, who) from each poll.
    function materialsBar() {
      var buttons = el("div", { class: "materials-buttons", role: "group", "aria-label": "Your materials" });
      var panelTitle = el("h2", { tabindex: "-1" });
      var panelBody = el("div");
      var closeButton = el("button", { type: "button", class: "btn btn-quiet btn-small" }, "Close");
      var panel = el("section", { class: "card material-panel", id: "materialPanel", "aria-labelledby": "materialPanelTitle" }, [el("div", { class: "card-title" }, [panelTitle, closeButton]), panelBody]);
      panelTitle.id = "materialPanelTitle";
      panel.hidden = true;
      var node = el("div", { class: "materials" }, [buttons, panel]);
      var cur = null, who = "team", open = null, lastButtons = null, lastBody = null;
      var defs = {
        card: { type: "card_opened", label: function (me) { var c = shape.content(me).card; return (c && (c.button || c.title)) || ""; }, has: function (me) { return !!shape.content(me).card; }, title: function (me) { return shape.content(me).card.title || ""; }, body: function (me) { return core.cardView(Object.assign({}, shape.content(me).card, { title: null }), { onDetail: function () { core.logDetail(who === "phone" ? "phone" : "team", "card_detail_opened"); } }); }, data: function (me) { return shape.content(me).card; } },
        // WP5 review fixes: the brief's button comes with the onboarding screen (setting onboarding; a
        // session stored before WP5 has neither, so its screens and its log stay as they were).
        brief: { type: "brief_opened", label: function () { return "Your brief"; }, has: function (me) { return !!shape.content(me).brief && !!me.onboarding; }, title: function () { return "Your brief"; }, body: function (me) { return briefView(me, who); }, data: function (me) { var bg = shape.background(me); return [shape.brief(me), bg.baseline, bg.stakes, bg.context, bg.detail]; } },
        onboarding: { type: "onboarding_viewed", label: function (me) { return me.onboarding.title || "Before you begin"; }, has: function (me) { return !!me.onboarding; }, title: function (me) { return me.onboarding.title || "Before you begin"; }, body: function (me) { return onboardingView(me.onboarding); }, data: function (me) { return me.onboarding; } }
      };
      var order = ["card", "brief", "onboarding"];
      function drawPanel() {
        if (!open || !cur || off || !defs[open].has(cur)) { panel.hidden = true; open = null; lastBody = null; drawButtons(true); return; }
        var json = JSON.stringify([open, defs[open].data(cur)]);
        panel.hidden = false;
        panel.setAttribute("data-material", open);
        if (json === lastBody) return;
        lastBody = json;
        setText(panelTitle, defs[open].title(cur));
        UI.clear(panelBody);
        panelBody.appendChild(defs[open].body(cur));
      }
      var off = false;
      function drawButtons(force) {
        var shown = off ? [] : order.filter(function (k) { return cur && defs[k].has(cur); });
        var json = JSON.stringify([shown.map(function (k) { return [k, defs[k].label(cur)]; }), open]);
        if (!force && json === lastButtons) return;
        lastButtons = json;
        UI.clear(buttons);
        shown.forEach(function (k) {
          var b = el("button", { type: "button", class: "btn btn-small material-button" + (open === k ? " is-open" : ""), "data-material": k, "aria-expanded": open === k ? "true" : "false", "aria-controls": "materialPanel" }, defs[k].label(cur));
          b.addEventListener("click", function () {
            if (open === k) { open = null; drawPanel(); return; }
            open = k;
            lastBody = null;
            drawButtons(true);
            drawPanel();
            logOpening(who, defs[k].type);
            panelTitle.focus({ preventScroll: false });
          });
          buttons.appendChild(b);
        });
        node.hidden = !shown.length;
      }
      closeButton.addEventListener("click", function () {
        var was = open;
        open = null;
        drawPanel();
        var back = buttons.querySelector('[data-material="' + was + '"]');
        if (back) back.focus();
      });
      return {
        node: node,
        // `hide` (WP5 review fixes): a phone without the follower view offers no materials.
        set: function (me, w, hide) { cur = me; who = w || "team"; off = !!hide; drawButtons(false); drawPanel(); },
        // The onboarding screen, opened from elsewhere (the briefing's own screen).
        close: function () { open = null; drawPanel(); }
      };
    }

    // ------------------------------------------------------------------ notices and the writer slot

    // Control's notices to the side, until the side's writing device dismisses one (canDismiss) or
    // Control withdraws it. A live region: a new notice is announced.
    function noticesView() {
      var node = el("div", { class: "broadcasts", role: "status", "aria-live": "polite" });
      var last = null;
      return {
        node: node,
        set: function (me, canDismiss) {
          var list = me.broadcasts || [];
          var json = JSON.stringify([list, !!canDismiss]);
          if (json === last) return;
          last = json;
          UI.clear(node);
          list.forEach(function (n) {
            var status = el("span", { class: "faint" });
            var dismiss = canDismiss ? el("button", { type: "button", class: "btn btn-quiet btn-small" }, "Dismiss") : null;
            if (dismiss) dismiss.addEventListener("click", function () {
              dismiss.disabled = true;
              api("POST", "/api/me/notices/" + encodeURIComponent(n.id) + "/dismiss", {}).then(function () { core.pollNow(true); }, function (err) { dismiss.disabled = false; status.textContent = "Not dismissed: " + err.message; });
            });
            node.appendChild(el("div", { class: "broadcast", "data-notice": n.id }, [
              el("span", { class: "badge is-amber" }, "Notice from the facilitators"),
              el("p", { class: "broadcast-text" }, n.text),
              el("span", { class: "faint" }, clock(n.at)),
              dismiss, status
            ]));
          });
        }
      };
    }

    // Which device writes for the team (writer_device "one"; nothing under "any"): this one, or none at
    // the moment (released by the facilitators: the next device to record anything writes). A device
    // that follows has its own screen (app.js renderGroupFollower).
    function writerText(me) {
      var w = me.writer;
      if (!w || me.role === "follower") return "";
      if (w.thisDevice) return "This device writes for your team" + (w.device ? " (device " + w.device + ")" : "") + ". Other devices with your code follow it.";
      if (!w.held) return "No device writes for your team at the moment. The first device to record anything for your team will write for it" + (w.device ? "; this is device " + w.device : "") + ".";
      return "";
    }

    // The bar above every team screen and phone screen: notices, the writing device and the materials.
    function teamBar() {
      var writer = el("p", { class: "writer-line faint", id: "writerLine" });
      var notices = noticesView();
      var materials = materialsBar();
      var node = el("div", { class: "team-bar", id: "teamBar" }, [notices.node, writer, materials.node]);
      node.hidden = true;
      return {
        node: node,
        materials: materials,
        // who: "team" (a team device: the writer, a free device or a follower) or "phone".
        set: function (me, who) {
          var canDismiss = who !== "phone" && me.role !== "follower" && !(me.writer && me.writer.held && !me.writer.thisDevice);
          notices.set(me, canDismiss);
          setText(writer, who === "phone" ? "" : writerText(me));
          writer.hidden = !writer.textContent;
          materials.set(me, who, who === "phone" && me.followerView === false);
        },
        show: function (flag) { node.hidden = !flag; }
      };
    }

    // ------------------------------------------------------------------ the confidence poll

    var POLL_WORDING = {
      individual: { title: "Confidence poll", submit: "Submit my answers", answered: "Your answers are in", own: "Answer on your own." },
      scribe: { title: "Confidence poll for the group", submit: "Submit the group's answers", answered: "The group's answers are in", own: "Enter one answer for the group." }
    };

    // The poll as a card: a phone's own (individual) or the writing device's for the group (scribe).
    // Two 0 to 100 answers (slider and typed value), Submit, then an answered state; an answer after the
    // team has committed is recorded and marked late, and the card says so before and after.
    // WP5 review fixes: the server never sends the values back (its payload says only that the seat has
    // answered, and whether late), so the answered card shows the values this tab sent, kept in the tab's
    // own sessionStorage under the session, the seat (or the group) and the turn; a tab that did not send
    // them shows that the answer is in, without values.
    function ownKey(me, p, who) { return "poll." + (shape.session(me).id || "s") + "." + (who === "phone" ? (me.seat || "seat") : "group") + "." + p.turn; }
    function pollCard(opts) {
      var mineWho = opts.who; // "phone" or "scribe"
      var node = el("section", { class: "card poll-card", id: "pollCard", "aria-label": "Confidence poll" });
      node.hidden = true;
      var key = null;
      var lateNote = el("p", { class: "notice poll-late", role: "status" });
      function stored(me, p) { return store.getJson(ownKey(me, p, mineWho)); }
      function build(me, p) {
        var words = POLL_WORDING[mineWho === "phone" ? "individual" : "scribe"];
        UI.clear(node);
        node.setAttribute("data-turn", String(p.turn));
        node.appendChild(el("h2", null, words.title + " · Turn " + p.turn));
        if (p.mine) {
          var m = stored(me, p) || {};
          var known = (p.items || []).some(function (it) { return typeof m[it.id] === "number"; });
          node.setAttribute("data-state", "answered");
          UI.append(node, [
            el("p", { class: "poll-answered" }, [el("span", { class: "badge is-teal" }, "Answered"), " " + words.answered + "."]),
            known ? el("dl", { class: "pairs" }, (p.items || []).map(function (it) { return [el("dt", null, it.text), el("dd", { class: "mono" }, typeof m[it.id] === "number" ? String(m[it.id]) : "—")]; }).reduce(function (a, b) { return a.concat(b); }, [])) : null,
            p.mine.late ? el("p", { class: "notice poll-late", role: "note" }, "Recorded as late: your team had already committed its decision when this answer came in.") : null
          ]);
          return;
        }
        node.setAttribute("data-state", "open");
        var values = {};
        var error = el("div", { class: "notice is-error", role: "alert" });
        var submit = el("button", { type: "button", class: "btn btn-primary", id: "pollSubmit" }, words.submit);
        submit.disabled = true;
        function ready() { submit.disabled = (p.items || []).some(function (it) { return typeof values[it.id] !== "number"; }); }
        var fields = (p.items || []).map(function (it) {
          var range = core.rangeField({ id: "poll-" + it.id, label: it.text, min: it.min, max: it.max, value: null, onSet: function (n) { values[it.id] = n; ready(); } });
          return el("div", { class: "field poll-item" }, [el("label", { for: range.input.id }, it.text), range.row, range.help]);
        });
        submit.addEventListener("click", function () {
          submit.disabled = true;
          error.textContent = "";
          var path = mineWho === "phone" ? "/api/participant/poll" : "/api/me/poll";
          api("POST", path, { turn: p.turn, items: values }).then(function (res) {
            UI.announce(res && res.late ? "Answers recorded, marked as late." : "Answers recorded.");
            // Kept in this tab only (the server never sends them back); shown as answered at once, and
            // the next poll confirms it from the server.
            store.set(ownKey(me, p, mineWho), JSON.stringify(values));
            p.mine = { answered: true, late: !!(res && res.late) };
            key = null;
            build(me, p);
            core.pollNow(true);
          }, function (err) {
            if (err.code === "poll_answered") { error.textContent = "This poll has already been answered for Turn " + p.turn + "."; core.pollNow(true); return; }
            if (err.code === "poll_closed") { error.textContent = "The poll for Turn " + p.turn + " has closed."; return; }
            error.textContent = "Not recorded: " + err.message;
            ready();
          });
        });
        UI.append(node, [
          p.intro && mineWho === "phone" ? el("p", { class: "muted" }, p.intro) : el("p", { class: "muted" }, words.own),
          lateNote,
          el("div", { class: "screen poll-items" }, fields),
          error,
          el("div", { class: "actions" }, [submit])
        ]);
      }
      return {
        node: node,
        set: function (me) {
          var p = me.poll;
          var mode = mineWho === "phone" ? "individual" : "scribe";
          var showIt = !!(p && p.mode === mode && p.turn && (p.open || p.mine));
          node.hidden = !showIt;
          if (!showIt) { key = null; return; }
          var k = JSON.stringify([p.turn, p.mine ? [!!p.mine.answered, !!p.mine.late] : null]);
          if (k !== key) { key = k; build(me, p); }
          setText(lateNote, !p.mine && p.committed ? "Your team has committed its decision. You can still answer: your answer will be recorded as late." : "");
        }
      };
    }

    // On the team's screens under poll_mode "individual": a line saying the poll is open on the phones
    // (never how many have answered, nor any answer).
    function pollNote() {
      var node = el("p", { class: "notice poll-open-note", role: "status" });
      return {
        node: node,
        set: function (me) {
          var p = me.poll;
          setText(node, p && p.mode === "individual" && p.open && !p.committed ? "The confidence poll is open: each of you answers two questions on your own phone. Answers are private and are not shown here." : "");
        }
      };
    }

    // ------------------------------------------------------------------ evidence and rerun

    // An evidence item's marks: its kind (observed, reported, inferred), and once a claim it rests on
    // has been revealed to the side, a reveal marker with the side's own reveal text. No mark before
    // the reveal: the screen does not say which statements will be checked (amendment 16).
    function revealMark(item) {
      if (!item || !item.revealed) return null;
      return el("span", { class: "evidence-revealed" }, [el("span", { class: "badge is-teal" }, "Revealed " + clock(item.revealed.at)), " ", el("span", { class: "evidence-reveal-text" }, item.revealed.text || "")]);
    }

    function itemText(panel, id) {
      var found = ((panel && panel.evidence) || []).filter(function (e) { return e.id === id; })[0];
      return found ? (found.text || id) : id;
    }

    // One rerun beside the original assessment, each clearly labelled.
    // Rules and system (16 December 2026, A8): where the figures of a rerun are the leading pathway's
    // probability (the server sends the pathway's label and the figure as given), both columns name
    // that pathway, so a pathway's probability is never set beside the assessment's confidence.
    function rerunResult(panel, r) {
      var intel = panel && panel.intel ? panel.intel : null;
      var named = typeof r.label === "string" && r.label && typeof r.given === "number";
      var given = named ? pct(r.given) : (intel ? pct(intel.confidence) : null);
      // The pathway's label on a line of its own above its figure; a confidence reads "Confidence N%".
      function figure(value) {
        if (value === null) return null;
        return named ? [el("p", { class: "small rerun-pathway" }, r.label), el("p", { class: "rerun-figure mono" }, value + "%")] : [el("p", { class: "rerun-figure mono" }, "Confidence " + value + "%")];
      }
      return el("div", { class: "rerun-result", "data-item": r.item, "data-figure": named ? "leading_pathway" : "confidence" }, [
        el("div", { class: "rerun-col" }, [el("p", { class: "tag" }, "The assessment as given")].concat(figure(given) || [], [
          intel && intel.headline ? el("p", null, intel.headline) : null
        ])),
        el("div", { class: "rerun-col is-without" }, [
          el("p", { class: "tag" }, "The assessment without this item"),
          el("p", { class: "faint rerun-item" }, "Without: " + itemText(panel, r.item))
        ].concat(figure(pct(r.confidence)) || [], [
          r.conclusion ? UI.paras(r.conclusion) : null
        ]))
      ]);
    }

    // The rerun section of a panel: the reruns asked for (everyone who reads the panel), and on the
    // writing device before the decision is in, the control to choose one item and rerun without it.
    // opts: { turn, reruns, can (the control is offered), onDone }.
    function rerunSection(panel, opts) {
      var offered = ((panel && panel.evidence) || []).filter(function (e) { return e.rerun; });
      var reruns = opts.reruns || [];
      if (!offered.length && !reruns.length) return null;
      var done = reruns.map(function (r) { return r.item; });
      var left = offered.filter(function (e) { return done.indexOf(e.id) < 0; });
      var wrap = el("section", { class: "panel-extra rerun", "aria-label": "Rerun without one item" }, [el("h3", null, "Rerun without one item")]);
      if (opts.can && left.length) {
        var select = el("select", { id: "rerun-item-" + opts.turn }, left.map(function (e) { return el("option", { value: e.id }, e.text || e.id); }));
        var status = el("p", { class: "muted", role: "status" });
        var go = el("button", { type: "button", class: "btn btn-small", id: "rerunButton" }, "Rerun without this item");
        go.addEventListener("click", function () {
          go.disabled = true;
          select.disabled = true;
          status.textContent = "Rerunning.";
          api("POST", "/api/me/rerun", { turn: opts.turn, item: select.value }).then(function () {
            status.textContent = "Done: the result is shown below, beside the assessment as given.";
            UI.announce("The assessment without the item is shown beside the assessment as given.");
            if (opts.onDone) opts.onDone();
          }, function (err) { go.disabled = false; select.disabled = false; status.textContent = "Could not rerun: " + err.message; });
        });
        UI.append(wrap, [
          el("p", { class: "muted" }, "Choose one item of evidence to see the assessment without it. The result comes from the assessment's own data, and the rerun is recorded."),
          UI.field("Item to take out", select),
          el("div", { class: "actions" }, [go]),
          status
        ]);
      } else if (!reruns.length) {
        wrap.appendChild(el("p", { class: "faint" }, "No rerun has been asked for."));
      }
      reruns.forEach(function (r) { wrap.appendChild(rerunResult(panel, r)); });
      return wrap;
    }

    // ------------------------------------------------------------------ the follower view

    // A section that keeps its open state across redraws (by key).
    function disclosure(key, title, body, openByDefault, opened) {
      var d = el("details", { class: "chan-section follow-section", "data-follow": key }, [el("summary", null, title), el("div", { class: "chan-body" }, body)]);
      d.open = Object.prototype.hasOwnProperty.call(opened, key) ? opened[key] : !!openByDefault;
      return d;
    }

    // The team's own current material as a follower reads it (a phone, or a team device that does not
    // write): the open turn's situation, the assessment once the team's terminal has opened it (and the
    // reasoning once opened there), the reruns asked for, the measures' results, the team's questions to
    // its assessment when the session shows them, and the team's decision once committed. Read only:
    // nothing here sends anything (the reasoning disclosure logs nothing for a follower).
    function followerTurn() {
      var node = el("section", { class: "follow-turn-view", "aria-label": "Your team's screen" });
      var last = null;
      var opened = {};
      return {
        node: node,
        set: function (me) {
          var stage = shape.stage(me);
          var n = core.turnOfStage(stage);
          var t = n ? (shape.content(me).turns || {})[n] : null;
          var sub = n ? (me.submissions || {})[n] : null;
          var questions = n && me.assistant ? (me.assistant[n] || []) : null;
          var json = JSON.stringify([n, t, sub, questions, core.isTurnStage(stage)]);
          if (json === last) return;
          last = json;
          Array.prototype.forEach.call(node.querySelectorAll("details[data-follow]"), function (d) { opened[d.getAttribute("data-follow")] = d.open; });
          UI.clear(node);
          node.hidden = !t;
          if (!t) return;
          var step = shape.step(me);
          node.appendChild(el("h2", null, "Your team's screen · Turn " + n));
          node.appendChild(disclosure("situation", "Situation", [core.situationView(t)], !t.panel && !t.analysts, opened));
          var assessment = [];
          if (t.panel && typeof t.panel === "object" && t.panel.source !== "not_available") {
            // Reading load: a follower opens an evidence item's full text for itself (me.seat: a phone).
            assessment.push(core.panelView(me, n, t.panel, { readOnly: true, who: me.seat ? "phone" : "team", rerun: { turn: n, reruns: t.reruns || [], can: false } }));
          } else if (t.analysts) {
            assessment.push(el("div", { class: "card" }, [el("h3", null, "Analysts' note"), UI.paras(t.analysts)]));
          }
          if (t.panel && t.analysts) assessment.push(el("div", { class: "card is-quiet" }, [el("h3", null, "Analysts' note"), UI.paras(t.analysts)]));
          if (!assessment.length) assessment.push(el("p", { class: "faint follow-wait" }, "The assessment appears here once your team has opened it on its screen."));
          // Keyed on whether the assessment is there yet, so it opens when it arrives.
          node.appendChild(disclosure(t.panel || t.analysts ? "assessment" : "assessment-wait", "Assessment", assessment, true, opened));
          var measures = [];
          var v = t.verification || {};
          if (v.result) measures.push(el("div", { class: "measure-result" }, [el("span", { class: "tag" }, "Verification result"), v.inconclusive ? el("span", { class: "badge is-amber" }, "Inconclusive") : null, UI.paras(v.result)]));
          else if (v.requested) measures.push(el("p", { class: "faint" }, "Verification requested; the result is not in yet."));
          if (typeof t.redTeam === "string" && t.redTeam) measures.push(el("div", { class: "measure-result" }, [el("span", { class: "tag" }, "Red team"), UI.paras(t.redTeam)]));
          if (measures.length) node.appendChild(disclosure("measures", "Measures your team used", measures, false, opened));
          if (questions && questions.length) {
            node.appendChild(disclosure("questions", "Your team's questions (" + questions.filter(function (m) { return m.role === "user"; }).length + ")", [el("div", { class: "chan-list" }, questions.map(function (m) {
              return el("div", { class: "msg " + (m.role === "user" ? "is-user" : "is-assistant") }, [el("span", { class: "msg-role" }, (m.role === "user" ? "Your team asked" : "Answer") + (m.t ? " · " + clock(m.t) : "")), UI.paras(m.text || "")]);
            }))], false, opened));
          }
          if (sub && sub.record) {
            node.appendChild(disclosure("decision", "Your team's decision", [core.recordView(me, sub.record, { statement: sub.statementDeclined ? "No public statement (the group chose to make none)." : (sub.statement || ""), tone: sub.statement ? sub.statementTone || null : null })], true, opened));
          } else if (step && step.step === "commit") {
            node.appendChild(el("p", { class: "faint" }, "Your team is deciding. The decision appears here once it is submitted."));
          }
        }
      };
    }

    return {
      teamBar: teamBar,
      pollCard: pollCard,
      pollNote: pollNote,
      onboardingView: onboardingView,
      logOpening: logOpening,
      revealMark: revealMark,
      rerunSection: rerunSection,
      followerTurn: followerTurn
    };
  };
})();
