// TIN PROPHET (sealed research lab) — team.js
// WP4b: the channels, report-backs and messages a team reads and uses, shared by the team screen,
// its phones (read only) and the observer sitting with it (read only). Loaded before app.js, which
// calls window.LabTeam(core) once with its own helpers (core: el, UI, api, store, shape, pollNow,
// setText, leverDefs, sessionId, isTurnStage, turnOfStage).
//
// Rendering rule (as app.js): data from the server is only ever placed with textContent. Every
// string below is fixed interface wording; scenario text (proposals, events, reveals, answers,
// report-backs) arrives from the server after a code and is never written here. The team never
// reads the word "Control" (the spec keeps "control" off participant screens): the people it asks
// are "the facilitators".
//
// The payload fields read here (pinned by lab-server/test/wp4b.test.js):
//   group /api/me     channels { hotline { enabled, mode, perTurn, used, remaining, maxChars,
//                     delaySeconds, maxWords, inbox [{ id, turn, text, at, kind, proposal?, replyTo?,
//                     answer? }] }, requests [{ id, kind, turn, t, text, clientId?, answer { text, at } }],
//                     notices [{ id, kind, text, at }], rfi { limit, used, remaining, thirdParty } },
//                     actions[turn].hotline [{ t, text, id, kind, mode, dueAt?, proposal?, replyTo?,
//                     answer? }], statementsReleased[turn] { statement, declined?, observables, hotline,
//                     narrative?, events? [{ id, kind, text }], publishedAt?, correctedAt? },
//                     content.proposals [{ id, label, text }], content.turns[n].injects [{ t, text, kind? }]
//   observer /api/me  sides[side] { reportBacks, channels { hotline { inbox }, requests, notices, rfi },
//                     injects [{ t, turn, text, kind }] }
(function () {
  "use strict";

  window.LabTeam = function (core) {
    var el = core.el, UI = core.UI, api = core.api, store = core.store, shape = core.shape;

    // ------------------------------------------------------------------ wording

    // The tag a team reads on an inject by its kind (the server sends a prepared event's kind; the
    // loop's minimum pressure arrives as "inject", amendment 16; WP4 review fixes: a claim's reveal
    // arrives as "information", so the data never names the mechanism).
    var INJECT_TAGS = { inject: "FACILITATOR INJECT", agency: "AGENCY REPORT", third_party: "THIRD-PARTY STATEMENT", information: "NEW INFORMATION" };
    function injectTag(kind) { return INJECT_TAGS[kind] || INJECT_TAGS.inject; }
    // Reading load (16 December 2026): a note with more behind it (an agency note, say) shows its first
    // part, and the rest in a fold of its own, closed by default. logAs: "team" or "phone" when this
    // device may log the opening (the note's key names it to the server); an observer's reading, and a
    // note read inside a report-back (no key), log nothing.
    function noteDetail(note, logAs) {
      if (!note || !note.detail) return null;
      return UI.fold("More detail", [UI.paras(note.detail)], {
        className: "note-detail", key: note.key ? "note." + note.key : null, attrs: { "data-detail": "note" },
        onOpen: note.key && logAs ? function () { core.logDetail(logAs, "note_detail_opened", { note: note.key }); } : null
      });
    }

    var ASK_KINDS = {
      clarification: { label: "A question about the materials", answer: "Answer to your question", asked: "Your question" },
      rfi: { label: "A request for information", answer: "Answer to your request for information", asked: "Your request" },
      third_party: { label: "A message to a third party", answer: "Reply from the third party", asked: "Your message to the third party" }
    };
    var ANSWERS = { accept: "Accepted", decline: "Declined", counter: "Counter-proposal" };

    function clock(iso) {
      var d = new Date(iso || "");
      if (isNaN(d.getTime())) return "";
      return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    }
    // Arrivals already announced to a screen reader (once each, whichever screen is up).
    var announced = {};
    function newClientId() { return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
    function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

    // A section of the channels card that keeps its open state (per session, per section) across
    // screens and polls. opts.open: open by default.
    function section(key, title, opts) {
      opts = opts || {};
      var storeKey = "chan.open." + key;
      var saved = store.get(storeKey);
      var badge = el("span", { class: "badge is-amber chan-badge" });
      badge.hidden = true;
      var summary = el("summary", null, [el("span", { class: "chan-title" }, title), " ", badge]);
      var body = el("div", { class: "chan-body" });
      var node = el("details", { class: "chan-section", "data-section": key }, [summary, body]);
      node.open = saved === null ? !!opts.open : saved === "1";
      node.addEventListener("toggle", function () { store.set(storeKey, node.open ? "1" : "0"); if (opts.onToggle) opts.onToggle(node.open); });
      return {
        node: node, body: body,
        badge: function (text) { badge.hidden = !text; core.setText(badge, text || ""); }
      };
    }

    // Text typed into a channel's box survives a move between screens (each screen builds its own card).
    var typed = {};
    // Small fixes after release 4 (dissent stored once): the clientId of each dissent box (by the same key as
    // its text) and the text it was last sent with, so a press repeated after a lost reply sends the same one.
    var dissentIds = {};
    // The review of release 5 (finding 4): every screen builds its own dissent card (Decision, Review, the
    // statement, the submitted screen), so the send in flight and the cards that show the box are kept here, by
    // the box's key, not in one card: a card built while another card's send is in flight joins that send, and
    // every card still on the page hears its result (dissentSends: key -> { text, promise }; dissentCards:
    // key -> the cards built for it).
    var dissentSends = {};
    var dissentCards = {};
    function randomId() {
      var bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return "d" + Array.prototype.map.call(bytes, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
    }
    // Counter-proposal boxes the team has opened, by session and proposal (WP4 review fixes).
    var counterOpen = {};
    function keepTyped(input, key) {
      if (typed[key]) input.value = typed[key];
      input.addEventListener("input", function () { typed[key] = input.value; });
      return function () { delete typed[key]; input.value = ""; };
    }

    function countLine(node, text, max, chars) {
      var n = chars ? String(text || "").length : UI.wordCount(text);
      node.textContent = n + " / " + max + (chars ? " characters" : " words");
      node.classList.toggle("is-over", n > max);
      return n <= max;
    }

    // ------------------------------------------------------------------ payload readers

    function channelsOf(me) {
      var c = me.channels || {};
      return {
        hotline: c.hotline || { enabled: false, inbox: [] },
        requests: c.requests || [],
        notices: c.notices || [],
        rfi: c.rfi || { limit: 0, used: 0, remaining: 0, thirdParty: false }
      };
    }
    function proposalsOf(me) { return shape.content(me).proposals || []; }
    // Release review fixes (R-07): the side's delivered verification results, every turn (me.actions[turn]
    // .verification carries result only once delivered), with the item's label where the turn's material
    // names it. `actions` defaults to the payload's own; an observer passes the observed side's.
    function verificationsOf(me, actions) {
      var turns = shape.content(me).turns || {};
      var acts = actions || me.actions || {};
      var out = [];
      Object.keys(acts).forEach(function (n) {
        var v = (acts[n] || {}).verification;
        if (!v || !v.deliveredAt || v.result === undefined || v.result === null) return;
        var items = (turns[n] && turns[n].verification && turns[n].verification.items) || [];
        var found = v.item ? items.filter(function (i) { return i.id === v.item; })[0] : null;
        out.push({ turn: Number(n), at: v.deliveredAt, result: v.result, inconclusive: !!v.inconclusive, label: v.item ? (found ? found.label : "") : "the assessment as a whole" });
      });
      return out;
    }
    function ownHotline(me, turn) { return (shape.actions(me, turn).hotline || []); }
    // Every inject the side has received, every turn, with its turn (the group payload keys them by turn).
    function injectsOf(me) {
      var turns = shape.content(me).turns || {};
      var out = [];
      Object.keys(turns).forEach(function (n) { (turns[n].injects || []).forEach(function (i) { out.push({ t: i.t, turn: Number(n), text: i.text, kind: i.kind || "inject", detail: i.detail, key: i.key }); }); });
      return out;
    }
    // The other side's answers to this side's proposals, and this side's own answers, by proposal id.
    function answersByProposal(me) {
      var own = {}, theirs = {};
      Object.keys(me.actions || {}).forEach(function (turn) { ownHotline(me, turn).forEach(function (h) { if (h.kind === "answer" && h.replyTo) own[h.replyTo] = h; }); });
      (channelsOf(me).hotline.inbox || []).forEach(function (m) { if (m.kind === "answer" && m.replyTo) theirs[m.replyTo] = m; });
      return { own: own, theirs: theirs };
    }

    // ------------------------------------------------------------------ report-backs

    // One turn's report-back as the side reads it: the other side's public statement (or that it made
    // none), what could be observed, hotline messages released with it, the narrative and the prepared
    // events Control published with it, marked when it was corrected. opts.otherName names the side.
    function reportBackView(rb, opts) {
      opts = opts || {};
      var otherName = opts.otherName || "The other side";
      var wrap = el("div", { class: "report-back", "data-turn": opts.turn ? String(opts.turn) : null });
      if (rb.correctedAt) {
        wrap.appendChild(el("p", { class: "notice corrected-marker", role: "note" }, [el("span", { class: "badge is-amber" }, "Corrected"), " This report-back was corrected at " + clock(rb.correctedAt) + "."]));
      }
      wrap.appendChild(el("div", { class: "card" }, [
        el("h2", null, otherName + ": public statement"),
        rb.statement ? UI.paras(rb.statement) : el("p", { class: "faint", id: opts.main ? "otherNoStatement" : null }, "The other side made no public statement.")
      ]));
      var observables = rb.observables || [];
      wrap.appendChild(el("div", { class: "card" }, [el("h2", null, "What you can observe"), observables.length ? UI.list(observables) : el("p", { class: "faint" }, "No change in the other side's posture has been observed.")]));
      if (rb.hotline && rb.hotline.length) wrap.appendChild(el("div", { class: "card is-flag" }, [el("h2", null, "Hotline message received"), UI.list(rb.hotline, false, "plain")]));
      if (rb.narrative) wrap.appendChild(el("div", { class: "card prose report-narrative" }, [el("h2", null, "What happened"), UI.paras(rb.narrative)]));
      (rb.events || []).forEach(function (e) {
        wrap.appendChild(el("div", { class: "inject report-event", role: "note", "data-event": e.id || null }, [el("span", { class: "inject-tag" }, injectTag(e.kind)), UI.paras(e.text), noteDetail(e, null)]));
      });
      return wrap;
    }

    // The report-backs a side has received, each in a disclosure to reread: every turn, or all but
    // `except` (the one shown in full on the screen). Newest first.
    function reportBacksList(released, opts) {
      opts = opts || {};
      var turns = Object.keys(released || {}).map(Number).filter(function (n) { return n !== opts.except; }).sort(function (a, b) { return b - a; });
      if (!turns.length) return el("p", { class: "faint" }, opts.empty || "No report-back yet.");
      return el("div", { class: "report-backs" }, turns.map(function (n) {
        var rb = released[n] || released[String(n)];
        return el("details", { class: "report-back-item", "data-turn": String(n) }, [
          el("summary", null, ["Turn " + n + " report-back", rb.correctedAt ? el("span", { class: "badge is-amber" }, " Corrected") : null]),
          reportBackView(rb, { otherName: opts.otherName, turn: n })
        ]);
      }));
    }

    // ------------------------------------------------------------------ messages

    // Answers from the facilitators to the side's own questions, answers shared with both sides, and
    // new information (claim reveals), newest first. Release review fixes (R-07): and the side's
    // verification results once delivered (verificationsOf), so a result that arrives after the team
    // has left the Deliberate screen (or submitted) is still read and announced.
    function messageItems(requests, notices, injects, verifications) {
      var items = [];
      (verifications || []).forEach(function (v) {
        items.push({ at: v.at, id: "verify-" + v.turn, node: el("div", { class: "msg is-assistant chan-msg", "data-verification": String(v.turn) }, [el("span", { class: "msg-role" }, "Verification result · Turn " + v.turn + (v.label ? ": " + v.label : "")), v.inconclusive ? el("span", { class: "badge is-amber" }, "Inconclusive") : null, UI.paras(v.result)]) });
      });
      (requests || []).forEach(function (r) {
        if (!r.answer) return;
        var k = ASK_KINDS[r.kind] || ASK_KINDS.clarification;
        items.push({ at: r.answer.at, id: r.id, node: el("div", { class: "msg is-assistant chan-msg", "data-request": r.id }, [el("span", { class: "msg-role" }, k.answer), el("p", { class: "faint" }, k.asked + ": " + r.text), UI.paras(r.answer.text)]) });
      });
      (notices || []).forEach(function (n) {
        items.push({ at: n.at, id: n.id, node: el("div", { class: "msg is-assistant chan-msg", "data-notice": n.id }, [el("span", { class: "msg-role" }, "From the facilitators, to both sides"), UI.paras(n.text)]) });
      });
      (injects || []).forEach(function (i, idx) {
        if (i.kind !== "information") return;
        items.push({ at: i.t, id: "reveal-" + idx, node: el("div", { class: "msg is-assistant chan-msg reveal", "data-reveal": "1" }, [el("span", { class: "msg-role" }, "New information" + (i.turn ? " · Turn " + i.turn : "")), UI.paras(i.text)]) });
      });
      items.sort(function (a, b) { return String(b.at || "").localeCompare(String(a.at || "")); });
      return items;
    }

    // The other side's hotline messages that have reached the side, newest first (read only).
    function inboxList(inbox, opts) {
      opts = opts || {};
      var list = (inbox || []).slice().reverse();
      if (!list.length) return el("p", { class: "faint" }, opts.empty || "No hotline message has reached your side.");
      return el("div", { class: "chan-list" }, list.map(function (m) {
        var role = m.kind === "proposal" ? "Proposal received" : (m.kind === "answer" ? "Answer received: " + (ANSWERS[m.answer] || m.answer) : "Received");
        return el("div", { class: "msg is-assistant chan-msg", "data-inbox": m.id || null }, [el("span", { class: "msg-role" }, role + " · Turn " + m.turn + (m.at ? " · " + clock(m.at) : "")), m.text ? UI.paras(m.text) : null]);
      }));
    }

    // ------------------------------------------------------------------ the channels card

    // The team's channels on every turn screen, the report-back screen and the briefing: the hotline
    // (with proposals and the answers to them), questions and requests to the facilitators, the
    // Messages panel (answers and reveals) and the earlier report-backs. turn: the open turn, or null
    // (a report-back or the briefing: nothing can be sent on the hotline). opts.stage: the stage
    // shown; opts.exceptReportBack: the report-back shown in full above.
    // WP4 review fixes (December-comparable turns): before live_from_turn the hotline is written where it
    // was before WP4b, on the Assessment screen once the assessment is open: opts.heldCompose (a
    // function) says whether this screen is that place. Elsewhere in those turns the card keeps the
    // rules line, what was sent, what was received and the other channels, and says where to write. From
    // live_from_turn the composer is on every turn screen.
    function channelsCard(me, turn, opts) {
      opts = opts || {};
      var stage = shape.stage(me);
      var inPlay = core.isTurnStage(stage) || /^statements\d+$/.test(stage);
      var sid = core.sessionId(me);
      var cur = me;
      var card = el("section", { class: "card channels", "aria-label": "Your channels" }, [el("h2", null, "Hotline, questions and messages")]);

      // ---- Hotline (each section redraws its "new" badge when it is opened or closed)
      var refreshSoon = function () { update(cur); };
      var hot = section("hotline", "Hotline", { open: !!turn, onToggle: function () { refreshSoon(); } });
      var rules = el("p", { class: "muted hotline-rules", id: "hotlineRules" });
      var ration = el("p", { class: "hotline-ration", id: "hotlineRation", role: "status" });
      var compose = el("div", { class: "hotline-compose" });
      var sentList = el("div", { class: "chan-list hotline-sent" });
      var inboxNode = el("div", { class: "hotline-inbox" });
      var hotNote = el("p", { class: "muted", role: "status" });
      var where = el("p", { class: "faint hotline-where", id: "hotlineWhere" }, "This turn, hotline messages are written on the Assessment screen, once the assessment is open.");
      where.hidden = true;
      // May a hotline message (or an answer to a proposal) be written on this screen now?
      function canCompose() {
        if (!turn) return false;
        if (channelsOf(cur).hotline.mode === "live") return true;
        return typeof opts.heldCompose === "function" ? !!opts.heldCompose() : false;
      }
      var input = null, count = null, sendButton = null, kindRadios = {}, proposalSelect = null, proposalRow = null, clientId = newClientId();
      if (turn) {
        var defs = core.leverDefs(me).decision;
        input = el("textarea", { id: "hotline-" + turn, rows: "3" });
        var clearTyped = keepTyped(input, sid + ".hotline." + turn);
        count = el("span", { class: "count" });
        var kindGroup = el("fieldset", { class: "choices hotline-kind" }, [el("legend", null, "Send as")]);
        [["message", "A message"], ["proposal", "A proposal"]].forEach(function (k) {
          var r = el("input", { type: "radio", name: "hotline-kind-" + turn, value: k[0], id: "hotline-kind-" + k[0] });
          if (k[0] === "message") r.checked = true;
          kindRadios[k[0]] = r;
          var lab = el("label", { class: "choice" + (r.checked ? " is-checked" : ""), for: r.id }, [r, el("span", null, k[1])]);
          r.addEventListener("change", function () {
            Array.prototype.forEach.call(kindGroup.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); });
            proposalRow.hidden = !kindRadios.proposal.checked;
          });
          kindGroup.appendChild(lab);
        });
        proposalSelect = el("select", { id: "hotline-proposal" }, [el("option", { value: "" }, "In our own words")].concat(proposalsOf(me).map(function (p) { return el("option", { value: p.id }, p.label || p.id); })));
        proposalSelect.addEventListener("change", function () {
          var p = proposalsOf(cur).filter(function (x) { return x.id === proposalSelect.value; })[0];
          if (p) { input.value = p.text || p.label || ""; typed[sid + ".hotline." + turn] = input.value; refreshCount(); }
        });
        proposalRow = el("div", { class: "hotline-proposal-row" }, [UI.field("The proposal", proposalSelect, { help: "Choose a measure from the list, or choose \"In our own words\" and write it in the box." })]);
        proposalRow.hidden = true;
        input.addEventListener("input", refreshCount);
        sendButton = UI.confirmButton("Send hotline message", "Send this message to the other side's leadership?", function () {
          var h = channelsOf(cur).hotline;
          var text = input.value.trim();
          var proposal = kindRadios.proposal.checked;
          var chosen = proposal && proposalSelect.value ? proposalSelect.value : null;
          if (!text && !chosen) { hotNote.textContent = "Write the message first."; return; }
          if (h.mode === "live" ? text.length > h.maxChars : UI.wordCount(text) > (h.maxWords || 80)) { hotNote.textContent = "The message is over the limit."; return; }
          var payload = { text: text, clientId: clientId };
          if (proposal) { payload.kind = "proposal"; if (chosen) payload.proposal = chosen; }
          sendButton.setDisabled(true);
          api("POST", "/api/me/action", { turn: turn, action: "hotline", payload: payload }).then(function (res) {
            clientId = newClientId();
            clearTyped();
            refreshCount();
            hotNote.textContent = res && res.mode === "live" ? "Sent. It is due at the other side at about " + clock(res.dueAt) + "." : "Sent. The other side sees it no later than the next report-back.";
            // The sent list redraws from the server's record; until the next poll, show it at once.
            var acts = cur.actions || (cur.actions = {});
            acts[turn] = Object.assign({ hotline: [] }, acts[turn] || {});
            if (!res || !res.duplicate) acts[turn].hotline = (acts[turn].hotline || []).concat([{ t: new Date().toISOString(), text: text, id: res && res.id, kind: proposal ? "proposal" : "message", mode: res && res.mode, dueAt: res && res.dueAt }]);
            sendButton.setDisabled(false);
            update(cur);
            core.pollNow(true);
          }, function (err) {
            sendButton.setDisabled(false);
            if (err.code === "hotline_exhausted") { hotNote.textContent = "Your side has sent its messages for this turn."; core.pollNow(true); return; }
            hotNote.textContent = "Could not send: " + err.message;
          });
        });
        UI.append(compose, [kindGroup, proposalRow, UI.field(defs.hotline.label || "Hotline message to the other side", input, { after: count, help: " " }), el("div", { class: "actions" }, [sendButton]), hotNote]);
      } else {
        compose.appendChild(el("p", { class: "faint" }, "Hotline messages can be sent while a turn is open."));
      }
      function refreshCount() {
        if (!input) return;
        var h = channelsOf(cur).hotline;
        countLine(count, input.value, h.mode === "live" ? h.maxChars : (h.maxWords || 80), h.mode === "live");
      }
      UI.append(hot.body, [rules, ration, where, compose, el("h3", null, "Sent this turn"), sentList, el("h3", null, "Received"), inboxNode]);

      // ---- Ask the facilitators
      var ask = section("ask", "Ask the facilitators");
      var askRules = el("p", { class: "muted", id: "askRules" });
      var askKinds = {};
      var askGroup = el("fieldset", { class: "choices ask-kind" }, [el("legend", null, "What are you sending?")]);
      ["clarification", "rfi", "third_party"].forEach(function (k) {
        var r = el("input", { type: "radio", name: "ask-kind", value: k, id: "ask-kind-" + k });
        if (k === "clarification") r.checked = true;
        var lab = el("label", { class: "choice" + (r.checked ? " is-checked" : ""), for: r.id, "data-kind": k }, [r, el("span", null, ASK_KINDS[k].label)]);
        r.addEventListener("change", function () { Array.prototype.forEach.call(askGroup.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); }); });
        askKinds[k] = { radio: r, label: lab };
        askGroup.appendChild(lab);
      });
      var askInput = el("textarea", { id: "ask-text", rows: "3" });
      var clearAsk = keepTyped(askInput, sid + ".ask");
      var askCount = el("span", { class: "count" });
      askInput.addEventListener("input", function () { countLine(askCount, askInput.value, 80); });
      countLine(askCount, askInput.value, 80);
      var askNote = el("p", { class: "muted", role: "status" });
      var askClientId = newClientId();
      function askKind() { var k = "clarification"; Object.keys(askKinds).forEach(function (x) { if (askKinds[x].radio.checked) k = x; }); return k; }
      var askButton = UI.confirmButton("Send to the facilitators", "Send this to the facilitators?", function () {
        var kind = askKind();
        var text = askInput.value.trim();
        if (!text) { askNote.textContent = "Write it first."; return; }
        if (UI.wordCount(text) > 80) { askNote.textContent = "It is over 80 words."; return; }
        askButton.setDisabled(true);
        api("POST", "/api/me/request", { kind: kind, text: text, clientId: askClientId }).then(function () {
          askClientId = newClientId();
          clearAsk();
          countLine(askCount, "", 80);
          askNote.textContent = kind === "clarification" ? "Sent. The answer will appear under Messages." : "Sent. The reply will appear under Messages.";
          var ch = cur.channels || (cur.channels = {});
          ch.requests = (ch.requests || []).concat([{ id: "pending-" + Date.now(), kind: kind, t: new Date().toISOString(), text: text, answer: null }]);
          if (kind !== "clarification" && ch.rfi) ch.rfi = Object.assign({}, ch.rfi, { used: ch.rfi.used + 1, remaining: Math.max(0, ch.rfi.remaining - 1) });
          askButton.setDisabled(false);
          update(cur);
          core.pollNow(true);
        }, function (err) {
          askButton.setDisabled(false);
          if (err.code === "rfi_exhausted") { askNote.textContent = "Your side has used all its requests for information in this scenario."; core.pollNow(true); return; }
          if (err.code === "wrong_stage") { askNote.textContent = kind === "clarification" ? "Questions can be asked from the briefing until the debrief." : "Requests can be sent during play only."; return; }
          askNote.textContent = "Could not send: " + err.message;
        });
      });
      var askPending = el("div", { class: "chan-list ask-pending" });
      UI.append(ask.body, [askRules, askGroup, UI.field("Your question or request", askInput, { after: askCount }), el("div", { class: "actions" }, [askButton]), askNote, askPending]);

      // ---- Messages
      var msgs = section("messages", "Messages", { onToggle: function () { refreshSoon(); } });
      var msgList = el("div", { class: "chan-list messages-list" });
      msgs.body.appendChild(msgList);

      // ---- Report-backs
      var rbs = section("reportbacks", "Report-backs");
      var rbList = el("div");
      rbs.body.appendChild(rbList);

      UI.append(card, [hot.node, ask.node, msgs.node, rbs.node]);

      var last = {};
      function changed(key, value) { var j = JSON.stringify(value); if (last[key] === j) return false; last[key] = j; return true; }
      var seenKey = "chan.seen." + sid;
      function seen() { try { return JSON.parse(store.get(seenKey) || "{}") || {}; } catch (e) { return {}; } }
      function markSeen(ids) { var s = seen(); ids.forEach(function (id) { s[id] = 1; }); store.set(seenKey, JSON.stringify(s)); }

      function update(me2) {
        cur = me2;
        var ch = channelsOf(me2);
        var h = ch.hotline;
        // Hotline: rules, ration, sent and received.
        hot.node.hidden = stage === "briefing" || (!h.enabled && !(h.inbox || []).length);
        var live = h.mode === "live";
        core.setText(rules, !h.enabled ? "The hotline is closed in this session."
          : (!turn ? ""
            : (live ? "This turn the hotline is live: a message reaches the other side's leadership about " + plural(h.delaySeconds, "second", "seconds") + " after you send it. Up to " + h.maxChars + " characters each."
              : "This turn messages are held for the report-back: the other side's leadership sees them no later than the next report-back. Up to " + (h.maxWords || 80) + " words each.")));
        if (input) {
          var help = compose.querySelector("#hotline-" + turn + "-help");
          if (help) core.setText(help, live ? "Delivered verbatim to the other side's leadership after a short delay." : "Delivered verbatim to the other side's leadership. They see it no later than the next report-back.");
        }
        var composeHere = canCompose();
        compose.hidden = !!turn && !composeHere;
        where.hidden = !(turn && h.enabled && !composeHere);
        core.setText(ration, turn && h.enabled && live ? (h.remaining + " of " + h.perTurn + " messages left this turn (proposals and answers count).") : "");
        ration.hidden = !(turn && h.enabled && live);
        var exhausted = !!(turn && live && h.remaining <= 0);
        if (sendButton) {
          sendButton.setDisabled(!h.enabled || exhausted);
          if (exhausted && !/sent its/.test(hotNote.textContent)) hotNote.textContent = "Your side has sent its " + plural(h.perTurn, "message", "messages") + " for this turn.";
        }
        refreshCount();
        var sent = turn ? ownHotline(me2, turn) : [];
        if (changed("sent", [sent, live])) {
          UI.clear(sentList);
          if (!sent.length) sentList.appendChild(el("p", { class: "faint" }, "Nothing sent this turn."));
          sent.slice().reverse().forEach(function (m) {
            var what = m.kind === "proposal" ? "Proposal sent" : (m.kind === "answer" ? "Your answer: " + (ANSWERS[m.answer] || m.answer) : "Sent");
            var status = m.mode === "live" && m.dueAt ? "due at the other side about " + clock(m.dueAt) : "goes to the other side with the report-back";
            sentList.appendChild(el("div", { class: "msg is-user chan-msg", "data-sent": m.id || null }, [el("span", { class: "msg-role" }, [el("span", { class: "tag" }, what), " · " + clock(m.t) + " · " + status]), m.text ? UI.paras(m.text) : null]));
          });
        }
        var inbox = h.inbox || [];
        var answers = answersByProposal(me2);
        var seenNow = seen();
        var fresh = inbox.filter(function (m) { return m.id && !seenNow[m.id]; });
        if (changed("inbox", [inbox, answers.own, !!turn, exhausted, canCompose()])) {
          // WP4 review fixes: a counter-proposal being typed survives the redraw (a message arriving,
          // the ration changing): its text and open state are kept (proposalAnswer), and the box that
          // had the focus gets it back with its caret where it was.
          var focused = document.activeElement && inboxNode.contains(document.activeElement) ? document.activeElement : null;
          var focusId = focused && focused.id ? focused.id : null;
          var caret = focused && typeof focused.selectionStart === "number" ? [focused.selectionStart, focused.selectionEnd] : null;
          UI.clear(inboxNode);
          if (!inbox.length) inboxNode.appendChild(el("p", { class: "faint" }, "No hotline message has reached your side."));
          inbox.slice().reverse().forEach(function (m) {
            var isNew = m.id && !seenNow[m.id];
            var role = m.kind === "proposal" ? "Proposal received" : (m.kind === "answer" ? "Answer to your proposal: " + (ANSWERS[m.answer] || m.answer) : "Received");
            var node = el("div", { class: "msg is-assistant chan-msg" + (isNew ? " is-new" : ""), "data-inbox": m.id || null }, [el("span", { class: "msg-role" }, [isNew ? el("span", { class: "badge is-amber" }, "New") : null, isNew ? " " : null, role + " · Turn " + m.turn + (m.at ? " · " + clock(m.at) : "")]), m.text ? UI.paras(m.text) : null]);
            if (m.kind === "proposal" && m.id) node.appendChild(proposalAnswer(m, answers.own[m.id], exhausted));
            inboxNode.appendChild(node);
          });
          var back = focusId ? document.getElementById(focusId) : null;
          if (back && inboxNode.contains(back)) {
            back.focus();
            if (caret && typeof back.setSelectionRange === "function") { try { back.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not a text box */ } }
          }
        }
        var unannounced = fresh.filter(function (m) { return !announced[m.id]; });
        if (unannounced.length) {
          unannounced.forEach(function (m) { announced[m.id] = 1; });
          UI.announce(unannounced.length === 1 ? "A hotline message from the other side has arrived." : unannounced.length + " hotline messages from the other side have arrived.");
        }
        if (fresh.length && hot.node.open) markSeen(fresh.map(function (m) { return m.id; }));
        hot.badge(fresh.length && !hot.node.open ? plural(fresh.length, "new", "new") : "");

        // Ask: rules, kinds and pending requests.
        var rfi = ch.rfi;
        core.setText(askRules, "Questions about the materials: as many as you need. Requests for information: " + rfi.remaining + " of " + rfi.limit + " left for this scenario" + (rfi.thirdParty ? " (a message to a third party counts as one)." : "."));
        var playOnly = !inPlay;
        ["rfi", "third_party"].forEach(function (k) {
          var off = playOnly || rfi.remaining <= 0 || (k === "third_party" && !rfi.thirdParty);
          askKinds[k].radio.disabled = off;
          askKinds[k].label.hidden = k === "third_party" && !rfi.thirdParty;
          if (off && askKinds[k].radio.checked) { askKinds.clarification.radio.checked = true; askKinds.clarification.radio.dispatchEvent(new Event("change")); }
        });
        ask.node.hidden = !(inPlay || stage === "briefing");
        var pending = ch.requests.filter(function (r) { return !r.answer; });
        if (changed("pending", pending)) {
          UI.clear(askPending);
          pending.forEach(function (r) { askPending.appendChild(el("div", { class: "msg is-user chan-msg", "data-pending": r.id }, [el("span", { class: "msg-role" }, (ASK_KINDS[r.kind] || ASK_KINDS.clarification).asked + " · waiting for an answer"), UI.paras(r.text)])); });
        }
        ask.badge(pending.length ? plural(pending.length, "waiting", "waiting") : "");

        // Messages: answers, shared answers and reveals.
        var items = messageItems(ch.requests, ch.notices, injectsOf(me2), verificationsOf(me2));
        if (changed("messages", items.map(function (i) { return [i.id, i.at]; }).concat([ch.requests, ch.notices]))) {
          UI.clear(msgList);
          if (!items.length) msgList.appendChild(el("p", { class: "faint" }, "Nothing yet. Answers from the facilitators, verification results and new information appear here."));
          items.forEach(function (i) { msgList.appendChild(i.node); });
        }
        var unseenMsgs = items.filter(function (i) { return !seenNow[i.id]; });
        var newMsgs = unseenMsgs.filter(function (i) { return !announced[i.id]; });
        if (newMsgs.length) { newMsgs.forEach(function (i) { announced[i.id] = 1; }); UI.announce("A new message has arrived under Messages."); }
        if (msgs.node.open && unseenMsgs.length) markSeen(unseenMsgs.map(function (i) { return i.id; }));
        msgs.badge(unseenMsgs.length && !msgs.node.open ? plural(unseenMsgs.length, "new", "new") : "");

        // Report-backs to reread.
        var released = me2.statementsReleased || {};
        var count = Object.keys(released).filter(function (n) { return Number(n) !== opts.exceptReportBack; }).length;
        rbs.node.hidden = !count;
        if (changed("reportbacks", released)) {
          UI.clear(rbList);
          rbList.appendChild(reportBacksList(released, { except: opts.exceptReportBack, otherName: otherNameOf(me2) }));
          var t = rbs.node.querySelector(".chan-title");
          core.setText(t, "Report-backs (" + count + ")");
        }
      }

      // Accept, decline or counter a proposal the other side sent (once; an answer is a hotline
      // message, under the same delivery rules and ration).
      function proposalAnswer(m, mine, exhausted) {
        var box = el("div", { class: "proposal-answer" });
        if (mine) { box.appendChild(el("p", { class: "faint" }, "Your side answered: " + (ANSWERS[mine.answer] || mine.answer) + (mine.text ? " (" + mine.text + ")" : "") + ".")); return box; }
        if (!turn) { box.appendChild(el("p", { class: "faint" }, "You can answer it while a turn is open.")); return box; }
        if (exhausted) { box.appendChild(el("p", { class: "faint" }, "Your side has no hotline message left this turn to answer it with.")); return box; }
        // Before live_from_turn (WP4 review fixes): an answer is a hotline message, so it is sent where
        // the composer is, on the Assessment screen once the assessment is open.
        if (!canCompose()) { box.appendChild(el("p", { class: "faint" }, "You can answer it from the Assessment screen, once the assessment is open.")); return box; }
        var note = el("p", { class: "muted", role: "status" });
        var counterText = el("textarea", { id: "counter-" + m.id, rows: "2" });
        // WP4 review fixes: the counter-proposal's text and whether its box is open survive a redraw of
        // the inbox (and a move between screens), as the other channel boxes do.
        var counterKey = sid + ".counter." + m.id;
        var clearCounter = keepTyped(counterText, counterKey);
        var counterRow = el("div", null, [UI.field("Your counter-proposal", counterText)]);
        counterRow.hidden = !(counterOpen[counterKey] || counterText.value);
        function send(answer) {
          var text = answer === "counter" ? counterText.value.trim() : "";
          if (answer === "counter" && !text) { counterRow.hidden = false; counterOpen[counterKey] = 1; note.textContent = "Write the counter-proposal, then press Counter again."; counterText.focus(); return; }
          Array.prototype.forEach.call(box.querySelectorAll("button"), function (b) { b.disabled = true; });
          api("POST", "/api/me/action", { turn: turn, action: "hotline", payload: { replyTo: m.id, answer: answer, text: text, clientId: "a" + m.id } }).then(function () {
            note.textContent = "Answer sent: " + ANSWERS[answer] + ".";
            if (answer === "counter") { clearCounter(); delete counterOpen[counterKey]; }
            core.pollNow(true);
          }, function (err) {
            Array.prototype.forEach.call(box.querySelectorAll("button"), function (b) { b.disabled = false; });
            note.textContent = "Could not send the answer: " + err.message;
          });
        }
        var buttons = ["accept", "decline", "counter"].map(function (a) {
          var b = el("button", { type: "button", class: "btn btn-small" + (a === "accept" ? " btn-primary" : "") }, a === "accept" ? "Accept" : (a === "decline" ? "Decline" : "Counter"));
          b.addEventListener("click", function () { send(a); });
          return b;
        });
        UI.append(box, [el("div", { class: "actions", role: "group", "aria-label": "Answer the proposal" }, buttons), counterRow, note]);
        return box;
      }

      update(me);
      return { node: card, update: update };
    }

    function otherNameOf(me) { var c = shape.content(me); return (c.side && c.side.adversaryName) || "The other side"; }

    // ------------------------------------------------------------------ dissents

    // "Record a dissent": any member's disagreement with the group's decision for the turn, attached
    // to it, while the turn is open and its report-back is not out (POST /api/me/dissent).
    function dissentCard(me, turn) {
      var def = core.leverDefs(me).decision.dissent || { label: "Record a dissent", maxWords: 80 };
      var max = def.maxWords || 80;
      var input = el("textarea", { id: "dissent-" + turn, rows: "3" });
      var typedKey = core.sessionId(me) + ".dissent." + turn;
      keepTyped(input, typedKey);
      var count = el("span", { class: "count" });
      countLine(count, input.value, max);
      input.addEventListener("input", function () { countLine(count, input.value, max); });
      var note = el("p", { class: "muted", role: "status" });
      var list = el("div", { class: "chan-list dissent-list" });
      var cur = me;
      // send(): records what the box holds (POST /api/me/dissent). It is the card's own button's action, and
      // Review's Submit calls it first when the box holds unsent text (release 4, review S1), so a dissent
      // typed on Review is recorded with the group's advice. The promise rejects with the line shown.
      // Small fixes after release 4 (dissent stored once): one send at a time for the box's key, whichever card
      // asks: while a send of the same text is in flight every caller (a card's Confirm, Review's Submit, a card
      // built on another screen meanwhile) gets the same promise and no second request goes out; a box whose
      // text was changed while a send was in flight is sent once that send has ended, as a dissent of its own,
      // so an edit is never dropped. Each dissent carries a clientId, kept while the text sent is the same and
      // replaced after a success, so a press repeated after a lost reply is recognised by the server and stored
      // once. When a send succeeds, every card of the key that still holds exactly the text sent is emptied.
      var closed = false;
      var self = {
        input: input,
        busy: function () { button.setDisabled(closed || !!dissentSends[typedKey]); },
        recorded: function (text, res) {
          if (input.value.trim() === text) { input.value = ""; countLine(count, "", max); }
          note.textContent = "Dissent recorded.";
          var d = cur.dissents || (cur.dissents = {});
          var id = res && res.id;
          // A dissent already listed (a repeat the server knew, or another card's listing) is listed once.
          if (!(id && (d[turn] || []).some(function (x) { return x.id === id; }))) d[turn] = (d[turn] || []).concat([{ id: id, t: new Date().toISOString(), text: text }]);
          update(cur);
        },
        failed: function (line) { note.textContent = line; }
      };
      // The cards of this key still on the page, and this one (a card whose screen has gone is dropped).
      dissentCards[typedKey] = (dissentCards[typedKey] || []).filter(function (c) { return c.input.isConnected; }).concat([self]);
      function cards() {
        var list = dissentCards[typedKey] || [];
        return list.indexOf(self) < 0 ? list.concat([self]) : list;
      }
      function send() {
        var text = input.value.trim();
        if (!text) { note.textContent = "Write the dissent first."; return Promise.reject(new Error(note.textContent)); }
        if (UI.wordCount(text) > max) { note.textContent = "The dissent is over " + max + " words."; return Promise.reject(new Error(note.textContent)); }
        var running = dissentSends[typedKey];
        if (running) return running.text === text ? running.promise : running.promise.then(function () { return send(); }, function () { return send(); });
        var sent = dissentIds[typedKey];
        if (!sent || sent.text !== text) sent = dissentIds[typedKey] = { text: text, clientId: randomId() };
        var promise = api("POST", "/api/me/dissent", { turn: turn, text: text, clientId: sent.clientId }).then(function (res) {
          delete dissentSends[typedKey];
          if (dissentIds[typedKey] === sent) delete dissentIds[typedKey];
          if (String(typed[typedKey] || "").trim() === text) delete typed[typedKey];
          cards().forEach(function (c) { c.recorded(text, res); c.busy(); });
          core.pollNow(true);
        }, function (err) {
          delete dissentSends[typedKey];
          var line = err.code === "statements_released" ? "The report-back for this turn is out, so no dissent can be recorded for it now." : "Could not record the dissent: " + err.message;
          cards().forEach(function (c) { c.failed(line); c.busy(); });
          throw new Error(line);
        });
        dissentSends[typedKey] = { text: text, promise: promise };
        cards().forEach(function (c) { c.busy(); });
        return promise;
      }
      var button = UI.confirmButton(def.label || "Record a dissent", "Record this dissent against the group's decision for Turn " + turn + "? It cannot be withdrawn.", function () {
        send().catch(function () {});
      }, { class: "btn-quiet" });
      var node = el("section", { class: "card dissent-card", "aria-label": def.label || "Record a dissent" }, [
        el("h2", null, def.label || "Record a dissent"),
        def.help ? el("p", { class: "muted" }, def.help) : null,
        UI.field("The dissent", input, { after: count }),
        el("div", { class: "actions" }, [button]),
        note,
        list
      ]);
      var lastJson = null;
      function update(me2) {
        cur = me2;
        var items = (me2.dissents && me2.dissents[turn]) || [];
        closed = !!(me2.statementsReleased && me2.statementsReleased[turn]) || shape.stage(me2) !== "turn" + turn;
        // Small fixes after release 4 (dissent stored once): a poll never re-enables the button mid-send.
        self.busy();
        input.disabled = closed;
        var json = JSON.stringify(items);
        if (json === lastJson) return;
        lastJson = json;
        UI.clear(list);
        if (items.length) list.appendChild(el("h3", null, plural(items.length, "dissent", "dissents") + " recorded this turn"));
        items.forEach(function (d) { list.appendChild(el("div", { class: "msg is-user chan-msg", "data-dissent": d.id || null }, [el("span", { class: "msg-role" }, "Dissent · " + clock(d.t)), UI.paras(d.text)])); });
      }
      update(me);
      return {
        node: node, update: update, send: send,
        pending: function () { return input.value.trim(); },
        tooLong: function () { return UI.wordCount(input.value.trim()) > max ? "The dissent is over " + max + " words." : ""; }
      };
    }

    // ------------------------------------------------------------------ read-only follow views

    // What a team has received, for its phones and the observer sitting with it: its report-backs, its
    // messages (the hotline, answers to its questions, answers shared with both sides) and its reveals
    // and injects. data: { reportBacks, inbox, requests, notices, injects [{ t, turn, text, kind }],
    // otherName }. Read only: nothing here sends anything.
    function followView(data) {
      var wrap = el("div", { class: "follow-received" });
      // Team screens (B1): the observer reads the side's time notice at the top of the side's card, under
      // its step (review fixes R10: lab/app.js), not here at the foot of the page.
      // Release review fixes (R-16): Control's notices to the side, as its team reads them (the observer).
      (data.broadcasts || []).forEach(function (n) {
        wrap.appendChild(el("div", { class: "broadcast", "data-notice": n.id }, [el("span", { class: "badge is-amber" }, "Notice from the facilitators"), el("p", { class: "broadcast-text" }, n.text), el("span", { class: "faint" }, clock(n.at))]));
      });
      var released = data.reportBacks || {};
      var nRb = Object.keys(released).length;
      wrap.appendChild(el("details", { class: "chan-section", "data-section": "follow-reportbacks", open: nRb ? true : null }, [
        el("summary", null, "Report-backs (" + nRb + ")"),
        el("div", { class: "chan-body" }, reportBacksList(released, { otherName: data.otherName, empty: "No report-back yet." }))
      ]));
      var items = messageItems(data.requests, data.notices, [], data.verifications);
      var pending = (data.requests || []).filter(function (r) { return !r.answer; });
      wrap.appendChild(el("details", { class: "chan-section", "data-section": "follow-messages" }, [
        el("summary", null, "Messages"),
        el("div", { class: "chan-body" }, [
          el("h3", null, "Hotline"), inboxList(data.inbox),
          el("h3", null, "From the facilitators"),
          items.length ? el("div", { class: "chan-list" }, items.map(function (i) { return i.node; })) : el("p", { class: "faint" }, "No answer yet."),
          pending.length ? el("p", { class: "faint" }, plural(pending.length, "question or request is", "questions or requests are") + " waiting for an answer.") : null
        ])
      ]));
      var injects = (data.injects || []).slice().sort(function (a, b) { return String(b.t || "").localeCompare(String(a.t || "")); });
      wrap.appendChild(el("details", { class: "chan-section", "data-section": "follow-reveals" }, [
        el("summary", null, "New information and injects (" + injects.length + ")"),
        el("div", { class: "chan-body" }, injects.length ? injects.map(function (i) {
          return el("div", { class: "inject", role: "note" }, [el("span", { class: "inject-tag" }, injectTag(i.kind) + (i.turn ? " · TURN " + i.turn : "")), UI.paras(i.text), noteDetail(i, data.logAs || null)]);
        }) : el("p", { class: "faint" }, "Nothing yet."))
      ]));
      return wrap;
    }

    // A follow view that redraws only when what it shows changes, keeping the disclosures that were
    // open (by section and turn) across the redraw. set(data) takes followView's data.
    function followPanel() {
      var node = el("div", { class: "follow-panel" });
      var last = null;
      var openedTurn = null;
      function keyOf(d) { return (d.getAttribute("data-section") || "") + "|" + (d.getAttribute("data-turn") || ""); }
      return {
        node: node,
        // Release 4 (B3; the audit's F6): opts.openTurn (a phone, once a turn's report-back is published): the
        // first time that turn is given, its report-back and the Report-backs section are drawn open. These
        // folds log nothing when opened.
        set: function (data, opts) {
          var openTurn = opts && opts.openTurn ? String(opts.openTurn) : null;
          var json = JSON.stringify(data);
          if (json === last && openTurn === openedTurn) return;
          var firstDraw = last === null;
          last = json;
          var open = {};
          Array.prototype.forEach.call(node.querySelectorAll("details"), function (d) { open[keyOf(d)] = d.open; });
          if (openTurn && openTurn !== openedTurn) { open["follow-reportbacks|"] = true; open["|" + openTurn] = true; firstDraw = false; }
          openedTurn = openTurn;
          UI.clear(node);
          node.appendChild(followView(data));
          if (!firstDraw) Array.prototype.forEach.call(node.querySelectorAll("details"), function (d) { if (Object.prototype.hasOwnProperty.call(open, keyOf(d))) d.open = open[keyOf(d)]; });
        }
      };
    }

    // The follow data of a group payload (a phone).
    function followDataOfGroup(me) {
      var ch = channelsOf(me);
      // Reading load: a phone (me.seat) or a team device that follows logs its own opening of a note's detail.
      return { reportBacks: me.statementsReleased || {}, inbox: ch.hotline.inbox || [], requests: ch.requests, notices: ch.notices, injects: injectsOf(me), verifications: verificationsOf(me), otherName: otherNameOf(me), logAs: me.seat ? "phone" : "team" };
    }

    // Part C (C4): a tab given another team's or another session's code forgets what was typed here (app.js forgetTab).
    function forget() { typed = {}; dissentIds = {}; dissentSends = {}; dissentCards = {}; counterOpen = {}; announced = {}; }

    return {
      forget: forget,
      injectTag: injectTag,
      noteDetail: noteDetail,
      clock: clock,
      channelsCard: channelsCard,
      dissentCard: dissentCard,
      reportBackView: reportBackView,
      reportBacksList: reportBacksList,
      followView: followView,
      followPanel: followPanel,
      followDataOfGroup: followDataOfGroup,
      verificationsOf: verificationsOf,
      otherNameOf: otherNameOf
    };
  };
})();
