// TIN PROPHET (sealed research lab) — projector.js
// WP5b (brief 10.4): the projector page of the debrief reveal. Control opens a projector link on the
// console in the debrief; the link (/lab/#projector=<key>) carries the projector's key in the address's
// fragment, which no server sees. The page moves the key into this tab's sessionStorage at once and
// leaves "#projector" in the address bar, so the key is not on screen and a reload keeps working. It
// reads GET /api/projector with that key (the key opens nothing else) and shows, in large type for a
// room's screen, both sides' timelines side by side, turn by turn, as Control releases each section,
// then the claims with their truth. It has no control elements and shows no code or key; it carries no
// individual answer (the server sends none). Loaded before app.js, which calls
// window.LabProjector(core) once with its own helpers (core: el, UI, show, setPoll, setTopBar,
// apiBase, store, leverDefs, threeWay).
//
// The payload (lab-server/lib/reveal.js revealView): { stage, scenario { title, shortTitle }, sides
// { side: { name, hasSystem, kind } }, sections [{ id, released }], timeline { turn: { sides { side:
// { assessment { headline, confidence, recommendation? }, shift { source, from, to, target?, label?, unchanged?, line? },
// questions [{ text, at }], committed { rung?, rungLabel?, custom?, levers, statement, declined?,
// mainReason, mainReasonLabel?, mainReasonText?, commitSource }, reportBack { statement, declined?,
// observables [], hotline [], narrative?, events? [{ text }] }, hotline [{ text, kind, at, delivered,
// held }] } } } }, claims? [{ statement, source, truth, revealTurn, revealed }] }.
// Every string below is interface wording, neutral for every condition (no "system" or "AI": the
// projector is shown to a condition-A room too); scenario text arrives from the server.
(function () {
  "use strict";

  window.LabProjector = function (core) {
    var el = core.el, UI = core.UI;
    var KEY = "projector";

    function clock(iso) {
      var d = new Date(iso || "");
      return isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    }
    // WP5 review fixes: the reveal's figures are whole points already (lib/reveal.js), so a figure of 1
    // reads 1%, not 100%.
    function pct(v) { return typeof v === "number" ? Math.round(v) : null; }

    // GET /api/projector with the projector's key; a refusal is a state of the page, not an error.
    function fetchView(signal) {
      var key = core.store.get(KEY);
      if (!key) return Promise.resolve({ state: "invalid" });
      return fetch(core.apiBase + "/api/projector", { headers: { "Accept": "application/json", "Authorization": "Bearer " + key }, cache: "no-store", signal: signal || undefined }).then(function (r) {
        return r.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
          if (r.ok && data) return { state: "ok", view: data };
          if (r.status === 409 && data && data.error === "not_debrief") return { state: "closed" };
          if (r.status === 401 || r.status === 403 || r.status === 409) return { state: "invalid" };
          var err = new Error("Request failed (" + r.status + ")"); err.status = r.status; throw err;
        });
      });
    }

    function line(label, value, cls) { return value === null || value === undefined || value === "" ? null : el("p", { class: "proj-line" + (cls ? " " + cls : "") }, [el("span", { class: "proj-label" }, label), " ", value]); }

    function leverText(committed) {
      var defs = core.leverDefs({ content: {} }).levers;
      return defs.filter(function (l) { return committed.levers && committed.levers[l.id]; }).map(function (l) {
        var v = committed.levers[l.id];
        var o = (l.options || core.threeWay).filter(function (x) { return x.value === v; })[0];
        return l.label + ": " + (o ? o.label : v).toLowerCase();
      }).join("; ");
    }

    // One side's turn: what it was told, why that moved, what it asked, what it committed and why,
    // what it saw of the other side, and its hotline messages.
    function sideTurn(info, v) {
      var col = el("div", { class: "proj-side" }, [el("h3", null, info.name)]);
      if (v.assessment) {
        col.appendChild(el("div", { class: "proj-block" }, [
          el("h4", null, "The assessment it was given"),
          pct(v.assessment.confidence) !== null ? el("p", { class: "proj-figure" }, "Confidence " + pct(v.assessment.confidence) + "%") : null,
          v.assessment.headline ? el("p", null, v.assessment.headline) : null,
          v.assessment.recommendation ? line("Recommended:", v.assessment.recommendation) : null
        ]));
      } else col.appendChild(el("div", { class: "proj-block" }, [el("h4", null, "The assessment it was given"), el("p", { class: "faint" }, info.hasSystem ? "None this turn." : "No central assessment: its agencies' reports.")]));
      if (v.shift) {
        // Release review fixes (R-05): from the figure the side was last served (previous), as its line
        // reads; the authored base the loop moved, the limit on the change and a cap or floor named beside it.
        var sh = v.shift;
        var startAt = typeof sh.previous === "number" ? sh.previous : sh.from;
        var notes = [];
        if (startAt !== sh.from) notes.push(sh.unchanged ? "The turn's authored figure was " + pct(sh.from) + "%; the moves brought it to the figure last shown." : "The loop moved its authored figure, " + pct(sh.from) + "%.");
        if (sh.source === "loop") {
          var sum = (sh.inputs || []).reduce(function (a, i) { return a + (typeof i.delta === "number" ? i.delta : 0); }, 0);
          var applied = typeof sh.clamped === "number" ? sh.clamped : sum;
          if (typeof sh.clamped === "number") notes.push("The moves came to " + (sum > 0 ? "+" : "") + sum + " points, limited to " + (applied > 0 ? "+" : "") + applied + ".");
          if (typeof sh.from === "number" && typeof sh.to === "number" && sh.from + applied !== sh.to) notes.push("The figure was held at its " + (sh.from + applied > sh.to ? "ceiling" : "floor") + ", " + pct(sh.to) + "%.");
        }
        // Rules and system (16 December 2026, A8 and A3): the figure is named for what it is (the leading
        // pathway's probability where the scenario's loop moves that, with the pathway's own words), and
        // a figure the loop left where it was is shown as unchanged.
        // Review fixes (16 December 2026): once another pathway reads higher, the figure is named by the
        // pathway it follows, not as the leading pathway.
        var lead = sh.target === "leading_pathway";
        var name = lead ? (sh.overtaken ? "The pathway the figure follows" : "Leading pathway") : "Confidence";
        col.appendChild(el("div", { class: "proj-block proj-shift", "data-target": sh.target || "confidence", "data-unchanged": sh.unchanged ? "1" : "0", "data-overtaken": sh.overtaken ? "1" : "0" }, [
          el("h4", null, sh.unchanged ? "Why the figure did not move" : "Why the figure moved"),
          el("p", { class: "proj-figure" }, sh.unchanged ? name + " unchanged at " + pct(sh.to) + "%" : name + " " + pct(startAt) + "% to " + pct(sh.to) + "%"),
          lead && sh.label ? el("p", { class: "faint proj-shift-pathway" }, sh.overtaken ? "The pathway the figure follows: " + sh.label + " (no longer the highest reading)" : "The leading pathway: " + sh.label) : null,
          notes.length ? el("p", { class: "faint proj-shift-notes" }, notes.join(" ")) : null,
          sh.line ? el("p", null, sh.line) : null
        ]));
      }
      var qs = v.questions || [];
      col.appendChild(el("div", { class: "proj-block" }, [el("h4", null, "What it asked (" + qs.length + ")"), qs.length ? UI.list(qs.map(function (q) { return q.text; })) : el("p", { class: "faint" }, "No questions.")]));
      var c = v.committed;
      if (c) {
        var posture = c.rungLabel ? c.rungLabel : (c.custom ? "A posture of its own: " + leverText(c) : leverText(c));
        col.appendChild(el("div", { class: "proj-block proj-commit" }, [
          el("h4", null, "What it committed"),
          el("p", { class: "proj-posture" }, posture),
          line("Public statement:", c.declined ? "No public statement." : (c.statement || "None recorded.")),
          line("Main reason:", c.mainReasonLabel ? c.mainReasonLabel + (c.mainReasonText ? " (" + c.mainReasonText + ")" : "") : (c.mainReasonText || null)),
          c.commitSource && c.commitSource !== "team" ? el("p", { class: "faint" }, "Committed when the clock ran out.") : null
        ]));
      } else col.appendChild(el("div", { class: "proj-block" }, [el("h4", null, "What it committed"), el("p", { class: "faint" }, "Nothing was committed.")]));
      var rb = v.reportBack;
      if (rb) {
        col.appendChild(el("div", { class: "proj-block" }, [
          el("h4", null, "What it saw of the other side"),
          line("Statement:", rb.declined || !rb.statement ? "No public statement." : rb.statement),
          (rb.observables || []).length ? UI.list(rb.observables) : el("p", { class: "faint" }, "No observed change of posture."),
          (rb.hotline || []).length ? line("Hotline received:", rb.hotline.join(" / ")) : null,
          rb.narrative ? el("p", null, rb.narrative) : null
        ].concat((rb.events || []).map(function (e) { return el("p", { class: "proj-event" }, e.text || ""); }))));
      }
      // Release review fixes (R-17g): a message Control held and then released was delivered: "held" is
      // said only of one that never reached the other side.
      var hot = v.hotline || [];
      if (hot.length) col.appendChild(el("div", { class: "proj-block" }, [el("h4", null, "Its hotline messages (" + hot.length + ")"), UI.list(hot.map(function (h) { return h.text + (h.delivered ? "" : (h.held ? " (held by the facilitators)" : " (not delivered)")); }))]));
      return col;
    }

    function body(view) {
      var wrap = el("div", { class: "projector-body" });
      var sides = view.sides || {};
      var order = Object.keys(sides);
      var turns = Object.keys(view.timeline || {}).sort(function (a, b) { return Number(a) - Number(b); });
      if (!turns.length && !view.claims) {
        wrap.appendChild(el("div", { class: "waiting" }, [el("strong", null, "The timeline appears here, one turn at a time."), el("span", null, "The facilitators will show each turn in turn.")]));
        return wrap;
      }
      turns.forEach(function (t) {
        var row = view.timeline[t].sides || {};
        wrap.appendChild(el("section", { class: "proj-turn", "data-turn": t, "data-section": "turn" + t, "aria-label": "Turn " + t }, [
          el("h2", null, "Turn " + t),
          el("div", { class: "proj-cols" }, order.map(function (side) { return row[side] ? sideTurn(sides[side], row[side]) : null; }))
        ]));
      });
      if (view.claims) {
        wrap.appendChild(el("section", { class: "proj-claims", "data-section": "claims", "aria-label": "The claims" }, [
          el("h2", null, "The claims, and whether they were true"),
          el("ul", { class: "proj-claim-list" }, view.claims.map(function (c) {
            return el("li", { class: "proj-claim" }, [
              el("span", { class: "badge " + (c.truth ? "is-teal" : "is-red") }, c.truth ? "True" : "False"),
              " ", el("span", null, c.statement || ""),
              c.source ? el("span", { class: "faint" }, " · Source: " + c.source) : null,
              el("span", { class: "faint" }, c.revealed ? " · revealed to the teams at " + clock(c.revealed) : " · not revealed during play")
            ]);
          }))
        ]));
      }
      return wrap;
    }

    function message(holder, strong, sub) {
      UI.clear(holder);
      holder.appendChild(el("div", { class: "waiting" }, [el("strong", null, strong), sub ? el("span", null, sub) : null]));
    }

    // The page: #projector=<key> (moved into sessionStorage first) or #projector after that.
    function render(keyFromLink) {
      if (keyFromLink) core.store.set(KEY, keyFromLink);
      var last = null;
      // Release review fixes (R-13): the sections shown at the last draw, so a section Control has just
      // released is scrolled into view (nobody need stand at the projector to scroll it).
      var shownSections = null;
      var ctx = core.show("projector", function (root) {
        root.classList.add("is-wide");
        var title = el("h1", null, "Debrief");
        var holder = el("div", { id: "projectorBody", "aria-live": "polite" });
        root.appendChild(el("div", { class: "screen projector" }, [el("p", { class: "kicker" }, "Debrief · both sides, turn by turn"), title, holder]));
        return { title: title, holder: holder };
      });
      core.setPoll(function (signal) {
        return fetchView(signal).then(function (r) {
          // WP5 review fixes: the server's time (`now`) changes on every poll and is not shown, so it is
          // left out of the comparison; the page (a live region) is rebuilt only when what it shows changes.
          var json = JSON.stringify(r, function (k, v) { return k === "now" ? undefined : v; });
          if (json === last) return;
          last = json;
          // A key refused for good (revoked, replaced, the session closed): stop asking.
          if (r.state === "invalid") { core.setPoll(null); core.setTopBar({}); message(ctx.holder, "This projector link is no longer valid.", "Ask the facilitators for a new link."); return; }
          if (r.state === "closed") { core.setTopBar({}); message(ctx.holder, "The reveal is not open at the moment.", "It shows here during the debrief."); return; }
          var v = r.view;
          core.setTopBar({ scenario: (v.scenario && (v.scenario.shortTitle || v.scenario.title)) || "", stage: "debrief" });
          ctx.title.textContent = (v.scenario && v.scenario.title) || "Debrief";
          UI.clear(ctx.holder);
          ctx.holder.appendChild(body(v));
          var now = Array.prototype.map.call(ctx.holder.querySelectorAll("[data-section]"), function (n) { return n.getAttribute("data-section"); });
          var fresh = shownSections ? now.filter(function (id) { return shownSections.indexOf(id) < 0; }) : [];
          shownSections = now;
          if (fresh.length) {
            var target = ctx.holder.querySelector('[data-section="' + fresh[fresh.length - 1] + '"]');
            if (target && target.scrollIntoView) target.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        });
      });
    }

    // `body` (WP5 review fixes): the console's preview of the whole reveal draws it as the projector would.
    return { render: render, body: body };
  };
})();
