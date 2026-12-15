/* Group-tour per-pax margin calculator — pricing engine. Pure: no DOM, no network.

   WHY THIS IS NOT A FIXED ÷ HEADCOUNT SUM
   A tour's "fixed" costs are mostly STEPPED, not fixed. One coach seats 16; the 17th
   passenger forces a second coach and the cost jumps. One guide covers 12 pax; permits
   come in blocks. A smooth fixed ÷ headcount curve is wrong exactly at the sizes where
   operators lose money, so a stepped cost is a first-class input here:
     perPax  = rate x pax                     (meals, entries, insurance)
     fixed   = rate, once, whatever the size  (a flat coordination fee)
     step    = rate x ceil(pax / capacity)    (vehicle, guide, permit block)
   perPax is step with capacity 1 and fixed is step with no capacity, but operators
   think in the three names, so the three names are kept.

   SCALES — every money and percent value is a BigInt, never a binary float:
     ...Minor  integer paise / centavos       (₹1.50 = 150n)
     ...Pct    percent x 100                  (25.00% = 2500n)
     pax, nights, capacity: plain integer Numbers (counts), converted to BigInt here.
   A blank field is null ("not entered"), never 0. A missing figure yields a problem,
   never a default: nothing is priced while any problem stands.

   ROUNDING — stated here, in the UI and in the README, and tested:
     every money division rounds UP (ceilDiv), so the operator never under-recovers
     cost or margin. Per-pax prices therefore collect a little MORE than the group
     price: that residue is reported as roundingSurplusMinor, never hidden, and
     sum(per-pax prices) === collectedMinor === groupPriceMinor + surplus, exactly.

   Works as a browser global (window.GroupTour) and a CommonJS module. */
