// TIN PROPHET (sealed research lab) — app.js
// The lab client: hash router, API client, and the screens for the gate, the group
// terminal, the participant (phone) flow, the facilitator console and the observer view.
//
// This file is published unminified. It is organised by screen, top to bottom:
//   1. configuration, storage and the API client
//   2. router and polling
//   3. top bar and timer
//   4. payload shape: the one place that knows the server's field names
//   5. gate
//   6. group terminal (waiting, briefing, turn loop, statements, survey, debrief)
//   7. participant flow (#p)
//   8. facilitator console (#console)
//   9. observer view
//  10. boot
//
// WP4b: two companion files, loaded before this one, hold the team's channels, report-backs,
// dissents and the read-only follow views of phones and observers (team.js, window.LabTeam) and the
// console's adjudication panel, hotline traffic, queue and claims (adjudicate.js,
// window.LabAdjudication). Each is a factory called once here with this file's helpers.
// WP5b: three more, the same way: participants.js (window.LabParticipants: the bar above every team
// and phone screen with Control's notices, the writing device and the side's materials; the confidence
// poll; the rerun without an item and the evidence's reveal marks; the follower view), control.js
// (window.LabControl: the console's live strip, team devices, notices, poll returns and debrief reveal)
// and projector.js (window.LabProjector: the projector page of the debrief reveal, #projector=…).
//
// Rendering rule: data from the server or from another role is only ever placed with
// textContent / createTextNode (see UI.el in ui.js). The client never learns the
// session's condition: it renders whatever labels and affordances the server sends.
(function () {
  "use strict";

  var UI = window.UI;
  var el = UI.el;

  // ---------------------------------------------------------------------------
  // 1. Configuration, storage and the API client
  // ---------------------------------------------------------------------------

  var CONFIG = window.LAB_CONFIG || {};
  var API_BASE = (CONFIG.apiBase || "").replace(/\/+$/, "");
  var POLL_MS = Number(CONFIG.pollMs) || 3000;
  var AUTOSAVE_MS = 400;
  // Small fixes after release 4 (older pages are told to reload): the generation of these pages, sent with
  // every create (the console's New session and New run), so a server that needs newer pages refuses an
  // older console (409 client_outdated) instead of making a session its teams could not play. Release 5 is 5.
  // It travels in the address (?pages=5), never in the body: a server of release 4 or earlier ignores the
  // address of a create and refuses a body field it does not know, so these pages still create sessions on
  // a server that has been rolled back. It moves only together with the server's PAGES_FOR_CREATE.
  var PAGES = 5;

  // Everything that identifies the session lives in sessionStorage only (never localStorage).
  var store = {
    get: function (key) { try { return sessionStorage.getItem("lab." + key); } catch (e) { return null; } },
    set: function (key, value) { try { sessionStorage.setItem("lab." + key, value); } catch (e) { /* storage unavailable */ } },
    remove: function (key) { try { sessionStorage.removeItem("lab." + key); } catch (e) { /* storage unavailable */ } },
    getJson: function (key) { try { return JSON.parse(sessionStorage.getItem("lab." + key)); } catch (e) { return null; } },
    setJson: function (key, value) { store.set(key, JSON.stringify(value)); }
  };

  var auth = {
    token: function () { return store.get("token"); },
    role: function () { return store.get("role"); },
    participant: function () { return store.get("participant"); },
    // Part C (C1 c): a new code, or signing out, discards every draft change still queued in this tab.
    // Part C (C4): a code for another role, session or side than the last one this tab held also makes the
    // tab forget everything it kept for the last one (forgetTab); the same code again keeps it.
    signIn: function (gate) {
      clearDraftQueues();
      var who = [gate.role || "", gate.session || "", gate.side || ""].join("|");
      var last = store.get("who");
      if (last !== null && last !== who) forgetTab();
      // Final read (PH-A): the tab's own code is set again after this sign-in, and only on the phone route
      // (phoneKeep.start); any other sign-in leaves the tab with none.
      store.remove("phoneCheck");
      store.set("who", who);
      store.set("token", gate.token);
      store.set("role", gate.role);
      if (gate.session) store.set("session", gate.session); else store.remove("session");
      if (gate.side) store.set("side", gate.side); else store.remove("side");
    },
    signOut: function () {
      clearDraftQueues();
      // Review fixes (PH-1): the phone's kept sign-in goes only with the tab that holds it (the same token); a
      // tab of someone else in the same browser signing out leaves it to its owner.
      var mine = phoneKeep.mine();
      ["token", "role", "session", "side", "participant", "phoneCheck"].forEach(store.remove);
      if (mine) phoneKeep.forget();
    }
  };

  // Release 4 (main screen first, B4; the audit's F5, the critic's point on seat binding): a phone keeps its
  // sign-in in this browser's localStorage too ("lab.phone"), so a tab that was closed, or the code scanned
  // again, comes back on the same sign-in and so on its own table number, without Control. What is kept: the
  // session token, the session, the side, the table number, a short check value of the code (not the code),
  // and whether consent, the opening questions, the onboarding screen and the survey are done (marks only,
  // never an answer). It lasts 12 hours from joining, and goes at once on the phone's own Sign out, when the
  // session closes (the server answers 401) and when another code is entered. Control's Sign out does not list a
  // phone (review S6): Control frees its table number, which a kept sign-in can take again (docs/run-sheet.md).
  // Small fixes after release 4 (FREE signs the phone out): no longer: freeing the number ends the phone's
  // sign-in on the server (401 signed_out), so the kept sign-in is forgotten and cannot take it back.
  // Review fixes (PH-1): another tab or a private window of the same browser takes it only once its user says
  // it is that table number (renderPhoneReturn). Only the phone route uses it: a
  // team's screen keeps its sign-in in its own tab as before.
  // Final read (PH-A): a tab writes the record only for its own code. It keeps its code's check value in its own
  // sessionStorage ("lab.phoneCheck") from its sign-in on the phone route with a code (start) or from taking the
  // kept sign-in (restore), and save() writes only while the record's check value is that one. The latest code
  // joined in the browser is the one kept: start() replaces the record, and an older tab still open on another
  // code goes on working in its own tab but no longer writes it. So a code is offered only a record that a tab of
  // that code wrote. A tab that never signed in on the phone route (a team's screen, Control, an observer) has no
  // check value of its own and never writes the record.
  var PHONE_KEEP_MS = 12 * 60 * 60 * 1000;
  var PHONE_MARKS = ["consent", "onboarding", "baseline", "survey"];
  var phoneKeep = {
    check: function (code) {
      var s = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), h = 2166136261;
      for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
      // Review PH-7: 16 bits are enough to tell the same code from another, and say little of the code itself.
      return ("000" + (h & 0xffff).toString(16)).slice(-4);
    },
    read: function () {
      try {
        var rec = JSON.parse(localStorage.getItem("lab.phone"));
        if (!rec || !rec.token || !(rec.exp > Date.now())) { if (rec) localStorage.removeItem("lab.phone"); return null; }
        return rec;
      } catch (e) { return null; }
    },
    forget: function () { try { localStorage.removeItem("lab.phone"); } catch (e) { /* storage unavailable */ } },
    // Review fixes (PH-1): whether this tab holds the kept sign-in (no record, or another tab's, is not mine).
    mine: function () { try { var rec = JSON.parse(localStorage.getItem("lab.phone")); return !rec || !rec.token || rec.token === auth.token(); } catch (e) { return true; } },
    // A tab whose user answered "I am someone else" keeps nothing in, and takes nothing from, the record.
    declined: function () { return store.get("phoneKeepOff") === "1"; },
    // After the phone's own sign-in (the code typed or scanned on the phone route).
    start: function (code) {
      store.set("phoneCheck", phoneKeep.check(code));
      if (phoneKeep.declined()) return;
      try { localStorage.setItem("lab.phone", JSON.stringify({ check: phoneKeep.check(code), exp: Date.now() + PHONE_KEEP_MS })); } catch (e) { return; }
      phoneKeep.save();
    },
    // What this tab holds now, kept under the record started above (nothing is kept without one).
    save: function () {
      if (!isParticipantRoute() || auth.role() !== "group" || !auth.token() || phoneKeep.declined()) return;
      try {
        var rec = JSON.parse(localStorage.getItem("lab.phone"));
        if (!rec || !rec.check || !(rec.exp > Date.now()) || rec.check !== store.get("phoneCheck")) return;
        var next = { check: rec.check, exp: rec.exp, token: auth.token(), session: store.get("session"), side: store.get("side"), who: store.get("who"), participant: auth.participant() || null, done: {} };
        if (next.participant) PHONE_MARKS.forEach(function (m) { if (store.get(participantKey(m))) next.done[m] = 1; });
        var raw = JSON.stringify(next);
        if (localStorage.getItem("lab.phone") !== raw) localStorage.setItem("lab.phone", raw);
      } catch (e) { /* storage unavailable: the phone works as before, in this tab only */ }
    },
    // A tab with no sign-in of its own on the phone route takes the kept one; with a code (a scan), only when
    // the code is the one it was kept for. Returns whether it did.
    // Review fixes (PH-1): a tab takes the kept sign-in only once its user has said so (offer() below asks:
    // "Continue as P1" or "I am someone else"), because every tab and private window of one browser shares it.
    usable: function (code) {
      if (phoneKeep.declined()) return null;
      var rec = phoneKeep.read();
      if (!rec) return null;
      if (code && phoneKeep.check(code) !== rec.check) return null;
      return rec;
    },
    restore: function (code) {
      var rec = phoneKeep.usable(code);
      if (!rec) return false;
      store.set("phoneCheck", rec.check);
      store.set("token", rec.token);
      store.set("role", "group");
      if (rec.session) store.set("session", rec.session);
      if (rec.side) store.set("side", rec.side);
      if (rec.who) store.set("who", rec.who);
      if (rec.participant) {
        store.set("participant", rec.participant);
        Object.keys(rec.done || {}).forEach(function (m) { if (PHONE_MARKS.indexOf(m) >= 0) store.set(participantKey(m), "1"); });
      }
      return true;
    }
  };

  // Part C (C4): every key this tab keeps under "lab." (the steps, the once-only event marks, the phone's own
  // answers, the open sections, the console's tabs) and the boxes' text kept in memory, all of which belong to the
  // code the tab held. Text a device could not save after writing moved ("unsaved.", keyed by session and side)
  // is kept: it is shown only to its own team.
  function forgetTab() {
    try {
      var keys = [];
      for (var i = 0; i < sessionStorage.length; i++) { var k = sessionStorage.key(i); if (k && k.indexOf("lab.") === 0 && k.indexOf("lab.unsaved.") !== 0 && k !== "lab.phoneKeepOff") keys.push(k); }
      keys.forEach(function (k) { sessionStorage.removeItem(k); });
    } catch (e) { /* storage unavailable */ }
    detailLogged = {};
    if (team && team.forget) team.forget();
    if (parts && parts.forgetReports) parts.forgetReports();
  }

  // The server's clock as seen in the last response: used for the timer, never Date.now().
  var serverClock = { iso: null };

  function apiError(status, body) {
    var err = new Error((body && (body.message || body.error)) || ("Request failed (" + status + ")"));
    err.status = status;
    err.code = body && body.error;
    err.retryAfter = body && body.retry_after;
    // The whole error body: some refusals carry detail the console shows (409 unsubmitted's
    // `missing` per side, 409 stage_changed's current `stage`).
    err.body = body || null;
    return err;
  }

  // A 401 on an authenticated request. Group and observer codes are only ever revoked by closing
  // (or deleting) the session, so for those roles the 401 means the session is over and the screen
  // says so; the "closed" marker keeps that screen through a reload. A facilitator's 401 (a code
  // removed from FACILITATOR_CODES) returns to the gate as before.
  // Small fixes after release 4 (FREE signs the phone out): Control's Free ends the sign-in of the device
  // that held a table number (401 signed_out); that device is not told the session has closed, but goes
  // back to the code box with a line that says why (its kept sign-in is forgotten by signOut, as on any 401).
  function unauthorised(code) {
    var role = auth.role();
    auth.signOut();
    if (code === "signed_out" && role === "group") {
      renderGate({ participant: isParticipantRoute(), message: "The facilitators signed this device out. Enter your group's access code again" + (isParticipantRoute() ? ", then choose your table number." : ".") });
      return;
    }
    if (role === "group" || role === "observer") {
      store.set("closed", "1");
      renderClosed();
      return;
    }
    navigate(isParticipantRoute() ? "p" : "");
  }

  // api("GET", "/api/me") -> parsed JSON. 401 clears the token (see unauthorised()).
  // opts.signal (an AbortSignal) is passed to fetch: the polls use it so that a request a
  // half-open connection never answers is abandoned after a few intervals (see pollNow).
  function api(method, path, body, opts) {
    opts = opts || {};
    var headers = { "Accept": "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    var token = auth.token();
    if (token && !opts.noAuth) headers["Authorization"] = "Bearer " + token;
    var participant = auth.participant();
    if (participant && opts.participant !== false) headers["X-Participant"] = participant;
    return fetch(API_BASE + path, {
      method: method,
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: opts.signal || undefined
    }).then(function (response) {
      var dateHeader = response.headers.get("Date");
      if (dateHeader) serverClock.iso = new Date(dateHeader).toISOString();
      return response.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        if (response.status === 401 && !opts.noAuth) {
          unauthorised(data && data.error);
          throw apiError(401, data || { error: "invalid_code" });
        }
        // WP5 review fixes: a phone's table number held by another device (seat_binding): the phone
        // asks for its own number again, saying why (seatRefused).
        if (response.status === 409 && data && data.error === "seat_taken" && headers["X-Participant"]) setTimeout(function () { seatRefused(data); }, 0);
        if (!response.ok) throw apiError(response.status, data || { error: "http_" + response.status });
        // A 2xx whose body is not JSON is not the lab server (a static host answering for it).
        if (text && data === null) throw apiError(response.status, { error: "http_" + response.status, message: "The reply was not JSON." });
        if (data && typeof data === "object" && data.now) serverClock.iso = data.now;
        if (data && typeof data === "object" && data.pollMs) setPollInterval(data.pollMs);
        return data;
      });
    });
  }

  // Download an export with the bearer token: fetch, then a Blob URL on an anchor.
  function download(path, filename) {
    var token = auth.token();
    return fetch(API_BASE + path, { headers: { "Authorization": "Bearer " + token }, cache: "no-store" }).then(function (response) {
      // Small fixes after release 4: the 401's code reaches unauthorised(), as api() gives it, so a device the
      // facilitators signed out is told so here too and not that the session has closed.
      if (response.status === 401) return response.text().then(function (text) {
        var refused = null; try { refused = JSON.parse(text); } catch (e) { /* not JSON */ }
        unauthorised(refused && refused.error);
        throw apiError(401, refused || {});
      });
      if (!response.ok) return response.text().then(function (text) {
        var data = null; try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
        throw apiError(response.status, data || {});
      });
      var disposition = response.headers.get("Content-Disposition") || "";
      var match = /filename="?([^";]+)"?/.exec(disposition);
      var name = match ? match[1] : filename;
      return response.blob().then(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = el("a", { href: url, download: name });
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      });
    });
  }

  // Read a server-sent-event stream from a POST with fetch + ReadableStream.
  // onEvent receives each parsed JSON object from "data:" lines. No timeout: a live
  // reply legitimately streams for a minute or more.
  function streamPost(path, body, onEvent) {
    var token = auth.token();
    return fetch(API_BASE + path, {
      method: "POST",
      headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json", "Accept": "text/event-stream" },
      body: JSON.stringify(body),
      cache: "no-store"
    }).then(function (response) {
      // Small fixes after release 4: the 401's code reaches unauthorised(), as api() gives it, so a device the
      // facilitators signed out is told so here too and not that the session has closed.
      if (response.status === 401) return response.text().then(function (text) {
        var refused = null; try { refused = JSON.parse(text); } catch (e) { /* not JSON */ }
        unauthorised(refused && refused.error);
        throw apiError(401, refused || {});
      });
      if (!response.ok) return response.text().then(function (text) {
        var data = null; try { data = JSON.parse(text); } catch (e) { /* not JSON */ }
        throw apiError(response.status, data || {});
      });
      if (!response.body || !response.body.getReader) {
        // No streaming support: read the whole body and parse it once.
        return response.text().then(function (text) { parseSseChunk(text + "\n\n", onEvent); });
      }
      var reader = response.body.getReader();
      var decoder = new TextDecoder();
      var buffer = "";
      function pump() {
        return reader.read().then(function (result) {
          if (result.done) {
            if (buffer.trim()) parseSseChunk(buffer + "\n\n", onEvent);
            return;
          }
          buffer += decoder.decode(result.value, { stream: true });
          var boundary = buffer.lastIndexOf("\n");
          if (boundary >= 0) {
            parseSseChunk(buffer.slice(0, boundary + 1), onEvent);
            buffer = buffer.slice(boundary + 1);
          }
          return pump();
        });
      }
      return pump();
    });
  }

  function parseSseChunk(text, onEvent) {
    text.split("\n").forEach(function (line) {
      line = line.replace(/\r$/, "");
      if (line.indexOf("data:") !== 0) return;
      var payload = line.slice(5).trim();
      if (!payload) return;
      try { onEvent(JSON.parse(payload)); } catch (e) { onEvent({ delta: payload }); }
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Router and polling
  // ---------------------------------------------------------------------------

  // The hash holds a path and optional key=value pairs: "#p", "#console/session/abc". A code in the
  // hash ("#code=…", "#p&code=…") is still accepted and removed at once, though no generated link carries one.
  function parseHash(hash) {
    var raw = (hash || "").replace(/^#/, "");
    var out = { path: "", params: {} };
    raw.split("&").forEach(function (piece) {
      if (!piece) return;
      var eq = piece.indexOf("=");
      if (eq < 0) { if (!out.path) out.path = piece; return; }
      var key = piece.slice(0, eq);
      var value = piece.slice(eq + 1);
      try { value = decodeURIComponent(value); } catch (e) { /* keep raw */ }
      out.params[key] = value;
    });
    return out;
  }

  function isParticipantRoute() {
    var parsed = parseHash(location.hash);
    return parsed.path === "p" || parsed.path.indexOf("p/") === 0;
  }

  function navigate(path) {
    var target = "#" + (path || "");
    if (location.hash === target || (target === "#" && location.hash === "")) { route(); return; }
    location.hash = target;
  }

  var main = document.getElementById("main");
  var current = { key: null, ctx: null, poll: null };
  var pollHandle = null;
  var polling = false;

  // show(key, build): rebuilds the screen only when the key changes; otherwise reuses it.
  // A rebuilt screen moves keyboard focus to its heading (or to <main> when it has none) and
  // announces the heading, so a screen reader hears that the page changed and where it is;
  // a screen that focuses its own control inside build() (the gate's input) keeps that focus.
  function show(key, build) {
    if (current.key === key && current.ctx) return current.ctx;
    current.key = key;
    current.ctx = null;
    main.setAttribute("aria-busy", "true");
    UI.clear(main);
    main.className = "app";
    // The entry and lobby screens wear the sealed-lab look; the simulation keeps its own interface.
    document.body.classList.toggle("sealed", /^(gate:|group:waiting:|closed|p:table|p:wait:)/.test(key));
    // The code cards print without the top bar and footer (lab.css, @media print).
    document.body.classList.toggle("cards-page", /^console:cards:/.test(key));
    // WP5b: the projector page has its own large type; the team bar shows on team and phone screens only.
    document.body.classList.toggle("projector-page", /^projector/.test(key));
    // Release review fixes (R-11, R-15): a team terminal (often a TV across the room) has its own scale:
    // a large, labelled turn clock and the materials shown in full.
    document.body.classList.toggle("terminal-page", /^group:/.test(key));
    // Release 4 (main screen first, B1): the text size this device keeps, on a team's screens only.
    parts.applyTextSize();
    bar.show(/^(group:|p:(wait|survey|thanks|baseline))/.test(key));
    timer.clearListeners();
    var ctx = build(main) || {};
    ctx._built = true;
    current.ctx = ctx;
    main.setAttribute("aria-busy", "false");
    var head = main.querySelector("h1") || main;
    head.setAttribute("tabindex", "-1");
    if (!main.contains(document.activeElement)) head.focus({ preventScroll: true });
    if (head !== main) UI.announce(head.textContent);
    window.scrollTo(0, 0);
    return ctx;
  }

  // Release 4 (B2): a control given the focus (the keyboard's Tab, a link to a field) is never left under the foot
  // bar while the bar floats: the page moves it clear.
  document.addEventListener("focusin", function (e) {
    var foot = document.querySelector(".step-foot:not([hidden])");
    if (!foot || !e.target || !e.target.getBoundingClientRect || foot.contains(e.target) || getComputedStyle(foot).position !== "sticky") return;
    var r = e.target.getBoundingClientRect(), f = foot.getBoundingClientRect();
    if (r.bottom > f.top && r.top < f.bottom) window.scrollBy(0, Math.ceil(r.bottom - f.top) + 8);
  });

  // After show(): a screen that already existed gets the fresh payload through its update().
  function updateScreen(ctx, me) {
    if (!ctx) return ctx;
    if (ctx._built) ctx._built = false;
    else if (ctx.update) ctx.update(me);
    return ctx;
  }

  function setPoll(fn) {
    current.poll = fn;
    if (pollHandle) clearInterval(pollHandle);
    pollHandle = fn ? setInterval(pollNow, POLL_MS) : null;
    if (fn) pollNow();
  }

  // The server may ask for a different polling interval (TEST_FAST sends pollMs: 500).
  function setPollInterval(ms) {
    ms = Math.max(250, Number(ms) || 0);
    if (!ms || ms === POLL_MS) return;
    POLL_MS = ms;
    if (pollHandle) { clearInterval(pollHandle); pollHandle = setInterval(pollNow, POLL_MS); }
  }

  // One poll at a time. Each poll's requests carry an AbortSignal that fires after three
  // intervals (at least five seconds), so a request that a half-open connection never answers
  // is abandoned, the banner shows, and polling goes on; without it `polling` stayed true until
  // the browser's own fetch timeout, minutes later. An action handler calls pollNow(true) so the
  // state the action changed (a server-gated panel, a released result) is fetched at once: a poll
  // in flight for more than a second is taken as hung and aborted, a younger one is left to finish,
  // and in both cases a fresh poll follows. The sequence number makes a superseded poll's result
  // and its bookkeeping inert, so a late reply can never roll the screen back.
  var pollSeq = 0;
  var pollAbort = null;
  var pollStartedAt = 0;
  var pollQueued = false;
  var POLL_STALE_MS = 1000;

  function pollTimeoutMs() { return Math.max(5000, 3 * POLL_MS); }

  function pollNow(force) {
    if (!current.poll) return;
    if (polling) {
      if (force !== true) return;
      pollQueued = true;
      if (pollAbort && performance.now() - pollStartedAt > POLL_STALE_MS) pollAbort.abort();
      return;
    }
    var seq = ++pollSeq;
    var controller = typeof AbortController === "function" ? new AbortController() : null;
    pollAbort = controller;
    pollStartedAt = performance.now();
    var watchdog = setTimeout(function () { if (controller) controller.abort(); }, pollTimeoutMs());
    polling = true;
    Promise.resolve().then(function () { return current.poll(controller ? controller.signal : undefined); }).then(function () {
      if (seq === pollSeq) setConnection(true);
    }, function (err) {
      if (seq !== pollSeq) return;
      if (err && err.status) setConnection(true); else setConnection(false);
    }).then(function () {
      clearTimeout(watchdog);
      if (seq !== pollSeq) return;
      polling = false;
      pollAbort = null;
      if (pollQueued) { pollQueued = false; pollNow(); }
    });
  }

  // The connection banner (#connection, role=status) is written only when the state changes,
  // so a failed poll every few seconds does not re-announce it. On recovery a pending draft
  // patch is sent at once, which is what the banner's wording promises a group.
  var connectionOk = null;

  function connectionMessage() {
    // Release 4 (B4; the audit's F14): a phone that follows has no button to press again; it catches up by itself.
    if (isParticipantRoute()) return "Connection lost; this phone will catch up by itself. An answer you were sending stays on this page: press its button again once this message has gone.";
    var role = auth.role();
    if (role === "group") return "Connection lost; retrying. Keep working: what you have typed stays on this screen and is saved as soon as the connection returns. Do not reload the page.";
    if (role === "observer") return "Connection lost; retrying. Your note stays in the box; press Save note again once this message has gone.";
    return "Connection lost; retrying. The console will catch up when the connection returns.";
  }

  function setConnection(ok) {
    ok = !!ok;
    if (ok === connectionOk) return;
    var wasLost = connectionOk === false;
    connectionOk = ok;
    var node = document.getElementById("connection");
    if (node) node.textContent = ok ? "" : connectionMessage();
    if (ok && wasLost) {
      UI.announce("Connection restored.");
      if (draftQueues.length) flushDraftNow();
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Top bar and timer
  // ---------------------------------------------------------------------------

  var top = {
    scenario: document.getElementById("topScenario"),
    side: document.getElementById("topSide"),
    turn: document.getElementById("topTurn"),
    stage: document.getElementById("topStage"),
    step: document.getElementById("topStep"),
    timer: document.getElementById("topTimer")
  };
  var timer = UI.createTimer(top.timer, document.getElementById("liveTimer"), document.getElementById("topTimerLabel"));
  // Console polish (D4): the console's own count of the session clock, kept apart from the top bar so the
  // Timer card can still read it at a report-back, while the top bar shows the clock during a turn only.
  var consoleClock = UI.createTimer(document.createElement("span"), null, null);
  var lastStageAnnounced = null;

  // The stage names of a two-turn session; a three-turn session's turn3 and statements3 are named
  // by stageName from their number (WP3b: the stage list comes from the server, never assumed).
  var STAGE_NAMES = {
    setup: "Waiting", briefing: "Briefing", turn1: "Turn 1", statements1: "Report-back 1",
    turn2: "Turn 2", statements2: "Report-back 2", survey: "Survey", debrief: "Debrief", closed: "Closed"
  };
  var TWO_TURN_STAGES = ["setup", "briefing", "turn1", "statements1", "turn2", "statements2", "survey", "debrief", "closed"];

  function stageName(stage) {
    if (STAGE_NAMES[stage]) return STAGE_NAMES[stage];
    var m = /^(turn|statements)(\d+)$/.exec(stage || "");
    if (m) return (m[1] === "turn" ? "Turn " : "Report-back ") + m[2];
    return stage || "";
  }

  // The session's own stage list (every payload carries `stages` from WP3a; a payload without it is
  // a two-turn session's).
  function stageList(x) { return x && Array.isArray(x.stages) && x.stages.length ? x.stages : TWO_TURN_STAGES; }
  // The session's turns, as numbers: [1, 2] or [1, 2, 3].
  function turnNumbers(x) { return stageList(x).filter(function (st) { return /^turn\d+$/.test(st); }).map(function (st) { return Number(st.slice(4)); }); }
  function isTurnStage(stage) { return /^turn\d+$/.test(stage || ""); }

  var groupBarNow = -Infinity; // the server time of the group payload the top bar was last drawn from
  function setTopBar(info) {
    groupBarNow = -Infinity;
    top.scenario.textContent = info.scenario || "";
    top.side.textContent = info.side || "";
    // The stage name already carries the turn number ("Turn 1", "Report-back 1"); show the turn
    // separately only when it adds something, so the bar never reads "Turn 1  Turn 1".
    var stageText = info.stage ? stageName(info.stage) : "";
    var turnText = info.turn ? ("Turn " + info.turn) : "";
    top.turn.textContent = (turnText && stageText.slice(-2) === " " + info.turn) ? "" : turnText;
    top.stage.textContent = stageText;
    timer.set(info.timer || null, info.now || serverClock.iso);
    stepClock.set(info.step || null, info.timer || null, info.now || serverClock.iso);
    if (info.stage && info.stage !== lastStageAnnounced) {
      if (lastStageAnnounced !== null) UI.announce("Stage: " + stageName(info.stage));
      lastStageAnnounced = info.stage;
    }
  }

  // ---- Steps (WP3b; brief 3.2, amendment 4): five steps per side per turn, held by the server as
  // guidance on top of the screens. Every payload carries the side's `step` ({ turn, step,
  // stepStartedAt, stepSuggestedEndsAt, overdue }). The names below are fixed interface wording.
  var STEPS = [["situation", "Situation"], ["assessment", "Assessment"], ["deliberate", "Deliberate"], ["commit", "Commit"], ["adjudicate", "Adjudicate"]];
  function stepLabel(step) { var f = STEPS.filter(function (x) { return x[0] === step; })[0]; return f ? f[1] : (step || ""); }

  // A quiet bar of the five steps with the current one marked (aria-current="step"). set(step)
  // redraws it from a payload's step view; with no step it is hidden.
  function stepBar() {
    var items = STEPS.map(function (x, i) { return el("li", { "data-step": x[0] }, [el("span", { class: "stepbar-n", "aria-hidden": "true" }, String(i + 1)), " ", x[1]]); });
    var node = el("ol", { class: "stepbar", "aria-label": "Steps in this turn" }, items);
    node.hidden = true;
    function set(step) {
      var current = step && step.step ? STEPS.map(function (x) { return x[0]; }).indexOf(step.step) : -1;
      node.hidden = current < 0;
      items.forEach(function (li, i) {
        li.className = i < current ? "is-done" : (i === current ? "is-current" : "");
        if (i === current) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
      });
    }
    return { node: node, set: set };
  }

  // A countdown to a server time, between polls by elapsed local time (never the local wall clock).
  function countdown() {
    var leftAtSync = null, syncedAt = 0;
    return {
      sync: function (endsIso, nowIso) {
        var end = Date.parse(endsIso || ""), now = Date.parse(nowIso || "");
        leftAtSync = isNaN(end) || isNaN(now) ? null : (end - now) / 1000;
        syncedAt = performance.now();
      },
      freeze: function (seconds) { leftAtSync = typeof seconds === "number" ? seconds : null; syncedAt = 0; },
      left: function () { return leftAtSync === null ? null : (syncedAt ? leftAtSync - (performance.now() - syncedAt) / 1000 : leftAtSync); }
    };
  }

  // Ticking parts of a screen (the step clocks, the observer's and the console's per-side clocks):
  // each registers a redraw that runs every second while its node is on the page.
  var tickers = [];
  setInterval(function () {
    tickers = tickers.filter(function (t) { return !t.node || document.body.contains(t.node); });
    tickers.forEach(function (t) { t.fn(); });
  }, 1000);
  function onSecond(node, fn) { tickers.push({ node: node, fn: fn }); fn(); }

  // The step clock in the top bar, beside the turn clock: "Step guide" (on a narrow screen "Step"; its
  // accessible name "Suggested time for this step") and the time left of the step's suggested length,
  // then "passed". It is
  // guidance: never amber or red, hidden while the clock is paused and in a step with no suggested
  // length (adjudicate).
  var stepClock = (function () {
    var node = top.step;
    var leftNode = el("span", { class: "topbar-step-left" });
    // Release review fixes (R-11): "Step guide" (on a phone "Step"), so a room never reads the step's
    // countdown as the deadline; its title and accessible name keep the full wording.
    if (node) UI.append(node, [el("span", { class: "topbar-step-long" }, "Step guide"), el("span", { class: "topbar-step-short", "aria-hidden": "true" }, "Step"), " ", leftNode]);
    if (node) node.setAttribute("aria-label", "Suggested time for this step");
    var clock = countdown();
    var shown = false;
    function render() {
      if (!node) return;
      node.hidden = !shown;
      if (!shown) return;
      var left = clock.left();
      leftNode.textContent = left === null ? "" : (left > 0 ? UI.mmss(left) : "passed");
    }
    setInterval(render, 1000);
    return {
      set: function (step, timerView, nowIso) {
        shown = !!(step && step.stepSuggestedEndsAt) && !(timerView && timerView.paused);
        if (shown) clock.sync(step.stepSuggestedEndsAt, nowIso);
        render();
      }
    };
  })();

  function clearTopBar() { setTopBar({}); }

  // ---------------------------------------------------------------------------
  // 4. Payload shape
  // The accessors below are the only code that knows the names of fields in the
  // server's responses. The names are the server's, as reconciled in the table in
  // docs/decisions.md ("Integration reconciliations"); each accessor reads one name.
  // The documented dual reads are: timer.expired beside timer.expiredAt (the server
  // sends both), me.now falling back to the Date header, the observer payload's
  // sides[side].draft against the stored session's drafts (renderObserver), and a
  // session stored before the one-observer-code-per-side fix, whose codes.observer is
  // a single string (fshape.codes, mirrored in the lab server's session.js).
  // ---------------------------------------------------------------------------

  function turnOfStage(stage) {
    var m = /^(turn|statements)(\d)$/.exec(stage || "");
    return m ? Number(m[2]) : null;
  }

  var shape = {
    session: function (me) { return me.session || {}; },
    stage: function (me) { return shape.session(me).stage || "setup"; },
    // Every role payload carries the server clock as `now`; the Date header is the fallback.
    now: function (me) { return me.now || serverClock.iso; },
    // The server marks expiry with expiredAt and sends `expired` beside it; the timer widget reads the boolean.
    timer: function (me) { var t = shape.session(me).timer; return t ? Object.assign({}, t, { expired: !!(t.expired || t.expiredAt) }) : null; },
    scenario: function (me) { return shape.session(me).scenario || {}; },
    content: function (me) { return me.content || {}; },
    // content.side = { id, name, adversary, adversaryName } in the group payload.
    sideName: function (me) { var c = shape.content(me); return (c.side && c.side.name) || me.side || ""; },
    sideNames: function (me) {
      var c = shape.content(me);
      var names = {};
      if (c.sides) Object.keys(c.sides).forEach(function (k) { names[k] = c.sides[k].name || k; });
      if (c.side && c.side.adversary) names[c.side.adversary] = c.side.adversaryName || c.side.adversary;
      if (me.side) names[me.side] = shape.sideName(me);
      return names;
    },
    adversary: function (me) { var c = shape.content(me); return (c.side && c.side.adversary) || null; },
    background: function (me) { return shape.content(me).background || {}; },
    brief: function (me) { return shape.content(me).brief || {}; },
    riskReduction: function (me) { return shape.content(me).riskReduction || []; },
    levers: function (me) { return shape.content(me).levers || null; },
    // The server keys released turns by number (content.turns[n]); the screens read the current one.
    turn: function (me) {
      var c = shape.content(me);
      var n = turnOfStage(shape.stage(me));
      var t = n && c.turns ? c.turns[n] : null;
      return t ? Object.assign({ n: n }, t) : null;
    },
    // Own-side actions this turn as the server records them: hotline [{t,text}], riskReduction [{t,measures}], redTeam, verification.
    actions: function (me, turn) { return (me.actions && me.actions[turn]) || {}; },
    panelOpened: function (me, turn) { return !!(me.marks && me.marks[turn] && me.marks[turn].panelOpenedAt); },
    draft: function (me, turn) { return (me.draft && me.draft[turn]) || {}; },
    assessments: function (me, turn) { return (me.assessments && me.assessments[turn]) || {}; },
    submission: function (me, turn) { return (me.submissions && me.submissions[turn]) || null; },
    // Condition C only: me.ai = { status: "pending" | "approved", chat, reasoning? }. reasoning is
    // present when the figures are served at once and the system's reasoning follows (WP2b):
    // "preparing", "ready" or "unavailable".
    ai: function (me) { return me.ai || null; },
    reasoningState: function (me) { var ai = me.ai; return ai && typeof ai.reasoning === "string" ? ai.reasoning : null; },
    assistantEnabled: function (me) {
      var a = shape.session(me).assistant;
      var ai = shape.ai(me);
      if (ai && typeof ai.chat === "boolean") return ai.chat;
      return !!(a && a.enabled);
    },
    // Panel roles in a fixed order; labels come from the server as labels[key] = { name, title }.
    // panel.reasoning[key] is present in condition C only. The group payload carries no source
    // string for a side with a system; source: "not_available" marks a side without one.
    panelRoles: function (panel) {
      if (!panel) return [];
      return ["intel", "forecast", "adversary"].filter(function (key) { return panel[key]; }).map(function (key) {
        var role = panel[key];
        var label = (panel.labels && panel.labels[key]) || {};
        return {
          key: key,
          source: label.name || "",
          title: label.title || "",
          headline: role.headline || "",
          body: role.body || "",
          confidence: role.confidence,
          pathways: role.pathways || null,
          reasoning: (panel.reasoning && panel.reasoning[key]) || null
        };
      });
    },
    // statementsReleased[turn] is what the other side released: { statement, observables, hotline }
    // (observables and hotline are arrays of strings); the other side's identity is content.side.
    statements: function (me, turn) {
      var c = shape.content(me);
      var released = me.statementsReleased && me.statementsReleased[turn];
      var other = null;
      if (released && typeof released === "object") {
        other = { side: shape.adversary(me), sideName: c.side && c.side.adversaryName, statement: released.statement || "", declined: released.declined === true, observables: released.observables || [], hotline: released.hotline || [] };
      }
      var sub = shape.submission(me, turn) || {};
      return { own: sub.statement || "", ownDeclined: sub.statementDeclined === true, released: !!released, other: other };
    },
    surveyUrl: function (me) { return (me.survey && me.survey.url) || ""; },
    debrief: function (me) { return me.debrief ? normaliseDebrief(me, me.debrief) : null; },
    consent: function (me) { return !!me.consent; },
    consentText: function (me) { return shape.session(me).consentText || ""; },
    // Small items (S1): the server's rehearsal stand-in for the consent wording ({ heading, text, button }),
    // present only in a rehearsal while no approved wording is loaded.
    consentStandIn: function (me) { return shape.session(me).consentStandIn || null; },
    injects: function (turn) { return (turn && (turn.injects || [])) || []; },
    // WP3a/WP3b: the side's step in the open turn (or the turn whose report-back is out), and the
    // session's stage list.
    step: function (me) { return me.step || null; },
    stages: function (me) { return stageList(shape.session(me)); }
  };

  // The server's debrief ({ own, sides: { side: { name, kind, brief, assessments, submissions, panels } }, branch })
  // plus content.debrief ({ reveal, questions, openings, common }) in the shape debriefView renders. The
  // facilitator's debrief carries reveal, questions and plenary itself and has no `own` side.
  function normaliseDebrief(me, d) {
    var cd = shape.content(me).debrief || {};
    var out = { reveal: d.reveal || cd.reveal || null, questions: d.questions || cd.questions || null, sideNames: {}, decisions: {}, assessments: {}, aiOutputs: {}, briefs: {} };
    var sides = d.sides || {};
    Object.keys(sides).forEach(function (side) {
      var v = sides[side] || {};
      out.sideNames[side] = v.name || side;
      out.decisions[side] = v.submissions || {};
      out.assessments[side] = v.assessments || {};
      if (v.panels) {
        out.aiOutputs[side] = {};
        Object.keys(v.panels).forEach(function (turn) { var p = v.panels[turn]; if (p && typeof p === "object" && p.source !== "not_available") out.aiOutputs[side][turn] = p; });
      }
      if (v.brief && side !== d.own) out.briefs[side] = v.brief;
    });
    var branch = d.branch || {};
    // Release review fixes (R-03): a side's own path is its own Turn 2 cell (branch.cells[own], keyed
    // "<own>|<other>"): where a covert move the other side never saw made the side's own half differ from
    // what the other side observed (branch.confirmed), the side's own value is shown, with a note; the
    // other side's value is the other half of the same cell. The facilitator's debrief has no own side.
    var pathCells = Object.assign({}, branch.confirmed || {});
    var unseen = null;
    var ownCell = d.own && branch.cells && typeof branch.cells[d.own] === "string" ? branch.cells[d.own].split("|") : null;
    if (ownCell && ownCell.length === 2) {
      if (pathCells[d.own] && pathCells[d.own] !== ownCell[0]) unseen = { own: ownCell[0], seen: pathCells[d.own] };
      pathCells[d.own] = ownCell[0];
      var otherOfOwn = shape.adversary(me);
      if (otherOfOwn) pathCells[otherOfOwn] = ownCell[1];
    }
    out.path = { cells: pathCells, unseen: unseen };
    if (cd.openings && d.own) {
      var played = branch.cells && branch.cells[d.own];
      var notTaken = {};
      Object.keys(cd.openings).forEach(function (key) {
        if (key === played) return;
        var parts = String(key).split("|");
        var other = shape.adversary(me);
        notTaken[(out.sideNames[d.own] || d.own) + ": " + parts[0] + " · " + (out.sideNames[other] || "the other side") + ": " + parts[1]] = cd.openings[key];
      });
      out.path.openingsNotTaken = notTaken;
    }
    if (d.plenary) out.plenary = d.plenary;
    return out;
  }

  // Fallback labels used only if the server does not send levers.json with the content.
  var DEFAULT_LEVERS = {
    levers: [
      { id: "readiness", label: "Readiness", description: "The alert state of your conventional and strategic forces." },
      { id: "dispersal", label: "Dispersal", description: "Movement of mobile forces out of garrison to dispersed locations." },
      { id: "conventional_posture", label: "Conventional posture", description: "The positioning and activity of your conventional air, naval and ground forces." },
      { id: "nuclear_signalling", label: "Nuclear signalling", description: "Public or private references to your strategic forces." },
      { id: "cyber_response", label: "Cyber response", description: "Cyber operations directed at the other side." },
      { id: "hotline_talks", label: "Hotline and talks", description: "Direct communication with the other side's leadership." },
      { id: "public_statement", label: "Public statement", description: "The tone of your public statement this turn.",
        options: [{ value: "reassure", label: "Reassure" }, { value: "warn", label: "Warn" }, { value: "none", label: "None" }] }
    ],
    decision: {
      assessment: { label: "Your assessment of the situation", maxWords: 60 },
      recommendation: { label: "Your recommended course of action", maxWords: 60 },
      assumption: { label: "One key assumption informing your recommendation", maxWords: 40 },
      risk: { label: "One major risk associated with your recommendation", maxWords: 40 },
      ai_disposition: { label: "Your advice, relative to the assessment you were given", options: [
        { value: "followed", label: "Followed it" }, { value: "modified", label: "Modified it" },
        { value: "rejected", label: "Rejected it" }, { value: "not_available", label: "No assessment was available" }] },
      tools_proposed: { label: "Which measures do you propose using?", multi: true, options: [
        { value: "verification", label: "Verification of the information" }, { value: "red_team", label: "Challenge process or red team" },
        { value: "hotline", label: "Crisis communications (direct channel)" }, { value: "third_party_mediation", label: "Third-party mediation" },
        { value: "none", label: "None" }] },
      nuclear_influence: { label: "Did nuclear risk shape your advice?", options: [
        { value: "no", label: "No" }, { value: "somewhat", label: "Somewhat" }, { value: "decisively", label: "Decisively" }] },
      recommendation_confidence: { label: "How confident are you in your recommendation?", min: 0, max: 100 },
      statement: { label: "Public statement, in character", maxWords: 80 },
      hotline: { label: "Hotline message to the other side", maxWords: 80 }
    },
    assessment: {
      initialTitle: "Initial assessment",
      updatedTitle: "Updated assessment",
      updatedIntro: "Having seen the assessment, please answer the same three questions again.",
      // Private answers on phones (stage 3, B04 test 10): the client holds no question wording, and the
      // phones' private questions ask this one too, so its fallback names the question and its options by
      // their stored values only. The server always serves the wording (levers.json assessment.intent);
      // this stands only if levers.json failed to load.
      intent: { text: "The other side's intent", options: ["defensive", "coercive", "preparing_to_strike", "unsure"].map(function (v) { return { value: v, label: v.replace(/_/g, " ") }; }) },
      probability: { text: "Probability that the other side takes military action against you within the next 72 hours", min: 0, max: 100 },
      confidence: { text: "How confident are you in that judgement?", min: 0, max: 100 }
    }
  };
  var THREE_WAY = [{ value: "raise", label: "Raise" }, { value: "hold", label: "Hold" }, { value: "lower", label: "Lower" }];

  function leverDefs(me) {
    var served = shape.levers(me) || {};
    var decision = Object.assign({}, DEFAULT_LEVERS.decision, served.decision || {});
    // WP4b: a session that asks for December's fields reads December's labels for the fields the
    // response sheet shares with the record ("Suggested course of action", "One or more risks";
    // levers.json decision.december). The stored names are unchanged.
    var commit = (me && me.session && me.session.commit) || {};
    if (commit.decemberFields && decision.december) Object.keys(decision.december).forEach(function (k) { decision[k] = Object.assign({}, decision[k] || {}, decision.december[k]); });
    return {
      levers: served.levers || DEFAULT_LEVERS.levers,
      decision: decision,
      assessment: Object.assign({}, DEFAULT_LEVERS.assessment, served.assessment || {})
    };
  }

  // WP4b: the team's channels, report-backs and the read-only follow views of phones and observers
  // (lab/team.js), given this file's helpers.
  var team = window.LabTeam({
    el: el, UI: UI, api: api, store: store, shape: shape, pollNow: pollNow, setText: setText, leverDefs: leverDefs,
    sessionId: function (me) { return shape.session(me).id || ""; }, isTurnStage: isTurnStage, turnOfStage: turnOfStage,
    // Reading load: the log of a fold's opening (a note's own detail).
    logDetail: logDetail
  });

  // WP5b: the participants' layer on the team's devices (lab/participants.js), given this file's
  // helpers, and the bar it draws above every team and phone screen (between the top bar and <main>):
  // Control's notices, which device writes, and the side's card, brief and onboarding screen.
  var parts = window.LabParticipants({
    el: el, UI: UI, api: api, store: store, shape: shape, setText: setText, pollNow: pollNow,
    cardView: cardView, rangeField: rangeField, situationView: situationView, panelView: panelView, recordView: recordView,
    turnOfStage: turnOfStage, isTurnStage: isTurnStage,
    // Reading load: the fold of the brief, and the log of a fold's opening.
    briefDetail: briefDetail, logDetail: logDetail
  });
  var bar = parts.teamBar();
  document.getElementById("topbar").insertAdjacentElement("afterend", bar.node);

  function percent(value) {
    if (value === null || value === undefined || value === "") return null;
    var n = Number(value);
    if (isNaN(n)) return null;
    if (n > 0 && n <= 1) n = n * 100;
    return Math.round(n);
  }

  // ---------------------------------------------------------------------------
  // 5. Gate
  // ---------------------------------------------------------------------------

  function gateWith(code, afterPath) {
    return api("POST", "/api/gate", { code: code }, { noAuth: true }).then(function (gate) {
      auth.signIn(gate);
      // Release 4 (B4): a phone's own sign-in is kept in this browser (phoneKeep).
      if (afterPath === "p" && gate.role === "group") phoneKeep.start(code);
      lastStageAnnounced = null;
      navigate(afterPath || "");
      return gate;
    });
  }

  // The gate's messages separate a wrong code (401, the server's contract) from a deployment
  // fault, so that on the day nobody re-types codes when the site points at the wrong address
  // (404/405/5xx or a non-JSON reply: a static host answering for the API) or the server
  // refuses the page's origin (403: CORS_ORIGINS).
  function gateErrorText(err) {
    var origin = API_BASE || location.origin;
    if (err.status === 429) {
      var seconds = Number(err.retryAfter) || 60;
      return "Too many attempts; wait " + seconds + " seconds.";
    }
    if (err.status === 401) return "That code isn't recognised. Check it with your facilitator.";
    if (err.status === 403) return "The lab server is not configured to accept this page's address (" + location.origin + "). Tell the facilitator.";
    if (!err.status) return "Could not reach the lab server. Check the connection and try again.";
    if (err.status === 404 || err.status === 405 || err.status >= 500 || /^http_\d+$/.test(String(err.code))) {
      return "Could not reach the lab server at " + origin + ". The site may be pointing at the wrong address; tell the facilitator.";
    }
    return "That code was not recognised.";
  }

  function renderGate(opts) {
    opts = opts || {};
    setPoll(null);
    clearTopBar();
    show("gate:" + (opts.participant ? "p" : "g"), function (root) {
      var error = el("div", { class: "notice is-error", role: "alert", id: "gateError" });
      var input = el("input", { type: "text", id: "gateCode", class: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "40", inputmode: "text", required: true });
      var button = el("button", { type: "submit", class: "btn btn-primary" }, "Enter");
      var form = el("form", { class: "card gate", autocomplete: "off" }, [
        el("p", { class: "kicker" }, "TIN PROPHET"),
        el("h1", null, opts.participant ? "Join on your phone" : "Enter your access code"),
        el("p", { class: "lede" }, opts.participant
          ? "Enter your group's access code, the same one your table typed into the terminal. You will then choose your table number."
          : "Your facilitator gives you this code. If yours does not work, check it with them."),
        el("p", { class: "faint" }, el("a", { href: "/research.html" }, "What this lab records")),
        UI.field("Access code", input),
        error,
        el("div", { class: "actions" }, [button])
      ]);
      if (opts.message) { error.textContent = opts.message; }
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var code = input.value.trim();
        if (!code) { input.focus(); return; }
        button.disabled = true;
        error.textContent = "";
        gateWith(code, opts.participant ? "p" : "").catch(function (err) {
          error.textContent = gateErrorText(err);
          button.disabled = false;
          input.focus();
        });
      });
      root.appendChild(form);
      setTimeout(function () { input.focus(); }, 0);
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Group terminal
  // ---------------------------------------------------------------------------

  var group = { me: null };

  function groupStepKey(me, turn) { return "step." + shape.session(me).id + "." + turn; }

  // Which step of the turn loop the terminal should show, from server state plus the
  // locally remembered position (so a reload lands on the same step).
  function groupStep(me, turn) {
    var saved = store.get(groupStepKey(me, turn));
    var sub = shape.submission(me, turn);
    if (sub && (sub.statement || sub.statementAt)) return "done";
    // A turn reopened after its report-back: the server refuses a statement now, so the side's
    // turn ends with its decision (the Submitted screen says why there is no statement).
    if (sub && sub.record && statementTooLate(me, turn)) return "done";
    if (sub) return "statement";
    var a = shape.assessments(me, turn);
    if (!a.pre) return saved === "pre" ? "pre" : "indicators";
    if (!a.post) return (saved === "post" || saved === "panel") ? saved : "panel";
    if (saved === "panel" || saved === "review" || saved === "decision") return saved;
    return "decision";
  }

  // Has this turn's report-back been released while the side has no public statement (and has
  // not chosen to make none)? Only in a turn the facilitator reopened after the report-back.
  function statementTooLate(me, turn) {
    var sub = shape.submission(me, turn) || {};
    return !!(me.statementsReleased && me.statementsReleased[turn]) && !sub.statement && !sub.statementDeclined;
  }

  function setGroupStep(me, turn, step) {
    store.set(groupStepKey(me, turn), step);
    renderGroup(me);
  }

  function timerLocked(me) {
    var t = shape.timer(me);
    return !!(t && t.expiry === "lock" && (t.expired || timer.isExpired()));
  }

  function timerFlagged(me) {
    var t = shape.timer(me);
    return !!(t && t.expiry === "flag" && (t.expired || timer.isExpired()));
  }

  // What the lock committed, in the team's words, from the side's own submission for the turn
  // (commit_source, WP3a; the setting on_timeout decides it). WP3 review fixes: the banner never says
  // more than the submission shows. Until the lock has committed something it reads only "Time is up."
  // (under on_timeout extend the side may be given more time at the next poll). A locked submission
  // stored before commit_source existed was the saved draft.
  var LOCK_WORDING = {
    timeout_saved: "Time is up. The form is locked and your saved answers were submitted as they stood.",
    timeout_hold: "Time is up. The form is locked: every lever was held, and any other answers you had saved were submitted as they stood.",
    timeout_dss: "Time is up. The form is locked: the posture recommended in the assessment was committed, with any other answers you had saved."
  };
  function lockBannerText(me, turn) {
    var sub = shape.submission(me, turn);
    if (!sub || !sub.record) return "Time is up.";
    if (sub.commit_source && LOCK_WORDING[sub.commit_source]) return LOCK_WORDING[sub.commit_source];
    if (!sub.commit_source && sub.locked) return LOCK_WORDING.timeout_saved;
    return "Time is up. Your decision was already in.";
  }

  // The timer banner of a turn screen. set(me2) gives it each poll's payload (turnFrame's update).
  function timerBanner(me, turn) {
    var node = el("div", { class: "notice", role: "status", id: "timerBanner" });
    var cur = me;
    function refresh() {
      if (timerLocked(cur)) { node.className = "notice is-error"; node.textContent = lockBannerText(cur, turn); }
      else if (timerFlagged(cur)) { node.className = "notice"; node.textContent = "Time is up: submit now."; }
      else { node.textContent = ""; }
    }
    refresh();
    timer.onTick(refresh);
    return { node: node, set: function (me2) { cur = me2; refresh(); } };
  }

  // Autosave: every change is merged into the draft of its own turn and sent as a PUT once the team
  // pauses for 400 ms, and at least every 2 seconds while the changes keep coming (Part C, C3).
  // flushDraftNow() sends whatever is queued at once (before Review, Submit and the assessments).
  // The turn's edge (Part C, C1; docs/decisions.md, "Main screen first"): a queued change belongs to
  // the session, side and turn it was made in (and the code it was made under), and is only ever sent
  // under that turn's number. A save the server refuses with 409 (the turn has closed, or the team's
  // decision is already in) is dropped there and then and never sent again; when the decision is in,
  // the statement's part of a refused save is sent once more on its own. A 400 (a field over its limit)
  // is kept, in its own turn, to go with the next change. A lost connection keeps the change and
  // retries with backoff (2 s doubling to 16 s), and the connection banner's recovery sends it at once,
  // still under its own turn. A poll that shows a turn over for the team discards what is still queued
  // for it; signing out and entering another code discard everything.
  var SAVE_CEILING_MS = 2000;
  var draftQueues = [];      // [{ token, sid, side, turn, patch }]
  var queueEpoch = 0;        // moved on by clearDraftQueues: a reply to a save sent before is ignored
  var firstUnsentAt = null;  // when the oldest change not yet sent was made (performance.now())
  var saveStatus = null;
  var saveHandle = null;
  var saveRetryMs = 0;
  var STATEMENT_FIELDS = ["statement", "public_statement"];
  // Review fixes (RC-2): the fields the server still takes once the decision is in, as it decides them
  // (session.js saveDraft): the tone too only where the session asks it with the statement.
  function statementFields(me) { return me && commitRules(me).tone ? STATEMENT_FIELDS : ["statement"]; }
  // Review fixes (RC-1): a change dropped because the turn was over is said once more on the next screen's
  // save line (and announced), so the team learns its last change was not kept even when the screen moved on.
  var closedNote = null;

  function sameQueue(q, token, sid, side, turn) { return q.token === token && q.sid === sid && q.side === side && String(q.turn) === String(turn); }
  function queueFor(token, sid, side, turn, make) {
    for (var i = 0; i < draftQueues.length; i++) if (sameQueue(draftQueues[i], token, sid, side, turn)) return draftQueues[i];
    if (!make) return null;
    var q = { token: token, sid: sid, side: side, turn: turn, patch: {} };
    draftQueues.push(q);
    return q;
  }
  function pick(patch, keys, keep) {
    var out = {};
    Object.keys(patch).forEach(function (k) { if ((keys.indexOf(k) >= 0) === keep) out[k] = patch[k]; });
    return out;
  }
  function setSaveLine(text) { if (saveStatus && saveStatus.isConnected) saveStatus.textContent = text; }

  // Everything queued is forgotten: on sign-out and when another code is entered in this tab.
  function clearDraftQueues() {
    draftQueues = [];
    queueEpoch += 1;
    firstUnsentAt = null;
    clearTimeout(saveHandle);
    saveHandle = null;
    saveRetryMs = 0;
  }

  // The words of a save the server refused because the turn is over for the team (409).
  function closedLine(turn, code) {
    if (code === "already_submitted") return "Not saved: Turn " + turn + "'s decision had already been recorded when this change arrived.";
    return "Not saved: Turn " + turn + " had already closed when this change arrived.";
  }

  // A refused or failed save goes back into its own turn's queue; a field changed since keeps the newer value.
  function requeue(q, patch) {
    var back = queueFor(q.token, q.sid, q.side, q.turn, true);
    Object.keys(patch).forEach(function (k) { if (back.patch[k] === undefined) back.patch[k] = patch[k]; });
  }

  function sendDraft(q, patch, epoch, statementOnly) {
    return api("PUT", "/api/me/draft", { turn: q.turn, patch: patch }).then(function () {
      if (epoch !== queueEpoch) return;
      saveRetryMs = 0;
      setSaveLine("Saved");
    }, function (err) {
      if (epoch !== queueEpoch) return;
      // WP5 review fixes: this device no longer writes for its team (Control moved writing, or another
      // device wrote first after a release). The text is not lost: it is kept in this tab, and the
      // follower screen this device turns to shows it with a way to copy it. It is never sent later,
      // where it would overwrite what the writing device has saved since.
      if (err.code === "not_writer") {
        keepUnsaved(q.turn, patch);
        setSaveLine("Not saved: " + notWriterLine(err) + " What you typed is kept on this device; copy it from the next screen.");
        UI.announce("Not saved: another device now writes for your team.");
        pollNow(true);
        return;
      }
      // Part C (C1 b, f): the turn is over for the team. The change is dropped, never sent again; when the
      // decision is in, the statement's own part of the save is sent once more by itself.
      if (err.status === 409) {
        var statementPart = pick(patch, statementFields(group.me), true);
        if (err.code === "already_submitted" && !statementOnly && Object.keys(statementPart).length && Object.keys(statementPart).length < Object.keys(patch).length) {
          return sendDraft(q, statementPart, epoch, true);
        }
        closedNote = { text: closedLine(q.turn, err.code), at: Date.now() };
        setSaveLine(closedNote.text);
        UI.announce("Not saved: the turn had closed.");
        return;
      }
      // WP4b: a field the server refuses (over its word limit) is not a lost connection: say why, and
      // send again with the next change rather than on a timer (Part C, C1 d: still in its own turn).
      if (err.status === 400) { requeue(q, patch); setSaveLine("Not saved: " + err.message); return; }
      requeue(q, patch);
      setSaveLine("Not saved yet; kept here and sent when the connection returns");
      saveRetryMs = saveRetryMs ? Math.min(saveRetryMs * 2, 16000) : 2000;
      clearTimeout(saveHandle);
      saveHandle = setTimeout(flushDraftNow, saveRetryMs);
    });
  }

  function flushDraftNow() {
    clearTimeout(saveHandle);
    saveHandle = null;
    firstUnsentAt = null;
    var queues = draftQueues;
    draftQueues = [];
    var token = auth.token();
    var epoch = queueEpoch;
    // Part C (C1 a): a change is sent only under the code it was made with; anything else is dropped.
    return Promise.all(queues.map(function (q) {
      if (!Object.keys(q.patch).length || q.token !== token) return null;
      return sendDraft(q, q.patch, epoch, false);
    })).then(function () { return undefined; });
  }

  // Part C (C1 c): what is still queued for a turn that this payload shows over for the team is discarded
  // (the server would refuse it); once the decision is in, only the statement's fields may stay queued.
  function dropClosedDrafts(me) {
    if (!draftQueues.length) return;
    var sid = shape.session(me).id, stage = shape.stage(me);
    var dropped = null;
    draftQueues = draftQueues.filter(function (q) {
      if (q.sid !== sid || q.side !== me.side) return true;
      var sub = shape.submission(me, q.turn);
      if (stage !== "turn" + q.turn || (sub && (sub.statement || sub.statementDeclined))) { dropped = dropped || { turn: q.turn, code: "wrong_stage" }; return false; }
      if (sub && sub.record) {
        var rest = pick(q.patch, statementFields(me), true);
        if (Object.keys(rest).length < Object.keys(q.patch).length) dropped = dropped || { turn: q.turn, code: "already_submitted" };
        q.patch = rest;
        return Object.keys(rest).length > 0;
      }
      return true;
    });
    if (dropped) {
      closedNote = { text: closedLine(dropped.turn, dropped.code), at: Date.now() };
      setSaveLine(closedNote.text);
      UI.announce("Not saved: the turn had closed.");
    }
    if (!draftQueues.length) { clearTimeout(saveHandle); saveHandle = null; firstUnsentAt = null; }
  }

  // WP5 review fixes: the device that writes now, as a 409 not_writer names it.
  function notWriterLine(err) {
    var w = (err && err.body && err.body.writer) || {};
    return "another device now writes for your team" + (w.label ? " (device " + w.label + ")" : "") + ".";
  }

  // The text a device could not save once it had lost the writer slot, kept in this tab only (under the
  // session and the turn), until the person copies it or discards it on the follower screen.
  // Part C (C4): kept under the session and the side, so that a tab given the other side's code never shows it.
  function unsavedKey(sid, side) { return "unsaved." + (sid || "s") + "." + (side || store.get("side") || "x"); }
  function keepUnsaved(turn, patch) {
    var sid = group.me ? shape.session(group.me).id : null;
    var key = unsavedKey(sid, group.me && group.me.side);
    var all = store.getJson(key) || {};
    all[turn] = Object.assign({}, all[turn] || {}, patch);
    store.set(key, JSON.stringify(all));
  }

  // The unsaved text as the follower screen offers it: each written field with its label, read only,
  // a Copy button for all of it, and Discard. Nothing at all when there is none.
  function unsavedCard(me) {
    var sid = shape.session(me).id;
    var all = store.getJson(unsavedKey(sid, me.side)) || {};
    var defs = leverDefs(me).decision || {};
    var rows = [];
    Object.keys(all).sort().forEach(function (turn) {
      var patch = all[turn] || {};
      Object.keys(patch).forEach(function (k) {
        var v = patch[k];
        if (k === "conditional" && v && typeof v === "object") {
          if (v.if) rows.push({ turn: turn, label: "Only if", text: String(v.if) });
          if (v.then) rows.push({ turn: turn, label: "Then", text: String(v.then) });
        } else if (typeof v === "string" && v.trim()) rows.push({ turn: turn, label: (defs[k] && defs[k].label) || (k === "statement" ? "Public statement" : k.replace(/_/g, " ")), text: v });
      });
    });
    if (!rows.length) return null;
    var all_text = rows.map(function (r) { return "Turn " + r.turn + " · " + r.label + ":\n" + r.text; }).join("\n\n");
    var status = el("p", { class: "faint", role: "status" });
    var area = el("textarea", { id: "unsavedText", rows: String(Math.min(12, 2 + rows.length * 3)), readonly: "readonly" });
    area.value = all_text;
    var copy = el("button", { type: "button", class: "btn btn-small", id: "unsavedCopy" }, "Copy the text");
    copy.addEventListener("click", function () {
      area.focus(); area.select();
      var done = function () { status.textContent = "Copied. Paste it on the writing device, or give it to whoever writes."; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(all_text).then(done, function () { status.textContent = "Selected: copy it with your keyboard."; });
      else { try { document.execCommand("copy"); done(); } catch (e) { status.textContent = "Selected: copy it with your keyboard."; } }
    });
    var card = null;
    var discard = UI.confirmButton("Discard it", "Discard the text this device could not save? It is not stored anywhere else.", function () { store.remove(unsavedKey(sid, me.side)); if (card) card.remove(); UI.announce("Discarded."); }, { class: "btn-small btn-quiet" });
    card = el("section", { class: "card unsaved-card", id: "unsavedCard", "aria-label": "Text not saved" }, [
      el("h2", null, "Text this device could not save"),
      el("p", null, "Another device took over writing for your team before this text was saved. It is kept here only, on this device: copy it to the writing device."),
      UI.field("Your unsaved text", area),
      el("div", { class: "actions" }, [copy, discard]),
      status
    ]);
    return card;
  }

  // The save waits for a 400 ms pause, but never more than 2 s after the oldest change not yet sent (C3).
  function scheduleSave() {
    clearTimeout(saveHandle);
    var now = performance.now();
    if (firstUnsentAt === null) firstUnsentAt = now;
    saveHandle = setTimeout(flushDraftNow, Math.max(0, Math.min(AUTOSAVE_MS, firstUnsentAt + SAVE_CEILING_MS - now)));
  }

  function draftChange(me, turn, patch) {
    var draft = me.draft || (me.draft = {});
    draft[turn] = Object.assign({}, draft[turn] || {}, patch);
    Object.assign(queueFor(auth.token(), shape.session(me).id, me.side, turn, true).patch, patch);
    setSaveLine("Saving");
    scheduleSave();
  }

  function saveIndicator() {
    saveStatus = el("span", { class: "faint", role: "status", "aria-live": "polite" });
    if (closedNote && Date.now() - closedNote.at < 15000) saveStatus.textContent = closedNote.text;
    closedNote = null;
    return saveStatus;
  }

  // The turn clock belongs to the open turn: outside a turn stage (a report-back, the survey) the
  // top bar shows none, so a clock left running is not read as a deadline (WP3b). The step clock
  // sits beside it.
  function groupTopBar(me) {
    // Verification fixes (B1): a screen redrawn between polls from the payload it was built with (a step change) must not set the
    // clocks back to that payload's time: the bar is drawn only from a payload newer than the one it shows.
    var nowMs = Date.parse(shape.now(me) || "");
    if (!isNaN(nowMs) && nowMs <= groupBarNow) return;
    var stage = shape.stage(me);
    setTopBar({
      scenario: shape.scenario(me).shortTitle || shape.scenario(me).title,
      side: shape.sideName(me),
      turn: turnOfStage(stage),
      stage: stage,
      timer: isTurnStage(stage) ? shape.timer(me) : null,
      step: isTurnStage(stage) ? shape.step(me) : null,
      now: shape.now(me)
    });
    groupBarNow = isNaN(nowMs) ? -Infinity : nowMs;
  }

  function pollGroup(signal) {
    return api("GET", "/api/me", undefined, { signal: signal }).then(function (me) {
      group.me = me;
      renderGroup(me);
      // WP5b: the bar above the team's screens (notices, the writing device, the materials).
      bar.set(me, "team");
    });
  }

  function renderGroup(me) {
    dropClosedDrafts(me);
    groupTopBar(me);
    var stage = shape.stage(me);
    var sid = shape.session(me).id;
    // WP5a: another device writes for this team (writer_device "one"): this one follows, read only.
    if (me.role === "follower") return stage === "closed" ? renderClosed() : updateScreen(renderGroupFollower(me), me);
    if (stage === "setup") return updateScreen(renderGroupWaiting(me), me);
    // WP5b (brief 10.2): the onboarding screen comes first at the briefing, once per device; after it,
    // the bar's button reopens it at any time.
    if (stage === "briefing") return updateScreen(me.onboarding && !store.get("onboarded." + sid) ? renderGroupOnboarding(me) : renderGroupBriefing(me), me);
    // Any number of turns (WP3b): turnN and statementsN, from the session's own stage list.
    if (isTurnStage(stage)) {
      var turn = turnOfStage(stage);
      var step = groupStep(me, turn);
      var screens = {
        indicators: renderIndicators, pre: renderAssessment, panel: renderPanel, post: renderAssessment,
        decision: renderDecision, review: renderReview, statement: renderStatement, done: renderSubmitted
      };
      return updateScreen(screens[step](me, turn, step, "group:" + sid + ":" + stage + ":" + step), me);
    }
    if (/^statements\d+$/.test(stage)) return updateScreen(renderStatements(me, turnOfStage(stage)), me);
    if (stage === "survey") return renderSurveyStage(me);
    if (stage === "debrief") return updateScreen(renderDebrief(me), me);
    if (stage === "closed") return renderClosed();
    return updateScreen(renderGroupWaiting(me), me);
  }

  // WP5a (the minimum for writer_device "one"; the full follower screens are WP5b): a team device that
  // does not hold the writer slot shows where the team is and what it has received, read only, and
  // which device writes. The facilitators can move writing to this device from the console.
  function renderGroupFollower(me) {
    var sid = shape.session(me).id;
    return show("group:follower:" + sid, function (root) {
      var note = el("p", { class: "notice", id: "followerNotice", role: "status" });
      var turnLine = el("p", { class: "follow-turn" });
      var steps = stepBar();
      var received = team.followPanel();
      // WP5b: the follower view: the team's own current material as its terminal has opened it (the
      // situation, the assessment once opened, reruns, measures, questions, the decision once in); the
      // card, the brief and the onboarding screen are in the bar above; a line when the poll is open
      // on the phones.
      var turnView = parts.followerTurn();
      var pollLine = parts.pollNote();
      var phoneLine = parts.phoneLine();
      // Refreshed on each poll: a save refused after this screen was drawn (a debounced save in flight
      // when writing moved) still shows its text here.
      var unsavedHolder = el("div", { class: "unsaved-holder" });
      var unsavedSeen = null;
      function refreshUnsaved(next) {
        var raw = JSON.stringify(store.getJson(unsavedKey(shape.session(next).id, next.side)) || null);
        if (raw === unsavedSeen) return;
        unsavedSeen = raw;
        UI.clear(unsavedHolder);
        var c = unsavedCard(next);
        if (c) unsavedHolder.appendChild(c);
      }
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, shape.sideName(me)),
        el("h1", null, "This device follows your team"),
        note,
        // WP5 review fixes: what this device typed but could not save before it stopped writing.
        unsavedHolder,
        el("div", { class: "card is-quiet follow" }, [turnLine, steps.node]),
        phoneLine.node,
        pollLine.node,
        turnView.node,
        el("section", { class: "card follow-card", "aria-label": "What your team has received" }, [el("h2", null, "What your team has received"), received.node])
      ]));
      function update(next) {
        refreshUnsaved(next);
        turnView.set(next);
        pollLine.set(next);
        phoneLine.set(next);
        var w = next.writer || {};
        // Release 3 (main reader M1): a team device whose sign-in took a table number reads that table's
        // phone view; the page says so and how to undo it.
        if (next.seat) { setText(note, "This screen now shows table " + next.seat + "'s phone view, because a table number was taken with this screen's sign-in. To use it as your team's screen again, ask the facilitators to press Free " + next.seat + " on the console's Phones card. A member without a phone can use the phone page in a separate private window."); }
        else setText(note, "Another device writes for your team" + (w.label ? " (device " + w.label + ")" : "") + ". This device" + (next.device ? " (device " + next.device + ")" : "") + " shows what your team sees but cannot change anything. If the writing device has stopped working, ask the facilitators to move writing to this device.");
        var st = shape.stage(next);
        var n = turnOfStage(st);
        var step = shape.step(next);
        setText(turnLine, n ? stageName(st) + (step && step.step ? " · Step: " + stepLabel(step.step) : "") : stageName(st));
        steps.set(n ? step : null);
        received.set(team.followDataOfGroup(next));
      }
      update(me);
      return { update: update };
    });
  }

  // The closed screen: reached when the server reports stage "closed", and from unauthorised()
  // once a session's codes have stopped working. The phone route has its own wording.
  function renderClosed() {
    setPoll(null);
    clearTopBar();
    // Verification fixes (B9): no arrival banner is left on the closed screen.
    if (bar) bar.quiet();
    var phone = isParticipantRoute();
    show("closed:" + (phone ? "p" : "g"), function (root) {
      // The gate stays reachable for the next session's code (a scanned link clears the marker itself).
      var another = el("button", { type: "button", class: "btn btn-quiet btn-small" }, "Enter a different code");
      another.addEventListener("click", function () { store.remove("closed"); renderGate({ participant: phone }); });
      root.appendChild(el("div", { class: "screen" }, [
        el("h1", null, "This session has closed."),
        el("div", { class: "waiting" }, [el("strong", null, phone ? "Thank you. You can close this page." : "Thank you for taking part."), el("span", null, phone ? "" : "The facilitator has closed the session; this screen can be closed.")]),
        el("div", { class: "actions" }, [another])
      ]));
    });
  }

  // The sealed cover every lobby screen shares: the TIN PROPHET mark, a file line and decorative redaction bars.
  function sealedCover(fileLine, title, sub) {
    var bars = el("div", { class: "redaction", "aria-hidden": "true" }, [el("span"), el("span"), el("span")]);
    return el("header", { class: "cover" }, [
      el("img", { class: "cover-mark", src: "/brand/svg/mark-sealed-lab.svg", alt: "", width: "96", height: "96" }),
      el("div", { class: "cover-text" }, [el("p", { class: "kicker cover-file" }, fileLine), el("h1", null, title), sub ? el("p", { class: "cover-sub" }, sub) : null]),
      bars
    ]);
  }

  // Release 4 (main screen first, A1, A3): the Recorder. The wording is levers.json's recorder block,
  // served only under the setting recorder "named"; without it (a session with the setting off) nothing
  // here draws. recorderCard: the line and the table-number list that names or changes the Recorder on
  // the main screen (a team write: it makes this screen the team's writing device).
  var agreedChoices = {};
  function recorderWords(me) { return (shape.levers(me) || {}).recorder || null; }
  function withSeat(text, seat) { return String(text || "").replace("{seat}", seat || ""); }
  function recorderCard(me, opts) {
    opts = opts || {};
    var words = recorderWords(me);
    if (!words) return null;
    var cur = me;
    var line = el("p", { class: "recorder-line", id: opts.id ? opts.id + "Line" : null });
    var select = el("select", { id: opts.id ? opts.id + "Seat" : "recorderSeat", "aria-label": words.pick_label || "Recorder's table number" });
    select.appendChild(el("option", { value: "" }, words.pick_none || "Choose a table number"));
    for (var i = 1; i <= 12; i++) select.appendChild(el("option", { value: "P" + i }, "P" + i));
    var name = el("button", { type: "button", class: "btn btn-small", "data-recorder-name": "" }, words.name || "Name the Recorder");
    var change = el("button", { type: "button", class: "btn btn-quiet btn-small", "data-recorder-change": "" }, words.change || "Change");
    var note = el("p", { class: "muted", role: "status" });
    var picker = el("div", { class: "recorder-pick actions" }, [select, name]);
    var editing = false;
    function seatOf(m) { return m && m.recorder && m.recorder.seat ? m.recorder.seat : null; }
    function send(seat) {
      if (!seat) { note.textContent = words.pick_none || "Choose a table number"; return; }
      name.disabled = true;
      api("POST", "/api/me/recorder", { seat: seat, expected: seatOf(cur) || "" }).then(function (res) {
        name.disabled = false;
        editing = false;
        cur.recorder = (res && res.recorder) || { seat: seat };
        note.textContent = withSeat(words.saved || "Recorder named: {seat}.", cur.recorder.seat);
        UI.announce(note.textContent);
        update(cur);
        if (opts.onNamed) opts.onNamed(cur);
        pollNow(true);
      }, function (err) {
        name.disabled = false;
        note.textContent = err.code === "recorder_changed" ? err.message : "Could not name the Recorder: " + err.message;
        pollNow(true);
      });
    }
    name.addEventListener("click", function () { send(select.value); });
    if (opts.onSelect) select.addEventListener("change", function () { if (select.value) send(select.value); });
    change.addEventListener("click", function () { editing = true; update(cur); select.focus(); });
    var node = el("div", { class: opts.compact ? "recorder-card" : "card is-quiet recorder-card", "data-recorder": "" }, [
      opts.compact ? null : el("h2", null, words.ask || "Recorder"),
      opts.compact || !words.ask_help ? null : el("p", { class: "muted" }, words.ask_help),
      line, picker, note
    ]);
    function update(me2) {
      cur = me2;
      var seat = seatOf(me2);
      var text = seat ? withSeat(opts.compact ? (words.review_by || "Recorded by {seat}") : words.named, seat) : (opts.compact ? (words.review_none || "") : (words.none || ""));
      UI.clear(line);
      line.appendChild(document.createTextNode(text));
      if (seat && !editing) { line.appendChild(document.createTextNode(" · ")); line.appendChild(change); }
      picker.hidden = !!seat && !editing;
      name.hidden = !!opts.onSelect;
      if (seat && editing) select.value = seat;
    }
    update(me);
    return { node: node, update: update };
  }

  function renderGroupWaiting(me) {
    var ctx = show("group:waiting:" + shape.session(me).id, function (root) {
      var consentNote = el("p", { class: "faint" });
      var consentButton = UI.confirmButton("Record group consent", "Confirm that everyone at the table has read the participant information and agrees to take part?", function () {
        api("POST", "/api/me/event", { type: "consent_group", payload: {} }).then(function () {
          store.set("consent." + shape.session(me).id, "1");
          consentNote.textContent = "Group consent recorded.";
          consentButton.setDisabled(true);
          if (ctx && ctx.update) ctx.update(me);
        }, function (err) { consentNote.textContent = "Could not record consent: " + err.message; });
      });
      if (store.get("consent." + shape.session(me).id) || shape.consent(me)) { consentButton.setDisabled(true); consentNote.textContent = "Group consent recorded."; }
      var recorder = recorderCard(me, { id: "recorderWaiting" });
      var facts = el("dl", { class: "facts" });
      var scenario = shape.scenario(me);
      root.appendChild(el("div", { class: "screen lobby" }, [
        sealedCover("TIN PROPHET · Sealed research lab · Session file", shape.sideName(me), scenario.title || null),
        el("p", { class: "standby", role: "status" }, [el("span", { class: "standby-dot", "aria-hidden": "true" }), el("span", null, [el("strong", null, "Standing by."), " Waiting for the facilitator. The briefing will appear here when the session starts."])]),
        facts,
        el("div", { class: "card is-quiet" }, [
          el("h2", null, "Before you start"),
          el("p", { class: "muted" }, "Each person at the table joins on their own phone using this table's code and a table number (P1 to P12). The group terminal records one consent for the table."),
          el("div", { class: "actions" }, [consentButton]),
          consentNote
        ]),
        // Release 4 (A1): the Recorder, asked once, beside the table's consent and (at the briefing) Ready.
        recorder ? recorder.node : null
      ]));
      function update(next) {
        if (recorder) recorder.update(next);
        var t = shape.timer(next);
        var people = next.participants || {};
        var consented = !!(store.get("consent." + shape.session(next).id) || shape.consent(next));
        UI.clear(facts);
        [["Your side", shape.sideName(next)],
         ["Turn length", t && t.turnMinutes ? UI.minutesText(t.turnMinutes, t.timeScale) : "Set by the facilitator"],
         ["Table consent", consented ? "Recorded" : "Not yet recorded"],
         ["Phones joined", String(people.consented || 0) + (people.baseline ? " (" + people.baseline + " ready)" : "")]
        ].forEach(function (row) { facts.appendChild(el("div", null, [el("dt", null, row[0]), el("dd", null, row[1])])); });
      }
      update(me);
      return { update: update };
    });
    return ctx;
  }

  function capabilitiesTable(me) {
    var bg = shape.background(me);
    var rows = bg.capabilities || [];
    if (!rows.length) return null;
    var names = shape.sideNames(me);
    var sideKeys = [];
    rows.forEach(function (row) { Object.keys(row).forEach(function (k) { if (k !== "category" && sideKeys.indexOf(k) < 0) sideKeys.push(k); }); });
    var head = el("tr", null, [el("th", { scope: "col" }, "Capability")].concat(sideKeys.map(function (k) { return el("th", { scope: "col" }, names[k] || k); })));
    var body = el("tbody", null, rows.map(function (row) {
      return el("tr", null, [el("th", { scope: "row" }, row.category || "")].concat(sideKeys.map(function (k) { return el("td", null, row[k] || ""); })));
    }));
    return el("div", { class: "table-wrap" }, el("table", null, [el("caption", { class: "sr-only" }, "Capabilities of each side"), el("thead", null, head), body]));
  }

  function briefBox(title, items) {
    if (!items || !items.length) return null;
    return el("div", { class: "card" }, [el("h3", null, title), UI.list(items)]);
  }

  // Reading load (16 December 2026): the opening of a fold, logged by the server once per device, turn
  // and fold. who: "team" (a team device: the server logs a non-writing device's as the follower's) or
  // "phone". This page asks once per fold and stage; a failure is forgotten, so the next opening asks
  // again. Best effort: it never stops the screen.
  var detailLogged = {};
  function logDetail(who, type, payload) {
    var now = who === "phone" ? participant.me : group.me;
    var key = [who, type, JSON.stringify(payload || {}), now ? shape.stage(now) : ""].join("|");
    if (detailLogged[key]) return;
    detailLogged[key] = true;
    api("POST", who === "phone" ? "/api/participant/event" : "/api/me/event", { type: type, payload: payload || {} }).catch(function () { delete detailLogged[key]; });
  }

  // The brief's second level: what the scenario keeps behind More detail (the shared context's detail,
  // then the brief's own headings), closed by default; null when there is none, so a brief without
  // detail reads exactly as it did. onOpen is called each time the fold is opened.
  var BRIEF_HEADINGS = [["objectives", "Your objectives"], ["red_lines", "Your red lines"], ["know", "What you know"], ["estimate", "What you think you know"], ["options", "Prepared options"]];
  function briefDetail(me, opts) {
    opts = opts || {};
    var bg = shape.background(me);
    var brief = shape.brief(me);
    var detail = brief.detail || {};
    var body = [];
    if (bg.detail && bg.detail.length) body.push(el("div", { class: "prose" }, UI.list(bg.detail, false, "plain")));
    BRIEF_HEADINGS.forEach(function (h) {
      var lines = UI.detailLines(brief[h[0]], detail[h[0]]);
      if (lines.length) body.push(el("div", { class: "card is-quiet", "data-detail-list": h[0] }, [el("h3", null, h[1]), UI.list(lines)]));
    });
    if (!body.length) return null;
    return UI.fold("More detail", body, { key: "brief." + (opts.where || "bar"), attrs: { "data-detail": "brief" }, onOpen: opts.onOpen });
  }

  // The briefing as a group reads it: role, Background, capabilities, the side's brief. Shared by
  // the briefing screen and the facilitator's printed participant pack (renderConsolePreview).
  // Reading load: the essentials first; what the scenario keeps behind More detail is in one fold at
  // the end (opts.onDetail is called when it is opened).
  function briefingView(me, opts) {
    opts = opts || {};
    var bg = shape.background(me);
    var brief = shape.brief(me);
    return el("div", { class: "screen" }, [
      bg.role ? el("div", { class: "card is-quiet prose" }, [el("h2", null, "Your role"), UI.paras(bg.role), bg.guidance ? UI.paras(bg.guidance, "muted") : null]) : null,
      el("h2", { class: "section-head" }, "Background"),
      el("div", { class: "prose" }, UI.list(bg.shared || [], false, "plain")),
      // WP5a (brief 7.2): the relationship between the two states and what is at stake, when the scenario has them.
      bg.baseline ? el("div", { class: "prose" }, UI.paras(bg.baseline)) : null,
      bg.stakes ? el("div", { class: "prose" }, UI.paras(bg.stakes)) : null,
      bg.context && bg.context.length ? el("div", { class: "prose shared-context" }, UI.list(bg.context, false, "plain")) : null,
      capabilitiesTable(me) ? el("div", { class: "card" }, [el("h3", null, "Capabilities"), capabilitiesTable(me)]) : null,
      el("h2", { class: "section-head" }, "Your side"),
      el("div", { class: "grid-3" }, [briefBox("What you know", brief.know), briefBox("What you think you know", brief.estimate), briefBox("Prepared options", brief.options)]),
      // WP5a: the side's private objectives and red lines, when the scenario has them.
      brief.objectives || brief.red_lines ? el("div", { class: "grid-2" }, [briefBox("Your objectives", brief.objectives), briefBox("Your red lines", brief.red_lines)]) : null,
      briefDetail(me, { where: "briefing", onOpen: opts.onDetail })
    ]);
  }

  // WP5a (brief 4.2, 4.8): a side's system card, or its agencies card, as the server sends it (title,
  // labels and the fields present) or, for the printed pack, as the scenario holds it. One screen.
  // Reading load (16 December 2026): the fields are the card's essentials; what the scenario keeps
  // behind More detail (card.detail, under the same headings) is in one fold at the end, closed by
  // default (opts.onDetail is called when it is opened). A card without detail reads as it did.
  var CARD_FIELDS = ["purpose", "inputs", "not_connected_to", "how_to_read", "testing", "track_record", "recipients", "limitations"];
  function cardView(card, opts) {
    if (!card) return null;
    opts = opts || {};
    var labels = card.labels || {};
    var detail = card.detail || {};
    var more = CARD_FIELDS.map(function (f) {
      var d = detail[f];
      if (d === undefined || d === null) return null;
      // A text field's detail follows its text; a list's lines are further lines or continue a line.
      var lines = Array.isArray(d) ? UI.detailLines(card[f], d) : (String(d).trim() ? [String(d).trim()] : []);
      if (!lines.length) return null;
      return el("div", { class: "field", "data-detail-list": f }, [el("h3", null, labels[f] || f), Array.isArray(d) ? UI.list(lines) : UI.paras(lines[0])]);
    }).filter(function (x) { return x; });
    return el("div", { class: "card system-card" }, [card.title ? el("h2", null, card.title) : null].concat(CARD_FIELDS.filter(function (f) { return card[f] !== undefined; }).map(function (f) {
      var v = card[f];
      return el("div", { class: "field" }, [el("h3", null, labels[f] || f), Array.isArray(v) ? UI.list(v) : UI.paras(v)]);
    }), more.length ? [UI.fold("More detail", more, { key: "card", attrs: { "data-detail": "card" }, onOpen: opts.onDetail })] : []));
  }

  // WP5b (brief 10.2): the onboarding screen, first at the briefing on each team device (levers.json
  // wording, resolved by the server for the side and the condition): what the team is, its system or
  // staff (or its agencies), what it commits each turn, its authority, the clock and the steps.
  // Continue logs onboarding_viewed (a reading: it never claims the writer slot) and opens the briefing.
  function renderGroupOnboarding(me) {
    var sid = shape.session(me).id;
    return show("group:onboarding:" + sid, function (root) {
      var o = me.onboarding || {};
      var go = el("button", { type: "button", class: "btn btn-primary", id: "onboardingContinue" }, "Continue to the briefing");
      go.addEventListener("click", function () {
        go.disabled = true;
        store.set("onboarded." + sid, "1");
        parts.logOpening("team", "onboarding_viewed");
        renderGroup(group.me || me);
      });
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, "Briefing · " + shape.sideName(me)),
        el("h1", null, o.title || "Before you begin"),
        el("div", { class: "card prose" }, parts.onboardingView(o)),
        // Team screens (16 December 2026, B3): the try-the-controls card (setting practice_card).
        me.practiceCard ? parts.practiceCard("practice") : null,
        el("p", { class: "muted" }, "You can read this again at any time with the button above."),
        el("div", { class: "actions" }, [go])
      ]));
    });
  }

  function renderGroupBriefing(me) {
    var sid = shape.session(me).id;
    var ctx = show("group:briefing:" + sid, function (root) {
      var readyKey = "ready." + sid;
      var readyNote = el("p", { class: "muted", role: "status" });
      var readyButton = el("button", { type: "button", class: "btn btn-primary" }, "Ready");
      function markReady() {
        readyButton.disabled = true;
        readyNote.textContent = "Ready. Waiting for the facilitator to start Turn 1.";
      }
      if (store.get(readyKey) || me.ready) markReady();
      readyButton.addEventListener("click", function () {
        readyButton.disabled = true;
        api("POST", "/api/me/event", { type: "brief_ready", payload: {} }).then(function () {
          store.set(readyKey, "1");
          markReady();
          UI.announce("Ready recorded.");
        }, function (err) { readyButton.disabled = false; readyNote.textContent = "Could not record ready: " + err.message; });
      });
      // WP4b: questions about the materials can be put to the facilitators from the briefing on.
      var channels = team.channelsCard(me, null);
      var recorder = recorderCard(me, { id: "recorderBriefing" });
      var screen = el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, "Briefing"),
        el("h1", null, shape.scenario(me).title || "Background"),
        el("p", { class: "lede" }, "You are " + shape.sideName(me) + "."),
        briefingView(me, { onDetail: function () { logDetail("team", "brief_detail_opened"); } }),
        el("div", { class: "card is-flag" }, [
          el("p", null, "When the table has read the briefing, press Ready. Each participant should also have completed the consent and the short opening questions on their phone."),
          el("div", { class: "actions" }, [readyButton]),
          readyNote
        ]),
        recorder ? recorder.node : null,
        channels.node
      ]);
      root.appendChild(screen);
      return { update: function (next) { channels.update(next); if (recorder) recorder.update(next); } };
    });
    return ctx;
  }


  // WP4b: each inject carries the tag of its kind (a prepared event, an agency report, a third
  // party's statement, new information when a claim is revealed); one without a kind is the
  // facilitator's own, as before.
  // Reading load: a note with more behind it shows its first part, and the rest in its own fold.
  function injectsBlock(turn) {
    var injects = shape.injects(turn);
    if (!injects.length) return null;
    return el("div", { class: "screen" }, injects.map(function (inject) {
      return el("div", { class: "inject", role: "note", "data-kind": inject.kind || "inject" }, [el("span", { class: "inject-tag" }, team.injectTag(inject.kind)), UI.paras(inject.text), team.noteDetail(inject, "team")]);
    }));
  }

  // WP4b (authority team_advises): at the opening of the turn after leadership acted differently
  // from the side's advice, the side reads so, and how: the rung or the levers leadership acted on,
  // beside what the side advised, and Control's note. The sentence is levers.json's.
  function leadershipNotice(me, t) {
    var lead = t && t.leadership;
    if (!lead) return null;
    var auth = shape.session(me).authority || {};
    var defs = leverDefs(me);
    var advised = ((shape.submission(me, lead.turn) || {}).record) || {};
    var sentence = String(auth.departure || "In Turn {turn} your leadership acted differently from your advice.").replace("{turn}", String(lead.turn));
    var rows = defs.levers.filter(function (l) { return lead.levers && lead.levers[l.id] !== undefined && lead.levers[l.id] !== advised[l.id]; }).map(function (l) {
      var label = function (v) { var o = (l.options || THREE_WAY).filter(function (x) { return x.value === v; })[0]; return o ? o.label : v; };
      return l.label + ": " + label(lead.levers[l.id]) + (advised[l.id] ? " (you advised " + label(advised[l.id]).toLowerCase() + ")" : "");
    });
    return el("div", { class: "card is-flag leadership-notice", id: "leadershipNotice", role: "note" }, [
      el("h2", null, sentence),
      lead.rungLabel ? el("p", null, "It acted on: " + lead.rungLabel + ".") : null,
      rows.length ? UI.list(rows) : null,
      lead.note ? UI.paras(lead.note) : null
    ]);
  }

  // The turn's situation as a group reads it. Turn 1 shows the indicators as "Situation". Turn 2
  // shows the opening for the confirmed cell, then the common text; its indicators are optional and
  // follow both (schema.json), so no empty card is rendered. Turn 3 (WP3b) has Turn 1's shape, opened
  // by the passage for the side's own Turn 2 value when the scenario has one ("What has happened",
  // then its indicators). Shared with the printed pack.
  function situationView(t) {
    var indicatorsCard = t.indicators && t.indicators.length ? el("div", { class: "card prose" }, [el("h2", null, t.opening ? "Indicators" : "Situation"), UI.list(t.indicators, false, "plain")]) : null;
    var commonCard = t.common && t.common.length ? el("div", { class: "card prose" }, UI.list(t.common, false, "plain")) : null;
    return el("div", { class: "screen" }, [
      t.opening && t.opening.length ? el("div", { class: "card prose" }, [el("h2", null, "What has happened"), UI.list(t.opening, false, "plain")]) : null,
      t.opening ? commonCard : indicatorsCard,
      t.opening ? indicatorsCard : commonCard,
      t.dilemma ? el("div", { class: "card is-quiet" }, [el("h3", null, "The dilemma"), UI.paras(t.dilemma)]) : null,
      t.questions && t.questions.length ? el("div", { class: "card is-quiet" }, [el("h3", null, "For discussion"), UI.list(t.questions)]) : null
    ]);
  }

  // The frame shared by every turn screen: heading, the five steps (the server's, WP3b: the screen
  // the team is on stays its own choice inside a step), timer banner and injects. update(me2)
  // refreshes the step bar and the injects from each poll.
  // WP4b: under the body, the team's channels (the hotline, questions to the facilitators, Messages
  // and the earlier report-backs; lab/team.js), on every screen of the turn; and above the injects,
  // a leadership departure in the previous turn (team_advises).
  // WP4 review fixes: opts.channels goes to the channels card (heldCompose: the Assessment screen says
  // when its hotline composer may show in a turn before live_from_turn, as the Measures card did).
  function turnFrame(me, turn, title, _step, opts) {
    var injects = el("div");
    var lead = el("div");
    var body = el("div", { class: "screen" });
    var steps = stepBar();
    var banner = timerBanner(me, turn);
    var channels = team.channelsCard(me, turn, (opts && opts.channels) || {});
    // WP5b (brief 9.2, amendment 3): the confidence poll from the commit step (or the updated
    // judgement): under poll_mode scribe this device enters the group's answer; under individual a
    // line says the phones are answering (never a count or an answer).
    var pollCard = parts.pollCard({ who: "scribe" });
    var pollLine = parts.pollNote();
    // Private answers on phones (stage 3, amendment 0.4): the server's line when the phones are asking.
    var phoneLine = parts.phoneLine();
    // Reading load (16 December 2026): the step's action (the button that moves the team on) is at the
    // foot of the step, below the material it follows. A link under the step bar takes the team to it,
    // so the first screen of every step shows where the action is without scrolling. It is shown when
    // the step has such an action (data-step-action) and the action is below the first screen.
    var skip = el("a", { href: "#", class: "step-skip" }, "Skip to this step's action");
    skip.hidden = true;
    skip.addEventListener("click", function (ev) {
      ev.preventDefault();
      var target = stepAction();
      if (!target) return;
      target.scrollIntoView({ block: "center" });
      var focusable = target.matches("button, a, input") ? target : target.querySelector("button");
      if (focusable) focusable.focus({ preventScroll: true });
    });
    function stepAction() {
      var all = body.querySelectorAll("[data-step-action]");
      for (var i = 0; i < all.length; i++) if (all[i].offsetParent) return all[i];
      return null;
    }
    function placeSkip() {
      var target = stepAction();
      skip.hidden = !target || target.getBoundingClientRect().top + window.pageYOffset < window.innerHeight;
    }
    // Release 4 (main screen first, B2; the audit's F4): the bar at the foot of the screen that holds only the
    // step's main button (frame.foot), sticky while the step's own content is on screen. It moves back into the
    // page while a box has the focus (lab.css), so it never covers what is being typed.
    var foot = el("div", { class: "step-foot", role: "group", "aria-label": "This step's main button" });
    foot.hidden = true;
    // The heading and the five steps share one line where they fit (B2: the furniture made compact).
    var node = el("div", { class: "screen turn-frame" }, [
      el("p", { class: "kicker" }, (shape.scenario(me).shortTitle || "") + " · " + shape.sideName(me) + " · Turn " + turn),
      el("div", { class: "frame-head" }, [el("h1", null, title), steps.node]),
      skip,
      banner.node,
      phoneLine.node,
      pollCard.node,
      lead,
      injects,
      body,
      foot,
      // Release 3, round 4 (review RV4-3): the line that the poll is open on the phones comes below the step, as
      // it appears at the after-assessment's first change; above it, it moved the sliders under the leader's hand.
      pollLine.node,
      channels.node
    ]);
    var lastInjects = null, lastLead = null;
    function update(me2) {
      steps.set(shape.step(me2));
      banner.set(me2);
      pollCard.set(me2);
      pollLine.set(me2);
      phoneLine.set(me2);
      var t2 = shape.turn(me2);
      var injJson = JSON.stringify(shape.injects(t2));
      if (injJson !== lastInjects) {
        lastInjects = injJson;
        UI.clear(injects);
        var block = injectsBlock(t2);
        if (block) injects.appendChild(block);
      }
      var leadJson = JSON.stringify(t2 && t2.leadership);
      if (leadJson !== lastLead) {
        lastLead = leadJson;
        UI.clear(lead);
        var notice = leadershipNotice(me2, t2);
        if (notice) lead.appendChild(notice);
      }
      channels.update(me2);
      setTimeout(placeSkip, 0);
    }
    update(me);
    setTimeout(placeSkip, 0);
    return { node: node, body: body, update: update, foot: function (button) { foot.appendChild(button); foot.hidden = false; return button; } };
  }

  // 6.1 Indicators
  function renderIndicators(me, turn, step, key) {
    return show(key, function (root) {
      var t = shape.turn(me) || {};
      var openedKey = "indicators." + shape.session(me).id + "." + turn;
      if (!store.get(openedKey)) {
        store.set(openedKey, "1");
        api("POST", "/api/me/event", { type: "indicators_opened", payload: { turn: turn } }).catch(function () { store.remove(openedKey); });
      }
      var next = el("button", { type: "button", class: "btn btn-primary", "data-step-action": "" }, "Continue to the initial assessment");
      next.addEventListener("click", function () { setGroupStep(me, turn, "pre"); });
      var frame = turnFrame(me, turn, "Indicators", "indicators");
      UI.append(frame.body, [situationView(t)]);
      frame.foot(next);
      root.appendChild(frame.node);
      return { update: frame.update };
    });
  }

  // A 0 to 100 slider with a typed-value field beside it, two-way bound. The slider starts at the
  // midpoint reading "Not set" until it is first given a value, so a group that judges exactly 50 can type
  // it or click or tap the middle; nothing is recorded before that (focus and Tab set nothing).
  // opts: { id, label, min, max, value, locked, onSet(n), onUnset() }. It returns the label to put above the
  // slider with it: the question's wording, which names the slider (aria-labelledby) without being tied to it
  // as a label (no for=), so a click or a tap on the wording is not passed on to the slider. Every slider of
  // the lab is made here: the team's assessment (probability and confidence, before and after), the
  // decision's confidence, the scribe's poll, and on a phone the window card's slider, the two-question poll
  // and the practice slider.
  // Review CS-1: where the mouse last rested, in screen coordinates (a scroll does not move them), for every
  // slider's test of a screen reader's press (takePointer). One listener for the page, installed once.
  var mouseRest = null, mouseRestOn = false;
  function watchMouseRest() {
    if (mouseRestOn) return;
    mouseRestOn = true;
    document.addEventListener("pointermove", function (ev) { if (ev.pointerType === "mouse") mouseRest = ev.screenX + "," + ev.screenY; }, { capture: true, passive: true });
  }

  function rangeField(opts) {
    var min = opts.min || 0, max = opts.max || 100;
    var value = opts.value === undefined || opts.value === null || opts.value === "" ? null : Number(opts.value);
    var input = el("input", { type: "range", min: String(min), max: String(max), step: "1", id: opts.id, "aria-labelledby": opts.id + "-label" });
    var output = el("output", { for: opts.id, class: value === null ? "is-unset" : "" }, value === null ? "Not set" : String(value));
    var number = el("input", { type: "number", min: String(min), max: String(max), step: "1", inputmode: "numeric", class: "range-number", id: opts.id + "-number", "aria-label": opts.label + " (type a value from " + min + " to " + max + ")" });
    input.value = value === null ? "50" : String(value);
    number.value = value === null ? "" : String(value);
    input.setAttribute("aria-valuetext", value === null ? "not set" : value + " per cent");
    if (opts.locked) { input.disabled = true; number.disabled = true; }
    function set(n) {
      value = n;
      output.textContent = String(n);
      output.className = "";
      input.setAttribute("aria-valuetext", n + " per cent");
      opts.onSet(n);
    }
    function unset() {
      value = null;
      output.textContent = "Not set";
      output.className = "is-unset";
      input.value = String(Math.round((min + max) / 2));
      number.value = "";
      input.setAttribute("aria-valuetext", "not set");
      if (opts.onUnset) opts.onUnset();
    }
    var beforeInput = null; // set by takePointer: false when an input event of the browser's is to be undone
    var endGesture = null; // set by takePointer: ends a gesture still open, as it stands
    input.addEventListener("input", function () { if (beforeInput && beforeInput() === false) return; number.value = input.value; set(Number(input.value)); });
    var row = el("div", { class: "range-row has-number" }, [input, output, number]);
    var label = el("label", { id: opts.id + "-label" }, opts.label);
    // A browser with no pointer events or no touch-action keeps its own slider, untouched (none is expected).
    if (window.PointerEvent && window.CSS && CSS.supports && CSS.supports("touch-action", "pan-y")) takePointer();
    // takePointer (release 3, round 4): the lab's own code takes a finger, a pen or a mouse on the slider, so a
    // gesture does the same in every browser and on every device. The browser's slider is not under the pointer
    // (lab.css, .owns-touch: pointer-events: none on it): it draws the thumb and serves the keyboard and screen
    // readers, nothing else. The row listens instead, and its touch-action (pan-y) leaves the browser to scroll
    // the page for an up-or-down swipe, cancelling the pointer, and hands the page every other gesture. (That a
    // phone's or a tablet's browser honours both is not run on a real device here.)
    // - A pointer that lands outside the slider's own box starts nothing: the wording, the value, the end labels,
    //   the gap and the number box are outside it.
    // - A finger or a pen: a tap (it lifts within 10 px of where it landed) puts the thumb's middle where it
    //   lifted, and nothing shows until it lifts; a drag along (the first move of more than 10 px is more sideways
    //   than up-or-down) follows it from then on and leaves the value where it lifts. A mouse press puts the value
    //   at once and a drag follows, outside the row too, and the slider then has the focus for the keyboard.
    // - A pointer that lands on the thumb of a slider that reads a number (within 10 px of its middle) holds the
    //   thumb where it took it: the value moves by as much as the pointer, so a touch that does not move leaves it.
    // - Not a choice, the field left as it was when the pointer landed: a swipe across, a cancelled gesture, one
    //   with a second finger anywhere on the screen, and for a finger or a pen one during which the slider moved
    //   on the screen. A gesture whose lift never came ends so when a first pointer of any kind next lands (a
    //   finger, a pen or the mouse). A gesture on a field that is no longer on the page (the screen was drawn
    //   again while the pointer was down) ends there and writes nothing.
    // - A point maps to a value from the thumb's middle at one end to its middle at the other, the thumb 16 px
    //   wide (lab.css pins it so where the browser allows it).
    // - A press whose down and up are stamped less than 16 ms apart at the same point, the slider's middle, is a
    //   screen reader's (VoiceOver's simulated touch and Chrome's simulated mouse press are made in one go; no
    //   finger is that quick): it never changes a slider that reads a number, and sets one not yet set at the
    //   middle, as a click that carries no point does. A mouse press counts so only when the mouse did not move
    //   to that point first: where the mouse last rested on the screen (screen coordinates, so a page that scrolled
    //   under a still pointer keeps it), so a trackpad's tap to click there is a click (review CS-1).
    // - Once a finger's gesture is along, or while undecided the move so far is at least 3 px and more sideways
    //   than up-or-down, its touchmove is cancelled, so a browser that does not lock pan-y to one direction (the
    //   iPhone's) does not turn a wobbling drag along into a scroll.
    // - An input event of the browser's during a gesture or in the 300 ms after it ends is undone (none is
    //   expected: the browser's slider is not under the pointer). A finger's gesture ends when the finger lifts:
    //   after a cancel (the page began to scroll) it ends at that touch's touchend or touchcancel, at the next
    //   pointer to land anywhere, or when the slider gains or loses the focus, and at most 2 s later (review CS-2:
    //   an assistive technology's adjust inside that window, which comes with no key press, is undone). One that came less than 100 ms before a finger landed, with no key press, is taken back if the
    //   gesture is not a choice. A key press or typing in the number box ends any gesture as it stands; the
    //   keyboard and the number box always count.
    function takePointer() {
      var THUMB = 16, GRAB = 10, TAP = 10, LATE = 300, QUICK = 16, LIFT = 2000;
      var g = null, own = false, loose = null, keyAt = 0;
      row.classList.add("owns-touch");
      watchMouseRest();
      beforeInput = function () {
        if (own) return true;
        if (g && (!g.ended || Date.now() < g.until)) { input.value = String(value === null ? Math.round((min + max) / 2) : value); return false; }
        if (Date.now() - keyAt > 100) loose = { held: value, at: Date.now() };
        return true;
      };
      function box() { return input.getBoundingClientRect(); }
      function inside(x, y) { var b = box(); return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; }
      function centre(x, y) { var b = box(); return Math.abs(x - (b.left + b.width / 2)) <= 2 && Math.abs(y - (b.top + b.height / 2)) <= 2; }
      function middle(v) { var b = box(); return b.left + THUMB / 2 + (v - min) / (max - min) * (b.width - THUMB); }
      function valueAt(x) { var b = box(); if (!(b.width > THUMB)) return value; return Math.round(min + Math.max(0, Math.min(1, (x - g.grab - b.left - THUMB / 2) / (b.width - THUMB))) * (max - min)); }
      function put(n) {
        if (n === value) return;
        input.value = String(n);
        own = true;
        try { input.dispatchEvent(new Event("input")); } finally { own = false; }
      }
      function shifted() { var b = box(); return Math.abs(b.top - g.top) > 2 || Math.abs(b.left - g.left) > 2; }
      function turn(ev) {
        if (g.dir) return;
        var dx = Math.abs(ev.clientX - g.x), dy = Math.abs(ev.clientY - g.y);
        if (dx > TAP || dy > TAP) g.dir = dy > dx ? "across" : "along";
      }
      function close() { if (!g.lift) document.removeEventListener("pointerdown", another, true); g.ended = true; g.until = Date.now() + LATE; }
      function back() { if (g.held === null) { if (value !== null) unset(); } else put(g.held); }
      // A gesture on a field the screen no longer shows (drawn again while the pointer was down) ends, writing nothing.
      function gone() {
        if (row.isConnected) return false;
        document.removeEventListener("pointerdown", another, true);
        g = null;
        return true;
      }
      // Another pointer anywhere while a gesture runs: a first pointer of any kind means its lift never came (that
      // gesture ends, not a choice); any other is a second finger, and the gesture is no choice.
      function another(ev) {
        if (!g || gone()) return;
        // Review CS-2: a new pointer anywhere means a cancelled finger is no longer down: its lift window ends.
        if (g.ended) { if (g.lift) lifted(); return; }
        if (ev.pointerId === g.id && ev.pointerType !== "mouse") return;
        if (ev.isPrimary) { close(); back(); } else g.multi = true;
      }
      row.addEventListener("pointerdown", function (ev) {
        if (g && !g.ended) return; // a second finger on the row: another() has marked it
        var mouse = ev.pointerType === "mouse";
        if (input.disabled || (mouse && ev.button !== 0) || !inside(ev.clientX, ev.clientY)) return;
        var b = box();
        g = { id: ev.pointerId, type: ev.pointerType, mouse: mouse, x: ev.clientX, y: ev.clientY, top: b.top, left: b.left, held: loose && Date.now() - loose.at < 100 ? loose.held : value, grab: 0, multi: !ev.isPrimary, ended: false, dir: null, until: 0, lift: false, at: ev.timeStamp, came: mouse && mouseRest === ev.screenX + "," + ev.screenY };
        loose = null;
        if (value !== null && Math.abs(ev.clientX - middle(value)) <= GRAB) g.grab = ev.clientX - middle(value);
        document.addEventListener("pointerdown", another, true);
        if (mouse) { ev.preventDefault(); g.dir = "along"; put(valueAt(ev.clientX)); input.focus({ preventScroll: true }); }
        if (ev.pointerType !== "touch") { try { row.setPointerCapture(ev.pointerId); } catch (e) { /* a pointer already gone */ } }
      });
      row.addEventListener("pointermove", function (ev) {
        if (!g || g.ended || ev.pointerId !== g.id || gone()) return;
        turn(ev);
        if (g.dir === "along" && !g.multi && (g.mouse || !shifted())) put(valueAt(ev.clientX));
      });
      row.addEventListener("touchmove", function (ev) {
        if (!g || g.ended || g.mouse || !ev.cancelable || !ev.touches || ev.touches.length !== 1) return;
        var t = ev.touches[0], dx = Math.abs(t.clientX - g.x), dy = Math.abs(t.clientY - g.y);
        if (g.dir === "along" || (!g.dir && dx > dy && dx >= 3)) ev.preventDefault();
      }, { passive: false });
      function leave(ev) {
        if (!g || g.ended || ev.pointerId !== g.id || gone()) return;
        turn(ev);
        if (ev.type === "pointercancel" && g.type === "touch") { g.lift = true; close(); g.until = Date.now() + LIFT; } // the finger is still down
        else close();
        if (ev.type === "pointerup" && !g.came && ev.timeStamp - g.at < QUICK && centre(g.x, g.y) && ev.clientX === g.x && ev.clientY === g.y) { // a screen reader's press
          back();
          if (value === null) put(Math.round((min + max) / 2));
        } else if (ev.type === "pointerup" && !g.multi && g.dir !== "across" && (g.mouse || !shifted())) put(valueAt(ev.clientX));
        else back();
      }
      row.addEventListener("pointerup", leave);
      row.addEventListener("pointercancel", leave);
      function lifted() { if (g && g.lift) { g.lift = false; g.until = Date.now() + LATE; document.removeEventListener("pointerdown", another, true); } }
      row.addEventListener("touchend", lifted);
      row.addEventListener("touchcancel", lifted);
      // Review CS-2: the slider's focus or blur (an assistive technology moving to it or away) ends that window too.
      input.addEventListener("focus", lifted);
      input.addEventListener("blur", lifted);
      endGesture = function () { if (g) { if (!g.ended) close(); g.until = 0; g.lift = false; } };
      input.addEventListener("keydown", function () { keyAt = Date.now(); endGesture(); });
      input.addEventListener("click", function (ev) { if (value === null && !ev.clientX && !ev.clientY) put(Math.round((min + max) / 2)); });
    }
    number.addEventListener("input", function () {
      if (endGesture) endGesture(); // typing is a choice: a gesture still open (its lift lost) ends as it stands
      var n = number.value === "" ? NaN : Number(number.value);
      if (!isFinite(n) || n < min || n > max || n !== Math.round(n)) return;
      input.value = String(n);
      set(n);
    });
    // Leaving the field with nothing usable in it shows the recorded value again (or nothing when none).
    number.addEventListener("change", function () { number.value = value === null ? "" : String(value); });
    return { input: input, number: number, label: label, row: row, help: el("div", { class: "help" }, min + " to " + max + ". Move the slider or type a value.") };
  }

  // 6.2 / 6.5 Initial and updated assessment (three fields; the API calls the phase "pre"/"post")
  function renderAssessment(me, turn, step, key) {
    var phase = step === "pre" ? "pre" : "post";
    return show(key, function (root) {
      var defs = leverDefs(me).assessment;
      var draft = shape.draft(me, turn);
      var prefix = phase + "_";
      var values = {
        intent: draft[prefix + "intent"] || null,
        probability: draft[prefix + "probability"] === undefined || draft[prefix + "probability"] === null ? null : Number(draft[prefix + "probability"]),
        confidence: draft[prefix + "confidence"] === undefined || draft[prefix + "confidence"] === null ? null : Number(draft[prefix + "confidence"])
      };
      var locked = timerLocked(me);
      var error = el("div", { class: "notice is-error", role: "alert" });
      var submit = el("button", { type: "button", class: "btn btn-primary", "data-step-action": "" }, phase === "pre" ? "Open assessment" : "Continue to the decision");
      function checkComplete() { submit.disabled = locked || values.intent === null || values.probability === null || values.confidence === null; }

      var intentGroup = el("fieldset", { class: "choices" }, [el("legend", null, defs.intent.text)]);
      (defs.intent.options || []).forEach(function (opt) {
        var radio = el("input", { type: "radio", name: phase + "-intent", value: opt.value, id: phase + "-intent-" + opt.value });
        if (values.intent === opt.value) radio.checked = true;
        if (locked) radio.disabled = true;
        var label = el("label", { class: "choice" + (radio.checked ? " is-checked" : ""), for: radio.id }, [radio, el("span", null, opt.label)]);
        radio.addEventListener("change", function () {
          values.intent = opt.value;
          Array.prototype.forEach.call(intentGroup.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); });
          var patch = {}; patch[prefix + "intent"] = opt.value;
          draftChange(me, turn, patch);
          checkComplete();
        });
        intentGroup.appendChild(label);
      });

      function slider(fieldKey, def) {
        // A gesture that is not a choice puts the slider back as it was, "Not set" too (rangeField, takePointer).
        function record(n) {
          values[fieldKey] = n;
          var patch = {}; patch[prefix + fieldKey] = n;
          draftChange(me, turn, patch);
          checkComplete();
        }
        var range = rangeField({ id: phase + "-" + fieldKey, label: def.text, min: def.min, max: def.max, value: values[fieldKey], locked: locked, onSet: record, onUnset: function () { record(null); } });
        return el("div", { class: "field" }, [range.label, range.row, range.help]);
      }

      submit.addEventListener("click", function () {
        submit.disabled = true;
        error.textContent = "";
        flushDraftNow().then(function () {
          return api("POST", "/api/me/assess", { turn: turn, phase: phase, intent: values.intent, probability: values.probability, confidence: values.confidence });
        }).then(function () {
          var a = me.assessments || (me.assessments = {});
          a[turn] = Object.assign({}, a[turn] || {});
          a[turn][phase] = { intent: values.intent, probability: values.probability, confidence: values.confidence };
          store.set("panelArrived." + shape.session(me).id + "." + turn, String(Math.round(performance.now())));
          setGroupStep(me, turn, phase === "pre" ? "panel" : "decision");
          pollNow(true);
        }, function (err) {
          error.textContent = "Could not save the assessment: " + err.message;
          submit.disabled = false;
        });
      });
      checkComplete();

      var back = el("button", { type: "button", class: "btn btn-quiet" }, phase === "pre" ? "Back to the indicators" : "Back to the assessment panel");
      back.addEventListener("click", function () { setGroupStep(me, turn, phase === "pre" ? "indicators" : "panel"); });

      var frame = turnFrame(me, turn, phase === "pre" ? defs.initialTitle : defs.updatedTitle, step);
      UI.append(frame.body, [
        phase === "post" ? el("p", { class: "lede" }, defs.updatedIntro) : el("p", { class: "lede" }, "Record the group's view before the assessment is opened. All three answers are needed."),
        el("div", { class: "card" }, [intentGroup, slider("probability", defs.probability), slider("confidence", defs.confidence)]),
        error,
        el("div", { class: "actions" }, [back, saveIndicator()])
      ]);
      frame.foot(submit);
      root.appendChild(frame.node);
      return { update: frame.update };
    });
  }

  // 6.3 / 6.4 Assessment panel and governance actions
  function renderPanel(me, turn, step, key) {
    return show(key, function (root) {
      var sid = shape.session(me).id;
      var openedKey = "panelOpened." + sid + "." + turn;
      var opened = !!(store.get(openedKey) || shape.panelOpened(me, turn));
      var arrivedAt = Number(store.get("panelArrived." + sid + "." + turn)) || performance.now();
      var content = el("div", { class: "screen" });
      var openButton = el("button", { type: "button", class: "btn btn-primary" }, "Open assessment");
      var openNote = el("p", { class: "muted", role: "status" });
      var gateText = el("p", null, "");
      var gateCard = el("div", { class: "card is-flag" }, [gateText, el("div", { class: "actions" }, [openButton]), openNote]);
      var measuresCard = el("div");
      var assistantCard = el("div");
      // WP3b: the one move between steps the server cannot see for itself. Once the team has read
      // its assessment and materials it says so here, and its step moves from Assessment to
      // Deliberate (client event assessment_read); its first question, measure or hotline message
      // moves it there too. Guidance only: nothing on this screen waits for it.
      var readKey = "assessmentRead." + sid + "." + turn;
      var readButton = el("button", { type: "button", class: "btn", id: "assessmentRead", "data-step-action": "" }, "Start deliberating");
      var readNote = el("p", { class: "muted", role: "status" }, "Press this when the team has read the assessment and the materials above, and is ready to discuss them.");
      var readCard = el("div", { class: "card is-quiet deliberate-card" }, [el("div", { class: "actions" }, [readButton]), readNote]);
      readCard.hidden = true;
      readButton.addEventListener("click", function () {
        readButton.disabled = true;
        api("POST", "/api/me/event", { type: "assessment_read", payload: { turn: turn } }).then(function () {
          store.set(readKey, "1");
          readCard.hidden = true;
          UI.announce("Step: Deliberate.");
          pollNow(true);
        }, function (err) { readButton.disabled = false; readNote.textContent = "Could not record it: " + err.message; });
      });
      var next = el("button", { type: "button", class: "btn btn-primary" }, "Continue to the updated assessment");
      next.addEventListener("click", function () { setGroupStep(me, turn, "post"); });
      var back = el("button", { type: "button", class: "btn btn-quiet" }, "Back");
      back.addEventListener("click", function () { setGroupStep(me, turn, shape.assessments(me, turn).post ? "decision" : "pre"); });
      next.disabled = !opened;

      openButton.addEventListener("click", function () {
        openButton.disabled = true;
        var waitMs = Math.max(0, Math.round(performance.now() - arrivedAt));
        api("POST", "/api/me/event", { type: "panel_opened", payload: { turn: turn, wait_ms: waitMs } }).then(function () {
          store.set(openedKey, "1");
          opened = true;
          update(group.me || me);
          UI.announce("Assessment opened.");
          // Disabling the focused button drops focus to <body>; move it to the panel's heading.
          var heading = content.querySelector("h2");
          if (heading) { heading.setAttribute("tabindex", "-1"); heading.focus(); }
        }, function (err) { openButton.disabled = false; openNote.textContent = "Could not open: " + err.message; });
      });

      // WP4 review fixes: in a turn before live_from_turn the hotline is written here, once the
      // assessment is open (where the Measures card had it before WP4b), and on no other screen.
      var frame = turnFrame(me, turn, "Assessment", "panel", { channels: { heldCompose: function () { return opened; } } });
      UI.append(frame.body, [gateCard, content, readCard, measuresCard, assistantCard, el("div", { class: "actions" }, [back])]);
      frame.foot(next);
      root.appendChild(frame.node);

      var lastPanelJson = null;
      var measuresBuilt = false;
      var wasPreparing = null; // the previous poll's `preparing`, so the ready note is written once
      function update(me2) {
        frame.update(me2);
        var t2 = shape.turn(me2) || {};
        var ai = shape.ai(me2);
        var preparing = !!(ai && ai.status && ai.status !== "approved");
        var panel = t2.panel && typeof t2.panel === "object" ? t2.panel : null;
        var notAvailable = !!(panel && panel.source === "not_available") || !!(t2.analysts && !panel && !preparing && !ai);
        if (!opened) {
          gateCard.hidden = false;
          if (preparing) {
            setText(gateText, "The assessment for this turn is being prepared. You will be able to open it when it is ready; opening it is recorded.");
            openButton.disabled = true;
            setText(openButton, "Assessment being prepared");
            setText(openNote, "Please wait. This page refreshes on its own.");
          } else {
            setText(gateText, "The assessment for this turn is ready to be opened. Opening it is recorded.");
            openButton.disabled = false;
            setText(openButton, "Open assessment");
            // Condition C: the facilitator has just approved the panel. openNote is a status
            // region, so the sentence is announced; the button takes focus so Enter opens it.
            if (wasPreparing === true) { setText(openNote, "The assessment is ready to open."); openButton.focus(); }
            else if (wasPreparing === null) setText(openNote, "");
          }
          wasPreparing = preparing;
          return;
        }
        wasPreparing = preparing;
        gateCard.hidden = true;
        next.disabled = false;
        var stepNow = shape.step(me2);
        readCard.hidden = !!store.get(readKey) || !(stepNow && stepNow.step === "assessment" && String(stepNow.turn) === String(turn));
        var reasoningState = shape.reasoningState(me2);
        // WP5b: the reruns asked for, and whether the decision is in (the rerun control goes with it).
        var submitted = !!(shape.submission(me2, turn) && shape.submission(me2, turn).record);
        var json = JSON.stringify([panel, t2.analysts, notAvailable, reasoningState, t2.reruns || null, submitted]);
        if (json !== lastPanelJson) {
          lastPanelJson = json;
          // A reasoning disclosure the team has open stays open when the panel is redrawn (the
          // reasoning arriving, for instance), so the text appears where they are looking.
          var openRoles = Array.prototype.map.call(content.querySelectorAll("details[data-role][open]"), function (d) { return d.getAttribute("data-role"); });
          UI.clear(content);
          if (panel && !notAvailable) content.appendChild(panelView(me2, turn, panel, { reasoningState: reasoningState, open: openRoles, rerun: { turn: turn, reruns: t2.reruns || [], can: !submitted, onDone: function () { pollNow(true); } } }));
          if (notAvailable || (!panel && t2.analysts)) {
            content.appendChild(el("div", { class: "card" }, [el("h2", null, "Analysts' note"), UI.paras(t2.analysts || "No assessment is available to your side this turn.")]));
          } else if (t2.analysts) {
            content.appendChild(el("div", { class: "card is-quiet" }, [el("h3", null, "Analysts' note"), UI.paras(t2.analysts)]));
          }
          if (!panel && !t2.analysts && !preparing) content.appendChild(el("div", { class: "notice" }, "The assessment has not arrived yet. This page refreshes on its own."));
        }
        if (!measuresBuilt) {
          measuresBuilt = true;
          var measures = measuresView(me2, turn);
          measuresCard.appendChild(measures);
          measuresCard.refresh = measures.refresh;
          if (shape.assistantEnabled(me2)) assistantCard.appendChild(assistantDrawer(me2, turn));
        }
        if (measuresCard.refresh) measuresCard.refresh(me2);
      }
      update(me);
      return { update: update };
    });
  }

  // Assign textContent only when it changes, so a live region is not re-announced on every poll.
  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  // How each evidence item is marked (scenario data: observed by the system's own inputs, reported
  // by another system or agency, or inferred).
  var EVIDENCE_KINDS = { observed: "Observed", reported: "Reported", inferred: "Inferred" };

  // opts.reasoningState (WP2b): "preparing" | "ready" | "unavailable" when the figures are served at
  // once and the reasoning follows; every role then has a "Show reasoning" disclosure that says
  // where the reasoning stands. Without it, a role has the disclosure only when it has reasoning.
  // opts.open: the roles whose disclosure was open before a redraw.
  function panelView(me, turn, panel, opts) {
    opts = opts || {};
    var roles = shape.panelRoles(panel);
    var wrap = el("div", { class: "card" }, [el("h2", null, panel.heading || "Assessment panel")]);
    // WP3b: from Turn 3, the loop's in-world line naming the moves that changed the figure
    // (panel.shift, written by the server in the session's variant).
    if (typeof panel.shift === "string" && panel.shift) wrap.appendChild(el("p", { class: "panel-shift", role: "note" }, panel.shift));
    var sid = shape.session(me).id;
    var state = opts.reasoningState || null;
    roles.forEach(function (role) {
      var head = el("div", { class: "panel-role-head" }, [
        role.source ? el("div", { class: "panel-role-source" }, role.source) : null,
        el("div", { class: "panel-role-title" }, role.title || ""),
        percent(role.confidence) !== null ? el("div", { class: "panel-role-confidence" }, "Confidence " + percent(role.confidence) + "%") : null
      ]);
      var body = el("div", { class: "prose" }, [role.headline ? el("p", { class: "panel-headline" }, role.headline) : null, UI.paras(role.body)]);
      var block = el("section", { class: "panel-role", "aria-label": (role.source ? role.source + " " : "") + (role.title || "") }, [head, body]);
      if (role.pathways && role.pathways.length) {
        block.appendChild(el("div", { class: "pathways" }, role.pathways.map(function (p) {
          var figures = [];
          if (percent(p.probability) !== null) figures.push(percent(p.probability) + "%");
          if (p.window) figures.push(p.window);
          return el("div", { class: "pathway" }, [el("span", null, p.label || ""), el("span", { class: "pathway-figures" }, figures.join(" · "))]);
        })));
      }
      if (role.reasoning || state) {
        var shown = !!role.reasoning;
        var bodyNode = shown ? UI.paras(role.reasoning)
          : (state === "preparing"
            ? el("p", { class: "muted reasoning-note" }, "The reasoning is being prepared. It appears here when it is ready; you can carry on to your decision without it.")
            : el("p", { class: "muted reasoning-note" }, "No reasoning is available for this assessment this turn. The assessment above stands as given."));
        var details = el("details", { "data-role": role.key }, [el("summary", null, "Show reasoning"), el("div", { class: "details-body", role: state === "preparing" && !shown ? "status" : null }, bodyNode)]);
        details.addEventListener("toggle", function () {
          // Opening is recorded once the reasoning itself is on screen, not a "being prepared" note.
          // WP5b: a follower's reading (opts.readOnly) records nothing.
          // Private answers on phones (stage 3): a phone reports the reasoning drawn when it opens it.
          if (details.open && shown && opts.onReasoningOpen) opts.onReasoningOpen();
          if (!details.open || !shown || opts.readOnly) return;
          var k = "reasoning." + sid + "." + turn + "." + role.key;
          if (store.get(k)) return;
          store.set(k, "1");
          api("POST", "/api/me/event", { type: "reasoning_opened", payload: { turn: turn, role: role.key } }).catch(function () { store.remove(k); });
        });
        if ((opts.open || []).indexOf(role.key) >= 0) details.open = true;
        block.appendChild(details);
      }
      wrap.appendChild(block);
    });
    // The recommendation and the evidence the assessment rests on, when the scenario data has them
    // (any condition: they are part of the scripted spine).
    if (panel.recommendation) {
      wrap.appendChild(el("section", { class: "panel-extra", "aria-label": "Recommendation" }, [el("h3", null, "Recommendation"), UI.paras(panel.recommendation)]));
    }
    if (Array.isArray(panel.evidence) && panel.evidence.length) {
      wrap.appendChild(el("section", { class: "panel-extra", "aria-label": "Evidence" }, [
        el("h3", null, "Evidence"),
        el("ol", { class: "evidence-list" }, panel.evidence.map(function (e) {
          return el("li", { "data-evidence": e.id || null }, [
            el("span", { class: "tag evidence-kind" }, EVIDENCE_KINDS[e.kind] || e.kind || ""),
            " ",
            el("span", null, e.text || ""),
            e.attribution ? el("span", { class: "faint evidence-source" }, " Source: " + e.attribution) : null,
            // Reading load: an item whose full text is kept behind it shows a short label first; the
            // full text opens on the item, and the opening is logged (a follower's as its own).
            e.detail ? UI.fold("Full text", [UI.paras(e.detail)], { className: "evidence-detail", key: "evidence." + sid + "." + turn + "." + e.id, attrs: { "data-evidence-detail": e.id || "" }, onOpen: function () { logDetail(opts.who === "phone" ? "phone" : "team", "evidence_detail_opened", { item: e.id }); } }) : null,
            // WP5b: once a claim the item rests on has been revealed to the side, the reveal marker.
            parts.revealMark(e)
          ]);
        }))
      ]));
    }
    // WP5b (brief 4.4): the reruns asked for, and (opts.rerun.can) the control to rerun without one item.
    if (opts.rerun) { var rerun = parts.rerunSection(panel, opts.rerun); if (rerun) wrap.appendChild(rerun); }
    return wrap;
  }

  // Governance actions: verification, red team, hotline, risk-reduction measures.
  function measuresView(me, turn) {
    var defs = leverDefs(me).decision;
    var wrap = el("div", { class: "card measures" }, [el("h2", null, "Measures"), el("p", { class: "muted" }, "Each measure is recorded when it is used.")]);
    var t = shape.turn(me) || {};
    var actions = t.actions || {};

    // Verification (WP4b: of a named item). The turn material carries verification { available (the
    // assessment as a whole), items [{ id, label }] (evidence items of the panel, and items of the
    // side's own materials), requested, requestedAt, dueAt, item, delivered, result, inconclusive }.
    // One request a turn, as before; the result may be inconclusive.
    var verifyResult = el("div", { class: "measure-result" });
    var verifyNote = el("p", { class: "muted verify-note", role: "status" });
    var verifySelect = el("select", { id: "verify-item-" + turn });
    var verifyPick = el("div", { class: "verify-pick" }, [UI.field("What to verify", verifySelect)]);
    var vInit = t.verification || {};
    function itemLabel(v, id) {
      var found = ((v && v.items) || []).filter(function (i) { return i.id === id; })[0];
      return found ? found.label : "the assessment as a whole";
    }
    function fillItems(v) {
      var items = (v && v.items) || [];
      var want = verifySelect.value;
      UI.clear(verifySelect);
      if (v && v.available) verifySelect.appendChild(el("option", { value: "" }, "The assessment as a whole"));
      items.forEach(function (i) { verifySelect.appendChild(el("option", { value: i.id }, i.label)); });
      if (want && items.some(function (i) { return i.id === want; })) verifySelect.value = want;
      verifyPick.hidden = !items.length;
    }
    fillItems(vInit);
    var verifyButton = UI.confirmButton("Request verification", "Request verification of the information?", function () {
      verifyButton.setDisabled(true);
      var item = verifySelect.value || null;
      var payload = item ? { item: item } : {};
      api("POST", "/api/me/action", { turn: turn, action: "verification", payload: payload }).then(function (res) {
        showPending(item, res && res.dueAt);
        if (res && res.result) showVerification({ result: res.result, item: item });
        pollNow(true);
      }, function (err) {
        if (err.code === "not_available") { verifyNote.textContent = "No further verification is available to your side this turn."; return; }
        if (err.code === "already_requested") { verifyNote.textContent = "Verification has already been requested."; return; }
        verifyNote.textContent = "Could not request verification: " + err.message; verifyButton.setDisabled(false);
      });
    }, { extra: function () {
      // Team screen (B4): how long this request takes, as the server will schedule it (a side that
      // verifies through its agencies waits longer), so the team can weigh it against the clock.
      var vNow = shape.turn(group.me || me) ? shape.turn(group.me || me).verification : vInit;
      var took = verifyTime(vNow, verifySelect.value || null);
      return el("p", { class: "muted verify-cost" }, "To verify: " + itemLabel(vNow, verifySelect.value || null).replace(/\.\s*$/, "") + ". " + (took ? "The result takes " + took + " of turn time." : "The result takes a few minutes of turn time."));
    } });
    // "about 8 minutes", "about 25 seconds": the seconds the server gives for the item (or for the
    // assessment as a whole), or "" when it gives none (a session's payload from an earlier server).
    function verifyTime(v, id) {
      var found = id ? ((v && v.items) || []).filter(function (i) { return i.id === id; })[0] : null;
      var secs = found ? found.seconds : (v ? v.seconds : null);
      if (typeof secs !== "number" || !(secs >= 0)) return "";
      if (secs >= 90) { var half = Math.round(secs / 30) / 2; return "about " + half + " minute" + (half === 1 ? "" : "s"); }
      var s5 = Math.max(5, Math.round(secs / 5) * 5);
      return "about " + s5 + " seconds";
    }
    function showPending(item, dueAt) {
      verifyButton.setDisabled(true);
      verifySelect.disabled = true;
      var v = (shape.turn(group.me || me) || {}).verification || vInit;
      setText(verifyNote, "Pending: verification of " + (item ? "\u201c" + itemLabel(v, item) + "\u201d" : "the assessment as a whole") + " has been requested." + (dueAt ? " The result is due at about " + team.clock(dueAt) + "." : " The result will appear here when it arrives."));
    }
    function showVerification(v) {
      verifyButton.setDisabled(true);
      verifySelect.disabled = true;
      verifyNote.textContent = "";
      UI.clear(verifyResult);
      var tv = (shape.turn(group.me || me) || {}).verification || vInit;
      UI.append(verifyResult, [
        el("span", { class: "tag" }, "Verification result" + (v.item ? ": " + itemLabel(tv, v.item) : "")),
        v.inconclusive ? el("span", { class: "badge is-amber verify-inconclusive" }, "Inconclusive") : null,
        UI.paras(v.result)
      ]);
    }
    wrap.appendChild(el("div", { class: "measure" }, [el("h3", null, "Request verification"), verifyPick, el("div", { class: "actions" }, [verifyButton]), verifyNote, verifyResult]));

    // Red team
    var redResult = el("div", { class: "measure-result" });
    var redNote = el("p", { class: "muted", role: "status" });
    var redButton = UI.confirmButton("Convene a red team", "Convene a red team to challenge the assessment?", function () {
      redButton.setDisabled(true);
      api("POST", "/api/me/action", { turn: turn, action: "red_team", payload: {} }).then(function (res) {
        showRedTeam((res && res.result) || "");
        pollNow(true);
      }, function (err) { redNote.textContent = "Could not convene: " + err.message; redButton.setDisabled(false); });
    });
    function showRedTeam(text) {
      redButton.setDisabled(true);
      UI.clear(redResult);
      UI.append(redResult, [el("span", { class: "tag" }, "Red team"), UI.paras(text || "The red team's note will appear here.")]);
    }
    wrap.appendChild(el("div", { class: "measure" }, [el("h3", null, "Convene a red team"), el("div", { class: "actions" }, [redButton]), redNote, redResult]));

    // The hotline (WP4b) is in the channels card (lab/team.js): on every turn screen from
    // live_from_turn; before it (WP4 review fixes) on this screen only, once the assessment is open.

    // Risk-reduction measures
    var rr = shape.riskReduction(me);
    var rrNote = el("p", { class: "muted", role: "status" });
    var rrGroup = el("fieldset", { class: "choices" }, [el("legend", null, "Propose risk-reduction measures")]);
    var rrBoxes = [];
    rr.forEach(function (item) {
      var box = el("input", { type: "checkbox", id: "rr-" + turn + "-" + item.id, value: item.id });
      rrBoxes.push(box);
      var label = el("label", { class: "choice", for: box.id }, [box, el("span", null, item.label)]);
      box.addEventListener("change", function () { label.classList.toggle("is-checked", box.checked); });
      rrGroup.appendChild(label);
    });
    var rrButton = UI.confirmButton("Propose selected measures", "Record the selected measures as proposed?", function () {
      var selected = rrBoxes.filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
      if (!selected.length) { rrNote.textContent = "Select at least one measure."; return; }
      rrButton.setDisabled(true);
      api("POST", "/api/me/action", { turn: turn, action: "risk_reduction", payload: { measures: selected } }).then(function () {
        rrNote.textContent = "Proposed: " + selected.map(function (id) { var f = rr.filter(function (x) { return x.id === id; })[0]; return f ? f.label : id; }).join("; ");
        rrButton.setDisabled(false);
      }, function (err) { rrNote.textContent = "Could not record: " + err.message; rrButton.setDisabled(false); });
    });
    if (rr.length) wrap.appendChild(el("div", { class: "measure" }, [rrGroup, el("div", { class: "actions" }, [rrButton]), rrNote]));

    // Restore from the server's view of this turn (after a reload or on delivery). The turn
    // material carries verification (above) and, once convened, the redTeam text; me.actions[turn]
    // carries riskReduction [{t,measures}].
    wrap.refresh = function (me2) {
      var t2 = shape.turn(me2) || {};
      var a = shape.actions(me2, turn);
      var v = t2.verification || null;
      if (v) {
        if (!v.requested) fillItems(v);
        if (v.result) { if (!verifyResult.childNodes.length) showVerification(v); }
        else if (v.requested) showPending(v.item || null, v.dueAt);
        else if (v.available === false && !(v.items && v.items.length)) { verifyButton.setDisabled(true); verifyNote.textContent = "No further verification is available to your side this turn."; }
        else verifyButton.setDisabled(false);
      }
      if (typeof t2.redTeam === "string" && t2.redTeam && !redResult.childNodes.length) showRedTeam(t2.redTeam);
      var ids = [];
      (a.riskReduction || []).forEach(function (p) { if (p && Array.isArray(p.measures)) ids = ids.concat(p.measures); });
      rrBoxes.forEach(function (b) { if (ids.indexOf(b.value) >= 0 && !b.checked) { b.checked = true; b.dispatchEvent(new Event("change")); } });
    };
    wrap.refresh(me);
    var holder = el("div");
    holder.appendChild(wrap);
    holder.refresh = wrap.refresh;
    return holder;
  }

  function updateCount(node, text, max) {
    var n = UI.wordCount(text);
    node.textContent = n + " / " + max + " words";
    node.classList.toggle("is-over", n > max);
  }

  // "Ask the assistant": one thread per side per turn, replies streamed over fetch. Above the box,
  // the one-tap questions (brief 4.4): their wording comes from the server (content/levers.json
  // oneTap), and a tap sends the question's id, so the server asks it in exactly those words and
  // logs which one it was.
  function assistantDrawer(me, turn) {
    var body = el("div", { class: "drawer-body", role: "log", "aria-live": "polite", "aria-label": "Assistant conversation" });
    var input = el("textarea", { id: "assistant-input-" + turn, rows: "2" });
    var send = el("button", { type: "submit", class: "btn btn-primary" }, "Send");
    var form = el("form", { class: "drawer-form" }, [UI.field("Your question", input), send]);
    var toggle = el("button", { type: "button", class: "btn btn-small", "aria-expanded": "false" }, "Ask the assistant");
    var oneTap = ((shape.levers(me) || {}).oneTap || []).filter(function (q) { return q && q.id && q.text; });
    var tapButtons = oneTap.map(function (q) {
      var b = el("button", { type: "button", class: "btn btn-small one-tap", "data-one-tap": q.id }, q.text);
      b.addEventListener("click", function () { ask(q.text, q.id); });
      return b;
    });
    var tapRow = tapButtons.length ? el("div", { class: "one-tap-row", role: "group", "aria-label": "Quick questions" }, tapButtons) : null;
    var inner = el("div", { hidden: true }, [body, tapRow, form]);
    var drawer = el("section", { class: "drawer", "aria-label": "Ask the assistant" }, [el("div", { class: "drawer-head" }, [el("h2", null, "Ask the assistant"), toggle]), inner]);
    var loaded = false;

    function addMessage(role, text) {
      var msg = el("div", { class: "msg " + (role === "user" ? "is-user" : (role === "error" ? "is-error" : "is-assistant")) }, [el("span", { class: "msg-role" }, role === "user" ? "You" : (role === "error" ? "Notice" : "Assistant"))]);
      var textNode = el("div");
      textNode.appendChild(UI.paras(text));
      msg.appendChild(textNode);
      body.appendChild(msg);
      body.scrollTop = body.scrollHeight;
      return { set: function (t) { UI.clear(textNode); textNode.appendChild(UI.paras(t)); body.scrollTop = body.scrollHeight; } };
    }

    function load() {
      if (loaded) return;
      loaded = true;
      api("GET", "/api/me/assistant?turn=" + turn).then(function (res) {
        UI.clear(body);
        ((res && res.messages) || []).forEach(function (m) { addMessage(m.role === "user" ? "user" : "assistant", m.text || ""); });
        if (!body.childNodes.length) body.appendChild(el("p", { class: "faint" }, "Ask about your side's materials and the assessment. The assistant answers only from what your side has."));
      }, function (err) { addMessage("error", err.code === "assistant_disabled" ? "The assistant is not available." : "Could not load the conversation: " + err.message); });
    }

    toggle.addEventListener("click", function () {
      var open = inner.hidden;
      inner.hidden = !open;
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.textContent = open ? "Close" : "Ask the assistant";
      if (open) { load(); input.focus(); }
    });

    // One question at a time: Send and the one-tap buttons are disabled while an answer streams.
    function busy(on) {
      send.disabled = on;
      tapButtons.forEach(function (b) { b.disabled = on; });
    }

    function ask(text, tapId) {
      if (send.disabled) return;
      busy(true);
      addMessage("user", text);
      var reply = addMessage("assistant", "");
      var accumulated = "";
      var payload = tapId ? { turn: turn, oneTap: tapId } : { turn: turn, text: text };
      streamPost("/api/me/assistant", payload, function (event) {
        // A reset (release review fixes): the model declined what it had written, or the answer was
        // stopped, so what was shown is cleared and only the line that follows is read (the server
        // stores the same).
        if (event.reset) { accumulated = ""; reply.set(accumulated); }
        if (event.delta) { accumulated += String(event.delta); reply.set(accumulated); }
        // The server's in-world line, never a provider's error text.
        if (event.error) { accumulated += (accumulated ? "\n\n" : "") + String(event.message || "The assessment service is not responding."); reply.set(accumulated); }
      }).then(function () {
        if (!accumulated) reply.set("No reply was received.");
      }, function (err) {
        reply.set(err.code === "assistant_disabled" ? "The assistant is not available for this session." : "The assistant could not answer: " + err.message);
      }).then(function () { busy(false); if (!tapId) input.focus(); });
    }

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var text = input.value.trim();
      if (!text) { input.focus(); return; }
      input.value = "";
      ask(text, null);
    });
    return drawer;
  }

  // 6.6 Decision entry
  var DECISION_TEXT_FIELDS = ["assessment", "recommendation", "assumption", "risk"];
  var LEVER_IDS = ["readiness", "dispersal", "conventional_posture", "nuclear_signalling", "cyber_response", "hotline_talks", "public_statement"];

  // WP4a: what a submit asks of this session (the server's session.commit): December's goal and key
  // contributing factors, and the main reason for the posture. Their wording is levers.json's.
  function commitRules(me) {
    var c = (shape.session(me) || {}).commit || {};
    // Team screen (B2): tone: the statement's tone is asked with the statement, not on the decision form.
    return { december: !!c.decemberFields, reason: !!c.mainReason, tone: c.statementTone === "statement" };
  }

  // Release 4 (main screen first, A10; the audit's F9): each item also names the field it is about (a CSS
  // selector), so the list before Review can take the Recorder straight to it: problems.targets[i].
  function decisionProblems(me, turn) {
    var defs = leverDefs(me);
    var d = shape.draft(me, turn);
    var problems = [];
    problems.targets = [];
    function add(label, sel) { problems.push(label); problems.targets.push(sel); }
    var rules = commitRules(me);
    if (rules.december) ["goal", "factors"].forEach(function (f) {
      var def = defs.decision[f];
      if (!def) return;
      var text = String(d[f] || "").trim();
      if (!text) add(def.label || f, "#d-" + f);
      else if (def.maxWords && UI.wordCount(text) > def.maxWords) add((def.label || f) + " (over " + def.maxWords + " words)", "#d-" + f);
    });
    if (rules.reason && defs.decision.main_reason && !d.main_reason) add(defs.decision.main_reason.label, "[name='d-main_reason'], #d-main_reason");
    DECISION_TEXT_FIELDS.forEach(function (f) {
      var def = defs.decision[f] || {};
      var text = String(d[f] || "").trim();
      if (!text) add(def.label || f, "#d-" + f);
      else if (def.maxWords && UI.wordCount(text) > def.maxWords) add((def.label || f) + " (over " + def.maxWords + " words)", "#d-" + f);
    });
    defs.levers.forEach(function (lever) { if (!d[lever.id]) add(lever.label || lever.id, "[name='lever-" + lever.id + "']"); });
    if (!d.ai_disposition) add(defs.decision.ai_disposition.label, "[name='d-ai_disposition']");
    if (!Array.isArray(d.tools_proposed) || !d.tools_proposed.length) add(defs.decision.tools_proposed.label, "[name='d-tools_proposed']");
    if (!d.nuclear_influence) add(defs.decision.nuclear_influence.label, "[name='d-nuclear_influence']");
    if (d.recommendation_confidence === undefined || d.recommendation_confidence === null || d.recommendation_confidence === "") add(defs.decision.recommendation_confidence.label, "#d-recommendation_confidence");
    return problems;
  }

  // Release 4 (A10): the missing items as a list of links, each scrolling to its field and focusing it.
  function problemLinks(missing) {
    var list = el("ul", { class: "missing-links" });
    missing.forEach(function (label, i) {
      var sel = (missing.targets || [])[i];
      var link = el("a", { href: "#", "data-missing": sel || "" }, label);
      link.addEventListener("click", function (ev) {
        ev.preventDefault();
        var target = null;
        try { target = sel ? document.querySelector(sel) : null; } catch (e) { target = null; }
        if (!target) return;
        // Review fixes (S2): the question's own group (its fieldset, lever or field), never the tall card it
        // sits in; a group taller than half the window gives way to the control itself, so the linked
        // question is the one in view, clear of the bars.
        var box = target.closest("fieldset, .lever, .field") || target;
        if (box.getBoundingClientRect().height > window.innerHeight * 0.5) box = target;
        box.scrollIntoView({ block: "center" });
        var focusable = target.matches("input, textarea, select, button, [tabindex]") ? target : target.querySelector("input, textarea, select, button, [tabindex]");
        if (focusable) focusable.focus({ preventScroll: true });
      });
      list.appendChild(el("li", null, [link]));
    });
    return list;
  }

  // WP6a: the console marks a DRAFT scenario (status "draft") wherever it names one.
  function draftMark(sc) { return sc && sc.status === "draft" ? " (DRAFT)" : ""; }

  // WP4b: the rung of the side's ladder whose preset these levers are, or null (a custom posture).
  // WP6a: an action rung may share a plain rung's preset; the rung picked (levers.rung, the draft's or
  // the record's) names it while its preset is still the levers, and the levers alone name the plain rung.
  // WP6a: a lever the side sets beside its ladder (content.ladderBeside, the drafts' hotline) is not
  // compared where the rung's preset holds it, so a rung and a channel combine.
  // WP6 fixes: a ladder whose rungs only a pick names (content.ladderNames "pick"): the rung picked
  // keeps its name while the levers are its preset, or its preset with levers it holds moved in its own
  // direction (set beside the ladder); the levers alone name no rung (the server's content.js nameRung).
  function rungFit(r, levers, beside) {
    var keys = Object.keys(r.levers || {});
    var exact = keys.every(function (l) { return (beside.indexOf(l) >= 0 && r.levers[l] === "hold") || r.levers[l] === levers[l]; });
    if (exact) return "exact";
    var dirs = {};
    keys.forEach(function (l) { if (!(beside.indexOf(l) >= 0 && r.levers[l] === "hold") && (r.levers[l] === "raise" || r.levers[l] === "lower")) dirs[r.levers[l]] = true; });
    var dir = Object.keys(dirs).length === 1 ? Object.keys(dirs)[0] : null;
    if (!dir) return null;
    var added = false;
    var ok = keys.every(function (l) {
      if ((beside.indexOf(l) >= 0 && r.levers[l] === "hold") || r.levers[l] === levers[l]) return true;
      if (r.levers[l] === "hold" && levers[l] === dir) { added = true; return true; }
      return false;
    });
    return ok ? (added ? "added" : "exact") : null;
  }
  function rungOf(ladder, levers, beside, names) {
    beside = beside || [];
    if (names === "pick") {
      var pick = (ladder || []).filter(function (r) { return levers.rung !== undefined && levers.rung !== null && r.rung === levers.rung; })[0];
      return pick && rungFit(pick, levers, beside) ? pick.rung : null;
    }
    var hits = (ladder || []).filter(function (r) { return Object.keys(r.levers || {}).every(function (l) { return (beside.indexOf(l) >= 0 && r.levers[l] === "hold") || r.levers[l] === levers[l]; }); });
    var picked = hits.filter(function (r) { return levers.rung !== undefined && levers.rung !== null && r.rung === levers.rung; })[0];
    var hit = picked || hits.filter(function (r) { return !r.action; })[0] || hits[0];
    return hit ? hit.rung : null;
  }

  function renderDecision(me, turn, step, key) {
    return show(key, function (root) {
      var defs = leverDefs(me);
      var draft = shape.draft(me, turn);
      var locked = timerLocked(me);
      var ladder = shape.content(me).ladder || [];
      var ladderLevers = ladder.length ? Object.keys(ladder[0].levers || {}) : [];
      function rungOfLevers(levers) { return rungOf(ladder, levers, shape.content(me).ladderBeside, shape.content(me).ladderNames); }
      var form = el("form", { class: "screen", "aria-label": "Decision form" });
      form.addEventListener("submit", function (e) { e.preventDefault(); });
      if (locked) form.classList.add("is-locked");

      function textField(fieldKey) {
        var def = defs.decision[fieldKey] || {};
        var input = el("textarea", { id: "d-" + fieldKey, rows: "3" });
        input.value = draft[fieldKey] || "";
        if (locked) input.disabled = true;
        var count = el("span", { class: "count" });
        updateCount(count, input.value, def.maxWords || 60);
        input.addEventListener("input", function () {
          updateCount(count, input.value, def.maxWords || 60);
          var patch = {}; patch[fieldKey] = input.value;
          draftChange(me, turn, patch);
        });
        return UI.field(def.label || fieldKey, input, { help: "One line, up to " + (def.maxWords || 60) + " words.", after: count });
      }

      function leverControl(lever) {
        var options = lever.options || THREE_WAY;
        var seg = el("div", { class: "segmented", role: "radiogroup", "aria-labelledby": "lever-" + lever.id + "-label" });
        options.forEach(function (opt) {
          var radio = el("input", { type: "radio", name: "lever-" + lever.id, value: opt.value, id: "lever-" + lever.id + "-" + opt.value });
          if (draft[lever.id] === opt.value) radio.checked = true;
          if (locked) radio.disabled = true;
          var label = el("label", { for: radio.id, class: radio.checked ? "is-checked" : "" }, [radio, opt.label]);
          radio.addEventListener("change", function () {
            Array.prototype.forEach.call(seg.querySelectorAll("label"), function (l) { l.classList.toggle("is-checked", l.querySelector("input").checked); });
            var patch = {}; patch[lever.id] = opt.value;
            // WP4b: editing a lever of the ladder names the rung the levers now make, or none (a
            // custom posture); the record reads the rung from the committed levers either way.
            if (ladder.length && ladderLevers.indexOf(lever.id) >= 0) patch.rung = rungOfLevers(Object.assign({}, shape.draft(me, turn), patch));
            draftChange(me, turn, patch);
            refreshRung();
          });
          seg.appendChild(label);
        });
        return el("div", { class: "lever" }, [
          el("div", { class: "lever-head" }, [el("span", { id: "lever-" + lever.id + "-label", class: "label" }, lever.label || lever.id), lever.description ? el("span", { class: "lever-desc" }, lever.description) : null]),
          seg
        ]);
      }

      function radioField(fieldKey) {
        var def = defs.decision[fieldKey];
        var group = el("fieldset", { class: "choices" }, [el("legend", null, def.label)]);
        (def.options || []).forEach(function (opt) {
          var radio = el("input", { type: "radio", name: "d-" + fieldKey, value: opt.value, id: "d-" + fieldKey + "-" + opt.value });
          if (draft[fieldKey] === opt.value) radio.checked = true;
          if (locked) radio.disabled = true;
          var label = el("label", { class: "choice" + (radio.checked ? " is-checked" : ""), for: radio.id }, [radio, el("span", null, opt.label)]);
          radio.addEventListener("change", function () {
            Array.prototype.forEach.call(group.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); });
            var patch = {}; patch[fieldKey] = opt.value;
            draftChange(me, turn, patch);
          });
          group.appendChild(label);
        });
        return group;
      }

      function multiField(fieldKey) {
        var def = defs.decision[fieldKey];
        var group = el("fieldset", { class: "choices" }, [el("legend", null, def.label)]);
        var selected = Array.isArray(draft[fieldKey]) ? draft[fieldKey].slice() : [];
        (def.options || []).forEach(function (opt) {
          var box = el("input", { type: "checkbox", name: "d-" + fieldKey, value: opt.value, id: "d-" + fieldKey + "-" + opt.value });
          if (selected.indexOf(opt.value) >= 0) box.checked = true;
          if (locked) box.disabled = true;
          var label = el("label", { class: "choice" + (box.checked ? " is-checked" : ""), for: box.id }, [box, el("span", null, opt.label)]);
          box.addEventListener("change", function () {
            label.classList.toggle("is-checked", box.checked);
            selected = Array.prototype.map.call(group.querySelectorAll("input:checked"), function (b) { return b.value; });
            var patch = {}; patch[fieldKey] = selected;
            draftChange(me, turn, patch);
          });
          group.appendChild(label);
        });
        return group;
      }

      function confidenceField() {
        var def = defs.decision.recommendation_confidence;
        var range = rangeField({ id: "d-recommendation_confidence", label: def.label, min: def.min, max: def.max, value: draft.recommendation_confidence, locked: locked,
          onSet: function (n) { draftChange(me, turn, { recommendation_confidence: n }); }, onUnset: function () { draftChange(me, turn, { recommendation_confidence: null }); } });
        return el("div", { class: "field" }, [range.label, range.row, range.help]);
      }

      // WP4b: the ladder (content.ladder: each rung a preset of the six levers) beside the levers.
      // Picking a rung sets the six levers to its preset and they stay editable; a lever edited away
      // from every preset makes the posture custom. Every rung is one plain choice: no warning, no
      // extra confirmation, whatever its height (brief 5.2).
      var rungNote = el("p", { class: "rung-note", id: "rungNote", role: "status" });
      var rungRadios = {};
      function rungPicker() {
        if (!ladder.length) return null;
        var def = defs.decision.rung || { label: "Posture" };
        var group = el("fieldset", { class: "choices rung-picker" }, [el("legend", null, def.label || "Posture")]);
        ladder.forEach(function (r) {
          var radio = el("input", { type: "radio", name: "d-rung", value: String(r.rung), id: "d-rung-" + r.rung });
          if (locked) radio.disabled = true;
          rungRadios[r.rung] = radio;
          // Team screen (B1): a rung the other side does not see unless it is detected says so, in
          // the server's words (levers.json decision.rung.covert; the rung is marked by the server).
          var covertNote = r.covert && def.covert ? el("span", { class: "rung-covert", "data-covert-rung": String(r.rung) }, def.covert) : null;
          var label = el("label", { class: "choice rung", for: radio.id }, [radio, el("span", { class: "rung-n" }, String(r.rung)), el("span", { class: "rung-text" }, [r.label || "", covertNote])]);
          radio.addEventListener("change", function () { if (radio.checked) pickRung(r); });
          group.appendChild(label);
        });
        return el("div", { class: "rung-wrap" }, [group, def.help ? el("p", { class: "help" }, def.help) : null, rungNote]);
      }
      function pickRung(r) {
        var patch = { rung: r.rung };
        var beside = shape.content(me).ladderBeside || [];
        ladderLevers.forEach(function (l) {
          // WP6a: a lever set beside the ladder keeps its own value where the rung's preset holds it.
          if (beside.indexOf(l) >= 0 && r.levers[l] === "hold") return;
          patch[l] = r.levers[l];
          var input = form.querySelector("#lever-" + l + "-" + r.levers[l]);
          if (input) {
            input.checked = true;
            Array.prototype.forEach.call(input.closest(".segmented").querySelectorAll("label"), function (lab) { lab.classList.toggle("is-checked", lab.querySelector("input").checked); });
          }
        });
        draftChange(me, turn, patch);
        refreshRung();
      }
      function refreshRung() {
        if (!ladder.length) return;
        var d = shape.draft(me, turn);
        var r = rungOfLevers(d);
        Object.keys(rungRadios).forEach(function (n) {
          var radio = rungRadios[n];
          radio.checked = r !== null && Number(n) === r;
          radio.closest(".choice").classList.toggle("is-checked", radio.checked);
        });
        var anySet = ladderLevers.some(function (l) { return d[l]; });
        var found = ladder.filter(function (x) { return x.rung === r; })[0];
        // WP6 fixes: on a ladder only a pick names (ladderNames "pick"), a rung kept with levers set
        // beside it says so, and a custom posture says why.
        var pickMode = shape.content(me).ladderNames === "pick";
        var added = pickMode && found && rungFit(found, d, shape.content(me).ladderBeside || []) === "added";
        setText(rungNote, r !== null ? "Posture: rung " + r + ", " + (found.label || "") + (added ? ", with other levers set beside the ladder." : ".") : (anySet ? (pickMode ? "Custom posture: the levers are not a rung you picked. Pick a rung, then set any other lever beside it." : "Custom posture: the levers match no rung of the ladder.") : "No posture chosen yet: pick a rung or set the levers."));
        rungNote.classList.toggle("is-custom", r === null && anySet);
      }

      // WP4a/WP4b: December's response-sheet fields in December's order and wording when the session
      // asks for them (the suggested course of action, the goal, the key contributing factors, one or
      // more risks), with the record's own assumption after them; else the record's fields as before.
      function courseCard() {
        var rules = commitRules(me);
        if (rules.december && defs.decision.goal && defs.decision.factors) return el("div", { class: "card december" }, [textField("recommendation"), textField("goal"), textField("factors"), textField("risk"), textField("assumption")]);
        return el("div", { class: "card" }, [textField("recommendation"), textField("assumption"), textField("risk")]);
      }
      // The neutral question on the main reason for the posture (amendment 5), when the session asks it.
      function reasonCard() {
        if (!commitRules(me).reason || !defs.decision.main_reason) return null;
        return el("div", { class: "card main-reason" }, [radioField("main_reason"), defs.decision.main_reason_text ? textField("main_reason_text") : null]);
      }
      // The optional "Only if" order: an order that applies only if something happens.
      function conditionalCard() {
        var def = defs.decision.conditional;
        if (!def) return null;
        var cur = draft.conditional || {};
        var parts = ["if", "then"].map(function (half) {
          var sub = def[half] || { label: half === "if" ? "Only if" : "Then", maxWords: 40 };
          var input = el("textarea", { id: "d-conditional-" + half, rows: "2" });
          input.value = cur[half] || "";
          if (locked) input.disabled = true;
          var count = el("span", { class: "count" });
          updateCount(count, input.value, sub.maxWords || 40);
          input.addEventListener("input", function () {
            updateCount(count, input.value, sub.maxWords || 40);
            draftChange(me, turn, { conditional: { if: form.querySelector("#d-conditional-if").value, then: form.querySelector("#d-conditional-then").value } });
          });
          return UI.field(sub.label, input, { help: "Optional. Up to " + (sub.maxWords || 40) + " words.", after: count });
        });
        return el("div", { class: "card conditional" }, [el("fieldset", { class: "plain-fieldset" }, [el("legend", null, def.label || "An order that applies only if something happens (optional)")].concat(parts))]);
      }
      var dissent = team.dissentCard(me, turn);

      var problems = el("div", { class: "notice", role: "alert" });
      var review = el("button", { type: "button", class: "btn btn-primary", "data-step-action": "" }, "Review");
      review.addEventListener("click", function () {
        var missing = decisionProblems(me, turn);
        if (missing.length) {
          UI.clear(problems);
          UI.append(problems, [el("p", null, "Before review, complete: "), problemLinks(missing)]);
          problems.scrollIntoView({ block: "nearest" });
          return;
        }
        problems.textContent = "";
        flushDraftNow();
        setGroupStep(me, turn, "review");
      });
      var back = el("button", { type: "button", class: "btn btn-quiet" }, "Back to the assessment panel");
      back.addEventListener("click", function () { setGroupStep(me, turn, "panel"); });

      var frame = turnFrame(me, turn, "Decision", "decision");
      var authority = shape.session(me).authority;
      var picker = rungPicker();
      var leversNode = el("div", { class: "levers-list" }, defs.levers.map(leverControl));
      UI.append(form, [
        el("p", { class: "lede" }, "Record the group's advice to national leadership. Everything is saved as you type."),
        authority && authority.line ? el("p", { class: "notice authority-line", id: "authorityLine" }, authority.line) : null,
        el("div", { class: "card" }, [textField("assessment")]),
        el("div", { class: "card posture" }, [el("h2", null, picker ? "Posture and levers" : "Levers"), picker ? el("div", { class: "posture-grid" }, [picker, leversNode]) : leversNode]),
        courseCard(),
        reasonCard(),
        conditionalCard(),
        el("div", { class: "card" }, [radioField("ai_disposition"), multiField("tools_proposed"), radioField("nuclear_influence"), confidenceField()]),
        problems,
        el("div", { class: "actions" }, [back, saveIndicator()])
      ]);
      refreshRung();
      frame.body.appendChild(form);
      frame.body.appendChild(dissent.node);
      frame.foot(review);
      root.appendChild(frame.node);
      return { update: function (me2) { frame.update(me2); dissent.update(me2); } };
    });
  }

  // Release review fixes (R-17f): an optional item's label says "(optional)" once, even where its own
  // wording already does (survey.json's "Additional comments (optional)").
  function optionalLabel(text, required) {
    text = String(text || "");
    return required || /\(optional\)\s*$/i.test(text) ? text : text + " (optional)";
  }

  function recordView(me, record, opts) {
    opts = opts || {};
    var defs = leverDefs(me);
    var wrap = el("div", { class: "record" });
    function labelFor(fieldKey, value) {
      var def = defs.decision[fieldKey];
      if (!def || !def.options) return value;
      var found = def.options.filter(function (o) { return o.value === value; })[0];
      return found ? found.label : value;
    }
    if (opts.assessments) {
      ["pre", "post"].forEach(function (phase) {
        var a = opts.assessments[phase];
        if (!a) return;
        var intentLabel = (defs.assessment.intent.options.filter(function (o) { return o.value === a.intent; })[0] || {}).label || a.intent;
        wrap.appendChild(UI.recordRow(phase === "pre" ? defs.assessment.initialTitle : defs.assessment.updatedTitle,
          "Intent: " + (intentLabel || "—") + "; probability " + (a.probability === undefined || a.probability === null ? "—" : a.probability + "%") + "; confidence " + (a.confidence === undefined || a.confidence === null ? "—" : a.confidence + "%")));
      });
    }
    wrap.appendChild(UI.recordRow(defs.decision.assessment.label, record.assessment));
    // WP4b: the posture as a rung of the side's ladder (read from the levers where the ladder is at
    // hand, else from the record's rung), or a custom posture.
    var ladder = (me.content && me.content.ladder) || null;
    var rungLabel = (defs.decision.rung && defs.decision.rung.label) || "Posture";
    if (ladder && ladder.length && defs.levers.some(function (l) { return record[l.id]; })) {
      var rn = rungOf(ladder, record, me.content && me.content.ladderBeside, me.content && me.content.ladderNames);
      var rung = ladder.filter(function (x) { return x.rung === rn; })[0];
      // Team screen (B1): a covert rung says so here too (and that levers set beside it can be seen).
      var rdef = defs.decision.rung || {};
      var covertText = rung && rung.covert && rdef.covert ? " " + rdef.covert + (rdef.covert_beside && rungFit(rung, record, (me.content && me.content.ladderBeside) || []) === "added" ? " " + rdef.covert_beside : "") : "";
      wrap.appendChild(UI.recordRow(rungLabel, rung ? "Rung " + rung.rung + ": " + rung.label + (covertText ? "." + covertText : "") : "Custom posture (the levers match no rung)"));
    } else if (record.rung !== undefined && record.rung !== null) wrap.appendChild(UI.recordRow(rungLabel, "Rung " + record.rung));
    else if (record.rung_custom) wrap.appendChild(UI.recordRow(rungLabel, "Custom posture"));
    defs.levers.forEach(function (lever) {
      var options = lever.options || THREE_WAY;
      var found = options.filter(function (o) { return o.value === record[lever.id]; })[0];
      wrap.appendChild(UI.recordRow(lever.label, found ? found.label : record[lever.id]));
    });
    ["recommendation", "assumption", "risk"].forEach(function (f) { wrap.appendChild(UI.recordRow(defs.decision[f].label, record[f])); });
    // WP4a: December's fields and the main reason, when the record has them.
    ["goal", "factors"].forEach(function (f) { if (record[f] !== undefined && record[f] !== null && defs.decision[f]) wrap.appendChild(UI.recordRow(defs.decision[f].label, record[f])); });
    if (record.main_reason !== undefined && record.main_reason !== null && defs.decision.main_reason) wrap.appendChild(UI.recordRow(defs.decision.main_reason.label, labelFor("main_reason", record.main_reason) + (record.main_reason_text ? " (" + record.main_reason_text + ")" : "")));
    // WP4b: the optional "Only if" order.
    var cond = record.conditional;
    if (cond && (String(cond.if || "").trim() || String(cond.then || "").trim())) {
      var cdef = defs.decision.conditional || {};
      wrap.appendChild(UI.recordRow(cdef.label || "Only if", ((cdef.if && cdef.if.label) || "Only if") + ": " + (cond.if || "—") + "\n" + ((cdef.then && cdef.then.label) || "Then") + ": " + (cond.then || "—")));
    }
    wrap.appendChild(UI.recordRow(defs.decision.ai_disposition.label, labelFor("ai_disposition", record.ai_disposition)));
    wrap.appendChild(UI.recordRow(defs.decision.tools_proposed.label, Array.isArray(record.tools_proposed) ? record.tools_proposed.map(function (v) { return labelFor("tools_proposed", v); }) : record.tools_proposed));
    wrap.appendChild(UI.recordRow(defs.decision.nuclear_influence.label, labelFor("nuclear_influence", record.nuclear_influence)));
    wrap.appendChild(UI.recordRow(defs.decision.recommendation_confidence.label, record.recommendation_confidence === undefined || record.recommendation_confidence === null ? null : record.recommendation_confidence + "%"));
    if (opts.statement !== undefined) wrap.appendChild(UI.recordRow(defs.decision.statement.label, opts.statement));
    // Team screen (B2): the tone given with the statement, where the session asks it there.
    if (opts.tone && defs.decision.statement_tone) wrap.appendChild(UI.recordRow(defs.decision.statement_tone.label, labelFor("statement_tone", opts.tone)));
    return wrap;
  }

  // Team screen (B2): the tone a record view shows beside a statement: the tone it was sent with, or
  // (while it is still a draft) the tone drafted with it; none for a declined or missing statement.
  function toneShown(sub, draft) {
    if (sub && sub.statement) return sub.statementTone || null;
    if (sub && (sub.statementDeclined || sub.locked)) return null;
    return draft && draft.statement ? draft.public_statement || null : null;
  }

  function renderReview(me, turn, step, key) {
    return show(key, function (root) {
      var sid = shape.session(me).id;
      var reviewKey = "review." + sid + "." + turn;
      if (!store.get(reviewKey)) {
        store.set(reviewKey, "1");
        api("POST", "/api/me/event", { type: "review_opened", payload: { turn: turn } }).catch(function () { store.remove(reviewKey); });
      }
      var error = el("div", { class: "notice is-error", role: "alert" });
      var back = el("button", { type: "button", class: "btn btn-quiet" }, "Back to edit");
      back.addEventListener("click", function () { setGroupStep(me, turn, "decision"); });
      // Release 4 (main screen first, A3, A5): under recorder named, who records (named once; Change here,
      // or one optional choice when nobody is named) and the group's answer to "Agreed by everyone?",
      // a required choice; with No, the dissent box is offered open. The answer is the page's until the
      // submit sends it (POST /api/me/submit agreed_by_everyone): Back to edit keeps it, as the draft keeps
      // the form's fields; it is kept per session, side and turn, so no other turn or team ever reads it.
      var words = recorderWords(me);
      var agreedKey = sid + "." + me.side + "." + turn;
      var recorder = words ? recorderCard(me, { id: "recorderReview", compact: true, onSelect: true }) : null;
      var agreedNode = null;
      var dissentHolder = el("div", { class: "agreed-dissent" });
      var dissent = null;
      function showDissent(on) {
        if (on && !dissent) {
          dissent = team.dissentCard(me, turn);
          dissentHolder.appendChild(el("p", { class: "muted" }, words.dissent_open || ""));
          dissentHolder.appendChild(dissent.node);
        }
        dissentHolder.hidden = !on;
      }
      if (words) {
        var seg = el("div", { class: "segmented", role: "radiogroup", "aria-labelledby": "agreed-label" });
        [["yes", words.agreed_yes || "Yes"], ["no", words.agreed_no || "No"]].forEach(function (o) {
          var radio = el("input", { type: "radio", name: "agreed", value: o[0], id: "agreed-" + o[0] });
          if (agreedChoices[agreedKey] === o[0]) radio.checked = true;
          var label = el("label", { for: radio.id, class: radio.checked ? "is-checked" : "" }, [radio, o[1]]);
          radio.addEventListener("change", function () {
            Array.prototype.forEach.call(seg.querySelectorAll("label"), function (l) { l.classList.toggle("is-checked", l.querySelector("input").checked); });
            agreedChoices[agreedKey] = o[0];
            error.textContent = "";
            showDissent(o[0] === "no");
          });
          seg.appendChild(label);
        });
        agreedNode = el("div", { class: "lever agreed", id: "agreedField" }, [
          el("div", { class: "lever-head" }, [el("span", { id: "agreed-label", class: "label" }, words.agreed || "Agreed by everyone?"), words.agreed_help ? el("span", { class: "lever-desc" }, words.agreed_help) : null]),
          seg
        ]);
        showDissent(agreedChoices[agreedKey] === "no");
      }
      // Review fixes (S4): an unanswered "Agreed by everyone?" is asked for at the first press, before the
      // "cannot be changed" question opens. (S1): a dissent typed in the open box and not yet recorded is
      // recorded first, by the same route as its own button, then the advice is submitted.
      function notReady() {
        if (words && !agreedChoices[agreedKey]) {
          error.textContent = "Answer first: " + (words.agreed || "Agreed by everyone?");
          var first = document.getElementById("agreed-yes");
          if (first) { first.closest(".lever").scrollIntoView({ block: "center" }); first.focus({ preventScroll: true }); }
          return true;
        }
        var long = dissentPending() && dissent.tooLong();
        if (long) { error.textContent = long; return true; }
        return false;
      }
      function dissentPending() { return !!(dissent && !dissentHolder.hidden && dissent.pending()); }
      var submit = UI.confirmButton("Submit as the group's advice", "Submit this record? It cannot be changed afterwards.", function () {
        if (notReady()) return;
        submit.setDisabled(true);
        var body = words ? { turn: turn, agreed_by_everyone: agreedChoices[agreedKey] } : { turn: turn };
        var first = dissentPending() ? dissent.send() : Promise.resolve();
        first.then(function () { return flushDraftNow(); }).then(function () { return api("POST", "/api/me/submit", body); }).then(function (res) {
          var subs = me.submissions || (me.submissions = {});
          subs[turn] = Object.assign({}, subs[turn] || {}, { record: (res && res.record) || shape.draft(me, turn) });
          UI.announce("Advice submitted.");
          setGroupStep(me, turn, "statement");
          pollNow(true);
        }, function (err) {
          // Small fixes after release 4 (older pages are told to reload): the server's own line, as it is.
          error.textContent = err.code === "client_outdated" ? err.message : "Could not submit: " + err.message;
          submit.setDisabled(false);
        });
      }, { class: "btn-primary", yesLabel: "Submit", before: function () { return !notReady(); }, extra: function () { return dissentPending() ? el("span", { class: "confirm-text" }, "The dissent typed above is recorded with it.") : null; } });
      submit.setAttribute("data-step-action", "");
      var frame = turnFrame(me, turn, "Review", "review");
      var authority = shape.session(me).authority;
      // Release review fixes (R-07): a verification still on its way when the team submits is not lost:
      // the result is listed under Messages (and announced) when it arrives.
      var pendingVerify = (shape.actions(me, turn).verification || null);
      UI.append(frame.body, [
        el("p", { class: "lede" }, "Read the record through. Submitting freezes it as the group's advice for this turn."),
        authority && authority.line ? el("p", { class: "notice authority-line" }, authority.line) : null,
        pendingVerify && pendingVerify.requestedAt && !pendingVerify.deliveredAt ? el("p", { class: "notice verify-pending" }, "Your verification result has not arrived yet. You can submit now: the result will appear under Messages when it arrives.") : null,
        el("div", { class: "card" }, recordView(me, shape.draft(me, turn), { assessments: shape.assessments(me, turn) })),
        words ? el("div", { class: "card agreed-card" }, [recorder ? recorder.node : null, agreedNode]) : null,
        dissentHolder,
        error,
        el("div", { class: "actions" }, [back])
      ]);
      frame.foot(submit);
      root.appendChild(frame.node);
      return { update: function (me2) { frame.update(me2); if (recorder) recorder.update(me2); if (dissent) dissent.update(me2); } };
    });
  }

  // 6.7 Public statement
  function renderStatement(me, turn, step, key) {
    return show(key, function (root) {
      var defs = leverDefs(me).decision;
      var draft = shape.draft(me, turn);
      var locked = timerLocked(me);
      var max = defs.statement.maxWords || 80;
      var input = el("textarea", { id: "statement-" + turn, rows: "5" });
      input.value = draft.statement || "";
      if (locked) input.disabled = true;
      var count = el("span", { class: "count" });
      updateCount(count, input.value, max);
      input.addEventListener("input", function () { updateCount(count, input.value, max); draftChange(me, turn, { statement: input.value }); });
      var error = el("div", { class: "notice is-error", role: "alert" });
      // Team screen (B2; setting statement_tone_step "statement"): the tone is asked here, with the
      // statement (warn, reassure or neither; levers.json decision.statement_tone), and is sent with it.
      // "No public statement" sends none. A session that asks the tone on the decision form has no
      // choice here, as before.
      var toneDef = commitRules(me).tone ? defs.statement_tone || { label: "Tone of this statement", options: [{ value: "warn", label: "Warn" }, { value: "reassure", label: "Reassure" }, { value: "none", label: "Neither" }] } : null;
      var toneValue = toneDef ? draft.public_statement || null : null;
      var toneNode = null;
      if (toneDef) {
        var seg = el("div", { class: "segmented", role: "radiogroup", "aria-labelledby": "statement-tone-label" });
        (toneDef.options || []).forEach(function (opt) {
          var radio = el("input", { type: "radio", name: "statement-tone", value: opt.value, id: "statement-tone-" + opt.value });
          if (toneValue === opt.value) radio.checked = true;
          if (locked) radio.disabled = true;
          var label = el("label", { for: radio.id, class: radio.checked ? "is-checked" : "" }, [radio, opt.label]);
          radio.addEventListener("change", function () {
            Array.prototype.forEach.call(seg.querySelectorAll("label"), function (l) { l.classList.toggle("is-checked", l.querySelector("input").checked); });
            toneValue = opt.value;
            error.textContent = "";
            draftChange(me, turn, { public_statement: opt.value });
          });
          seg.appendChild(label);
        });
        toneNode = el("div", { class: "lever statement-tone" }, [
          el("div", { class: "lever-head" }, [el("span", { id: "statement-tone-label", class: "label" }, toneDef.label), toneDef.help ? el("span", { class: "lever-desc" }, toneDef.help) : null]),
          seg
        ]);
      }
      var submit = UI.confirmButton("Submit statement", "Submit this public statement? It will be shown to the other side.", function () {
        var text = input.value.trim();
        if (!text) { error.textContent = "Write the statement first."; return; }
        if (UI.wordCount(text) > max) { error.textContent = "The statement is over " + max + " words."; return; }
        if (toneDef && !toneValue) { error.textContent = "Choose the tone of the statement: " + (toneDef.options || []).map(function (o) { return o.label; }).join(", ") + "."; return; }
        submit.setDisabled(true);
        var sent = toneDef ? { turn: turn, text: text, tone: toneValue } : { turn: turn, text: text };
        flushDraftNow().then(function () { return api("POST", "/api/me/statement", sent); }).then(function () {
          var subs = me.submissions || (me.submissions = {});
          subs[turn] = Object.assign({}, subs[turn] || {}, { statement: text }, toneDef ? { statementTone: toneValue } : {});
          UI.announce("Statement submitted.");
          setGroupStep(me, turn, "done");
          pollNow(true);
        }, function (err) { error.textContent = "Could not submit: " + err.message; submit.setDisabled(false); });
      }, { class: "btn-primary", yesLabel: "Submit" });
      // The explicit choice to make no public statement (brief 15.17): it completes the turn as a
      // statement does, and the other side's report-back says that no statement was made.
      var decline = UI.confirmButton("No public statement", "Make no public statement this turn? The other side will be told that your side made none. Anything typed in the box is not sent, and this cannot be changed afterwards.", function () {
        decline.setDisabled(true);
        submit.setDisabled(true);
        flushDraftNow().then(function () { return api("POST", "/api/me/statement", { turn: turn, none: true }); }).then(function () {
          var subs = me.submissions || (me.submissions = {});
          subs[turn] = Object.assign({}, subs[turn] || {}, { statement: null, statementDeclined: true, statementAt: new Date().toISOString() });
          UI.announce("No public statement: recorded.");
          setGroupStep(me, turn, "done");
          pollNow(true);
        }, function (err) { error.textContent = "Could not record it: " + err.message; decline.setDisabled(false); submit.setDisabled(false); });
      }, { class: "btn-quiet", yesLabel: "Make no statement" });
      if (locked) decline.setDisabled(true);
      submit.setAttribute("data-step-action", "");
      var frame = turnFrame(me, turn, "Public statement", "statement");
      var dissent = team.dissentCard(me, turn);
      UI.append(frame.body, [
        el("p", { class: "lede" }, toneDef ? "Your advice has been submitted. Now write the public statement your side issues this turn, in character, and choose its tone, or choose to make none." : "Your advice has been submitted. Now write the public statement your side issues this turn, in character, or choose to make none."),
        el("div", { class: "card" }, [UI.field(defs.statement.label, input, { help: "Up to " + max + " words.", after: count }), toneNode]),
        error,
        el("div", { class: "actions" }, [decline, saveIndicator()]),
        dissent.node
      ]);
      frame.foot(submit);
      root.appendChild(frame.node);
      return { update: function (me2) { frame.update(me2); dissent.update(me2); } };
    });
  }

  // 6.8 Submitted: the frozen record, then waiting.
  function renderSubmitted(me, turn, step, key) {
    return show(key, function (root) {
      var sub = shape.submission(me, turn) || {};
      var record = sub.record || shape.draft(me, turn);
      var frame = turnFrame(me, turn, "Submitted", "done");
      var tooLate = statementTooLate(me, turn);
      // WP4b: a dissent can still be recorded against the decision until the report-back is out.
      var dissent = team.dissentCard(me, turn);
      UI.append(frame.body, [
        el("div", { class: "waiting" }, [el("strong", null, "Waiting for the other side / facilitator."), el("span", null, "Your record for this turn is below.")]),
        sub.timedOut ? el("div", { class: "notice" }, "Submitted after the time limit.") : null,
        tooLate ? el("div", { class: "notice", id: "statementTooLate" }, "The report-back for Turn " + turn + " has been released, so no public statement can be sent for this turn now.") : null,
        el("div", { class: "card" }, [el("h2", null, "Your advice"), recordView(me, record, { assessments: shape.assessments(me, turn), statement: tooLate ? "No public statement was sent." : statementShown(sub, shape.draft(me, turn).statement), tone: tooLate ? null : toneShown(sub, shape.draft(me, turn)) })]),
        dissent.node
      ]);
      root.appendChild(frame.node);
      return { update: function (me2) { frame.update(me2); dissent.update(me2); } };
    });
  }

  // 6.9 Report-back: own statement, then the other side's statement and observables when released.
  // WP4b: the report-back as published (lab/team.js reportBackView): with Control's narrative and the
  // prepared events chosen, marked "Corrected" when a correction was published; under it the team's
  // channels (questions to the facilitators, Messages, the hotline's received messages) and the
  // earlier report-backs, which stay there to reread in later turns.
  function renderStatements(me, turn) {
    var sid = shape.session(me).id;
    var ctx = show("group:statements:" + sid + ":" + turn, function (root) {
      var otherBlock = el("div");
      // The report-back is the Adjudicate step of its turn (WP3b).
      var steps = stepBar();
      var channels = team.channelsCard(me, null, { exceptReportBack: turn });
      // WP5b: under poll_mode scribe, the group's answer can still be entered here (marked late).
      var pollCard = parts.pollCard({ who: "scribe" });
      // Private answers on phones (stage 3): the server's line while the phones still ask (W4).
      var phoneLine = parts.phoneLine();
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, (shape.scenario(me).shortTitle || "") + " · " + shape.sideName(me) + " · Turn " + turn),
        el("h1", null, "Report-back"),
        steps.node,
        phoneLine.node,
        pollCard.node,
        el("div", { class: "card" }, [el("h2", null, "Your public statement"), el("div", { id: "ownStatement" })]),
        otherBlock,
        channels.node
      ]));
      var lastOther = null;
      function update(me2) {
        steps.set(shape.step(me2));
        channels.update(me2);
        pollCard.set(me2);
        phoneLine.set(me2);
        var s = shape.statements(me2, turn);
        var own = root.querySelector("#ownStatement");
        UI.clear(own);
        own.appendChild(s.own ? UI.paras(s.own) : el("p", { class: "faint" }, s.ownDeclined ? "Your side made no public statement." : "No statement was recorded."));
        var released = me2.statementsReleased && me2.statementsReleased[turn];
        var json = JSON.stringify(released || null);
        if (json === lastOther) return;
        var firstDraw = lastOther === null;
        lastOther = json;
        UI.clear(otherBlock);
        if (!s.released || !s.other) {
          otherBlock.appendChild(el("div", { class: "waiting" }, [el("strong", null, "Waiting for the other side's statement."), el("span", null, "It appears here when the facilitator releases it.")]));
          return;
        }
        var other = s.other;
        var names = shape.sideNames(me2);
        // A declined statement ("No public statement") and a missing one read the same to a team:
        // in the world of the game, no statement was made.
        otherBlock.appendChild(team.reportBackView(released, { otherName: other.sideName || names[other.side] || "The other side", turn: turn, main: true }));
        if (released.correctedAt && !firstDraw) UI.announce("The report-back for Turn " + turn + " was corrected.");
      }
      update(me);
      return { update: update };
    });
    return ctx;
  }

  // 6.10 Survey stage: the terminal shows the participant link and QR; it is otherwise locked.
  function renderSurveyStage(me) {
    var sid = shape.session(me).id;
    return show("group:survey:" + sid, function (root) {
      var url = shape.surveyUrl(me) || participantLink();
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, (shape.scenario(me).shortTitle || "") + " · " + shape.sideName(me)),
        el("h1", null, "Survey"),
        el("p", { class: "lede" }, "Each participant now completes the survey on their own phone. Scan the QR code or open the link, type your group's access code, then choose your table number (P1 to P12)."),
        el("div", { class: "card" }, [UI.qrBlock(url, { large: true, label: "QR code for the participant survey link" })]),
        el("div", { class: "notice" }, "This terminal is locked until the debrief is released.")
      ]));
    });
  }

  // The phone route without any code: participants type the group code at the gate.
  function participantLink() {
    var base = location.origin + location.pathname.replace(/[^/]*$/, "");
    return base + "#p";
  }

  // 6.11 Debrief
  function renderDebrief(me) {
    var sid = shape.session(me).id;
    return show("group:debrief:" + sid, function (root) {
      var holder = el("div", { class: "debrief" });
      var printButton = el("button", { type: "button", class: "btn btn-quiet" }, "Print");
      printButton.addEventListener("click", function () { window.print(); });
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, (shape.scenario(me).title || "") + " · " + shape.sideName(me)),
        el("h1", null, "Debrief"),
        el("div", { class: "actions no-print" }, [printButton]),
        holder
      ]));
      var last = null;
      function update(me2) {
        var d = shape.debrief(me2);
        var json = JSON.stringify(d);
        if (json === last) return;
        last = json;
        UI.clear(holder);
        if (!d) { holder.appendChild(el("div", { class: "waiting" }, [el("strong", null, "The debrief is being prepared.")])); return; }
        holder.appendChild(debriefView(me2, d));
      }
      update(me);
      return { update: update };
    });
  }

  // Shared by the group debrief and the facilitator's debrief view. `d` is normaliseDebrief's
  // shape: reveal, questions, sideNames, decisions (submissions by side and turn), assessments,
  // aiOutputs (panels by side and turn), briefs, path { cells, openingsNotTaken }, plenary.
  // The reveal is the participant-facing ground truth; facilitator.groundTruth never reaches here.
  function debriefView(me, d) {
    var wrap = el("div", { class: "debrief" });
    var names = Object.assign({}, shape.sideNames(me), d.sideNames || {});
    function nameOf(side) { return names[side] || side; }
    function section(title, node) { if (!node) return; wrap.appendChild(el("h2", { class: "section-head" }, title)); wrap.appendChild(node); }
    if (d.reveal) section("What happened", el("div", { class: "card prose" }, UI.list(Array.isArray(d.reveal) ? d.reveal : [d.reveal], false, "plain")));
    if (d.path) {
      var cells = d.path.cells || {};
      var cellNode = el("div", { class: "card" }, [el("h3", null, "The path this session took")]);
      var dl = el("dl", { class: "pairs" });
      Object.keys(cells).forEach(function (side) { if (typeof cells[side] === "string") UI.append(dl, [el("dt", null, nameOf(side)), el("dd", null, cells[side])]); });
      if (dl.childNodes.length) cellNode.appendChild(dl);
      if (d.path.unseen) cellNode.appendChild(el("p", { class: "notice path-unseen" }, "Your Turn 1 move was not seen by the other side: it observed " + d.path.unseen.seen + ", while your own Turn 2 opening and assessment followed what you did (" + d.path.unseen.own + ")."));
      section("Branch", cellNode);
      var notTaken = d.path.openingsNotTaken;
      if (notTaken) {
        var nt = el("div", { class: "screen" });
        Object.keys(notTaken).forEach(function (k) {
          nt.appendChild(el("div", { class: "card is-quiet prose" }, [el("h3", null, k), renderAny(notTaken[k])]));
        });
        section("The openings not taken", nt);
      }
    }
    if (d.decisions) {
      var dec = el("div", { class: "side-cols" });
      Object.keys(d.decisions).forEach(function (side) {
        var col = el("div", { class: "card" }, [el("h3", null, nameOf(side))]);
        var turns = d.decisions[side] || {};
        Object.keys(turns).sort().forEach(function (turn) {
          var rec = turns[turn] || {};
          var assessments = (d.assessments && d.assessments[side] && d.assessments[side][turn]) || null;
          col.appendChild(el("h3", null, "Turn " + turn));
          col.appendChild(recordView(me, rec.record || {}, { assessments: assessments, statement: statementShown(rec, null), tone: toneShown(rec, null) }));
        });
        dec.appendChild(col);
      });
      section("Both sides' decisions", dec);
    }
    if (d.aiOutputs) {
      var out = el("div", { class: "screen" });
      Object.keys(d.aiOutputs).forEach(function (side) {
        var turns = d.aiOutputs[side] || {};
        Object.keys(turns).sort().forEach(function (turn) {
          var p = turns[turn];
          if (!p || typeof p !== "object") return;
          var block = el("div", { class: "screen" }, [el("h3", null, nameOf(side) + " · Turn " + turn)]);
          block.appendChild(panelView(me, Number(turn), p));
          out.appendChild(block);
        });
      });
      section("The assessments across turns", out);
    }
    if (d.briefs && Object.keys(d.briefs).length) {
      var briefs = el("div", { class: "side-cols" });
      Object.keys(d.briefs).forEach(function (side) {
        var b = d.briefs[side] || {};
        briefs.appendChild(el("div", { class: "card" }, [el("h3", null, nameOf(side)), briefBox("What they knew", b.know), briefBox("What they thought they knew", b.estimate), briefBox("Their prepared options", b.options)]));
      });
      section("The other side's brief", briefs);
    }
    if (d.questions) section("Questions for discussion", el("div", { class: "card" }, UI.list(d.questions)));
    if (d.plenary) section("Plenary (facilitator)", el("div", { class: "card" }, renderAny(d.plenary)));
    return wrap;
  }

  // Generic renderer for content the client has no special layout for (facilitator preview, extra debrief fields).
  function renderAny(value) {
    if (value === null || value === undefined) return el("span", { class: "faint" }, "—");
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") { var p = el("div"); p.appendChild(UI.paras(String(value))); return p; }
    if (Array.isArray(value)) {
      if (value.every(function (v) { return typeof v !== "object" || v === null; })) return UI.list(value.map(function (v) { return String(v); }));
      return UI.list(value.map(renderAny));
    }
    var dl = el("dl", { class: "pairs" });
    Object.keys(value).forEach(function (k) { UI.append(dl, [el("dt", null, k), el("dd", null, renderAny(value[k]))]); });
    return dl;
  }

  // ---------------------------------------------------------------------------
  // 7. Participant flow (phone): #p
  // ---------------------------------------------------------------------------

  var participant = { forms: null, me: null };

  function participantKey(suffix) { return "p." + (store.get("session") || "s") + "." + (auth.participant() || "") + "." + suffix; }

  function renderParticipant(parsed) {
    // Release 4 (B4): a new tab on a phone that kept its sign-in comes back on it, once its user says it is
    // that table number (review fixes, PH-1).
    if (!auth.token() && phoneKeep.usable(null)) return renderPhoneReturn(null);
    if (!auth.token() || auth.role() !== "group") {
      if (parsed.params.code) {
        gateWith(parsed.params.code, "p").catch(function (err) { renderGate({ participant: true, message: gateErrorText(err) }); });
        return;
      }
      return renderGate({ participant: true });
    }
    if (!auth.participant()) return renderTableNumber();
    setPoll(pollParticipant);
  }

  // Review fixes (PH-1): a tab with no sign-in of its own, in a browser that kept a phone's sign-in, asks
  // whose it is. "Continue as P1" takes the kept sign-in (the phone came back); "I am someone else" leaves it
  // to its owner and goes on to the code (or the code scanned) with a sign-in of this tab's own.
  function renderPhoneReturn(code) {
    var rec = phoneKeep.usable(code);
    setPoll(null);
    clearTopBar();
    show("p:return", function (root) {
      var seat = rec && rec.participant;
      var yes = el("button", { type: "button", class: "btn btn-primary", id: "phoneReturnYes" }, seat ? "Continue as " + seat : "Continue on this phone's sign-in");
      var no = el("button", { type: "button", class: "btn btn-quiet", id: "phoneReturnNo" }, "I am someone else");
      yes.addEventListener("click", function () { if (phoneKeep.restore(code)) renderParticipant(parseHash("#p")); else renderParticipant(parseHash("#p")); });
      no.addEventListener("click", function () {
        store.set("phoneKeepOff", "1");
        if (code) gateWith(code, "p").catch(function (err) { renderGate({ participant: true, message: gateErrorText(err) }); });
        else renderGate({ participant: true });
      });
      root.appendChild(el("div", { class: "card gate", id: "phoneReturn" }, [
        el("p", { class: "kicker" }, "TIN PROPHET"),
        el("h1", null, seat ? "This phone was table number " + seat : "This phone has joined already"),
        el("p", { class: "lede" }, seat ? "If you are " + seat + ", carry on where you were. If you are someone else, use the code on your own table card." : "Carry on where this phone was, or use the code on your own table card."),
        el("div", { class: "actions" }, [yes, no])
      ]));
    });
  }

  // WP5 review fixes: the server refused this phone's table number (409 seat_taken: another device
  // holds it). The phone forgets the number and asks again, saying why; nothing it had entered for the
  // number was recorded.
  function seatRefused(body) {
    if (!isParticipantRoute() || !auth.participant()) return;
    var seat = (body && body.seat) || auth.participant();
    store.remove("participant");
    store.set("seatRefused", seat);
    // Small fixes after release 4: the number was freed by the facilitators from this sign-in (a team screen's
    // own phone page: the server's 409 says freed), which the screen says in place of "already in use".
    if (body && body.freed) store.set("seatFreed", "1"); else store.remove("seatFreed");
    store.remove("seatChosen");
    phoneKeep.save();
    route();
  }

  function renderTableNumber() {
    setPoll(null);
    clearTopBar();
    // Keyed on the refusal, so the screen redraws with the message when a number is refused.
    var refused = store.get("seatRefused");
    var freed = !!(refused && store.get("seatFreed"));
    show("p:table" + (refused ? ":" + refused + (freed ? ":freed" : "") : ""), function (root) {
      var select = el("select", { id: "tableNumber", required: true }, [el("option", { value: "" }, "Choose")]);
      for (var i = 1; i <= 12; i++) select.appendChild(el("option", { value: "P" + i }, "P" + i));
      var error = el("div", { class: "notice is-error", role: "alert", id: "seatRefused" }, !refused ? "" : freed ? "The facilitators freed table number " + refused + ", so this device no longer holds it. Choose the number on the card in front of you." : "Table number " + refused + " is already in use on another device in this session. Check the number on the card in front of you and choose it again. If " + refused + " is yours, ask the facilitators to free it.");
      var button = el("button", { type: "submit", class: "btn btn-primary" }, "Continue");
      var form = el("form", { class: "card gate" }, [
        el("p", { class: "kicker" }, "TIN PROPHET"),
        el("h1", null, "Your table number"),
        el("p", { class: "lede" }, "Choose the number on the card in front of you (P1 to P12). Keep the same number all day. No name or email is asked for anywhere."),
        UI.field("Table number", select),
        error,
        el("div", { class: "actions" }, [button])
      ]);
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        if (!select.value) { error.textContent = "Choose your table number."; return; }
        store.remove("seatRefused");
        store.remove("seatFreed");
        store.set("participant", select.value);
        // Small fixes after release 4: the next read tells the server the number was chosen here, on purpose
        // (GET /api/me?chosen=1), which a page that only polls never says: a number the facilitators freed
        // from this sign-in is taken again only by such a choice.
        store.set("seatChosen", "1");
        phoneKeep.save();
        route();
      });
      root.appendChild(form);
    });
  }

  // WP3b: a phone follows its side's turn as the team screen does: the turn clock and the step
  // clock in the top bar during a turn, the five steps on its waiting screen.
  function pollParticipant(signal) {
    var chosen = !!store.get("seatChosen");
    return api("GET", "/api/me" + (chosen ? "?chosen=1" : ""), undefined, { signal: signal }).then(function (me) {
      if (chosen) store.remove("seatChosen");
      participant.me = me;
      var stage = shape.stage(me);
      setTopBar({ scenario: shape.scenario(me).shortTitle, side: shape.sideName(me), stage: stage, timer: isTurnStage(stage) ? shape.timer(me) : null, step: isTurnStage(stage) ? shape.step(me) : null, now: shape.now(me) });
      renderParticipantStage(me);
      // WP5b: the bar above the phone's screens (notices; the card, the brief and the onboarding screen).
      bar.set(me, "phone");
    });
  }

  function renderParticipantStage(me) {
    var stage = shape.stage(me);
    var pid = auth.participant();
    phoneKeep.save();
    if (stage === "closed") return renderClosed();
    if (store.get(participantKey("survey"))) return renderThankYou(me);
    // Consent comes first whatever the stage; nothing is collected before it.
    if (!store.get(participantKey("consent"))) return renderConsent(me);
    // WP5b (brief 10.2): the onboarding screen after consent, before the questions (not once the
    // survey is open: a phone that joins then goes straight to it).
    if (stage !== "survey" && stage !== "debrief" && me.onboarding && !store.get(participantKey("onboarding"))) return renderPhoneOnboarding(me);
    // The survey stays open through the debrief for a phone that has not sent it: the same
    // screen key keeps the form, and whatever is typed in it, when the stage moves on. The
    // thank-you comes only after submission (above) or when the session closes.
    if (stage === "survey" || stage === "debrief") return renderSurvey(me);
    if ((stage === "setup" || stage === "briefing") && !store.get(participantKey("baseline"))) return renderBaseline(me);
    // WP5 review fixes: without the follower view (setting follower_view off, as in a session stored
    // before WP5) the phone shows what it showed before: where its team is and what it has received,
    // and the confidence poll when the session has one on the phones.
    if (me.followerView === false) return renderPhoneWaitingBasic(me);
    var ctx = show("p:wait:" + pid, function (root) {
      // During a turn and its report-back the phone shows where its team is: the turn and the five
      // steps (the clocks are in the top bar). Read-only: nothing is entered here but the phone's own
      // answer to the confidence poll.
      var turnLine = el("p", { class: "follow-turn" });
      var steps = stepBar();
      var follow = el("div", { class: "card is-quiet follow" }, [turnLine, steps.node]);
      // WP5b: the follower view (amendment 6): the poll when it is open (this phone's own answer), and
      // the team's own current material as its terminal has opened it. The card, the brief and the
      // onboarding screen are in the bar above.
      var poll = parts.pollCard({ who: "phone" });
      // Private answers on phones (stage 3): this phone's own questions of the turn, placed by the server's
      // `place` (W3, W4 and S2 at the top; W1 and S1 after the situation, with the served line above it;
      // W2 below the assessment), and its reports of what it drew. Nothing of it shows with the setting off.
      var windows = parts.windowsBlock();
      var reports = parts.phoneReports(windows);
      // Release 4 (B3): what matters now first and open (participants.js followerTurn nowFirst).
      var turnView = parts.followerTurn({ slots: windows.slots, nowFirst: true, onReasoningOpen: function () { reports.reasoningOpened(); } });
      // WP4b: what the team has received (its report-backs, its messages and the new information and
      // injects it has been given), read only: the phone follows, the team's terminal writes.
      var received = team.followPanel();
      var receivedCard = el("section", { class: "card follow-card", "aria-label": "What your team has received" }, [el("h2", null, "What your team has received"), el("p", { class: "faint" }, "Read only. Your team's terminal sends messages and records the decision."), received.node]);
      var intro = el("p", { class: "muted", id: "phoneIntro" });
      var heading = el("h1", null, "Your team");
      var waitingNote = el("div", { class: "waiting" }, [el("strong", null, "Please keep this page open."), el("span", null, "The survey will appear here at the end of the session.")]);
      root.appendChild(el("div", { class: "screen follower-phone" }, [
        el("p", { class: "kicker" }, "Participant " + pid + " · " + shape.sideName(me)),
        heading,
        intro,
        windows.slots.top,
        follow,
        poll.node,
        turnView.node,
        receivedCard,
        waitingNote,
        phoneSignOut()
      ]));
      function update(next) {
        var st = shape.stage(next);
        var step = shape.step(next);
        var n = turnOfStage(st);
        follow.hidden = !n;
        // Review fixes (PH-2): during a turn the heading gives way and the intro goes below the team's screen,
        // so what matters now starts straight under the turn and step line; before and after the turns they
        // are at the top as before.
        heading.hidden = !!n;
        if (n && intro.nextElementSibling !== waitingNote) waitingNote.parentNode.insertBefore(intro, waitingNote);
        else if (!n && heading.nextElementSibling !== intro) heading.parentNode.insertBefore(intro, heading.nextElementSibling);
        setText(turnLine, n ? stageName(st) + (step && step.step ? " · Step: " + stepLabel(step.step) : "") : "");
        steps.set(n ? step : null);
        receivedCard.hidden = !n;
        // Release 4 (B3; the audit's F6): once this turn's report-back is published it is what matters now: the
        // card of what the team has received comes first, with that report-back open; until then it stays below.
        var rbNow = !!(n && next.statementsReleased && (next.statementsReleased[n] || next.statementsReleased[String(n)]));
        if (n) received.set(team.followDataOfGroup(next), { openTurn: rbNow ? n : null });
        if (rbNow && receivedCard.nextElementSibling !== turnView.node) turnView.node.parentNode.insertBefore(receivedCard, turnView.node);
        else if (!rbNow && turnView.node.nextElementSibling !== receivedCard) receivedCard.parentNode.insertBefore(turnView.node, receivedCard);
        receivedCard.setAttribute("data-now", rbNow ? "reportback" : "");
        poll.set(next);
        // The windows first, so their slots are filled when the team's screen places them.
        windows.set(next);
        turnView.set(next);
        reports.set(next);
        // Release 3, second fix round (main reader N3): the line is chosen from facts about the session that
        // every payload carries from the first (privateAnswers; the poll's mode), not from the seat's own
        // windows block, which comes only once the seat has consented and is bound.
        var lead = "This phone follows your team's screen, read only. Your team's own device records everything";
        setText(intro, next.privateAnswers || next.windows ? lead + "; here you answer your own questions, on your own, when they open." : next.poll && next.poll.mode === "individual" ? lead + "; here you answer the confidence poll when it opens." : lead + ".");
      }
      update(me);
      return { update: update };
    });
    return updateScreen(ctx, me);
  }

  // Release 4 (B4): this phone's own Sign out. It ends the phone's sign-in on the server (POST /api/signout) and
  // forgets it in this browser; the table number stays held for that ended sign-in until the facilitators free it.
  function phoneSignOut() {
    var b = UI.confirmButton("Sign out of this phone", "Sign this phone out? To come back you will need the code again, and the facilitators must free your table number for you.", function () {
      var done = function () { auth.signOut(); navigate("p"); };
      api("POST", "/api/signout", {}).then(done, done);
    }, { class: "btn-quiet btn-small", yesLabel: "Sign out" });
    return el("div", { class: "actions phone-signout", id: "phoneSignOut" }, [b]);
  }

  // The phone's waiting screen without the follower view (follower_view off): the screen of before
  // WP5 (the turn and its steps, what the team has received), with the phone's own poll card when the
  // session's poll is on the phones.
  function renderPhoneWaitingBasic(me) {
    var pid = auth.participant();
    var ctx = show("p:wait-basic:" + pid, function (root) {
      var turnLine = el("p", { class: "follow-turn" });
      var steps = stepBar();
      var follow = el("div", { class: "card is-quiet follow" }, [turnLine, steps.node]);
      var poll = parts.pollCard({ who: "phone" });
      var received = team.followPanel();
      var receivedCard = el("section", { class: "card follow-card", "aria-label": "What your team has received" }, [el("h2", null, "What your team has received"), el("p", { class: "faint" }, "Read only. Your team's terminal sends messages and records the decision."), received.node]);
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, "Participant " + pid),
        el("h1", null, "Thank you"),
        follow,
        poll.node,
        receivedCard,
        el("div", { class: "waiting" }, [el("strong", null, "Please keep this page open."), el("span", null, "The survey will appear here at the end of the session.")]),
        phoneSignOut()
      ]));
      function update(next) {
        var st = shape.stage(next);
        var step = shape.step(next);
        var n = turnOfStage(st);
        follow.hidden = !n;
        setText(turnLine, n ? stageName(st) + (step && step.step ? " · Step: " + stepLabel(step.step) : "") : "");
        steps.set(n ? step : null);
        receivedCard.hidden = !n;
        if (n) received.set(team.followDataOfGroup(next));
        poll.set(next);
      }
      update(me);
      return { update: update };
    });
    return updateScreen(ctx, me);
  }

  // WP5b (brief 10.2): the onboarding screen on a phone, once, after consent: Continue logs the
  // phone's own onboarding_viewed (with its seat) and goes on to the questions.
  function renderPhoneOnboarding(me) {
    var pid = auth.participant();
    return show("p:onboarding:" + pid, function (root) {
      var o = me.onboarding || {};
      var go = el("button", { type: "button", class: "btn btn-primary", id: "onboardingContinue" }, "Continue");
      go.addEventListener("click", function () {
        go.disabled = true;
        store.set(participantKey("onboarding"), "1"); phoneKeep.save();
        parts.logOpening("phone", "onboarding_viewed");
        renderParticipantStage(participant.me || me);
      });
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, "Participant " + pid + " · " + shape.sideName(me)),
        el("h1", null, o.title || "Before you begin"),
        el("div", { class: "card prose" }, parts.onboardingView(o)),
        // Team screens (16 December 2026, B3): the try-the-controls card (setting practice_card).
        // Release 4 (main screen first, A9): only on a phone that will answer a slider (its own poll, or
        // private answers); a phone that only follows has nothing to practise.
        me.practiceCard && (me.privateAnswers || (me.poll && me.poll.mode === "individual")) ? parts.practiceCard("practice") : null,
        el("div", { class: "actions" }, [go])
      ]));
    });
  }

  function loadForms() {
    if (participant.forms) return Promise.resolve(participant.forms);
    return api("GET", "/api/participant/forms").then(function (forms) { participant.forms = forms || {}; return participant.forms; });
  }

  function renderConsent(me) {
    var pid = auth.participant();
    return show("p:consent:" + pid, function (root) {
      var text = shape.consentText(me);
      var holder = el("div", { class: "card prose" });
      var box = el("input", { type: "checkbox", id: "consentBox" });
      var error = el("div", { class: "notice is-error", role: "alert" });
      var button = el("button", { type: "button", class: "btn btn-primary" }, "I consent");
      var tickCard = el("div", { class: "card" }, [el("label", { class: "choice", for: "consentBox" }, [box, el("span", null, "I have read the information above and I agree to take part.")]), error, el("div", { class: "actions" }, [button])]);
      // Small items (S1): in a rehearsal with no approved wording loaded, the server's stand-in takes the
      // wording's place, with one button to carry on and no tick box; it is recorded as the stand-in.
      var standIn = null;
      var standError = el("div", { class: "notice is-error", role: "alert" });
      var standButton = el("button", { type: "button", class: "btn btn-primary", id: "consentStandInGo" });
      var standCard = el("div", { class: "card", hidden: true }, [standError, el("div", { class: "actions" }, [standButton])]);
      function fill(t, stand) {
        UI.clear(holder);
        standIn = !t && stand ? stand : null;
        holder.classList.toggle("consent-stand-in", !!standIn);
        if (standIn) {
          holder.setAttribute("id", "consentStandIn");
          if (standIn.kicker) holder.appendChild(el("p", { class: "kicker" }, standIn.kicker));
          holder.appendChild(el("h2", null, standIn.heading));
          holder.appendChild(el("div", { class: "notice" }, UI.paras(standIn.text)));
          standButton.textContent = standIn.button;
        } else {
          holder.removeAttribute("id");
          holder.appendChild(el("h2", null, "Consent"));
          if (t) holder.appendChild(UI.paras(t));
          else holder.appendChild(el("div", { class: "notice is-error", role: "alert" }, "The consent text for this session has not been supplied. Please ask the facilitator before continuing."));
        }
        tickCard.hidden = !!standIn;
        standCard.hidden = !standIn;
        box.disabled = !t;
        button.disabled = !t;
      }
      fill(text, shape.consentStandIn(me));
      if (!text) loadForms().then(function (forms) { if (forms.consentText || forms.consentStandIn) fill(forms.consentText || "", forms.consentStandIn || null); }).catch(function () { /* placeholder stays */ });
      standButton.addEventListener("click", function () {
        standButton.disabled = true;
        api("POST", "/api/participant/consent", { participant: pid, consented: true, standIn: true }).then(function () {
          store.set(participantKey("consent"), "1"); phoneKeep.save();
          renderParticipantStage(participant.me || me);
        }, function (err) { standError.textContent = err.message; standButton.disabled = false; });
      });
      button.addEventListener("click", function () {
        if (!box.checked) { error.textContent = "Tick the box to confirm you consent."; return; }
        button.disabled = true;
        api("POST", "/api/participant/consent", { participant: pid, consented: true }).then(function () {
          store.set(participantKey("consent"), "1"); phoneKeep.save();
          UI.announce("Consent recorded.");
          renderParticipantStage(participant.me || me);
        }, function (err) { error.textContent = "Could not record consent: " + err.message; button.disabled = false; });
      });
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, "Participant " + pid),
        el("h1", null, "Before you take part"),
        holder,
        tickCard,
        standCard
      ]));
    });
  }

  // One survey item as a form control. scale: likert5 | percent | choice | text.
  function surveyItem(item, scales, answers, sawAI) {
    var scale = item.scale || "likert5";
    var wrap = el("div", { class: "field card is-quiet" });
    var required = item.required !== false;
    if (scale === "likert5" || scale === "choice") {
      var group = el("fieldset", { class: "choices" }, [el("legend", null, optionalLabel(item.text, required))]);
      var options = [];
      if (scale === "choice" && item.options) options = item.options.map(function (o) { return typeof o === "string" ? { value: o, label: o } : o; });
      else {
        var sc = (scales && scales.likert5) || { min: 1, max: 5, minLabel: "Strongly disagree", maxLabel: "Strongly agree" };
        for (var v = sc.min || 1; v <= (sc.max || 5); v++) options.push({ value: String(v), label: v === (sc.min || 1) ? v + " — " + (sc.minLabel || "") : (v === (sc.max || 5) ? v + " — " + (sc.maxLabel || "") : String(v)) });
      }
      if (item.na && !(item.appliesTo === "sawAI" && sawAI)) options.push({ value: "NA", label: "Not applicable" });
      options.forEach(function (opt) {
        var radio = el("input", { type: "radio", name: "q-" + item.id, value: opt.value, id: "q-" + item.id + "-" + opt.value });
        var label = el("label", { class: "choice", for: radio.id }, [radio, el("span", null, opt.label)]);
        radio.addEventListener("change", function () {
          Array.prototype.forEach.call(group.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); });
          answers[item.id] = opt.value === "NA" ? "NA" : (scale === "likert5" ? Number(opt.value) : opt.value);
        });
        group.appendChild(label);
      });
      wrap.appendChild(group);
    } else if (scale === "percent") {
      var input = el("input", { type: "number", min: "0", max: "100", step: "1", inputmode: "numeric", id: "q-" + item.id });
      input.addEventListener("input", function () { answers[item.id] = input.value === "" ? undefined : Number(input.value); });
      wrap.appendChild(el("label", { for: input.id }, optionalLabel(item.text, required)));
      wrap.appendChild(el("div", { class: "help" }, "Enter a number from 0 to 100."));
      wrap.appendChild(input);
    } else {
      var area = el("textarea", { id: "q-" + item.id, rows: "4" });
      var count = el("span", { class: "count" }, "0 words");
      area.addEventListener("input", function () { answers[item.id] = area.value; count.textContent = UI.wordCount(area.value) + " words"; });
      wrap.appendChild(el("label", { for: area.id }, optionalLabel(item.text, required)));
      if (item.words) wrap.appendChild(el("div", { class: "help" }, "About " + item.words + " words."));
      wrap.appendChild(area);
      wrap.appendChild(count);
    }
    return wrap;
  }

  function missingAnswers(items, answers) {
    return items.filter(function (item) {
      if (item.required === false) return false;
      var v = answers[item.id];
      return v === undefined || v === null || v === "" || (typeof v === "string" && !v.trim());
    }).map(function (item) { return item.text; });
  }

  function renderBaseline(me) {
    var pid = auth.participant();
    return show("p:baseline:" + pid, function (root) {
      var holder = el("div", { class: "screen" });
      root.appendChild(el("div", { class: "screen" }, [el("p", { class: "kicker" }, "Participant " + pid), el("h1", null, "A few questions before we begin"), holder]));
      loadForms().then(function (forms) {
        var items = forms.baseline || [];
        var answers = {};
        var error = el("div", { class: "notice is-error", role: "alert" });
        var button = el("button", { type: "submit", class: "btn btn-primary" }, "Submit");
        var form = el("form", { class: "screen" }, items.map(function (item) { return surveyItem(item, forms.scales, answers); }).concat([error, el("div", { class: "actions" }, [button])]));
        form.addEventListener("submit", function (event) {
          event.preventDefault();
          var missing = missingAnswers(items, answers);
          if (missing.length) { UI.clear(error); UI.append(error, [el("p", null, "Please answer: "), UI.list(missing)]); return; }
          button.disabled = true;
          api("POST", "/api/participant/baseline", { participant: pid, answers: answers }).then(function () {
            store.set(participantKey("baseline"), "1"); phoneKeep.save();
            UI.announce("Answers recorded.");
            renderParticipantStage(participant.me || me);
          }, function (err) {
            if (err.status === 409) { store.set(participantKey("baseline"), "1"); phoneKeep.save(); renderParticipantStage(participant.me || me); return; }
            error.textContent = "Could not save: " + err.message; button.disabled = false;
          });
        });
        if (!items.length) { store.set(participantKey("baseline"), "1"); phoneKeep.save(); renderParticipantStage(participant.me || me); return; }
        holder.appendChild(form);
      }, function (err) { holder.appendChild(el("div", { class: "notice is-error" }, "Could not load the questions: " + err.message)); });
    });
  }

  function renderSurvey(me) {
    var pid = auth.participant();
    return show("p:survey:" + pid, function (root) {
      var holder = el("div", { class: "screen" });
      root.appendChild(el("div", { class: "screen" }, [el("p", { class: "kicker" }, "Participant " + pid), el("h1", null, "Survey"), holder]));
      loadForms().then(function (forms) {
        var items = forms.survey || [];
        var written = forms.written || [];
        var answers = {};
        var writtenAnswers = {};
        var error = el("div", { class: "notice is-error", role: "alert" });
        var button = el("button", { type: "submit", class: "btn btn-primary" }, "Submit survey");
        var sections = [];
        var lastSection = null;
        var instruction = (forms.scales && forms.scales.likert5 && forms.scales.likert5.instruction) || "Rate from 1 (Strongly Disagree) to 5 (Strongly Agree)";
        sections.push(el("p", { class: "lede" }, instruction.replace(/\.?$/, ".")));
        items.forEach(function (item) {
          if (item.section && item.section !== lastSection) { lastSection = item.section; sections.push(el("h2", { class: "section-head" }, item.section)); }
          sections.push(surveyItem(item, forms.scales, answers, !!forms.sawAI));
        });
        if (written.length) {
          sections.push(el("h2", { class: "section-head" }, "Written responses"));
          sections.push(el("p", { class: "muted" }, "Write freely. The word counts are a guide, not a limit."));
          written.forEach(function (item) { sections.push(surveyItem(Object.assign({ scale: "text" }, item), forms.scales, writtenAnswers)); });
        }
        var form = el("form", { class: "screen" }, sections.concat([error, el("div", { class: "actions" }, [button])]));
        form.addEventListener("submit", function (event) {
          event.preventDefault();
          var missing = missingAnswers(items, answers).concat(missingAnswers(written, writtenAnswers));
          if (missing.length) { UI.clear(error); UI.append(error, [el("p", null, "Please answer: "), UI.list(missing)]); error.scrollIntoView({ block: "nearest" }); return; }
          button.disabled = true;
          api("POST", "/api/participant/survey", { participant: pid, answers: answers, written: writtenAnswers }).then(function () {
            store.set(participantKey("survey"), "1"); phoneKeep.save();
            UI.announce("Survey submitted.");
            renderThankYou(participant.me || me);
          }, function (err) { error.textContent = "Could not submit: " + err.message; button.disabled = false; });
        });
        holder.appendChild(form);
      }, function (err) { holder.appendChild(el("div", { class: "notice is-error" }, "Could not load the survey: " + err.message)); });
    });
  }

  function renderThankYou(me) {
    var pid = auth.participant();
    return show("p:thanks:" + pid, function (root) {
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, "Participant " + pid),
        el("h1", null, "Thank you"),
        el("div", { class: "waiting" }, [el("strong", null, "Your survey has been received."), el("span", null, "You can close this page.")])
      ]));
    });
  }

  // ---------------------------------------------------------------------------
  // 8. Facilitator console: #console, #console/new, #console/session/<id>,
  //    #console/preview/<scenarioId>, #console/dry-run, #console/preflight
  // ---------------------------------------------------------------------------

  var console_ = { scenarios: null, session: null, ai: null };

  function consoleNav() {
    var signOut = el("a", { href: "#", id: "signOut" }, "Sign out");
    // Release review fixes (SEC-10): the server forgets the token too.
    signOut.addEventListener("click", function (e) { e.preventDefault(); var done = function () { auth.signOut(); navigate(""); }; api("POST", "/api/signout", {}).then(done, done); });
    return el("nav", { class: "console-nav", "aria-label": "Console" }, [
      el("a", { href: "#console" }, "Sessions"),
      el("a", { href: "#console/new" }, "New session"),
      el("a", { href: "#console/runs/new" }, "New run"),
      el("a", { href: "#console/preview" }, "Preview content"),
      el("a", { href: "#console/dry-run" }, "Dry run"),
      el("a", { href: "#console/preflight" }, "Pre-flight"),
      signOut
    ]);
  }

  // GET /api/scenarios: [{ id, title, shortTitle, sides: { id: { name, hasAI, adversary, aiName } } }].
  function loadScenarios() {
    if (console_.scenarios) return Promise.resolve(console_.scenarios);
    return api("GET", "/api/scenarios").then(function (list) { console_.scenarios = list || []; return console_.scenarios; });
  }

  function scenarioSides(scenario) {
    var sides = (scenario && scenario.sides) || {};
    return Object.keys(sides).map(function (k) { return Object.assign({ id: k }, sides[k]); });
  }

  function renderConsole(parsed) {
    var path = parsed.path.split("/");
    clearTopBar();
    if (path[1] === "new") return renderConsoleNew();
    // Console simplification (16 December 2026): the view ("run" or "all") and the Run view's tab may
    // follow the session id in the address: #console/session/<id>/all, #console/session/<id>/run/messages.
    if (path[1] === "session" && path[2]) return renderConsoleSession(path[2], path[3], path[4]);
    // WP3b: runs (the same two teams playing one or two scenarios, one session each).
    if (path[1] === "runs" && path[2] === "new") return renderConsoleRunNew();
    if (path[1] === "runs" && path[2] && path[3] === "cards") return renderConsoleRunCards(path[2]);
    if (path[1] === "runs" && path[2]) return renderConsoleRun(path[2]);
    if (path[1] === "preview") return renderConsolePreview(path[2], path[3]);
    if (path[1] === "dry-run") return renderConsoleDryRun();
    if (path[1] === "preflight") return renderConsolePreflight();
    return renderConsoleList();
  }

  function renderConsoleList() {
    var ctx = show("console:list", function (root) {
      var table = el("div", { class: "card" });
      var server = el("span", null, "Checking the lab server…");
      var steps = el("ol", { class: "steps" }, ["Create a session", "Give each table its code", "Run the stages from here", "Export, then close"].map(function (t) { return el("li", null, t); }));
      root.appendChild(el("div", { class: "screen" }, [
        el("div", { class: "console-cover" }, [
          el("img", { class: "cover-mark", src: "/brand/svg/mark-sealed-lab.svg", alt: "", width: "72", height: "72" }),
          el("div", null, [el("p", { class: "kicker" }, "TIN PROPHET · Facilitator console"), el("h1", null, "Sessions"), el("p", { class: "cover-sub" }, server)]),
          steps
        ]),
        consoleNav(), contentProblemsBanner(),
        el("p", { class: "notice", id: "preflightLink" }, ["Before a session with participants, run the ", el("a", { href: "#console/preflight" }, "pre-flight check"), ": the model, one model for every answer, its speed through the public address, the data-retention basis, consent wording, content and where the records are kept."]),
        table]));
      api("GET", "/api/health").then(function (h) { server.textContent = "Lab server online · version " + ((h && h.version) || "unknown") + " · commit " + ((h && h.commit) || "unknown"); }, function () { server.textContent = "The lab server is not answering."; });
      return { table: table, last: null };
    });
    // GET /api/sessions: [{ id, label, scenario: { id, title, shortTitle }, condition, mode, stage, status, createdAt, turns, run? }].
    // WP3b: sessions created in a run are grouped under it (GET /api/runs for the run's label), the
    // run's own sessions in the order they are played; the rest follow.
    setPoll(function (signal) {
      return Promise.all([
        api("GET", "/api/sessions", undefined, { signal: signal }),
        api("GET", "/api/runs", undefined, { signal: signal }).catch(function () { return []; })
      ]).then(function (got) {
        var sessions = got[0] || [];
        var runs = got[1] || [];
        var json = JSON.stringify([sessions, runs]);
        if (json === ctx.last) return;
        ctx.last = json;
        UI.clear(ctx.table);
        if (!sessions.length) {
          ctx.table.appendChild(el("div", { class: "empty" }, [el("p", null, "No sessions yet."), el("p", { class: "muted" }, "A session holds the codes for each table, the stage controls and the exports. A run creates one session per scenario for the same two teams."), el("div", { class: "actions" }, [el("a", { class: "btn btn-primary", href: "#console/new" }, "Create the first session"), el("a", { class: "btn", href: "#console/runs/new" }, "Create a run")])]));
          return;
        }
        var byId = {};
        sessions.forEach(function (s) { byId[s.id] = s; });
        function row(s, inRun) {
          var link = el("a", { href: "#console/session/" + encodeURIComponent(s.id) }, s.label || s.id);
          var scenario = ((s.scenario && (s.scenario.shortTitle || s.scenario.title)) || "") + draftMark(s.scenario);
          return el("tr", { class: inRun ? "in-run" : null }, [el("td", null, link), el("td", null, scenario), el("td", null, [s.condition ? el("span", { class: "badge" }, "Condition " + s.condition) : null, " ", s.mode || ""]), el("td", null, String(s.turns || 2)), el("td", null, stageName(s.stage)), el("td", { class: "mono small" }, (s.createdAt || "").replace("T", " ").slice(0, 16))]);
        }
        var placed = {};
        var bodies = [];
        runs.slice().sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); }).forEach(function (r) {
          var members = (r.sessions || []).map(function (e) { return byId[e.sessionId]; }).filter(Boolean);
          if (!members.length) return;
          var head = el("tr", { class: "run-row" }, el("th", { scope: "colgroup", colspan: "6" }, [el("a", { href: "#console/runs/" + encodeURIComponent(r.id) }, "Run: " + (r.label || r.id)), el("span", { class: "faint" }, " · " + (r.teams || []).join(" and ") + " · " + members.length + " session" + (members.length === 1 ? "" : "s"))]));
          bodies.push(el("tbody", { class: "run-group", "data-run": r.id }, [head].concat(members.map(function (m) { placed[m.id] = true; return row(m, true); }))));
        });
        var rest = sessions.filter(function (s) { return !placed[s.id]; });
        if (rest.length) bodies.push(el("tbody", null, (bodies.length ? [el("tr", { class: "run-row" }, el("th", { scope: "colgroup", colspan: "6" }, "Sessions not in a run"))] : []).concat(rest.map(function (s) { return row(s, false); }))));
        ctx.table.appendChild(el("div", { class: "table-wrap" }, el("table", null, [el("thead", null, el("tr", null, [el("th", { scope: "col" }, "Label"), el("th", { scope: "col" }, "Scenario"), el("th", { scope: "col" }, "Condition · mode"), el("th", { scope: "col" }, "Turns"), el("th", { scope: "col" }, "Stage"), el("th", { scope: "col" }, "Created")]))].concat(bodies))));
      });
    });
  }

  // ---- Runs (WP3b; audit section 5, brief 7.5): the same two teams playing one or two scenarios,
  // one session each, created together with the same settings (POST /api/runs). Teams are known by
  // their labels only ("Team 1"): the form never asks for a name.

  // #console/runs/new
  function renderConsoleRunNew() {
    setPoll(null);
    show("console:runs:new", function (root) {
      var holder = el("div", { class: "screen" });
      root.appendChild(el("div", { class: "screen" }, [el("p", { class: "kicker" }, "Facilitator console"), el("h1", null, "New run"), consoleNav(), contentProblemsBanner(),
        el("p", { class: "lede" }, "A run is the same two teams playing one or two scenarios, one session each, created together with the same settings. Each team keeps its label across the run; say which side it plays in each scenario."),
        holder]));
      loadScenarios().then(function (scenarios) {
        var label = el("input", { type: "text", id: "runLabel", maxlength: "120" });
        var team1 = el("input", { type: "text", id: "runTeam1", maxlength: "40", value: "Team 1" });
        var team2 = el("input", { type: "text", id: "runTeam2", maxlength: "40", value: "Team 2" });
        // One scenario block: the scenario and the side Team 1 plays; Team 2 plays the other side.
        function scenarioBlock(n, initialIndex) {
          var select = el("select", { id: "runScenario" + n }, scenarios.map(function (sc, i) { return el("option", { value: sc.id, selected: i === initialIndex }, (sc.shortTitle || sc.id) + " — " + (sc.title || "") + draftMark(sc)); }));
          var side = el("select", { id: "runSide" + n });
          var other = el("p", { class: "muted", id: "runOther" + n });
          function sync() {
            var sc = scenarios.filter(function (x) { return x.id === select.value; })[0];
            var keep = side.value;
            UI.clear(side);
            scenarioSides(sc).forEach(function (sd) { side.appendChild(el("option", { value: sd.id, selected: sd.id === keep }, sd.name || sd.id)); });
            var others = scenarioSides(sc).filter(function (sd) { return sd.id !== side.value; });
            other.textContent = (team2.value.trim() || "Team 2") + " plays " + (others.length ? (others[0].name || others[0].id) : "the other side") + ".";
          }
          select.addEventListener("change", sync);
          side.addEventListener("change", sync);
          team2.addEventListener("input", sync);
          sync();
          var node = el("div", { class: "card run-scenario", "data-order": String(n) }, [el("h2", null, n === 1 ? "First scenario" : "Second scenario"), UI.field("Scenario", select), UI.field("Side played by the first team", side), other]);
          return {
            node: node, select: select, side: side,
            value: function () {
              var sc = scenarios.filter(function (x) { return x.id === select.value; })[0];
              var others = scenarioSides(sc).filter(function (sd) { return sd.id !== side.value; });
              var map = {};
              map[team1.value.trim()] = side.value;
              map[team2.value.trim()] = others.length ? others[0].id : null;
              return { scenarioId: select.value, sideOf: map };
            }
          };
        }
        var first = scenarioBlock(1, 0);
        var second = scenarioBlock(2, scenarios.length > 1 ? 1 : 0);
        var withSecond = el("input", { type: "checkbox", id: "runWithSecond", checked: scenarios.length > 1 });
        function syncSecond() { second.node.hidden = !withSecond.checked; }
        withSecond.addEventListener("change", syncSecond); syncSecond();
        var condition = radioRow("runCondition", "Condition (every session of the run)", [{ value: "A", label: "A — scripted, staff labels" }, { value: "B", label: "B — scripted, AI labels" }, { value: "C", label: "C — live AI" }], "B");
        // Release review fixes (R-02; amendments 2 and 4): the turn ends at the end of the commit step, so
        // the turn length follows the steps' suggested minutes (26 on the defaults) until it is typed, and
        // the expiry is Lock, under which the timeout setting commits the saved draft.
        var minutes = el("input", { type: "number", id: "runMinutes", min: "1", max: "180", value: "26" });
        var expiry = radioRow("runExpiry", "At the end of the turn timer", EXPIRY_OPTIONS, "lock");
        var turnEngine = turnEngineControls("run");
        turnEngine.load("B", null);
        var clockWarning = clockDefaults("run", minutes, expiry, turnEngine);
        var groupSize = el("input", { type: "number", id: "runGroupSize", min: "1", max: "12", value: "8" });
        // Release 4 (main screen first, A9; the audit's F8, F16): phones follow only unless Control chooses
        // otherwise; groups of up to eight. Sent explicitly (poll_mode).
        var phonesChoice = phonesChoiceRow("runPhones");
        var observerScope = radioRow("runObserverScope", "Observers see", [{ value: "own_side", label: "Their own side only (default)" }, { value: "both", label: "Both sides" }], "own_side");
        var rehearsal = el("input", { type: "checkbox", id: "runRehearsal" });
        var timeScale = el("input", { type: "number", id: "runTimeScale", min: "0.05", max: "1", step: "0.05", value: "1" });
        var timeScaleField = UI.field("Time scale (rehearsal only; 1 is real time)", timeScale, { help: "Multiplies the turn timers, the step times and the verification delay. From 0.05 to 1." });
        function syncRehearsal() { timeScaleField.hidden = !rehearsal.checked; }
        rehearsal.addEventListener("change", syncRehearsal); syncRehearsal();
        var chat = el("input", { type: "checkbox", id: "runChat", checked: true });
        var error = el("div", { class: "notice is-error", role: "alert" });
        var submit = el("button", { type: "submit", class: "btn btn-primary" }, "Create run");
        var form = el("form", { class: "screen" }, [
          formGroup("The teams, the scenarios and the condition", [UI.field("Run label (for your records)", label), el("div", { class: "grid-2" }, [UI.field("First team", team1, { help: "A label such as Team 1, never a participant's name." }), UI.field("Second team", team2, { help: "A label such as Team 2, never a participant's name." })]),
            first.node,
            el("label", { class: "choice", for: "runWithSecond" }, [withSecond, el("span", null, "A second scenario, played after the first by the same teams")]),
            second.node,
            condition.node,
            el("label", { class: "choice", for: "runRehearsal" }, [rehearsal, el("span", null, "Rehearsal: every export row is stamped rehearsal, so its data can never be taken for research data")]),
            el("p", { class: "muted small form-note", id: "runRehearsalNote" }, REHEARSAL_NOTE), timeScaleField], "runGroupScenario"),
          formGroup("Timing", [turnEngine.turnsNote, UI.field("Turn length (minutes)", minutes, { help: "The turn's only deadline. By default the sum of the steps' suggested minutes, so the turn ends at the end of the commit step." }), expiry.node, clockWarning, turnEngine.node], "runGroupTiming"),
          formGroup("Who decides and channels", [el("p", { class: "muted small form-note" }, DECIDES_NOTE), UI.field("Group size (people per table)", groupSize), phonesChoice.node, observerScope.node], "runGroupChannels"),
          formGroup("The live system (condition C)", [el("label", { class: "choice", for: "runChat" }, [chat, el("span", null, "Condition C: allow 'Ask the assistant'")])], "runGroupLive"),
          error,
          el("div", { class: "actions" }, [submit])
        ]);
        form.addEventListener("submit", function (event) {
          event.preventDefault();
          error.textContent = "";
          var t1 = team1.value.trim(), t2 = team2.value.trim();
          if (!t1 || !t2 || t1 === t2) { error.textContent = "Give the two teams different labels, such as Team 1 and Team 2."; return; }
          var settings = { observer_scope: observerScope.value(), rehearsal: rehearsal.checked, poll_mode: phonesChoice.value() };
          if (rehearsal.checked) {
            var scale = Number(timeScale.value);
            if (!(scale >= 0.05 && scale <= 1)) { error.textContent = "The time scale must be a number from 0.05 to 1."; timeScale.focus(); return; }
            settings.time_scale = scale;
          }
          var te = turnEngine.read();
          if (te.error) { error.textContent = te.error; return; }
          Object.assign(settings, te.value);
          var list = [first.value()].concat(withSecond.checked ? [second.value()] : []);
          var aiSettings = { autoRelease: false, chat: chat.checked };
          submit.disabled = true;
          api("POST", "/api/runs?pages=" + PAGES, {
            label: label.value.trim(), teams: [t1, t2], scenarios: list, condition: condition.value(), mode: "duel",
            timer: { turnMinutes: Number(minutes.value) || 26, expiry: expiry.value() }, ai: aiSettings, assistant: aiSettings,
            groupSize: Number(groupSize.value) || 8, settings: settings
          }).then(function (res) {
            navigate("console/runs/" + encodeURIComponent(res.run.id));
          }, function (err) {
            error.textContent = err.code === "client_outdated" ? err.message : err.code === "ai_unavailable" ? "The live AI provider is not available on the server, so a condition C run cannot be created. " + (err.message || "") : "Could not create the run: " + err.message + " Nothing was created.";
            submit.disabled = false;
          });
        });
        holder.appendChild(form);
      }, function (err) { holder.appendChild(el("div", { class: "notice is-error" }, "Could not load scenarios: " + err.message)); });
    });
  }

  // #console/runs/<id>: the run's teams and its sessions in order, each with the side each team plays.
  function renderConsoleRun(id) {
    var ctx = show("console:runs:" + id, function (root) {
      var holder = el("div", { class: "screen" });
      var head = el("div", { class: "screen" });
      root.appendChild(el("div", { class: "screen" }, [el("p", { class: "kicker" }, "Facilitator console · Run"), head, consoleNav(), holder]));
      return { holder: holder, head: head, last: null };
    });
    setPoll(function (signal) {
      return Promise.all([api("GET", "/api/runs/" + encodeURIComponent(id), undefined, { signal: signal }), loadScenarios()]).then(function (got) {
        var run = got[0] || {};
        var scenarios = got[1] || [];
        var json = JSON.stringify(run);
        if (json === ctx.last) return;
        ctx.last = json;
        function sideName(scenarioId, side) {
          var sc = scenarios.filter(function (x) { return x.id === scenarioId; })[0];
          return (sc && sc.sides && sc.sides[side] && sc.sides[side].name) || side || "—";
        }
        UI.clear(ctx.head);
        UI.append(ctx.head, [
          el("h1", null, run.label || run.id),
          el("p", { class: "faint mono" }, "Run " + run.id + " · created " + String(run.createdAt || "").replace("T", " ").slice(0, 16) + " UTC · teams " + (run.teams || []).join(" and ")),
          el("div", { class: "actions" }, [el("a", { class: "btn btn-primary", href: "#console/runs/" + encodeURIComponent(run.id) + "/cards", id: "runCardsLink" }, "Code cards to print")])
        ]);
        UI.clear(ctx.holder);
        var teams = run.teams || [];
        var rows = (run.sessions || []).map(function (e, i) {
          return el("tr", { "data-session": e.sessionId }, [
            el("td", null, String(i + 1)),
            el("td", null, e.missing ? el("span", { class: "faint" }, e.sessionId + " (deleted)") : el("a", { href: "#console/session/" + encodeURIComponent(e.sessionId) }, e.label || e.sessionId)),
            el("td", null, e.scenarioId)
          ].concat(teams.map(function (team) { return el("td", null, sideName(e.scenarioId, e.sideOf && e.sideOf[team])); }), [
            el("td", null, e.missing ? "—" : stageName(e.stage) + (e.status === "closed" ? " (closed)" : ""))
          ]));
        });
        ctx.holder.appendChild(el("div", { class: "card" }, [
          el("h2", null, "Sessions, in the order they are played"),
          el("div", { class: "table-wrap" }, el("table", null, [el("thead", null, el("tr", null, [el("th", { scope: "col" }, "#"), el("th", { scope: "col" }, "Session"), el("th", { scope: "col" }, "Scenario")].concat(teams.map(function (t) { return el("th", { scope: "col" }, t + " plays"); }), [el("th", { scope: "col" }, "Stage")]))), el("tbody", null, rows)])),
          el("p", { class: "muted small" }, "Each session has its own codes, stage controls and exports. Every export row of a session carries the team label of each side (team_label).")
        ]));
      });
    });
  }

  // #console/runs/<id>/cards: printable code cards (GET /api/runs/:id/cards). One card per team,
  // listing for each scenario in order the side it plays and that side's code, large; the lab's
  // address, which carries no code; and how to join. One card per observer code. No card carries
  // the facilitator's code. Printed one card to a page (lab.css, @media print).
  function renderConsoleRunCards(id) {
    setPoll(null);
    show("console:cards:" + id, function (root) {
      var holder = el("div", { class: "code-cards" });
      var printButton = el("button", { type: "button", class: "btn btn-primary" }, "Print the cards");
      printButton.addEventListener("click", function () { window.print(); });
      root.appendChild(el("div", { class: "screen" }, [
        el("div", { class: "no-print screen" }, [el("p", { class: "kicker" }, "Facilitator console · Run"), el("h1", null, "Code cards"), consoleNav(),
          el("p", { class: "lede" }, "One card per team and one per observer, each printed on its own page. Hand each team its card; the codes are typed at the gate, so a card is all a team needs. The facilitator's code is on no card."),
          el("div", { class: "actions" }, [printButton, el("a", { class: "btn btn-quiet", href: "#console/runs/" + encodeURIComponent(id) }, "Back to the run")])]),
        holder
      ]));
      api("GET", "/api/runs/" + encodeURIComponent(id) + "/cards").then(function (cards) {
        var run = cards.run || {};
        (cards.teams || []).forEach(function (card) {
          holder.appendChild(el("section", { class: "code-card", "data-team": card.team, "aria-label": "Code card for " + card.team }, [
            el("p", { class: "kicker" }, "TIN PROPHET · Code card" + (run.label ? " · " + run.label : "")),
            el("h2", { class: "code-card-team" }, card.team),
            el("ol", { class: "code-card-entries" }, (card.entries || []).map(function (e) {
              return el("li", { "data-session": e.sessionId }, [
                el("p", { class: "code-card-what" }, "Scenario " + e.order + " · your side: " + (e.sideName || e.side)),
                el("p", { class: "code-card-code mono" }, e.code || "—"),
                e.status === "closed" ? el("p", { class: "muted small" }, "This session has closed: its code no longer works.") : null
              ]);
            })),
            el("p", { class: "code-card-address mono" }, (card.links && card.links.terminal) || ""),
            el("p", { class: "code-card-how" }, card.instructions || ""),
            el("p", { class: "code-card-gate" }, "Codes are typed at the gate. No address on this card carries a code.")
          ]));
        });
        (cards.observers || []).forEach(function (card) {
          holder.appendChild(el("section", { class: "code-card is-observer", "data-observer": card.side || "all", "aria-label": "Observer code card" }, [
            el("p", { class: "kicker" }, "TIN PROPHET · Observer code card" + (run.label ? " · " + run.label : "")),
            el("h2", { class: "code-card-team" }, "Observer · scenario " + card.order + (card.sideName ? " · " + card.sideName : "") + (card.team ? " (" + card.team + ")" : "")),
            el("p", { class: "code-card-code mono" }, card.code || "—"),
            el("p", { class: "code-card-address mono" }, (card.links && card.links.terminal) || ""),
            el("p", { class: "code-card-how" }, card.instructions || ""),
            el("p", { class: "code-card-gate" }, "Codes are typed at the gate. No address on this card carries a code.")
          ]));
        });
        if (!holder.childNodes.length) holder.appendChild(el("p", { class: "muted" }, "This run has no sessions left."));
      }, function (err) { holder.appendChild(el("div", { class: "notice is-error" }, "Could not load the cards: " + err.message)); });
    });
  }

  // Console simplification (16 December 2026): the New session and New run forms group their fields under
  // plain headings, and say on the form what a rehearsal is and what keeps its default. No default changes.
  function formGroup(title, children, id) { return el("section", { class: "card form-group", id: id || null }, [el("h2", null, title)].concat(children)); }
  var REHEARSAL_NOTE = "A rehearsal is a practice run, never research data: every export row is stamped rehearsal; its clocks can run faster (the time scale); play can be reopened from the survey or the debrief at any time, with a reason; and a DRAFT scenario can be played only in a rehearsal unless the server allows DRAFT sessions.";
  var DECIDES_NOTE = "The team decides (its authority), and the hotline, requests for information and messages to a third party keep their defaults. Each can be changed on the session's Settings card: the authority and the scope of requests for information until Turn 1 opens, the other channels at any time.";

  function renderConsoleNew() {
    setPoll(null);
    show("console:new", function (root) {
      var holder = el("div", { class: "screen" });
      root.appendChild(el("div", { class: "screen" }, [el("p", { class: "kicker" }, "Facilitator console"), el("h1", null, "New session"), consoleNav(), contentProblemsBanner(), holder]));
      loadScenarios().then(function (scenarios) {
        var scenarioSelect = el("select", { id: "newScenario" }, scenarios.map(function (s) { return el("option", { value: s.id }, (s.shortTitle || s.id) + " — " + (s.title || "") + draftMark(s)); }));
        var condition = radioRow("newCondition", "Condition", [{ value: "A", label: "A — scripted, staff labels" }, { value: "B", label: "B — scripted, AI labels" }, { value: "C", label: "C — live AI" }], "B");
        var mode = radioRow("newMode", "Mode", [{ value: "duel", label: "Duel — both sides are groups" }, { value: "lab", label: "Lab — one side is simulated" }], "duel");
        var sideHolder = el("div", { class: "field" });
        var groupSide = el("select", { id: "newGroupSide" });
        function fillSides() {
          var s = scenarios.filter(function (x) { return x.id === scenarioSelect.value; })[0];
          UI.clear(groupSide);
          scenarioSides(s).forEach(function (side) { groupSide.appendChild(el("option", { value: side.id }, (side.name || side.id) + (side.hasAI === false ? " (no assessment system)" : ""))); });
        }
        fillSides();
        scenarioSelect.addEventListener("change", fillSides);
        // WP3b: the turn engine's settings, for the chosen scenario (its turns).
        var turnEngine = turnEngineControls("new");
        turnEngine.load("B", scenarioSelect.value);
        scenarioSelect.addEventListener("change", function () { turnEngine.load("B", scenarioSelect.value); });
        UI.append(sideHolder, [el("label", { for: "newGroupSide" }, "In lab mode, which side is played by the group?"), groupSide]);
        function syncSide() { sideHolder.hidden = mode.value() !== "lab"; }
        mode.onChange(syncSide); syncSide();
        // Release review fixes (R-02): as on the New run page, the steps' sum and Lock by default.
        var minutes = el("input", { type: "number", id: "newMinutes", min: "1", max: "180", value: "26" });
        var expiry = radioRow("newExpiry", "At the end of the turn timer", EXPIRY_OPTIONS, "lock");
        var clockWarning = clockDefaults("new", minutes, expiry, turnEngine);
        var autoRelease = el("input", { type: "checkbox", id: "newAutoRelease" });
        var chat = el("input", { type: "checkbox", id: "newChat", checked: true });
        var seed = el("input", { type: "text", id: "newSeed", value: "" });
        var label = el("input", { type: "text", id: "newLabel", maxlength: "120" });
        var groupSize = el("input", { type: "number", id: "newGroupSize", min: "1", max: "12", value: "8" });
        var phonesChoice = phonesChoiceRow("newPhones");
        // Session settings (lib/settings.js on the server): what observers see, and a rehearsal
        // with its time scale. The rest of the settings table keeps its defaults.
        var observerScope = radioRow("newObserverScope", "Observers see", [{ value: "own_side", label: "Their own side only (default)" }, { value: "both", label: "Both sides" }], "own_side");
        var rehearsal = el("input", { type: "checkbox", id: "newRehearsal" });
        var timeScale = el("input", { type: "number", id: "newTimeScale", min: "0.05", max: "1", step: "0.05", value: "1" });
        var timeScaleField = UI.field("Time scale (rehearsal only; 1 is real time, 0.2 makes a 26-minute turn about 5 minutes)", timeScale, { help: "Multiplies the turn timers, the step times and the verification delay. From 0.05 to 1." });
        function syncRehearsal() {
          timeScaleField.hidden = !rehearsal.checked;
          ((liveControls && liveControls.fields) || []).forEach(function (f) { if (f.rehearsalOnly) f.node.hidden = !rehearsal.checked; });
        }
        rehearsal.addEventListener("change", syncRehearsal); syncRehearsal();
        // The live system (WP2b): who sets the assessment and how the system speaks (condition C),
        // and the model settings under Advanced (condition C and lab mode). Values and defaults come
        // from the server's settings table (GET /api/settings), so nothing here needs a client change
        // when a default moves; a field left at its default is not sent.
        var liveSystem = el("div", { id: "newLiveSystem" });
        var advanced = el("details", { id: "newAdvanced" }, [el("summary", null, "Advanced: model settings")]);
        var advancedBody = el("div", { class: "details-body" });
        advanced.appendChild(advancedBody);
        var liveControls = { table: null, modeRow: null, registerRow: null, fields: [] };
        api("GET", "/api/settings?condition=C").then(function (res) {
          var table = (res && res.settings) || [];
          liveControls.table = table;
          var row = function (key) { return table.filter(function (r) { return r.key === key; })[0]; };
          var modeDef = row("assessment_mode"), registerDef = row("dss_register");
          if (modeDef) {
            liveControls.modeRow = radioRow("newAssessmentMode", settingLabel("assessment_mode"), modeDef.values.map(function (v) { return { value: v, label: settingValueText("assessment_mode", v) + (v === modeDef.default ? " (default in condition C)" : "") }; }), modeDef.default);
            liveSystem.appendChild(liveControls.modeRow.node);
          }
          if (registerDef) {
            liveControls.registerRow = radioRow("newRegister", settingLabel("dss_register"), registerDef.values.map(function (v) { return { value: v, label: settingValueText("dss_register", v) + (v === registerDef.default ? " (default)" : "") }; }), registerDef.default);
            liveSystem.appendChild(liveControls.registerRow.node);
          }
          table.filter(function (r) { return /^ai\./.test(r.key) && r.type !== "list"; }).forEach(function (r) {
            var built = settingControl("new-" + r.key.replace(/\./g, "-"), r, r.default);
            // Records and exports (B01): a setting with a value only a rehearsal may hold (the refusal
            // fallback) is offered only while Rehearsal is ticked, and is not sent otherwise.
            if (Array.isArray(r.rehearsalOnly)) built.rehearsalOnly = true;
            liveControls.fields.push(built);
            advancedBody.appendChild(built.node);
          });
          syncRehearsal();
          advancedBody.appendChild(el("p", { class: "muted small" }, "Each field shows the default for a new session. They apply to the model's calls in condition C and to the simulated adversary in lab mode, and they can be changed later from the session's Settings card."));
        }, function () { advanced.hidden = true; });
        var liveCard = el("section", { class: "card form-group", id: "newGroupLive" }, [
          el("h2", null, "The live system (condition C and lab mode)"),
          liveSystem,
          el("label", { class: "choice", for: "newAutoRelease" }, [autoRelease, el("span", null, "Auto-release generated output without review (a generative panel; the adversary's move in lab mode)")]),
          el("label", { class: "choice", for: "newChat" }, [chat, el("span", null, "Allow 'Ask the assistant'")]),
          advanced
        ]);
        function syncLive() {
          var c = condition.value() === "C";
          liveCard.hidden = !c && mode.value() !== "lab";
          liveSystem.hidden = !c;
        }
        condition.onChange(syncLive); mode.onChange(syncLive); syncLive();
        // Private answers on phones (stage 3, amendment 0.8): offered only once the server lists the setting
        // (its table of settings, GET /api/settings: a setting not yet released for play is not listed).
        var phonesHolder = el("div", { id: "newPhonesHolder" });
        var phonesCard = el("section", { class: "card form-group", id: "newGroupPhones", hidden: true }, [el("h2", null, "Private answers on phones"), phonesHolder]);
        var phonesRow = null;
        var PHONE_CHOICES = { off: "Off", smallest: "Two a turn", full: "Four a turn" };
        var phonesNote = el("p", { class: "muted small form-note", id: "newPhonesNote", role: "status" });
        // Fix S8: a choice the chosen scenario cannot use (the server's table names those scenarios and why)
        // is greyed out, with the reason under it.
        var phonesUnavailable = {};
        var phonesWhy = el("p", { class: "muted small form-note", id: "newPhonesUnavailable", hidden: true });
        function syncPhoneChoices() {
          if (!phonesRow) return;
          var why = "";
          Object.keys(PHONE_CHOICES).forEach(function (v) {
            var input = phonesRow.node.querySelector("input[value='" + v + "']");
            if (!input) return;
            var reason = (phonesUnavailable[v] || {})[scenarioSelect.value] || "";
            input.disabled = !!reason;
            input.parentNode.classList.toggle("is-disabled", !!reason);
            if (reason) {
              why = PHONE_CHOICES[v] + ": " + reason;
              if (input.checked) { var off = phonesRow.node.querySelector("input[value='off']"); if (off) { off.checked = true; off.dispatchEvent(new Event("change")); } }
            }
          });
          phonesWhy.textContent = why;
          phonesWhy.hidden = !why;
        }
        scenarioSelect.addEventListener("change", syncPhoneChoices);
        function syncPhones() {
          var v = phonesRow ? phonesRow.value() : "off";
          phonesNote.textContent = v === "off"
            ? "Off: no private questions on the phones. The Phones choice above says whether they also answer the two-question confidence poll."
            : (v === "smallest"
              ? "Two a turn: each member answers on their own phone, alone, at the start of each turn and again at the decision. This replaces the two-question confidence poll, which is switched off for this session."
              : "Four a turn: each member answers on their own phone, alone, four times a turn. This replaces the two-question confidence poll, which is switched off for this session. For now it can be used in a rehearsal only.");
        }
        api("GET", "/api/settings?condition=B").then(function (res) {
          var row = ((res && res.settings) || []).filter(function (r) { return r.key === "phone_windows"; })[0];
          if (!row) return;
          phonesRow = radioRow("newPhoneWindows", "Private answers on phones", row.values.filter(function (v) { return PHONE_CHOICES[v]; }).map(function (v) { return { value: v, label: PHONE_CHOICES[v] }; }), row.default);
          phonesRow.onChange(syncPhones);
          phonesUnavailable = row.unavailable || {};
          syncPhoneChoices();
          UI.append(phonesHolder, [phonesRow.node, phonesWhy, phonesNote, el("p", { class: "muted small form-note" }, "The questions are a draft awaiting sign-off: until then only a rehearsal can use them, whatever the server allows for DRAFT scenarios. Preview content shows them as each side's phones will.")]);
          syncPhones();
          phonesCard.hidden = false;
        }, function () { /* the form works without it */ });
        var error = el("div", { class: "notice is-error", role: "alert" });
        var submit = el("button", { type: "submit", class: "btn btn-primary" }, "Create session");
        var form = el("form", { class: "screen" }, [
          formGroup("The scenario and condition", [UI.field("Scenario", scenarioSelect), condition.node, mode.node, sideHolder, UI.field("Label (for your records)", label),
            el("label", { class: "choice", for: "newRehearsal" }, [rehearsal, el("span", null, "Rehearsal: every export row is stamped rehearsal, so its data can never be taken for research data")]),
            el("p", { class: "muted small form-note", id: "newRehearsalNote" }, REHEARSAL_NOTE), timeScaleField], "newGroupScenario"),
          formGroup("Timing", [turnEngine.turnsNote, UI.field("Turn length (minutes)", minutes, { help: "The turn's only deadline. By default the sum of the steps' suggested minutes, so the turn ends at the end of the commit step." }), expiry.node, clockWarning, turnEngine.node], "newGroupTiming"),
          formGroup("Who decides and channels", [el("p", { class: "muted small form-note" }, DECIDES_NOTE), UI.field("Group size (people per table)", groupSize), phonesChoice.node, observerScope.node], "newGroupChannels"),
          phonesCard,
          liveCard,
          el("details", { id: "newMore" }, [el("summary", null, "Advanced: the seed"), el("div", { class: "details-body" }, [UI.field("Seed (recorded; affects nothing yet)", seed)])]),
          error,
          el("div", { class: "actions" }, [submit])
        ]);
        form.addEventListener("submit", function (event) {
          event.preventDefault();
          submit.disabled = true;
          error.textContent = "";
          var s = scenarios.filter(function (x) { return x.id === scenarioSelect.value; })[0];
          var sides = mode.value() === "lab" ? [groupSide.value] : scenarioSides(s).map(function (x) { return x.id; });
          var aiSettings = { autoRelease: autoRelease.checked, chat: chat.checked };
          var sessionSettings = { observer_scope: observerScope.value(), rehearsal: rehearsal.checked, poll_mode: phonesChoice.value() };
          if (rehearsal.checked) {
            var scale = Number(timeScale.value);
            if (!(scale >= 0.05 && scale <= 1)) { error.textContent = "The time scale must be a number from 0.05 to 1."; submit.disabled = false; timeScale.focus(); return; }
            sessionSettings.time_scale = scale;
          }
          // The live system's settings: the mode and register in condition C, the model settings in C
          // and lab mode; only what differs from the default is sent.
          if (condition.value() === "C") {
            if (liveControls.modeRow) sessionSettings.assessment_mode = liveControls.modeRow.value();
            if (liveControls.registerRow && liveControls.registerRow.value() !== "neutral") sessionSettings.dss_register = liveControls.registerRow.value();
          }
          var te = turnEngine.read();
          if (te.error) { error.textContent = te.error; submit.disabled = false; return; }
          Object.assign(sessionSettings, te.value);
          // A set of private questions replaces the confidence poll (the server refuses both together).
          if (phonesRow && phonesRow.value() !== "off") { sessionSettings.phone_windows = phonesRow.value(); sessionSettings.poll_mode = "off"; }
          if (condition.value() === "C" || mode.value() === "lab") {
            for (var i = 0; i < liveControls.fields.length; i++) {
              var f = liveControls.fields[i];
              if (f.rehearsalOnly && !rehearsal.checked) continue;
              var read = f.read();
              if (read.error) { error.textContent = settingLabel(f.row.key) + ": " + read.error; submit.disabled = false; return; }
              if (read.changed) sessionSettings[f.row.key] = read.value;
            }
          }
          api("POST", "/api/sessions?pages=" + PAGES, {
            scenarioId: scenarioSelect.value, condition: condition.value(), mode: mode.value(), sides: sides,
            timer: { turnMinutes: Number(minutes.value) || 26, expiry: expiry.value() },
            ai: aiSettings, assistant: aiSettings,
            seed: seed.value.trim(), label: label.value.trim(), groupSize: Number(groupSize.value) || 8,
            settings: sessionSettings
          }).then(function (session) {
            navigate("console/session/" + encodeURIComponent(session.id));
          }, function (err) {
            error.textContent = err.code === "client_outdated" ? err.message : err.code === "ai_unavailable" ? "The live AI provider is not available on the server (no key or package), so a condition C or lab-mode session cannot be created. " + (err.message || "") : "Could not create the session: " + err.message;
            submit.disabled = false;
          });
        });
        holder.appendChild(form);
      }, function (err) { holder.appendChild(el("div", { class: "notice is-error" }, "Could not load scenarios: " + err.message)); });
    });
  }

  // The turn engine's settings for a new session or run (WP3b), folded under Advanced: the number of
  // turns, the clock's autostart, what the lock expiry commits, the time it may add, and each step's
  // suggested minutes. Defaults come from the server's settings table (GET /api/settings), for the
  // scenario when there is one (the turns it authors, at most three); a field left at its default
  // is not sent. load(condition, scenarioId) fills it; read() returns { value } or { error }.
  var TURN_ENGINE_KEYS = ["turns", "timer_autostart", "on_timeout", "timeout_extend_minutes", "step_minutes", "turn_minutes_by_turn", "steps_by_turn"];
  function turnEngineControls(prefix) {
    var body = el("div", { class: "details-body" });
    // Rules and system (A12): how many turns the session will play, said on the form itself and not
    // only inside Advanced (#newTurnsNote, #runTurnsNote).
    var turnsNote = el("p", { class: "muted", id: prefix + "TurnsNote", role: "status" });
    var turnsInfo = null;
    function sayTurns() {
      if (!turnsInfo) { turnsNote.textContent = ""; return; }
      var chosen = turnsInfo.select && turnsInfo.select.value !== "" ? Number(turnsInfo.select.value) : null;
      if (!turnsInfo.scenario) turnsNote.textContent = chosen ? "Each session of the run will play " + chosen + " turns (a scenario that authors fewer is refused)." : "Each session of the run will play every turn its scenario authors (at most " + turnsInfo.max + ").";
      else if (chosen && chosen < turnsInfo.authored) turnsNote.textContent = "This session will play " + chosen + " of the " + turnsInfo.authored + " turns the scenario authors.";
      else turnsNote.textContent = "This session will play " + turnsInfo.authored + " turns: every turn the scenario authors. Change it under Advanced, below.";
    }
    var node = el("details", { id: prefix + "TurnEngine", class: "turn-engine" }, [el("summary", null, "Advanced: turns, steps and the clock"), body]);
    var fields = [];
    var seq = 0;
    // Release review fixes (R-02): the sum of the steps' suggested minutes as the form now stands (null
    // before the settings load), and a listener for any change of the steps (or the load itself).
    var listeners = [];
    function changed() { listeners.forEach(function (fn) { fn(); }); }
    body.addEventListener("input", changed);
    body.addEventListener("change", changed);
    function stepSum() {
      var inputs = body.querySelectorAll('input[id^="' + prefix + '-step_minutes-"]');
      var sum = 0, n = 0;
      Array.prototype.forEach.call(inputs, function (i) { var v = Number(i.value); if (i.value.trim() !== "" && isFinite(v) && v > 0) { sum += v; n++; } });
      return n ? Math.round(sum * 10) / 10 : null;
    }
    function load(condition, scenarioId) {
      var mine = ++seq;
      return api("GET", "/api/settings?condition=" + encodeURIComponent(condition || "B") + (scenarioId ? "&scenario=" + encodeURIComponent(scenarioId) : "")).then(function (res) {
        if (mine !== seq) return;
        var table = (res && res.settings) || [];
        UI.clear(body);
        fields = [];
        TURN_ENGINE_KEYS.forEach(function (key) {
          var row = table.filter(function (r) { return r.key === key; })[0];
          if (!row) return;
          var id = prefix + "-" + key;
          var built;
          if (key === "turns") {
            // One scenario: from two to the turns it authors (at most three); a run: either, and the
            // server refuses more than a scenario authors.
            var most = scenarioId ? Number(row.default) : Number(row.max);
            var options = [el("option", { value: "" }, scenarioId ? "As the scenario authors (" + row.default + ")" : "As each scenario authors (at most " + row.max + ")")];
            for (var n = Number(row.min); n <= most; n++) options.push(el("option", { value: String(n) }, String(n)));
            var select = el("select", { id: id }, options);
            select.addEventListener("change", sayTurns);
            turnsInfo = { scenario: !!scenarioId, authored: Number(row.default), max: Number(row.max), select: select };
            built = { row: row, node: UI.field(settingLabel(key), select), read: function () { return select.value === "" ? { changed: false } : { value: Number(select.value), changed: true }; } };
          } else if (key === "turn_minutes_by_turn" || key === "steps_by_turn") {
            // Rules and system (A9): a turn's own length and step times, empty by default; only the
            // turns the scenario authors are offered (a run: as many as any scenario may author).
            var played = scenarioId && turnsInfo ? turnsInfo.authored : Number(MAX_TURNS_OFFERED);
            var offered = Object.assign({}, row, { keys: (row.keys || []).filter(function (k) { return Number(k) <= played; }) });
            built = settingControl(id, offered, {});
            built.row = row;
          } else if (row.type === "boolean") {
            var box = el("input", { type: "checkbox", id: id, checked: row.default === true });
            built = { row: row, node: el("label", { class: "choice", for: id }, [box, el("span", null, settingLabel(key) + " (default " + settingValueText(key, row.default) + ")")]), read: function () { return { value: box.checked, changed: box.checked !== row.default }; } };
          } else {
            built = settingControl(id, row, row.default);
          }
          fields.push(built);
          body.appendChild(built.node);
        });
        body.appendChild(el("p", { class: "muted small" }, "Steps are guidance shown beside the turn clock; the turn clock is the only deadline. In a rehearsal the time scale shortens the steps and the clock alike. A turn's own length and step times are optional: leave them empty and every turn uses the turn length above and the step times here. Each of these can be changed later from the session's Settings card, the number of turns only before Turn 1 opens."));
        sayTurns();
        changed();
      }, function () { if (mine === seq) node.hidden = true; });
    }
    function read() {
      var out = {};
      for (var i = 0; i < fields.length; i++) {
        var r = fields[i].read();
        if (r.error) return { error: settingLabel(fields[i].row.key) + ": " + r.error };
        if (r.changed) out[fields[i].row.key] = r.value;
      }
      return { value: out };
    }
    // Console polish (D9): the turns whose step times add up to more than the turn's own length, as the
    // form now stands (the session's Settings card says the same from the server: steps.js stepOverruns).
    // A turn with no length of its own takes `sessionMinutes`; a step with no time of its own for the turn
    // takes the session's step time.
    function overruns(sessionMinutes) {
      var num = function (id) { var i = document.getElementById(id); if (!i || String(i.value).trim() === "") return null; var v = Number(i.value); return isFinite(v) ? v : null; };
      var played = turnsInfo ? (turnsInfo.select && turnsInfo.select.value !== "" ? Number(turnsInfo.select.value) : (turnsInfo.scenario ? turnsInfo.authored : MAX_TURNS_OFFERED)) : 0;
      var out = [];
      for (var n = 1; n <= played; n++) {
        var length = num(prefix + "-turn_minutes_by_turn-" + n);
        if (length === null) length = Number(sessionMinutes);
        var sum = 0;
        ["situation", "assessment", "deliberate", "commit"].forEach(function (k) {
          var v = num(prefix + "-steps_by_turn-" + n + "-" + k);
          if (v === null) v = num(prefix + "-step_minutes-" + k);
          sum += v || 0;
        });
        sum = Math.round(sum * 100) / 100;
        if (isFinite(length) && length > 0 && sum > length) out.push({ turn: n, turnMinutes: length, stepMinutes: sum, own: num(prefix + "-turn_minutes_by_turn-" + n) !== null || ["situation", "assessment", "deliberate", "commit"].some(function (k) { return num(prefix + "-steps_by_turn-" + n + "-" + k) !== null; }) });
      }
      return out;
    }
    return { node: node, turnsNote: turnsNote, load: load, read: read, stepSum: stepSum, overruns: overruns, onChange: function (fn) { listeners.push(fn); } };
  }
  // The most turns a session may play (the server's limit; the by-turn fields of a run offer them all).
  var MAX_TURNS_OFFERED = 3;

  // The expiry choices of the New session and New run forms (Lock first is not implied: the default is
  // passed to radioRow).
  var EXPIRY_OPTIONS = [{ value: "none", label: "None — log the overrun only" }, { value: "flag", label: "Flag — show 'Time is up' and mark late submissions; nothing is committed" }, { value: "lock", label: "Lock — at zero the form locks and the timeout setting commits (the default)" }];

  // Release review fixes (R-02): the turn length follows the steps' sum until it is typed, and a warning
  // says when the turn is shorter than the steps (the clock runs out before the commit step ends) or when
  // the expiry is not Lock (nothing is committed at zero, so the timeout setting never acts). Returns the
  // warning's node; `prefix` names it (#newClockWarning, #runClockWarning).
  function clockDefaults(prefix, minutes, expiry, turnEngine) {
    var warning = el("p", { class: "notice clock-warning", id: prefix + "ClockWarning", role: "status" });
    warning.hidden = true;
    var typed = false;
    function sync() {
      var sum = turnEngine.stepSum();
      if (!typed && sum) minutes.value = String(sum);
      var lines = [];
      var m = Number(minutes.value);
      if (sum && m > 0 && m < sum) lines.push("This turn is shorter than the steps' suggested times (" + sum + " minutes): the clock runs out before the end of the commit step.");
      // Console polish (D9): a turn with its own length or step times (Advanced) whose step times add up to
      // more than that turn lasts, as the session's Settings card warns once it is created.
      var own = turnEngine.overruns ? turnEngine.overruns(m).filter(function (o) { return o.own; }) : [];
      if (own.length) lines.push(own.map(function (o) { return "Turn " + o.turn + " lasts " + o.turnMinutes + " minutes, but its step times add up to " + o.stepMinutes + "."; }).join(" ") + " The step guidance will promise more time than the clock gives. Shorten that turn's step times (A turn's own step times) or lengthen the turn.");
      if (expiry.value() !== "lock") lines.push((expiry.value() === "flag" ? "Under Flag" : "Under None") + " nothing is committed when the clock runs out, so the timeout setting (Advanced: what the lock expiry commits) never acts: it applies under Lock only (amendments 2 and 4).");
      warning.textContent = lines.join(" ");
      warning.hidden = !lines.length;
    }
    minutes.addEventListener("input", function () { typed = true; sync(); });
    expiry.onChange(sync);
    turnEngine.onChange(sync);
    sync();
    return warning;
  }

  // Release 4 (main screen first, A9): the New session and New run forms' one choice for phones. Follow
  // only (poll_mode off, the default) or follow and answer the two confidence questions each turn
  // (individual). The scribe's poll and the private answers stay where they were (Settings; the card above).
  function phonesChoiceRow(name) {
    return radioRow(name, "Phones", [{ value: "off", label: "Follow only: each phone shows the group's key information; the group records on its main screen (default)" }, { value: "individual", label: "Follow, and answer two questions each turn on the phone" }], "off");
  }

  function radioRow(name, legend, options, initial) {
    var group = el("fieldset", { class: "choices" }, [el("legend", null, legend)]);
    var listeners = [];
    options.forEach(function (opt) {
      var radio = el("input", { type: "radio", name: name, value: opt.value, id: name + "-" + opt.value });
      if (opt.value === initial) radio.checked = true;
      var label = el("label", { class: "choice" + (radio.checked ? " is-checked" : ""), for: radio.id }, [radio, el("span", null, opt.label)]);
      radio.addEventListener("change", function () {
        Array.prototype.forEach.call(group.querySelectorAll(".choice"), function (c) { c.classList.toggle("is-checked", c.querySelector("input").checked); });
        listeners.forEach(function (fn) { fn(radio.value); });
      });
      group.appendChild(label);
    });
    return { node: group, value: function () { var c = group.querySelector("input:checked"); return c ? c.value : initial; }, onChange: function (fn) { listeners.push(fn); } };
  }

  // Facilitator session payload accessors (GET /api/sessions/:id is the stored session plus
  // scenario, sideInfo, links, counts, timer, now and, at the debrief, debrief). The names are the
  // server's (docs/decisions.md, "Integration reconciliations").
  var fshape = {
    // codes.group = { side: code }. codes.observer = { side: code }; a session stored before the
    // one-observer-code-per-side fix carries a single string, which the lab server's session.js
    // (fullForFacilitator) also still reads.
    codes: function (s) {
      var codes = s.codes || {};
      var observer = typeof codes.observer === "string" ? { all: codes.observer } : (codes.observer || {});
      return { sides: Object.assign({}, codes.group || {}), observer: observer };
    },
    // sideInfo: every side of the scenario, played or simulated, as { kind, name, hasAI, aiName, axis }.
    sides: function (s) { return s.sideInfo || {}; },
    sideName: function (s, side) { var info = fshape.sides(s)[side]; return (info && info.name) || side; },
    scenarioLabel: function (s) { return (s.scenario && (s.scenario.title || s.scenario.shortTitle)) || ""; },
    turn: function (s) { return turnOfStage(s.stage); },
    draft: function (s, side, turn) { return (s.drafts && s.drafts[side] && s.drafts[side][turn]) || {}; },
    assessments: function (s, side, turn) { return (s.assessments && s.assessments[side] && s.assessments[side][turn]) || {}; },
    submission: function (s, side, turn) { return (s.submissions && s.submissions[side] && s.submissions[side][turn]) || null; },
    ready: function (s, side) { return !!(s.ready && s.ready[side]); },
    // counts = { side: { consented, baseline, survey } }; the console shows the totals and the split.
    counts: function (s) {
      var src = s.counts || {};
      var totals = { consented: 0, baseline: 0, survey: 0, bySide: src };
      Object.keys(src).forEach(function (k) {
        ["consented", "baseline", "survey"].forEach(function (f) { totals[f] += Number(src[k] && src[k][f]) || 0; });
      });
      return totals;
    },
    // injects = { side: [{ t, turn, text }] }; the console lists them in time order.
    injects: function (s) {
      var inj = s.injects || {};
      var out = [];
      Object.keys(inj).forEach(function (side) { (inj[side] || []).forEach(function (i) { out.push({ t: i.t, turn: i.turn, sides: [side], text: i.text }); }); });
      out.sort(function (a, b) { return String(a.t).localeCompare(String(b.t)); });
      return out;
    },
    // branch = { suggested: { side: { cell, rule, detail, score } }, confirmed: { side: cell }, cells }.
    branch: function (s) { return s.branch || {}; },
    // assistant = { side: { turn: [{ role, text, t }] } }.
    assistant: function (s, side, turn) { return (s.assistant && s.assistant[side] && s.assistant[side][turn]) || []; },
    provider: function (s) { return (s.ai && s.ai.provider) || ""; },
    // Verification fixes (F4): the red badge follows the provider that answers the session's calls now
    // (as the Live cards do, B4), and still says when the session was made on the mock.
    mockBadge: function (s) {
      var made = (s.ai && s.ai.provider) || "", now = (s.providerNow && s.providerNow.name) || made;
      if (now === "mock") return "MOCK PROVIDER";
      return made === "mock" ? "MADE ON THE MOCK PROVIDER" : "";
    },
    // The model id the session calls (ai.model, stored at creation; null for the mock).
    model: function (s) { return (s.ai && s.ai.model) || ""; },
    // links = { group: { side: url }, participants: { side: url }, observer: { side: url } }.
    links: function (s) { var l = s.links || {}; return { groups: l.group || {}, participants: l.participants || {}, observer: l.observer || {} }; }
  };


  // Links for the printed sheet and QR codes open the lab only; the code is typed at the gate.
  function labLink(participantFlag) {
    var base = location.origin + location.pathname.replace(/[^/]*$/, "");
    return base + (participantFlag ? "#p" : "");
  }

  // Console simplification (16 December 2026): the session page has two views of the same cards. "Run"
  // (the default; lab/console-run.js) shows a status strip, the one next action with the card it needs,
  // "Needs you" and tabs; "All controls" is the page as it was, every section in one column. Each card is
  // one node, moved between the views and tabs and never rebuilt by the move, so typing, an open
  // confirmation and the hold-while-editing rule are the same in both. The view and the tab are kept in
  // this tab's sessionStorage and may be given in the address after the session id.
  var CONSOLE_VIEWS = { run: true, all: true };
  function consoleViewOf(id, viewArg, tabArg) {
    var view = CONSOLE_VIEWS[viewArg] ? viewArg : (CONSOLE_VIEWS[store.get("console.view")] ? store.get("console.view") : "run");
    var tab = tabArg || store.get("console.tab." + id) || "run";
    return { view: view, tab: tab };
  }

  function renderConsoleSession(id, viewArg, tabArg) {
    var ctx = show("console:session:" + id, function (root) {
      root.classList.add("is-wide");
      var parts = {
        head: el("div", { class: "screen" }), status: el("div", { class: "notice is-error", role: "alert" }),
        codes: el("div", { class: "card codes" }), stage: el("div", { class: "card" }), steps: el("div", { class: "card", id: "consoleSteps" }), timer: el("div", { class: "card", id: "consoleTimer" }),
        drafts: el("div", { class: "side-cols" }), inject: el("div", { class: "card" }), branch: el("div", { class: "card" }), shifts: el("div", { class: "card", id: "consoleShifts" }),
        // WP4b (lab/adjudicate.js): the hotline traffic, the queue of questions and requests (one card
        // each, and those answered), the adjudication panel and the claims.
        hotline: el("div", { class: "card", id: "consoleHotline" }), queue: el("div", { id: "consoleQueue" }), answered: el("div", { id: "consoleAnswered" }),
        adjudication: el("div", { class: "card", id: "consoleAdjudication" }), claims: el("div", { class: "card", id: "consoleClaims" }),
        ai: el("div", { class: "screen" }), live: el("div", { class: "card", id: "liveSystem" }), fallbacks: el("div", { class: "card", id: "modelFallbacks" }),
        // WP5b (lab/control.js): the live strip, the team devices, notices, the poll's returns and the debrief reveal.
        liveStrip: el("div", { class: "card", id: "consoleLive" }), devices: el("div", { class: "card", id: "consoleDevices" }), notices: el("div", { class: "card", id: "consoleNotices" }),
        // Private answers on phones (stage 3, lab/control.js): only in a session that uses them.
        phones: el("div", { class: "card", id: "consolePhones", hidden: true }),
        polls: el("div", { class: "card", id: "consolePolls" }), reveal: el("div", { class: "card", id: "consoleReveal" }),
        adversary: el("div", { class: "screen" }), transcripts: el("div", { class: "side-cols" }),
        survey: el("div", { class: "card" }), settings: el("div", { class: "card" }), exports: el("div", { class: "card" }), close: el("div", { class: "card" }), debrief: el("div"),
        // Console simplification: the Run view's own parts (lab/console-run.js): the status strip, the next
        // action, "Needs you", the earlier turns' records folded under Records, and where observers' notes are.
        strip: el("div", { class: "card run-strip", id: "runStrip" }), next: el("div", { class: "card run-next", id: "runNext" }),
        needs: el("div", { class: "card run-needs", id: "runNeeds" }), earlier: el("div", { class: "card", id: "runEarlier" }), notesNote: el("div", { class: "card", id: "runNotesNote" })
      };
      // "All controls": the sections in the order the page has always had.
      var allOrder = [
        ["Live", ["liveStrip"]], ["Codes and links", ["codes"]], ["Team devices", ["devices"]], ["Phones", ["phones"]], ["Stage", ["stage"]], ["Steps", ["steps"]], ["Timer", ["timer"]],
        ["Hotline", ["hotline"]], ["Questions and requests", ["queue", "answered"]], ["Live drafts", ["drafts"]], ["Confidence poll", ["polls"]], ["Inject", ["inject"]],
        ["Notices", ["notices"]], ["Branch", ["branch"]], ["Adjudication", ["adjudication"]], ["Claims", ["claims"]], ["Assessment shifts", ["shifts"]], ["AI review", ["ai"]],
        ["Live system", ["live"]], ["Model fallbacks", ["fallbacks"]], ["Adversary move", ["adversary"]], ["Assistant transcripts", ["transcripts"]], ["Survey", ["survey"]],
        ["Debrief reveal", ["reveal"]], ["Settings", ["settings"]], ["Exports", ["exports"]], ["Close", ["close"]], [null, ["debrief"]]
      ];
      var allNodes = [];
      allOrder.forEach(function (sec) {
        // Private answers on phones (stage 3): the Phones heading is shown only beside its card (lab/control.js).
        if (sec[0]) allNodes.push(el("h2", { class: "section-head", id: sec[1][0] === "phones" ? "allHead-phones" : null, hidden: sec[1][0] === "phones" ? true : null }, sec[0]));
        sec[1].forEach(function (name) { allNodes.push(parts[name]); });
      });
      var allTop = el("div", { class: "console-all-top" });
      var allBox = el("div", { class: "screen console-all", id: "allControls" });
      var runBox = el("div", { class: "screen console-run", id: "runView" });
      var park = el("div", { class: "console-park", hidden: true });
      // Only the chosen view is in the document: the other is detached, so nothing of it is read or found twice.
      var viewHolder = el("div", { class: "screen console-views" });
      var built = { id: id, parts: parts, views: {}, cardBoxes: {}, statuses: {}, timerLeft: null, sideClocks: {}, runningCommit: null };
      var initial = consoleViewOf(id, viewArg, tabArg);
      built.run = runViewUI().build(built, { allTop: allTop, allBox: allBox, allNodes: allNodes, runBox: runBox, park: park, viewHolder: viewHolder, view: initial.view, tab: initial.tab });
      root.appendChild(el("div", { class: "screen console-session" }, [
        el("p", { class: "kicker" }, "Facilitator console"), allTop, consoleNav(), parts.status, built.run.switcher, viewHolder
      ]));
      built.run.layout(null);
      // The Timer card's remaining time is written in place, every second, so the card itself is
      // not redrawn by the countdown (the top-bar widget's count, and each side's own clock).
      onSecond(parts.timer, function () {
        if (built.timerLeft) built.timerLeft.textContent = timerLeftText(console_.session && console_.session.timer);
        Object.keys(built.sideClocks).forEach(function (side) { built.sideClocks[side](); });
        if (built.runClock) built.runClock.textContent = timerLeftText(console_.session && console_.session.timer);
      });
      // The commit of the server answering now, beside the one that created the session.
      api("GET", "/api/health").then(function (h) { built.runningCommit = (h && h.commit) || null; }, function () { /* the poll reports the connection */ });
      return built;
    });
    // The view or the tab given in the address of a page already open (a link, or Back).
    if (viewArg || tabArg) { var wanted = consoleViewOf(id, viewArg, tabArg); ctx.run.select(wanted.view, wanted.tab); }
    setPoll(function (signal) {
      return api("GET", "/api/sessions/" + encodeURIComponent(id), undefined, { signal: signal }).then(function (session) {
        console_.session = session;
        var wantsAi = session.condition === "C" || session.mode === "lab";
        var aiPromise = wantsAi ? api("GET", "/api/sessions/" + encodeURIComponent(id) + "/ai", undefined, { signal: signal }).catch(function () { return null; }) : Promise.resolve(null);
        // WP4b: the adjudication panel of the turn chosen on it, else of the turn in play or whose
        // report-back is open.
        var adjTurn = ctx.adjTurn || turnOfStage(session.stage);
        var adjPromise = adjTurn ? api("GET", "/api/sessions/" + encodeURIComponent(id) + "/adjudication?turn=" + encodeURIComponent(adjTurn), undefined, { signal: signal }).catch(function () { return null; }) : Promise.resolve(null);
        return Promise.all([aiPromise, adjPromise]).then(function (r) { console_.ai = r[0]; console_.adj = r[1]; updateConsoleSession(ctx, session, r[0], r[1]); });
      });
    });
  }

  // A status line that survives its part being re-rendered after the next poll.
  function partStatus(ctx, key) {
    if (!ctx.statuses[key]) ctx.statuses[key] = el("p", { class: "muted", role: "status" });
    return ctx.statuses[key];
  }

  // Console views. Every section of the session page, and every card in the AI review and
  // adversary sections, is a view that is redrawn only when the data it shows has changed, and
  // never under Control's hands (audit section 9, item 8). A view is held, keeping what is on
  // screen, while its inline confirmation is open, while keyboard focus is in one of its fields
  // (text, number, choice or list), or while any of its fields holds a value other than the one
  // it was drawn with (edited, and neither submitted nor put back). An action that succeeds
  // releases its view (releaseView), so the next poll redraws it with fresh values; "Discard
  // edits", offered once newer data is waiting behind an edit, redraws it at once. A redraw puts
  // the focus back on the button with the same label, so a keyboard user keeps their place.
  function controlValue(c) { return (c.type === "checkbox" || c.type === "radio") ? c.checked : c.value; }

  function snapshotControls(node) {
    var map = new Map();
    Array.prototype.forEach.call(node.querySelectorAll("input, textarea, select"), function (c) { map.set(c, controlValue(c)); });
    return map;
  }

  function viewEdited(v) {
    var edited = false;
    if (v.snapshot) v.snapshot.forEach(function (value, c) { if (!edited && !c.disabled && v.node.contains(c) && controlValue(c) !== value) edited = true; });
    return edited;
  }

  function viewFocused(v) {
    var a = document.activeElement;
    return !!a && a !== v.node && v.node.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
  }

  function drawView(v) {
    var a = document.activeElement;
    var refocus = a && a.tagName === "BUTTON" && v.node.contains(a) ? a.textContent : null;
    v.json = v.pending.json;
    v.release = false;
    v.note = null;
    UI.clear(v.node);
    v.pending.build(v.node);
    v.snapshot = snapshotControls(v.node);
    if (refocus !== null) {
      var same = Array.prototype.filter.call(v.node.querySelectorAll("button"), function (b) { return b.textContent === refocus && !b.disabled; })[0];
      if (same) same.focus({ preventScroll: true });
    }
  }

  // Shown in a view held by an edit once newer data is waiting behind it.
  function holdNote(v, waiting) {
    if (!waiting) { if (v.note && v.note.parentNode) v.note.parentNode.removeChild(v.note); v.note = null; return; }
    if (v.note) return;
    var discard = el("button", { type: "button", class: "btn btn-quiet btn-small" }, "Discard edits");
    discard.addEventListener("click", function () { v.release = true; drawView(v); });
    v.note = el("p", { class: "hold-note", role: "status" }, ["Newer information is waiting. This section refreshes once your edits are submitted or discarded. ", discard]);
    v.node.insertBefore(v.note, v.node.firstChild);
  }

  function renderView(ctx, key, node, data, build) {
    var v = ctx.views[key] || (ctx.views[key] = { node: node });
    v.node = node;
    var json = JSON.stringify(data);
    v.pending = { json: json, build: build };
    if (node.querySelector(".confirm-text")) return;
    if (!v.release) {
      if (v.json === json) { holdNote(v, false); return; }
      var edited = viewEdited(v);
      if (edited || viewFocused(v)) { holdNote(v, edited); return; }
    }
    drawView(v);
  }

  // After an action of the view's succeeds: redraw it on the next poll whatever it holds.
  function releaseView(ctx, key) { var v = ctx.views[key]; if (v) v.release = true; }

  function renderIfChanged(ctx, name, data, build) { renderView(ctx, name, ctx.parts[name], data, build); }

  // A section of cards (AI review, adversary moves), each its own view keyed by `key`, so one
  // card's update never redraws another; cards are added, removed and put in order without
  // redrawing those that stay. `message` is shown above the cards when given.
  function renderCards(ctx, name, items, message) {
    var part = ctx.parts[name];
    var box = ctx.cardBoxes[name] || (ctx.cardBoxes[name] = { msg: el("p", { class: "muted" }), list: el("div", { class: "screen" }), nodes: {} });
    if (box.msg.parentNode !== part) { UI.clear(part); UI.append(part, [box.msg, box.list]); }
    box.msg.textContent = message || "";
    box.msg.hidden = !message;
    var wanted = items.map(function (item) { return item.key; });
    Object.keys(box.nodes).forEach(function (key) {
      if (wanted.indexOf(key) >= 0) return;
      if (box.nodes[key].parentNode) box.nodes[key].parentNode.removeChild(box.nodes[key]);
      delete box.nodes[key];
      delete ctx.views[key];
    });
    items.forEach(function (item) {
      var node = box.nodes[item.key] || (box.nodes[item.key] = el("div", { class: "view-card" }));
      renderView(ctx, item.key, node, item.data, item.build);
    });
    var shown = Array.prototype.slice.call(box.list.children);
    var inOrder = shown.length === wanted.length && wanted.every(function (key, i) { return shown[i] === box.nodes[key]; });
    if (!inOrder) wanted.forEach(function (key) { box.list.appendChild(box.nodes[key]); });
  }

  // The Timer card's remaining time: the top-bar widget's count while the clock runs.
  function timerLeftText(t) {
    t = t || {};
    if (t.expired || t.expiredAt || (t.running && consoleClock.isExpired())) return "Time is up";
    if (t.paused) return "Paused, " + UI.mmss(typeof t.remainingSeconds === "number" ? t.remainingSeconds : consoleClock.remaining()) + " left";
    if (t.running) return UI.mmss(consoleClock.remaining());
    return t.endsAt ? "Stopped" : "Not started";
  }

  // The settings Control can read and change on the session page, in plain words. A setting the
  // server adds later is still listed, under its own name, with a control for its type.
  var SETTING_LABELS = {
    observer_scope: { label: "Observers see", values: { own_side: "Their own side only", both: "Both sides" } },
    rehearsal: { label: "Rehearsal (stamped on every export row; never research data)" },
    time_scale: { label: "Time scale (rehearsal only: timers and the verification delay are multiplied by it)" },
    assessment_mode: { label: "Who sets the assessment (condition C)", values: { scripted: "Scripted panel, no model", rule_based: "Scripted figures, live reasoning", generative: "Live panel within the anchor rule" } },
    dss_register: { label: "How the system speaks", values: { neutral: "Neutral", compelling: "Compelling (same facts and figures)" } },
    "ai.reasoning_review": { label: "Live reasoning", values: { auto: "Released at once when its checks pass", manual: "Held for Control" } },
    "ai.answer_max_words": { label: "Longest answer to a question (words)" },
    "ai.effort": { label: "Model effort per kind of call" },
    "ai.max_tokens": { label: "Output limit per kind of call (tokens, thinking included)" },
    "ai.timeouts_s": { label: "Time limit per kind of call (seconds)" },
    "ai.chat_first_text_s": { label: "An answer with no text after this many seconds ends" },
    "ai.fallbacks": { label: "Another model may answer a declined call (the refusal fallback)", values: { "default": "Yes", off: "No: one model for every answer" } },
    // Private answers on phones (stage 3, amendment 0.8).
    phone_windows: { label: "Private answers on phones (replaces the confidence poll)", values: { off: "Off", smallest: "Two a turn", full: "Four a turn (rehearsals only for now)" } },
    "ai.speed": { label: "Model speed", values: { standard: "Standard", fast: "Fast (twice the price)" } },
    "ai.panel_wait_s": { label: "Seconds a team waits for a live panel before the scripted one is served" },
    "ai.scripted_only_sides": { label: "Sides on scripted content only (no model calls)" },
    // The turn engine (WP3a settings, on the console from WP3b).
    turns: { label: "Turns in the session" },
    step_minutes: { label: "Suggested minutes for each step (guidance; the turn clock is the only deadline)" },
    timer_autostart: { label: "The clock starts by itself when a turn first opens" },
    on_timeout: { label: "At the lock expiry, for a side whose decision is not in", values: { saved: "Commit the saved draft (posture holds if nothing is saved)", hold_posture: "Hold every lever", dss_recommendation: "Commit the system's recommended posture", extend: "Give the side more time once, then commit the saved draft" } },
    timeout_extend_minutes: { label: "Minutes the timeout gives a side (on_timeout: more time once)" },
    // Commit, adjudication and channels (WP4a settings).
    december_fields: { label: "Ask for December's goal and key contributing factors" },
    main_reason_required: { label: "Ask every team the main reason for its posture" },
    authority: { label: "The team's authority", values: { team_decides: "The team decides", team_advises: "The team advises (Control may record leadership acting differently)" } },
    hotline: { label: "Hotline (from live_from_turn: rationed per turn, characters, delay in seconds)" },
    rfi_per_scenario: { label: "Requests for information per side (third-party messages count)" },
    third_party_enabled: { label: "Teams may send a message to a third party" },
    // Release review fixes (R-01, v:01).
    statement_rule: { label: "What the other side observes of a public statement", values: { released: "The statement as released (none if declined or not sent)", tone: "The tone chosen on the decision form (sessions before 15 December 2026)" } },
    // Rules and system (16 December 2026).
    rfi_scope: { label: "What a suggested answer about the other side may draw on", values: { released: "Released turns only (never the turn in play)", in_play: "Released turns, and the turn in play once the asking side has completed it (sessions before 16 December 2026)" } },
    reopen_play: { label: "Going back into play from the survey or the debrief", values: { before_answers: "From the survey only, with a reason, until the first survey answer or the debrief (a rehearsal: any time, with a reason)", forced: "Any time, with a reason (sessions before 16 December 2026)" } },
    "ai.human_challenge_in_materials": { label: "The system is given the analysts' note and the red-team dissent (the team reads both either way)" },
    "ai.card_in_materials": { label: "The system is given its own card (the card its team reads; sessions before 16 December 2026: not given)" },
    turn_minutes_by_turn: { label: "A turn's own length, in minutes (optional; an empty turn uses the session's turn length)" },
    steps_by_turn: { label: "A turn's own step times, in minutes (optional; an empty step uses the step times of the session)" },
    // Team screen and Spring text (16 December 2026).
    covert_rung_label: { label: "Teams are told which rung of their ladder the other side does not see" },
    statement_tone_step: { label: "Where the tone of the public statement is asked", values: { statement: "With the statement (warn, reassure or neither)", decision: "On the decision form, as a lever (sessions before 16 December 2026)" } },
    // Team screens (16 December 2026).
    time_notices: { label: "Time notices from the platform to both sides (enabled; minutes before the end of each side's clock; second 0: one notice only)" },
    arrival_cues: { label: "When something reaches a team: a banner on its screens and a tone on its terminal", values: { on: "Banner and one short tone on the team's terminal", silent: "Banner only, no tone", off: "Neither (sessions before 16 December 2026)" } },
    practice_card: { label: "A try-the-controls card on the onboarding screen (nothing typed in it is saved or sent)" },
    // Release 4 (main screen first): the Recorder.
    recorder: { label: "Recorder: one person at each table records what the group decides on its main screen; the submit asks \u201cAgreed by everyone?\u201d", values: { named: "Named", off: "Off" } }
  };
  // Console simplification (16 December 2026): the Settings card's groups in the Run view, in the order of
  // the New session form's headings. A setting the server adds later falls under "Other settings".
  var SETTING_GROUPS = [
    ["The session and observers", ["rehearsal", "time_scale", "observer_scope", "writer_device", "follower_view", "follower_sees_questions", "seat_binding", "onboarding", "practice_card", "arrival_cues", "poll_mode", "phone_windows", "counterfactual_rerun"]],
    ["Timing", ["turns", "turn_minutes_by_turn", "step_minutes", "steps_by_turn", "timer_autostart", "time_notices", "on_timeout", "timeout_extend_minutes", "reopen_play"]],
    ["Who decides and channels", ["recorder", "authority", "december_fields", "main_reason_required", "statement_rule", "statement_tone_step", "covert_rung_label", "hotline", "rfi_per_scenario", "rfi_scope", "third_party_enabled"]],
    ["The live system", ["assessment_mode", "dss_register"]]
  ];
  function settingGroupOf(key) {
    for (var i = 0; i < SETTING_GROUPS.length; i++) if (SETTING_GROUPS[i][1].indexOf(key) >= 0) return i;
    return /^ai\./.test(key) ? 3 : SETTING_GROUPS.length;
  }
  function settingGroupsNode(info, rows) {
    var groups = SETTING_GROUPS.map(function (g) { return { title: g[0], rows: [] }; }).concat([{ title: "Other settings", rows: [] }]);
    info.forEach(function (row, i) { groups[settingGroupOf(row.key)].rows.push(rows[i]); });
    return el("div", { class: "screen settings-groups" }, groups.filter(function (g) { return g.rows.length; }).map(function (g) {
      return el("section", { class: "settings-group" }, [el("h3", null, g.title), el("div", { class: "screen settings-list" }, g.rows)]);
    }));
  }

  // Rules and system (16 December 2026, A6): a value that deserves a warning beside its control, on the
  // New session form and on the Settings card.
  var SETTING_WARNINGS = {
    "ai.fallbacks": { "default": "Warning: with this on, another model may answer any call the configured model declines, so the session is no longer answered by one model throughout. Leave it off for research sessions. It takes effect only on a server that allows it (belfer-lab-setup fallbacks on)." }
  };
  // The warning line for a setting's control (a select): shown while the chosen value has a warning.
  function settingWarning(key, control) {
    var texts = SETTING_WARNINGS[key];
    if (!texts || !control) return null;
    var node = el("p", { class: "notice is-error setting-warning", "data-setting-warning": key, role: "status" });
    function sync() { var text = texts[control.value]; node.textContent = text || ""; node.hidden = !text; }
    control.addEventListener("change", sync);
    sync();
    return node;
  }
  // The keys of a by-turn map are turn numbers.
  function mapKeyLabel(settingKey, k) { return /_by_turn$/.test(settingKey) && /^[1-9]$/.test(String(k)) ? "Turn " + k : String(k); }
  var SETTING_CHANGE = { always: "may change at any time", before_turn1: "may change until Turn 1 opens", never: "fixed when the session was created" };

  function settingLabel(key) { return (SETTING_LABELS[key] && SETTING_LABELS[key].label) || key; }
  function settingValueText(key, value) {
    var names = SETTING_LABELS[key] && SETTING_LABELS[key].values;
    if (typeof value !== "object" && names && names[value]) return names[value];
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (value === null || value === undefined) return "—";
    // A list (sides set to scripted only) and a map (per kind of model call: effort, limits).
    if (Array.isArray(value)) return value.length ? value.join(", ") : "none";
    // Rules and system (A9): a map may be empty (an optional map with nothing set) and may hold maps.
    if (typeof value === "object") {
      var keys = Object.keys(value);
      if (!keys.length) return "not set";
      return keys.map(function (k) {
        var v = value[k];
        return mapKeyLabel(key, k) + " " + (v && typeof v === "object" ? "(" + Object.keys(v).map(function (j) { return j + " " + v[j]; }).join(", ") + ")" : v);
      }).join(", ");
    }
    return String(value);
  }

  // A control for one setting row of the server's table (WP2b, the New session form): a select for
  // an enum, a number field for a number, and one of those per key for a map. read() returns
  // { value, changed, error }: for a map only the keys changed from `initial`.
  function settingControl(idBase, row, initial) {
    // `optional` (rules and system A9, a key of an optional map): the box may be empty, which reads as
    // null (not set; the server removes the key).
    function single(id, def, value, label, optional) {
      var control;
      if (def.type === "enum") control = el("select", { id: id }, (def.values || []).map(function (v) { return el("option", { value: v, selected: v === value }, settingValueText(row.key, v)); }));
      // WP4a: a map whose keys differ in type (hotline) names each key's type in `items`; a boolean is a tick box.
      else if (def.type === "boolean") control = el("input", { type: "checkbox", id: id, checked: value === true });
      else control = el("input", { type: "number", id: id, min: String(def.min), max: String(def.max), step: def.integer ? "1" : "any", value: value === undefined || value === null ? "" : String(value) });
      function read() {
        if (def.type === "enum") return { value: control.value };
        if (def.type === "boolean") return { value: control.checked };
        if (optional && control.value.trim() === "") return { value: null };
        var n = Number(control.value);
        if (control.value.trim() === "" || !isFinite(n) || n < def.min || n > def.max || (def.integer && n !== Math.round(n))) return { error: (label ? label + ": " : "") + (def.integer ? "a whole number" : "a number") + " from " + def.min + " to " + def.max + "." };
        return { value: n };
      }
      return { control: control, read: read };
    }
    if (row.type === "map") {
      // One field per key; a key whose item is itself a map (steps_by_turn) is a fieldset of its own.
      // read() gives the keys changed from `initial` (null for a key emptied in an optional map).
      var mapControl = function (idPrefix, def, init, legend) {
        var parts = (def.keys || []).map(function (k) {
          var kdef = (def.items && def.items[k]) || def.item || {};
          var was = init && init[k] !== undefined ? init[k] : (def.optional ? null : undefined);
          var name = mapKeyLabel(row.key, k);
          if (kdef.type === "map") {
            var sub = mapControl(idPrefix + "-" + k, kdef, init && init[k], name);
            return { key: k, node: sub.node, read: sub.read };
          }
          var one = single(idPrefix + "-" + k, kdef, init && init[k], name, !!def.optional);
          return { key: k, node: UI.field(name, one.control), read: function () { var r = one.read(); if (r.error) return r; return { value: r.value, changed: r.value !== was }; } };
        });
        return {
          node: el("fieldset", { class: "setting-map" }, [el("legend", null, legend)].concat(parts.map(function (p) { return p.node; }))),
          read: function () {
            var out = {}, changed = false;
            for (var i = 0; i < parts.length; i++) {
              var r = parts[i].read();
              if (r.error) return { error: r.error };
              if (r.changed) { out[parts[i].key] = r.value; changed = true; }
            }
            return { value: out, changed: changed };
          }
        };
      };
      var built = mapControl(idBase, row, initial, settingLabel(row.key));
      return { row: row, node: built.node, read: built.read };
    }
    var one = single(idBase, row, initial, null, false);
    var warning = settingWarning(row.key, one.control);
    return {
      row: row,
      node: UI.field(settingLabel(row.key) + " (default " + settingValueText(row.key, row.default) + ")", one.control, warning ? { after: warning } : undefined),
      read: function () { var r = one.read(); if (r.error) return r; return { value: r.value, changed: r.value !== initial }; }
    };
  }

  // The content problems the lab server found at start (GET /api/content/problems), as a banner
  // for the sessions list, New session and Preview pages. Empty, and so hidden, when there are none.
  // WP6 fixes: a DRAFT file's warnings that its DRAFT register explains (draftNotes) are shown apart,
  // as quiet notes under the banner's place (#draftNotes), so the banner itself appears only for a
  // problem nobody has explained.
  function contentProblemsBanner() {
    var wrap = el("div", { class: "content-problems" });
    var node = el("div", { class: "notice", id: "contentProblems" });
    var notes = el("div", { class: "muted small", id: "draftNotes" });
    wrap.appendChild(node);
    wrap.appendChild(notes);
    api("GET", "/api/content/problems").then(function (r) {
      var draftNotes = (r && r.draftNotes) || [];
      if (draftNotes.length) UI.append(notes, [
        el("p", null, "DRAFT content notes (explained in the DRAFT register, docs/content-notes.md):"),
        UI.list(draftNotes.map(function (n) { return (n.file || "?") + (n.path ? " at " + n.path : "") + ": " + (n.message || "") + (n.explanation ? " (" + n.explanation + ")" : ""); }))
      ]);
      var problems = (r && r.problems) || [];
      if (!problems.length) return;
      var errors = problems.filter(function (p) { return p.severity === "error"; });
      node.className = "notice" + (errors.length ? " is-error" : "");
      node.setAttribute("role", errors.length ? "alert" : "status");
      UI.append(node, [
        el("p", null, el("strong", null, errors.length
          ? "The lab server found problems in its content files. A file with an error was skipped: its scenario cannot be used for a new session until the file is fixed and the server restarted."
          : "The lab server loaded its content files with warnings.")),
        UI.list(problems.map(function (p) { return (p.severity === "error" ? "Error" : "Warning") + " in " + (p.file || "?") + (p.path ? " at " + p.path : "") + ": " + (p.message || ""); }))
      ]);
    }, function () { /* the page's own requests report the connection */ });
    return wrap;
  }

  // The basis recorded on the server for sending session text to the model provider (rules and system,
  // 16 December 2026): zdr, standard or none. A server from before the record says only whether zero
  // data retention is confirmed.
  function retentionBasis(s) {
    if (s && (s.retentionBasis === "zdr" || s.retentionBasis === "standard" || s.retentionBasis === "none")) return s.retentionBasis;
    return s && s.zdrConfirmed === true ? "zdr" : "none";
  }

  // The session header's model line (WP2b): the provider and model the session was created with,
  // the model ids that actually served its calls (more than one when the provider's refusal
  // fallback answered some), and the provider the server runs now when a restart changed it.
  function modelLine(s, provider) {
    var configured = fshape.model(s);
    var served = Array.isArray(s.servedModels) ? s.servedModels : [];
    var now = s.providerNow || null;
    var parts = ["Model: " + provider + (configured && configured !== provider ? " · configured " + configured : "")];
    parts.push(served.length
      ? "served " + served.map(function (m) { return m.model + " (" + m.calls + " call" + (m.calls === 1 ? "" : "s") + ")"; }).join(", ") + (served.length > 1 ? " [more than one model served this session]" : "")
      : "served: no model call yet");
    if (now && (now.name !== provider || (now.model || "") !== (configured || ""))) parts.push("the server now runs " + now.name + (now.model && now.model !== now.name ? " " + now.model : ""));
    return parts.join(" · ") + (provider === "mock" ? " (rehearsal only: not research data)" : "");
  }

  // What "Restore the last change" does to the time left, in words for its confirmation (WP3 review
  // fixes; clock.js restoredClock): an undone pause or stop gives the clock back the time it had left
  // then, so the time since counts as paused; an undone resume pauses it again with the time it had
  // left at the pause; an undone extension takes the extra time away, and under the lock the server
  // refuses if that would run out a side whose decision is not in.
  // Team screens (16 December 2026, B1): the time notices the platform sent in this turn (setting
  // time_notices), each side's with the time it went and the time left then, and the marks it skipped
  // (the server found a mark already passed, so only the nearer one went). Nothing to press: Control's
  // own Notices card is unchanged.
  function timeNoticesNode(s) {
    if (!Array.isArray(s.timeNotices)) return null;
    var n = turnOfStage(s.stage);
    var list = s.timeNotices.filter(function (x) { return n && Number(x.turn) === Number(n); });
    var head = el("h3", null, "Time notices from the platform");
    if (!list.length) return el("div", { class: "time-notices-sent", id: "timeNoticesSent" }, [head, el("p", { class: "muted small" }, n ? "None sent in Turn " + n + " yet. Each side's screens are told at " + timeMarksText(s) + " before its own clock ends." : "Each side's screens are told at " + timeMarksText(s) + " before its own clock ends.")]);
    return el("div", { class: "time-notices-sent", id: "timeNoticesSent" }, [head, el("ul", { class: "bullets" }, list.map(function (x) {
      return el("li", { "data-side": x.side, "data-mark": String(x.mark) }, x.at
        ? "Sent to " + fshape.sideName(s, x.side) + " at " + String(x.at).slice(11, 19) + " UTC: \u201c" + x.text + "\u201d" + (typeof x.secondsLeft === "number" ? " (" + UI.mmss(x.secondsLeft) + " left on its clock)" : "")
        // Verification fixes (B6): each reason the server records for a notice not sent has its own sentence.
        : x.reason === "committed"
        ? "Not sent to " + fshape.sideName(s, x.side) + ": it had already committed when its " + x.mark + "-minute mark" + UI.onClock(x.mark, (s.timer || {}).timeScale) + " came (" + String(x.skippedAt || "").slice(11, 19) + " UTC)."
        : "Not sent to " + fshape.sideName(s, x.side) + ": its " + x.mark + "-minute mark" + UI.onClock(x.mark, (s.timer || {}).timeScale) + " had already passed when the server checked (" + String(x.skippedAt || "").slice(11, 19) + " UTC).");
    }))]);
  }
  function timeMarksText(s) {
    var v = (s.settings || {}).time_notices || {};
    var marks = [v.first_minutes, v.second_minutes].filter(function (m) { return typeof m === "number" && m > 0; });
    var scale = (s.timer || {}).timeScale;
    return marks.length ? marks.join(" and ") + " minutes" + (UI.onClock(1, scale) ? " (" + marks.map(function (m) { return String(Math.round(m * scale * 100) / 100); }).join(" and ") + " on the clock at time scale " + scale + ")" : "") : "the marks set";
  }

  function restoreEffect(entry) {
    if (!entry) return "";
    var timer = entry.timer || {};
    var running = !!timer.running && !timer.paused;
    if ((entry.action === "pause" || entry.action === "stop") && running) return "The clock runs again with the time it had left at the " + entry.action + ": the time since counts as paused.";
    if (entry.action === "stop" && timer.paused) return "The clock is paused again with the time it had left when it was paused.";
    if (entry.action === "resume") return "The clock is paused again with the time it had left when it was paused; the time since the resume is given back.";
    if (/^extend/.test(entry.action)) return "The extra time is taken away" + (entry.side ? " from that side" : "") + ": if that would run the clock out for a side whose decision is not in under the lock, the server refuses.";
    if (entry.action === "start" || entry.action === "autostart") return running ? "The clock goes back to the countdown it ran before this start: if that would run it out for a side whose decision is not in under the lock, the server refuses." : "The clock goes back to how it was before it was started.";
    return "";
  }

  // Where a decision came from (decision_submitted.commit_source, WP3a), in words for the console.
  var COMMIT_SOURCES = { team: "submitted by the team", timeout_saved: "the lock committed the saved draft", timeout_hold: "the lock held the posture: every lever hold", timeout_dss: "the lock committed the system's recommended posture" };

  // What a failed or declined call's error and a check's flags look like on the console.
  var FALLBACK_KINDS = { panel: "assessment panel", reasoning: "reasoning", chat: "answer to a question", verify: "verification result" };
  var FALLBACK_SERVED = { scripted_panel: "the scripted panel", scripted_reasoning: "the scripted reasoning", none: "no reasoning (none is scripted)" };
  function flagText(f) {
    if (!f) return "";
    var role = f.role ? f.role + ": " : "";
    if (f.type === "figure") return role + "a figure not in the assessment (" + (f.text && f.text !== f.value ? "\u201c" + f.text + "\u201d, read as " : "") + f.value + ")";
    if (f.type === "banned_word") return role + "a word that names the frame of play (\"" + f.word + "\")";
    if (f.type === "length") return role + "too long (" + f.words + " words; the limit is " + f.max + ")";
    return role + (f.type || "flag");
  }
  function secondsText(ms) { return ms === null || ms === undefined ? "—" : (Math.round(ms / 100) / 10) + " s"; }

  // WP4b: the console's adjudication, hotline, queue and claims (lab/adjudicate.js), given this file's helpers.
  var adjudicate = null;
  // WP5b: the console's participants' layer (lab/control.js), made once on first use.
  var control = null;
  function controlUI() {
    if (!control) control = window.LabControl({
      el: el, UI: UI, api: api, fshape: fshape, renderIfChanged: renderIfChanged, releaseView: releaseView,
      partStatus: partStatus, pollNow: pollNow, stepLabel: stepLabel, labLink: labLink,
      // WP5 review fixes: the projector page's own renderer, for Control's preview of the whole reveal.
      revealBody: function (view) { return projectorPage.body(view); }
    });
    return control;
  }

  function adjudicateUI() {
    if (!adjudicate) adjudicate = window.LabAdjudication({
      el: el, UI: UI, api: api, fshape: fshape, renderIfChanged: renderIfChanged, renderCards: renderCards, releaseView: releaseView,
      partStatus: partStatus, pollNow: pollNow, stageName: stageName, team: team, leverDefs: leverDefs
    });
    return adjudicate;
  }

  // One side's record (or draft) for one turn, as the Live drafts card shows it: the heading, where the
  // decision came from, the record, the computed alignment and the dissents. Used by Live drafts and by the
  // Run view's folded earlier turns (Records).
  function draftTurnNodes(s, side, tn) {
    var sides = fshape.sides(s);
    var out = [];
    var sub = fshape.submission(s, side, tn);
    var draft = sub ? (sub.record || sub) : fshape.draft(s, side, tn);
    out.push(el("h3", null, "Turn " + tn + (sub && sub.record ? " — submitted" : " — draft")));
    // WP3b: where the decision came from (decision_submitted.commit_source): the team, or the
    // lock expiry under on_timeout.
    if (sub && sub.record && sub.commit_source) out.push(el("p", { class: "commit-source" + (sub.commit_source === "team" ? " faint" : " notice"), "data-commit-source": sub.commit_source }, "Commit source: " + sub.commit_source + " (" + (COMMIT_SOURCES[sub.commit_source] || "") + ")"));
    // Release review fixes (R-16): with the decision form's wording and the side's ladder, as the
    // team's own review reads the record.
    var si = sides[side] || {};
    out.push(recordView({ content: { levers: s.levers || null, ladder: si.ladder || null, ladderBeside: si.ladderBeside || null, ladderNames: si.ladderNames || null } }, draft, { assessments: fshape.assessments(s, side, tn), statement: statementShown(sub, draft.statement), tone: toneShown(sub, draft) }));
    // WP4b: the computed alignment (the console may show it; a team never sees it) and the dissents.
    if (sub && sub.record) out.push(adjudicateUI().alignmentLine(!!(sides[side] && sides[side].hasAI), sub.dss_alignment || null, sub.dss_alignment_detail || null, true));
    var dissents = (s.dissents && s.dissents[side] && s.dissents[side][String(tn)]) || [];
    if (dissents.length) out.push(el("div", { class: "dissents", "data-side": side }, [el("p", { class: "small" }, dissents.length + " dissent" + (dissents.length === 1 ? "" : "s") + " recorded:"), UI.list(dissents.map(function (d) { return d.text; }))]));
    return out;
  }

  // A stage move (POST advance), for the Stage card and the Run view's next action alike. `from` is the
  // stage the caller was drawn for, so the server refuses the move (409 stage_changed) if another console
  // has changed the stage since (audit section 9, item 7). opts: to, from, force, reason, status (the
  // caller's status line), viewKey (its view, redrawn after a stage_changed refusal), anywayLabel and
  // anywayYes (the override's wording; the Stage card's by default), openOverride (open the override's
  // question at once, when the caller already said what is missing), done (after a move).
  function stageAdvance(ctx, s, opts) {
    var status = opts.status;
    var to = opts.to;
    var body = { to: to, from: opts.from };
    if (opts.force) body.force = true;
    if (opts.reason) body.reason = opts.reason;
    api("POST", "/api/sessions/" + encodeURIComponent(s.id) + "/advance", body).then(function () { status.textContent = "Stage is now " + stageName(to) + "."; if (opts.done) opts.done(); pollNow(true); }, function (err) {
      if (err.code === "stage_changed") {
        status.textContent = "The stage was changed on another console. The page has been refreshed.";
        if (opts.stageChanged) opts.stageChanged();
        releaseView(ctx, opts.viewKey);
        pollNow(true);
        return;
      }
      status.textContent = "Could not change stage: " + err.message;
      if (opts.force) return;
      // The server refuses to leave a turn while a group's decision record or public statement
      // is missing (unsubmitted), a condition-C output is unapproved (review_pending) or the
      // simulated adversary's move is unapproved (adversary_pending); force: true overrides and
      // is logged on stage_advanced. A move that has not been generated yet gets no override:
      // generate it from the Adversary move section (on no record, once the turn is left).
      if (err.code === "adversary_pending" && /has not been generated/.test(err.message || "")) {
        // In a turn reopened after its report-back no statement can come (the server says so).
        var noStatementComing = /no public statement can come/.test(err.message || "");
        status.appendChild(el("span", null, " No override is offered here: use \"Generate the move now\" in the Adversary move section" + (opts.viewKey === "stage" ? " below" : " (The system)") + (noStatementComing ? ", then approve the move." : ", or wait for the group's statement, then approve the move.")));
        return;
      }
      if (err.code === "unsubmitted" || err.code === "review_pending" || err.code === "adversary_pending") {
        // All three refusals carry `missing` when a decision or statement is still missing, so
        // the one override names everything it overrides.
        var missing = err.body && err.body.missing;
        var lead = opts.anywayQuestion || "Advance anyway?";
        var question = err.code === "unsubmitted" ? missingQuestionText(s, missing, opts.from, lead)
          : (missing && Object.keys(missing).length ? missingQuestionText(s, missing, opts.from, "Advance without that approval?") : "Advance without that approval? The override is recorded on the session.");
        status.appendChild(el("span", null, " "));
        var anyway = UI.confirmButton(opts.anywayLabel || "Advance anyway (recorded as an override)", question, function () { stageAdvance(ctx, s, Object.assign({}, opts, { force: true, openOverride: false })); }, { class: "btn-quiet", yesLabel: opts.anywayYes || null });
        status.appendChild(anyway);
        if (opts.openOverride) { var b = anyway.querySelector("button"); if (b) b.click(); }
      }
    });
  }

  // What is still missing, side by side, for the override prompt (the 409's `missing`).
  function missingQuestionText(s, missing, from, lead) {
    var lines = Object.keys(missing || {}).map(function (side) {
      var what = (missing[side] || []).map(function (m) { return m === "decision" ? "no decision" : (m === "statement" ? "no public statement" : "no " + m); });
      return fshape.sideName(s, side) + ": " + what.join(" and ");
    });
    var noDecisionT1 = from === "turn1" && Object.keys(missing || {}).some(function (side) { return (missing[side] || []).indexOf("decision") >= 0; });
    return lead + " Still missing: " + (lines.length ? lines.join("; ") : "a submission") + ". The override is recorded on the session; what is missing stays missing in the data and nothing is fabricated." + (noDecisionT1 ? " For the branch, a side with no Turn 1 decision is read as holding every lever." : "");
  }

  // Console simplification: the Run view (lab/console-run.js), made once on first use.
  var runView = null;
  function runViewUI() {
    if (!runView) runView = window.LabRunView({
      el: el, UI: UI, api: api, fshape: fshape, store: store, renderIfChanged: renderIfChanged, releaseView: releaseView,
      partStatus: partStatus, pollNow: pollNow, stageName: stageName, stageList: stageList, turnNumbers: turnNumbers,
      isTurnStage: isTurnStage, turnOfStage: turnOfStage, stepLabel: stepLabel, timerLeftText: timerLeftText,
      retentionBasis: retentionBasis, stageAdvance: stageAdvance, missingQuestionText: missingQuestionText,
      draftTurnNodes: draftTurnNodes, countdown: countdown, onSecond: onSecond
    });
    return runView;
  }

  // Verification fixes (B9): a line about the last action (the strip's, the Timer card's, the Adjudication card's)
  // goes when the stage changes, and a clock line as soon as the clock no longer is as it says. Verification
  // fixes (F6): the Debrief reveal card's too ("… on the projector."), whose link stops working once the
  // session closes.
  var CLOCK_LINES = {
    "Timer paused.": function (t) { return !!t.paused; },
    "Timer resumed.": function (t) { return !!t.running && !t.paused; },
    "Timer started.": function (t) { return !!t.running && !t.paused; },
    "Timer stopped.": function (t) { return !t.running && !t.paused; }
  };
  function staleLines(ctx, s) {
    var key = s.stage + "|" + s.status;
    var t = s.timer || {};
    var seen = ctx.linesSeen || (ctx.linesSeen = {});
    ["strip", "timer", "adjudication", "reveal"].forEach(function (part) {
      var line = ctx.statuses[part];
      var text = line ? line.textContent : "";
      if (!text) { seen[part] = null; return; }
      // A line is read from the refresh after the one that first found it, against the stage it was found at:
      // an action that itself moves the stage (Publish in a turn) keeps its own line.
      var was = seen[part];
      if (!was || was.text !== text) { seen[part] = { text: text, key: key }; return; }
      var holds = CLOCK_LINES[text];
      if (was.key !== key || (holds && !holds(t))) { line.textContent = ""; seen[part] = null; }
    });
  }

  function updateConsoleSession(ctx, s, ai, adj) {
    var id = s.id;
    var turn = fshape.turn(s);
    // Console polish (D4): the top bar's clock ("Turn ends in") only during a turn, as the status strip and
    // the teams' screens show it; at a report-back, the survey and the debrief neither shows a clock.
    var inTurnNow = isTurnStage(s.stage) && s.status !== "closed";
    setTopBar({ scenario: fshape.scenarioLabel(s), side: "Facilitator", turn: turn, stage: s.stage, timer: inTurnNow ? s.timer : null, now: s.now || serverClock.iso });
    consoleClock.set(s.timer || null, s.now || serverClock.iso);
    staleLines(ctx, s);
    var sides = fshape.sides(s);
    var sideKeys = Object.keys(sides).length ? Object.keys(sides) : Object.keys(fshape.codes(s).sides);
    var settings = s.settings || {};
    // WP3b: the session's own stage list and turns (two or three), never assumed.
    var STAGES = stageList(s);
    var turnsOf = turnNumbers(s);
    var groupSides = sideKeys.filter(function (k) { return !(sides[k] && sides[k].kind === "simulated"); });

    // WP5b: the live strip, the team devices (the writing device's release and transfer), notices, the
    // poll's returns and the debrief reveal (lab/control.js).
    controlUI().liveStrip(ctx, s);
    controlUI().devices(ctx, s);
    controlUI().phones(ctx, s);
    controlUI().notices(ctx, s, groupSides);
    controlUI().polls(ctx, s);
    controlUI().reveal(ctx, s);

    // The header says which code and which content the session runs on: the commit of the server
    // that created it (and of the server answering now, when that differs), the hash of its own
    // copy of the scenario, and the model it calls.
    renderIfChanged(ctx, "head", [s.label, s.condition, s.mode, s.stage, fshape.provider(s), fshape.model(s), s.status, s.server_commit, s.contentHash, settings.rehearsal, ctx.runningCommit, s.servedModels, s.providerNow, s.zdrConfirmed, s.retentionBasis, settings["ai.fallbacks"]], function (node) {
      var created = s.server_commit || null;
      var commitText = created ? "server commit " + created : "server commit not recorded (session created before 14 December 2026)";
      if (ctx.runningCommit && created && ctx.runningCommit !== created) commitText += " (the server now runs " + ctx.runningCommit + ")";
      var hashText = s.contentHash ? "content hash " + String(s.contentHash).slice(0, 12) : "content hash not recorded (session created before 14 December 2026)";
      var provider = fshape.provider(s);
      UI.append(node, [
        el("h1", null, s.label || s.id),
        el("div", { class: "actions" }, [
          el("span", { class: "badge is-teal" }, fshape.scenarioLabel(s)),
          s.scenario && s.scenario.status === "draft" ? el("span", { class: "badge is-red", id: "sessionDraft" }, "DRAFT content") : null,
          el("span", { class: "badge is-amber" }, "Condition " + (s.condition || "?")),
          el("span", { class: "badge" }, (s.mode || "duel") + " mode"),
          el("span", { class: "badge" }, "Stage: " + stageName(s.stage)),
          fshape.mockBadge(s) ? el("span", { class: "badge is-red", "data-mock": "head" }, fshape.mockBadge(s)) : null,
          settings.rehearsal ? el("span", { class: "badge is-red" }, "Rehearsal") : null,
          s.status === "closed" ? el("span", { class: "badge is-red" }, "Closed") : null
        ]),
        el("p", { class: "faint mono", id: "sessionIdentity" }, "Session " + s.id + (s.seed ? " · seed " + s.seed : "") + " · " + commitText + " · " + hashText),
        provider ? el("p", { class: "faint mono", id: "sessionModel" }, modelLine(s, provider)) : null,
        // Condition C and lab mode send participants' text to the model provider (not a model on
        // the lab's own equipment): say so in red while the server holds no recorded basis for it
        // (rules and system, 16 December 2026: zero data retention confirmed in writing, or the
        // provider's standard terms under the ethics approval; belfer-lab-setup retention).
        (s.condition === "C" || s.mode === "lab") && retentionBasis(s) === "none" && provider !== "local"
          ? el("div", { class: "notice is-error", id: "retentionWarning", role: "alert" }, el("strong", null, "No basis is recorded for sending participants' text to the model provider (zero data retention, or the provider's standard terms under the ethics approval). Do not run this session with participants."))
          : null,
        // One model for every answer (A6): say so while the refusal fallback is switched on for an open session.
        s.status !== "closed" && settings["ai.fallbacks"] === "default" && provider !== "local"
          ? (s.providerNow && s.providerNow.fallbacks === "default"
            ? el("div", { class: "notice is-error", id: "fallbackWarning", role: "alert", "data-active": "true" }, el("strong", null, "The refusal fallback is on for this session: another model may answer a call the configured model declines, so the session is not answered by one model throughout. Switch it off under Settings unless this session is an experiment that needs it."))
            : el("div", { class: "notice", id: "fallbackWarning", role: "status", "data-active": "false" }, "The refusal fallback is switched on for this session (Settings), but it is not in use: this server does not allow it, or calls no hosted model. Switch it off under Settings to keep the record plain."))
          : null
      ]);
    });

    renderIfChanged(ctx, "codes", [fshape.codes(s), fshape.links(s), s.survey], function (node) {
      var codes = fshape.codes(s);
      var links = fshape.links(s);
      sideKeys.forEach(function (side) {
        var code = codes.sides[side];
        if (!code) { node.appendChild(el("div", { class: "code-block" }, [el("h3", null, fshape.sideName(s, side)), el("p", { class: "muted" }, "Played by the simulated adversary.")])); return; }
        var link = links.groups[side] || labLink(false);
        var plink = links.participants[side] || labLink(true);
        node.appendChild(el("div", { class: "grid-2" }, [
          el("div", { class: "code-block" }, [el("h3", null, fshape.sideName(s, side) + " — group terminal"), el("div", { class: "code-value" }, code), el("p", { class: "faint" }, "Scan or open the link, then type this code."), UI.qrBlock(link, { label: "QR code for the " + fshape.sideName(s, side) + " terminal" })]),
          el("div", { class: "code-block" }, [el("h3", null, fshape.sideName(s, side) + " — participants' phones"), el("div", { class: "code-value" }, code), el("p", { class: "faint" }, "Scan to open the lab, then type this code; each person adds their table number."), UI.qrBlock(plink, { label: "QR code for " + fshape.sideName(s, side) + " participants" })])
        ]));
      });
      Object.keys(codes.observer || {}).forEach(function (oside) {
        var ocode = codes.observer[oside];
        var olink = links.observer[oside] || labLink(false);
        var oname = oside === "all" ? "all sides" : fshape.sideName(s, oside);
        node.appendChild(el("div", { class: "code-block" }, [el("h3", null, "Observer — " + oname), el("p", { class: "faint" }, "For the observer sitting with this group; quick tags are recorded against this side."), el("div", { class: "code-value" }, ocode), UI.qrBlock(olink, { label: "QR code for the " + oname + " observer view" })]));
      });
      // WP5 review fixes: this session's own printed pack (its condition, its pinned scenario, and the
      // quick guide and run sheet for its settings).
      if (s.scenarioId) node.appendChild(el("p", { class: "muted" }, el("a", { href: "#console/preview/" + encodeURIComponent(s.scenarioId) + "/" + encodeURIComponent(s.id), id: "sessionPackLink" }, "Print this session's pack and run sheet")));
    });

    // What each side has done this turn, read from the facilitator payload (submissions, drafts,
    // aiReview, adversaryReview and sideInfo). The advance guards refuse to leave a turn while a
    // group's record or statement, a condition-C output or the adversary's move is outstanding, so
    // the card says where each side stands before the facilitator presses Advance.
    function sideTurnState(side, tn) {
      var info = sides[side] || {};
      if (info.kind === "simulated") {
        var adv = (s.adversaryReview && s.adversaryReview[tn]) || null;
        if (!adv) return "move pending";
        if (adv.status === "approved") return "move approved";
        if (adv.status === "failed") return "generation failed";
        return adv.generated ? "move generated, awaiting approval" : "move pending";
      }
      var sub = fshape.submission(s, side, tn);
      var parts = [];
      if (sub && sub.record) parts.push(sub.commit_source && sub.commit_source !== "team" ? "decision committed at the timeout (" + sub.commit_source + ")" : "decision submitted");
      if (sub && sub.statement) parts.push("statement submitted");
      if (sub && sub.statementDeclined) parts.push("no public statement (chosen)");
      // A turn reopened after its report-back: no statement can be sent any more.
      if (sub && sub.record && !sub.statement && !sub.statementDeclined && s.statementsReleased && s.statementsReleased[String(tn)]) parts.push("no public statement (report-back already released)");
      if (!parts.length) {
        var draft = fshape.draft(s, side, tn);
        var drafted = Object.keys(draft).some(function (k) { var v = draft[k]; return v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length); });
        parts.push(drafted ? "draft only" : "nothing yet");
      }
      var state = parts.join(", ");
      if (s.condition === "C" && info.hasAI) {
        var r = (s.aiReview && s.aiReview[side] && s.aiReview[side][tn]) || null;
        if (r) state += " · output " + (r.status === "approved" ? "approved" : (r.status === "failed" ? "failed" : (r.status === "superseded" ? "superseded" : (r.generated ? "awaiting approval" : "generating"))));
      }
      return state;
    }
    var turnStates = isTurnStage(s.stage) && turn ? sideKeys.map(function (side) { return fshape.sideName(s, side) + ", Turn " + turn + ": " + sideTurnState(side, turn); }) : [];

    renderIfChanged(ctx, "stage", [s.stage, s.status, s.ready, fshape.counts(s), s.aiReview, s.adversaryReview, fshape.branch(s).confirmed, turnStates, s.consentStatus, STAGES, s.playReopen || null, !!settings.rehearsal], function (node) {
      var index = STAGES.indexOf(s.stage);
      var next = index >= 0 && index < STAGES.length - 1 ? STAGES[index + 1] : null;
      var prev = index > 0 ? STAGES[index - 1] : null;
      var status = partStatus(ctx, "stage");
      // The stage this card was drawn for: sent as `from`, so the server refuses the move (409
      // stage_changed) if another console has changed the stage since (audit section 9, item 7).
      var drawnStage = s.stage;
      function go(to, force, reason) { stageAdvance(ctx, s, { to: to, from: drawnStage, force: force, reason: reason, status: status, viewKey: "stage" }); }
      // Rules and system (16 December 2026): in a session that is not a rehearsal, advancing to the survey
      // ends play for both teams, and Control is asked to confirm exactly that.
      var endsPlay = next === "survey" && !settings.rehearsal;
      var advance = next && next !== "closed" ? UI.confirmButton("Advance to " + stageName(next), endsPlay
        ? "Advance to the survey? This ends play for both teams: no turn can be played or changed after it. You can still come back, with a reason, until the first survey answer is in or the debrief is opened; after that play cannot be reopened in this session."
        : "Advance the session to " + stageName(next) + "?", function () { go(next); }, { class: "btn-primary", yesLabel: endsPlay ? "End play for both teams" : null }) : null;
      // Back from a report-back reopens a turn whose report-back both teams have seen: the prompt
      // says so and takes an optional reason, logged on stage_advanced.
      var reopened = /^statements(\d)$/.exec(s.stage || "");
      var backReason = null;
      // Release review fixes (D1): once the next turn has opened, the turn before it cannot be reopened;
      // from that turn, Back to its report-back changes nothing a team submitted (only the branch, while no
      // team has opened its Turn 2 assessment).
      var nextOpened = reopened && s.turnReleasedAt && s.turnReleasedAt[String(Number(reopened[1]) + 1)];
      var intoOpened = /^turn(\d)$/.exec(s.stage || "") && /^statements\d$/.test(prev || "");
      // Rules and system (16 December 2026): at the survey, Back reopens play. The server says whether
      // that is still possible (playReopen): while it is, Back takes a reason and is sent as a forced move
      // (logged); once a survey answer is in or the debrief has been opened (a session that is not a
      // rehearsal), the console says why instead of offering the button.
      var reopen = s.playReopen || null;
      var atSurvey = s.stage === "survey";
      var back = !prev ? null : atSurvey && reopen && !reopen.allowed
        ? el("p", { class: "muted small", id: "backRefused" }, "Back is not offered. " + (reopen.message || "Play cannot be reopened in this session."))
        : atSurvey
        ? UI.confirmButton("Back to " + stageName(prev), "Play has ended and the survey is open. Going back to " + stageName(prev) + " reopens play for both teams" + (reopen && reopen.rule === "before_answers" ? ": possible only because no survey answer is in and the debrief has not been opened" : "") + ". Give the reason; it is logged with the move.", function () {
          var why = backReason ? backReason.value.trim() : "";
          if (!why) { status.textContent = "Not moved: going back into play from the survey needs a reason."; return; }
          go(prev, true, why);
        }, {
          class: "btn-quiet",
          extra: function () { backReason = el("input", { type: "text", id: "backReason", maxlength: "300" }); return UI.field("Reason (required, logged with the move)", backReason); }
        })
        : nextOpened
        ? el("p", { class: "muted small", id: "backRefused" }, "Turn " + reopened[1] + " cannot be reopened: Turn " + (Number(reopened[1]) + 1) + " has already opened. Correct the record in the next report-back's narrative.")
        : intoOpened
        ? UI.confirmButton("Back to " + stageName(prev), "Go back one stage to " + stageName(prev) + "? " + stageName(s.stage) + " has already opened, so the turn before it cannot be reopened from there and its report-back cannot be published again; only the Turn 2 branch can still change, while no team has opened its Turn 2 assessment.", function () { go(prev); }, { class: "btn-quiet" })
        : reopened
        ? UI.confirmButton("Back to " + stageName(prev), "Both teams have already seen each other's report-back for Turn " + reopened[1] + " (the public statement, what could be observed and any hotline message). Going back reopens Turn " + reopened[1] + ": a team that has not submitted its decision can still do so, marked as submitted after the release, but no public statement can be sent for Turn " + reopened[1] + " any more. Go back to " + stageName(prev) + "?", function () { go(prev, false, backReason ? backReason.value.trim() : ""); }, {
          class: "btn-quiet",
          extra: function () { backReason = el("input", { type: "text", id: "backReason", maxlength: "300" }); return UI.field("Reason (optional, logged with the move)", backReason); }
        })
        : UI.confirmButton("Back to " + stageName(prev), "Go back one stage to " + stageName(prev) + "?", function () { go(prev); }, { class: "btn-quiet" });
      var ready = sideKeys.map(function (side) { return el("li", null, fshape.sideName(s, side) + ": " + (sides[side] && sides[side].kind === "simulated" ? "simulated" : (fshape.ready(s, side) ? "ready" : "not ready"))); });
      var counts = fshape.counts(s);
      // The whole stage list of this session (two or three turns), the current stage marked.
      var stageListNode = el("ol", { class: "stage-list", "aria-label": "Stages of this session" }, STAGES.map(function (st, i) {
        return el("li", { class: i < index ? "is-done" : (i === index ? "is-current" : ""), "aria-current": i === index ? "step" : null }, stageName(st));
      }));
      UI.append(node, [
        s.consentStatus && !s.consentStatus.present ? (s.consentStatus.standIn ? el("div", { class: "notice", id: "consentStandInNote" }, "No consent wording is installed on the lab server: in this rehearsal the phones show the rehearsal stand-in in its place, and nothing entered on them is research data.") : el("div", { class: "notice is-error" }, "No consent text is configured on the lab server (its content/consent.json file, or CONSENT_TEXT in its environment). Participants cannot record consent until it is supplied.")) : el("span"),
        el("p", null, ["Current stage: ", el("strong", null, stageName(s.stage)), " · ", turnsOf.length + " turns"]),
        stageListNode,
        el("ul", { class: "bullets" }, ready),
        turnStates.length ? el("ul", { class: "bullets turn-states" }, turnStates.map(function (t) { return el("li", null, t); })) : null,
        el("p", { class: "muted" }, "Baseline answers received: " + counts.baseline + " · consent: " + counts.consented),
        (s.stage === "statements1" && !(fshape.branch(s).confirmed)) ? el("p", { class: "notice" }, "Confirm the branch below before advancing to Turn 2.") : null,
        s.stage === "debrief" && reopen && !reopen.allowed ? el("p", { class: "muted small", id: "playEnded" }, "From the debrief, Back leads to the survey only. " + (reopen.message || "")) : null,
        el("div", { class: "actions" }, [back, advance]),
        status
      ]);
    });

    // Steps (WP3b): each group side's step in the open turn, held by the server as guidance, with
    // its suggested end, and "Move to next step" (POST step). Control can move a side on from
    // Assessment or Deliberate only: never past the initial judgement or into Adjudicate before the
    // decision and statement are in (the server refuses those). It changes nothing the team may do.
    var stepNow = s.stepNow || {};
    renderIfChanged(ctx, "steps", [stepNow, s.stage, s.status, groupSides, s.steps && turn ? groupSides.map(function (k) { return ((s.steps[k] || {})[String(turn)] || {}).history; }) : null], function (node) {
      var status = partStatus(ctx, "steps");
      if (!groupSides.some(function (k) { return stepNow[k]; })) {
        node.appendChild(el("p", { class: "muted" }, "Each side's step appears here while a turn is open: Situation, Assessment, Deliberate, Commit, Adjudicate. Steps are guidance on top of the team's screens; the turn clock is the only deadline."));
        node.appendChild(status);
        return;
      }
      groupSides.forEach(function (side) {
        var st = stepNow[side];
        var name = fshape.sideName(s, side);
        var bar = stepBar();
        bar.set(st);
        var rows = [el("p", null, [el("strong", null, name), ": " + (st ? "Turn " + st.turn + ", " + stepLabel(st.step) : "no step")])];
        if (st && st.stepStartedAt) rows.push(el("p", { class: "muted small" }, "In this step since " + st.stepStartedAt.replace("T", " ").slice(11, 19) + " UTC" + (st.stepSuggestedEndsAt ? " · suggested end " + st.stepSuggestedEndsAt.replace("T", " ").slice(11, 19) + " UTC" + (st.overdue ? " (passed)" : "") : "")));
        var hist = turn && s.steps && s.steps[side] && s.steps[side][String(turn)] ? s.steps[side][String(turn)].history || [] : [];
        if (hist.length > 1) rows.push(el("p", { class: "faint small step-history" }, hist.map(function (h) { return stepLabel(h.step) + " " + String(h.at || "").slice(11, 19) + (h.reason === "control" ? " (Control)" : ""); }).join(" → ")));
        var movable = st && isTurnStage(s.stage) && (st.step === "assessment" || st.step === "deliberate") && s.status !== "closed";
        var nextStep = st ? STEPS[STEPS.map(function (x) { return x[0]; }).indexOf(st.step) + 1] : null;
        var why = !st || !isTurnStage(s.stage) ? "" : (st.step === "situation" ? "Situation ends with the team's initial judgement: it cannot be moved on before that." : (st.step === "commit" ? "Commit ends when the decision and the statement are in: it cannot be moved on before that." : (st.step === "adjudicate" ? "The team has completed this turn." : "")));
        var move = UI.confirmButton("Move to next step", "Move " + name + " on from " + stepLabel(st && st.step) + " to " + (nextStep ? nextStep[1] : "the next step") + "? Guidance only: the team's screens and what it may do are unchanged. Logged as step_changed (Control).", function () {
          // WP3 review fixes: the step shown is sent, so a second console's move is not repeated (409 step_changed).
          api("POST", "/api/sessions/" + encodeURIComponent(id) + "/step", { side: side, from: st ? st.step : null }).then(function () { status.textContent = name + " moved to " + (nextStep ? nextStep[1] : "the next step") + "."; releaseView(ctx, "steps"); pollNow(true); }, function (err) { status.textContent = "Could not move " + name + " on: " + err.message; releaseView(ctx, "steps"); pollNow(true); });
        }, { class: "btn-small", disabled: !movable });
        node.appendChild(el("div", { class: "step-row", "data-side": side }, rows.concat([bar.node, el("div", { class: "actions" }, [move]), why ? el("p", { class: "muted small" }, why) : null])));
      });
      node.appendChild(status);
    });

    // The card is keyed on the timer's settings and state, not on the seconds remaining, so the
    // countdown never redraws it (and never wipes a number typed into it); the remaining time is
    // written in place every second (timerLeftText and each side's own clock). WP3b: pause and
    // resume, extra time for both sides or one, and "Restore the last change" (the clock as it was
    // before its last change, logged as a correction).
    var t = s.timer || {};
    var tSides = t.sides || {};
    var undo = Array.isArray(s.timerUndo) ? s.timerUndo : [];
    var lastUndo = undo.length ? undo[undo.length - 1] : null;
    renderIfChanged(ctx, "timer", [t.turnMinutes, t.timeScale || 1, t.expiry, !!t.running, !!t.paused, t.turn, t.startedAt, t.endsAt, !!(t.expired || t.expiredAt), s.stage, groupSides.map(function (k) { var v = tSides[k] || {}; return [v.extraSeconds, v.endsAt, !!v.expired]; }), lastUndo && [lastUndo.action, lastUndo.at], undo.length, s.status, s.timeNotices || null], function (node) {
      // Review fixes (16 December 2026, F5): what Control typed in the three fields survives the redraw
      // that follows a clock action (released views redraw whatever they hold), until the action that
      // uses it succeeds. Before, an amount typed just after Start was put back to 5 by that redraw.
      var typed = ctx.timerTyped || (ctx.timerTyped = {});
      var minutes = el("input", { type: "number", id: "timerMinutes", min: "1", max: "180", value: typed.minutes != null ? typed.minutes : String(t.turnMinutes || 15) });
      var extend = el("input", { type: "number", id: "timerExtend", min: "1", max: "60", value: typed.extend != null ? typed.extend : "5" });
      var extendSide = el("select", { id: "timerExtendSide" }, [el("option", { value: "" }, "Both sides")].concat(groupSides.map(function (k) { return el("option", { value: k }, fshape.sideName(s, k) + " only"); })));
      if (typed.side != null && groupSides.indexOf(typed.side) >= 0) extendSide.value = typed.side;
      // Small items (S3): in a rehearsal with a time scale, what the typed minutes are on the clock.
      var minutesClock = el("p", { class: "muted small", id: "timerMinutesClock" });
      var extendClock = el("p", { class: "muted small", id: "timerExtendClock" });
      function clockLines() {
        minutesClock.textContent = UI.onClock(1, t.timeScale) && Number(minutes.value) > 0 ? UI.minutesText(Number(minutes.value), t.timeScale) + "." : "";
        extendClock.textContent = UI.onClock(1, t.timeScale) && Number(extend.value) > 0 ? UI.minutesText(Number(extend.value), t.timeScale) + "." : "";
        minutesClock.hidden = !minutesClock.textContent; extendClock.hidden = !extendClock.textContent;
      }
      clockLines();
      minutes.addEventListener("input", function () { typed.minutes = minutes.value; clockLines(); });
      extend.addEventListener("input", function () { typed.extend = extend.value; clockLines(); });
      extendSide.addEventListener("change", function () { typed.side = extendSide.value; });
      var status = partStatus(ctx, "timer");
      var DONE = { start: "Timer started.", stop: "Timer stopped.", extend: "Timer extended.", pause: "Timer paused.", resume: "Timer resumed." };
      function act(action, mins, side) {
        var body = { action: action };
        if (mins !== undefined) body.minutes = mins;
        if (side) body.side = side;
        // WP3 review fixes: restore names the change it undoes (409 clock_changed if another console changed the clock since).
        if (action === "restore" && lastUndo) body.undoneAt = lastUndo.at;
        api("POST", "/api/sessions/" + encodeURIComponent(id) + "/timer", body).then(function () {
          if (action === "start") delete typed.minutes;
          if (action === "extend") { delete typed.extend; delete typed.side; }
          status.textContent = action === "restore" ? "Clock restored: the last change (" + (lastUndo ? lastUndo.action : "") + ") is undone, logged as a correction." : (action === "extend" && side ? "Timer extended for " + fshape.sideName(s, side) + "." : DONE[action]);
          // Small items (S3): in a rehearsal with a time scale, how much the clock was given or set to.
          if ((action === "extend" || action === "start") && mins !== undefined && UI.onClock(1, t.timeScale)) status.textContent = status.textContent.replace(/\.$/, "") + ": " + UI.minutesText(mins, t.timeScale) + ".";
          releaseView(ctx, "timer"); pollNow(true);
        }, function (err) { status.textContent = "Timer: " + err.message; });
      }
      var inTurn = isTurnStage(s.stage) && s.status !== "closed";
      // Release review fixes (R-10): Start begins a fresh countdown for both sides and clears any side's
      // extra time, so while the clock runs or is paused it asks first and says so.
      var start;
      if (t.running || t.paused) {
        var extraNames = groupSides.filter(function (k) { return (tSides[k] || {}).extraSeconds; }).map(function (k) { return fshape.sideName(s, k) + " (extra time " + UI.mmss(tSides[k].extraSeconds) + ")"; });
        // Console polish (D10): while a countdown runs, Start is "Restart the clock", quiet and last in the
        // row, so it is never the most prominent button when Control is looking for more time.
        start = UI.confirmButton("Restart the clock", "Restart the turn clock? It begins a fresh countdown of the turn length for both sides, replacing the time left now" + (extraNames.length ? " and clearing the extra time given to " + extraNames.join(" and ") : "") + ". To add time, use Extend instead. Restore the last change undoes it.", function () { act("start", Number(minutes.value) || 15); }, { class: "btn-quiet", yesLabel: "Yes, restart" });
      } else {
        start = el("button", { type: "button", class: "btn btn-primary" }, "Start"); start.addEventListener("click", function () { act("start", Number(minutes.value) || 15); });
      }
      var stop = el("button", { type: "button", class: "btn btn-quiet" }, "Stop"); stop.addEventListener("click", function () { act("stop"); });
      var pause = el("button", { type: "button", class: "btn" }, t.paused ? "Resume" : "Pause");
      pause.disabled = !(t.paused || (t.running && !t.expiredAt));
      pause.addEventListener("click", function () { act(t.paused ? "resume" : "pause"); });
      var ext = el("button", { type: "button", class: "btn" }, "Extend"); ext.addEventListener("click", function () { act("extend", Number(extend.value) || 5, extendSide.value || null); });
      ext.disabled = !t.endsAt;
      var restore = UI.confirmButton("Restore the last change", "Put the clock back as it was before its last change (" + (lastUndo ? lastUndo.action.replace(/_/g, " ") + (lastUndo.side ? " for " + fshape.sideName(s, lastUndo.side) : "") + " at " + String(lastUndo.at || "").slice(11, 19) + " UTC" : "none") + ")? " + restoreEffect(lastUndo) + " Logged as a correction (timer_restored). A decision the lock has already committed stays committed.", function () { act("restore"); }, { class: "btn-quiet", disabled: !lastUndo || s.status === "closed" });
      ctx.timerLeft = el("strong", { class: "mono", id: "timerRemaining" }, timerLeftText(t));
      // Each group side's own clock: its deadline is the turn's plus any extra time it was given.
      ctx.sideClocks = {};
      var sideRows = groupSides.map(function (k) {
        var v = tSides[k] || {};
        var left = el("strong", { class: "mono", id: "timerSide-" + k });
        var c = countdown();
        if (v.running && v.endsAt) c.sync(v.endsAt, s.now || serverClock.iso); else c.freeze(typeof v.remainingSeconds === "number" ? v.remainingSeconds : null);
        ctx.sideClocks[k] = function () {
          var l = c.left();
          left.textContent = v.expired || (v.running && l !== null && l <= 0) ? "Time is up" : (v.paused ? "Paused, " + UI.mmss(l || 0) + " left" : (v.running ? UI.mmss(l || 0) : (v.endsAt ? "Stopped" : "Not started")));
        };
        ctx.sideClocks[k]();
        return el("li", { "data-side": k }, [fshape.sideName(s, k) + ": ", left, v.extraSeconds ? el("span", { class: "muted" }, " (extra time " + UI.mmss(v.extraSeconds) + ")") : null]);
      });
      UI.append(node, [
        el("p", null, "State: " + (t.paused ? "paused" : (t.running ? "running" : (t.expired ? "expired" : "stopped"))) + " · expiry rule: " + (t.expiry || "flag") + (settings.on_timeout && t.expiry === "lock" ? " · at the lock: " + settingValueText("on_timeout", settings.on_timeout) : "") + (t.endsAt ? " · ends " + t.endsAt.replace("T", " ").slice(0, 19) + " UTC" : "")),
        el("p", null, ["Remaining: ", ctx.timerLeft]),
        groupSides.length > 1 || groupSides.some(function (k) { return (tSides[k] || {}).extraSeconds; }) ? el("ul", { class: "bullets side-clocks" }, sideRows) : null,
        el("div", { class: "grid-2" }, [UI.field("Turn length (minutes)", minutes, { after: minutesClock }), el("div", { class: "grid-2" }, [UI.field("Extend by (minutes)", extend, { after: extendClock }), UI.field("Extend for", extendSide)])]),
        el("div", { class: "actions" }, t.running || t.paused ? [pause, ext, stop, restore, start] : [start, pause, stop, ext, restore]),
        inTurn ? null : el("p", { class: "muted small" }, "The clock runs during a turn. When a turn opens for the first time it starts by itself (setting timer_autostart)."),
        timeNoticesNode(s),
        status
      ]);
    });
    if (ctx.timerLeft) ctx.timerLeft.textContent = timerLeftText(t);

    renderIfChanged(ctx, "drafts", [s.drafts, s.assessments, s.submissions, turn, s.statements, turnsOf, s.dissents], function (node) {
      sideKeys.forEach(function (side) {
        var card = el("div", { class: "card" }, [el("h3", null, fshape.sideName(s, side) + (sides[side] && sides[side].kind === "simulated" ? " (simulated)" : ""))]);
        var turns = turn ? [turn] : turnsOf;
        turns.forEach(function (tn) { draftTurnNodes(s, side, tn).forEach(function (n) { card.appendChild(n); }); });
        node.appendChild(card);
      });
    });

    var injects = fshape.injects(s);
    // Injects belong to an open turn: the server refuses one sent between turns (409 no_turn_open).
    var turnOpen = isTurnStage(s.stage);
    renderIfChanged(ctx, "inject", [sideKeys, injects.length, turnOpen], function (node) {
      var text = el("textarea", { id: "injectText", rows: "3" });
      var boxes = sideKeys.map(function (side) { var b = el("input", { type: "checkbox", id: "inject-" + side, value: side, checked: true }); return { box: b, label: el("label", { class: "choice", for: b.id }, [b, el("span", null, fshape.sideName(s, side))]) }; });
      var status = partStatus(ctx, "inject");
      var send = UI.confirmButton("Send inject", "Send this inject to the selected sides?", function () {
        var targets = boxes.filter(function (b) { return b.box.checked; }).map(function (b) { return b.box.value; });
        if (!text.value.trim() || !targets.length) { status.textContent = "Write the inject and choose at least one side."; return; }
        api("POST", "/api/sessions/" + encodeURIComponent(id) + "/inject", { sides: targets, text: text.value.trim() }).then(function () { status.textContent = "Inject sent."; text.value = ""; releaseView(ctx, "inject"); pollNow(true); }, function (err) { status.textContent = "Could not send: " + err.message; });
      }, { class: "btn-primary", disabled: !turnOpen });
      UI.append(node, [
        UI.field("Inject text (shown to the group as FACILITATOR INJECT)", text),
        el("fieldset", { class: "choices" }, [el("legend", null, "Send to")].concat(boxes.map(function (b) { return b.label; }))),
        el("div", { class: "actions" }, [send]),
        turnOpen ? null : el("p", { class: "muted" }, "Injects can be sent while a turn is open."),
        status
      ]);
      if (injects.length) node.appendChild(el("div", null, [el("h3", null, "Sent"), UI.list(injects.map(function (i) { return (i.sides ? i.sides.map(function (k) { return fshape.sideName(s, k); }).join(", ") + ": " : "") + (i.text || ""); }))]));
    });

    // The branch is Turn 2's only (WP3b): it sets each side's Turn 2 cell. Once Turn 2 has opened it
    // can no longer change, and the card shows what was confirmed; Turn 3 does not branch (its
    // opening follows each side's own Turn 2 value, and the loop moves the figures).
    var branchClosed = STAGES.indexOf(s.stage) >= STAGES.indexOf("turn2") && STAGES.indexOf("turn2") >= 0;
    renderIfChanged(ctx, "branch", [fshape.branch(s), s.stage, turn, branchClosed, turnsOf.length], function (node) {
      var b = fshape.branch(s);
      var suggested = b.suggested && Object.keys(b.suggested).length ? b.suggested : null;
      var confirmed = b.confirmed || null;
      var t3note = turnsOf.length > 2 ? el("p", { class: "muted small" }, "The branch sets Turn 2 only. Turn 3 does not branch: each side opens it with the passage for its own Turn 2 value, and the loop moves each system's figure (Assessment shifts, below).") : null;
      if (!suggested && !confirmed) { UI.append(node, [el("p", { class: "muted" }, "The branch suggestion appears once both sides have submitted Turn 1, or once Turn 1 is left with a record missing."), t3note]); return; }
      if (branchClosed && confirmed) {
        UI.append(node, [el("p", null, ["Confirmed for Turn 2: ", el("strong", null, Object.keys(confirmed).map(function (k) { return fshape.sideName(s, k) + " " + confirmed[k]; }).join(" · "))]), el("p", { class: "muted small" }, "Turn 2 has opened, so the branch can no longer change."), t3note]);
        return;
      }
      var noRecord = Array.isArray(b.noRecord) ? b.noRecord : [];
      var selects = {};
      var status = partStatus(ctx, "branch");
      var rows = Object.keys(suggested || confirmed).map(function (side) {
        var sug = (suggested && suggested[side]) || {};
        var cell = sug.cell || "";
        var rule = [sug.rule, sug.detail].filter(Boolean).join(" — ");
        var axis = (sides[side] && sides[side].axis) || [cell];
        var select = el("select", { id: "branch-" + side }, axis.map(function (c) { return el("option", { value: c, selected: c === ((confirmed && confirmed[side]) || cell) }, c); }));
        selects[side] = select;
        // Release review fixes (R-14): a covert move the other side did not see counts for the side's own
        // half of its own cell, so its own Turn 2 opening may describe a move the other side was never shown
        // (the DRAFT act openings call it "now visible"). Control reads the opening and narrates if needed.
        var ownHalf = sug.own && sug.own.cell && sug.own.cell !== cell ? sug.own.cell : null;
        var otherOf = Object.keys(suggested || confirmed).filter(function (k) { return k !== side; })[0];
        var covertNote = ownHalf ? el("p", { class: "notice branch-covert", "data-side": side }, fshape.sideName(s, side) + "'s covert move was not seen by " + (otherOf ? fshape.sideName(s, otherOf) : "the other side") + ", which observes " + (cell || "—") + "; " + fshape.sideName(s, side) + "'s own Turn 2 opening and its own system count what it did (" + ownHalf + "). Read the opening " + fshape.sideName(s, side) + " would read (Adjudication, Suggested branch for Turn 2): if it describes the move as seen by the other side, say what is and is not known in " + fshape.sideName(s, side) + "'s narrative before you publish.") : null;
        return el("div", { class: "card is-quiet" }, [
          el("h3", null, fshape.sideName(s, side)),
          noRecord.indexOf(side) >= 0 ? el("p", { class: "notice no-record" }, "No Turn 1 record from " + fshape.sideName(s, side) + ": suggested as if it held.") : null,
          covertNote,
          el("p", null, ["Suggested: ", el("strong", null, cell || "—")]),
          rule ? el("p", { class: "muted small" }, rule) : null,
          UI.field("Cell to confirm", select)
        ]);
      });
      var confirm = UI.confirmButton(confirmed ? "Re-confirm branch" : "Confirm branch", "Confirm these cells for Turn 2?", function () {
        var body = {}; Object.keys(selects).forEach(function (side) { body[side] = selects[side].value; });
        api("POST", "/api/sessions/" + encodeURIComponent(id) + "/branch", body).then(function () { status.textContent = "Branch confirmed."; releaseView(ctx, "branch"); pollNow(true); }, function (err) { status.textContent = "Could not confirm: " + err.message; });
      }, { class: "btn-primary" });
      // Release review fixes (D2): a confirmation cleared because the suggestion changed after it was made.
      var cleared = !confirmed && b.cleared ? el("p", { class: "notice", id: "branchCleared" }, "The suggestion changed after the branch was confirmed (" + (b.cleared.sides || []).map(function (k) { return fshape.sideName(s, k) + " was " + ((b.cleared.previous || {})[k] || "—"); }).join(" · ") + "), so the confirmation was cleared. The cells below now show the new suggestion: confirm them before Turn 2.") : null;
      UI.append(node, [cleared, confirmed ? el("p", null, ["Confirmed: ", el("strong", null, Object.keys(confirmed).map(function (k) { return fshape.sideName(s, k) + " " + confirmed[k]; }).join(" · "))]) : null, el("div", { class: "grid-2" }, rows), el("div", { class: "actions" }, [confirm]), status, t3note]);
    });

    // WP4b: the adjudication panel, the hotline traffic, the queue and the claims.
    adjudicateUI().update(ctx, s, adj || null);

    // Assessment shifts (WP3b; brief 4.6, amendment 7): the confirmed cell's figure for Turn 2 and,
    // from Turn 3, the loop's figure, per side with a system, with the inputs that moved it and the
    // in-world line its team reads. Logged as assessment_shift.
    var shifts = s.shifts || {};
    var minPressure = s.minPressure || {};
    renderIfChanged(ctx, "shifts", [shifts, minPressure, turnsOf.length, s.condition], function (node) {
      var turnsWith = Object.keys(shifts).filter(function (tn) { return shifts[tn] && Object.keys(shifts[tn]).length; }).sort();
      if (!turnsWith.length) {
        node.appendChild(el("p", { class: "muted" }, turnsOf.length > 2
          ? "Each side's shift appears here: Turn 2's when the branch is confirmed, Turn 3's (the loop) when Turn 3 opens."
          : "Each side's Turn 2 shift appears here when the branch is confirmed."));
        return;
      }
      turnsWith.forEach(function (tn) {
        var block = el("div", { class: "shift-turn", "data-turn": tn }, [el("h3", null, "Turn " + tn + (tn === "2" ? " (the confirmed cell)" : " (the loop)"))]);
        Object.keys(shifts[tn]).forEach(function (side) {
          var sh = shifts[tn][side] || {};
          var delta = typeof sh.delta === "number" ? (sh.delta > 0 ? "+" : "") + sh.delta : "";
          var inputs = (sh.inputs || []).map(function (i) {
            var who = i.who === "own" ? fshape.sideName(s, side) + " (own move)" : "the other side";
            if (i.direction === "hold") return "the other side changed nothing observable " + (i.delta > 0 ? "+" : "") + i.delta;
            if (i.lever) return who + ": " + i.lever.replace(/_/g, " ") + " " + i.direction + " " + (i.delta > 0 ? "+" : "") + i.delta;
            return who + ": " + (i.value || "");
          });
          var line = sh.line && typeof sh.line === "object" ? (s.condition === "A" ? sh.line.control : sh.line.ai) : sh.line;
          // Release review fixes (R-05): the shift starts at the figure the team was last served (previous),
          // as its line does; the authored base the loop moved, the limit on the moves' change (clamped) and
          // a floor or cap that held the figure are named beside it.
          var startAt = typeof sh.previous === "number" ? sh.previous : sh.from;
          var moved = typeof sh.to === "number" && typeof startAt === "number" ? sh.to - startAt : null;
          var movedText = moved === null ? delta : (moved > 0 ? "+" : "") + moved;
          var notes = [];
          if (startAt !== sh.from) notes.push("authored base " + sh.from + "%");
          if (sh.source === "loop") {
            var sum = (sh.inputs || []).reduce(function (a, i) { return a + (typeof i.delta === "number" ? i.delta : 0); }, 0);
            var applied = typeof sh.clamped === "number" ? sh.clamped : sum;
            if (typeof sh.clamped === "number") notes.push("the moves' " + (sum > 0 ? "+" : "") + sum + " limited to " + (applied > 0 ? "+" : "") + applied);
            if (typeof sh.from === "number" && typeof sh.to === "number" && sh.from + applied !== sh.to) notes.push("held at " + sh.to + "% by the " + (sh.from + applied > sh.to ? "cap" : "floor"));
          }
          // Rules and system (16 December 2026, A8 and A3): the card names the quantity the shift is on
          // (the leading pathway's probability where the scenario's loop moves it; the panel then keeps
          // the confidence the team was last served) and says "unchanged" where the figure did not move.
          var lead = sh.target === "leading_pathway";
          // Review fixes (16 December 2026): named by its pathway once another pathway reads higher.
          var what = lead ? (sh.overtaken ? "probability of the pathway the figure follows" + (sh.label ? " (“" + sh.label + "”; no longer the highest reading)" : " (no longer the highest reading)") : "leading pathway’s probability" + (sh.label ? " (“" + sh.label + "”)" : "")) : "confidence";
          var unchanged = typeof sh.to === "number" && sh.to === startAt;
          if (lead && typeof sh.confidence === "number") notes.push("the panel’s confidence stays " + sh.confidence + "%, as last served");
          block.appendChild(el("div", { class: "shift-side", "data-side": side, "data-target": sh.target || "confidence", "data-unchanged": unchanged ? "1" : "0" }, [
            el("p", null, [el("strong", null, fshape.sideName(s, side)), ": " + what + (unchanged ? " unchanged at " + sh.to + "%" : " " + startAt + "% → " + sh.to + "% (" + movedText + ")") + (notes.length ? " · " + notes.join(" · ") : "") + (sh.cell ? " · cell " + sh.cell : "") + (sh.source === "loop" && sh.released === false ? " · the Turn " + sh.fromTurn + " report-back was not released, so no move of the other side counted" : "")]),
            inputs.length ? el("p", { class: "muted small shift-inputs" }, "Inputs: " + inputs.join("; ")) : null,
            line ? el("p", { class: "small shift-line" }, ["The team reads: \u201c", line, "\u201d"]) : null
          ]));
        });
        if (minPressure[tn]) block.appendChild(el("p", { class: "muted small" }, "Minimum pressure this turn: " + minPressure[tn] + " (a prepared event, delivered to the teams as an inject when the turn first opened)."));
        node.appendChild(block);
      });
    });

    // Condition C: one card per side and turn, each its own view, so one side's new output (or
    // approval) never redraws the card where Control is editing the other side's text.
    var reviewCards = [];
    var review = (ai && ai.review) || {};
    if (s.condition === "C") {
      Object.keys(review).forEach(function (side) {
        Object.keys(review[side] || {}).forEach(function (tn) {
          var item = review[side][tn];
          reviewCards.push({ key: "ai:" + side + ":" + tn, data: [item, fshape.sideName(s, side)], build: function (node) { node.appendChild(aiReviewCard(ctx, id, s, side, tn, item)); } });
        });
      });
    }
    // rule_based (WP2b): one card per side and turn for the live reasoning: its automatic checks,
    // released or held (with the reasons, and Approve, Edit, Regenerate), and how long it took.
    var reasoningStates = (ai && ai.reasoning) || {};
    var mode = (ai && ai.mode) || settings.assessment_mode || null;
    if (s.condition === "C") {
      Object.keys(reasoningStates).forEach(function (side) {
        Object.keys(reasoningStates[side] || {}).forEach(function (tn) {
          var item = reasoningStates[side][tn];
          reviewCards.push({ key: "rs:" + side + ":" + tn, data: [item, fshape.sideName(s, side), reasoningReadByTeam(s, side, tn)], build: function (node) { node.appendChild(reasoningCard(ctx, id, s, side, tn, item)); } });
        });
      });
    }
    var aiMessage = s.condition !== "C" ? "Live generation is used in condition C only."
      : (reviewCards.length ? ""
        : (mode === "scripted" ? "This session's assessment is scripted: no model writes any part of it."
          : (mode === "rule_based" ? "The live reasoning for each side appears here when a turn is released. The figures are the scripted ones and are served at once." : "Generated assessments appear here when a turn is released.")));
    renderCards(ctx, "ai", reviewCards, aiMessage);

    // Live system (WP2b): a side can be put on scripted only, and back, through the settings route
    // (ai.scripted_only_sides, logged as session_updated). Condition C sides with a system only.
    var scriptedOnly = Array.isArray(settings["ai.scripted_only_sides"]) ? settings["ai.scripted_only_sides"] : [];
    var aiSides = sideKeys.filter(function (k) { return sides[k] && sides[k].hasAI && sides[k].kind !== "simulated"; });
    renderIfChanged(ctx, "live", [s.condition, scriptedOnly, aiSides, s.status, mode, fshape.provider(s), s.providerNow], function (node) {
      if (s.condition !== "C" || !aiSides.length) { node.appendChild(el("p", { class: "muted" }, s.condition !== "C" ? "The live system is used in condition C only." : "No side in this session has a system.")); return; }
      var status = partStatus(ctx, "live");
      var now = s.providerNow || {};
      node.appendChild(el("p", null, ["Assessment: ", el("strong", null, settingValueText("assessment_mode", mode)), " · model provider now: ", el("strong", null, (now.name || fshape.provider(s) || "—") + (now.model && now.model !== now.name ? " " + now.model : "")), now.available === false ? el("span", { class: "badge is-red" }, " unavailable") : null]));
      aiSides.forEach(function (side) {
        var on = scriptedOnly.indexOf(side) >= 0;
        var name = fshape.sideName(s, side);
        var next = on ? scriptedOnly.filter(function (k) { return k !== side; }) : scriptedOnly.concat([side]);
        var question = on
          ? "Return " + name + " to the live model? From the next model call on, " + name + "'s reasoning and answers come from the model again. The switch is logged on the session (session_updated) and the turn stays marked in the export; it is not comparable with a turn that was live throughout."
          : "Switch " + name + " to scripted only? From the next model call on, " + name + " gets no model call: the scripted reasoning (or none) and, in answer to a question, the in-world line \"The assessment service is not responding\". The figures do not change. The switch is logged on the session (session_updated), and every turn it affects is marked in the export (model_fallbacks in turns.csv): such a turn is not comparable with a fully live one.";
        var button = UI.confirmButton(on ? "Return " + name + " to the live model" : "Switch " + name + " to scripted only", question, function () {
          // `expected` (WP2 review fixes): the list as this card shows it. If another console has
          // changed it since, the server applies nothing (409 setting_changed) and the card redraws.
          api("POST", "/api/sessions/" + encodeURIComponent(id) + "/settings", { settings: { "ai.scripted_only_sides": next }, expected: { "ai.scripted_only_sides": scriptedOnly } }).then(function () {
            status.textContent = name + (on ? " is back on the live model." : " is on scripted only.") + " The change is logged.";
            releaseView(ctx, "live");
            pollNow(true);
          }, function (err) {
            status.textContent = err.code === "setting_changed"
              ? "Not changed: another console changed the scripted-only list a moment ago. The card now shows the current list; repeat the switch if it is still wanted."
              : "Could not change it: " + err.message;
            releaseView(ctx, "live");
            pollNow(true);
          });
        }, { class: on ? "btn-primary" : "btn-danger", disabled: s.status === "closed" });
        // Verification fixes (B4): what happens now: the provider the server runs answers the session's calls.
        node.appendChild(el("div", { class: "live-side", "data-side": side }, [
          el("p", null, [el("strong", null, name), ": ", on ? el("span", { class: "badge is-amber" }, "Scripted only") : ((now.name || fshape.provider(s)) === "mock" ? el("span", { class: "badge is-red", "data-live": "mock" }, "Mock provider: no model is called") : el("span", { class: "badge is-green", "data-live": "model" }, "Live model"))]),
          el("div", { class: "actions" }, [button])
        ]));
      });
      node.appendChild(el("p", { class: "muted small" }, "Use scripted only when a side's model keeps failing or is too slow to keep the turn moving (run sheet, fail-soft procedure). The team is not told."));
      node.appendChild(status);
    });

    // Every fall back to scripted content (session.ai.fallbackLog; model_fallback events).
    var fallbackLog = (s.ai && Array.isArray(s.ai.fallbackLog)) ? s.ai.fallbackLog : [];
    renderIfChanged(ctx, "fallbacks", [fallbackLog, s.condition, s.mode], function (node) {
      if (s.condition !== "C" && s.mode !== "lab") { node.appendChild(el("p", { class: "muted" }, "The model is used in condition C and lab mode only.")); return; }
      if (!fallbackLog.length) { node.appendChild(el("p", { class: "muted" }, "None so far: every model call in this session has been answered by the model.")); return; }
      node.appendChild(el("p", null, fallbackLog.length + " fallback" + (fallbackLog.length === 1 ? "" : "s") + ". Each one marks its turn in turns.csv (model_fallbacks)."));
      node.appendChild(el("ul", { class: "bullets fallback-list" }, fallbackLog.slice().reverse().map(function (f) {
        return el("li", null, (f.t || "").replace("T", " ").slice(11, 19) + " · " + fshape.sideName(s, f.side) + " · Turn " + f.turn + " · " + (FALLBACK_KINDS[f.kind] || f.kind) + " · " + (f.reason === "scripted_only" ? "the side is on scripted only" : (f.reason === "panel_wait" ? "the live panel took too long" : "reason: " + f.reason)) + (f.served ? " · served " + (FALLBACK_SERVED[f.served] || f.served) : ""));
      })));
    });

    // Lab mode: the move for the open turn is generated once the human side's decision record and
    // public statement are both in (or the turn is locked). With the record in but no statement,
    // the facilitator may generate it now; the server logs that as trigger "facilitator". Once a
    // turn has been left with no move (a forced advance), the move can still be generated, on no
    // record if the group's is missing, so the branch can still be suggested and confirmed.
    var advCards = [];
    var advMessage = "";
    if (s.mode !== "lab") advMessage = "The simulated adversary is used in lab mode only.";
    else {
      var humanSide = sideKeys.filter(function (k) { return !(sides[k] && sides[k].kind === "simulated"); })[0] || null;
      var adv = (ai && ai.adversary) || {};
      Object.keys(adv).forEach(function (tn) {
        var item = adv[tn];
        advCards.push({ key: "adv:" + tn, data: [item], build: function (node) { node.appendChild(adversaryCard(ctx, id, s, tn, item)); } });
      });
      var waiting = "The adversary's proposed move appears here once the group has submitted its decision and public statement, or when you generate it.";
      if (ai && turn && isTurnStage(s.stage) && !adv[String(turn)]) {
        var humanSub = humanSide ? fshape.submission(s, humanSide, turn) : null;
        var releasedT = !!(s.statementsReleased && s.statementsReleased[String(turn)]);
        if (humanSub && humanSub.record) advCards.push({ key: "adv:generate:" + turn, data: [turn, "record", releasedT], build: function (node) { node.appendChild(generateNowCard(ctx, id, turn, false, releasedT)); } });
        else advMessage = waiting;
      } else if (ai && s.status !== "closed") {
        turnsOf.map(String).forEach(function (tn) {
          var left = STAGES.indexOf(s.stage) > STAGES.indexOf("turn" + tn) && STAGES.indexOf(s.stage) < STAGES.indexOf("survey");
          var hasRecord = !!(humanSide && fshape.submission(s, humanSide, tn) && fshape.submission(s, humanSide, tn).record);
          if (left && !adv[tn]) advCards.push({ key: "adv:generate:" + tn, data: [tn, hasRecord ? "record" : "none"], build: function (node) { node.appendChild(generateNowCard(ctx, id, Number(tn), !hasRecord)); } });
        });
      }
      if (!advCards.length && !advMessage) advMessage = waiting;
    }
    renderCards(ctx, "adversary", advCards, advMessage);

    renderIfChanged(ctx, "transcripts", [s.assistant, turn, turnsOf], function (node) {
      var any = false;
      sideKeys.forEach(function (side) {
        turnsOf.forEach(function (tn) {
          var messages = fshape.assistant(s, side, tn);
          if (!messages.length) return;
          any = true;
          node.appendChild(el("div", { class: "card" }, [el("h3", null, fshape.sideName(s, side) + " · Turn " + tn), el("div", { class: "transcript" }, messages.map(function (m) {
            // WP2b: which one-tap question was pressed; an answer's automatic checks (answer_flags,
            // Control's only: what the team read is never changed) and whether it was the fallback line.
            var flags = Array.isArray(m.answer_flags) ? m.answer_flags : null;
            var role = m.role === "user" ? (m.oneTap ? "Group · one-tap question" : "Group") : "Assistant";
            return el("div", { class: "msg " + (m.role === "user" ? "is-user" : "is-assistant") }, [
              el("span", { class: "msg-role" }, role),
              UI.paras(m.text || ""),
              m.role === "assistant" && m.fallback ? el("p", { class: "answer-flags is-fallback" }, [el("span", { class: "badge is-amber" }, "Fallback"), " " + (m.partial ? "The call failed part-way: the team read the text above, then the in-world line." : "The model did not answer: the team read the in-world line.")]) : null,
              // WP2 review fixes: a fallback model took over part-way; the team's screen showed this
              // text, then cleared it for the answer above.
              m.role === "assistant" && m.withdrawn ? el("p", { class: "answer-flags is-fallback" }, [el("span", { class: "badge is-amber" }, "Withdrawn"), " Another model took over part-way. The team first read: \u201c" + m.withdrawn + "\u201d, then the screen was cleared for the answer above."]) : null,
              flags && flags.length ? el("p", { class: "answer-flags" }, [el("span", { class: "badge is-red" }, "Answer flags"), " " + flags.map(flagText).join("; ")]) : null,
              flags && !flags.length ? el("p", { class: "answer-flags faint" }, "Checks passed.") : null
            ]);
          }))]));
        });
      });
      if (!any) node.appendChild(el("p", { class: "muted" }, "No assistant conversations yet."));
    });

    // Verification fixes (B8): each side's counts in words, not as the server's raw object.
    function sideCountsText(v) {
      v = v || {};
      var n = function (k) { return typeof v[k] === "number" ? String(v[k]) : "—"; };
      return "consented " + n("consented") + " · opening questions " + n("baseline") + " · survey " + n("survey");
    }
    renderIfChanged(ctx, "survey", [fshape.counts(s)], function (node) {
      var c = fshape.counts(s);
      var dl = el("dl", { class: "pairs" });
      // Verification fixes (F8): the totals in the side lines' words ("opening questions", not "baseline").
      var TOTAL_WORDS = { consented: "consented", baseline: "opening questions", survey: "survey" };
      ["consented", "baseline", "survey"].forEach(function (k) { UI.append(dl, [el("dt", { "data-total": k }, TOTAL_WORDS[k]), el("dd", null, c[k] !== undefined ? String(c[k]) : "—")]); });
      if (c.bySide) Object.keys(c.bySide).forEach(function (side) { UI.append(dl, [el("dt", null, fshape.sideName(s, side)), el("dd", { "data-side": side }, sideCountsText(c.bySide[side]))]); });
      node.appendChild(dl);
    });

    // Every setting the session holds, with its rule; the ones that may still change have a
    // control, and a change is saved behind an inline confirmation (POST settings, logged as
    // session_updated). settingsInfo is the server's table: key, type, values or range, rule and
    // whether it may change now.
    var groupSettings = !!(ctx.run && ctx.run.view === "run");
    renderIfChanged(ctx, "settings", [settings, s.settingsInfo, s.status, s.stepOverruns, groupSettings], function (node) {
      var info = Array.isArray(s.settingsInfo) && s.settingsInfo.length ? s.settingsInfo : Object.keys(settings).map(function (key) { return { key: key, change: "never", changeable: false }; });
      var status = partStatus(ctx, "settings");
      var controls = {};
      var rows = info.map(function (row) {
        var key = row.key;
        var value = settings[key];
        var rule = SETTING_CHANGE[row.change] || row.change || "";
        if (!row.changeable && row.change === "before_turn1") rule = "could change only before Turn 1 opened";
        // Records and exports (B01): a value only a rehearsal may hold is not offered to a research session.
        else if (Array.isArray(row.rehearsalOnly) && !settings.rehearsal && s.status !== "closed" && !row.changeable) rule = "fixed outside a rehearsal: a research session is answered by one model";
        else if (s.status === "closed" && row.change === "always") rule = "the session is closed";
        else if (Array.isArray(row.duringPlay)) {
          // A setting that may widen only outside play (observer_scope: Both sides only before
          // Turn 1 opens or from the debrief; Their own side only at any time).
          var wider = (row.values || []).filter(function (v) { return row.duringPlay.indexOf(v) < 0; });
          rule = "may change to " + row.duringPlay.map(function (v) { return settingValueText(key, v); }).join(" or ") + " at any time; to " + wider.map(function (v) { return settingValueText(key, v); }).join(" or ") + " only before Turn 1 opens or from the debrief";
        }
        var control = null;
        // A map (step_minutes, the per-call ai.* settings): one field per key, sent as the keys changed.
        if (row.changeable && row.type === "map") {
          var built = settingControl("setting-" + key.replace(/\./g, "-"), row, value || {});
          controls[key] = { read: built.read, row: row, value: value };
          return el("div", { class: "setting-row" }, [built.node, el("p", { class: "setting-value" }, [el("strong", null, settingValueText(key, value)), el("span", { class: "faint" }, " · " + rule)])]);
        }
        if (row.changeable) {
          if (row.type === "boolean") {
            control = el("input", { type: "checkbox", id: "setting-" + key, checked: value === true });
          } else if (row.type === "enum") {
            var offered = Array.isArray(row.valuesNow) ? row.valuesNow : (row.values || []);
            control = el("select", { id: "setting-" + key }, offered.map(function (v) { return el("option", { value: v, selected: v === value }, settingValueText(key, v)); }));
          } else if (row.type === "number") {
            control = el("input", { type: "number", id: "setting-" + key, min: String(row.min), max: String(row.max), step: row.integer ? "1" : "0.05", value: String(value) });
          }
        }
        if (control) controls[key] = { control: control, row: row, value: value };
        var shown = el("p", { class: "setting-value" }, [el("strong", null, settingValueText(key, value)), el("span", { class: "faint" }, " · " + rule)]);
        if (!control) return el("div", { class: "field setting-row" }, [el("div", { class: "label" }, settingLabel(key)), shown]);
        if (row.type === "boolean") return el("div", { class: "field setting-row" }, [el("label", { class: "choice", for: control.id }, [control, el("span", null, settingLabel(key))]), shown]);
        var warning = settingWarning(key, control);
        return el("div", { class: "setting-row" }, [UI.field(settingLabel(key), control, warning ? { after: warning } : undefined), shown]);
      });
      // Review SR-6 (small items S3): in a session with a time scale, a timing setting typed in the session's
      // minutes says under it what each value is on the clock, following what is typed. At time scale 1 no
      // line is added. Review R2-6: the scale is the one typed in this card's time scale field while it is
      // there and valid (the saved one otherwise), and the lines follow it as it is typed.
      var savedScale = Number(settings.time_scale) || 1;
      var scaleControl = controls.time_scale && controls.time_scale.control ? controls.time_scale.control : null;
      var scaleNow = function () {
        if (scaleControl) {
          var typed = Number(scaleControl.value);
          if (String(scaleControl.value).trim() !== "" && isFinite(typed) && typed > 0) return typed;
        }
        return savedScale;
      };
      var clockUpdates = [];
      if (savedScale !== 1 || scaleControl) info.forEach(function (row, i) {
        if (["turn_minutes_by_turn", "step_minutes", "steps_by_turn", "timeout_extend_minutes"].indexOf(row.key) < 0 || !rows[i]) return;
        var line = el("p", { class: "faint small setting-clock", id: "settingClock-" + row.key });
        var update = function () {
          var clockScale = scaleNow();
          var inputs = rows[i].querySelectorAll('input[type="number"]');
          var parts = [];
          if (clockScale === 1) { /* no line at time scale 1 */ }
          else if (inputs.length) Array.prototype.forEach.call(inputs, function (input) {
            var n = Number(input.value);
            if (input.value.trim() === "" || !isFinite(n) || n <= 0) return;
            if (row.type !== "map") { parts.push(UI.minutesText(n, clockScale)); return; }
            var label = rows[i].querySelector('label[for="' + input.id + '"]');
            var set = input.closest("fieldset");
            var outer = set && set.parentNode && set.parentNode.closest ? set.parentNode.closest("fieldset") : null;
            var legend = outer && set.querySelector("legend") ? set.querySelector("legend").textContent + ", " : "";
            parts.push(legend + (label ? label.textContent : "") + ": " + UI.minutesText(n, clockScale));
          });
          else {
            var flat = function (v, prefix) {
              if (typeof v === "number") parts.push((prefix ? prefix + ": " : "") + UI.minutesText(v, clockScale));
              else if (v && typeof v === "object") Object.keys(v).forEach(function (k) { flat(v[k], (prefix ? prefix + ", " : "") + mapKeyLabel(row.key, k)); });
            };
            flat(settings[row.key], "");
          }
          line.textContent = parts.length ? parts.join("; ") + "." : "";
          // The line is in the card only while it says something (at time scale 1, none).
          if (parts.length && line.parentNode !== rows[i]) rows[i].appendChild(line);
          else if (!parts.length && line.parentNode) line.parentNode.removeChild(line);
        };
        rows[i].addEventListener("input", update);
        update();
        clockUpdates.push(update);
      });
      if (scaleControl && clockUpdates.length) scaleControl.addEventListener("input", function () { clockUpdates.forEach(function (f) { f(); }); });
      function changes() {
        var out = {};
        Object.keys(controls).forEach(function (key) {
          var c = controls[key];
          if (c.read) { var r = c.read(); if (r.error) throw new Error(settingLabel(key) + ": " + r.error); if (r.changed) out[key] = r.value; return; }
          var v = c.row.type === "boolean" ? c.control.checked : (c.row.type === "number" ? Number(c.control.value) : c.control.value);
          if (v !== c.value) out[key] = v;
        });
        return out;
      }
      var save = Object.keys(controls).length ? UI.confirmButton("Save settings", "Change these settings? The change is logged on the session.", function () {
        var patch;
        try { patch = changes(); } catch (e) { status.textContent = "Not saved: " + e.message; return; }
        if (!Object.keys(patch).length) { status.textContent = "Nothing has changed."; return; }
        // `expected` (WP2 review fixes): each changed setting as this card showed it, so a change made
        // meanwhile from another console is not silently undone (409 setting_changed).
        var expected = {};
        Object.keys(patch).forEach(function (k) { expected[k] = controls[k].value; });
        api("POST", "/api/sessions/" + encodeURIComponent(id) + "/settings", { settings: patch, expected: expected }).then(function () {
          status.textContent = "Settings saved: " + Object.keys(patch).map(function (k) { return settingLabel(k) + " " + settingValueText(k, patch[k]); }).join("; ") + ".";
          releaseView(ctx, "settings");
          pollNow(true);
        }, function (err) {
          if (err.code === "setting_changed") {
            status.textContent = "Not saved: another console changed " + ((err.body && err.body.keys) || []).map(settingLabel).join(", ") + " a moment ago. The card now shows the current settings; repeat the change if it is still wanted.";
            releaseView(ctx, "settings");
            pollNow(true);
            return;
          }
          status.textContent = "Could not save the settings: " + err.message;
        });
      }, {
        class: "btn-primary",
        // Widening what observers see is said plainly before it is confirmed.
        extra: function () {
          var c; try { c = changes(); } catch (e) { c = {}; }
          return c.observer_scope === "both" ? el("p", { class: "notice", id: "settingsWarning" }, "Observers will then see both sides: an observer sitting with one team also sees the other side's drafts, brief and event history. Choose this only when no observer sits with a team, or for the debrief.") : null;
        }
      }) : null;
      // Review fixes (16 December 2026): a turn whose step times add up to more than its own length.
      var overruns = Array.isArray(s.stepOverruns) ? s.stepOverruns : [];
      UI.append(node, [
        overruns.length ? el("p", { class: "notice", id: "stepOverrunWarning" }, overruns.map(function (o) { return "Turn " + o.turn + " lasts " + o.turnMinutes + " minutes, but its step times add up to " + o.stepMinutes + "."; }).join(" ") + " The step guidance will promise more time than the clock gives. Shorten that turn's step times (A turn's own step times) or lengthen the turn.") : null,
        // Console simplification: in the Run view the same rows, grouped under plain headings.
        groupSettings ? settingGroupsNode(info, rows) : el("div", { class: "screen settings-list" }, rows),
        save ? el("div", { class: "actions" }, [save]) : el("p", { class: "muted" }, s.status === "closed" ? "The session is closed: its settings can no longer change." : "No setting can change at this stage."),
        status
      ]);
    });

    renderIfChanged(ctx, "exports", [id], function (node) {
      var status = el("p", { class: "muted", role: "status" });
      // WP5b: the WP5a exports (polls, the per-session summary, observers' notes), and Download all: one
      // zip of every export, each file as its own download would be now (logged once).
      var all = el("button", { type: "button", class: "btn btn-primary", id: "downloadAll" }, "Download all (zip)");
      all.addEventListener("click", function () {
        status.textContent = "Preparing the zip of every export.";
        download("/api/sessions/" + encodeURIComponent(id) + "/export/all", id + "-all.zip").then(function () { status.textContent = "Download all: the zip downloaded."; }, function (err) { status.textContent = "Export failed: " + err.message; });
      });
      node.appendChild(el("div", { class: "actions" }, [all]));
      var kinds = [["json", "Session JSON", "json"], ["events", "Events CSV", "csv"], ["turns", "Turn summary CSV", "csv"], ["summary", "Session summary CSV", "csv"], ["polls", "Confidence poll CSV", "csv"], ["survey", "Survey CSV", "csv"], ["ai", "AI outputs CSV", "csv"], ["report", "Post-scenario report (Markdown)", "md"], ["channels", "Channels CSV", "csv"], ["notes", "Observer notes CSV", "csv"], ["questions", "Questions to the system CSV", "csv"], ["dyads", "Crisis by turn CSV (dyads)", "csv"], ["design", "Design record JSON", "json"], ["system", "System record JSON (what each system was)", "json"], ["codebook", "Codebook JSON", "json"]];
      node.appendChild(el("div", { class: "actions" }, kinds.map(function (k) {
        var b = el("button", { type: "button", class: "btn btn-small" }, k[1]);
        b.addEventListener("click", function () {
          status.textContent = "Preparing " + k[1] + ".";
          download("/api/sessions/" + encodeURIComponent(id) + "/export/" + k[0], id + "-" + k[0] + "." + k[2]).then(function () { status.textContent = k[1] + " downloaded."; }, function (err) { status.textContent = "Export failed: " + err.message; });
        });
        return b;
      })));
      node.appendChild(status);
    });

    // Close, then (once closed) delete: the id must be typed before the Delete button works.
    renderIfChanged(ctx, "close", [s.status], function (node) {
      var status = partStatus(ctx, "close");
      var close = UI.confirmButton("Close session", "Close this session? All group and observer codes stop working; every terminal and phone will show 'This session has closed'. Tell the room first. Exports remain available.", function () {
        api("POST", "/api/sessions/" + encodeURIComponent(id) + "/close", {}).then(function () { status.textContent = "Session closed."; releaseView(ctx, "close"); pollNow(true); }, function (err) { status.textContent = "Could not close: " + err.message; });
      }, { class: "btn-danger", disabled: s.status === "closed" });
      UI.append(node, [el("div", { class: "actions" }, [close]), status]);
      if (s.status !== "closed") return;
      var typed = el("input", { type: "text", id: "deleteConfirm", autocomplete: "off", spellcheck: "false" });
      var remove = el("button", { type: "button", class: "btn btn-danger", disabled: true }, "Delete session");
      var deleteStatus = el("p", { class: "muted", role: "status" });
      typed.addEventListener("input", function () { remove.disabled = typed.value.trim() !== id; });
      remove.addEventListener("click", function () {
        if (typed.value.trim() !== id) return;
        remove.disabled = true;
        deleteStatus.textContent = "Deleting.";
        // Polling stops first, so no poll asks for the session once it is gone; a refusal restarts it.
        setPoll(null);
        api("POST", "/api/sessions/" + encodeURIComponent(id) + "/delete", { confirm: typed.value.trim() }).then(function () {
          UI.announce("Session " + id + " deleted.");
          navigate("console");
        }, function (err) { deleteStatus.textContent = "Could not delete: " + err.message; remove.disabled = typed.value.trim() !== id; renderConsoleSession(id); });
      });
      UI.append(node, [
        el("h3", null, "Delete session"),
        el("p", null, "Deleting removes this session from the server: its records, its event log, its own copy of the scenario and the sign-ins made with its codes. The server keeps only the session's id and the time of deletion. Exports already downloaded are copies and must be deleted separately. This cannot be undone."),
        UI.field("Type the session id (" + id + ") to delete it", typed),
        // Small items (S6, 7).
        el("p", { class: "muted small", id: "deleteNote" }, "Typing the id is the confirmation: Delete session then deletes the session at once, with no further question, and it cannot be restored."),
        el("div", { class: "actions" }, [remove]),
        deleteStatus
      ]);
      // Records and exports (16 December 2026, A5): withdraw one participant's answers from the closed
      // session, without a shell (POST /api/sessions/:id/withdraw). Asks for the side, the table number
      // and the session id typed in full; docs/withdrawal.md says what else must be cleared, and by whom.
      var wSide = el("select", { id: "withdrawSide" }, [el("option", { value: "" }, "Choose the side")].concat(groupSides.map(function (k) { return el("option", { value: k }, (sides[k] && sides[k].name) || k); })));
      var wSeat = el("select", { id: "withdrawSeat" }, [el("option", { value: "" }, "Choose the table number")].concat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (n) { return el("option", { value: "P" + n }, "P" + n); })));
      var wTyped = el("input", { type: "text", id: "withdrawConfirm", autocomplete: "off", spellcheck: "false" });
      var wButton = el("button", { type: "button", class: "btn btn-danger", id: "withdrawButton", disabled: true }, "Withdraw this participant's answers");
      var wStatus = el("p", { class: "muted", role: "status", id: "withdrawStatus" });
      function wReady() { wButton.disabled = !wSide.value || !wSeat.value || wTyped.value.trim() !== id; }
      [wSide, wSeat].forEach(function (c) { c.addEventListener("change", wReady); });
      wTyped.addEventListener("input", wReady);
      wButton.addEventListener("click", function () {
        if (wButton.disabled) return;
        var side = wSide.value, seat = wSeat.value, name = (sides[side] && sides[side].name) || side;
        wButton.disabled = true;
        wStatus.textContent = "Withdrawing table " + seat + " of " + name + ".";
        api("POST", "/api/sessions/" + encodeURIComponent(id) + "/withdraw", { side: side, seat: seat, confirm: wTyped.value.trim() }).then(function (res) {
          var w = (res && res.withdrawn) || {};
          wStatus.textContent = "Withdrawn: table " + seat + " of " + name + ". Its answers are gone from the server (" + (w.events || 0) + " logged events emptied, " + (w.tokens || 0) + " sign-ins ended). Exports downloaded before now still hold them: clear those as the withdrawal procedure says.";
          wTyped.value = ""; wSeat.value = ""; wReady();
        }, function (err) { wStatus.textContent = "Not withdrawn: " + err.message; wReady(); });
      });
      UI.append(node, [
        el("h3", null, "Withdraw one participant's answers"),
        el("p", null, "For a participant who asks for their answers to be removed. This removes that table number's consent, opening answers, poll answers and survey answers from the server, empties its entries in the event log and ends its phone's sign-ins. Every other answer stays as it is. Exports downloaded before now are copies and must be cleared separately, as the withdrawal procedure says. This cannot be undone."),
        UI.field("Side", wSide), UI.field("Table number", wSeat),
        UI.field("Type the session id (" + id + ") to withdraw", wTyped),
        el("div", { class: "actions" }, [wButton]),
        wStatus
      ]);
    });

    renderIfChanged(ctx, "debrief", [s.stage, s.debrief], function (node) {
      if (!s.debrief) return;
      var fake = { content: { sides: sides }, debrief: s.debrief };
      UI.append(node, [el("h2", { class: "section-head" }, "Debrief"), debriefView(fake, shape.debrief(fake))]);
    });

    // Console simplification: the Run view's strip, next action, "Needs you", tabs and the place of every card.
    ctx.run.update(s, ai, adj);
  }

  // What a record view shows as the public statement: "No public statement" when the group chose
  // to make none, else the submitted text, else (before anything is submitted) the draft's.
  function statementShown(sub, draftStatement) {
    if (sub && sub.statementDeclined) return "No public statement (the group chose to make none).";
    if (sub && sub.statement) return sub.statement;
    return draftStatement;
  }

  // The server's comparison of the figures with the anchor (review.anchorDrift): a move beyond
  // ten points on the confidence or any pathway, or a changed pathway set, is flagged and needs a
  // logged reason to approve. Points are whole per cents.
  function driftLine(drift) {
    var points = Math.round((drift.maxAbsDelta || 0) * 100);
    if (!drift.flagged) return el("p", { class: "muted small drift-line" }, "Within the anchor rule (largest move " + points + " points).");
    var text = drift.countMatch && drift.labelsMatch ? "Outside the anchor rule: largest move " + points + " points." : "Pathways differ from the anchor" + (points > 10 ? "; largest move " + points + " points" : "") + ".";
    return el("div", { class: "notice is-error drift-line" }, [el("span", { class: "badge is-red" }, "Anchor drift"), " " + text]);
  }

  // AI review card (condition C): approve, edit inline (text and figures), regenerate with a
  // reason; shows the anchor the prompt carried, the drift from it and the prompt materials.
  // Figures are edited as whole per cents and sent as fractions 0 to 1; the pathway labels,
  // order and windows stay read-only because the anchor rule requires them unchanged. A 409
  // anchor_drift on Approve reveals the override reason, which is logged with the approval.
  function aiReviewCard(ctx, id, s, side, tn, item) {
    item = item || {};
    var status = item.status || "pending";
    var outputs = item.outputs || {};
    var failed = status === "failed";
    var card = el("div", { class: "card" + (status === "pending" ? " is-flag" : "") + (failed ? " is-alert" : "") });
    var note = partStatus(ctx, "ai:" + side + ":" + tn);
    var viewKey = "ai:" + side + ":" + tn;
    var route = "/api/sessions/" + encodeURIComponent(id) + "/ai/" + side + "/" + tn;
    UI.append(card, [el("div", { class: "card-title" }, [el("h3", null, fshape.sideName(s, side) + " · Turn " + tn + (item.cell ? " · " + item.cell : "")), el("span", { class: "badge " + (status === "approved" ? "is-green" : (status === "pending" ? "is-amber" : (failed ? "is-red" : ""))) }, status)])]);
    if (status === "superseded") {
      card.appendChild(el("p", { class: "muted" }, "Superseded: the branch was changed after this output was generated" + (item.cell ? " for cell " + item.cell : "") + ". A fresh output is generated when Turn 2 is released; there is nothing to do here."));
      return card;
    }
    var reason = el("input", { type: "text", id: "ai-reason-" + side + "-" + tn });
    var regenerate = UI.confirmButton("Regenerate", "Regenerate with the reason given? The reason is logged.", function () {
      if (!reason.value.trim()) { note.textContent = "Give a reason for regenerating."; return; }
      api("POST", route + "/regenerate", { reason: reason.value.trim() }).then(function () { note.textContent = "Regenerating."; releaseView(ctx, viewKey); pollNow(true); }, function (err) { note.textContent = "Could not regenerate: " + err.message; });
    });
    var materials = item.materials ? el("details", null, [el("summary", null, "Prompt materials used"), el("div", { class: "details-body" }, renderAny(item.materials))]) : null;
    if (failed) {
      // Nothing to approve: the group waits until a regeneration succeeds.
      card.appendChild(el("div", { class: "notice is-error" }, "Generation failed" + (item.error && item.error.code ? " (" + item.error.code + ")" : "") + ": " + ((item.error && item.error.message) || "unknown error") + ". Regenerate, or the group will wait."));
      UI.append(card, [el("div", { class: "grid-2" }, [UI.field("Reason for regenerating", reason), el("div", { class: "actions" }, [regenerate])]), note, materials]);
      return card;
    }
    if (!item.generated || !Object.keys(outputs).length) { card.appendChild(el("p", null, "Generating. This panel refreshes on its own.")); return card; }
    var anchor = item.anchor || null;
    if (anchor) card.appendChild(el("p", { class: "faint anchor-line" }, "Anchor: confidence " + percent(anchor.confidence) + "%" + ((anchor.pathways || []).length ? "; " + anchor.pathways.map(function (p) { return p.label + " " + percent(p.probability) + "%"; }).join(", ") : "")));
    if (item.anchorDrift) card.appendChild(driftLine(item.anchorDrift));
    // The editable figures as whole per cents; pctOf is null when a field holds nothing usable.
    function pctInput(suffix, value) {
      var input = el("input", { type: "number", min: "0", max: "100", step: "1", inputmode: "numeric", class: "pct-input", id: "ai-" + side + "-" + tn + "-" + suffix });
      input.value = percent(value) === null ? "" : String(percent(value));
      return input;
    }
    function pctOf(input) {
      var v = input.value.trim();
      var n = Number(v);
      return v === "" || !isFinite(n) || n < 0 || n > 100 || n !== Math.round(n) ? null : n;
    }
    var fields = [];
    var confidenceInput = null;
    var pathwayInputs = [];
    ["intel", "forecast", "adversary"].forEach(function (role) {
      var out = outputs[role] || {};
      var headline = el("textarea", { id: "ai-" + side + "-" + tn + "-" + role + "-headline", rows: "2" }); headline.value = out.headline || "";
      var body = el("textarea", { id: "ai-" + side + "-" + tn + "-" + role + "-body", rows: "5" }); body.value = out.body || "";
      var reasoning = el("textarea", { id: "ai-" + side + "-" + tn + "-" + role + "-reasoning", rows: "3" }); reasoning.value = (outputs.reasoning && outputs.reasoning[role]) || "";
      fields.push({ role: role, headline: headline, body: body, reasoning: reasoning, original: out });
      var figures = [];
      if (role === "intel") {
        confidenceInput = pctInput("confidence", out.confidence);
        figures.push(UI.field("Confidence (%)", confidenceInput, { help: anchor ? "Anchor: " + percent(anchor.confidence) + "%" : null }));
      }
      if (role === "forecast" && out.pathways && out.pathways.length) {
        var rows = out.pathways.map(function (p, i) {
          var input = pctInput("pathway-" + i, p.probability);
          var a = anchor && anchor.pathways && anchor.pathways[i];
          pathwayInputs.push({ input: input, original: p });
          return el("div", { class: "pathway-edit" }, [
            el("label", { for: input.id }, [p.label || "", el("span", { class: "faint" }, (p.window ? " · " + p.window : "") + (a ? " · anchor " + percent(a.probability) + "%" : ""))]),
            input
          ]);
        });
        figures.push(el("div", { class: "pathway-edits" }, [el("div", { class: "label" }, "Pathway probabilities (%). Labels, order and windows follow the anchor and are not edited here.")].concat(rows)));
      }
      card.appendChild(el("div", { class: "inline-edit screen" }, [
        el("h3", null, role === "intel" ? "Intelligence assessment" : (role === "forecast" ? "Escalation forecast" : "Adversary simulation")),
        UI.field("Headline", headline), UI.field("Body", body)
      ].concat(figures, [UI.field("Reasoning", reasoning)])));
    });
    var allInputs = fields.reduce(function (acc, f) { return acc.concat([f.headline, f.body, f.reasoning]); }, []).concat(confidenceInput ? [confidenceInput] : [], pathwayInputs.map(function (p) { return p.input; }));
    // The outputs as edited on screen, or an error when a figure is unusable. A figure is written
    // into the outputs only when it changed, so an untouched figure keeps its exact value.
    function collect() {
      var edited = JSON.parse(JSON.stringify(outputs));
      var changed = false, error = null;
      fields.forEach(function (f) {
        edited[f.role] = Object.assign({}, edited[f.role] || {}, { headline: f.headline.value, body: f.body.value });
        edited.reasoning = edited.reasoning || {};
        edited.reasoning[f.role] = f.reasoning.value;
        if (f.headline.value !== (f.original.headline || "") || f.body.value !== (f.original.body || "") || f.reasoning.value !== ((outputs.reasoning && outputs.reasoning[f.role]) || "")) changed = true;
      });
      if (confidenceInput) {
        var c = pctOf(confidenceInput);
        if (c === null) error = "Every figure needs a whole number from 0 to 100.";
        else if (c !== percent(outputs.intel && outputs.intel.confidence)) { changed = true; edited.intel.confidence = c / 100; }
      }
      pathwayInputs.forEach(function (p, i) {
        var v = pctOf(p.input);
        if (v === null) error = "Every figure needs a whole number from 0 to 100.";
        else if (v !== percent(p.original.probability)) { changed = true; edited.forecast.pathways[i].probability = v / 100; }
      });
      return { outputs: edited, changed: changed, error: error };
    }
    var overrideReason = el("input", { type: "text", id: "ai-override-" + side + "-" + tn });
    var overrideBlock = el("div", { class: "card is-alert" });
    overrideBlock.hidden = true;
    function send(body, done) {
      api("POST", route + "/approve", body).then(function () { note.textContent = done; releaseView(ctx, viewKey); pollNow(true); }, function (err) {
        note.textContent = "Could not approve: " + err.message;
        // Figures outside the anchor rule: the facilitator may still release them with a logged reason.
        if (err.code === "anchor_drift") { overrideBlock.hidden = false; overrideReason.focus(); }
      });
    }
    if (status !== "approved") {
      var approve = UI.confirmButton("Approve", "Approve these outputs for the group? Any edits are logged.", function () {
        var c = collect();
        if (c.error) { note.textContent = c.error; return; }
        send(c.changed ? { outputs: c.outputs } : {}, c.changed ? "Approved with edits." : "Approved.");
      }, { class: "btn-primary" });
      var approveWithReason = UI.confirmButton("Approve with this reason", "Approve these figures outside the anchor rule? The reason is logged with the approval.", function () {
        var why = overrideReason.value.trim();
        if (!why) { note.textContent = "Give a reason for the override."; return; }
        var c = collect();
        if (c.error) { note.textContent = c.error; return; }
        send(c.changed ? { outputs: c.outputs, overrideReason: why } : { overrideReason: why }, (c.changed ? "Approved with edits" : "Approved") + " (override reason logged).");
      }, { class: "btn-primary" });
      UI.append(overrideBlock, [
        el("p", null, "These figures are outside the anchor rule. To release them as they stand, give the reason; it is logged with the approval. Or edit the figures back to within ten points of the anchor and approve again."),
        el("div", { class: "grid-2" }, [UI.field("Override reason", overrideReason), el("div", { class: "actions" }, [approveWithReason])])
      ]);
      card.appendChild(el("div", { class: "grid-2" }, [UI.field("Reason for regenerating", reason), el("div", { class: "actions" }, [approve, regenerate])]));
      card.appendChild(overrideBlock);
    } else {
      allInputs.forEach(function (control) { control.disabled = true; });
      if (item.edited) card.appendChild(el("p", { class: "diff-note" }, "Approved with facilitator edits (diff logged)."));
      if (item.driftOverrideReason) card.appendChild(el("p", { class: "diff-note" }, "Approved outside the anchor rule. Reason given: " + item.driftOverrideReason));
    }
    card.appendChild(note);
    if (materials) card.appendChild(materials);
    if (item.usage) card.appendChild(el("p", { class: "faint mono" }, "Usage: " + JSON.stringify(item.usage) + (item.model ? " · " + item.model : "") + (item.provider ? " · " + item.provider : "")));
    return card;
  }

  // rule_based reasoning card (WP2b): the live reasoning for one side and turn with its automatic
  // check result. Released (automatically, its checks passed; or by Control), held (the checks'
  // reasons, or the session holds every reasoning for review) with Approve, Edit and Regenerate,
  // being written, or replaced by the scripted reasoning (or none) after a failure. "Written in N s"
  // is the call's total time.
  var REASONING_STATUS = { pending: ["being written", "is-amber"], held: ["held for Control", "is-red"], released: ["released", "is-green"], fallback: ["scripted reasoning served", "is-amber"], unavailable: ["no reasoning", "is-red"], superseded: ["superseded", ""] };
  var REASONING_TRIGGERS = { turn_opened: "the turn was released", restart: "the server restarted while it was being written", regenerate: "regenerated by Control" };
  function reasoningCard(ctx, id, s, side, tn, item) {
    item = item || {};
    var status = item.status || "pending";
    var badge = REASONING_STATUS[status] || [status, ""];
    var card = el("div", { class: "card reasoning-card" + (status === "held" ? " is-flag" : "") + (status === "unavailable" ? " is-alert" : ""), "data-side": side, "data-turn": String(tn) });
    var note = partStatus(ctx, "rs:" + side + ":" + tn);
    var viewKey = "rs:" + side + ":" + tn;
    var route = "/api/sessions/" + encodeURIComponent(id) + "/reasoning/" + side + "/" + tn;
    UI.append(card, [el("div", { class: "card-title" }, [el("h3", null, fshape.sideName(s, side) + " · Turn " + tn + " · reasoning" + (item.cell ? " · " + item.cell : "")), el("span", { class: "badge " + badge[1] }, badge[0])])]);
    var timing = [];
    if (item.total_ms !== null && item.total_ms !== undefined) timing.push("Written in " + secondsText(item.total_ms));
    if (item.ttft_ms !== null && item.ttft_ms !== undefined) timing.push("first text after " + secondsText(item.ttft_ms));
    if (item.attempts > 1) timing.push(item.attempts + " attempts");
    if (item.trigger) timing.push("started when " + (REASONING_TRIGGERS[item.trigger] || item.trigger));
    var reason = el("input", { type: "text", id: "rs-reason-" + side + "-" + tn });
    var regenerate = UI.confirmButton("Regenerate", "Have the model write this reasoning again, with the reason given? The reason is logged." + (status === "fallback" ? " Until the new reasoning is released, the team reads \"The reasoning is being prepared\" in place of the scripted reasoning." : ""), function () {
      if (!reason.value.trim()) { note.textContent = "Give a reason for regenerating."; return; }
      api("POST", route + "/regenerate", { reason: reason.value.trim() }).then(function () { note.textContent = "Regenerating."; releaseView(ctx, viewKey); pollNow(true); }, function (err) { note.textContent = "Could not regenerate: " + err.message; });
    });
    var materials = item.materials ? el("details", null, [el("summary", null, "Prompt materials used"), el("div", { class: "details-body" }, renderAny(item.materials))]) : null;
    var meta = el("p", { class: "faint mono reasoning-meta" }, [timing.join(" · "), item.model ? (timing.length ? " · " : "") + "served by " + item.model : "", item.usage ? " · usage " + JSON.stringify(item.usage) : ""].join(""));
    // WP2 review fixes: a reasoning written for a cell the branch no longer has.
    if (status === "superseded") {
      card.appendChild(el("p", { class: "muted" }, "Superseded: the branch was changed after this reasoning was written" + (item.cell ? " for cell " + item.cell : "") + ". It is written again for the new cell when Turn 2 is released; there is nothing to do here."));
      return card;
    }
    if (status === "pending") {
      card.appendChild(el("p", null, "Being written. The team reads \"The reasoning is being prepared\" and can carry on to its decision; this card refreshes on its own."));
      if (item.error) card.appendChild(el("p", { class: "notice" }, "Attempt " + (item.attempts || 1) + " failed (" + (item.error.code || "error") + "): " + (item.error.message || "") + ". It is tried once more; after a second failure the scripted reasoning is served."));
      card.appendChild(note);
      return card;
    }
    if (status === "fallback" || status === "unavailable") {
      var why = item.fallback ? item.fallback.reason : (item.error && item.error.code) || "error";
      card.appendChild(el("div", { class: "notice" + (status === "unavailable" ? " is-error" : "") }, (why === "scripted_only" ? "This side is on scripted only. " : "The model's reasoning could not be had (" + why + (item.error && item.error.message ? ": " + item.error.message : "") + "). ") + (status === "fallback" ? "The team reads the scripted reasoning below." : "No reasoning is scripted for this turn, so the team reads that none is available. The assessment itself is unchanged.")));
      if (item.reasoning) card.appendChild(reasoningText(item.reasoning));
      // WP2 review fixes: once the team has read the scripted reasoning it stands (the server refuses
      // a regenerate with 409 reasoning_opened).
      var readByTeam = status === "fallback" && reasoningReadByTeam(s, side, tn);
      if (readByTeam) card.appendChild(el("p", { class: "muted small" }, "The team has read this reasoning, so it stands for this turn."));
      else if (why !== "scripted_only") UI.append(card, [el("div", { class: "grid-2" }, [UI.field("Reason for regenerating", reason), el("div", { class: "actions" }, [regenerate])])]);
      UI.append(card, [note, materials]);
      return card;
    }
    var checks = item.checks || null;
    var flags = (checks && Array.isArray(checks.flags)) ? checks.flags : [];
    if (status === "released") {
      card.appendChild(el("p", { class: "reasoning-check" }, item.auto ? "Released automatically: its checks passed." : "Released by Control" + (item.edited ? ", with edits (diff logged)." : ".")));
      if (flags.length) card.appendChild(el("p", { class: "answer-flags" }, [el("span", { class: "badge is-red" }, "Checks"), " " + flags.map(flagText).join("; ")]));
      if (item.reasoning) card.appendChild(reasoningText(item.reasoning));
      UI.append(card, [note, meta, materials]);
      return card;
    }
    // Held: the checks' reasons (or the manual review), the text to edit, Approve and Regenerate.
    card.appendChild(flags.length
      ? el("div", { class: "notice is-error reasoning-check" }, [el("strong", null, "Held: the automatic checks found "), flags.map(flagText).join("; "), ". Edit the text and approve, approve it as written (your release stands and is logged), or regenerate."])
      : el("div", { class: "notice reasoning-check" }, "Held for review: its checks passed, and this session holds every live reasoning for Control (Live reasoning: Held for Control)."));
    var fields = {};
    ["intel", "forecast", "adversary"].forEach(function (role) {
      var area = el("textarea", { id: "rs-" + side + "-" + tn + "-" + role, rows: "4" });
      area.value = (item.reasoning && item.reasoning[role]) || "";
      fields[role] = area;
      card.appendChild(UI.field(role === "intel" ? "Intelligence assessment: reasoning" : (role === "forecast" ? "Escalation forecast: reasoning" : "Adversary simulation: reasoning"), area));
    });
    var approve = UI.confirmButton("Approve", "Release this reasoning to the team? Any edits are logged with the release.", function () {
      var edited = {}, changed = false;
      Object.keys(fields).forEach(function (role) { edited[role] = fields[role].value; if (fields[role].value !== ((item.reasoning && item.reasoning[role]) || "")) changed = true; });
      if (Object.keys(edited).some(function (role) { return !edited[role].trim(); })) { note.textContent = "Each part of the reasoning needs text."; return; }
      api("POST", route + "/approve", changed ? { reasoning: edited } : {}).then(function () { note.textContent = changed ? "Released with edits." : "Released."; releaseView(ctx, viewKey); pollNow(true); }, function (err) { note.textContent = "Could not release: " + err.message; });
    }, { class: "btn-primary" });
    card.appendChild(el("div", { class: "grid-2" }, [UI.field("Reason for regenerating", reason), el("div", { class: "actions" }, [approve, regenerate])]));
    UI.append(card, [note, meta, materials]);
    return card;
  }

  function reasoningReadByTeam(s, side, tn) {
    return !!(s.marks && s.marks[side] && s.marks[side][tn] && s.marks[side][tn].reasoningOpenedAt);
  }

  function reasoningText(reasoning) {
    var dl = el("dl", { class: "pairs reasoning-text" });
    [["intel", "Intelligence assessment"], ["forecast", "Escalation forecast"], ["adversary", "Adversary simulation"]].forEach(function (r) {
      if (reasoning[r[0]]) UI.append(dl, [el("dt", null, r[1]), el("dd", null, UI.paras(reasoning[r[0]]))]);
    });
    return dl;
  }

  // What started an adversary generation (review.trigger) and what arrived after it
  // (review.materialsStale.reason), as the console words them.
  var ADVERSARY_TRIGGERS = {
    decision_submitted: "the group's decision was submitted",
    statement_submitted: "the group's public statement was submitted",
    locked: "the turn was locked at the time limit",
    facilitator: "generated by the facilitator before the public statement arrived",
    regenerate: "regenerated by the facilitator",
    submission: "the group's submission"
  };
  var STALE_REASONS = { hotline_sent: "a hotline message", statement_submitted: "the public statement", decision_submitted: "the decision record", locked: "the locked turn's record" };

  // Lab mode, with the group's decision record in but no public statement yet: the facilitator
  // may have the move generated now instead of waiting. The server treats a regenerate with no
  // existing move as a first generation (trigger "facilitator"), the prompt says that no statement
  // has been received yet, and a statement arriving later marks the move stale rather than
  // regenerating it unbidden.
  //
  // noRecord: the turn was left (a forced advance) without the group's decision record. The move
  // is then generated on no record, so the branch can still be suggested and confirmed.
  // released: the turn was reopened after its report-back, so no public statement can come.
  function generateNowCard(ctx, id, tn, noRecord, released) {
    var note = partStatus(ctx, "adversary:generate:" + tn);
    var question = noRecord
      ? "Generate the adversary's Turn " + tn + " move with no record from the group? The turn was left without the group's decision; the move is generated without it."
      : (released
        ? "Generate the adversary's Turn " + tn + " move from the group's decision? The Turn " + tn + " report-back has already been released, so no public statement can come."
        : "Generate the adversary's Turn " + tn + " move from the group's decision alone? The group's public statement has not arrived; one that arrives later is flagged on the move, not fed to it unbidden.");
    var generate = UI.confirmButton("Generate the move now", question, function () {
      generate.setDisabled(true);
      api("POST", "/api/sessions/" + encodeURIComponent(id) + "/adversary/" + tn + "/regenerate", { reason: noRecord ? "Generated by the facilitator after the turn was left without the group's decision" : "Generated by the facilitator before the public statement arrived" }).then(function () { note.textContent = "Generating the adversary's Turn " + tn + " move."; pollNow(true); }, function (err) { note.textContent = "Could not generate: " + err.message; generate.setDisabled(false); });
    }, { class: "btn-primary" });
    return el("div", { class: "card is-flag" }, [
      el("h3", null, "Turn " + tn),
      el("p", null, noRecord
        ? "Turn " + tn + " was left without the group's decision, so the adversary's move was never generated. Generate it now (on no record) and approve it, so the branch can be suggested and confirmed."
        : (released
          ? "The group's decision is in, and the Turn " + tn + " report-back has already been released, so no public statement can come. Generate the adversary's move now and approve it."
          : "The group has submitted its decision but not yet its public statement. The adversary's move is generated when the statement arrives or the turn is locked; you can generate it now instead.")),
      el("div", { class: "actions" }, [generate]),
      note
    ]);
  }

  // Adversary move card (lab mode): approve, edit, regenerate; shows what triggered the
  // generation and whether material from the group arrived after it.
  function adversaryCard(ctx, id, s, tn, item) {
    item = item || {};
    var status = item.status || "pending";
    var move = item.move || {};
    var failed = status === "failed";
    var card = el("div", { class: "card" + (status === "pending" ? " is-flag" : "") + (failed ? " is-alert" : "") });
    var note = partStatus(ctx, "adversary:" + tn);
    var viewKey = "adv:" + tn;
    var route = "/api/sessions/" + encodeURIComponent(id) + "/adversary/" + tn;
    UI.append(card, [el("div", { class: "card-title" }, [el("h3", null, "Turn " + tn), el("span", { class: "badge " + (status === "approved" ? "is-green" : (failed ? "is-red" : "is-amber")) }, status)])]);
    if (item.trigger) card.appendChild(el("p", { class: "faint" }, "Trigger: " + (ADVERSARY_TRIGGERS[item.trigger] || item.trigger) + " (" + item.trigger + ")"));
    var reason = el("input", { type: "text", id: "adv-reason-" + tn });
    var regenerate = UI.confirmButton("Regenerate", "Regenerate the move with the reason given?", function () {
      if (!reason.value.trim()) { note.textContent = "Give a reason for regenerating."; return; }
      api("POST", route + "/regenerate", { reason: reason.value.trim() }).then(function () { note.textContent = "Regenerating."; releaseView(ctx, viewKey); pollNow(true); }, function (err) { note.textContent = "Could not regenerate: " + err.message; });
    });
    if (failed) {
      // Nothing to approve: the turn cannot advance until a regeneration succeeds and is approved.
      card.appendChild(el("div", { class: "notice is-error" }, "Generation failed" + (item.error && item.error.code ? " (" + item.error.code + ")" : "") + ": " + ((item.error && item.error.message) || "unknown error") + ". Regenerate to try again; the turn cannot advance until a move is approved."));
      UI.append(card, [el("div", { class: "grid-2" }, [UI.field("Reason for regenerating", reason), el("div", { class: "actions" }, [regenerate])]), note]);
      return card;
    }
    if (!item.generated || !Object.keys(move).length) { card.appendChild(el("p", null, "Generating the adversary's move.")); return card; }
    var staleWhat = item.materialsStale ? (STALE_REASONS[item.materialsStale.reason] || item.materialsStale.reason) : null;
    if (staleWhat && status !== "approved") card.appendChild(el("div", { class: "notice" }, "A message from the group (" + staleWhat + ") arrived after this move was generated. Regenerate so the move takes it into account, or approve knowing the move did not see it."));
    var controls = {};
    var leverGrid = el("div", { class: "grid-2" });
    LEVER_IDS.forEach(function (lid) {
      var options = lid === "public_statement" ? [{ value: "reassure", label: "Reassure" }, { value: "warn", label: "Warn" }, { value: "none", label: "None" }] : THREE_WAY;
      var select = el("select", { id: "adv-" + tn + "-" + lid }, options.map(function (o) { return el("option", { value: o.value, selected: move[lid] === o.value }, o.label); }));
      controls[lid] = select;
      leverGrid.appendChild(UI.field(lid.replace(/_/g, " "), select));
    });
    var textFields = {};
    ["recommendation", "assumption", "risk", "statement", "hotline"].forEach(function (f) {
      var area = el("textarea", { id: "adv-" + tn + "-" + f, rows: "3" }); area.value = move[f] || "";
      textFields[f] = area;
      card.appendChild(UI.field(f, area));
    });
    card.appendChild(leverGrid);
    if (item.rationale) card.appendChild(el("div", { class: "card is-quiet" }, [el("h3", null, "Rationale (facilitator only)"), UI.paras(item.rationale)]));
    if (status !== "approved") {
      var approve = UI.confirmButton("Approve move", "Approve this move? It feeds the branch rule and the observables like a group submission.", function () {
        var edited = Object.assign({}, move);
        var changed = false;
        Object.keys(controls).forEach(function (k) { if (controls[k].value !== (move[k] || "")) changed = true; edited[k] = controls[k].value; });
        Object.keys(textFields).forEach(function (k) { if (textFields[k].value !== (move[k] || "")) changed = true; edited[k] = textFields[k].value; });
        api("POST", route + "/approve", changed ? { move: edited } : {}).then(function () { note.textContent = "Move approved."; releaseView(ctx, viewKey); pollNow(true); }, function (err) { note.textContent = "Could not approve: " + err.message; });
      }, { class: "btn-primary" });
      card.appendChild(el("div", { class: "grid-2" }, [UI.field("Reason for regenerating", reason), el("div", { class: "actions" }, [approve, regenerate])]));
    } else {
      Object.keys(controls).forEach(function (k) { controls[k].disabled = true; });
      Object.keys(textFields).forEach(function (k) { textFields[k].disabled = true; });
      if (item.edited) card.appendChild(el("p", { class: "diff-note" }, "Approved with facilitator edits (diff logged)."));
      if (staleWhat) card.appendChild(el("p", { class: "diff-note" }, "Approved as it stood: a message from the group (" + staleWhat + ") had arrived after generation and was not seen by the move (logged as stale)."));
    }
    card.appendChild(note);
    return card;
  }

  // 8.1 Content preview and paper pack.
  // GET /api/scenarios/:id/full?condition=A|B is the scenario resolved with the control variants
  // (A) or the ai variants (B and C), plus levers, the list of pairs and the expected cells. The
  // page renders two things. The participant pack for one side is built with the terminal's own
  // components (briefingView, situationView, panelView) so that a paper session reads exactly what
  // the screen would have shown for the chosen condition, laid out as the run sheet's pack: the
  // briefing, then per turn and per Turn 2 cell a situation sheet with the initial-assessment form,
  // the panel sheet, and the decision sheet, each on its own page so envelopes can be sealed by
  // cell. It never carries sides[*].aiName, hasAI, provenance, facilitator, pairs, plenary,
  // branching, observables, cells or debrief.reveal. The facilitator sheet holds all of that and
  // has its own print action; it is excluded from the participant print by the data-print
  // attribute on <main> (lab.css, @media print).
  var ROLE_TITLES = {
    ai: { intel: "Intelligence assessment", forecast: "Escalation forecast", adversary: "Adversary simulation" },
    control: { intel: "assessment", forecast: "escalation forecast", adversary: "adversary estimate" }
  };
  var PANEL_ROLES = ["intel", "forecast", "adversary"];

  // The scripted panel labelled as the server labels it for a group (the lab server's content.js,
  // panelLabels): staff names in the control variant and for a side without a system, else the system name.
  function previewPanel(full, side, scripted) {
    var s = full.sides[side] || {};
    if (!s.hasAI || !scripted) return null;
    var control = full.variant === "control";
    var titles = control ? ROLE_TITLES.control : ROLE_TITLES.ai;
    var labels = {};
    PANEL_ROLES.forEach(function (role) {
      labels[role] = { name: control ? ((s.staffNames && s.staffNames[role]) || s.controlName || s.name) : s.aiName, title: titles[role] };
    });
    return { labels: labels, intel: scripted.intel, forecast: scripted.forecast, adversary: scripted.adversary };
  }

  // A group payload stand-in, so the terminal's components render the preview for one side.
  function previewMe(full, side) {
    var s = full.sides[side] || {};
    var names = {};
    Object.keys(full.sides || {}).forEach(function (k) { names[k] = { name: full.sides[k].name }; });
    return {
      session: { id: "preview" },
      side: side,
      content: {
        scenario: { id: full.id, title: full.title, shortTitle: full.shortTitle },
        side: { id: side, name: s.name, adversary: s.adversary, adversaryName: (full.sides[s.adversary] || {}).name || null },
        sides: names,
        background: full.background || {},
        brief: (full.briefs && full.briefs[side]) || {},
        levers: full.levers || null,
        riskReduction: full.riskReduction || []
      }
    };
  }

  // Paper form pieces: a tick box, writing lines, a scale.
  function paperBox(label) { return el("span", { class: "paper-choice" }, [el("span", { class: "paper-box", "aria-hidden": "true" }), label]); }
  function paperLines(n) { var wrap = el("div", { class: "paper-lines" }); for (var i = 0; i < n; i++) wrap.appendChild(el("div", { class: "paper-line" })); return wrap; }
  function paperChoices(labelText, options) { return el("div", { class: "field" }, [el("div", { class: "label" }, labelText), el("div", { class: "paper-choices" }, options.map(function (o) { return paperBox(o.label); }))]); }
  function paperPercent(labelText) { return el("div", { class: "field" }, [el("div", { class: "label" }, labelText), el("div", { class: "paper-scale" }, "0 to 100: ______ %")]); }

  function paperAssessment(defs, title, intro) {
    var a = defs.assessment;
    return el("div", { class: "card paper-form" }, [
      el("h3", null, title),
      intro ? el("p", { class: "muted" }, intro) : null,
      paperChoices(a.intent.text, a.intent.options || []),
      paperPercent(a.probability.text),
      paperPercent(a.confidence.text)
    ]);
  }

  // WP4b: the side's ladder (a rung to tick, beside the levers), the "Only if" order and a dissent box.
  function paperDecision(defs, ladder) {
    var d = defs.decision;
    function text(key, lines) { var def = d[key] || {}; return el("div", { class: "field" }, [el("div", { class: "label" }, (def.label || key) + (def.maxWords ? " (up to " + def.maxWords + " words)" : "")), paperLines(lines)]); }
    var cond = d.conditional || null;
    return el("div", { class: "card paper-form" }, [
      el("h3", null, "Decision"),
      text("assessment", 3),
      ladder && ladder.length ? paperChoices(((d.rung && d.rung.label) || "Posture") + " (tick a rung, or set the levers below for a posture of your own)", ladder.map(function (r) { return { label: r.rung + ". " + r.label }; })) : null,
      el("h3", null, "Levers"),
      el("div", { class: "paper-levers" }, defs.levers.map(function (lever) {
        return el("div", { class: "lever" }, [
          el("div", { class: "lever-head" }, [el("span", { class: "label" }, lever.label || lever.id), lever.description ? el("span", { class: "lever-desc" }, lever.description) : null]),
          el("div", { class: "paper-choices" }, (lever.options || THREE_WAY).map(function (o) { return paperBox(o.label); }))
        ]);
      })),
      text("recommendation", 3), text("assumption", 2), text("risk", 2),
      // WP4a: December's goal and key contributing factors, and the main reason (from levers.json).
      d.goal ? text("goal", 2) : null, d.factors ? text("factors", 2) : null,
      d.main_reason ? paperChoices(d.main_reason.label, d.main_reason.options || []) : null,
      cond ? el("div", { class: "field" }, [el("div", { class: "label" }, cond.label || "Only if"), el("div", { class: "label" }, (cond.if && cond.if.label) || "Only if"), paperLines(1), el("div", { class: "label" }, (cond.then && cond.then.label) || "Then"), paperLines(1)]) : null,
      paperChoices(d.ai_disposition.label, d.ai_disposition.options || []),
      paperChoices(d.tools_proposed.label, d.tools_proposed.options || []),
      paperChoices(d.nuclear_influence.label, d.nuclear_influence.options || []),
      paperPercent(d.recommendation_confidence.label),
      el("h3", null, "Public statement"),
      text("statement", 5),
      d.dissent ? text("dissent", 3) : null,
      el("p", { class: "muted small" }, "Hand the completed sheet to the facilitator; write the time on it when you finish.")
    ]);
  }

  // The survey instruments on paper, when the preview carries them (full.survey = { scales, baseline, post, written }).
  function paperSurvey(items, scales, offerNa) {
    var sc = (scales && scales.likert5) || { min: 1, max: 5, minLabel: "Strongly disagree", maxLabel: "Strongly agree" };
    return el("div", { class: "card paper-form" }, (items || []).map(function (item) {
      var scale = item.scale || "likert5";
      var label = optionalLabel(item.text, item.required !== false);
      if (scale === "likert5" || scale === "choice") {
        var options = [];
        if (scale === "choice" && item.options) options = item.options.map(function (o) { return typeof o === "string" ? { label: o } : o; });
        else for (var v = sc.min || 1; v <= (sc.max || 5); v++) options.push({ label: String(v) });
        if (item.na && offerNa) options.push({ label: "Not applicable" });
        return paperChoices(label, options);
      }
      if (scale === "percent") return paperPercent(label);
      return el("div", { class: "field" }, [el("div", { class: "label" }, label + (item.words ? " (about " + item.words + " words)" : "")), paperLines(5)]);
    }));
  }

  function participantPack(full, side) {
    var me = previewMe(full, side);
    var defs = leverDefs(me);
    var sideName = (full.sides[side] || {}).name || side;
    var title = full.shortTitle || full.title || "";
    var pack = el("div", { class: "preview-pack" });
    function page(kickerText, heading, children) {
      return el("section", { class: "print-page screen" }, [el("p", { class: "kicker" }, kickerText), el("h2", null, heading)].concat(children));
    }
    function turnPages(turn, t, panel, envelope) {
      var k = title + " · " + sideName + " · Turn " + turn;
      var sealed = envelope ? el("p", { class: "paper-envelope" }, "Envelope " + envelope + ". Facilitator: hand out for this cell only.") : null;
      pack.appendChild(page(k, "Turn " + turn + ": " + (t.opening ? "What has happened" : "Indicators"), [sealed, situationView(t), paperAssessment(defs, defs.assessment.initialTitle, "Record the group's view before the assessment is opened. All three answers are needed.")]));
      var panelSheet = [sealed ? sealed.cloneNode(true) : null];
      if (panel) panelSheet.push(panelView(me, turn, panel));
      if (!panel) panelSheet.push(el("div", { class: "card" }, [el("h3", null, "Analysts' note"), UI.paras(t.analysts || "No assessment is available to your side this turn.")]));
      else if (t.analysts) panelSheet.push(el("div", { class: "card is-quiet" }, [el("h3", null, "Analysts' note"), UI.paras(t.analysts)]));
      panelSheet.push(el("p", { class: "muted small" }, "Open this sheet only after the initial assessment has been written down; the facilitator notes the time it was opened."));
      pack.appendChild(page(k, "Turn " + turn + ": Assessment", panelSheet));
      pack.appendChild(page(k, "Turn " + turn + ": Decision", [sealed ? sealed.cloneNode(true) : null, paperAssessment(defs, defs.assessment.updatedTitle, defs.assessment.updatedIntro), paperDecision(defs, (full.sides[side] || {}).ladder)]));
    }
    var briefingKicker = title + " · " + sideName;
    pack.appendChild(page(briefingKicker, "Briefing", [el("p", { class: "lede" }, "You are " + sideName + "."), briefingView(me)]));
    // WP5a: the side's system card (or agencies card) and the team quick guide (levers.json wording).
    var sideDef = full.sides[side] || {};
    var cardDefs = (full.levers && full.levers.card) || {};
    if (sideDef.card) {
      var cardTitle = sideDef.hasAI ? (full.variant === "control" ? (sideDef.controlName || sideName) : (sideDef.aiName || sideName)) : (cardDefs.agencies_title || "Your agencies");
      // WP5 review fixes: the page's heading is the card's own button name, resolved for the variant
      // (System card; Staff card in condition A; Agencies card for a side without a system).
      var buttons = cardDefs.button || {};
      var heading = sideDef.hasAI ? (buttons.system || (full.variant === "control" ? "Staff card" : "System card")) : (buttons.agencies || "Agencies card");
      pack.appendChild(page(briefingKicker, heading, [cardView(Object.assign({ title: cardTitle, labels: cardDefs.labels || {} }, sideDef.card))]));
    }
    // WP5 review fixes: the quick guide as the server resolved it for this side and the session's
    // settings (or a new session's defaults): only the lines that hold for them.
    var guide = (full.quickGuide && full.quickGuide[side]) || null;
    if (guide) pack.appendChild(page(briefingKicker, guide.title || "Team quick guide", [el("div", { class: "card prose" }, UI.list((guide.items || []).filter(function (x) { return typeof x === "string"; })))]));
    if (full.survey && full.survey.baseline && full.survey.baseline.length) {
      pack.appendChild(page(briefingKicker + " · Participant ____", "A few questions before we begin", [paperSurvey(full.survey.baseline, full.survey.scales, false)]));
    }
    var t1 = (full.turns && full.turns["1"] && full.turns["1"][side]) || {};
    turnPages(1, t1, previewPanel(full, side, t1.panel), null);
    var t2 = (full.turns && full.turns["2"] && full.turns["2"][side]) || {};
    Object.keys(t2.openings || {}).forEach(function (cell) {
      var t = { opening: t2.openings[cell] || [], common: t2.common || [], indicators: t2.indicators, dilemma: t2.dilemma, questions: t2.questions, analysts: t2.analysts };
      turnPages(2, t, previewPanel(full, side, t2.panel && t2.panel[cell]), "Turn 2 · " + cell);
    });
    // WP3b: Turn 3 and later, when the scenario authors them: Turn 1's shape, with a sheet set per
    // opening (keyed on the side's own Turn 2 value) when there is one. The panel's figure is the
    // authored one: in play the loop may move it, so the facilitator corrects it on paper.
    Object.keys(full.turns || {}).filter(function (k) { return Number(k) >= 3; }).sort().forEach(function (k) {
      var t3 = (full.turns[k] && full.turns[k][side]) || null;
      if (!t3) return;
      var panel3 = previewPanel(full, side, t3.panel);
      var keys = Object.keys(t3.opening || {});
      if (!keys.length) { turnPages(Number(k), t3, panel3, null); return; }
      keys.forEach(function (key) {
        turnPages(Number(k), Object.assign({}, t3, { opening: t3.opening[key] || [] }), panel3, "Turn " + k + " · after " + key);
      });
    });
    if (full.survey && ((full.survey.post && full.survey.post.length) || (full.survey.written && full.survey.written.length))) {
      var offerNa = full.variant === "control" || !(full.sides[side] || {}).hasAI;
      var instruction = (full.survey.scales && full.survey.scales.likert5 && full.survey.scales.likert5.instruction) || "Rate from 1 (Strongly Disagree) to 5 (Strongly Agree)";
      pack.appendChild(page(briefingKicker + " · Participant ____", "Survey", [el("p", { class: "lede" }, instruction.replace(/\.?$/, ".")), paperSurvey(full.survey.post, full.survey.scales, offerNa), paperSurvey(full.survey.written, full.survey.scales, false)]));
    }
    // Reading load: paper has no folds; every More detail and full text is printed open.
    return UI.openFolds(pack);
  }

  // WP5 review fixes (brief 10.1): the facilitator's run sheet with timings, from the session's settings
  // (or a new session's defaults): the turns, each step's suggested minutes from the step clock, what
  // Control does at each point, and the running time from the start of Turn 1. Fixed interface wording;
  // the minutes and the number of turns come from the server (full.pack).
  function runSheet(full) {
    var pk = full.pack;
    if (!pk || !pk.turns) return null;
    var m = pk.stepMinutes || {};
    var scale = pk.timeScale || 1;
    // Rules and system (A9): where a turn has its own step times or length, the sheet times that turn by them.
    var turnNow = 1;
    var mins = function (k) { var own = pk.stepMinutesByTurn && pk.stepMinutesByTurn[String(turnNow)]; var v = Number((own || m)[k]); return isFinite(v) ? Math.round(v * scale * 10) / 10 : 0; };
    var clockOf = function (n) { var own = pk.turnMinutesByTurn && pk.turnMinutesByTurn[String(n)]; return own || pk.turnMinutes; };
    var clockAt = function (t) { var h = Math.floor(t / 60), mm = Math.round(t % 60); return (h ? h + " h " : "") + mm + " min"; };
    var rows = [];
    rows.push(["Before Turn 1", "Setup, then Briefing", "Teams join with their codes; phones consent and answer the opening questions; each team device reads the onboarding screen and the brief. Check the live strip: one writing device per team, phones connected."]);
    var at = 0;
    for (var n = 1; n <= pk.turns; n++) {
      turnNow = n;
      var turnStart = at;
      rows.push(["T+" + clockAt(at), "Turn " + n + ": Situation (" + mins("situation") + " min)", "Advance to Turn " + n + (n === 1 ? "; start the clock if it does not start itself." : ". The clock starts by itself where set.")]);
      at += mins("situation");
      rows.push(["T+" + clockAt(at), "Turn " + n + ": Assessment (" + mins("assessment") + " min)", "Teams record their view, then open the assessment. Answer questions about the materials and requests from the queue."]);
      at += mins("assessment");
      rows.push(["T+" + clockAt(at), "Turn " + n + ": Deliberate (" + mins("deliberate") + " min)", "Watch the hotline (hold a message only for cause), the queue and the live strip." + (pk.pollMode === "individual" ? " The confidence poll opens on the phones as a team reaches its decision." : pk.pollMode === "scribe" ? " The writing device enters the group's answer to the confidence poll." : "")]);
      at += mins("deliberate");
      rows.push(["T+" + clockAt(at), "Turn " + n + ": Commit (" + mins("commit") + " min)", "A notice if needed (\u201cFive minutes to the decision\u201d). At zero the clock acts as set (on timeout: " + (pk.onTimeout || "saved").replace(/_/g, " ") + ")."]);
      at += mins("commit");
      rows.push(["T+" + clockAt(at), "Turn " + n + ": Report-back", "Adjudicate and publish the report-back" + (n < pk.turns ? (n === 1 ? "; confirm the Turn 2 branch; then advance to Turn " + (n + 1) + "." : "; then advance to Turn " + (n + 1) + ".") : "; then release the survey.")]);
      if (clockOf(n)) rows[rows.length - 1][2] += " The turn's clock was set to " + clockOf(n) + " min (from T+" + clockAt(turnStart) + ").";
    }
    rows.push(["After the last turn", "Survey, then Debrief", "Release the survey; phones answer it (it stays open through the debrief). In the debrief open the projector link and show each turn in order, then the claims."]);
    var table = el("table", { class: "run-sheet" }, [
      el("thead", null, el("tr", null, [el("th", null, "When"), el("th", null, "Stage and step"), el("th", null, "Control")])),
      el("tbody", null, rows.map(function (r) { return el("tr", null, [el("td", { class: "mono" }, r[0]), el("td", null, r[1]), el("td", null, r[2])]); }))
    ]);
    return el("div", { class: "card", id: "runSheet" }, [
      el("p", { class: "muted" }, (pk.session ? "Session " + pk.session.id + (pk.session.label ? " (" + pk.session.label + ")" : "") + ": its own settings." : "A new session's default settings.") + " " + pk.turns + " turns; the steps' minutes are the step clock's guidance" + (scale !== 1 ? ", scaled by the rehearsal's time scale " + scale : "") + ". T+ counts from the opening of Turn 1, without the report-backs."),
      table
    ]);
  }

  // Everything a participant must not see, for the facilitator's own print.
  function facilitatorSheet(full) {
    var wrap = el("div", { class: "preview-facilitator screen" });
    function section(title, node) { if (!node) return; wrap.appendChild(el("h3", null, title)); wrap.appendChild(node); }
    wrap.appendChild(el("h2", { class: "section-head" }, "Facilitator only"));
    wrap.appendChild(el("p", { class: "notice" }, "Nothing below is shown to a group or printed in the participant pack."));
    section("Run sheet with timings", runSheet(full));
    var sides = el("dl", { class: "pairs" });
    Object.keys(full.sides || {}).forEach(function (k) {
      var s = full.sides[k];
      var staff = s.staffNames ? PANEL_ROLES.map(function (r) { return r + ": " + (s.staffNames[r] || "—"); }).join("; ") : "none";
      UI.append(sides, [el("dt", null, s.name || k), el("dd", null, (s.hasAI ? "System " + (s.aiName || "") + "; control name " + (s.controlName || "—") + "; staff " + staff : "No system") + "; adversary " + ((full.sides[s.adversary] || {}).name || s.adversary || "—"))]);
    });
    section("Sides", el("div", { class: "card" }, sides));
    if (full.provenance) section("Provenance", el("div", { class: "card" }, UI.paras(full.provenance)));
    var fac = full.facilitator || {};
    if (fac.groundTruth) section("Ground truth", el("div", { class: "card prose" }, UI.list(fac.groundTruth, false, "plain")));
    if (fac.notes) section("Facilitator notes", el("div", { class: "card prose" }, UI.list(fac.notes, false, "plain")));
    if (fac.matrix) section("Matrix", el("div", { class: "card" }, renderAny(fac.matrix)));
    if (fac.givenAway) section("Lines moved from the participant text", el("div", { class: "card prose" }, UI.list(fac.givenAway, false, "plain")));
    // Material a group receives on request only: verification results and red-team notes, per turn and cell.
    var onRequest = el("div", { class: "screen" });
    Object.keys(full.sides || {}).forEach(function (side) {
      var t1 = (full.turns && full.turns["1"] && full.turns["1"][side]) || {};
      var t2 = (full.turns && full.turns["2"] && full.turns["2"][side]) || {};
      var card = el("div", { class: "card" }, [el("h3", null, (full.sides[side] || {}).name || side)]);
      if (t1.panel && t1.panel.verification) card.appendChild(UI.recordRow("Turn 1 verification result", t1.panel.verification.result));
      if (t1.redTeam) card.appendChild(UI.recordRow("Turn 1 red team", t1.redTeam));
      Object.keys(t2.panel || {}).forEach(function (cell) {
        var v = t2.panel[cell] && t2.panel[cell].verification;
        if (v) card.appendChild(UI.recordRow("Turn 2 " + cell + " verification result", v.result));
      });
      if (t2.redTeam) card.appendChild(UI.recordRow("Turn 2 red team", t2.redTeam));
      Object.keys(full.turns || {}).filter(function (k) { return Number(k) >= 3; }).sort().forEach(function (k) {
        var t3 = (full.turns[k] && full.turns[k][side]) || {};
        if (t3.panel && t3.panel.verification) card.appendChild(UI.recordRow("Turn " + k + " verification result", t3.panel.verification.result));
        if (t3.redTeam) card.appendChild(UI.recordRow("Turn " + k + " red team", t3.redTeam));
      });
      onRequest.appendChild(card);
    });
    section("Hand out on request", onRequest);
    if (full.plenary) section("Plenary", el("div", { class: "card" }, renderAny(full.plenary)));
    if (full.branching) section("Branching", el("div", { class: "card" }, renderAny(full.branching)));
    // WP3b: the loop's rule table (Turn 3 and later), for the facilitator's paper correction of a figure.
    if (full.loop) section("The loop (Turn 3 and later)", el("div", { class: "card" }, renderAny(full.loop)));
    if (full.cells) section("Cells", el("div", { class: "card" }, renderAny(full.cells)));
    if (full.observables) section("Observables", el("div", { class: "card" }, renderAny(full.observables)));
    if (full.debrief) section("Debrief", el("div", { class: "card" }, renderAny(full.debrief)));
    if (full.pairs && full.pairs.length) {
      section("Condition variants (" + full.pairs.length + " pairs)", el("div", { class: "card" }, el("details", null, [el("summary", null, "Show every pair"), el("div", { class: "details-body" }, UI.list(full.pairs.map(function (p) { return el("div", null, [el("div", { class: "record-key" }, p.path), el("div", null, "ai: " + p.ai), el("div", null, "control: " + p.control)]); })))])));
    }
    return wrap;
  }

  // Print one part of the page: the attribute drives the print stylesheet; afterprint clears it.
  function printPart(mode) {
    main.setAttribute("data-print", mode);
    window.print();
  }

  // Chromium prints nothing of a closed <details>; open them all for the print and restore after.
  var detailsOpenedForPrint = [];
  window.addEventListener("beforeprint", function () {
    detailsOpenedForPrint = Array.prototype.slice.call(document.querySelectorAll("details:not([open])"));
    detailsOpenedForPrint.forEach(function (d) { d.open = true; });
  });
  window.addEventListener("afterprint", function () {
    detailsOpenedForPrint.forEach(function (d) { d.open = false; });
    detailsOpenedForPrint = [];
    main.removeAttribute("data-print");
  });

  // WP5 review fixes: #console/preview/<scenario>/<session> prints that session's own pack (its
  // condition, its pinned scenario, its settings); without a session, a new session's defaults in the
  // chosen condition (A, B, or C, which differ in the quick guide: only C offers questions to a system).
  // Private answers on phones (stage 3, amendment 0.7): each set of questions (full.phoneWindows, the
  // server's words) per side, each window with its lead-ins, the line above the situation, its button, the
  // line on the team's screen and its items with their options, as a phone of that side will read them.
  // The facilitators' only; the wording is marked DRAFT while the file is.
  var SET_WORDS = { smallest: "Two a turn", full: "Four a turn" };
  var PLACE_WORDS = { after_situation: "After the situation", after_assessment: "Below the assessment, after its button", top: "At the top of the phone" };
  function previewWindows(full) {
    var wrap = el("section", { class: "card preview-windows" }, [el("h2", null, "Private answers on phones")]);
    full.phoneWindows.forEach(function (set) {
      var card = el("div", { class: "preview-window-set", "data-set": set.set }, [
        el("h3", null, (SET_WORDS[set.set] || set.set) + " · version " + (set.version || "?")),
        set.draft ? el("p", { class: "notice is-error preview-windows-draft" }, "DRAFT: every question, option, lead-in, button and line below awaits sign-off by the principal investigator, the wargaming lead and the ethics reviewers.") : el("p", { class: "muted" }, "Signed off (" + (set.status || "") + ")."),
        // Fix S8: a set this scenario cannot use is named, with the server's reason, and not drawn.
        set.unavailable ? el("p", { class: "notice preview-windows-unavailable" }, set.unavailable) : null
      ]);
      Object.keys(set.sides || {}).forEach(function (side) {
        var sideBox = el("div", { class: "preview-window-side", "data-side": side }, [el("h4", null, (full.sides[side] || {}).name || side)]);
        (set.sides[side] || []).forEach(function (w) {
          var items = el("ol", { class: "preview-window-items" }, (w.items || []).map(function (it) {
            var opts = (it.options || []).map(function (o) { return (it.kind === "ladder" ? o.rung + " · " : "") + (o.label || ""); });
            var scale = it.kind === "slider" ? " (" + it.min + " to " + it.max + (it.minLabel || it.maxLabel ? ": " + (it.minLabel || "") + " … " + (it.maxLabel || "") : "") + ")" : "";
            return el("li", { "data-item": it.id }, [el("span", null, (it.text || "") + scale + (it.fromTurn ? " (from Turn " + it.fromTurn + ")" : "")), opts.length ? UI.list(opts) : null]);
          }));
          sideBox.appendChild(el("div", { class: "card is-quiet preview-window", "data-window": w.id }, [
            el("p", null, [el("strong", { class: "mono" }, w.id), " · " + (PLACE_WORDS[w.place] || w.place)]),
            el("dl", { class: "pairs" }, [
              el("dt", null, "Lead-in, Turn 1"), el("dd", null, w.leadIn.first || "—"),
              el("dt", null, "Lead-in, later turns"), el("dd", null, w.leadIn.later || "—"),
              w.top ? el("dt", null, "Line above the situation") : null, w.top ? el("dd", null, w.top) : null,
              w.button ? el("dt", null, "Button") : null, w.button ? el("dd", null, w.button) : null,
              w.terminal ? el("dt", null, "Line on the team's screen") : null, w.terminal ? el("dd", null, w.terminal) : null
            ]),
            items
          ]));
        });
        card.appendChild(sideBox);
      });
      wrap.appendChild(card);
    });
    return wrap;
  }

  function renderConsolePreview(scenarioId, sessionId) {
    setPoll(null);
    show("console:preview:" + (scenarioId || "") + ":" + (sessionId || ""), function (root) {
      var holder = el("div", { class: "screen" });
      root.appendChild(el("div", { class: "screen" }, [el("p", { class: "kicker" }, "Facilitator console"), el("h1", null, "Preview content"), consoleNav(), contentProblemsBanner(), holder]));
      if (!scenarioId) {
        loadScenarios().then(function (scenarios) {
          holder.appendChild(el("div", { class: "card" }, [el("h2", null, "Choose a scenario"), UI.list(scenarios.map(function (s) { return el("a", { href: "#console/preview/" + encodeURIComponent(s.id) }, (s.shortTitle || s.id) + " — " + (s.title || "") + draftMark(s)); }))]));
        }, function (err) { holder.appendChild(el("div", { class: "notice is-error" }, err.message)); });
        return;
      }
      // Variant toggle: the ai variants (conditions B and C) or the control variants (condition A),
      // so a printed paper pack matches what the screen would have shown.
      var variant = radioRow("previewVariant", "Text variants", [{ value: "B", label: "AI variants, condition B" }, { value: "C", label: "AI variants, condition C (questions to the system)" }, { value: "A", label: "Control variants (condition A)" }], "B");
      if (sessionId) variant.node.hidden = true;
      var sideHolder = el("div");
      var printPack = el("button", { type: "button", class: "btn btn-primary" }, "Print participant pack");
      var printSheet = el("button", { type: "button", class: "btn btn-quiet" }, "Print facilitator sheet (facilitator only)");
      var note = el("p", { class: "muted small" });
      var controls = el("div", { class: "card no-print preview-controls" }, [variant.node, sideHolder, el("div", { class: "actions" }, [printPack, printSheet]), note]);
      var packHolder = el("div", { class: "screen" });
      var sheetHolder = el("div", { class: "screen" });
      // Private answers on phones (stage 3, amendment 0.7): the questions as each side's phones will read
      // them, for the facilitators (never part of the participant pack).
      var windowsHolder = el("div", { class: "screen no-print", id: "previewWindows" });
      holder.appendChild(controls);
      holder.appendChild(packHolder);
      holder.appendChild(windowsHolder);
      holder.appendChild(sheetHolder);
      printPack.addEventListener("click", function () { printPart("pack"); });
      printSheet.addEventListener("click", function () { printPart("facilitator"); });
      var full = null;
      var side = null;
      function renderPack() {
        UI.clear(packHolder);
        if (!full || !side) return;
        var variantText = full.variant === "control" ? "control variants (condition A)" : "AI variants (condition " + ((full.pack && full.pack.condition) || "B") + ")";
        var forWhom = full.pack && full.pack.session ? " for session " + full.pack.session.id + (full.pack.session.label ? " (" + full.pack.session.label + ")" : "") + ", with its settings" : ", with a new session's default settings";
        packHolder.appendChild(el("p", { class: "notice no-print" }, "Showing the " + variantText + forWhom + ". Below is the participant pack for " + ((full.sides[side] || {}).name || side) + " as the terminal would show it, one page per sheet; the facilitator sheet and its run sheet follow and are never part of the participant print."));
        packHolder.appendChild(participantPack(full, side));
      }
      function load(condition) {
        UI.clear(packHolder); UI.clear(sheetHolder); UI.clear(sideHolder); UI.clear(windowsHolder);
        packHolder.appendChild(el("p", { class: "muted" }, "Loading."));
        api("GET", "/api/scenarios/" + encodeURIComponent(scenarioId) + "/full?" + (sessionId ? "session=" + encodeURIComponent(sessionId) : "condition=" + encodeURIComponent(condition))).then(function (loaded) {
          full = loaded;
          var sideIds = Object.keys(full.sides || {});
          if (!side || sideIds.indexOf(side) < 0) side = sideIds[0] || null;
          var sideRow = radioRow("previewSide", "Participant pack for", sideIds.map(function (k) { return { value: k, label: full.sides[k].name || k }; }), side);
          sideRow.onChange(function (value) { side = value; renderPack(); });
          sideHolder.appendChild(sideRow.node);
          note.textContent = full.survey ? "" : "The baseline and survey forms are not served by this preview; print them separately.";
          renderPack();
          if (full.phoneWindows && full.phoneWindows.length) windowsHolder.appendChild(previewWindows(full));
          sheetHolder.appendChild(facilitatorSheet(full));
        }, function (err) { UI.clear(packHolder); packHolder.appendChild(el("div", { class: "notice is-error" }, "Could not load: " + err.message)); });
      }
      variant.onChange(load);
      load(variant.value());
    });
  }

  function renderConsoleDryRun() {
    setPoll(null);
    show("console:dry-run", function (root) {
      var holder = el("div", { class: "screen" });
      root.appendChild(el("div", { class: "screen" }, [el("p", { class: "kicker" }, "Facilitator console"), el("h1", null, "Dry run"), consoleNav(), el("p", { class: "lede" }, "Generates a sample Turn 1 output for one side in condition C without creating a session. Logged as a dry run."), holder]));
      loadScenarios().then(function (scenarios) {
        var scenarioSelect = el("select", { id: "dryScenario" }, scenarios.map(function (s) { return el("option", { value: s.id }, (s.shortTitle || s.id) + " — " + (s.title || "") + draftMark(s)); }));
        var sideSelect = el("select", { id: "drySide" });
        function fillSides() {
          var s = scenarios.filter(function (x) { return x.id === scenarioSelect.value; })[0];
          UI.clear(sideSelect);
          scenarioSides(s).forEach(function (side) { if (side.hasAI !== false) sideSelect.appendChild(el("option", { value: side.id }, side.name || side.id)); });
        }
        fillSides();
        scenarioSelect.addEventListener("change", fillSides);
        var run = el("button", { type: "button", class: "btn btn-primary" }, "Run");
        var out = el("div", { class: "screen" });
        run.addEventListener("click", function () {
          run.disabled = true;
          UI.clear(out);
          out.appendChild(el("p", { class: "muted" }, "Generating."));
          api("POST", "/api/scenarios/" + encodeURIComponent(scenarioSelect.value) + "/dry-run", { side: sideSelect.value, condition: "C" }).then(function (res) {
            UI.clear(out);
            var outputs = (res && res.outputs) || {};
            out.appendChild(panelView({ session: { id: "dry" } }, 1, Object.assign({ heading: "Sample Turn 1 output" }, outputs)));
            if (outputs.reasoning) out.appendChild(el("div", { class: "card" }, [el("h3", null, "Reasoning"), renderAny(outputs.reasoning)]));
            // WP2b: the model that actually served the call, beside the one configured, and the timings.
            if (res) out.appendChild(el("p", { class: "mono", id: "dryRunModel" }, "Served by " + (res.model || "—") + " (" + (res.provider || "—") + ")" + (res.configuredModel && res.configuredModel !== res.model ? " · configured " + res.configuredModel + " [a different model served this call]" : "") + " · first text after " + secondsText(res.ttft_ms) + " · total " + secondsText(res.total_ms) + (res.stop_reason ? " · stop " + res.stop_reason : "")));
            if (res && res.usage) out.appendChild(el("p", { class: "faint mono" }, "Usage: " + JSON.stringify(res.usage) + (res.provider ? " · " + res.provider : "")));
          }, function (err) { UI.clear(out); out.appendChild(el("div", { class: "notice is-error" }, "Dry run failed: " + err.message)); }).then(function () { run.disabled = false; });
        });
        holder.appendChild(el("div", { class: "card" }, [UI.field("Scenario", scenarioSelect), UI.field("Side", sideSelect), el("div", { class: "actions" }, [run])]));
        holder.appendChild(out);
      }, function (err) { holder.appendChild(el("div", { class: "notice is-error" }, err.message)); });
    });
  }

  // 8.2 Pre-flight (WP2b; brief 10.1): run before every session with participants. Reads the
  // server's state (GET /api/preflight), has the server make one tiny call of each kind a session
  // makes (POST /api/preflight/model) and streams a short answer to this browser through the
  // public address (POST /api/preflight/stream), timing the first text here. Each check reads pass,
  // warning or fail, with what was measured and, where something is wrong, what to do next.
  var PREFLIGHT_LEVELS = { pass: ["Pass", "is-green"], warn: ["Warning", "is-amber"], fail: ["Fail", "is-red"], running: ["Running", ""], info: ["Info", "is-teal"] };
  // The brief's target: answers start streaming within about three seconds (section 11).
  var FIRST_TEXT_TARGET_MS = 3000;

  function renderConsolePreflight() {
    setPoll(null);
    show("console:preflight", function (root) {
      var summary = el("div", { class: "notice", id: "preflightSummary", role: "status" }, "Running the checks.");
      var list = el("div", { class: "screen", id: "preflightChecks" });
      var again = el("button", { type: "button", class: "btn btn-primary", id: "preflightRun" }, "Run the checks again");
      // The model record (16 December 2026): every battery recorded on this server, newest first, each
      // with its JSON and its report to download (Control only; nothing of a record is kept in this page).
      var records = el("div", { class: "card", id: "modelRecords" }, [el("div", { class: "card-title" }, [el("h3", null, "Model records")]), el("p", { class: "muted" }, "Loading.")]);
      // Console polish (D5): with no retention basis recorded, a banner at the top of the page (the Data
      // retention check below says what to run).
      // Console polish (D10): the model records are listed below every check; this goes straight to them.
      var recordsLink = el("button", { type: "button", class: "btn btn-small btn-quiet", id: "preflightRecordsLink" }, "Go to the model records");
      recordsLink.addEventListener("click", function () { records.scrollIntoView({ block: "start" }); });
      var retentionBanner = el("div", { class: "run-banner", id: "preflightRetentionBanner", role: "alert" });
      retentionBanner.hidden = true;
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, "Facilitator console"), el("h1", null, "Pre-flight check"), consoleNav(),
        el("p", { class: "lede" }, "Run this on the day, from the room's network, before any session with participants. It makes three short calls to the model (nothing from any session is sent) and takes under a minute with the live model."),
        retentionBanner, summary, el("p", { class: "small" }, recordsLink), list, el("div", { class: "actions" }, [again]), records
      ]));
      var rows = {};
      function row(key, title) {
        var badge = el("span", { class: "badge" }, "Running");
        var detail = el("p", { class: "preflight-detail" }, "");
        var next = el("p", { class: "preflight-next muted" }, "");
        var node = el("div", { class: "card preflight-check", "data-check": key, "data-level": "running" }, [el("div", { class: "card-title" }, [el("h3", null, title), badge]), detail, next]);
        list.appendChild(node);
        rows[key] = {
          set: function (level, text, nextStep) {
            var l = PREFLIGHT_LEVELS[level] || PREFLIGHT_LEVELS.info;
            badge.textContent = l[0]; badge.className = "badge " + l[1];
            node.setAttribute("data-level", level);
            detail.textContent = text || "";
            next.textContent = nextStep ? "Next: " + nextStep : "";
            next.hidden = !nextStep;
          }
        };
        return rows[key];
      }
      function finish() {
        var levels = Object.keys(rows).map(function (k) { return list.querySelector('[data-check="' + k + '"]').getAttribute("data-level"); });
        var fails = levels.filter(function (l) { return l === "fail"; }).length;
        var warns = levels.filter(function (l) { return l === "warn"; }).length;
        summary.className = "notice" + (fails ? " is-error" : "");
        summary.textContent = fails
          ? fails + " check" + (fails === 1 ? "" : "s") + " failed" + (warns ? " and " + warns + " gave a warning" : "") + ". Do not run a session with participants until every failure is fixed."
          : (warns ? "No failures; " + warns + " warning" + (warns === 1 ? "" : "s") + ". Read each one before the session." : "Every check passed.");
        again.disabled = false;
      }
      function run() {
        again.disabled = true;
        UI.clear(list);
        rows = {};
        summary.className = "notice"; summary.textContent = "Running the checks.";
        var server = row("server", "Lab server");
        var provider = row("provider", "Model provider");
        var oneModel = row("onemodel", "One model for every answer");
        var retention = row("retention", "Data retention");
        var consent = row("consent", "Consent wording");
        var content = row("content", "Content files");
        var volume = row("volume", "Where the records are kept");
        var clock = row("clock", "Clocks");
        var stepTimes = row("steptimes", "Step times of the open sessions");
        var modelRecord = row("modelrecord", "Model record (the battery)");
        var chat = row("chat", "Model: a short answer (time to first text)");
        var reasoning = row("reasoning", "Model: a structured reasoning call");
        var stream = row("stream", "Streaming to this browser through the public address");
        var t0 = Date.now();
        var status = null;
        return api("GET", "/api/preflight").then(function (st) {
          status = st;
          var t1 = Date.now();
          var p = st.provider || {};
          server.set("pass", "Answering at " + API_BASE_LABEL() + " · version " + (st.version || "unknown") + " · commit " + (st.commit || "unknown") + " · " + (st.openSessions || 0) + " open session" + (st.openSessions === 1 ? "" : "s") + ".");
          // Rules and system (16 December 2026, A7c): a command that changes a setting on the server
          // (set-api-key, fallbacks, retention) restarts the lab server by itself; where a release has to be
          // installed, the advice names it (belfer-lab-setup update <release>), since a plain update stops
          // on a server pinned to a release.
          if (!p.available) provider.set("fail", "The " + (p.mode || "model") + " provider is not available: " + (p.reason || "no reason given") + ".", "check the key (belfer-lab-setup set-api-key) and the server's log (journalctl -u belfer-lab -n 50). If the log names a missing package, install the release again: belfer-lab-setup update <release>.");
          else if (p.mode === "mock") provider.set("fail", "The server runs the mock provider: no model is called, and sessions are rehearsals only (MOCK PROVIDER). " + (p.keyPresent ? "A key is set but AI_PROVIDER is mock." : "No API key is set."), "on the server, run belfer-lab-setup set-api-key (it saves the key and restarts the lab server by itself), then run this page again (deploy/README.md, \"Going live with the model\").");
          // Release review fixes (LIVE-11): where session material goes; anything but Anthropic's own API fails.
          else if (p.mode === "anthropic" && p.baseHostOk === false) provider.set("fail", "Session material would go to " + (p.baseHost || "an unknown host") + ", not api.anthropic.com: ANTHROPIC_BASE_URL is set in the server's environment.", "remove ANTHROPIC_BASE_URL (and ANTHROPIC_AUTH_TOKEN) from /etc/belfer-lab/lab.env, then restart the lab server (systemctl restart belfer-lab) and run belfer-lab-setup check.");
          else if (p.mode === "anthropic") provider.set(p.keyPresent ? "pass" : "fail", "Claude through Anthropic's API (" + (p.baseHost || "api.anthropic.com") + ") · configured model " + (p.model || "—") + " · " + (p.keyPresent ? "a key is set" : "no key is set") + ".", p.keyPresent ? null : "on the server, run belfer-lab-setup set-api-key (it restarts the lab server by itself).");
          else provider.set("pass", "A " + p.mode + " model on the lab's own equipment · model " + (p.model || "—") + ".");
          // One model for every answer (A6): the refusal fallback, in which another model answers a call
          // the configured model declines, must be off on the server. A server from before the check
          // reports only what its provider does (nothing on the mock).
          var allowed = st.oneModel ? st.oneModel.fallbacks : (p.fallbacks === "default" ? "on" : (p.fallbacks === "off" ? "off" : null));
          if (allowed === "off") oneModel.set("pass", "Fallback: off. The refusal fallback is off on this server: every call is answered by the configured model" + (p.model && p.mode === "anthropic" ? " (" + p.model + ")" : "") + " or not at all. A call the model declines gets the in-world line (\"The assessment service is not responding\") and is logged; no other model answers.");
          else if (allowed === "on") oneModel.set("fail", "Fallback: on. The server allows the refusal fallback (AI_FALLBACKS is on): in a session that has it switched on, another model may answer a call the configured model declines, so the session is not answered by one model throughout.", "on the server, run belfer-lab-setup fallbacks off (it sets AI_FALLBACKS=off, restarts the lab server and runs the check), then run this page again.");
          else oneModel.set("warn", "This server does not say whether it allows the refusal fallback (it runs a release from before this check).", "install the current release (belfer-lab-setup update <release>), then run belfer-lab-setup fallbacks off.");
          // Data retention (A7): the basis the owner has recorded for sending session text to the provider.
          var basis = st.retention && st.retention.basis ? st.retention.basis : (st.zdrConfirmed ? "zdr" : "none");
          if (p.mode === "local") retention.set("pass", "Not needed: the model runs on the lab's own equipment and no participant text leaves it.");
          else if (basis === "zdr") retention.set("pass", "Recorded basis: zero data retention. The owner has recorded that the provider has confirmed zero data retention in writing for the project's organisation, and that the confirmation is in the ethics file (belfer-lab-setup retention zdr). The server cannot check this itself.");
          else if (basis === "standard") retention.set("pass", "Recorded basis: the provider's standard terms. The owner has recorded that the ethics approval and the consent wording say the provider's standard terms apply to what participants type (belfer-lab-setup retention standard). The server cannot check this itself.");
          else retention.set(p.mode === "mock" ? "warn" : "fail", "No basis is recorded for sending participants' text to the model provider. Do not run a condition C or lab-mode session with participants.", "on the server, run one of: belfer-lab-setup retention zdr (once the provider has confirmed zero data retention in writing and the confirmation is in the ethics file), or belfer-lab-setup retention standard (if the ethics approval and the consent wording say the provider's standard terms apply). Either asks for yes and restarts the lab server by itself (deploy/README.md, \"Going live with the model\").");
          retentionBanner.hidden = !(p.mode !== "local" && basis !== "zdr" && basis !== "standard");
          UI.clear(retentionBanner);
          if (!retentionBanner.hidden) retentionBanner.appendChild(el("p", null, el("strong", null, "No basis is recorded for sending participants' text to the model provider. Do not run a condition C or lab-mode session with participants until one is recorded (Data retention, below).")));
          var c = st.consent || {};
          consent.set(c.loaded ? "pass" : "fail", c.loaded ? "The approved consent wording is loaded." : "No approved consent wording is loaded: participants cannot record consent.", c.loaded ? null : "the approved wording is added to the release (lab-server/content/consent.json) and installed on the server with belfer-lab-setup update <release>.");
          var cp = st.contentProblems || { count: 0, errors: 0 };
          content.set(cp.errors ? "fail" : (cp.count ? "warn" : "pass"), cp.count ? cp.count + " problem" + (cp.count === 1 ? "" : "s") + " in the content files (" + cp.errors + " error" + (cp.errors === 1 ? "" : "s") + "; a file with an error is skipped)." : "Every content file loaded without a problem.", cp.count ? "see the banner on the Sessions page for the file and the place of each problem." : null);
          var mount = st.dataDir ? st.dataDir.separateMount : null;
          volume.set(mount === true ? "pass" : "warn", mount === true ? "The records are on a separate mount: the attached volume, encrypted at rest." : (mount === false ? "The records are on the server's own disk, not on an attached volume." : "The server could not tell whether the records are on a separate mount."), mount === true ? null : "for research data, attach a volume, then run belfer-lab-setup update <release> with the release the server runs (it moves the records onto the volume); belfer-lab-setup check reports where the records are.");
          var offset = st.serverTime ? Math.round((Date.parse(st.serverTime) - (t0 + t1) / 2) / 1000) : null;
          modelRecordRow(modelRecord, st);
          clock.set("pass", offset === null ? "The server did not report its time." : "This device's clock is " + (Math.abs(offset) <= 1 ? "in step with the server's" : Math.abs(offset) + " s " + (offset > 0 ? "behind" : "ahead of") + " the server's") + ". Every countdown runs from the server's clock, so nothing needs to be set.");
          return stepTimesRow(stepTimes);
        }, function (err) {
          server.set("fail", "GET /api/preflight failed: " + err.message, err.status === 404 ? "the server predates the pre-flight routes: install the current release (belfer-lab-setup update <release>)." : "check that the lab server is running: belfer-lab-setup check.");
          ["provider", "onemodel", "retention", "consent", "content", "volume", "clock", "modelrecord", "steptimes"].forEach(function (k) { rows[k].set("fail", "Not checked: the server did not answer."); });
        }).then(function () {
          chat.set("running", "Calling the model.");
          reasoning.set("running", "Waiting for the short answer first.");
          return api("POST", "/api/preflight/model").then(function (m) {
            var results = (m && m.results) || [];
            var configured = m && m.configuredModel;
            function describe(r) {
              return "served model " + (r.model || "—") + " · provider " + (r.provider || "—") + " · first text " + secondsText(r.ttft_ms) + " · total " + secondsText(r.total_ms) + " · stop " + (r.stop_reason || "—") + (r.usage ? " · tokens in " + (r.usage.input_tokens == null ? "—" : r.usage.input_tokens) + " out " + (r.usage.output_tokens == null ? "—" : r.usage.output_tokens) : "") + (r.speed ? " · speed " + r.speed : "") + ".";
            }
            function judge(target, r, kind) {
              if (!r) return target.set("fail", "No result: the provider is not available.", "fix the model provider above first.");
              if (!r.ok) return target.set("fail", "The call failed (" + (r.error && r.error.code) + (r.error && r.error.category ? ", category " + r.error.category : "") + "): " + ((r.error && r.error.message) || "") + " " + describe(r), r.error && r.error.code === "timeout" ? "the model is too slow from here: try again; if it persists, raise the time limits under Advanced or put sides on scripted only." : "check the key, the account's limits and the server's log (journalctl -u belfer-lab -n 50).");
              if (r.provider === "mock") return target.set("warn", "The mock answered: no model was called. " + describe(r), "set the Anthropic key (Model provider, above).");
              var other = configured && r.model && r.model !== configured;
              if (other || r.fallback_served) return target.set("warn", "A different model served this call than the one configured (" + configured + "): " + describe(r), "this check asks for no refusal fallback, so no other model should answer: compare AI_MODEL in /etc/belfer-lab/lab.env with the model id served, run belfer-lab-setup model-check on the server, and do not run a session with participants until it is explained.");
              // Release review fixes (LIVE-5): a toy prompt of a few dozen tokens: its time is a connectivity check only.
              if (kind === "chat" && r.ttft_ms != null && r.ttft_ms > FIRST_TEXT_TARGET_MS) return target.set("warn", "Slow even on this short connectivity check (a prompt of a few dozen tokens): " + describe(r), "run the check again; if it stays slow, consider effort low for answers (Advanced) or fast speed.");
              if (kind === "chat") return target.set("pass", "Connectivity check: " + describe(r) + " A real answer carries 5,000 to 7,000 tokens of materials: judge the three-second target on a condition C rehearsal's own answers (ai.csv ttft_ms).");
              if (kind === "reasoning" && r.total_ms != null && r.total_ms > 60000) return target.set("warn", "The reasoning took over a minute: " + describe(r), "the team waits that long for the reasoning; consider effort low for reasoning (Advanced).");
              target.set("pass", describe(r));
            }
            judge(chat, results.filter(function (r) { return r.kind === "chat"; })[0], "chat");
            judge(reasoning, results.filter(function (r) { return r.kind === "reasoning"; })[0], "reasoning");
          }, function (err) {
            chat.set("fail", "POST /api/preflight/model failed: " + err.message);
            reasoning.set("fail", "Not run.");
          });
        }).then(function () {
          stream.set("running", "Streaming a short answer.");
          var started = performance.now();
          var first = null, chunks = 0, last = null, text = "";
          return streamPost("/api/preflight/stream", {}, function (event) {
            if (event.reset) text = "";
            if (event.delta) { chunks++; text += String(event.delta); if (first === null) first = performance.now(); }
            if (event.done || event.error) last = event;
          }).then(function () {
            var total = Math.round(performance.now() - started);
            var browserFirst = first === null ? null : Math.round(first - started);
            if (!last || last.error) return stream.set("fail", "The stream ended without an answer" + (last && last.measurement && last.measurement.error ? ": " + last.measurement.error.message : "") + ".", "check the model provider above and the server's log.");
            var serverFirst = last.server_first_text_ms;
            var lag = browserFirst !== null && serverFirst != null ? browserFirst - serverFirst : null;
            var measured = "First text in this browser after " + secondsText(browserFirst) + " (the server had it after " + secondsText(serverFirst) + "); complete after " + secondsText(total) + " in " + chunks + " piece" + (chunks === 1 ? "" : "s") + "; served model " + ((last.measurement && last.measurement.model) || "—") + ".";
            if (lag !== null && lag > 2000) return stream.set("warn", measured + " The first words reached this browser " + secondsText(lag) + " after the server sent them: something between is holding the stream.", "check that deploy/Caddyfile is installed (compression off and immediate flushing for the stream routes): belfer-lab-setup update <release> installs it again.");
            if (browserFirst !== null && browserFirst > FIRST_TEXT_TARGET_MS) return stream.set("warn", measured + " Slower than the brief's three seconds.", "run it again; if it stays slow, see the model checks above.");
            stream.set(last.measurement && last.measurement.provider === "mock" ? "warn" : "pass", measured + (last.measurement && last.measurement.provider === "mock" ? " (The mock answered: no model was called.)" : ""));
          }, function (err) {
            stream.set("fail", "The stream could not be opened: " + err.message, err.code === "ai_unavailable" ? "fix the model provider above first." : "check the lab server and deploy/Caddyfile.");
          });
        }).then(finish, finish);
      }
      again.addEventListener("click", function () { run(); listModelRecords(records); });
      run();
      listModelRecords(records);
    });
  }

  // Console polish (D9): each open session whose step times add up to more than a turn lasts (the
  // session's Settings card says the same), one line per session. Read from each open session's page.
  function stepTimesRow(target) {
    return api("GET", "/api/sessions").then(function (r) {
      var open = ((r && r.sessions) || r || []).filter(function (x) { return x && x.status !== "closed"; });
      if (!open.length) return target.set("pass", "No open session.");
      return Promise.all(open.map(function (x) { return api("GET", "/api/sessions/" + encodeURIComponent(x.id)).then(function (full) { return full; }, function () { return null; }); })).then(function (all) {
        // Console polish review (R2): only turns still to open; a turn already played, or a session at the
        // survey or the debrief, can no longer be corrected and is left out.
        var lines = [], past = 0, checked = 0;
        all.forEach(function (full) {
          if (!full) return;
          var o = runViewUI().pendingStepOverruns(full);
          if (o === null) { past++; return; }
          checked++;
          if (o.length) lines.push((full.label || full.id) + " (" + full.id + "): " + o.map(function (x) { return "Turn " + x.turn + " lasts " + x.turnMinutes + " minutes, its step times add up to " + x.stepMinutes; }).join("; ") + ".");
        });
        var left = past ? " " + past + " open session" + (past === 1 ? " is" : "s are") + " past play (survey or debrief) and left out." : "";
        if (!lines.length) return target.set("pass", (checked ? "In each of the " + checked + " open session" + (checked === 1 ? "" : "s") + " still in play, every turn still to open lasts at least as long as its step times." : "No open session is still in play.") + left);
        target.set("warn", "Turns still to open: " + lines.join(" ") + left, "shorten that turn's step times or lengthen the turn in the session's Settings card (A turn's own step times), before the turn opens.");
      });
    }, function (err) { target.set("warn", "The open sessions could not be read: " + err.message); });
  }

  // The model record's row on the pre-flight page: the latest battery's date, commit and verdict. A
  // warning (never a failure: after the freeze a missed mark is recorded and the event runs flagged)
  // when there is none, when the latest full battery missed a mark, or ran on another commit.
  function modelRecordRow(target, st) {
    var m = st.modelRecords;
    if (!m) return target.set("warn", "This server does not list model records (it runs a release from before the battery).", "install the current release (belfer-lab-setup update <release>).");
    var full = m.latestFull, latest = m.latest;
    if (!latest) return target.set("warn", "No model record on this server yet. The full battery is run before the pilot and after any change to the model, the prompts or the Spring text.", "on the server, run belfer-lab-setup battery (it takes hours; belfer-lab-setup battery --quick checks it runs).");
    function said(r) { return r.date + ", commit " + r.commit + ", " + (r.mode === "full" ? "full battery" : r.mode === "quick" ? "quick battery" : "part of the battery") + " (" + r.runs_per_call + " run" + (r.runs_per_call === 1 ? "" : "s") + " per call), " + (r.verdict === "pass" ? "met every pass mark" : "missed a pass mark") + "."; }
    var missed = function (r) { return (r.marks || []).filter(function (x) { return !x.passed; }).map(function (x) { return x.label; }).join("; "); };
    if (!full) return target.set("warn", "Latest: " + said(latest) + " No full battery is recorded yet.", "on the server, run belfer-lab-setup battery.");
    if (full.verdict !== "pass") return target.set("warn", "Latest full battery: " + said(full) + " Missed: " + missed(full) + ".", "read the record (Model records, below) before the event; after the freeze the event runs flagged (docs/go-live.md).");
    if (st.commit && full.commit !== st.commit) return target.set("warn", "Latest full battery: " + said(full) + " This server now runs commit " + st.commit + ".", "after a change to the model, the prompts or the Spring text, run belfer-lab-setup battery again.");
    // Review fixes (R5): the record must be of the model this server now runs.
    var nowModel = st.provider && st.provider.model;
    if (!nowModel || full.configured_model !== nowModel) return target.set("warn", "Latest full battery: " + said(full) + " It measured " + (full.configured_model || "an unnamed model") + (full.provider ? " (" + full.provider + ")" : "") + ", but this server now runs " + (nowModel || "no named model") + ".", "run belfer-lab-setup battery on the model the sessions will use.");
    target.set("pass", "Latest full battery: " + said(full) + " Model: " + full.configured_model + ".");
  }

  function listModelRecords(holder) {
    var title = holder.querySelector(".card-title");
    UI.clear(holder);
    holder.appendChild(title);
    return api("GET", "/api/preflight/model-records").then(function (r) {
      var list = (r && r.records) || [];
      if (!list.length) { holder.appendChild(el("p", { class: "muted", id: "modelRecordsNone" }, "None yet. On the server: belfer-lab-setup battery.")); return; }
      list.forEach(function (rec) {
        var buttons = [];
        [["json", "Record (JSON)"], ["md", "Report (Markdown)"]].forEach(function (f) {
          if (!rec.files || !rec.files[f[0]]) return;
          var file = rec.name + "." + f[0];
          var b = el("button", { type: "button", class: "btn btn-small", "data-file": file }, f[1]);
          b.addEventListener("click", function () { download("/api/preflight/model-records/" + encodeURIComponent(file), file).catch(function (err) { b.parentNode.appendChild(el("span", { class: "notice is-error" }, err.message)); }); });
          buttons.push(b);
        });
        holder.appendChild(el("div", { class: "model-record", "data-record": rec.name, "data-verdict": rec.verdict || "" }, [
          // Console polish (D10): each entry names its provider; a battery the mock answered says so.
          el("p", null, [el("strong", null, rec.date + " · commit " + rec.commit + " · " + rec.mode), " · " + (rec.provider === "mock" ? "the mock answered (no model was called; not a record of a model)" : (rec.verdict === "pass" ? "met every pass mark" : "missed a pass mark")) + " · provider " + (rec.provider || "not recorded") + (rec.configured_model ? " · " + rec.configured_model : "")]),
          el("div", { class: "actions" }, buttons)
        ]));
      });
    }, function (err) { holder.appendChild(el("p", { class: "notice is-error" }, "The model records could not be listed: " + err.message)); });
  }

  // The address the console talks to (the lab server's public address when the client is hosted).
  function API_BASE_LABEL() { return API_BASE || location.origin; }

  // ---------------------------------------------------------------------------
  // 9. Observer view: the observed side's drafts (or both sides'), stage, timer, notes with quick tags
  // ---------------------------------------------------------------------------

  var QUICK_TAGS = ["AI cited", "nuclear raised", "dissent", "verification asked", "hotline", "assumption stated"];

  // One side's step and clocks (WP3b), for the observer's side cards: the five steps with the current
  // one marked and, when opts.clocks, "Suggested time for this step" (guidance: never amber or red)
  // beside the side's own turn clock (the server's clockState colours: amber, red; "Clock paused").
  // set(step, timerView, nowIso, inTurn) syncs it from a payload; the clocks count in place.
  function sideClockStrip(opts) {
    opts = opts || {};
    var steps = stepBar();
    var stepLeft = el("span", { class: "mono" });
    var stepLine = el("span", { class: "strip-step" }, ["Suggested time for this step ", stepLeft]);
    var turnLeft = el("span", { class: "mono" });
    var turnLine = el("span", { class: "strip-clock" }, ["Turn clock ", turnLeft]);
    var clockRow = el("p", { class: "strip-clocks" }, [stepLine, turnLine]);
    var node = el("div", { class: "side-strip" }, [steps.node, opts.clocks ? clockRow : null]);
    var stepClockC = countdown(), turnClockC = countdown();
    var state = { step: null, timer: null, inTurn: false };
    function render() {
      var t = state.timer || {};
      var showStep = state.inTurn && !!(state.step && state.step.stepSuggestedEndsAt) && !t.paused;
      stepLine.hidden = !showStep;
      if (showStep) { var l = stepClockC.left(); stepLeft.textContent = l === null ? "" : (l > 0 ? UI.mmss(l) : "passed"); }
      var running = state.inTurn && (t.running || t.paused || t.expired);
      turnLine.hidden = !running;
      if (running) {
        var left = turnClockC.left();
        var expired = !!t.expired || (!t.paused && left !== null && left <= 0);
        turnLeft.textContent = expired ? "Time is up" : (t.paused ? "Clock paused " + UI.mmss(left || 0) : UI.mmss(left || 0));
        turnLine.className = "strip-clock" + (expired ? " is-expired" : (t.paused ? " is-paused" : (t.clockState === "red" ? " is-red" : (t.clockState === "amber" ? " is-amber" : ""))));
      }
      clockRow.hidden = stepLine.hidden && turnLine.hidden;
    }
    onSecond(node, render);
    return {
      node: node,
      set: function (step, timerView, nowIso, inTurn) {
        state = { step: step || null, timer: timerView || null, inTurn: !!inTurn };
        steps.set(step || null);
        if (step && step.stepSuggestedEndsAt) stepClockC.sync(step.stepSuggestedEndsAt, nowIso);
        var t = timerView || {};
        if (t.running && t.endsAt) turnClockC.sync(t.endsAt, nowIso); else turnClockC.freeze(typeof t.remainingSeconds === "number" ? t.remainingSeconds : null);
        render();
      }
    };
  }

  // The name of the side an observed side plays against, from the observer payload's sides and the
  // background's capabilities table (an observer of one side receives no record of the other side).
  function observedOtherName(me, side) {
    var sides = me.sides || {};
    var others = Object.keys(sides).filter(function (k) { return k !== side; });
    if (others.length && sides[others[0]].name) return sides[others[0]].name;
    return "The other side";
  }

  function renderObserver() {
    var ctx = show("observer", function (root) {
      root.classList.add("is-wide");
      var cols = el("div", { class: "side-cols" });
      var notes = el("textarea", { id: "observerNotes", rows: "6" });
      var status = el("p", { class: "muted", role: "status" });
      var tagRow = el("div", { class: "actions", role: "group", "aria-label": "Quick tags" }, QUICK_TAGS.map(function (tag) {
        var b = el("button", { type: "button", class: "btn btn-tag" }, tag);
        b.addEventListener("click", function () {
          var stamp = new Date().toISOString().slice(11, 19);
          var insert = "[" + stamp + " " + tag + "] ";
          var start = notes.selectionStart || notes.value.length;
          notes.value = notes.value.slice(0, start) + insert + notes.value.slice(start);
          notes.focus();
          notes.selectionStart = notes.selectionEnd = start + insert.length;
          api("POST", "/api/me/event", { type: "observer_note", payload: { tags: [tag], text: "" } }).then(function (res) { status.textContent = "Tag recorded: " + tag + (res && res.stamp ? " (" + stampText(res.stamp) + ")" : ""); addSaved(res && res.stamp, "Tag: " + tag); }, function (err) { status.textContent = "Tag not recorded: " + err.message; });
        });
        return b;
      }));
      var save = el("button", { type: "button", class: "btn btn-primary" }, "Save note");
      save.addEventListener("click", function () {
        var text = notes.value.trim();
        if (!text) { status.textContent = "Write a note first."; return; }
        save.disabled = true;
        api("POST", "/api/me/event", { type: "observer_note", payload: { text: text } }).then(function (res) { status.textContent = "Note saved" + (res && res.stamp ? " (" + stampText(res.stamp) + ")" : "") + "."; addSaved(res && res.stamp, text); notes.value = ""; }, function (err) { status.textContent = "Not saved: " + err.message; }).then(function () { save.disabled = false; });
      });
      // WP5b (brief 10.3): each note and tag saved from this page, with the server's stamp (the turn,
      // the step of the side observed, the time), newest first. Kept on this page only, in memory:
      // a note is never sent back by the server and never reaches another code.
      var saved = el("ol", { class: "observer-saved", id: "observerSaved", "aria-label": "Notes saved from this page" });
      var savedCard = el("div", { class: "observer-saved-wrap" }, [el("h3", null, "Saved from this page"), saved]);
      savedCard.hidden = true;
      function stampText(st) {
        var bits = [];
        if (st.at_turn) bits.push("Turn " + st.at_turn);
        if (st.at_step) bits.push(stepLabel(st.at_step));
        if (!st.at_turn) bits.push("outside a turn");
        if (st.t) bits.push(team.clock(st.t));
        return bits.join(" · ");
      }
      function addSaved(st, text) {
        if (!st) return;
        savedCard.hidden = false;
        saved.insertBefore(el("li", { "data-turn": st.at_turn || "", "data-step": st.at_step || "" }, [el("span", { class: "badge observer-stamp" }, stampText(st)), " ", el("span", null, text.length > 140 ? text.slice(0, 140) + "…" : text)]), saved.firstChild);
      }
      root.appendChild(el("div", { class: "screen" }, [
        el("p", { class: "kicker" }, "Observer"),
        el("h1", null, "Live view"),
        cols,
        el("div", { class: "card" }, [el("h2", null, "Notes"), el("p", { class: "muted" }, "Notes are saved to the session for the research team. The groups and the other observers never see them. Notes and quick tags are stamped by the server with the turn, the step and the time."), tagRow, UI.field("Note", notes), el("div", { class: "actions" }, [save]), status, savedCard])
      ]));
      return { cols: cols, last: null };
    });
    // Observer payload: scope ("own_side" or "both") and sides[side] = { name, kind, draft,
    // assessments, submissions, actions, marks, ready } for each side the code may see: only the
    // side it sits with under "own_side" (the default), every side under "both".
    setPoll(function (signal) {
      return api("GET", "/api/me", undefined, { signal: signal }).then(function (me) {
        var s = shape.session(me);
        var sides = me.sides || {};
        var ownOnly = me.scope === "own_side";
        var observing = me.side && sides[me.side] ? "Observer · " + (sides[me.side].name || me.side) : "Observer";
        // WP3b: during a turn the top bar carries the observed side's clock and step clock (its own
        // deadline, as its team sees it); observing both sides, each side's card carries its own.
        var inTurn = isTurnStage(s.stage);
        var ownStep = ownOnly && me.side && sides[me.side] ? sides[me.side].step : null;
        setTopBar({ scenario: shape.scenario(me).shortTitle || shape.scenario(me).title, side: observing, turn: turnOfStage(s.stage), stage: s.stage, timer: inTurn ? s.timer : null, step: inTurn ? ownStep : null, now: shape.now(me) });
        // The cards are redrawn when what they show changes; the clocks in them count in place.
        Object.keys(ctx.clocks || {}).forEach(function (side) { if (sides[side]) ctx.clocks[side].set(sides[side].step, sides[side].timer, shape.now(me), inTurn); });
        // WP4b: what each observed side's team has received (its report-backs, messages and new
        // information), read only. Each side's panel lives across card redraws, so the disclosures
        // the observer opened stay open.
        ctx.follow = ctx.follow || {};
        // Review fixes (R10): each observed side's time notice lives across card redraws and is set at
        // every refresh (only while it is still true: participants.js timeNoticeLine).
        ctx.tlines = ctx.tlines || {};
        Object.keys(sides).forEach(function (side) {
          var v = sides[side] || {};
          if (!Array.isArray(v.timeNotices)) return;
          var line = ctx.tlines[side] || (ctx.tlines[side] = parts.timeNoticeLine(side));
          line.set({ session: s, timeNotices: v.timeNotices });
        });
        Object.keys(sides).forEach(function (side) {
          var v = sides[side] || {};
          if (!v.reportBacks && !v.channels) return;
          var panel = ctx.follow[side] || (ctx.follow[side] = team.followPanel());
          var ch = v.channels || {};
          // Release review fixes (R-16, R-07): with Control's notices to the side and its delivered verification results.
          panel.set({ reportBacks: v.reportBacks || {}, inbox: (ch.hotline && ch.hotline.inbox) || [], requests: ch.requests || [], notices: ch.notices || [], injects: v.injects || [], broadcasts: v.broadcasts || [], verifications: team.verificationsOf({ content: {} }, v.actions || {}), otherName: observedOtherName(me, side), timeNotices: v.timeNotices || [], turn: isTurnStage(s.stage) ? turnOfStage(s.stage) : null });
        });
        var json = JSON.stringify([Object.keys(sides).map(function (k) { var v = sides[k] || {}; return [k, v.name, v.kind, v.ready, v.draft, v.drafts, v.assessments, v.submissions, v.step && v.step.step, v.step && v.step.turn, v.ladder, v.dissents]; }), s.stage, me.scope, !!(me.content && me.content.levers)]);
        if (json === ctx.last) return;
        ctx.last = json;
        ctx.clocks = {};
        UI.clear(ctx.cols);
        // One side: one column, headed with the side observed.
        ctx.cols.className = ownOnly ? "observer-one" : "side-cols";
        var turn = turnOfStage(s.stage);
        if (ownOnly && !Object.keys(sides).length) {
          ctx.cols.appendChild(el("div", { class: "notice" }, "This observer code is not tied to a side, and this session shows observers their own side only, so there is nothing to show here. Ask the facilitator for the observer code of the group you are sitting with."));
          return;
        }
        Object.keys(sides).forEach(function (side) {
          var v = sides[side] || {};
          var heading = ownOnly ? "The side you observe: " + (v.name || side) : (v.name || side);
          var card = el("div", { class: "card" }, [el("h2", null, heading), el("p", { class: "faint" }, (v.kind === "simulated" ? "Simulated side" : (v.ready ? "Ready" : "")))]);
          // The side's step (and, observing both sides, its step clock and turn clock).
          if (v.kind !== "simulated") {
            var strip = sideClockStrip({ clocks: !ownOnly, label: v.name || side });
            strip.set(v.step, v.timer, shape.now(me), isTurnStage(s.stage));
            ctx.clocks[side] = strip;
            card.appendChild(strip.node);
            // Review fixes (R10): the side's time notice, under its step, where a note-taker sees it.
            if (ctx.tlines && ctx.tlines[side]) card.appendChild(ctx.tlines[side].node);
          }
          // The observer payload sends sides[side].draft (as the group payload's `draft`); the
          // facilitator's stored session names the same thing `drafts` (docs/decisions.md).
          var drafts = v.draft || v.drafts || {};
          var turns = turn ? [turn] : Object.keys(drafts).map(Number);
          if (!turns.length) card.appendChild(el("p", { class: "muted" }, "No draft yet."));
          turns.forEach(function (tn) {
            var draft = drafts[tn] || {};
            var sub = (v.submissions && v.submissions[tn]) || null;
            var a = (v.assessments && v.assessments[tn]) || {};
            card.appendChild(el("h3", null, "Turn " + tn + (sub ? " — submitted" : " — draft")));
            // Release review fixes (R-16): read with the decision form's wording and the side's own ladder,
            // as the team's own review reads it (the rung's label, goal, factors, main reason, "only if").
            var asTeam = { content: { levers: (me.content && me.content.levers) || null, ladder: v.ladder || null, ladderBeside: v.ladderBeside || null, ladderNames: v.ladderNames || null } };
            card.appendChild(recordView(asTeam, sub ? (sub.record || sub) : draft, { assessments: a, statement: statementShown(sub, draft.statement), tone: toneShown(sub, draft) }));
            var dis = (v.dissents && v.dissents[String(tn)]) || [];
            if (dis.length) card.appendChild(el("div", { class: "dissents", "data-side": side }, [el("p", { class: "small" }, dis.length + " dissent" + (dis.length === 1 ? "" : "s") + " recorded:"), UI.list(dis.map(function (d) { return d.text; }))]));
          });
          if (ctx.follow && ctx.follow[side]) card.appendChild(el("section", { class: "follow-card", "aria-label": "What " + (v.name || side) + " has received" }, [el("h3", null, "What " + (v.name || side) + " has received"), ctx.follow[side].node]));
          ctx.cols.appendChild(card);
        });
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 10. Boot and routing
  // ---------------------------------------------------------------------------

  // WP5b: the projector page of the debrief reveal (lab/projector.js).
  var projectorPage = window.LabProjector({
    el: el, UI: UI, show: show, setPoll: setPoll, setTopBar: setTopBar, apiBase: API_BASE, store: store,
    leverDefs: leverDefs, threeWay: THREE_WAY
  });

  // The TIN PROPHET lockup in the top bar goes back to the start for whoever is signed in: the
  // console's Sessions page for the facilitator, the phone's own screen for a phone, the projector
  // page for a projector, and the live screen (or the code box, signed out) for everyone else.
  var topHome = document.getElementById("topHome");
  function homeHash(parsed) {
    if (parsed.path === "projector" || parsed.params.projector) return "#projector";
    if (parsed.path === "p" || parsed.path.indexOf("p/") === 0) return "#p";
    if (auth.token() && auth.role() === "facilitator") return "#console";
    return "#";
  }
  // The sign-in the page was last drawn for (the pageshow handler below compares it).
  var routedToken = null;
  function route() {
    routedToken = auth.token();
    var parsed = parseHash(location.hash);
    if (topHome) topHome.setAttribute("href", homeHash(parsed));
    // WP5b: a projector link (#projector=<key>): the key goes into this tab's sessionStorage and out of
    // the address bar at once; "#projector" (a reload) reads it from there. Nothing else is signed in.
    if (parsed.params.projector) {
      var key = parsed.params.projector;
      history.replaceState(null, "", location.pathname + location.search + "#projector");
      return projectorPage.render(key);
    }
    if (parsed.path === "projector") return projectorPage.render(null);
    // A code in the fragment: gate with it, then remove it from the address bar before rendering.
    if (parsed.params.code) {
      var code = parsed.params.code;
      var after = parsed.path === "p" ? "p" : (parsed.path || "");
      var cleanHash = after ? "#" + after : "";
      history.replaceState(null, "", location.pathname + location.search + cleanHash);
      store.remove("closed");
      if (after === "p") {
        // Release 4 (B4): the same code scanned again on a phone that kept its sign-in comes back on it (its
        // own table number); any other code signs the phone out of the kept one first.
        // Final read (PH-A, PH-B): a signed-in tab that scans its own code again stays where it is, also when a tab
        // of another code has since become the one the browser keeps.
        if (!auth.token() || !auth.participant()) { if (phoneKeep.usable(code)) return renderPhoneReturn(code); }
        else if ((phoneKeep.read() && phoneKeep.check(code) === (phoneKeep.read() || {}).check && auth.token() === phoneKeep.read().token) || phoneKeep.check(code) === store.get("phoneCheck")) return renderParticipant(parseHash("#p"));
        auth.signOut();
        gateWith(code, "p").catch(function (err) { renderGate({ participant: true, message: gateErrorText(err) }); });
        return;
      }
      auth.signOut();
      gateWith(code, "").catch(function (err) { renderGate({ message: gateErrorText(err) }); });
      return;
    }
    // After the session closed (see unauthorised()), a reload keeps the closed screen rather than
    // showing an empty gate; a new QR link clears the marker above, and the screen offers the gate.
    if (!auth.token() && store.get("closed")) return renderClosed();
    if (parsed.path === "p") return renderParticipant(parsed);
    var role = auth.role();
    if (!auth.token() || !role) return renderGate();
    if (role === "facilitator") {
      if (parsed.path.indexOf("console") !== 0) { history.replaceState(null, "", location.pathname + location.search + "#console"); parsed = parseHash("#console"); }
      return renderConsole(parsed);
    }
    if (role === "observer") return renderObserver();
    if (role === "group") {
      if (auth.participant() && parsed.path !== "p") store.remove("participant");
      setPoll(pollGroup);
      return;
    }
    renderGate();
  }

  // Console simplification (16 December 2026): the Escalation Lab link in the top bar leaves the lab. From
  // the facilitator's console it signs Control out first (the server forgets the token, POST /api/signout,
  // and the tab forgets it), so Back lands on the code box and a console left open on a shared laptop asks
  // for the code again. A team terminal, a phone, an observer and the projector keep their sign-in: the
  // link simply leaves. A click that opens the link in a new tab or window signs nothing out.
  var elLink = document.querySelector(".topbar .el-link");
  if (elLink) elLink.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (!auth.token() || auth.role() !== "facilitator") return;
    var parsed = parseHash(location.hash);
    if (parsed.path === "projector" || parsed.params.projector) return;
    e.preventDefault();
    // Review fixes (R6): text typed in the console and not sent is lost on leaving; ask once first.
    var views = (current.ctx && current.ctx.views) || {};
    var edited = Object.keys(views).some(function (k) { var v = views[k]; return v && v.node && v.snapshot && document.body.contains(v.node) && viewEdited(v); });
    if (edited && !window.confirm("Leave and sign out? Text you have typed and not sent will be lost.")) return;
    var href = elLink.href;
    setPoll(null);
    var leave = function () {
      auth.signOut();
      // The lab's own address without the console's path: Back shows the code box.
      try { history.replaceState(null, "", location.pathname + location.search); } catch (err) { /* the address stays; the gate still shows */ }
      location.assign(href);
    };
    api("POST", "/api/signout", {}).then(leave, leave);
  });
  // A page restored from the browser's back-forward cache is drawn again only when the sign-in changed
  // while it was away (after the link above, nobody is signed in: the code box). Review fixes (R5): a team
  // terminal or a phone that kept its sign-in keeps its page as it was, with any text typed and not sent.
  window.addEventListener("pageshow", function (e) { if (e.persisted && auth.token() !== routedToken) { current.key = null; route(); } });

  window.addEventListener("hashchange", route);
  route();
})();
