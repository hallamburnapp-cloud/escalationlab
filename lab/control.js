// TIN PROPHET (sealed research lab) — control.js
// WP5b: the participants' layer on the facilitator console (WP5a's server): the live strip of both
// sides, the team devices with the writing device's release and transfer, notices, the confidence
// poll's returns per side and turn, and the debrief reveal (the projector link, opened and revoked, and
// the sections released one by one). Loaded before app.js, which calls window.LabControl(core) once
// with its own helpers (core: el, UI, api, fshape, renderIfChanged, releaseView, partStatus, pollNow,
// stepLabel, labLink).
//
// The console is Control's only (never projected): it may show what a team never sees, such as the
// poll's values per side. It never shows a seat's own answer: the server sends counts, summaries and
// the values without their seats. Every string is interface wording; notices are typed by Control.
//
// The fields read here (pinned by lab-server/test/wp5a.test.js): live { now, stage, turn, sides
// { side: { step, clock, mode, writer { label, since, via, lastAt, connected }, followersConnected,
// devices [{ label, lastAt, connected, writer }], seats [{ seat, lastAt, connected }], model {
// hasSystem, usesModel, scriptedOnly, fallbacksThisTurn, last { kind, outcome, at } }, questions,
// queues { hotlineHeld, requests, clarifications }, poll { returns, late } } } }; polls { mode, sides
// { side: { turn: { n, late, poll_confidence { n, mean, sd, min, max, values }, poll_nuclear } } } };
// reveal { sections [{ id, released }], projector { issuedAt, revokedAt } }; broadcasts [{ id, t,
// text, sides, dismissed { side: at }, withdrawnAt }].
// The routes it calls: POST .../writer { side, action, to?, expected }, POST .../notice { text, sides },
// POST .../notices/:id/withdraw, POST .../projector, POST .../projector/revoke, POST .../reveal { section },
// GET .../reveal (Control's preview, WP5 review fixes), POST .../seat { side, seat, action } (WP5 review fixes).
(function () {
  "use strict";

  window.LabControl = function (core) {
    var el = core.el, UI = core.UI, api = core.api, fshape = core.fshape;
    var NOTICE_MAX_WORDS = 80;

    function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }
    function utc(iso) { return iso ? String(iso).slice(11, 19) + " UTC" : ""; }
    function sessionPath(s) { return "/api/sessions/" + encodeURIComponent(s.id); }
    function ago(iso, nowIso) {
      var a = Date.parse(iso || ""), n = Date.parse(nowIso || "");
      if (isNaN(a) || isNaN(n)) return "never";
      var sec = Math.max(0, Math.round((n - a) / 1000));
      if (sec < 60) return sec + " s ago";
      if (sec < 3600) return Math.floor(sec / 60) + " min ago";
      return utc(iso);
    }
    function pairs(rows) {
      var dl = el("dl", { class: "pairs" });
      rows.forEach(function (r) { if (r) UI.append(dl, [el("dt", null, r[0]), el("dd", r[2] ? { class: r[2] } : null, r[1])]); });
      return dl;
    }

    // The side's clock as the strip shows it at this poll.
    function clockText(c, nowIso) {
      c = c || {};
      if (c.expired || c.expiredAt) return "Time is up";
      if (c.paused) return "Paused, " + UI.mmss(c.remainingSeconds || 0) + " left";
      if (c.running && c.endsAt) { var left = (Date.parse(c.endsAt) - Date.parse(nowIso)) / 1000; return isNaN(left) ? "Running" : (left > 0 ? UI.mmss(left) + " left" : "Time is up"); }
      return "Not running";
    }

    // ------------------------------------------------------------------ the live strip (brief 8)

    function liveStrip(ctx, s) {
      var live = s.live || { sides: {} };
      core.renderIfChanged(ctx, "liveStrip", [live, s.status, s.providerNow], function (node) {
        var sides = Object.keys(live.sides || {});
        if (!sides.length) { node.appendChild(el("p", { class: "muted" }, "No team plays in this session.")); return; }
        var cols = el("div", { class: "side-cols live-strip" });
        sides.forEach(function (side) {
          var v = live.sides[side] || {};
          var st = v.step;
          var w = v.writer;
          var m = v.model || {};
          var q = v.queues || {};
          var writerText = v.mode === "any" ? "Any device with the code writes (writer_device any)"
            : (w ? "Device " + w.label + " · " + (w.connected ? "in contact " : "not in contact since ") + ago(w.lastAt, live.now) : "None at the moment: the next device to record anything writes");
          var modelText = !m.hasSystem ? "No system on this side" : (m.scriptedOnly ? "Scripted only" : (m.usesModel ? (((s.providerNow && s.providerNow.name) || fshape.provider(s)) === "mock" ? "Mock provider: no model is called" : "Live model") : "Scripted (no model in this condition)"));
          // Console polish review (R3): on the mock provider this card says no model is called, as the Live system card does.
          // Verification fixes (B4): the provider the server runs now answers every call of the session, whatever it was made with.
          if (m.hasSystem && m.usesModel) modelText += " · fallbacks this turn: " + (m.fallbacksThisTurn || 0) + (m.last ? " · last call: " + m.last.kind + ", " + m.last.outcome + " at " + utc(m.last.at) : " · no call yet");
          var waiting = [];
          if (q.hotlineHeld) waiting.push(q.hotlineHeld + " hotline message" + (q.hotlineHeld === 1 ? "" : "s") + " held");
          if (q.requests) waiting.push(q.requests + " request" + (q.requests === 1 ? "" : "s"));
          if (q.clarifications) waiting.push(q.clarifications + " question" + (q.clarifications === 1 ? "" : "s") + " about the materials");
          cols.appendChild(el("div", { class: "card is-quiet live-side", "data-side": side }, [
            el("h3", null, fshape.sideName(s, side)),
            pairs([
              ["Step", st ? "Turn " + st.turn + ", " + core.stepLabel(st.step) + (st.overdue ? " (suggested time passed)" : "") : "No turn open"],
              ["Clock", clockText(v.clock, live.now)],
              ["Writing device", writerText, w && !w.connected ? "is-warn" : null],
              ["Followers connected", String(v.followersConnected || 0)],
              ["Model", modelText, m.fallbacksThisTurn ? "is-warn" : null],
              ["Questions this turn", String(v.questions || 0)],
              ["Waiting for Control", waiting.length ? waiting.join(", ") : "Nothing", waiting.length ? "is-warn" : null],
              ["Poll returns this turn", v.poll ? v.poll.returns + (v.poll.late ? " (" + v.poll.late + " late)" : "") : "No poll"]
            ])
          ]));
        });
        node.appendChild(cols);
      });
    }

    // ------------------------------------------------------------------ team devices (amendment 6)

    // Release 4 (main screen first, A8): one row per side on Teams and codes: the Recorder in place, and a
    // table-number list to name or change it. The team can also name it on its main screen.
    function recorderRowFor(ctx, s, status) {
      return function (side, name) {
        var r = (s.recorder || {})[side] || null;
        var select = el("select", { "aria-label": name + ": Recorder's table number", "data-recorder-select": side });
        select.appendChild(el("option", { value: "" }, "Table number"));
        for (var i = 1; i <= 12; i++) select.appendChild(el("option", { value: "P" + i }, "P" + i));
        var button = el("button", { type: "button", class: "btn btn-small", "data-recorder-set": side }, r ? "Change Recorder" : "Name Recorder");
        button.addEventListener("click", function () {
          if (!select.value) { status.textContent = name + ": choose a table number first."; return; }
          button.disabled = true;
          api("POST", sessionPath(s) + "/recorder", { side: side, seat: select.value, expected: r ? r.seat : "" }).then(function () {
            status.textContent = name + ": Recorder " + select.value + ".";
            core.releaseView(ctx, "devices"); core.pollNow(true);
          }, function (err) { button.disabled = false; status.textContent = "Not changed: " + err.message; core.releaseView(ctx, "devices"); core.pollNow(true); });
        });
        var open = s.status !== "closed" && !/^(survey|debrief|closed)$/.test(s.stage || "");
        return el("div", { class: "recorder-row", "data-recorder-side": side }, [
          el("p", null, r ? ["Recorder: ", el("strong", { class: "mono" }, r.seat), " · named by " + (r.by === "facilitator" ? "Control" : "the team") + " at " + utc(r.at)] : "No Recorder named. The team names one on its main screen, or name one here."),
          open ? el("div", { class: "actions" }, [select, button]) : null
        ]);
      };
    }

    function devices(ctx, s) {
      var live = s.live || { sides: {} };
      var data = Object.keys(live.sides || {}).map(function (side) {
        var v = live.sides[side] || {};
        return [side, v.mode, v.writer ? [v.writer.label, v.writer.since, v.writer.via] : null, (v.devices || []).map(function (d) { return [d.label, d.writer, d.connected]; }), (v.seats || []).map(function (x) { return [x.seat, x.connected, x.device || null, x.refusedAt || null, !!x.consented, x.teamScreen === undefined ? null : !!x.teamScreen]; }), !!v.seatBinding];
      });
      var named = !!(s.settings && s.settings.recorder === "named");
      core.renderIfChanged(ctx, "devices", [data, s.status, named ? s.recorder || {} : null, s.stage], function (node) {
        var status = core.partStatus(ctx, "devices");
        var recorderRow = recorderRowFor(ctx, s, status);
        node.appendChild(el("p", { class: "muted" }, "One device writes for each team; phones and other devices follow it, read only. If the writing device stops working, release writing (the next device that records anything writes) or move it to the device whose label the team's new screen shows."));
        Object.keys(live.sides || {}).forEach(function (side) {
          var v = live.sides[side] || {};
          var name = fshape.sideName(s, side);
          var w = v.writer;
          var row = el("div", { class: "device-side", "data-side": side }, [el("h3", null, name)]);
          // Release 4 (main screen first, A1, A8): the side's Recorder, named or changed here (logged as
          // recorder_named, by facilitator). Only under the setting recorder named.
          if (named) row.appendChild(recorderRow(side, name));
          if (v.mode === "any") { row.appendChild(el("p", null, "Every device with " + name + "'s code writes (setting writer_device any).")); node.appendChild(row); return; }
          function change(body, done) {
            api("POST", sessionPath(s) + "/writer", Object.assign({ side: side, expected: w ? w.label : "" }, body)).then(function () {
              status.textContent = done;
              core.releaseView(ctx, "devices"); core.pollNow(true);
            }, function (err) { status.textContent = "Not changed: " + err.message; core.releaseView(ctx, "devices"); core.pollNow(true); });
          }
          // Release review fixes (SEC-10): end a device's sign-in on the server (a device lost, taken away or
          // left signed in); it must type the code again. The writing slot it held is released.
          function revoke(label) {
            return UI.confirmButton("Sign out " + label, "Sign device " + label + " out of " + name + "'s code on the server? It must type the code again to come back; if it writes for " + name + ", writing is released. Logged as device_revoked.", function () {
              api("POST", sessionPath(s) + "/device/revoke", { side: side, device: label }).then(function (r) {
                var n = (r && r.revoked && r.revoked.tokens) || 0;
                status.textContent = name + ": device " + label + (n ? " signed out." : " had no sign-in the server could end by device (it signed in before this server version): close the session to end every sign-in.");
                core.releaseView(ctx, "devices"); core.pollNow(true);
              }, function (err) { status.textContent = "Not signed out: " + err.message; core.releaseView(ctx, "devices"); core.pollNow(true); });
            }, { class: "btn-small btn-quiet" });
          }
          row.appendChild(el("p", { class: "writer-now" }, w ? ["Writing device: ", el("strong", { class: "mono" }, w.label), " · since " + utc(w.since) + (w.via === "transfer" ? " (moved by Control)" : "") + " · " + (w.connected ? "connected" : "not connected")] : "No device writes for " + name + " at the moment: the next device that records anything writes."));
          if (w && s.status !== "closed") row.appendChild(el("div", { class: "actions" }, [UI.confirmButton("Release " + name + "'s writing device", "Release " + name + "'s writing device (" + w.label + ")? The next device that records anything for " + name + " writes for it. Logged as writer_released.", function () { change({ action: "release" }, name + ": writing released."); }, { class: "btn-small" }), revoke(w.label)]));
          var others = (v.devices || []).filter(function (d) { return !d.writer; });
          if (others.length) {
            row.appendChild(el("ul", { class: "bullets device-list" }, others.map(function (d) {
              return el("li", { "data-device": d.label }, [el("span", { class: "mono" }, d.label), " · " + (d.connected ? "connected" : "last contact " + utc(d.lastAt)) + " ", s.status !== "closed" ? UI.confirmButton("Move writing to " + d.label, "Make device " + d.label + " " + name + "'s writing device?" + (w ? " Device " + w.label + " then follows, read only." : "") + " Logged as writer_claimed (via transfer).", function () { change({ action: "transfer", to: d.label }, name + ": device " + d.label + " now writes."); }, { class: "btn-small btn-quiet" }) : null, s.status !== "closed" ? " " : null, s.status !== "closed" ? revoke(d.label) : null]);
            })));
          } else row.appendChild(el("p", { class: "faint" }, "No other device has used " + name + "'s code since the server started."));
          // WP5 review fixes: the phones' table numbers. Under seat_binding each is held by the device that
          // consented for it; another device naming it is refused, and Free lets the next device take it.
          // Small fixes after release 4 (FREE signs the phone out): Free also signs out the device that held
          // the number (it goes back to the code box), and says so; one of the team's own screens that holds
          // one is not signed out (only the number is freed), and the button and its question say that instead.
          var seats = v.seats || [];
          if (seats.length && !v.seatBinding) row.appendChild(el("p", { class: "faint" }, "Phones: " + seats.map(function (x) { return x.seat + (x.connected ? " (connected)" : ""); }).join(", ")));
          else if (seats.length) {
            row.appendChild(el("h4", null, "Phones"));
            row.appendChild(el("ul", { class: "bullets seat-list" }, seats.map(function (x) {
              var bits = [x.consented ? "consented" : "not consented"];
              if (x.device) bits.push("held by device " + x.device);
              bits.push(x.connected ? "connected" : (x.lastAt ? "last contact " + utc(x.lastAt) : "not seen since the server started"));
              return el("li", { "data-seat": x.seat }, [
                el("strong", { class: "mono" }, x.seat), " · " + bits.join(" · "),
                x.refusedAt ? el("span", { class: "badge is-amber" }, " Another device asked for " + x.seat + " at " + utc(x.refusedAt)) : null,
                x.device && s.status !== "closed" ? " " : null,
                x.device && s.status !== "closed" ? UI.confirmButton(freeLabel(x.seat, x), freeQuestion(x.seat, name, x) + " Logged as seat_released.", function () {
                  api("POST", sessionPath(s) + "/seat", { side: side, seat: x.seat, action: "release" }).then(function (res) { status.textContent = freedLine(name, x.seat, res); core.releaseView(ctx, "devices"); core.pollNow(true); }, function (err) { status.textContent = "Not freed: " + err.message; core.releaseView(ctx, "devices"); core.pollNow(true); });
                }, { class: "btn-small btn-quiet" }) : null
              ]);
            })));
          }
          node.appendChild(row);
        });
        node.appendChild(status);
      });
    }

    // ------------------------------------------------------------------ private answers on phones (stage 3)

    // Private answers on phones (stage 3, 17 December 2026; docs/design/phone-windows-and-silent-steps.md
    // section 7): per side, each window of the turn in play as "answered of present, late", the seats marked
    // away, and for each present table that has not answered a window already open for the side, its last
    // contact, Mark away (a reason from the fixed list) and Free. Counts and answered-or-not only: the server
    // sends Control no answer value (lib/windows.js windowsForControl). Only in a session that uses the
    // windows (s.windows); with the setting off the card and its heading stay hidden, as before.
    // Small fixes after release 4 (FREE signs the phone out): the Free button's words, on the Team devices
    // card and the Phones card alike.
    // What Free does to the device that holds the number is the server's to say, seat by seat (x.teamScreen,
    // lib/seats.js): false, a phone: it is signed out and the number freed; true, one of the team's own screens
    // (it writes for the side, or is open as a team screen: release 3, main reader M1): only the number is freed
    // and that screen stays signed in (the team never loses a screen it is using); absent, a server older
    // than release 5 (after a rollback), whose Free frees the number and signs nobody out. The button, its
    // question and the line after it say which; the line after it reads the server's own answer (released).
    function freeLabel(seat, x) { return x.teamScreen === false ? "Sign out and free " + seat : "Free " + seat; }
    function freeQuestion(seat, name, x) {
      if (x.teamScreen === true) return "Free table number " + seat + " for " + name + "? Device " + x.device + ", which holds it, is one of " + name + "'s own screens: it stays signed in and carries on as the team's screen, and only the number is freed, for the next phone that chooses " + seat + ". A phone page open on " + seat + " in that screen's browser goes back to choosing a table number. Its answers so far stay where they are.";
      if (x.teamScreen === false) return "Sign out the device that holds table number " + seat + " for " + name + " (device " + x.device + ") and free the number? That device goes back to the code box; the next phone that chooses " + seat + " holds it. Its answers so far stay where they are.";
      return "Free table number " + seat + " for " + name + "? The next device to use it holds it; its answers so far stay where they are.";
    }
    function freedLine(name, seat, res) {
      var r = res && res.released;
      if (!r) return name + ": " + seat + " freed.";
      return r.teamScreen ? name + ": " + seat + " freed; device " + r.device + " is one of the team's own screens and stays signed in." : name + ": " + seat + " freed; the device that held it is signed out.";
    }
    var AWAY_REASONS = [["not_seen", "Not seen at the table"], ["left", "Left the room"], ["paper", "Answering on paper"], ["no_device", "Has no phone"]];
    function awayWords(reason) { var r = AWAY_REASONS.filter(function (x) { return x[0] === reason; })[0]; return r ? r[1] : reason; }
    function phones(ctx, s) {
      var node = ctx.parts.phones;
      var head = document.getElementById("allHead-phones");
      var w = s.windows || null;
      node.hidden = !w;
      if (head) head.hidden = !w;
      if (!w) return;
      var live = s.live || { sides: {} };
      var turn = /^(turn|statements)(\d+)$/.exec(s.stage || "");
      var tn = turn ? turn[2] : null;
      var data = Object.keys(w.sides || {}).map(function (side) {
        var v = (live.sides || {})[side] || {};
        return [side, w.sides[side], tn, (v.seats || []).map(function (x) { return [x.seat, x.lastAt, x.connected, x.device || null, !!x.consented, x.teamScreen === undefined ? null : !!x.teamScreen]; })];
      });
      core.renderIfChanged(ctx, "phones", [data, s.status, w.set, w.windows], function (node) {
        var status = core.partStatus(ctx, "phones");
        node.appendChild(el("p", { class: "muted" }, "Each member answers a few questions alone on their own phone (" + (w.set === "full" ? "four times a turn" : "twice a turn") + "). This card shows how many of the tables present have answered, never what they answered. A table marked away is not counted as present until it answers or you mark it back."));
        Object.keys(w.sides || {}).forEach(function (side) {
          var sw = w.sides[side] || {};
          var name = fshape.sideName(s, side);
          var v = (live.sides || {})[side] || {};
          var seatsLive = {};
          (v.seats || []).forEach(function (x) { seatsLive[x.seat] = x; });
          var row = el("div", { class: "phones-side", "data-side": side }, [el("h3", null, name), el("p", null, plural(sw.present || 0, "table") + " present")]);
          var t = tn && sw.turns ? sw.turns[tn] : null;
          if (!t) { row.appendChild(el("p", { class: "faint" }, tn ? "Turn " + tn + " has not opened for " + name + "." : "No turn is in play.")); node.appendChild(row); return; }
          var ids = w.windows || [];
          row.appendChild(el("ul", { class: "bullets phones-windows" }, ids.map(function (id) {
            var c = (t.windows || {})[id] || {};
            // Fix S4: a window that no longer takes answers reads closed; one whose answers are now late says so.
            var where = c.expired ? " · closed" : (c.open && c.closed ? " · open, answers now late" : (c.began ? " · open since " + utc(c.began) : ""));
            return el("li", { "data-window": id, "data-state": c.expired ? "closed" : (c.open ? "open" : "waiting") }, [el("strong", { class: "mono" }, id), " · " + (c.answered || 0) + " of " + (c.present || 0) + " present answered" + (typeof c.answeredAll === "number" && c.answeredAll !== (c.answered || 0) ? " (" + c.answeredAll + " answers in all)" : "") + " · " + (c.late || 0) + " late" + where]);
          })));
          // Fix S4: the windows that can still be answered for the side (the server's open flag: opened and not
          // closed for good). W2 opens for each table on its own; for the side, once the team opened its
          // assessment.
          var open = ids.filter(function (id) { var c = (t.windows || {})[id] || {}; return !!c.open && !c.expired; });
          var awaySeats = {};
          (sw.away || []).forEach(function (a) { awaySeats[a.seat] = a; });
          var waiting = Object.keys(t.seats || {}).filter(function (seat) { return !awaySeats[seat] && open.some(function (id) { return !t.seats[seat][id]; }); });
          if (waiting.length && s.status !== "closed") {
            row.appendChild(el("h4", null, "Present, not yet answered"));
            row.appendChild(el("ul", { class: "bullets phones-waiting" }, waiting.map(function (seat) {
              var x = seatsLive[seat] || {};
              var missing = open.filter(function (id) { return !t.seats[seat][id]; });
              var reason = el("select", { id: "awayReason-" + side + "-" + seat, "aria-label": "Why " + seat + " is away" }, AWAY_REASONS.map(function (r) { return el("option", { value: r[0] }, r[1]); }));
              var away = UI.confirmButton("Mark away", "Mark table " + seat + " of " + name + " away? It is no longer counted as present until it answers or you mark it back. Logged as seat_away, with the reason chosen.", function () {
                api("POST", sessionPath(s) + "/seat", { side: side, seat: seat, action: "away", reason: reason.value }).then(function () { status.textContent = name + ": " + seat + " marked away (" + awayWords(reason.value) + ")."; core.releaseView(ctx, "phones"); core.pollNow(true); }, function (err) { status.textContent = "Not marked away: " + err.message; core.releaseView(ctx, "phones"); core.pollNow(true); });
              }, { class: "btn-small btn-quiet" });
              var free = x.device ? UI.confirmButton(freeLabel(seat, x), freeQuestion(seat, name, x) + " It still counts as present until you mark it away. Logged as seat_released.", function () {
                api("POST", sessionPath(s) + "/seat", { side: side, seat: seat, action: "release" }).then(function (res) { status.textContent = freedLine(name, seat, res); core.releaseView(ctx, "phones"); core.pollNow(true); }, function (err) { status.textContent = "Not freed: " + err.message; core.releaseView(ctx, "phones"); core.pollNow(true); });
              }, { class: "btn-small btn-quiet" }) : null;
              return el("li", { "data-seat": seat }, [
                el("strong", { class: "mono" }, seat), " · not answered: " + missing.join(", ") + " · " + (x.connected ? "connected" : (x.lastAt ? "last contact " + ago(x.lastAt, live.now || null) : "not seen since the server started")) + " ",
                reason, " ", away, free ? " " : null, free
              ]);
            })));
          } else if (open.length) {
            // Fix S5: with no table present, nothing can be answered: say so, never "every table has answered".
            var consented = Object.keys(t.seats || {}).length;
            row.appendChild(el("p", { class: "faint phones-none" }, !consented ? "No table has consented yet: no phone can answer." : (!(sw.present || 0) ? "Every table is marked away: none is counted as present." : "Every table present has answered what is open.")));
          }
          if ((sw.away || []).length) {
            row.appendChild(el("h4", null, "Marked away"));
            row.appendChild(el("ul", { class: "bullets phones-away" }, sw.away.map(function (a) {
              var back = s.status !== "closed" ? UI.confirmButton("Mark back", "Count table " + a.seat + " of " + name + " as present again? Logged as seat_back.", function () {
                api("POST", sessionPath(s) + "/seat", { side: side, seat: a.seat, action: "back" }).then(function () { status.textContent = name + ": " + a.seat + " is back."; core.releaseView(ctx, "phones"); core.pollNow(true); }, function (err) { status.textContent = "Not changed: " + err.message; core.releaseView(ctx, "phones"); core.pollNow(true); });
              }, { class: "btn-small btn-quiet" }) : null;
              return el("li", { "data-seat": a.seat }, [el("strong", { class: "mono" }, a.seat), " · " + awayWords(a.reason) + " · since " + utc(a.at) + " ", back]);
            })));
          }
          node.appendChild(row);
        });
        node.appendChild(status);
      });
    }

    // ------------------------------------------------------------------ notices (brief 8)

    function notices(ctx, s, groupSides) {
      var list = s.broadcasts || [];
      core.renderIfChanged(ctx, "notices", [list, s.status, groupSides], function (node) {
        var status = core.partStatus(ctx, "notices");
        var text = el("textarea", { id: "noticeText", rows: "2" });
        var count = el("span", { class: "count" }, "0 / " + NOTICE_MAX_WORDS + " words");
        text.addEventListener("input", function () { var n = UI.wordCount(text.value); count.textContent = n + " / " + NOTICE_MAX_WORDS + " words"; count.classList.toggle("is-over", n > NOTICE_MAX_WORDS); });
        var target = el("select", { id: "noticeSides" }, [el("option", { value: "" }, "Both sides")].concat(groupSides.map(function (k) { return el("option", { value: k }, fshape.sideName(s, k) + " only"); })));
        function targetName() { return target.value ? fshape.sideName(s, target.value) : "both sides"; }
        var send = UI.confirmButton("Send notice", "Send this notice?", function () {
          var body = { text: text.value.trim() };
          if (!body.text) { status.textContent = "Write the notice first."; return; }
          if (target.value) body.sides = [target.value];
          api("POST", sessionPath(s) + "/notice", body).then(function () {
            status.textContent = "Notice sent to " + targetName() + ".";
            core.releaseView(ctx, "notices"); core.pollNow(true);
          }, function (err) { status.textContent = "Not sent: " + err.message; });
        }, { class: "btn-primary", disabled: s.status === "closed", extra: function () { return el("p", { class: "muted" }, "To " + targetName() + ": shown on the team's screen, its phones and its observer until the team dismisses it or you withdraw it."); } });
        UI.append(node, [
          el("p", { class: "muted" }, "For procedure only (“Ten minutes left in this turn”), never for content. At most " + NOTICE_MAX_WORDS + " words."),
          UI.field("Notice", text, { after: count }),
          UI.field("To", target),
          el("div", { class: "actions" }, [send]),
          status
        ]);
        if (!list.length) return;
        node.appendChild(el("h3", null, "Sent"));
        node.appendChild(el("ul", { class: "bullets notice-list" }, list.slice().reverse().map(function (n) {
          var to = (n.sides || []).map(function (k) { return fshape.sideName(s, k); }).join(" and ");
          var dismissed = Object.keys(n.dismissed || {}).map(function (k) { return fshape.sideName(s, k) + " dismissed it at " + utc(n.dismissed[k]); });
          return el("li", { "data-notice": n.id }, [
            el("span", null, n.text),
            el("span", { class: "faint" }, " · to " + to + " at " + utc(n.t) + (dismissed.length ? " · " + dismissed.join("; ") : "") + (n.withdrawnAt ? " · withdrawn at " + utc(n.withdrawnAt) : "")),
            !n.withdrawnAt && s.status !== "closed" ? UI.confirmButton("Withdraw", "Withdraw this notice from every screen?", function () {
              api("POST", sessionPath(s) + "/notices/" + encodeURIComponent(n.id) + "/withdraw", {}).then(function () { status.textContent = "Notice withdrawn."; core.releaseView(ctx, "notices"); core.pollNow(true); }, function (err) { status.textContent = "Not withdrawn: " + err.message; });
            }, { class: "btn-small btn-quiet" }) : null
          ]);
        })));
      });
    }

    // ------------------------------------------------------------------ the poll's returns (brief 9.2, 9.3)

    function itemLine(label, st) {
      if (!st || !st.n) return el("p", { class: "faint" }, label + ": no answer");
      return el("p", { class: "poll-item-line" }, [
        el("strong", null, label + ": "),
        "mean " + st.mean + (st.sd !== null && st.sd !== undefined ? ", spread (SD) " + st.sd : "") + ", range " + st.min + " to " + st.max + " · values ",
        el("span", { class: "mono poll-values" }, (st.values || []).join(", "))
      ]);
    }

    function polls(ctx, s) {
      var p = s.polls || null;
      core.renderIfChanged(ctx, "polls", [p], function (node) {
        if (!p || p.mode === "off") { node.appendChild(el("p", { class: "muted" }, "No confidence poll in this session (setting poll_mode off).")); return; }
        node.appendChild(el("p", { class: "muted" }, (p.mode === "scribe" ? "Each team's writing device enters one answer for the group." : "Each participant answers on their own phone.") + " Counts, means, spread and every value, per side and turn; never who answered what. Late answers (after the team committed) are counted and included."));
        var cols = el("div", { class: "side-cols" });
        Object.keys(p.sides || {}).forEach(function (side) {
          var turns = p.sides[side] || {};
          var hasAI = !!(fshape.sides(s)[side] && fshape.sides(s)[side].hasAI);
          var card = el("div", { class: "card is-quiet poll-side", "data-side": side }, [el("h3", null, fshape.sideName(s, side))]);
          Object.keys(turns).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (t) {
            var r = turns[t] || {};
            card.appendChild(el("div", { class: "poll-turn", "data-turn": t }, [
              el("h4", null, "Turn " + t + ": " + (r.n || 0) + " answer" + (r.n === 1 ? "" : "s") + (r.late ? " (" + r.late + " late)" : "")),
              r.n ? itemLine(hasAI ? "Confidence in the system's assessment" : "Confidence in the agencies' picture", r.poll_confidence) : null,
              r.n ? itemLine("Likelihood of nuclear use", r.poll_nuclear) : null
            ]));
          });
          cols.appendChild(card);
        });
        node.appendChild(cols);
      });
    }

    // ------------------------------------------------------------------ the debrief reveal (brief 10.4)

    var SECTION_NAMES = { claims: "The claims" };
    function sectionName(id) { var m = /^turn(\d+)$/.exec(id); return m ? "Turn " + m[1] : (SECTION_NAMES[id] || id); }

    function reveal(ctx, s) {
      var r = s.reveal || { sections: [], projector: null };
      core.renderIfChanged(ctx, "reveal", [s.stage, s.status, r, ctx.projectorLink || null], function (node) {
        var status = core.partStatus(ctx, "reveal");
        var inDebrief = s.stage === "debrief" && s.status !== "closed";
        var p = r.projector && !r.projector.revokedAt ? r.projector : null;
        if (!inDebrief) {
          node.appendChild(el("p", { class: "muted" }, "In the debrief stage, open a projector link here and show the reveal on the projector section by section: each turn, both sides side by side, then the claims. The team screens show the whole debrief at once. The link works only during the debrief."));
        } else {
          var open = UI.confirmButton(p ? "Open a new projector link" : "Open a projector link", p ? "Open a new projector link? The current one stops working at once." : "Open a projector link? It shows only the sections you release, and never any individual answer.", function () {
            api("POST", sessionPath(s) + "/projector", {}).then(function (res) {
              ctx.projectorLink = core.labLink(false) + "#projector=" + encodeURIComponent(res.token);
              status.textContent = "Projector link opened. Open it on the projector's browser.";
              core.releaseView(ctx, "reveal"); core.pollNow(true);
            }, function (err) { status.textContent = "Could not open a link: " + err.message; });
          }, { class: "btn-primary" });
          var revoke = p ? UI.confirmButton("Revoke the projector link", "Revoke the projector link? The projector page stops showing the reveal at once.", function () {
            api("POST", sessionPath(s) + "/projector/revoke", {}).then(function () { ctx.projectorLink = null; status.textContent = "Projector link revoked."; core.releaseView(ctx, "reveal"); core.pollNow(true); }, function (err) { status.textContent = "Could not revoke: " + err.message; });
          }, { class: "btn-quiet" }) : null;
          UI.append(node, [
            el("p", null, p ? "A projector link is open (since " + utc(p.issuedAt) + ")." : (r.projector && r.projector.revokedAt ? "The last projector link was revoked at " + utc(r.projector.revokedAt) + "." : "No projector link is open.")),
            p && ctx.projectorLink ? el("div", { class: "projector-link" }, [
              el("a", { href: ctx.projectorLink, target: "_blank", rel: "noopener", id: "projectorLink" }, "Open the projector page"),
              el("p", { class: "faint" }, "Open it on the projector's browser. The address carries the link's key: keep it to this screen and the projector. It is shown here once; a new link replaces it.")
            ]) : (p ? el("p", { class: "faint" }, "Its address was shown when it was opened. To show it again, open a new link (the current one then stops working).") : null),
            el("div", { class: "actions" }, [open, revoke])
          ]);
        }
        node.appendChild(el("h3", null, "Sections"));
        // WP5 review fixes: in order (the server refuses a section whose earlier sections are not out):
        // only the next section has a Show button; a later one says what it waits for.
        var sections = r.sections || [];
        var next = sections.filter(function (x) { return !x.released; })[0] || null;
        node.appendChild(el("ul", { class: "bullets reveal-sections" }, sections.map(function (sec) {
          var waits = !sec.released && next && next.id !== sec.id;
          // Small items (S6, 8): the separator only before a word, never dangling before a button.
          var showable = !sec.released && inDebrief && !waits;
          return el("li", { "data-section": sec.id }, [
            el("strong", null, sectionName(sec.id)), showable ? " " : " · ",
            sec.released ? el("span", { class: "badge is-teal" }, "On the projector since " + utc(sec.released))
              : (!inDebrief ? el("span", { class: "faint" }, "not shown")
                : (waits ? el("span", { class: "faint" }, "after " + sectionName(next.id))
                  : UI.confirmButton("Show " + sectionName(sec.id), sec.id === "claims" ? "Show the claims on the projector, each with its truth?" : "Show " + sectionName(sec.id) + " on the projector: both sides' assessments, shifts, questions, commits, report-backs and hotline messages?", function () {
                    api("POST", sessionPath(s) + "/reveal", { section: sec.id }).then(function () { status.textContent = sectionName(sec.id) + (sec.id === "claims" ? " are" : " is") + " on the projector."; core.releaseView(ctx, "reveal"); core.pollNow(true); }, function (err) { status.textContent = "Not shown: " + err.message; });
                  }, { class: "btn-small" })))
          ]);
        })));
        // WP5 review fixes: Control's own preview of the whole reveal, every section, as the projector
        // would show it (GET /api/sessions/:id/reveal); on this screen only, never on the projector.
        if (s.stage === "debrief" || s.stage === "survey" || s.status === "closed") {
          var previewHolder = el("div", { class: "reveal-preview", id: "revealPreview" });
          var previewButton = el("button", { type: "button", class: "btn btn-small btn-quiet", id: "revealPreviewButton" }, "Preview the whole reveal here");
          previewButton.addEventListener("click", function () {
            if (previewHolder.childNodes.length) { UI.clear(previewHolder); previewButton.textContent = "Preview the whole reveal here"; return; }
            previewButton.disabled = true;
            api("GET", sessionPath(s) + "/reveal").then(function (view) {
              previewButton.disabled = false;
              previewButton.textContent = "Hide the preview";
              UI.clear(previewHolder);
              previewHolder.appendChild(el("p", { class: "notice" }, "Preview on this screen only: every section, released or not. The projector shows only what you release."));
              previewHolder.appendChild(core.revealBody(view));
            }, function (err) { previewButton.disabled = false; status.textContent = "No preview: " + err.message; });
          });
          node.appendChild(el("div", { class: "actions" }, [previewButton]));
          node.appendChild(previewHolder);
        }
        node.appendChild(status);
      });
    }

    return { liveStrip: liveStrip, devices: devices, phones: phones, notices: notices, polls: polls, reveal: reveal };
  };
})();