(function (root) {
  "use strict";

  var PCT = 100n;                  // percent scale: 1% = 100n
  var HUNDRED_PCT = 100n * PCT;    // 100.00%
  var MAX_PAX = 500;               // guards an absurd group size / runaway curve

  /* ---------------- integer arithmetic ---------------- */

  // Ceiling division. b <= 0 yields 0n rather than Infinity or a throw.
  // BigInt division truncates toward zero, so a negative quotient is already its ceiling.
  function ceilDiv(a, b) {
    if (b <= 0n) return 0n;
    var q = a / b;
    return (a % b > 0n) ? q + 1n : q;
  }

  function isCount(n) {
    return typeof n === "number" && isFinite(n) && Math.floor(n) === n;
  }

  /* ---------------- cost lines ---------------- */

  var KINDS = { perPax: true, fixed: true, step: true };
  var KIND_LABEL = { perPax: "per passenger", fixed: "fixed for the group", step: "stepped by capacity" };

  // How many units of a line a group of `pax` needs. null = cannot be known yet.
  function lineUnits(line, pax) {
    if (!isCount(pax) || pax < 1) return null;
    if (line.kind === "perPax") return BigInt(pax);
    if (line.kind === "fixed") return 1n;
    if (line.kind === "step") {
      if (!isCount(line.capacity) || line.capacity < 1) return null;
      return ceilDiv(BigInt(pax), BigInt(line.capacity));
    }
    return null;
  }

  // Price out every entered line for one group size.
  // A blank amount is skipped (not entered). A broken line becomes a problem and is
  // NOT silently costed at zero — an under-stated cost is the dangerous failure here.
  function costLines(lines, pax) {
    var rows = [], problems = [], total = 0n, entered = 0;
    var list = lines || [];
    for (var i = 0; i < list.length; i++) {
      var line = list[i] || {};
      var label = (line.label && String(line.label).trim()) || "Cost line " + (i + 1);
      if (line.amountMinor === null || line.amountMinor === undefined) continue; // blank
      entered++;
      if (line.amountMinor < 0n) {
        problems.push(label + ": amount cannot be negative.");
        continue;
      }
      if (!KINDS[line.kind]) {
        // trap 12: an <option> without an explicit value submits its label text.
        problems.push(label + ': unknown cost type "' + String(line.kind) + '".');
        continue;
      }
      var units = lineUnits(line, pax);
      if (units === null) {
        problems.push(line.kind === "step"
          ? label + ": stepped cost needs how many passengers one unit covers."
          : label + ": group size is not set.");
        continue;
      }
      var amount = line.amountMinor * units;
      rows.push({
        label: label, kind: line.kind, kindLabel: KIND_LABEL[line.kind],
        rateMinor: line.amountMinor, capacity: line.kind === "step" ? line.capacity : null,
        units: Number(units), amountMinor: amount
      });
      total += amount;
    }
    return { rows: rows, totalMinor: total, enteredCount: entered, problems: problems };
  }

  /* ---------------- accommodation: twin-share does not divide evenly ----------------

     7 pax is 3 twins plus 1 single. That single room costs more per head than half a
     twin, and the difference (the single supplement) has to land somewhere EXPLICIT:
     on the lone traveller, or spread across the whole group. It is a stated choice,
     never an accident of integer division. A triple can absorb the odd passenger
     instead, but only when the operator says so and gives a triple rate. */

  function roomPlan(r) {
    var problems = [];
    var pax = r.pax, nights = r.nights;
    var twin = r.twinRateMinor, single = r.singleRateMinor, triple = r.tripleRateMinor;
    var anyRate = twin !== null && twin !== undefined;
    if (!anyRate) anyRate = (single !== null && single !== undefined) || (triple !== null && triple !== undefined);

    var empty = {
      used: false, nights: 0, twins: 0, singles: 0, triples: 0, totalMinor: 0n,
      twinStayMinor: 0n, singleStayMinor: 0n, tripleStayMinor: 0n,
      twinShareMinor: 0n, supplementMinor: 0n, plan: "no accommodation", problems: problems
    };
    if (!anyRate && (nights === null || nights === undefined)) return empty;

    if (nights === null || nights === undefined || !isCount(nights) || nights < 1) {
      problems.push("Accommodation: number of nights is not set.");
      empty.problems = problems;
      return empty;
    }
    if (twin === null || twin === undefined) {
      problems.push("Accommodation: twin-share room rate is not set — it is the base this tool shares out.");
      empty.problems = problems;
      return empty;
    }
    if (twin < 0n || (single !== null && single !== undefined && single < 0n) ||
        (triple !== null && triple !== undefined && triple < 0n)) {
      problems.push("Accommodation: room rates cannot be negative.");
      empty.problems = problems;
      return empty;
    }
    if (!isCount(pax) || pax < 1) {
      problems.push("Accommodation: group size is not set.");
      empty.problems = problems;
      return empty;
    }

    var N = BigInt(nights);
    var twinStay = twin * N;                                    // one twin room, whole stay
    var singleStay = (single === null || single === undefined) ? null : single * N;
    var tripleStay = (triple === null || triple === undefined) ? null : triple * N;

    var twins = 0, singles = 0, triples = 0;
    var useTriple = !!r.allowTriple;
    if (pax % 2 === 0) {
      twins = pax / 2;
    } else if (useTriple && pax >= 3) {
      if (tripleStay === null) {
        problems.push("Accommodation: a triple room is allowed for odd groups but no triple rate is entered.");
        empty.problems = problems;
        return empty;
      }
      triples = 1;
      twins = (pax - 3) / 2;
    } else {
      twins = (pax - 1) / 2;
      singles = 1;
      if (singleStay === null) {
        problems.push("Accommodation: " + pax + " passengers is " + twins + " twin" + (twins === 1 ? "" : "s") +
          " plus 1 single — enter a single-room rate, or allow a triple room.");
        empty.problems = problems;
        return empty;
      }
    }

    var total = twinStay * BigInt(twins) +
      (singles ? singleStay : 0n) * BigInt(singles) +
      (triples ? tripleStay : 0n) * BigInt(triples);

    // Per-head share of a twin room over the whole stay, rounded up (two heads, one room).
    var twinShare = ceilDiv(twinStay, 2n);
    var supplement = singles ? (singleStay - twinShare) : 0n;

    var parts = [];
    if (twins) parts.push(twins + " twin" + (twins === 1 ? "" : "s"));
    if (triples) parts.push(triples + " triple");
    if (singles) parts.push(singles + " single");
    if (!parts.length) parts.push("no rooms");

    return {
      used: true, nights: nights, twins: twins, singles: singles, triples: triples,
      totalMinor: total, twinStayMinor: twinStay,
      singleStayMinor: singleStay === null ? 0n : singleStay,
      tripleStayMinor: tripleStay === null ? 0n : tripleStay,
      twinShareMinor: twinShare, supplementMinor: supplement,
      plan: parts.join(" + ") + " \u00d7 " + nights + " night" + (nights === 1 ? "" : "s"),
      problems: problems
    };
  }

  /* ---------------- margin: on cost and on price are different numbers ----------------

     markup = margin ON COST   : price = cost x (1 + m)      25% on 100 -> 125
     margin = margin ON PRICE  : price = cost / (1 - m)      25% on 100 -> 133.34
     Operators conflate the two and quote the first while reporting the second, so the
     mode is always named in the output, never implied. */

  function applyMargin(costMinor, marginPct, mode) {
    var pct = (marginPct === null || marginPct === undefined) ? 0n : marginPct;
    if (mode === "margin") {
      var denom = HUNDRED_PCT - pct;
      if (denom <= 0n) return null;            // 100% margin on price is impossible
      return ceilDiv(costMinor * HUNDRED_PCT, denom);
    }
    return ceilDiv(costMinor * (HUNDRED_PCT + pct), HUNDRED_PCT);
  }

  // Margin actually achieved on what is collected, as a percent of price, x100.
  function marginOnPricePct(costMinor, priceMinor) {
    if (priceMinor <= 0n) return 0n;
    return ((priceMinor - costMinor) * HUNDRED_PCT) / priceMinor;   // truncated: never overstated
  }

  /* ---------------- one quote, at one group size ---------------- */

  function quoteAt(input, pax) {
    var inp = input || {};
    var mode = inp.marginMode === "margin" ? "margin" : "markup";
    var policy = inp.supplementPolicy === "spread" ? "spread" : "lone";
    var out = {
      pax: pax, priced: false, problems: [], marginMode: mode, supplementPolicy: policy,
      lines: [], rooms: null, lineCostMinor: 0n, roomCostMinor: 0n, groupCostMinor: 0n,
      perPaxCostMinor: 0n, groupPriceMinor: 0n, marginAmountMinor: 0n,
      sharePriceMinor: 0n, lonePriceMinor: 0n, supplementCostMinor: 0n,
      supplementPriceMinor: 0n, supplementOn: "none", collectedMinor: 0n,
      roundingSurplusMinor: 0n, achievedMarginOnPricePct: 0n, target: null
    };

    if (!isCount(pax) || pax < 1) {
      out.problems.push("Group size must be a whole number of 1 passenger or more.");
      return out;
    }
    if (pax > MAX_PAX) {
      out.problems.push("Group size above " + MAX_PAX + " passengers is beyond this tool.");
      return out;
    }

    var costs = costLines(inp.lines, pax);
    var rooms = roomPlan({
      pax: pax,
      nights: (inp.rooms && inp.rooms.nights !== undefined) ? inp.rooms.nights : null,
      twinRateMinor: (inp.rooms && inp.rooms.twinRateMinor !== undefined) ? inp.rooms.twinRateMinor : null,
      singleRateMinor: (inp.rooms && inp.rooms.singleRateMinor !== undefined) ? inp.rooms.singleRateMinor : null,
      tripleRateMinor: (inp.rooms && inp.rooms.tripleRateMinor !== undefined) ? inp.rooms.tripleRateMinor : null,
      allowTriple: !!(inp.rooms && inp.rooms.allowTriple)
    });
    out.lines = costs.rows;
    out.rooms = rooms;

    // trap 11: nothing entered must read as "nothing to price", never as a ₹0 price.
    if (costs.enteredCount === 0 && !rooms.used && !rooms.problems.length) {
      out.problems.push("No costs entered yet — nothing to price.");
      return out;
    }

    out.problems = out.problems.concat(costs.problems, rooms.problems);
    if (inp.marginPct !== null && inp.marginPct !== undefined && inp.marginPct < 0n) {
      out.problems.push("Margin cannot be negative.");
    }
    if (mode === "margin" && inp.marginPct !== null && inp.marginPct !== undefined &&
        inp.marginPct >= HUNDRED_PCT) {
      out.problems.push("A margin ON PRICE of 100% or more is impossible — no price can contain it. " +
        "Use a markup on cost instead.");
    }
    if (out.problems.length) return out;   // a partial quote is a wrong quote

    out.lineCostMinor = costs.totalMinor;
    out.roomCostMinor = rooms.totalMinor;
    out.groupCostMinor = costs.totalMinor + rooms.totalMinor;
    if (out.groupCostMinor <= 0n) {
      out.problems.push("Every entered cost is zero — nothing to price.");
      return out;
    }
    out.perPaxCostMinor = ceilDiv(out.groupCostMinor, BigInt(pax));

    var price = applyMargin(out.groupCostMinor, inp.marginPct, mode);
    if (price === null) {
      out.problems.push("That margin cannot be applied.");
      return out;
    }
    out.groupPriceMinor = price;
    out.marginAmountMinor = price - out.groupCostMinor;

    // Where the single supplement lands: on the lone traveller, or across the group.
    var lonePays = rooms.singles === 1 && policy === "lone" && pax >= 2;
    out.supplementCostMinor = rooms.singles === 1 ? rooms.supplementMinor : 0n;
    if (lonePays) {
      var supPrice = applyMargin(rooms.supplementMinor, inp.marginPct, mode);
      out.supplementPriceMinor = supPrice;
      out.supplementOn = "lone traveller";
      // Everyone carries an equal share of the quote WITHOUT the supplement; the lone
      // traveller then pays the supplement on top. Dividing the pool by pax - 1 would
      // charge the group for a bed the single already pays for in full.
      var pool = price - supPrice;
      out.sharePriceMinor = ceilDiv(pool, BigInt(pax));
      out.lonePriceMinor = out.sharePriceMinor + supPrice;
      out.collectedMinor = out.sharePriceMinor * BigInt(pax - 1) + out.lonePriceMinor;
    } else {
      out.supplementPriceMinor = rooms.singles === 1 ? applyMargin(rooms.supplementMinor, inp.marginPct, mode) : 0n;
      out.supplementOn = rooms.singles === 1 ? "whole group" : "none";
      out.sharePriceMinor = ceilDiv(price, BigInt(pax));
      out.lonePriceMinor = out.sharePriceMinor;
      out.collectedMinor = out.sharePriceMinor * BigInt(pax);
    }
    out.roundingSurplusMinor = out.collectedMinor - price;
    out.achievedMarginOnPricePct = marginOnPricePct(out.groupCostMinor, out.collectedMinor);
    out.priced = true;

    var target = inp.targetPriceMinor;
    if (target !== null && target !== undefined) {
      var takeMinor = target * BigInt(pax);
      out.target = {
        perPaxMinor: target, groupMinor: takeMinor,
        profitMinor: takeMinor - out.groupCostMinor,
        coversCost: takeMinor >= out.groupCostMinor,
        marginOnPricePct: marginOnPricePct(out.groupCostMinor, takeMinor)
      };
    }
    return out;
  }

  /* ---------------- the per-pax curve ----------------

     Because costs step, the per-pax price is NOT monotonic: one more passenger can tip
     the group over a vehicle or guide threshold and RAISE the price per head. A single
     break-even headcount would hide that, so every size is shown with the step that
     changed, and the sizes where adding a passenger makes things worse are flagged. */

  function curve(input, maxPax) {
    var cap = isCount(maxPax) && maxPax >= 1 ? Math.min(maxPax, MAX_PAX) : 20;
    var rows = [], prev = null;
    for (var n = 1; n <= cap; n++) {
      var q = quoteAt(input, n);
      var steps = [];
      if (prev) {
        for (var i = 0; i < q.lines.length; i++) {
          var cur = q.lines[i];
          if (cur.kind !== "step") continue;
          for (var j = 0; j < prev.lines.length; j++) {
            if (prev.lines[j].label === cur.label && cur.units > prev.lines[j].units) {
              steps.push(cur.label + " \u00d7" + cur.units);
            }
          }
        }
        if (q.rooms && prev.rooms && q.rooms.used && prev.rooms.used &&
            q.rooms.singles > prev.rooms.singles) steps.push("single room");
      }
      var row = {
        pax: n, priced: q.priced, problems: q.problems,
        groupCostMinor: q.groupCostMinor, perPaxCostMinor: q.perPaxCostMinor,
        perPaxPriceMinor: q.sharePriceMinor, lonePriceMinor: q.lonePriceMinor,
        roomPlan: q.rooms ? q.rooms.plan : "", steps: steps,
        deltaMinor: null, worse: false,
        coversTarget: q.target ? q.target.coversCost : null,
        targetProfitMinor: q.target ? q.target.profitMinor : null
      };
      if (prev && prev.priced && q.priced) {
        row.deltaMinor = q.sharePriceMinor - prev.sharePriceMinor;
        row.worse = row.deltaMinor > 0n;
      }
      rows.push(row);
      prev = q;
    }
    return rows;
  }

  // Sizes where one more passenger raises the per-pax price.
  function worseSizes(rows) {
    var out = [];
    for (var i = 0; i < rows.length; i++) if (rows[i].worse) out.push(rows[i].pax);
    return out;
  }

  // Smallest size whose per-pax cost is covered by the target price, plus whether it
  // STAYS covered at every larger size on the curve (steps can break it again).
  function breakEven(rows) {
    var first = null, holds = true, breaks = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r.priced || r.coversTarget === null) continue;
      if (r.coversTarget && first === null) first = r.pax;
      if (first !== null && !r.coversTarget) { holds = false; breaks.push(r.pax); }
    }
    return { pax: first, holdsAbove: holds, breaksAt: breaks };
  }

  /* ---------------- formatting ---------------- */

  function group(n) {
    var s = n.toString(), out = "", c = 0;
    for (var i = s.length - 1; i >= 0; i--) {
      out = s[i] + out;
      if (++c % 3 === 0 && i > 0) out = "," + out;
    }
    return out;
  }

  // Indian grouping (1,50,000) for INR; western for PHP.
  function groupIndian(n) {
    var s = n.toString();
    if (s.length <= 3) return s;
    var head = s.slice(0, -3), tail = s.slice(-3), out = "";
    while (head.length > 2) { out = "," + head.slice(-2) + out; head = head.slice(0, -2); }
    return head + out + "," + tail;
  }

  function formatMoney(minor, currency) {
    var neg = minor < 0n;
    var x = neg ? -minor : minor;
    var whole = x / 100n;
    var frac = (x % 100n).toString().padStart(2, "0");
    var sym = currency === "PHP" ? "₱" : "₹";
    var w = currency === "PHP" ? group(whole) : groupIndian(whole);
    return (neg ? "-" : "") + sym + w + "." + frac;
  }

  function fmtPct(p) {
    var neg = p < 0n;
    var x = neg ? -p : p;
    var s = group(x / PCT) + "." + (x % PCT).toString().padStart(2, "0");
    if (s.slice(-3) === ".00") s = s.slice(0, -3);
    else if (s.slice(-1) === "0") s = s.slice(0, -1);
    return (neg ? "-" : "") + s + "%";
  }

  var api = {
    PCT: PCT, HUNDRED_PCT: HUNDRED_PCT, MAX_PAX: MAX_PAX, KINDS: KINDS, KIND_LABEL: KIND_LABEL,
    ceilDiv: ceilDiv, lineUnits: lineUnits, costLines: costLines, roomPlan: roomPlan,
    applyMargin: applyMargin, marginOnPricePct: marginOnPricePct, quoteAt: quoteAt,
    curve: curve, worseSizes: worseSizes, breakEven: breakEven,
    formatMoney: formatMoney, fmtPct: fmtPct, group: group, groupIndian: groupIndian
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.GroupTour = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
