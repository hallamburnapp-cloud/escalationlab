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
//   team, phone and follower /api/me (team screens, 16 December 2026; each only while its setting is on)
//     cues { mode "on" | "silent", items [{ id, kind, at, turn }] }, timeNotices [{ id, turn, at, text }],
//     practiceCard true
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
        onboarding: { type: "onboarding_viewed", label: function (me) { return me.onboarding.title || "Before you begin"; }, has: function (me) { return !!me.onboarding; }, title: function (me) { return me.onboarding.title || "Before you begin"; }, body: function (me) { return el("div", null, [onboardingView(me.onboarding), practiceInBar(me) ? practiceCard("practiceBar") : null]); }, data: function (me) { return [me.onboarding, practiceInBar(me)]; } }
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

    // ------------------------------------------------------------------ team screens: time, arrivals, practice

    // Team screens (16 December 2026, B3; setting practice_card): a try-the-controls card on the
    // onboarding screen, on the terminal and on phones. Its controls are the kinds a turn uses (a slider,
    // a rung picker with dummy labels, a one-choice tap, a text box and Submit), and nothing typed or
    // chosen in it is stored or sent: no request, no storage, no event. Its wording is interface wording
    // and shows no system output and no scenario text. `prefix` keeps its ids unique where the card is
    // drawn twice (the onboarding screen and the bar's panel).
    // Review fixes (R9): the bar's Before you begin carries the practice card only before Turn 1 (the
    // briefing), never beside a live turn's real controls.
    function practiceInBar(me) { return !!me.practiceCard && /^(setup|briefing)$/.test(shape.stage(me) || ""); }
    function practiceCard(prefix) {
      prefix = prefix || "practice";
      var note = el("p", { class: "notice practice-result", role: "status", id: prefix + "Result" });
      // The practice slider behaves as every slider of the lab does (rangeField, lab/app.js): a tap or a drag
      // along it sets it; a swipe across it, two fingers or a cancelled gesture leave it as it was.
      var slider = core.rangeField({ id: prefix + "-slider", label: "A practice slider", min: 0, max: 100, value: null, onSet: function () { note.textContent = ""; }, onUnset: function () { note.textContent = ""; } });
      var rungs = el("fieldset", { class: "choices practice-rungs" }, [el("legend", null, "A practice rung picker")]);
      ["Example rung A", "Example rung B", "Example rung C"].forEach(function (label, i) {
        var r = el("input", { type: "radio", name: prefix + "-rung", value: String(i), id: prefix + "-rung-" + i });
        var lab = el("label", { class: "choice", for: r.id }, [r, el("span", null, label)]);
        r.addEventListener("change", function () { Array.prototype.forEach.call(rungs.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); }); note.textContent = ""; });
        rungs.appendChild(lab);
      });
      var taps = el("fieldset", { class: "choices practice-tap" }, [el("legend", null, "A practice one-choice question")]);
      ["Yes", "No", "Not sure"].forEach(function (label, i) {
        var r = el("input", { type: "radio", name: prefix + "-tap", value: String(i), id: prefix + "-tap-" + i });
        var lab = el("label", { class: "choice", for: r.id }, [r, el("span", null, label)]);
        r.addEventListener("change", function () { Array.prototype.forEach.call(taps.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); }); note.textContent = ""; });
        taps.appendChild(lab);
      });
      var box = el("textarea", { id: prefix + "-text", rows: "2", autocomplete: "off", spellcheck: "false" });
      box.addEventListener("input", function () { note.textContent = ""; });
      var submit = el("button", { type: "button", class: "btn practice-submit", id: prefix + "Submit" }, "Submit (practice)");
      submit.addEventListener("click", function () { note.textContent = "That was practice only. Nothing was saved or sent."; });
      return el("section", { class: "card is-quiet practice-card", "data-practice": prefix, "aria-label": "Try the controls" }, [
        el("h3", null, "Try the controls"),
        el("p", { class: "muted" }, "Practice here before Turn 1. Nothing you do on this card is saved or sent, and none of it counts."),
        el("div", { class: "field" }, [slider.label, slider.row]),
        rungs,
        taps,
        UI.field("A practice text box", box),
        el("div", { class: "actions" }, [submit]),
        note
      ]);
    }

    // B1: the platform's time notice of the turn in play, on the team's screens and its phones (the
    // latest of the open turn; the server's words, the same for both sides).
    function timeNoticeLine(side) {
      var node = el("p", { class: "time-notice", id: side ? "timeNotice-" + side : "timeNotice", "data-notice": "" });
      node.hidden = true;
      var last = null;
      return {
        node: node,
        set: function (me) {
          var n = core.turnOfStage(shape.stage(me));
          // Review fixes (R1): only a notice that is still true (current: the clock has not since been
          // extended past it); a server before that flag sends none, and every notice counts.
          var list = (me.timeNotices || []).filter(function (x) { return core.isTurnStage(shape.stage(me)) && Number(x.turn) === Number(n) && x.current !== false; });
          var cur = list.length ? list[list.length - 1] : null;
          var json = JSON.stringify(cur);
          if (json === last) return;
          last = json;
          UI.clear(node);
          node.hidden = !cur;
          if (!cur) return;
          node.setAttribute("data-notice", cur.id || "");
          UI.append(node, [el("span", { class: "badge is-amber" }, "Time"), " ", el("span", { class: "time-notice-text" }, cur.text), " ", el("span", { class: "faint" }, clock(cur.at))]);
        }
      };
    }

    // B2 (setting arrival_cues): when something new reaches the team, a banner for about ten seconds
    // names the kind of thing and where to find it, never what it says; the team's writing terminal
    // also plays one short tone (mode "on"), a phone never does, and Control's console has none of this.
    // The tone is made in the page (Web Audio, no file); a browser allows sound only after a press, so
    // the first press of a button on the terminal unlocks it, and a tone that stays locked is skipped
    // without a word. A screen reader hears the banner once, from its own polite live region (the banner
    // itself is hidden from it). The banner keeps clear of the field in focus and of the screen's main
    // buttons: it sits at the top, else at the bottom, else in the bar above the screen.
    //
    // What it replays: the cues already listed when this page first reads its payload (a reload, a
    // terminal waking from sleep into a fresh page) are taken as seen and never bannered. While the page
    // lives, a cue it has not shown is bannered if it reached the side within the last two minutes;
    // older ones (a terminal asleep or offline for longer) are marked seen silently: the items themselves
    // are where the banner would point.
    var CUE_WORDS = {
      inject: { what: "a facilitator inject", team: "It is at the top of your turn screen.", phone: "See New information and injects, below." },
      agency: { what: "an agency note", team: "It is at the top of your turn screen.", phone: "See New information and injects, below." },
      // Review fixes (R4): named as the screen names them (NEW INFORMATION, THIRD-PARTY STATEMENT).
      information: { what: "new information", team: "It is at the top of your turn screen.", phone: "See New information and injects, below." },
      third_party: { what: "a third-party statement", team: "It is at the top of your turn screen.", phone: "See New information and injects, below." },
      answer: { what: "an answer from the facilitators", team: "See Messages, in Hotline, questions and messages.", phone: "See Messages, below." },
      verification: { what: "a verification result", team: "See Messages, in Hotline, questions and messages.", phone: "See Measures your team used, below." },
      hotline: { what: "a hotline message", team: "See Hotline, in Hotline, questions and messages.", phone: "See Messages, below." },
      report_back: { what: "a report-back", team: "It is on your screen; earlier ones are under Report-backs.", phone: "See Report-backs, below." },
      time: { what: "a time notice", team: "The clock is at the top of the screen.", phone: "The clock is at the top of the screen." }
    };
    var CUE_FRESH_MS = 120000;
    var CUE_SHOW_MS = 10000;
    // Review fixes (R6): a banner stays at least this long before the next replaces it (the next waits).
    var CUE_MIN_MS = 4000;
    var audio = { ctx: null, installed: false };
    function unlockAudio() {
      try {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!audio.ctx) audio.ctx = new AC();
        if (audio.ctx.state === "suspended" && audio.ctx.resume) audio.ctx.resume().catch(function () { /* stays locked */ });
      } catch (e) { audio.ctx = null; }
    }
    // Installed on a team terminal only, at its first cue list: a press of any button there unlocks sound.
    function installUnlock() {
      if (audio.installed) return;
      audio.installed = true;
      document.addEventListener("click", function (e) { if (e.target && e.target.closest && e.target.closest("button")) unlockAudio(); }, true);
    }
    // One short tone (about a third of a second). Returns whether it played.
    function tone() {
      var c = audio.ctx;
      if (!c || c.state !== "running") return false;
      try {
        var t = c.currentTime, o = c.createOscillator(), g = c.createGain();
        o.type = "sine";
        o.frequency.setValueAtTime(660, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        o.connect(g); g.connect(c.destination);
        o.start(t); o.stop(t + 0.4);
        return true;
      } catch (e) { return false; }
    }
    // Verification fixes (B10): a notice the clock has since been extended past (current false) is no longer true.
    function noticeCurrent(me, id) {
      var tn = (me.timeNotices || []).filter(function (x) { return x.id === id; })[0];
      return !(tn && tn.current === false);
    }
    function cueText(items, who, me) {
      var kinds = [];
      items.forEach(function (i) { if (kinds.indexOf(i.kind) < 0 && CUE_WORDS[i.kind]) kinds.push(i.kind); });
      if (!kinds.length) return "";
      if (kinds.length === 1 && kinds[0] === "time") {
        var last = items.filter(function (i) { return i.kind === "time"; }).pop();
        var tn = (me.timeNotices || []).filter(function (x) { return x.id === last.id; })[0];
        if (tn && tn.current === false) return "";
        if (tn && tn.text) return "Time notice: " + tn.text;
      }
      var whats = kinds.map(function (k) { return CUE_WORDS[k].what; });
      var head = whats.length === 1 ? whats[0] : whats.slice(0, -1).join(", ") + " and " + whats[whats.length - 1];
      var where = kinds.map(function (k) { return CUE_WORDS[k][who === "phone" ? "phone" : "team"]; }).filter(function (w, i, a) { return a.indexOf(w) === i; });
      return "New: " + head + ". " + where.join(" ");
    }
    function arrivalCues() {
      var text = el("span", { class: "arrival-cue-text" });
      var node = el("div", { class: "arrival-cue", id: "arrivalCue", "aria-hidden": "true", "data-tone": "" }, [el("span", { class: "badge is-teal" }, "New"), " ", text]);
      node.hidden = true;
      var live = el("div", { class: "sr-only", id: "arrivalCueLive", role: "status", "aria-live": "polite", "aria-atomic": "true" });
      var seen = null, sessionKey = null, hideHandle = null, inline = null;
      function intersects(a, b) { return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; }
      function obstacles() {
        var out = [];
        var f = document.activeElement;
        if (f && f !== document.body && /^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName)) out.push(f.getBoundingClientRect());
        Array.prototype.forEach.call(document.querySelectorAll("main button.btn-primary, main button[type=submit]"), function (b) {
          var r = b.getBoundingClientRect();
          if (r.width && r.height && r.bottom > 0 && r.top < window.innerHeight) out.push(r);
        });
        return out;
      }
      function barBottom() {
        var bar = document.getElementById("topbar");
        var b = bar && !bar.hidden ? bar.getBoundingClientRect().bottom : 0;
        return b > 0 ? Math.round(b + 8) + "px" : "";
      }
      // Top, else bottom, else in the bar (in the flow, where it covers nothing).
      function place() {
        if (node.hidden) return;
        var blocks = obstacles();
        var spots = ["at-top", "at-bottom"];
        for (var i = 0; i < spots.length; i++) {
          if (node.parentNode !== document.body) document.body.appendChild(node);
          node.className = "arrival-cue " + spots[i];
          // Review fixes (R2): at the top, below the sticky top bar (the turn clock, the stage and the
          // step guide), never over it.
          node.style.top = spots[i] === "at-top" ? barBottom() : "";
          var r = node.getBoundingClientRect();
          if (!blocks.some(function (b) { return intersects(r, b); })) { node.setAttribute("data-place", spots[i]); return; }
        }
        node.className = "arrival-cue is-inline";
        node.style.top = "";
        if (inline) inline.appendChild(node);
        node.setAttribute("data-place", "inline");
      }
      ["scroll", "resize", "focusin"].forEach(function (ev) { window.addEventListener(ev, function () { place(); }, true); });
      // Review fixes (R8): on the writing terminal, while its tone cannot play (a fresh or reloaded page
      // before anyone presses a button), a line in the bar says so and how to turn it on.
      var sound = el("p", { class: "sound-off faint", id: "soundOff" }, "Sound is off on this screen: press any button to turn it on.");
      sound.hidden = true;
      var soundWanted = false;
      function soundLine(want) {
        soundWanted = !!want;
        var running = !!(audio.ctx && audio.ctx.state === "running");
        sound.hidden = !(soundWanted && !running);
        if (audio.ctx && !audio.watched) { audio.watched = true; audio.ctx.addEventListener("statechange", function () { soundLine(soundWanted); }); }
      }
      document.addEventListener("click", function () { setTimeout(function () { soundLine(soundWanted); }, 50); }, true);
      var shown = 0, shownAt = 0, waiting = [], waitHandle = null, lastMe = null;
      // Review fixes (R6): a banner that arrives while another has shown for less than CUE_MIN_MS waits
      // its turn (in order), so no banner is replaced at once; a time notice goes first in the queue.
      // timeId: the notice a time-only banner gives, looked up again before a queued one is shown.
      function show(message, toneState, timeId) {
        var since = Date.now() - shownAt;
        if (!node.hidden && (since < CUE_MIN_MS || waiting.length)) {
          if (timeId) waiting.unshift([message, toneState, timeId]); else waiting.push([message, toneState]);
          if (!waitHandle) waitHandle = setTimeout(next, Math.max(0, CUE_MIN_MS - since));
          return;
        }
        display(message, toneState);
      }
      function next() {
        waitHandle = null;
        var m = waiting.shift();
        // Verification fixes (B10): a time banner that waited is shown only while its notice is still current.
        while (m && m[2] && lastMe && !noticeCurrent(lastMe, m[2])) m = waiting.shift();
        if (!m) return;
        display(m[0], m[1]);
        if (waiting.length) waitHandle = setTimeout(next, CUE_MIN_MS);
      }
      // Verification fixes (F3): the tone is played here, as the banner shows, so a waiting banner that is
      // dropped (B10) never sounds a tone with nothing after it. toneState "wanted": play it now.
      function display(message, toneState) {
        if (toneState === "wanted") toneState = tone() ? "played" : "locked";
        shownAt = Date.now();
        text.textContent = message;
        node.setAttribute("data-tone", toneState);
        node.setAttribute("data-shown", String(++shown));
        node.hidden = false;
        place();
        live.textContent = "";
        setTimeout(function () { live.textContent = message; }, 30);
        if (hideHandle) clearTimeout(hideHandle);
        hideHandle = setTimeout(function () { node.hidden = true; hideHandle = null; }, CUE_SHOW_MS);
      }
      // Verification fixes (B9): once the stage has left play (the survey, the debrief, a closed session) a
      // banner showing or waiting is put away: what it named is no longer on the team's screen.
      function quiet() {
        waiting = [];
        if (waitHandle) { clearTimeout(waitHandle); waitHandle = null; }
        if (hideHandle) { clearTimeout(hideHandle); hideHandle = null; }
        node.hidden = true;
        live.textContent = "";
      }
      return {
        node: node,
        live: live,
        sound: sound,
        quiet: quiet,
        // The bar's own place for the banner when neither edge is clear.
        mount: function (barNode) { inline = barNode; document.body.appendChild(node); },
        set: function (me, who) {
          var c = me.cues;
          var key = shape.session(me).id || "";
          if (key !== sessionKey) { sessionKey = key; seen = null; }
          if (!c || !Array.isArray(c.items)) { seen = null; soundLine(false); return; }
          var terminal = who !== "phone" && me.role === "group";
          if (terminal && c.mode === "on") installUnlock();
          soundLine(terminal && c.mode === "on");
          if (seen === null) { seen = {}; c.items.forEach(function (i) { seen[i.id] = true; }); return; }
          lastMe = me;
          var nowMs = Date.parse(shape.now(me) || "");
          var fresh = c.items.filter(function (i) { if (seen[i.id]) return false; seen[i.id] = true; return true; });
          if (/^(survey|debrief|closed)$/.test(shape.stage(me) || "")) { quiet(); return; }
          fresh = fresh.filter(function (i) { var at = Date.parse(i.at || ""); return isNaN(at) || isNaN(nowMs) || nowMs - at <= CUE_FRESH_MS; });
          // Verification fixes (F2): a time notice that extra time has already made untrue is left out,
          // whatever else arrived in the same poll.
          fresh = fresh.filter(function (i) { return i.kind !== "time" || noticeCurrent(me, i.id); });
          if (!fresh.length) return;
          var message = cueText(fresh, who, me);
          if (!message) return;
          var toneState = "none";
          if (terminal && c.mode === "on") toneState = "wanted";
          var onlyTime = fresh.every(function (i) { return i.kind === "time"; });
          show(message, toneState, onlyTime ? fresh[fresh.length - 1].id : null);
        }
      };
    }

    // Which device writes for the team (writer_device "one"; nothing under "any"): this one, or none at
    // the moment (released by the facilitators: the next device to record anything writes). A device
    // that follows has its own screen (app.js renderGroupFollower).
    function writerText(me) {
      var w = me.writer;
      if (!w || me.role === "follower") return "";
      var words = recorderWords(me);
      if (w.thisDevice) return "This device writes for your team" + (w.device ? " (device " + w.device + ")" : "") + ". Other devices with your code follow it.";
      // Release 4 (main screen first, A2; the audit's F1): under recorder named the line says exactly which
      // acts make a screen the one that writes (levers.json recorder.claim_line).
      if (!w.held && words && words.claim_line) return words.claim_line.replace("{device}", w.device ? " (this is device " + w.device + ")" : "");
      if (!w.held) return "No device writes for your team at the moment. The first device to record anything for your team will write for it" + (w.device ? "; this is device " + w.device : "") + ".";
      return "";
    }

    // Release 4 (main screen first, A4): every screen of the team says which is which, and who records:
    // the writing device "MAIN SCREEN · Recorder P3"; every other team device and every phone "Follows the
    // main screen · Recorder P3"; the Recorder's own phone adds "You record the group's decision on the main
    // screen." Only under recorder named (the wording is served only then).
    function recorderWords(me) { return (me && me.content && me.content.levers && me.content.levers.recorder) || null; }
    function recorderText(me, who) {
      var words = recorderWords(me);
      if (!words) return { main: "", own: "" };
      var seat = me.recorder && me.recorder.seat;
      var fill = function (t) { return String(t || "").replace("{seat}", seat || ""); };
      var w = me.writer;
      var follows = who === "phone" || me.role === "follower" || (w && w.held && !w.thisDevice);
      var main = !follows && (!w || w.thisDevice);
      var line = main ? (seat ? fill(words.main_bar) : words.main_bar_none) : follows ? (seat ? fill(words.follow_bar) : words.follow_bar_none) : "";
      var own = who === "phone" && seat && me.seat === seat ? words.own_phone || "" : "";
      return { main: line || "", own: own };
    }

    // Release 4 (main screen first, B1; the audit's F3, the critic's point on text size): the text size of a
    // team's screens, kept per device in this browser (localStorage "lab.textSize": "large" or "larger"; none is
    // Standard). Everything on the page is sized from the root, so everything scales together and Standard is the
    // page as before. Offered on every team screen (the main screen and a device that follows), never on a phone
    // or on Control's console, which keep Standard. Nothing is sent to the server.
    var TEXT_SIZES = [["standard", "Standard"], ["large", "Large"], ["larger", "Larger"]];
    function readTextSize() { try { var v = localStorage.getItem("lab.textSize"); return v === "large" || v === "larger" ? v : "standard"; } catch (e) { return "standard"; } }
    function applyTextSize() {
      var on = document.body.classList.contains("terminal-page") ? readTextSize() : "standard";
      document.documentElement.classList.toggle("text-large", on === "large");
      document.documentElement.classList.toggle("text-larger", on === "larger");
    }
    function textSizeControl() {
      var node = el("div", { class: "text-size", role: "group", "aria-label": "Text size", id: "textSize" }, [el("span", { class: "text-size-label" }, "Text size")]);
      var buttons = TEXT_SIZES.map(function (o) {
        var b = el("button", { type: "button", class: "btn btn-small btn-quiet text-size-button", "data-text-size": o[0] }, o[1]);
        b.addEventListener("click", function () {
          try { if (o[0] === "standard") localStorage.removeItem("lab.textSize"); else localStorage.setItem("lab.textSize", o[0]); } catch (e) { /* kept for this page only */ }
          applyTextSize();
          draw();
        });
        node.appendChild(b);
        return b;
      });
      function draw() { var cur = readTextSize(); buttons.forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-text-size") === cur ? "true" : "false"); }); }
      draw();
      return { node: node, draw: draw };
    }

    // The bar above every team screen and phone screen: notices, the writing device and the materials.
    function teamBar() {
      var writer = el("p", { class: "writer-line faint", id: "writerLine" });
      var recorderLine = el("p", { class: "recorder-bar", id: "recorderBar" }, [el("strong", { class: "recorder-bar-main" }), el("span", { class: "recorder-bar-own" })]);
      var notices = noticesView();
      var materials = materialsBar();
      // Team screens (16 December 2026): the platform's time notice, and the arrival cues' banner.
      var timeLine = timeNoticeLine();
      var cues = arrivalCues();
      var cueSlot = el("div", { class: "arrival-cue-slot" });
      var textSize = textSizeControl();
      materials.node.insertBefore(textSize.node, materials.node.firstChild.nextSibling);
      var node = el("div", { class: "team-bar", id: "teamBar" }, [cueSlot, notices.node, timeLine.node, cues.sound, recorderLine, writer, materials.node]);
      node.hidden = true;
      cues.mount(cueSlot);
      document.body.appendChild(cues.live);
      return {
        node: node,
        materials: materials,
        // who: "team" (a team device: the writer, a free device or a follower) or "phone".
        set: function (me, who) {
          var canDismiss = who !== "phone" && me.role !== "follower" && !(me.writer && me.writer.held && !me.writer.thisDevice);
          notices.set(me, canDismiss);
          timeLine.set(me);
          cues.set(me, who);
          setText(writer, who === "phone" ? "" : writerText(me));
          writer.hidden = !writer.textContent;
          var rec = recorderText(me, who);
          setText(recorderLine.firstChild, rec.main);
          setText(recorderLine.lastChild, rec.own ? " " + rec.own : "");
          recorderLine.hidden = !rec.main;
          materials.set(me, who, who === "phone" && me.followerView === false);
          textSize.node.hidden = who === "phone";
          textSize.draw();
        },
        show: function (flag) { node.hidden = !flag; },
        quiet: function () { cues.quiet(); }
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
          // On the phone and on the team's main screen alike the slider takes a value only from a tap, a click or a
          // drag along it, or the keyboard or the number box (rangeField, lab/app.js).
          var range = core.rangeField({ id: "poll-" + it.id, label: it.text, min: it.min, max: it.max, value: null,
            onSet: function (n) { values[it.id] = n; ready(); },
            onUnset: function () { delete values[it.id]; ready(); } });
          return el("div", { class: "field poll-item" }, [range.label, range.row, range.help]);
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

    // ------------------------------------------------------------------ private answers on phones

    // Private answers on phones (stage 3, 17 December 2026; docs/design/phone-windows-and-silent-steps.md
    // section 7). Under the session setting phone_windows the server sends a phone its own questions of the
    // turn (me.windows { turn, list, sent, shown }): each open window with its items, an answered one as
    // answered (late or not), one that closed unanswered as closed. Every word of a question, its lead-in,
    // the line above the situation and the button come from the server; this file knows only the three
    // kinds of item (slider, choice, ladder), the three places (after the situation, after the assessment,
    // at the top) and its own interface words ("Submit", "Recorded", "Recorded as late."). A window is
    // named by the server's opaque key, never by its name.
    //
    // No answer value stays on the phone once it is sent: the values live in the card's own closure until
    // Submit, the card is then drawn again as "Recorded", and nothing is written to the tab's storage. A
    // reload, or another phone after Control frees the seat, resumes from the server's state alone.
    var KINDS = { slider: true, choice: true, ladder: true };

    // One card for one window (`win` as the server sends it). opts: { turn, pressed (its button was
    // pressed in this page), onPress(key), onDone(key, res) }.
    function windowCard(win, opts) {
      var node = el("section", { class: "card window-card", "data-window": win.key, "data-place": win.place || "", "data-state": win.state || "" });
      if (win.state === "answered") {
        // Fix S9: only the latest answered card is drawn (earlier ones are hidden), and it says when there is
        // nothing more to answer for now. No count, no value.
        if (opts.earlier) { node.hidden = true; return node; }
        node.appendChild(el("p", { class: "window-recorded", role: "status" }, (win.late ? "Recorded as late." : "Recorded.") + (opts.nothingOpen ? " Nothing more to answer for now." : "")));
        return node;
      }
      if (win.state !== "open") { node.hidden = true; return node; }
      if (win.button && !win.pressed && !opts.pressed) {
        var press = el("button", { type: "button", class: "btn btn-primary window-open" }, win.button);
        var pressError = el("p", { class: "notice is-error", role: "alert" });
        press.addEventListener("click", function () {
          press.disabled = true;
          pressError.textContent = "";
          api("POST", "/api/participant/window", { turn: opts.turn, window: win.key, open: true }).then(function () { opts.onPress(win.key); }, function (err) { press.disabled = false; pressError.textContent = err.message; core.pollNow(true); });
        });
        UI.append(node, [el("div", { class: "actions" }, [press]), pressError]);
        return node;
      }
      var values = {};
      var known = true;
      var submit = el("button", { type: "button", class: "btn btn-primary window-submit" }, "Submit");
      var error = el("p", { class: "notice is-error", role: "alert" });
      // Fix S3: beside a Submit that cannot be pressed yet, how many questions still have no answer.
      var left = el("p", { class: "faint window-left", role: "status" });
      function ready() {
        var missing = (win.items || []).filter(function (it) { return values[it.id] === undefined; }).length;
        submit.disabled = !known || missing > 0;
        left.textContent = known && missing ? (missing === 1 ? "1 question still to answer." : missing + " questions still to answer.") : "";
        left.hidden = !left.textContent;
      }
      function tapList(it, withRung) {
        var name = "w-" + win.key + "-" + it.id;
        var set = el("fieldset", { class: "choices window-item", "data-item": it.id, "data-kind": it.kind }, [el("legend", null, it.text || "")]);
        (it.options || []).forEach(function (o, i) {
          var r = el("input", { type: "radio", name: name, value: String(o.value), id: name + "-" + i, autocomplete: "off" });
          var lab = el("label", { class: "choice", for: r.id }, [r, el("span", null, withRung ? [el("span", { class: "rung-number mono" }, String(o.rung)), " ", o.label || ""] : (o.label || ""))]);
          r.addEventListener("change", function () {
            values[it.id] = o.value;
            Array.prototype.forEach.call(set.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); });
            ready();
          });
          set.appendChild(lab);
        });
        return set;
      }
      var fields = (win.items || []).map(function (it) {
        if (!KINDS[it.kind]) { known = false; return null; }
        if (it.kind === "slider") {
          var range = core.rangeField({ id: "w-" + win.key + "-" + it.id, label: it.text || "", min: it.min, max: it.max, value: null,
            onSet: function (n) { values[it.id] = n; range.row.classList.remove("is-unset"); ready(); },
            onUnset: function () { delete values[it.id]; range.row.classList.add("is-unset"); ready(); } });
          // Until it is set the slider shows no thumb. A tap anywhere on it sets it where tapped, a drag along it
          // sets it where the finger lifts, and nothing else changes it: rangeField (lab/app.js).
          range.row.classList.add("is-unset");
          var ends = el("div", { class: "window-ends faint" }, [el("span", null, it.minLabel || ""), el("span", null, it.maxLabel || "")]);
          return el("div", { class: "field window-item", "data-item": it.id, "data-kind": "slider" }, [range.label, range.row, ends, range.help]);
        }
        return tapList(it, it.kind === "ladder");
      });
      ready();
      submit.addEventListener("click", function () {
        submit.disabled = true;
        error.textContent = "";
        // The values go to the server and are not kept here: the card is drawn again as recorded.
        var answers = values;
        values = {};
        api("POST", "/api/participant/window", { turn: opts.turn, window: win.key, answers: answers }).then(function (res) {
          UI.announce(res && res.late ? "Recorded as late." : "Recorded");
          opts.onDone(win.key, res || {});
        }, function (err) {
          values = answers;
          if (err.code === "window_answered" || err.code === "window_closed") { error.textContent = err.message; core.pollNow(true); return; }
          error.textContent = "Not recorded: " + err.message;
          ready();
        });
      });
      UI.append(node, [win.leadIn ? el("p", { class: "window-lead" }, win.leadIn) : null].concat(fields, [error, el("div", { class: "actions" }, [submit]), left]));
      return node;
    }

    // The phone's windows, placed around its view of the team's screen: `top` (W3, W4, S2 at the top of
    // the screen), `situationTop` (the served line above the situation while a window after it is open),
    // `afterSituation` (W1, S1) and `afterAssessment` (W2, below the assessment, which stays on screen).
    // set(me) from every poll; a card is drawn again only when what the server says of it changes, so an
    // answer being given survives the poll.
    function windowsBlock() {
      var slots = {
        top: el("div", { class: "window-slot", "data-slot": "top" }),
        situationTop: el("p", { class: "notice window-top-line", "data-slot": "situation-top" }),
        afterSituation: el("div", { class: "window-slot", "data-slot": "after_situation" }),
        afterAssessment: el("div", { class: "window-slot", "data-slot": "after_assessment" })
      };
      var PLACE = { top: "top", after_situation: "afterSituation", after_assessment: "afterAssessment" };
      var drawn = {}; // key -> [json, node]
      var pressed = {}; // key -> true (the button of a window pressed in this page; the server's own flag follows)
      var done = {}; // key -> { late } (recorded in this page; the server's own state follows)
      var openSeen = null; // the open keys already seen in this page (none vibrates at the first payload)
      var turn = null;
      var me = null;
      function redraw() {
        var w = me && me.windows;
        var list = (w && w.list) || [];
        var live = {};
        Object.keys(slots).forEach(function (k) { if (k !== "situationTop") slots[k].hidden = true; });
        var top = null;
        var effective = list.map(function (win) { return done[win.key] && win.state === "open" ? { key: win.key, place: win.place, state: "answered", late: !!done[win.key].late } : win; });
        // Fix S9: the latest answered window (in the set's order) and whether anything is still open.
        var lastAnswered = null, anyOpen = false;
        effective.forEach(function (x) { if (x.state === "answered") lastAnswered = x.key; else if (x.state === "open") anyOpen = true; });
        list.forEach(function (win, i) {
          var shown = effective[i];
          var cardOpts = { earlier: shown.state === "answered" && shown.key !== lastAnswered, nothingOpen: !anyOpen };
          var json = JSON.stringify([shown, !!pressed[win.key], cardOpts]);
          var slot = slots[PLACE[win.place]];
          if (!slot) return;
          live[win.key] = true;
          if (!drawn[win.key] || drawn[win.key][0] !== json) {
            var card = windowCard(shown, { turn: w.turn, pressed: !!pressed[win.key], earlier: cardOpts.earlier, nothingOpen: cardOpts.nothingOpen, onPress: function (key) { pressed[key] = true; redraw(); core.pollNow(true); }, onDone: function (key, res) { done[key] = { late: !!res.late }; redraw(); core.pollNow(true); } });
            if (drawn[win.key]) drawn[win.key][1].replaceWith(card);
            drawn[win.key] = [json, card];
          }
          if (drawn[win.key][1].parentNode !== slot) slot.appendChild(drawn[win.key][1]);
          if (!drawn[win.key][1].hidden) slot.hidden = false;
          if (win.state === "open" && win.top && !done[win.key] && !top) top = win.top;
        });
        Object.keys(drawn).forEach(function (k) { if (!live[k]) { drawn[k][1].remove(); delete drawn[k]; } });
        setText(slots.situationTop, top || "");
        slots.situationTop.hidden = !top;
      }
      return {
        slots: slots,
        set: function (next) {
          me = next;
          var w = next && next.windows;
          var t = w && w.turn;
          if (t !== turn) { turn = t; pressed = {}; done = {}; }
          // Once the server says a window is answered, this page's own note of it is no longer needed.
          ((w && w.list) || []).forEach(function (win) { if (win.state !== "open") delete done[win.key]; if (win.pressed) delete pressed[win.key]; });
          var openNow = ((w && w.list) || []).filter(function (win) { return win.state === "open"; }).map(function (win) { return win.key; });
          if (openSeen === null) openSeen = {};
          else if (openNow.some(function (k) { return !openSeen[k]; })) nudge();
          openNow.forEach(function (k) { openSeen[k] = true; });
          redraw();
        },
        // Is a window open or awaited (a turn under way under the setting)?
        awaited: function () { return !!(me && me.windows && me.windows.turn); }
      };
    }

    // One short vibration when a window opens, where the browser has it (best effort, no tone).
    function nudge() {
      try { if (navigator.vibrate) navigator.vibrate(200); } catch (e) { /* not available */ }
    }

    // The phone's reports of what it drew (POST /api/participant/shown): "shown" once, at the first moment
    // the assessment (or, when its fold is opened, the reasoning) has been sent to this phone, is drawn and
    // the page is visible; "hidden" and "visible" (with the hidden spell's length, measured here) while the
    // assessment is drawn. Each report is sent again until the server takes it; one the server refuses for
    // good (a 400 or 409: another turn, nothing sent yet) is dropped. On return to visible the phone also
    // polls at once. The screen is kept awake while a window is open or awaited (the screen wake lock, where
    // the browser has it), and let go when none is.
    // One for the page (its listener is installed once); attach(block) names the windows block it serves.
    var reportsOne = null;
    function phoneReports(block) {
      if (!reportsOne) reportsOne = makeReports();
      reportsOne.attach(block);
      return reportsOne;
    }
    function makeReports() {
      var block = null;
      var queue = [];
      var sending = false;
      var retry = null;
      var me = null;
      var hiddenAt = null;
      var reasoningOpened = {};
      var greeted = {};
      var lock = null;
      function flush() {
        if (sending || !queue.length) return;
        sending = true;
        var body = queue[0];
        api("POST", "/api/participant/shown", body).then(function () { queue.shift(); sending = false; flush(); }, function (err) {
          sending = false;
          if (err && (err.status === 400 || err.status === 409 || err.status === 403)) { queue.shift(); flush(); return; }
          if (!retry) retry = setTimeout(function () { retry = null; flush(); }, 2000);
        });
      }
      function send(body) {
        if (queue.some(function (q) { return JSON.stringify(q) === JSON.stringify(body); })) return;
        queue.push(body);
        flush();
      }
      function visible() { return document.visibilityState !== "hidden"; }
      function check() {
        var w = me && me.windows;
        if (!w || !w.turn || !visible()) return;
        var sent = w.sent || [], shown = w.shown || [];
        // Fix S2: the first payload of this page that carries an assessment already drawn (a reload, or a tab
        // the browser dropped) reports it visible, so a hidden spell the page before it left open is closed.
        if (!greeted[w.turn] && sent.indexOf("assessment") >= 0) {
          greeted[w.turn] = true;
          if (shown.indexOf("assessment") >= 0) send({ turn: w.turn, what: "assessment", state: "visible" });
        }
        if (sent.indexOf("assessment") >= 0 && shown.indexOf("assessment") < 0) send({ turn: w.turn, what: "assessment", state: "shown" });
        if (reasoningOpened[w.turn] && sent.indexOf("reasoning") >= 0 && shown.indexOf("reasoning") < 0) send({ turn: w.turn, what: "reasoning", state: "shown" });
      }
      function wake() {
        var want = !!block && block.awaited() && visible();
        try {
          if (want && !lock && navigator.wakeLock && navigator.wakeLock.request) {
            lock = "pending";
            navigator.wakeLock.request("screen").then(function (l) {
              lock = l;
              l.addEventListener("release", function () { if (lock === l) lock = null; });
              if (!block || !block.awaited()) { l.release(); lock = null; }
            }, function () { lock = null; });
          } else if (!want && lock && lock !== "pending") { lock.release(); lock = null; }
        } catch (e) { lock = null; }
      }
      document.addEventListener("visibilitychange", function () {
        var w = me && me.windows;
        var drawnAssessment = !!(w && w.turn && (w.sent || []).indexOf("assessment") >= 0);
        if (!visible()) {
          hiddenAt = performance.now();
          if (drawnAssessment) send({ turn: w.turn, what: "assessment", state: "hidden" });
        } else {
          var ms = hiddenAt === null ? null : Math.max(0, Math.round(performance.now() - hiddenAt));
          hiddenAt = null;
          if (drawnAssessment) send(Object.assign({ turn: w.turn, what: "assessment", state: "visible" }, ms === null ? {} : { hidden_ms: ms }));
          if (me && me.windows) core.pollNow(true);
          check();
        }
        wake();
      });
      return {
        attach: function (b) { block = b; },
        set: function (next) { me = next; check(); wake(); },
        // Review fixes (RC-3): a tab given another member's code forgets the first member's queued reports and
        // once-only marks, so none is sent under the new code's token.
        forget: function () { queue = []; greeted = {}; reasoningOpened = {}; hiddenAt = null; me = null; },
        reasoningOpened: function () { var w = me && me.windows; if (w && w.turn) { reasoningOpened[w.turn] = true; check(); } }
      };
    }

    // Private answers on phones (stage 3, amendment 0.4): on the team's own screens (the terminal and a
    // device following it), the server's line telling the room that its phones are asking now. The server
    // sends it only while a window is open for the side, and never with the setting off.
    function phoneLine() {
      var node = el("p", { class: "notice phone-line", id: "phoneLine", role: "status" });
      node.hidden = true;
      return {
        node: node,
        set: function (me) { var line = typeof me.phoneLine === "string" ? me.phoneLine : ""; setText(node, line); node.hidden = !line; }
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
    // Private answers on phones (stage 3): opts.slots (windowsBlock's) are placed around the situation and
    // at the foot of the assessment, and kept across a redraw; opts.onReasoningOpen is called when the
    // phone's own Show reasoning is opened with the reasoning in it.
    function followerTurn(opts) {
      opts = opts || {};
      var slots = opts.slots || null;
      var node = el("section", { class: "follow-turn-view", "aria-label": "Your team's screen" });
      var last = null;
      var opened = {};
      // Release 4 (main screen first, B3; the audit's F6): on a phone (opts.nowFirst) the part that matters now
      // comes first and open: the team's committed decision once it is in, else the assessment once the team has
      // opened it, else the situation (the report-back, once published, is put first by the phone's screen). The
      // other parts follow in their usual order, folded; a part the member opens stays open until the current
      // part changes. Nothing is added or removed: the same parts as before, in another order. Opening a part here
      // logs nothing (these folds have no listener; the folds inside them are left as the member left them).
      var lastNow = null;
      var current = null;
      function nowOf(t, sub) { return sub && sub.record ? "decision" : (t.panel || t.analysts ? "assessment" : "situation"); }
      return {
        node: node,
        current: function () { return current; },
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
          if (!t) { current = null; return; }
          var step = shape.step(me);
          var now = opts.nowFirst ? n + ":" + nowOf(t, sub) : null;
          current = opts.nowFirst ? nowOf(t, sub) : null;
          if (opts.nowFirst && now !== lastNow) {
            // The current part changed: it opens, and every other part folds.
            lastNow = now;
            opened = {};
            // (The line that the assessment is still to come is not a part already shown: it keeps its place, open.)
            ["situation", "assessment", "measures", "questions", "decision"].forEach(function (k) { opened[k] = k === current; });
            // A private question waiting below the assessment keeps the assessment open (it is never folded away).
            if (slots && slots.afterAssessment && slots.afterAssessment.querySelector(".window-card input")) opened.assessment = true;
          }
          node.appendChild(el("h2", null, "Your team's screen · Turn " + n));
          var firstAt = node.childNodes.length;
          if (slots) node.appendChild(slots.situationTop);
          node.appendChild(disclosure("situation", "Situation", [core.situationView(t)], !t.panel && !t.analysts, opened));
          if (slots) node.appendChild(slots.afterSituation);
          var situationEnd = node.childNodes.length;
          var assessment = [];
          if (t.panel && typeof t.panel === "object" && t.panel.source !== "not_available") {
            // Reading load: a follower opens an evidence item's full text for itself (me.seat: a phone).
            assessment.push(core.panelView(me, n, t.panel, { readOnly: true, who: me.seat ? "phone" : "team", rerun: { turn: n, reruns: t.reruns || [], can: false }, onReasoningOpen: opts.onReasoningOpen || null }));
          } else if (t.analysts) {
            assessment.push(el("div", { class: "card" }, [el("h3", null, "Analysts' note"), UI.paras(t.analysts)]));
          }
          if (t.panel && t.analysts) assessment.push(el("div", { class: "card is-quiet" }, [el("h3", null, "Analysts' note"), UI.paras(t.analysts)]));
          if (!assessment.length) assessment.push(el("p", { class: "faint follow-wait" }, "The assessment appears here once your team has opened it on its screen."));
          if (slots) assessment.push(slots.afterAssessment);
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
          if (opts.nowFirst && current !== "situation") {
            // Move the current part to just under the heading, the situation (with its slots) staying together.
            var first = current === "decision" ? node.querySelector('details[data-follow="decision"]') : node.querySelector('details[data-follow="assessment"], details[data-follow="assessment-wait"]');
            if (first) node.insertBefore(first, node.childNodes[firstAt]);
          }
          node.setAttribute("data-now", current || "");
        }
      };
    }

    return {
      applyTextSize: applyTextSize,
      teamBar: teamBar,
      pollCard: pollCard,
      pollNote: pollNote,
      onboardingView: onboardingView,
      practiceCard: practiceCard,
      timeNoticeLine: timeNoticeLine,
      logOpening: logOpening,
      revealMark: revealMark,
      rerunSection: rerunSection,
      followerTurn: followerTurn,
      windowsBlock: windowsBlock,
      phoneReports: phoneReports,
      forgetReports: function () { if (reportsOne) reportsOne.forget(); },
      phoneLine: phoneLine
    };
  };
})();
