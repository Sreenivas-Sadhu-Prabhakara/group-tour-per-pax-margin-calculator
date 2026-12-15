"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../assets/pricing.js");

const M = (major) => BigInt(Math.round(major * 100));   // rupees/pesos -> minor units
const P = (pct) => BigInt(Math.round(pct * 100));       // percent -> percent x 100

// A realistic 3-night group tour. A coach seats 16, a guide covers 12 pax.
const LINES = [
  { label: "Coach", kind: "step", capacity: 16, amountMinor: M(12000) },
  { label: "Guide", kind: "step", capacity: 12, amountMinor: M(3000) },
  { label: "Permit", kind: "fixed", amountMinor: M(2000) },
  { label: "Meals", kind: "perPax", amountMinor: M(900) },
  { label: "Entries", kind: "perPax", amountMinor: M(350) }
];
const ROOMS = {
  nights: 3, twinRateMinor: M(3200), singleRateMinor: M(2400),
  tripleRateMinor: M(4200), allowTriple: false
};
const base = (over) => Object.assign({
  lines: LINES, rooms: ROOMS, marginPct: P(20), marginMode: "markup",
  supplementPolicy: "lone", targetPriceMinor: null
}, over || {});

/* ---------------- integer arithmetic and the rounding rule ---------------- */

test("ceilDiv rounds every money division up, and never divides by zero", () => {
  assert.equal(G.ceilDiv(0n, 7n), 0n);
  assert.equal(G.ceilDiv(7n, 7n), 1n);
  assert.equal(G.ceilDiv(8n, 7n), 2n);        // 1.14 -> 2: never under-recover
  assert.equal(G.ceilDiv(14n, 7n), 2n);       // exact stays exact
  assert.equal(G.ceilDiv(-5n, 2n), -2n);      // ceil(-2.5) = -2
  assert.equal(G.ceilDiv(5n, 0n), 0n, "zero divisor yields 0, never Infinity");
  assert.equal(G.ceilDiv(5n, -2n), 0n);
});

/* ---------------- STEP COSTS: the whole point of this tool ----------------
   A "fixed" cost that is really a capacity step is where operators lose money. */

test("a stepped cost adds a unit at the capacity boundary, not before", () => {
  const coach = { kind: "step", capacity: 16 };
  const cases = [[1, 1], [15, 1], [16, 1], [17, 2], [31, 2], [32, 2], [33, 3], [48, 3]];
  for (const [pax, want] of cases) {
    assert.equal(G.lineUnits(coach, pax), BigInt(want), `${pax} pax needs ${want} coach(es)`);
  }
});

test("per-pax and fixed are the two ends of the same step", () => {
  assert.equal(G.lineUnits({ kind: "perPax" }, 7), 7n);    // capacity 1
  assert.equal(G.lineUnits({ kind: "fixed" }, 7), 1n);     // no capacity
  assert.equal(G.lineUnits({ kind: "fixed" }, 1), 1n);
});

test("two coaches exactly full cost twice one coach, and 33 pax cost three", () => {
  const only = [{ label: "Coach", kind: "step", capacity: 16, amountMinor: M(12000) }];
  assert.equal(G.costLines(only, 16).totalMinor, M(12000));
  assert.equal(G.costLines(only, 17).totalMinor, M(24000), "the 17th passenger buys a whole coach");
  assert.equal(G.costLines(only, 32).totalMinor, M(24000), "two coaches exactly full");
  assert.equal(G.costLines(only, 33).totalMinor, M(36000));
});

test("the step boundary raises per-pax cost even though the group grew", () => {
  const noRooms = base({ rooms: {} });
  const at16 = G.quoteAt(noRooms, 16);
  const at17 = G.quoteAt(noRooms, 17);
  // 16 pax: 1 coach 12000 + 2 guides 6000 + permit 2000 + 16 x 1250 = 40000
  assert.equal(at16.groupCostMinor, M(40000));
  assert.equal(at16.perPaxCostMinor, M(2500));
  // 17 pax: 2 coaches 24000 + 2 guides 6000 + permit 2000 + 17 x 1250 = 53250
  assert.equal(at17.groupCostMinor, M(53250));
  assert.equal(at17.perPaxCostMinor, M(3132.36)); // 53250/17 = 3132.3529..., rounded up
  assert.ok(at17.perPaxCostMinor > at16.perPaxCostMinor, "one more passenger, dearer per head");
});

