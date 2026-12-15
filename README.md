# Group-tour per-pax margin calculator

**[Open the tool →](https://sreenivas-sadhu-prabhakara.github.io/group-tour-per-pax-margin-calculator/)**

Part of **[Open MSME](https://sreenivas-sadhu-prabhakara.github.io/openmsme/)** — open-source tools for
micro and small businesses in India and the Philippines. Runs entirely in your browser: no server,
no account, no network call, nothing stored or sent anywhere.

## What it does

Prices a group tour the way its costs actually behave, and shows the per-passenger price at **every**
group size rather than one break-even number.

- **Capacity-stepped costs are a first-class input.** A coach seats 16, so the 17th passenger buys a
  whole second coach; a guide covers 12; permits may come in blocks. Each cost line declares whether
  it is *per passenger*, *fixed*, or *stepped by capacity* — and a stepped line is
  `rate × ceil(pax ÷ capacity)`, so the cost jumps where your costs really jump. A smooth
  `fixed ÷ headcount` curve is wrong at exactly the sizes where operators lose money.
- **Twin-share occupancy, with the single supplement placed explicitly.** 7 passengers is 3 twins plus
  1 single. The single costs more per head than half a twin, and you choose where that difference
  lands: on the lone traveller (two prices come out of the quote, both shown) or spread across the
  whole group (one identical price). Allowing a triple room for odd groups is the third option, and
  the tool only uses one when you tick the box and give it a rate.
- **The whole per-pax curve, not a single break-even.** Because costs step, the per-passenger price is
  **not monotonic** — one more passenger can raise it. Every size is priced, the step that changed is
  named on that row, and the sizes that get worse are highlighted. With a target price entered, it
  reports the smallest size that covers cost *and* warns when that stops holding further up.
- **Margin on cost and margin on price are kept apart.** A 25% markup on a cost of 100 gives 125;
  a 25% margin on price gives 133.34. The mode is chosen explicitly and named in the output, and the
  breakdown states the margin actually achieved on what you collect.

## Who it's for

Tour operators, destination management companies and travel agencies in India and the Philippines
quoting group departures — FIT groups, school and college tours, pilgrimage and corporate offsites —
where the vehicle, guide and room mix changes as the group size changes.

## The rules it implements

This tool implements **no statute, tax, levy or published rate**. There is nothing here to be out of
date, and no figure is seeded from recall. Every rate, capacity, room price and percentage is your own
input. What it does implement is arithmetic, and these are the exact rules — each one tested in
`test/pricing.test.js`:

| Rule | How it is computed | Why |
|---|---|---|
| Per-passenger cost | `rate × pax` | meals, entries, insurance — a step of capacity 1 |
| Fixed cost | `rate`, once | charged whatever the group size |
| Stepped cost | `rate × ceil(pax ÷ capacity)` | you buy whole coaches, guides and permit blocks |
| Twin-share allocation | even `pax`: `pax ÷ 2` twins · odd `pax`: `(pax−1) ÷ 2` twins + 1 single | rooms are sold per room, not per head |
| Triple option (opt-in) | odd `pax ≥ 3`: 1 triple + `(pax−3) ÷ 2` twins | only when you allow it and give a triple rate |
| Single supplement | `single room × nights − ceil(twin room × nights ÷ 2)` | the cost of the lone traveller's bed over a twin share |
| Supplement on the lone traveller | share `= ceil((price − supplement) ÷ pax)`; the single pays `share + supplement` | the group is not charged for a bed the single pays for in full |
| Supplement spread | every passenger pays `ceil(price ÷ pax)` | the supplement stays inside the group total |
| Markup **on cost** | `price = ceil(cost × (1 + m))` | the percentage is added on top of what you paid |
| Margin **on price** | `price = ceil(cost ÷ (1 − m))` | the percentage stays inside what you charge |
| Margin achieved | `(collected − cost) ÷ collected`, truncated | never overstated |
| Rounding | **every money division rounds up** | you never under-recover cost or margin |
| Rounding residue | `collected − group price`, at most one minor unit per passenger | reported as a surplus row, never absorbed silently |

Money is held in **integer minor units** — whole paise or centavos as JavaScript `BigInt` — so no
binary floating point touches a rupee or a peso. The quoted per-passenger prices always sum exactly
to the "collected" figure shown.

**A missing figure is never a zero.** A blank cost line is skipped, not costed at nothing. A stepped
cost with no capacity, a room rate with no nights, or an odd group with no single rate and no triple
allowed stops the quote and says why. Group sizes that cannot be housed are reported in red on the
curve instead of printing a cheerful number. With nothing entered, the tool shows no price at all.

## Install and run

Nothing to install. Open the [live page](https://sreenivas-sadhu-prabhakara.github.io/group-tour-per-pax-margin-calculator/),
or run it locally:

```sh
git clone https://github.com/Sreenivas-Sadhu-Prabhakara/group-tour-per-pax-margin-calculator.git
cd group-tour-per-pax-margin-calculator
python3 -m http.server 8000      # then open http://127.0.0.1:8000/
```

Tests (Node 18 or later, no dependencies):

```sh
node --test
```

The pricing engine, `assets/pricing.js`, is a pure module with no DOM and no network access. It loads
as a browser global (`window.GroupTour`) and as a CommonJS module, so you can `require()` it from your
own scripts.

## Scope and accuracy

What this tool does **not** do:

- **It is not a quotation system.** It prices one departure at one set of costs. It does not store
  quotes, hold customer records, issue vouchers or track bookings.
- **It knows nothing about taxes, levies or commissions.** GST, VAT, TCS, local tourism levies, agent
  commission and card fees are not modelled. Add them as cost lines yourself, or apply them outside
  the tool. No tax rate or threshold is implemented, asserted or implied anywhere in this repository.
- **It ships no prices and no capacities.** No vehicle sizes, no room rates, no guide ratios, no
  permit rules. Those are yours to enter and yours to verify against your suppliers.
- **It does not model multiple vehicle sizes, mixed hotels, per-day itineraries, child or infant
  pricing, cancellations, or deposits.** One cost sheet, one room standard, one group.
- **It assumes one room standard for the stay.** Room rates are per room per night, held flat across
  all nights.
- **The allocation is twin-first.** It is not a cost optimiser and will not search for the cheapest
  room mix; it applies the rule you choose.
- **It is not advice.** Confirm vehicle capacities, room rates, permit rules and any taxes or
  commissions that apply to your itinerary before you send a price.

Your data stays in your browser. Nothing is saved to disk by the tool, nothing is transmitted, and
there is no analytics or tracking of any kind. Anyone with access to the device while the page is open
can read what is on screen — close the tab when you are done.

## Licence

MIT — see [LICENSE](LICENSE). Use it, copy it, change it, sell what you build with it.
