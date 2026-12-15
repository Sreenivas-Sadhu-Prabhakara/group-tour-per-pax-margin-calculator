/* Group-tour per-pax margin calculator — DOM layer. All arithmetic lives in pricing.js;
   this file only reads fields into BigInts, renders the quote and the per-pax curve.
   A blank field reads as null ("not entered"), never 0, so a missing cost can never
   masquerade as a free one. */
(function (G) {
  "use strict";

  var cur = "INR";
  var mode = "markup";     // markup on cost | margin on price
  var policy = "lone";     // who pays the single supplement

  function byId(id) { return document.getElementById(id); }
  function money(m) { return G.formatMoney(m, cur); }

  /* ---------- reading fields: text -> scaled BigInt, never a float ---------- */

  // "1234.5" with dp=2 -> 123450n. Blank or unreadable -> null ("not entered").
  function scaled(raw, dp) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim();
    if (s === "") return null;
    var m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(s);
    if (!m || (m[2] === "" && (m[3] === undefined || m[3] === ""))) return null;
    var frac = (m[3] || "").slice(0, dp);
    while (frac.length < dp) frac += "0";
    var v = BigInt((m[2] || "0") + frac);
    return m[1] === "-" ? -v : v;
  }

  // Whole counts only: "12.5" in a passenger field is not 12, it is unreadable.
  function intOf(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw).trim();
    if (s === "" || !/^-?\d+$/.test(s)) return null;
    return Number(s);
  }

  function fldMoney(id) { return scaled(byId(id).value, 2); }
  function fldInt(id) { return intOf(byId(id).value); }

  /* ---------- cost line rows ---------- */

  var tpl = byId("row-tpl");
  var linesBody = byId("lines");

  function syncCap(tr) {
    var cap = tr.querySelector(".f-cap");
    var stepped = tr.querySelector(".f-kind").value === "step";
    cap.disabled = !stepped;
    cap.placeholder = stepped ? "pax" : "—";
    if (!stepped) cap.value = "";
  }

  function addRow(seed) {
    var tr = tpl.content.firstElementChild.cloneNode(true);
    if (seed) {
      tr.querySelector(".f-label").value = seed.label || "";
      tr.querySelector(".f-kind").value = seed.kind || "perPax";
      if (seed.amount !== undefined && seed.amount !== null) tr.querySelector(".f-amt").value = String(seed.amount);
      if (seed.capacity !== undefined && seed.capacity !== null) tr.querySelector(".f-cap").value = String(seed.capacity);
    }
    tr.querySelector(".f-kind").addEventListener("change", function () { syncCap(tr); render(); });
    tr.querySelector(".f-del").addEventListener("click", function () {
      tr.parentNode.removeChild(tr);
      if (!linesBody.querySelector("tr")) addRow({ kind: "perPax" });
      render();
    });
    var fields = tr.querySelectorAll("input");
    for (var i = 0; i < fields.length; i++) fields[i].addEventListener("input", render);
    linesBody.appendChild(tr);
    syncCap(tr);
    return tr;
  }

  function readLines() {
    var out = [], rows = linesBody.querySelectorAll("tr");
    for (var i = 0; i < rows.length; i++) {
      var tr = rows[i];
      out.push({
        label: tr.querySelector(".f-label").value,
        kind: tr.querySelector(".f-kind").value,
        amountMinor: scaled(tr.querySelector(".f-amt").value, 2),
        capacity: intOf(tr.querySelector(".f-cap").value)
      });
    }
    return out;
  }

  function readInput() {
    return {
      lines: readLines(),
      rooms: {
        nights: fldInt("nights"),
        twinRateMinor: fldMoney("twin"),
        singleRateMinor: fldMoney("single"),
        tripleRateMinor: fldMoney("triple"),
        allowTriple: byId("allow-triple").checked
      },
      marginPct: scaled(byId("margin").value, 2),
      marginMode: mode,
      supplementPolicy: policy,
      targetPriceMinor: fldMoney("target")
    };
  }

  /* ---------- rendering ---------- */

  function cell(text, cls, span) {
    var td = document.createElement("td");
    td.textContent = text;
    if (cls) td.className = cls;
    if (span) td.colSpan = span;
    return td;
  }

  function bdRow(label, derivation, value, cls) {
    var tr = document.createElement("tr");
    if (cls) tr.className = cls;
    var td = document.createElement("td");
    td.appendChild(document.createTextNode(label));
    if (derivation) {
      var s = document.createElement("span");
      s.className = "der";
      s.textContent = derivation;
      td.appendChild(s);
    }
    tr.appendChild(td);
    tr.appendChild(cell(value, "num"));
    return tr;
  }

  function headRow(text) {
    var tr = document.createElement("tr");
    tr.className = "head";
    tr.appendChild(cell(text, null, 2));
    return tr;
  }

  function lineDerivation(l) {
    if (l.kind === "perPax") return money(l.rateMinor) + " × " + l.units + " pax";
    if (l.kind === "fixed") return money(l.rateMinor) + " once, whatever the group size";
    return money(l.rateMinor) + " × " + l.units + " unit" + (l.units === 1 ? "" : "s") +
      " (one covers up to " + l.capacity + " pax)";
  }

  function modeWords(pct) {
    return mode === "margin"
      ? G.fmtPct(pct) + " margin on price (cost ÷ (1 − m))"
      : G.fmtPct(pct) + " markup on cost (cost × (1 + m))";
  }

  function renderQuote(q, pax) {
    var prob = byId("prob"), box = byId("price-box"), wrap = byId("bd-wrap");
    var list = byId("prob-list");
    list.textContent = "";

    if (!q.priced) {
      // trap 11: a quote that cannot be made shows no number at all, loudly.
      byId("prob-title").textContent = q.problems.length === 1 && /No costs entered/.test(q.problems[0])
        ? "Nothing to price yet" : "This group cannot be priced yet";
      for (var i = 0; i < q.problems.length; i++) {
        var li = document.createElement("li");
        li.textContent = q.problems[i];
        list.appendChild(li);
      }
      prob.hidden = false;
      box.hidden = true;
      wrap.hidden = true;
      byId("price-main").textContent = "\u2014";
      byId("price-sub").textContent = "\u2014";   // never leave a stale number behind
      byId("bd").textContent = "";
      return;
    }
    prob.hidden = true;
    box.hidden = false;
    wrap.hidden = false;

    var twoPrices = q.lonePriceMinor !== q.sharePriceMinor;
    byId("price-k").textContent = twoPrices ? "Price per passenger (sharing a twin)" : "Price per passenger";
    byId("price-main").textContent = money(q.sharePriceMinor);
    byId("price-sub").textContent = "Group of " + pax + " · you collect " + money(q.collectedMinor) +
      " on a cost of " + money(q.groupCostMinor) +
      (twoPrices ? " · the lone traveller pays " + money(q.lonePriceMinor) : "");

    var bd = byId("bd");
    bd.textContent = "";
    bd.appendChild(headRow("Cost for " + pax + " passenger" + (pax === 1 ? "" : "s")));
    for (var j = 0; j < q.lines.length; j++) {
      var l = q.lines[j];
      bd.appendChild(bdRow(l.label, lineDerivation(l), money(l.amountMinor)));
    }
    if (q.rooms && q.rooms.used) {
      bd.appendChild(bdRow("Accommodation", q.rooms.plan, money(q.roomCostMinor)));
    }
    bd.appendChild(bdRow("Group cost", null, money(q.groupCostMinor), "total"));
    bd.appendChild(bdRow("Margin", modeWords(marginPctShown()), money(q.marginAmountMinor), "sub"));
    bd.appendChild(bdRow("Group price", null, money(q.groupPriceMinor), "total"));

    bd.appendChild(headRow("Split across the group"));
    bd.appendChild(bdRow(twoPrices ? "Each sharing passenger" : "Every passenger",
      twoPrices ? "equal share of the quote without the single supplement" : "group price ÷ " + pax + ", rounded up",
      money(q.sharePriceMinor)));
    if (q.rooms && q.rooms.singles === 1) {
      bd.appendChild(bdRow("Single supplement",
        "single room " + money(q.rooms.singleStayMinor) + " − half a twin " + money(q.rooms.twinShareMinor) +
        " = " + money(q.supplementCostMinor) + " cost · charged to the " + q.supplementOn,
        money(q.supplementPriceMinor), "sub"));
    }
    if (twoPrices) {
      bd.appendChild(bdRow("The lone traveller pays", "share + supplement", money(q.lonePriceMinor)));
    }
    bd.appendChild(bdRow("Collected", "sum of the " + pax + " quoted price" + (pax === 1 ? "" : "s"),
      money(q.collectedMinor), "total"));
    bd.appendChild(bdRow("Rounding surplus", "every division rounds up, so you collect this much over the group price",
      money(q.roundingSurplusMinor), "sub"));
    bd.appendChild(bdRow("Margin achieved on price", "(collected − cost) ÷ collected",
      G.fmtPct(q.achievedMarginOnPricePct), "sub"));

    if (q.target) {
      bd.appendChild(headRow("Against your target price"));
      bd.appendChild(bdRow("Target " + money(q.target.perPaxMinor) + " × " + pax,
        q.target.coversCost ? "covers the cost of this group" : "does NOT cover the cost of this group",
        money(q.target.groupMinor)));
      bd.appendChild(bdRow(q.target.coversCost ? "Profit at that price" : "Loss at that price",
        "margin on price " + G.fmtPct(q.target.marginOnPricePct),
        money(q.target.profitMinor), "total"));
    }
  }

  function marginPctShown() {
    var p = scaled(byId("margin").value, 2);
    return p === null ? 0n : p;
  }

  function renderCurve(input, rows) {
    var body = byId("cv");
    body.textContent = "";
    var hasTarget = input.targetPriceMinor !== null;

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var tr = document.createElement("tr");
      if (!r.priced) {
        tr.className = "unpriced";
        tr.appendChild(cell(String(r.pax), "num"));
        tr.appendChild(cell(r.problems.length ? r.problems[0] : "cannot be priced", "rooms", 7));
        body.appendChild(tr);
        continue;
      }
      if (r.worse) tr.className = "worse";
      tr.appendChild(cell(String(r.pax), "num"));
      tr.appendChild(cell(r.roomPlan === "no accommodation" ? "\u2014" : r.roomPlan, "rooms"));
      tr.appendChild(cell(money(r.groupCostMinor), "num"));
      tr.appendChild(cell(money(r.perPaxCostMinor), "num"));
      tr.appendChild(cell(r.lonePriceMinor !== r.perPaxPriceMinor
        ? money(r.perPaxPriceMinor) + " · single " + money(r.lonePriceMinor)
        : money(r.perPaxPriceMinor), "num pp"));
      tr.appendChild(cell(r.deltaMinor === null ? "—" : (r.deltaMinor > 0n ? "+" : "") + money(r.deltaMinor), "num d"));
      var t = cell(hasTarget ? (r.coversTarget ? "covers" : "short " + money(-r.targetProfitMinor)) : "—", "num");
      if (hasTarget) t.className = "num " + (r.coversTarget ? "yes" : "no");
      tr.appendChild(t);
      tr.appendChild(cell(r.steps.length ? "+ " + r.steps.join(", ") : (r.worse ? "a step was crossed" : ""), "why"));
      body.appendChild(tr);
    }

    var flag = byId("worse-flag");
    flag.className = "flag";
    var anyPriced = rows.some(function (r) { return r.priced; });
    if (!anyPriced) {
      flag.textContent = "Enter your costs above and the per-passenger price at every group size appears here.";
      return;
    }
    var worse = G.worseSizes(rows);
    flag.textContent = "";
    var b = document.createElement("b");
    if (worse.length) {
      flag.className = "flag warn";
      b.textContent = "Adding one passenger RAISES the price per head at: " + worse.join(", ") + ".";
      flag.appendChild(b);
      flag.appendChild(document.createTextNode(
        " At those sizes a stepped cost buys another whole unit — another vehicle, another guide, another room — " +
        "and the extra passenger does not pay for it. Selling one seat short of a step is often worth more than selling one seat past it."));
    } else {
      flag.className = "flag ok";
      b.textContent = "No size up to " + rows[rows.length - 1].pax + " gets worse as the group grows.";
      flag.appendChild(b);
      flag.appendChild(document.createTextNode(
        " Either no cost steps within this range, or every step lands outside it. Widen “Show sizes up to” to check further."));
    }
    var unpriced = rows.filter(function (r) { return !r.priced; }).length;
    if (unpriced) {
      var u = document.createElement("div");
      u.className = "be";
      u.textContent = unpriced + " group size" + (unpriced === 1 ? "" : "s") +
        " in this range could not be priced at all \u2014 see the rows marked in red. " +
        "They are excluded from the comparison above.";
      flag.appendChild(u);
    }
    if (input.targetPriceMinor !== null) {
      var be = G.breakEven(rows);
      var p = document.createElement("div");
      p.className = "be";
      if (be.pax === null) {
        p.textContent = "No group size up to " + rows[rows.length - 1].pax + " covers its cost at " +
          money(input.targetPriceMinor) + " per passenger.";
      } else if (be.holdsAbove) {
        p.textContent = "Break-even at " + money(input.targetPriceMinor) + " per passenger: " + be.pax +
          " passengers, and it holds at every larger size this curve could price.";
      } else {
        p.textContent = "Break-even at " + money(input.targetPriceMinor) + " per passenger is first reached at " +
          be.pax + " passengers — but it breaks again at " + be.breaksAt.join(", ") +
          ". Break-even here is not one number.";
      }
      flag.appendChild(p);
    }
  }

  function render() {
    var input = readInput();
    var pax = fldInt("pax");
    renderQuote(G.quoteAt(input, pax), pax);
    renderCurve(input, G.curve(input, fldInt("maxpax") || 20));
  }

  /* ---------- controls ---------- */

  function segment(attr, apply) {
    var btns = document.querySelectorAll("[" + attr + "]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", (function (node) {
        return function () {
          var val = node.getAttribute(attr);
          for (var j = 0; j < btns.length; j++) {
            btns[j].setAttribute("aria-pressed", btns[j] === node ? "true" : "false");
          }
          apply(val);
          render();
        };
      })(btns[i]));
    }
  }

  segment("data-cur", function (v) {
    cur = v === "PHP" ? "PHP" : "INR";
    var syms = document.querySelectorAll(".cursym");
    for (var i = 0; i < syms.length; i++) syms[i].textContent = cur === "PHP" ? "₱" : "₹";
  });
  segment("data-sup", function (v) { policy = v === "spread" ? "spread" : "lone"; });
  segment("data-mode", function (v) {
    mode = v === "margin" ? "margin" : "markup";
    byId("mode-note").textContent = mode === "margin"
      ? "price = cost ÷ (1 − margin) — the percentage stays inside the price you charge"
      : "price = cost × (1 + markup) — the percentage is added on top of what you paid";
  });

  var simple = ["pax", "maxpax", "nights", "twin", "single", "triple", "margin", "target"];
  for (var s = 0; s < simple.length; s++) byId(simple[s]).addEventListener("input", render);
  byId("allow-triple").addEventListener("change", render);
  byId("add-line").addEventListener("click", function () { addRow({ kind: "perPax" }); render(); });
  byId("print").addEventListener("click", function () { window.print(); });

  // Labels and behaviours are a starting point; no amounts, so the tool opens unpriced.
  var SEED = [
    { label: "Coach / vehicle", kind: "step" },
    { label: "Guide", kind: "step" },
    { label: "Permits", kind: "fixed" },
    { label: "Meals", kind: "perPax" },
    { label: "Entry tickets", kind: "perPax" }
  ];

  function fill(seeds, rooms, vals) {
    linesBody.textContent = "";
    for (var i = 0; i < seeds.length; i++) addRow(seeds[i]);
    byId("nights").value = rooms.nights === undefined ? "" : rooms.nights;
    byId("twin").value = rooms.twin === undefined ? "" : rooms.twin;
    byId("single").value = rooms.single === undefined ? "" : rooms.single;
    byId("triple").value = rooms.triple === undefined ? "" : rooms.triple;
    byId("allow-triple").checked = !!rooms.allowTriple;
    byId("pax").value = vals.pax;
    byId("maxpax").value = vals.maxpax;
    byId("margin").value = vals.margin;
    byId("target").value = vals.target === undefined ? "" : vals.target;
    render();
  }

  byId("reset").addEventListener("click", function () {
    fill(SEED, {}, { pax: 12, maxpax: 24, margin: 20 });
  });

  // A worked example: a 3-night group tour where a 16-seat coach and a 12-pax guide
  // both step inside the range, so the curve shows two sizes that get worse.
  byId("example").addEventListener("click", function () {
    fill([
      { label: "Coach / vehicle", kind: "step", capacity: 16, amount: 12000 },
      { label: "Guide", kind: "step", capacity: 12, amount: 3000 },
      { label: "Permits", kind: "fixed", amount: 2000 },
      { label: "Meals", kind: "perPax", amount: 900 },
      { label: "Entry tickets", kind: "perPax", amount: 350 }
    ], { nights: 3, twin: 3200, single: 2400, triple: 4200 },
      { pax: 7, maxpax: 24, margin: 20, target: 9000 });
  });

  for (var k = 0; k < SEED.length; k++) addRow(SEED[k]);
  render();
})(window.GroupTour);