test("a stepped line with no capacity is a problem, never silently a fixed cost", () => {
  const broken = [{ label: "Coach", kind: "step", capacity: null, amountMinor: M(12000) }];
  const r = G.costLines(broken, 20);
  assert.equal(r.totalMinor, 0n);
  assert.match(r.problems[0], /passengers one unit covers/);
  const q = G.quoteAt(base({ lines: broken, rooms: {} }), 20);
  assert.equal(q.priced, false, "an under-stated cost must never produce a price");
});

/* ---------------- trap 12: an <option> can submit its own label ---------------- */

test("an unknown cost type is rejected by name, not costed as zero", () => {
  const r = G.costLines([{ label: "Coach", kind: "— choose —", amountMinor: M(12000) }], 10);
  assert.equal(r.totalMinor, 0n);
  assert.match(r.problems[0], /unknown cost type "— choose —"/);
  assert.equal(G.quoteAt(base({ lines: [{ label: "Coach", kind: "", amountMinor: M(1) }], rooms: {} }), 10).priced, false);
});

/* ---------------- ROOMS: twin-share does not divide evenly ---------------- */

test("an even group is all twins and carries no supplement", () => {
  const p = G.roomPlan(Object.assign({ pax: 6 }, ROOMS));
  assert.deepEqual([p.twins, p.singles, p.triples], [3, 0, 0]);
  assert.equal(p.totalMinor, M(28800));              // 3 rooms x 3200 x 3 nights
  assert.equal(p.supplementMinor, 0n);
  assert.match(p.plan, /3 twins \u00d7 3 nights/);
});

test("7 pax is 3 twins plus 1 single, and the supplement is a real number", () => {
  const p = G.roomPlan(Object.assign({ pax: 7 }, ROOMS));
  assert.deepEqual([p.twins, p.singles, p.triples], [3, 1, 0]);
  assert.equal(p.totalMinor, M(36000));              // 28800 + 2400 x 3
  assert.equal(p.twinShareMinor, M(4800));           // half a twin room for the stay
  assert.equal(p.supplementMinor, M(2400));          // 7200 single stay - 4800 share
});

test("a triple absorbs the odd passenger only when the operator allows one", () => {
  const withTriple = G.roomPlan(Object.assign({}, ROOMS, { pax: 7, allowTriple: true }));
  assert.deepEqual([withTriple.twins, withTriple.singles, withTriple.triples], [2, 0, 1]);
  assert.equal(withTriple.totalMinor, M(31800));     // 2 x 9600 + 12600
  assert.equal(withTriple.supplementMinor, 0n, "no single room, no supplement");
  assert.ok(withTriple.totalMinor < G.roomPlan(Object.assign({ pax: 7 }, ROOMS)).totalMinor);

  const noRate = G.roomPlan(Object.assign({}, ROOMS, { pax: 7, allowTriple: true, tripleRateMinor: null }));
  assert.equal(noRate.used, false);
  assert.match(noRate.problems[0], /no triple rate is entered/);
});

test("a lone traveller needs a single rate — the gap is named, not guessed", () => {
  const p = G.roomPlan(Object.assign({}, ROOMS, { pax: 7, singleRateMinor: null }));
  assert.equal(p.used, false);
  assert.equal(p.totalMinor, 0n);
  assert.match(p.problems[0], /7 passengers is 3 twins plus 1 single/);

  // 1 pax cannot be housed in a triple either: pax < 3.
  const solo = G.roomPlan(Object.assign({}, ROOMS, { pax: 1, allowTriple: true, singleRateMinor: null }));
  assert.equal(solo.used, false);
  assert.match(solo.problems[0], /1 passengers is 0 twins plus 1 single/);
  assert.equal(G.roomPlan(Object.assign({ pax: 1 }, ROOMS)).singles, 1);
});

