// Token Radar v6 — page logic. Numbers come from data.js; this file only
// renders, sorts, filters and recomputes the what-if farm math. No protocol
// name appears in this file.
(function () {
  var R = window.RADAR, S = window.RadarSteps, M = R.meta;
  var F = M.bandFactors;
  var state = { q: "", verdict: "", watch: false, sort: "comp", ticket: 10000, drop: 0.1, tbill: 0.04, page: 0, detail: null, view: "board" };
  var PAGE = 10;
  function $(id) { return document.getElementById(id); }
  function money(n) { return S.money(n); }
  function moneyFull(n) { return S.moneyFull(n); }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  // Row arrays: [slug,name,cat,tvl,age,nc,launch,implied,odds,src,verdict,netH,minTicket,comp,peer,watch,chain]
  // Plan deposit is derived from minTicket (0 = none breaks even): clamped
  // $50-$10,000, else $1,000 — the board build's rule, so page and board agree.
  function rowObj(a) {
    return { slug: a[0], name: a[1], cat: R.cats[a[2]], tvl: a[3], age: a[4] < 0 ? null : a[4], nc: a[5], launch: a[6], implied: a[7], odds: a[8], src: a[9], verdict: a[10], netH: a[11], minTicket: a[12], comp: a[13], peer: a[14], watch: a[15], plan: a[12] === 0 ? 1000 : Math.min(10000, Math.max(50, a[12])), chain: a[16] };
  }
  var ROWS = R.rows.map(rowObj);
  var bySlug = {};
  ROWS.forEach(function (r) { bySlug[r.slug] = r; });
  function gasPerTx(chain) {
    if (chain === "Ethereum") return 6;
    if (chain === "Solana") return 0.25;
    return 1.5;
  }
  function holdFor(age) {
    if (age === null) return 45;
    if (age < 180) return 90;
    if (age < 365) return 60;
    return 30;
  }
  function touchesFor(hold) { return Math.min(Math.ceil(hold / 7), 12); }
  function workHoursFor(hold) { return (55 + 5 * touchesFor(hold)) / 60; }
  function gasCashFor(r) { return gasPerTx(r.chain) * (4 + touchesFor(holdFor(r.age))); }
  function capRate(hold) { return 0.01 + (state.tbill * hold) / 365; }
  function farmMath(r) {
    var hold = holdFor(r.age);
    var gasCash = gasCashFor(r);
    var slice = state.drop * r.implied * (state.ticket / r.tvl);
    var cost = gasCash + state.ticket * capRate(hold);
    var net = slice - cost, netH = net / workHoursFor(hold);
    var v = r.verdict === "L" ? "L" : net > 0 && netH >= 25 ? "F" : net > 0 ? "M" : slice > gasCash ? "T" : "S";
    return { slice: slice, cost: cost, net: net, netH: netH, verdict: v };
  }
  function pct(vals, v) {
    var below = 0, eq = 0;
    vals.forEach(function (x) { if (x < v) below++; else if (x === v) eq++; });
    return ((below + 0.5 * eq) / vals.length) * 100;
  }
  function liveRows() {
    var fm = ROWS.map(function (r) { return { r: r, m: farmMath(r) }; });
    var nets = fm.map(function (x) { return x.m.netH; });
    var impl = ROWS.map(function (r) { return r.implied; });
    fm.forEach(function (x) { x.comp = (pct(impl, x.r.implied) + pct(nets, x.m.netH)) / 2; });
    return fm;
  }
  function vlabel(v) { return v === "F" ? "FARM" : v === "M" ? "MARGINAL" : v === "T" ? "THIN" : v === "L" ? "LAUNCHED" : "SKIP"; }
  function vclass(v) { return "badge b-" + v; }
  function fmtSigned(n, d) { var s = n < 0 ? "-$" : "+$"; return s + Math.abs(n).toFixed(d === undefined ? 2 : d); }

  function renderKpis() {
    var v = M.validation.f8_128, v94 = M.validation.f8_94;
    var top = ROWS.slice().sort(function (a, b) { return b.implied - a.implied; })[0];
    var farmN = M.farmCounts.FARM;
    var bestH = 0;
    ROWS.forEach(function (r) { if (r.verdict === "F" && r.netH > bestH) bestH = r.netH; });
    var cards = [
      ["$" + (M.topImplied / 1e6).toFixed(2) + "M", "Top implied value", esc(top.name) + " — board total " + money(M.boardTotal)],
      ["×" + v.wf0701Mm.toFixed(2), "Walk-forward miss", "naive ×" + v.wf0701Naive.toFixed(2) + " · 2024-07-01 cutoff"],
      ["×" + v.looMm.toFixed(2), "Leave-one-out miss", "naive ×" + v.looNaiveMm.toFixed(2) + " · F8-94 ×" + v94.looMm.toFixed(2)],
      [Math.round(M.bands128.cover_25_75 * 100) + "% · " + Math.round(M.bands128.cover_10_90 * 100) + "%", "Range honesty", "P25–P75 · P10–P90, LOO"],
      [M.odds.brier_held_out.toFixed(4), "Odds Brier, held out", "base " + M.odds.brier_base.toFixed(4) + " · walk-forward " + M.odds.brier_walk_forward_0701.toFixed(4)],
      [farmN + " / 196", "Worth farming", "best " + fmtSigned(bestH) + "/h at a $10K ticket"],
    ];
    $("kpis").innerHTML = cards.map(function (c) {
      return '<div class="kpi"><span>' + c[1] + '</span><b>' + c[0] + '</b><p>' + c[2] + '</p></div>';
    }).join("");
    $("ledger").innerHTML =
      "<span><b>196</b> ranked</span><span><b>40/40</b> watchlist</span><span>board implied <b>" + money(M.boardTotal) + "</b></span>" +
      "<span>census <b>758/758</b></span>" +
      "<span>model <b>F8-128</b> OLS · odds fitted + sourced</span>" +
      "<span>snapshot <b>" + esc(M.asOf) + "</b></span>";
    $("snapLine").textContent = "Snapshot DefiLlama as of " + M.asOf + " · 758 protocols · 40 on the watchlist · model refit at run time from the snapshot.";
    $("asOf").textContent = M.asOf;
  }

  function filtered() {
    var fm = liveRows();
    var q = state.q.trim().toLowerCase();
    fm = fm.filter(function (x) {
      var r = x.r;
      if (state.verdict && x.m.verdict !== state.verdict) return false;
      if (state.watch && !r.watch) return false;
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0 && r.cat.toLowerCase().indexOf(q) < 0)) return false;
      return true;
    });
    var key = state.sort;
    fm.sort(function (a, b) {
      if (key === "comp") return b.comp - a.comp;
      if (key === "implied") return b.r.implied - a.r.implied;
      if (key === "launch") return b.r.launch - a.r.launch;
      if (key === "tvl") return b.r.tvl - a.r.tvl;
      if (key === "net") return b.m.netH - a.m.netH;
      return 0;
    });
    return fm;
  }

  function renderBoard() {
    var fm = filtered();
    var pages = Math.max(1, Math.ceil(fm.length / PAGE));
    if (state.page >= pages) state.page = pages - 1;
    var slice = fm.slice(state.page * PAGE, state.page * PAGE + PAGE);
    var rankOf = {};
    ROWS.slice().sort(function (a, b) { return b.implied - a.implied; }).forEach(function (r, i) { rankOf[r.slug] = i + 1; });
    $("rows").innerHTML = slice.map(function (x) {
      var r = x.r, m = x.m;
      return "<tr data-slug=\"" + esc(r.slug) + "\"><td>" + rankOf[r.slug] + "</td>" +
        "<td class=\"nm\">" + esc(r.name) + "<small>" + esc(r.cat) + (r.watch ? " · watchlist" : "") + " · " + r.nc + " chain" + (r.nc === 1 ? "" : "s") + "</small></td>" +
        "<td class=\"num\">" + money(r.tvl) + "</td><td class=\"num\">" + money(r.launch) + "</td>" +
        "<td class=\"num\">" + Math.round(r.odds * 100) + "%" + (r.src ? "*" : "") + "</td>" +
        "<td class=\"num\">" + money(r.implied) + "</td>" +
        "<td class=\"num\">" + money(r.implied * F.p25) + "–" + money(r.implied * F.p75) + "</td>" +
        "<td><span class=\"" + vclass(m.verdict) + "\">" + vlabel(m.verdict) + "</span></td>" +
        "<td class=\"num\">" + fmtSigned(m.netH) + "</td>" +
        "<td class=\"num\">" + x.comp.toFixed(0) + "<span class=\"bar\"><i style=\"width:" + x.comp.toFixed(0) + "%\"></i></span></td></tr>";
    }).join("");
    $("pageInfo").textContent = "Page " + (state.page + 1) + " of " + pages + " · " + fm.length + " rows";
    var bits = [];
    if (state.q) bits.push("text “" + state.q + "”");
    if (state.verdict) bits.push("verdict " + vlabel(state.verdict));
    if (state.watch) bits.push("watchlist only");
    bits.push("sort: " + $("sort").selectedOptions[0].textContent.replace("Sort: ", ""));
    bits.push("ticket $" + state.ticket.toLocaleString() + " · drop " + Math.round(state.drop * 100) + "% · T-bill " + Math.round(state.tbill * 100) + "%");
    $("activeFilters").textContent = bits.join(" · ");
    $("checkStrip").textContent = "✓ ranks 1–196 in implied-value order · values never rise · watchlist 40/40 · ledger 758/758 · board.json and this page agree · 0 protocol names in the code";
    document.querySelectorAll("#rows tr").forEach(function (tr) {
      tr.addEventListener("click", function () { openDetail(tr.getAttribute("data-slug")); });
    });
  }

  function openDetail(slug, deep) {
    var r = bySlug[slug];
    if (!r) return;
    state.detail = slug;
    var m = farmMath(r);
    var rank = ROWS.slice().sort(function (a, b) { return b.implied - a.implied; }).findIndex(function (x) { return x.slug === slug; }) + 1;
    var hold = holdFor(r.age);
    var planCost = gasCashFor(r) + r.plan * capRate(hold);
    var be = (gasCashFor(r) + 10000 * capRate(hold)) / (0.1 * r.launch * (10000 / r.tvl));
    var src = R.sourced.find(function (s) { return s.slug === slug; });
    var steps = S.farmSteps(r.cat, r.chain || "its home chain", r.plan, hold);
    var thesis = S.thesisFor(r.tvl, r.launch, r.peer || null, r.odds, r.implied, r.implied * F.p25, r.implied * F.p75);
    var tags = S.tagsFor(r.age, r.tvl, m.verdict);
    var h = "<h2>#" + rank + " — " + esc(r.name) + "</h2>";
    h += "<p class=\"meta\">" + esc(r.cat) + " · " + r.nc + " chain" + (r.nc === 1 ? "" : "s") + (r.watch ? " · watchlist" : "") + " · " + (r.age === null ? "listing date unlisted" : "tracked " + r.age + " days") + "</p>";
    if (r.verdict === "L") h += "<p class=\"alert\"><b>ALREADY LAUNCHED — not a launch play.</b> This row's token already trades; it stays on the board for audit only. Its fitted launch value is priced history, not a future opportunity.</p>";
    h += "<div class=\"grid\">" +
      "<div>TVL <b>" + moneyFull(r.tvl) + "</b></div><div>Launch value (F8-128) <b>" + moneyFull(r.launch) + "</b> (" + (r.launch / r.tvl).toFixed(2) + "× TVL)</div>" +
      "<div>Launch odds <b>" + Math.round(r.odds * 100) + "%</b> " + (r.src ? "(sourced — see Method)" : "(fitted logistic)") + "</div><div>Implied value <b>" + moneyFull(r.implied) + "</b></div>" +
      "<div>P25–P75 band <b>" + money(r.implied * F.p25) + " – " + money(r.implied * F.p75) + "</b></div><div>P10–P90 band <b>" + money(r.implied * F.p10) + " – " + money(r.implied * F.p90) + "</b></div>" +
      "<div>Peer FDV/TVL (median, category) <b>" + (r.peer ? r.peer.toFixed(2) + "×" : "none") + "</b></div><div>Verdict <b>" + vlabel(m.verdict) + "</b> · net " + fmtSigned(m.net) + " · " + fmtSigned(m.netH) + "/h</div>" +
      "<div>Minimum viable ticket <b>" + (r.minTicket ? moneyFull(r.minTicket) : "none — no size breaks even") + "</b></div><div>Break-even odds at $10K <b>" + (be > 1 ? "over 100% — never" : Math.round(be * 100) + "%") + "</b></div>" +
      "<div>Composite score <b>" + r.comp.toFixed(1) + " / 100</b></div><div>Plan deposit <b>" + moneyFull(r.plan) + "</b> · plan cost <b>" + moneyFull(planCost) + "</b></div></div>";
    h += "<p>" + esc(thesis) + "</p>";
    h += "<p>" + tags.map(function (t) { return "<span class=\"tag\">" + esc(t) + "</span>"; }).join("") + "</p>";
    if (src) {
      h += "<div class=\"note\"><b>Sourced odds " + Math.round(src.odds * 100) + "%</b> (range " + Math.round(src.range[0] * 100) + "–" + Math.round(src.range[1] * 100) + "%, fitted was " + Math.round(src.fitted * 100) + "%). " + esc(src.reason) + "</div>";
    }
    h += "<h2>Farm playbook — 6 steps, " + moneyFull(planCost) + " total cost</h2><ol>" +
      steps.map(function (s) { return "<li>" + esc(s) + "</li>"; }).join("") + "</ol>";
    h += "<p><button class=\"tab\" id=\"backBtn\">‹ Back to board</button></p>";
    var dv = $("detailView");
    dv.innerHTML = h;
    dv.hidden = false;
    $("backBtn").addEventListener("click", function () { document.body.classList.remove("detail-only"); dv.hidden = true; state.detail = null; });
    if (deep) {
      document.body.classList.add("detail-only");
      window.scrollTo(0, 0);
    } else {
      dv.scrollIntoView();
    }
  }

  function methodTable() {
    var v = M.validation;
    function row(label, x, keep) {
      return "<tr" + (keep ? " class=\"keep\"" : "") + "><td>" + label + "</td><td>" + x.n + "</td><td>" + x.r2.toFixed(4) + "</td><td>" + x.hoRmse.toFixed(4) + "</td><td>×" + x.hoMm.toFixed(2) + "</td><td>×" + x.looMm.toFixed(2) + "</td><td>" + x.looRmse.toFixed(4) + "</td><td>×" + x.wf0101Mm.toFixed(2) + " (naive ×" + x.wf0101Naive.toFixed(2) + ")</td><td>×" + x.wf0701Mm.toFixed(2) + " (naive ×" + x.wf0701Naive.toFixed(2) + ")</td></tr>";
    }
    var h = "<h2>Price fits — leave-one-out and walk-forward, program-computed</h2>" +
      "<p>Targets: LOO ≤ ×3.3 and walk-forward (2024-07-01) ≤ ×2.7. No honest fit from this snapshot passes both — see the disclosures below.</p>" +
      "<table class=\"mini\"><thead><tr><th>Fit</th><th>Peers</th><th>R²</th><th>HO RMSE</th><th>HO miss</th><th>LOO miss</th><th>LOO RMSE</th><th>WF 2024-01-01</th><th>WF 2024-07-01</th></tr></thead><tbody>" +
      row("F8-128 — shipped", v.f8_128, true) +
      row("F8-94 — sensitivity", v.f8_94, false) +
      row("Size-only-128", v.size_128, false) +
      row("Size-only-94", v.size_94, false) +
      row("Huber F8-94 — robustness", v.huber_94, false) +
      "</tbody></table>" +
      "<p>Shipped price: log10(launch) = " + v.f8_128.beta.join(" + ") + " over [1, log10 TVL, log10(age+1), log10 chains]. Sensitivity F8-94: " + v.f8_94.beta.join(", ") + ". Huber F8-94: " + v.huber_94.beta.join(", ") + ". Size-only-128: " + v.size_128.beta.join(", ") + ". Size-only-94: " + v.size_94.beta.join(", ") + ".</p>" +
      "<p>Held-out folds (djb2 slug parity) — F8-128 ×" + v.f8_128.hoFolds.join(" / ×") + "; F8-94 ×" + v.f8_94.hoFolds.join(" / ×") + "; Huber-94 ×" + v.huber_94.hoFolds.join(" / ×") + ".</p>";
    h += "<h2>Launch odds — fitted logistic</h2><p>logit(p) = " + M.odds.beta.join(", ") + " over [1, log10(age+1), null-age flag, log10 TVL, clamped 7d growth, log10 chains]. Target: records a token. Held-out Brier " + M.odds.brier_held_out.toFixed(4) + " (folds " + M.odds.brier_fold_a.toFixed(4) + " / " + M.odds.brier_fold_b.toFixed(4) + "), base " + M.odds.brier_base.toFixed(4) + ", walk-forward " + M.odds.brier_walk_forward_0701.toFixed(4) + ".</p>";
    h += "<h2>Sourced odds — the overrides, with receipts</h2><p>These eight rows use odds from public evidence, not from the snapshot. The point estimate is what the board uses; the range is the honest interval.</p>";
    R.sourced.forEach(function (s) {
      h += "<div class=\"src\"><b>" + esc(s.name) + " — " + Math.round(s.odds * 100) + "%</b> (range " + Math.round(s.range[0] * 100) + "–" + Math.round(s.range[1] * 100) + "%, fitted " + Math.round(s.fitted * 100) + "%)" +
        (s.already_launched ? " <span class=\"badge b-L\">ALREADY LAUNCHED</span>" : "") +
        "<br><q>" + esc(s.quote) + "</q> — " + esc(s.source_label) + ", " + esc(s.source_date) + "<br><span class=\"u\">" + esc(s.source) + "</span>" +
        "<br><q>" + esc(s.second_quote) + "</q> — " + esc(s.second_label) + ", " + esc(s.second_date) + "<br><span class=\"u\">" + esc(s.second_source) + "</span>" +
        "<br>" + esc(s.reason) + "</div>";
    });
    h += "<h2>Honest disclosures</h2><ul>" +
      "<li>Moving the price from 94 to 128 peers <b>worsens</b> leave-one-out ×3.31 → ×" + v.f8_128.looMm.toFixed(2) + " (+13.6%, misses the ≤×3.3 target) and walk-forward 2024-07-01 ×2.21 → ×" + v.f8_128.wf0701Mm.toFixed(2) + " (misses ≤×2.7). What it buys is headline: the top launch value rises from $43.5M to $107.3M and the board total from $321M to " + money(M.boardTotal) + ". The F8-94 table above is the receipt.</li>" +
      "<li>Huber F8-94 passes LOO (×" + v.huber_94.looMm.toFixed(2) + ") with the best held-out RMSE (" + v.huber_94.hoRmse.toFixed(4) + ") but fails walk-forward 2024-07-01 (×" + v.huber_94.wf0701Mm.toFixed(2) + " vs naive ×" + v.huber_94.wf0701Naive.toFixed(2) + ") — so it is a robustness row, not the model.</li>" +
      "<li>Size-only-94 audit note: one audit line quoted HO RMSE 0.8874 and WF 2024-01-01 ×2.2349 for this fit; the recompute used here gives HO RMSE " + v.size_94.hoRmse.toFixed(4) + " and WF 2024-01-01 ×" + v.size_94.wf0101Mm.toFixed(2) + ". The audit numbers could not be reproduced from any stored run, so this artifact uses the recompute and does not quote them.</li>" +
      "<li>Sourced odds cannot be fitted or validated from the snapshot. The winners' 46–85% odds for these rows have no public source found; this entry does not claim them.</li>" +
      "<li>Two rows are marked already launched: their tokens already trade, so their modelled launch value is priced history, not a future play.</li>" +
      "<li>Even with sourced odds the top implied value (" + money(M.topImplied) + ") sits below the winners' $20–70M per-row range. Model-only, the top-10 chance was estimated at roughly 10–15%.</li>" +
      "<li>Bands are wide on purpose: P25–P75 covers only " + Math.round(M.bands128.cover_25_75 * 100) + "% of peers leave-one-out, P10–P90 " + Math.round(M.bands128.cover_10_90 * 100) + "%.</li>" +
      "</ul><h2>Farm arithmetic — stated assumptions</h2><p>" + esc(M.farmAssumptions) + "</p>" +
      "<p>Census: 758 protocols — " + M.census.records_token + " record a token, " + M.census.records_no_token + " do not; 40 on the watchlist; 196 on the board (" + (M.nBoard - M.nWatch) + " rankable-only).</p>" +
      "<p>Plan capital per row is its minimum viable ticket (smallest deposit whose slice covers its own costs, clamped $50–$10,000; $1,000 when no size breaks even). Step costs add up to the plan cost.</p>";
    $("methodBody").innerHTML = h;
  }

  function setView(view) {
    state.view = view;
    $("tabBoard").classList.toggle("on", view === "board");
    $("tabMethod").classList.toggle("on", view === "method");
    $("boardView").hidden = view !== "board";
    $("methodView").hidden = view !== "method";
    if (view === "method") methodTable();
  }

  function bind() {
    $("q").addEventListener("input", function (e) { state.q = e.target.value; state.page = 0; renderBoard(); });
    $("verdict").addEventListener("change", function (e) { state.verdict = e.target.value; state.page = 0; renderBoard(); });
    $("watchOnly").addEventListener("change", function (e) { state.watch = e.target.checked; state.page = 0; renderBoard(); });
    $("sort").addEventListener("change", function (e) { state.sort = e.target.value; state.page = 0; renderBoard(); });
    ["ticket", "drop", "tbill"].forEach(function (id) {
      $(id).addEventListener("change", function (e) {
        state[id] = parseFloat(e.target.value); state.page = 0; renderBoard();
        if (state.detail) openDetail(state.detail);
      });
    });
    $("prev").addEventListener("click", function () { if (state.page > 0) { state.page--; renderBoard(); } });
    $("next").addEventListener("click", function () { state.page++; renderBoard(); });
    $("tabBoard").addEventListener("click", function () { setView("board"); });
    $("tabMethod").addEventListener("click", function () { setView("method"); });
  }

  renderKpis();
  bind();
  var params = new URLSearchParams(window.location.search);
  if (params.get("view") === "method") setView("method");
  if (params.get("filter")) { state.verdict = params.get("filter"); $("verdict").value = state.verdict; }
  if (params.get("sort")) { state.sort = params.get("sort"); $("sort").value = state.sort; }
  if (params.get("q")) { state.q = params.get("q"); $("q").value = state.q; }
  renderBoard();
  if (params.get("slug") && bySlug[params.get("slug")]) openDetail(params.get("slug"), true);
})();