test("missing nights blocks the room cost instead of defaulting to one night", () => {
  const p = G.roomPlan(Object.assign({}, ROOMS, { pax: 4, nights: null }));
  assert.equal(p.used, false);
  assert.match(p.problems[0], /nights is not set/);
  const noTwin = G.roomPlan({ pax: 4, nights: 2, singleRateMinor: M(2400), twinRateMinor: null });
  assert.match(noTwin.problems[0], /twin-share room rate is not set/);
});

/* ---------------- where the single supplement lands ---------------- */

test("'lone pays' and 'spread' put the same supplement in different pockets", () => {
  const lone = G.quoteAt(base({ supplementPolicy: "lone" }), 7);
  const spread = G.quoteAt(base({ supplementPolicy: "spread" }), 7);
  assert.ok(lone.priced && spread.priced);
  assert.equal(lone.groupPriceMinor, spread.groupPriceMinor, "same group price either way");
  assert.ok(lone.lonePriceMinor > lone.sharePriceMinor, "the single pays more");
  assert.equal(lone.lonePriceMinor - lone.sharePriceMinor, lone.supplementPriceMinor);
  assert.equal(spread.lonePriceMinor, spread.sharePriceMinor, "spread: one price for everyone");
  assert.ok(spread.sharePriceMinor > lone.sharePriceMinor, "sharers carry part of it instead");
  assert.equal(lone.supplementOn, "lone traveller");
  assert.equal(spread.supplementOn, "whole group");
});

test("with no single room there is no supplement to land anywhere", () => {
  const q = G.quoteAt(base(), 6);
  assert.equal(q.supplementCostMinor, 0n);
  assert.equal(q.supplementOn, "none");
  assert.equal(q.lonePriceMinor, q.sharePriceMinor);
});

test("a solo traveller is charged the whole quote, not divided by zero", () => {
  const q = G.quoteAt(base(), 1);
  assert.equal(q.priced, true);
  assert.equal(q.sharePriceMinor, q.groupPriceMinor);
  assert.equal(q.collectedMinor, q.groupPriceMinor);
  assert.equal(q.roundingSurplusMinor, 0n);
});

/* ---------------- margin ON COST and margin ON PRICE ---------------- */

test("25% markup on cost and 25% margin on price are different, correct prices", () => {
  const cost = M(100);
  assert.equal(G.applyMargin(cost, P(25), "markup"), M(125));        // 100 x 1.25
  assert.equal(G.applyMargin(cost, P(25), "margin"), 13334n);        // 100 / 0.75 = 133.33...
  assert.notEqual(G.applyMargin(cost, P(25), "markup"), G.applyMargin(cost, P(25), "margin"));
  // and the margin mode really does yield 25% of the selling price
  assert.equal(G.fmtPct(G.marginOnPricePct(cost, 13334n)), "25%");
  assert.equal(G.fmtPct(G.marginOnPricePct(cost, M(125))), "20%");   // a 25% markup is a 20% margin
});

test("the quote names which margin mode produced the price", () => {
  const markup = G.quoteAt(base({ marginPct: P(25), marginMode: "markup", rooms: {} }), 10);
  const margin = G.quoteAt(base({ marginPct: P(25), marginMode: "margin", rooms: {} }), 10);
  assert.equal(markup.marginMode, "markup");
  assert.equal(margin.marginMode, "margin");
  assert.ok(margin.groupPriceMinor > markup.groupPriceMinor);
  assert.equal(markup.marginAmountMinor, markup.groupPriceMinor - markup.groupCostMinor);
});

test("a margin on price of 100% or more is refused, not divided by zero", () => {
  assert.equal(G.applyMargin(M(100), P(100), "margin"), null);
  const q = G.quoteAt(base({ marginPct: P(100), marginMode: "margin" }), 10);
  assert.equal(q.priced, false);
  assert.match(q.problems.join(" "), /margin ON PRICE of 100% or more is impossible/);
  // the same figure is a legitimate markup
  assert.equal(G.quoteAt(base({ marginPct: P(100), marginMode: "markup", rooms: {} }), 10).priced, true);
});

test("a blank margin prices at cost rather than refusing", () => {
  const q = G.quoteAt(base({ marginPct: null, rooms: {} }), 10);
  assert.equal(q.priced, true);
  assert.equal(q.groupPriceMinor, q.groupCostMinor);
  assert.equal(q.marginAmountMinor, 0n);
  assert.equal(G.quoteAt(base({ marginPct: P(-5) }), 10).priced, false);
});

/* ---------------- rounding residue reconciles to the group total ---------------- */

test("the per-pax prices sum to exactly what is collected, at every size", () => {
  for (let pax = 1; pax <= 40; pax++) {
    for (const policy of ["lone", "spread"]) {
      const q = G.quoteAt(base({ supplementPolicy: policy }), pax);
      if (!q.priced) continue;
      const sharers = (q.lonePriceMinor !== q.sharePriceMinor) ? pax - 1 : pax;
      const sum = q.sharePriceMinor * BigInt(sharers) +
        (sharers === pax ? 0n : q.lonePriceMinor);
      assert.equal(sum, q.collectedMinor, `${pax} pax (${policy}): quoted prices must sum to the total`);
      assert.equal(q.collectedMinor - q.groupPriceMinor, q.roundingSurplusMinor);
      assert.ok(q.roundingSurplusMinor >= 0n, "rounding up can never collect less than the group price");
      assert.ok(q.roundingSurplusMinor < BigInt(pax), "the residue is under one minor unit per passenger");
    }
  }
});

test("the rounding residue is a real, reported surplus", () => {
  // 3 pax, cost that does not divide by 3: the surplus is stated, not absorbed silently.
  const q = G.quoteAt({
    lines: [{ label: "Permit", kind: "fixed", amountMinor: 100n }], rooms: {},
    marginPct: 0n, marginMode: "markup", supplementPolicy: "spread"
  }, 3);
  assert.equal(q.groupPriceMinor, 100n);
  assert.equal(q.sharePriceMinor, 34n);          // ceil(100/3)
  assert.equal(q.collectedMinor, 102n);
  assert.equal(q.roundingSurplusMinor, 2n);
});

/* ---------------- trap 11: no costs must never read as a price ---------------- */

test("nothing entered shows no price at all", () => {
  const q = G.quoteAt({ lines: [], rooms: {}, marginPct: P(20) }, 12);
  assert.equal(q.priced, false);
  assert.equal(q.groupPriceMinor, 0n);
  assert.match(q.problems[0], /No costs entered yet/);
  // blank amounts on labelled rows are still "nothing entered"
  const blanks = G.quoteAt({
    lines: [{ label: "Coach", kind: "step", capacity: 16, amountMinor: null }],
    rooms: {}, marginPct: P(20)
  }, 12);
  assert.equal(blanks.priced, false);
  assert.match(blanks.problems[0], /No costs entered yet/);
});

test("costs entered but all zero is a problem, not a free tour", () => {
  const q = G.quoteAt({
    lines: [{ label: "Permit", kind: "fixed", amountMinor: 0n }], rooms: {},
    marginPct: P(20), marginMode: "markup"
  }, 10);
  assert.equal(q.priced, false);
  assert.match(q.problems[0], /Every entered cost is zero/);
});

test("a blank line is skipped, not costed as zero alongside entered ones", () => {
  const r = G.costLines([
    { label: "Coach", kind: "step", capacity: 16, amountMinor: M(12000) },
    { label: "Guide", kind: "step", capacity: 12, amountMinor: null }
  ], 10);
  assert.equal(r.enteredCount, 1);
  assert.equal(r.rows.length, 1);
  assert.equal(r.totalMinor, M(12000));
  assert.equal(r.problems.length, 0);
});

test("an impossible group size is refused", () => {
  for (const pax of [0, -3, 2.5, null, "8"]) {
    assert.equal(G.quoteAt(base(), pax).priced, false, String(pax));
  }
  assert.match(G.quoteAt(base(), 10000).problems[0], /beyond this tool/);
  assert.equal(G.quoteAt(base({ lines: [{ label: "x", kind: "perPax", amountMinor: M(-1) }] }), 4).priced, false);
});

/* ---------------- the curve: break-even is not monotonic ---------------- */

test("the curve prices every size and flags the ones that get worse", () => {
  const rows = G.curve(base({ rooms: {} }), 36);
  assert.equal(rows.length, 36);
  assert.equal(rows[0].pax, 1);
  const worse = G.worseSizes(rows);
  // 17 pax buys a second coach; 13 and 25 buy another guide (12 pax each).
  assert.ok(worse.includes(17), "the second coach makes 17 pax dearer than 16");
  assert.ok(worse.includes(13), "the second guide makes 13 pax dearer than 12");
  assert.ok(!worse.includes(16), "16 pax is the cheapest point of the first coach");
  for (const w of worse) {
    const row = rows[w - 1];
    assert.ok(row.deltaMinor > 0n);
    assert.ok(row.steps.length > 0, `size ${w} must name the step that caused it`);
  }
  assert.match(rows[16].steps.join(","), /Coach \u00d72/);
});

test("the curve reports a size it cannot price instead of skipping it", () => {
  // No single-room rate: odd sizes genuinely cannot be housed, and must say so.
  const rows = G.curve(base({ rooms: Object.assign({}, ROOMS, { singleRateMinor: null }) }), 8);
  assert.equal(rows[6].priced, false, "7 pax");
  assert.match(rows[6].problems.join(" "), /single/);
  assert.equal(rows[5].priced, true, "6 pax");
  assert.equal(rows[5].deltaMinor, null, "no delta across an unpriced neighbour");
});

test("odd sizes stop being special once a triple is allowed", () => {
  const rows = G.curve(base({ rooms: Object.assign({}, ROOMS, { allowTriple: true, singleRateMinor: null }) }), 9);
  for (let i = 2; i < 9; i++) assert.equal(rows[i].priced, true, `${i + 1} pax`);
  assert.equal(rows[0].priced, false, "1 pax still needs a single room");
});

test("break-even against a target price, and whether it holds as the group grows", () => {
  const rows = G.curve(base({ rooms: {}, targetPriceMinor: M(3000) }), 36);
  const be = G.breakEven(rows);
  assert.equal(typeof be.pax, "number");
  assert.ok(be.pax >= 2);
  assert.equal(rows[be.pax - 1].coversTarget, true);
  // the second coach at 17 pax pushes cost back above a ₹3,000 target
  assert.equal(rows[16].coversTarget, false);
  assert.equal(be.holdsAbove, false, "a single break-even headcount would be a lie here");
  assert.ok(be.breaksAt.includes(17));
  assert.ok(rows[16].targetProfitMinor < 0n);
});

test("no target price means no break-even claim", () => {
  const rows = G.curve(base({ rooms: {} }), 10);
  assert.equal(rows[5].coversTarget, null);
  assert.deepEqual(G.breakEven(rows), { pax: null, holdsAbove: true, breaksAt: [] });
});

/* ---------------- formatting ---------------- */

test("money formats with the right grouping and symbol for each market", () => {
  assert.equal(G.formatMoney(M(150000), "INR"), "₹1,50,000.00");
  assert.equal(G.formatMoney(M(150000), "PHP"), "₱150,000.00");
  assert.equal(G.formatMoney(5n, "INR"), "₹0.05");
  assert.equal(G.formatMoney(-2400n, "PHP"), "-₱24.00");
  assert.equal(G.fmtPct(2550n), "25.5%");
  assert.equal(G.fmtPct(0n), "0%");
});
