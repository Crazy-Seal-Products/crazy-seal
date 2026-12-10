# Can we predict the seams instead of asking?

Research for brief 7b of the 2026-12-08 meeting (`docs/meetings/2026-12-08-build-list.md` in the main checkout). Written 2026-12-08.

The quote builders ask "How many feet of seams?" (`src/components/quotes/PublicQuoteBuilder.tsx`, the `seams` step; since 2026-12-09 only for flat roofs). The engine turns the answer into Crazy Patch: gallons = ceil(seam feet ÷ 70) (`src/lib/pricing/engine.ts`, `materialsFor`). Asking is friction, and many customers don't know the answer: on the old website, 22% of the custom-kit quotes it was asked on left it blank, and most answers were round numbers. This report looks at whether we can work the number out from what the builder already knows: what's being sealed, how it's installed, and the RV's length or the roof's square feet.

The prototype is `predictSeams()` in `src/lib/pricing/seam-prediction.ts`, with tests in `tests/pricing/seam-prediction.test.mjs`. **It is not wired into the engine or the builders.** (Since 2026-12-09 the contractor Systems page uses it for the RV deck system's Crazy Tape, as RVs aren't asked for seams.) Thread 7 is adding hybrid installs to the engine.

## Decision, 2026-12-09: ask flat roofs, not RVs

The first decision that day was to stop asking for seams everywhere. The condition was that seams hadn't been a pricing anchor before the new quote builder. **They had been, for flat roofs**, so the question came back for flat roofs, the way the old website asked it. The numbers below come from `docs/pricing/seam-data.mjs` and `seam-analysis.mjs`, read-only, pulled 2026-12-09.

**The old website's Instant Quote calculator** (Gravity Forms form 10: 1,358 entries from 2021-12-12 to 2026-08-09, 192 of them custom kits from 2021-12-31 to 2026-07-23):
- **RVs, and flat roofs up to 500 sq ft:** a fixed kit, by length or by size. The kit's Crazy Patch came with it. Seams weren't asked: of the 150 seam answers, none is outside a custom kit.
- **Flat roofs over 500 sq ft:** a custom kit, priced from the answers.
  - The price was Crazy Seal × $225 + Crazy Patch × $225 + Crazy Caulk × $25, with Crazy Clean free. That matches 191 of the 192 custom-kit estimates; the other has 0 gallons of Crazy Seal.
  - Crazy Patch was round(seams ÷ 70) gallons, which matches 143 of 143.
  - The question was optional: 150 of the 192 answered it. A blank answer gave no Crazy Patch.
  - Where there was Crazy Patch, it was a median of 13% of the price, and 36% at the 90th percentile.

**Sales reps** made 354 of the 429 Shopify orders in our copy (draft orders, 2026-06-29 to 2026-12-09):
- They sized loose Crazy Patch by the job. Of their 210 orders of loose Crazy Seal (no kit): with under 10 gallons of Crazy Seal, 125 of 189 had Crazy Patch, a median of 1 gallon (0.25 to 4); with 10 gallons or more, 17 of 21 had it, a median of 3 gallons (1 to 20).
- None of the 16 order notes mentions seams, so we can't tell whether reps counted seams or judged from the job.

**The new quote builder** (November 2026) asked every roof for seams.

**What the builders do now:**
- **A flat roof is asked for its seams, optionally**, in:
  - the public builder (`/quote/`);
  - the contractor portal's builder, where a project's seams fill in;
  - the old store kit builder, which production shows while the public builder is off. This branch leaves it exactly as it was: seams optional for a custom kit, and no Crazy Patch when they're left blank, as on the old site;
  - the Systems page's flat-roof estimates, as before (a deck system's tape is a roll per 25 ft of the seams typed).
- The seams size Crazy Patch at a gallon per 70 ft. The engine rounds up, where the old site rounded to the nearest gallon.
- **An RV isn't asked**, as on the old site. Its Crazy Patch is the minimum below, which matches Crazy Seal's RV kits at every length from 5 to 60 ft.
  - An RV project's seams don't carry into its quote.
  - A saved RV quote that has seams (a rep's) shows them in the portal, with a button to remove them.
  - On the Systems page, an RV deck system's Crazy Tape comes from `predictSeams` (`deckTapeRolls`): the deck's seams and outline, which comes within a roll of the Direct-to-Deck RV kits' tape at the top of each size.
- **The admin builder** asks any roof for seams, optionally, as before. Its quote page says "no seams given, so Crazy Patch is at the minimum" when there are none, so a rep knows to ask.

**The engine's minimum** (`minPatchGallons` in `src/lib/pricing/engine.ts`): every roof gets the Crazy Patch Crazy Seal's own kits ship, whatever the seams.
- That's 1 gallon, or 2 on a bare deck from 240 sq ft (the Direct-to-Deck kits' 30 ft size).
- Seams raise it once they need more.
- The one difference from the old site, in the new builders only: a flat roof over 500 sq ft with its seams left blank got no Crazy Patch there, and now gets the minimum. That's a choice to confirm: to match the old site exactly, `minPatchGallons` would give 0 to a flat roof over 500 sq ft with no seams, and keep the kits' gallon for RVs and smaller roofs.

**Where the minimum isn't backed by a kit.**
- **A flat roof over an existing one above 500 sq ft, with its seams left blank:** the kits stop at 500 sq ft. How much more such a roof needs depends on its seams and flashing.
- **Direct to deck at 225 to 239 sq ft:** the kits sold by square feet ship 2 gallons from their 225–300 sq ft size; the engine starts at 240, the 30 ft RV.

**Who sees those roofs** (quotes with no seams given).
- **Public quotes always reach a sales rep.** A buyer's quote page has no checkout: the buyer orders by speaking to a rep (`src/components/quotes/BuyerQuoteActions.tsx`), who can ask about seams then.
- **Contractors can place an order from the portal without staff**, below the freight line ($3,500 after the discount). Freight quotes go to staff, who can add Crazy Patch.
- The admin quote page says "no seams given, so Crazy Patch is at the minimum" when a quote has none, so the rep knows to ask. The staff email doesn't say it: the site's email wording is pinned to what Crazy Seal approved (`tests/email/unchanged-wording.test.mjs`).

| Contractor's discount | Over an existing roof, orderable without staff | Direct to deck, orderable without staff |
|---|---|---|
| 10% live offer (no better discount) | up to 700 sq ft | up to 525 sq ft |
| 20% (26+ orders) | up to 800 sq ft | up to 600 sq ft |
| 30% (51+ orders) | up to 1,000 sq ft, and again 1,500 to 1,600 sq ft (the project price starts at 1,500) | up to 675 sq ft |

So a contractor who skips the seams can order an over-existing roof of 501 to 700 sq ft (up to 1,600 sq ft at 30% off) with 1 gallon of Crazy Patch and no one looking at its seams. Asking Mike and Amber how much Crazy Patch a bigger roof really takes would settle it (question 8 is the same question for flat roofs).

**The minimum also moves the freight line, for quotes with no seams** (which used to get no Crazy Patch). At the live offer it adds $202.50 over an existing roof (1 gallon), and $405 direct to deck from 240 sq ft (2 gallons). So some of those quotes that used to be under the line are now freight:
- At the 10% live offer: 701 to 800 sq ft over an existing roof, and 526 to 600 sq ft direct to deck.
- At 20% off: 801 to 900 sq ft over an existing roof, and 601 to 675 sq ft direct to deck.
- At 30% off: 676 to 750 sq ft direct to deck.

For a contractor, freight means staff handle the order. A public quote reaches a rep either way; freight only changes its shipping label and the staff email's handoff line. `docs/pricing/engine-check.mjs` (run by `npm test`) pins every boundary in the table. The list's upper ends, where a quote with no Crazy Patch used to go freight, were worked with the same engine and Crazy Patch left out.

Crazy Tape still isn't on quotes, so question 1 (section 8) still matters for direct-to-deck jobs. The rest of this report is the research as written on 2026-12-08.

## Short answer

| Job | Can we predict it? | How sure | Recommendation |
|---|---|---|---|
| RV, over the existing roof | **Yes, for membrane roofs.** It's the front and rear caps: 2 seams, 16 ft. That's one gallon of Crazy Patch, the gallon the over-existing RV kits ship. An aluminum or metal roof has seams of its own, so it isn't covered. | High for membranes (whether the sides count is question 7). Low for aluminum or metal roofs. No builder asks an RV's roof type today, so in practice every RV is treated as a membrane roof | **Don't ask:** fill in 16 ft silently, as a floor for every RV. If Mike and Amber say aluminum roofs need more, add a roof-type question for over-existing RVs. |
| RV, direct to deck | **Yes, roughly.** Lee's rule (a seam every 4 ft of length, each the roof's width) fits decks of 4 ft sheets. | On those decks, the real count is likely up to 2 fewer or 1 more than the estimate. This is a judgement from one factory bulletin and the kits; no real job has been measured. Some factories use 8 ft wide panels, or panels up to 24.5 ft long, which leave about half as many seams, or only one or two. | **Fill it in and let people change it**, in the public builder too: show "about 9 seams" already filled in, with a way to change it. |
| RV, hybrid | **Yes, if we know how many feet go direct to deck.** The hybrid option will ask that anyway. | Same as above | Fill it in and let people change it. |
| Flat roof, roof type known | **Partly.** The roll and panel geometry is fairly fixed for modified bitumen and R-panel metal. Single-ply (TPO, PVC, EPDM) varies about 2× with roll width. Concrete can't be predicted. **But we don't know which laps Crazy Seal actually patches.** The coating makers we checked treat every R-panel lap, but Crazy Seal's own small flat-roof kits ship less Crazy Patch than that would need. | Low for now | Keep asking, and show the estimate as a hint (to staff only for modified bitumen and metal). Once Mike and Amber say which laps they patch, fill in modified bitumen and R-panel. |
| Flat roof, roof type unknown | **No.** Square feet alone doesn't tell us. | None | Keep asking. Better, ask "What's on the roof now?" as well, so the estimate can be shown. |
| Flat roof, direct to deck | **Yes, if the deck is 4 × 8 ft wood sheets:** 3/8 ft of joint per sq ft, less half the outline. Not for concrete, steel or gypsum decks. | Medium when the deck is known to be wood. Low when it's assumed: older homes can have plank decks, and commercial decks are often steel or concrete | Fill it in and let people change it when the deck is known to be wood (staff tools). Otherwise show it as a hint and ask. |

What the data check found:
- **No real RV seam counts exist yet.** Quotes, contractor quotes and projects are all empty. Leads hold the RV's length, but never its year, make or model.
- **Old website answers can't settle it.** The old website's Instant Quote form collected 150 seam answers, 149 of them for flat roofs. They don't behave like measurements: they barely grow with roof size, and 19% are exactly 250 ft, which looks like a default on the old form. We can't tell whether a prediction or a customer's answer would be closer.
- **Crazy Seal's own Direct-to-Deck RV kits are consistent with Lee's rule.** At the top of each kit size, seams plus the roof's outline come within one roll of the kit's Crazy Tape. The Crazy Patch agrees at the top of each kit size too, but that's weak evidence: there are only two values (1 and 2 gallons), and the same kits are also sold by square feet.

**Two things to settle before any prediction goes into the engine:**
1. **Which product the seam feet are for.**
   - Crazy Seal's direct-to-deck instructions put **Crazy Tape** on a bare deck's seams and edges.
   - They put **Crazy Patch** over the termination strips at the front and rear caps and around penetrations.
   - The 2020 instructions also put **Crazy Caulk** under the tape, "at seams where wood sheets meet", and the kits' caulk grows with length while the engine gives an RV one tube (two from 51 ft).
   - The engine sizes Crazy Patch from the seam feet. The contractor portal's Systems page already adds Crazy Tape to its deck-system estimates, on top of that patch (a roll per 25 ft of typed seams; since 2026-12-09, on an RV, which isn't asked for seams, from the deck's predicted seams and outline).
   - This is question 1 for Mike and Amber (section 8), with what changes in the engine under each answer.
2. **A predicted or blank 0 must never remove Crazy Patch.** (Done 2026-12-09: the engine now gives every roof at least a gallon.)
   - Until then, an over-existing quote with seams left blank came out with no Crazy Patch, because the engine skips a product it needs 0 of.
   - The over-existing RV kits ship 1 gallon of it, for the caps and penetrations.
   - If thread 7 hides the seam question for over-existing RV jobs as planned, it should fill in the two caps (16 ft, one gallon) rather than 0.

## 1. RVs

### How the deck is built

- **Material.** Under the rubber or TPO membrane is a wood deck [Camping World], usually thin sheet:
  - Dicor's guide asks for "at least 1/8” lauan plywood" and says "In most new unit applications, ¼” luan or plywood is the minimum material used, while 3/8” material is more prevalent" [Dicor].
  - OSB is sold as RV roof sheathing too [Tolko].
  - Dicor also says "All substrate seams should be on a rafter", and to bridge seams wider than 1/16" with its fleece tape [Dicor].
- **Sheet sizes are not only 4 × 8.** The panel makers sell RV roof sheathing bigger than that:
  - Tolko's OSB "RV Roof" sheathing comes 3/8" or 7/16" thick, in lengths of 8 ft and 9 ft and widths of 4 ft and 8 ft [Tolko].
  - West Fraser's StableRV panels are "for use in floor, roof and slide-out applications", "in widths from 48" to 99.5", and up to 294" in length", with a "One-piece per size requirement [that] eliminates seams" [West Fraser].
  - A deck of 8 ft wide panels has a seam every 8 ft instead of every 4 ft: half Lee's count. West Fraser's longest panel is 294 in (24.5 ft), so even "one-piece" panels leave one or two joints on a typical RV.
  - Longer 4 ft sheets, such as 4 × 10 or 4 × 12, laid across the roof don't change the count: the joints still come every 4 ft along the length.
  - **How many factories use the bigger panels, we couldn't find.**
- **Which way the sheets run.** Where 4 ft sheets are used, they lay across the roof, so the joints run side to side, one every 4 ft of length.
  - The clearest evidence is Jayco's factory repair bulletin for 2022–24 Entegra Aspire, Anthem and Cornerstone coaches [Jayco 24-005].
  - Its parts list is "10 Sheets - PLYWOOD,12MMX48.00X90.25", and it tells the technician to "Number the decking pieces from front to back" and "Mark the seam locations".
  - It also says: "Roof decking seams must land on top of roof rafter."
  - These coaches have a bonded fiberglass roof skin, so they aren't direct-to-deck jobs themselves. They show how a factory lays out a deck.
  - The 2024 Aspire is 44 ft 11 in long and 101 in wide. In 2023 it also came at 40 ft 11 in [Entegra].
  - An owner re-decking a 100 in roof was advised to "run 4x8 across not long, stagger seams" [iRV2]. That's re-deck advice, not a description of a factory deck; the factory evidence is the one bulletin.
- **Deck width.** The deck can be narrower than the body. On the Entegra it is 90¼ in (7½ ft) on a 101 in coach. Radius caps and trim cover the side edges.
- **Exceptions with no wood deck at all.** None of these fit the 4 ft pattern:
  - Airstream-style aluminum shells, riveted at their own seams [Camping World].
  - Some one-piece aluminum roofs [Forest River Forums].
  - The one-piece composite roofs Grand Design announced in late 2025 [Grand Design, RV News, 2025-10-31].
  - Composite decks such as Azdel's. They are laid as panels, and the roof-deck panel size isn't published [autoevolution].

  These roofs are rarely stripped to the deck, but they're why the prototype drops to "low" when the roof type says aluminum, fiberglass or composite.

### Where the seams are

- **Over an existing membrane.** Most RVs with a membrane roof have a one-piece membrane [Camping World]; Dicor's rolls are 8½ and 9½ ft wide [Dicor]. The old seams stay sealed underneath. What's left is where the membrane meets the front and rear caps. That's what Lee said at the meeting [00:19:56]: "typically you got your front and rear cap, that's about it."
- **Over an existing aluminum or metal roof**, Camping World describes the roof as metal panels joined at riveted or fastened seams [Camping World], so the caps aren't the only seams. The app's own over-existing RV system lists Aluminum among its roof types (`src/lib/contractor/systems.ts`). The prototype still gives the two caps but drops to "ask" for these roofs.
- **On a bare deck**, Crazy Seal's direct-to-deck instructions [Crazy Seal D2D 2023, 2020] treat each product differently:
  - **Crazy Tape** is "created for sealing seams on a direct to deck installation", and the step is "Apply Crazy Tape to seams and edges".
  - In the 2020 version, Crazy Caulk goes under the tape: "Apply Crazy Caulk at seams where wood sheets meet and create a gap. Also apply along the outer edges", then "Apply Crazy Tape to seams and edges on top of the Crazy Caulk".
  - **Crazy Caulk** "is generally used to seal seams, such as the seams along the sides of an RV or seams created where components such as gutter systems attach".
  - **Crazy Patch** "is generally used to seal all existing penetrations" and "is designed to be used over the termination strips on your front and back caps, around all of the flanges of skylights, vents, antenna bases".
  - So by the instructions, **a bare deck's seams take tape (with caulk under it in 2020), not patch**, and the patch stays at the caps and penetrations.
  - The engine today sizes Crazy Patch from the seam feet. The contractor portal's Systems page (`src/components/contractor/systems/SystemsView.tsx`) already says "Crazy Tape closes the deck seams" and adds tape to its deck-system estimates, on top of the engine's patch (a roll per 25 ft of typed seams; since 2026-12-09, on an RV, which isn't asked for seams, from the deck's predicted seams and outline).
  - Which products the predicted feet should drive is question 1 in section 8.

### Lee's rule, tested

The rule from the meeting [00:20:26]: "plywood only comes in 4-foot by 8-foot sheets… If you got a 40-foot roof… you're going to have 10 seams. If you got a 36-foot roof… one less seam." In other words, seams = length ÷ 4, rounded down, and each seam is the roof's width.

**Against the factory example.**
- The bulletin's parts list has 10 deck sheets: 9 joints between them, plus a joint at each end where the sheets meet the plywood under the front and rear caps. That makes 11.
- The bulletin covers several coaches and doesn't give the length the 10 sheets are for. Taking the 44 ft 11 in Aspire, Lee's rule gives floor(44.9 ÷ 4) = 11.
- It matches only if the cap joints are counted. Counting only the joints between sheets, the rule is 2 high. That's question 2 for Mike and Amber.

**Against Crazy Seal's own Direct-to-Deck RV kits.** These are from the live store, crazyseal.com/store/direct-to-deck-rv-roofing-kit, on 2026-12-08.
- Each kit is compared at the top of its length range. The "over 45 ft" kit covers 375–450 sq ft, so its top is about 56 ft.
- Tape rolls = ceil((seam ft + outline) ÷ 25), where the outline is both sides plus both ends (`edgeFt`).
- Patch gallons = ceil(seam ft ÷ 70).

| Kit size | Top length | Lee's seams | Seam ft (× 8 ft) | Tape rolls, rule | Tape rolls, kit | Patch, rule | Patch, kit |
|---|---|---|---|---|---|---|---|
| 0–9 ft | 9 | 2 | 16 | 2 | 2 | 1 | 1 |
| 10–19 ft | 19 | 4 | 32 | 4 | 4 | 1 | 1 |
| 20–29 ft | 29 | 7 | 56 | 6 | 5 | 1 | 1 |
| 30–38 ft | 38 | 9 | 72 | 7 | 7 | 2 | 2 |
| 39–45 ft | 45 | 11 | 88 | 8 | 9 | 2 | 2 |
| Over 45 ft | ≈56 | 14 | 112 | 10 | 10 | 2 | 2 |

What this shows, and what it doesn't:
- **At the top of each size, the Crazy Tape comes within one roll.** The instructions say "seams and edges", and the kits look sized that way. Lower in a range the kit ships more: at 39 ft the rule gives 7 rolls and the 39–45 ft kit ships 9.
  - The fit is empirical, though. The count already includes the cap joints, and the outline counts both ends again (about 16 ft).
  - Seams plus the two sides only also lands within a roll, but a roll short of the kits at four of the six sizes.
- **The kits' Crazy Caulk grows with length too:** 1, 3, 4, 5, 6 and 6 tubes. The engine gives one tube (one per 400 sq ft) to any RV up to 50 ft, and two from 51 ft. That's a tube per 29 to 50 ft of seams plus outline, close to the Crazy Caulk page's "approximately 40 feet per tube" [Crazy Caulk] (the site's own store copy says "About 50 feet per tube", `src/lib/store/config.ts`), so on a bare deck caulk is seam-driven as well.
- **The kits can't tell length-based sizing from area-based sizing.** The same contents are also sold by square feet (0–75 up to 375–450 sq ft), and for an 8 ft wide roof length and area move together.
- **The Crazy Patch agreement is weak evidence.**
  - It only compares 1 gallon against 2.
  - By the instructions, the kit's patch is for the caps and penetrations, which also grow with length.
  - The table checks only the top of each range. Below the top, the kit ships more: a 30 to 35 ft RV comes to 1 gallon by the rule, and its 30–38 ft kit ships 2. That's 77 of the 216 believable RV lengths on our leads (36%).
- **The over-existing RV kits** ship 1 gallon of Crazy Patch at every size whose contents we could read (four of the five; the 400–500 sq ft size's contents weren't on the page). That matches 2 caps × 8 ft = 16 ft → 1 gallon.

**Where the rule breaks, and by how much.**
- **Bigger panels.** A deck of 8 ft wide panels has about half Lee's count, and panels up to 24.5 ft long leave only one or two joints (see above). We can't say how common they are.
  - The prototype's range reaches down to the 8 ft panel count, and its count stays at Lee's rule.
  - Because of this, the number should be editable, never hidden.
- **What "length" means.** Customers give bumper-to-bumper length ("Bumper to bumper, in feet" is the builder's hint). Travel trailer lengths often include the tongue, and makers measure differently [Good Sam, trailer length]. The caps take up deck length too.
  - Counting from the overall length is what absorbs this.
  - If cap joints aren't meant to be counted, the rule is about 2 high.
- **Rounding.** Down or up changes the count by one for any length that isn't a multiple of 4: 131 of the 216 believable lengths on our leads.
- **Seam length.** Seams are the deck's width, 7½ to 8½ ft, not the body's. The engine already uses 8 ft for RV roof area (`RV_ROOF_WIDTH_FT`).
- **Wide body.** A wide body doesn't add seams in the factory example. Owner re-decks with 8 ft sheets on a 100 in roof add a lengthwise filler strip [iRV2, Good Sam], which adds about the RV's length in seam feet. Rare, but worth a question.
- **Repairs.** Earlier rot repairs add joints wherever someone patched in plywood. Warranty notes describe this, for example "replaced rotted OSB 48x30".
- **No wood deck.** Composite, aluminum and fiberglass roofs (see above).
- **Very short or suspicious lengths.** 25 of the 242 RV lengths on our leads are exactly "8". That's almost certainly the width or a typo, and the engine accepts it (5 to 60 ft).

**Expected accuracy** on a deck of 4 ft sheets: the real count is likely up to 2 fewer or 1 more than the estimate, −16 to +8 ft on a standard roof. This is a judgement from the factory example and the kits. **No real job has been measured against it**, because no seam counts exist in our data. What an error of that size costs depends on question 1:
- **If seam feet size Crazy Patch,** as the engine does today: a gallon covers 70 ft, almost 9 seams. For about half of real RV lengths (52% of our leads, those from 32 to 43 ft), an error at the edge of that range moves the patch by one gallon, $225 at retail.
- **If they size Crazy Tape:** 16 ft is under one 25 ft roll, $48.

On a deck of 8 ft panels, the prefilled number would be about twice the real count until someone changes it.

### Year, make and model

They do change the deck: lauan versus plywood, panel sizes, one-piece composite roofs from late 2025, aluminum shells. But:
- We don't collect them. 0 of 437 leads have year, make or model.
- Except for the panel size, which no public source lists by model, the cases they'd catch are better caught by one roof-type question ("Is the roof rubber, TPO, aluminum or fiberglass?"). The RV application pages already use those words (`src/lib/contractor/systems.ts`).
- Not worth asking for seams.

## 2. Flat roofs (commercial and residential)

### Seams per square foot by roof type

Field seams come from how wide each roll or panel is, less its lap:
- side seams per sq ft = 1 ÷ (width − side lap)
- end laps per sq ft = 1 ÷ (length − end lap)

All dimensions are in feet.

| Roof type | What sets the spacing (source) | Seam ft per sq ft, typical (range) | 10,000 sq ft roof | Confidence today |
|---|---|---|---|---|
| Modified bitumen | Rolls are 3 ft 3 in × 32 ft 10 in [GenFlex], with laps of at least 3½ in on the sides and 6 in at the ends [IKO]. 1 ÷ 2.99 + 1 ÷ 32.3 | 0.365 (0.33–0.40) | 3,650 ft | Low. The geometry alone would be medium; which laps get patched isn't confirmed |
| R-panel / PBR metal | 36 in coverage, panels up to about 45 ft [Metal Sales PBR]. End laps 3–6 in [UL 161] on longer runs. 12 ÷ 36 + end laps | 0.35 (0.33–0.40) if every side lap is patched, as every maker we checked does | 3,500 ft | Low, same reason |
| Corrugated metal | 21⅓ in coverage on one common profile [Metal Sales 2.5" corrugated]; others are wider. 12 ÷ 21.3 + end laps | 0.60 (0.50–0.65) | 6,000 ft | Low |
| Standing seam metal | Panels 12–24 in [McElroy], run full length (up to 35 ft in Taylor Metal's spec) with no end laps [Taylor Metal]. GAF: "typical standing seam profiles do not require seam treatment" | 0 (0–1.0) | 0 | Low |
| Metal, profile unknown | R-panel is a common profile, but we have no figures on what Crazy Seal's customers have, so this is a placeholder | 0.35 (0–0.6) | 3,500 ft | Low |
| TPO / PVC | Rolls 5–12 ft wide × 100 ft [JM TPO, Sika], with laps of at least 3 in [IKO]; GAF's case study assumes 6 in [GAF 12-foot TPO]. 10 ft rolls: 1 ÷ 9.5 + 1 ÷ 99.5 | 0.12 (0.09–0.23) | 1,200 ft | Low: roll width is unknown |
| EPDM | Sheets 10–40 ft wide [JM EPDM]; the EPDM Roofing Association mentions sheets up to 50 ft [EPDM Roofing Association]. Laps of at least 3 in [SPRI]. 10 ft: 0.11; 20 ft: 0.06; 40 ft: 0.035 | 0.07 (0.03–0.12) | 700 ft | Low |
| Built-up (gravel or flood coat) | No separate field seams to treat | 0 (0–0.05) | 0 | Low |
| Spray foam | "sprayed in place, fully adhered and seamless" [IBHS/RICOWI] | 0 | 0 | Low. 0 ft is never filled in |
| Concrete | Joints depend on the slab. For slabs on grade, the NRMCA guideline (quoted by JLC) is joints no more than 24–36 × the thickness, never over 15 ft [JLC]. Roof area dividers every 150–200 ft [Building Enclosure] | No rule (0.01–0.2) | Ask | None |
| Wood deck (direct to deck) | 4 × 8 ft sheets: each shares half of its 24 ft outline, 12 ft per 32 sq ft = 0.375, less half the roof's outline (edge sheets have no neighbour) | 0.375 − 2 ÷ √area (0.30–0.40) | 3,550 ft | Medium on homes. Low on commercial unless the deck is known to be wood (commercial decks are often steel or concrete) |

**Cross-checks against published totals.**
- **Duro-Last.** On a 50,000 sq ft roof, 7,968 ft of field seams with 6 ft rolls (0.159 per sq ft) and 5,130 ft with 10 ft rolls (0.103) [Duro-Last]. The formula above gives 0.19 and 0.115, so it runs 12–20% high, probably from the half-sheet and layout detail it ignores (the sheet doesn't say).
- **Uniflex.** A 100 × 50 ft metal roof has "34 side laps at 50' each = 1,700 linear feet" (0.34). With its end laps, ridge, rakes and skylights it comes to "Total Linear Feet of metal laps: 2,498 lf" (0.50) [Uniflex].
- **Gaco.** Gaco's silicone spec for metal roofs applies its seam mastic "at the approximate rate of 70 LF / gal and 3 in (76 mm) wide" [Gaco], the same 70 ft per gallon the engine uses for Crazy Patch. The rate depends on the width: GAF's 525 ft per 3.5 gallon pail at 2 in wide is 150 ft per gallon, and Uniflex gives 160 ft per gallon at 2 in [GAF estimating, Uniflex].

### What square feet and roof type can't tell you

- **Which seams Crazy Seal actually patches.** This matters most.
  - Every coating maker we checked treats every R-panel side lap:
    - Gaco: "ALL FLASHING SEAMS, CORNERS, AND VERTICAL/SIDE LAPS" [Gaco].
    - GAF: "Overlap and vertical seams must be treated"; only other vertical seams (standing seams) "may forgo treatment IF the seal/tape is intact in the seam or if the seam is double locked" [GAF estimating].
    - Uniflex counts every side lap [Uniflex].
  - Crazy Seal's own small flat-roof kits ship less Crazy Patch than every-lap rates would need (section 3). If Crazy Seal patched only end laps, an R-panel roof would need about 0.02 ft per sq ft instead of 0.35, about 17× less. No maker we found does that, but we don't know Crazy Seal's practice.
  - A wrong prefill is expensive: 3,650 ft on a 10,000 sq ft modified bitumen roof is 53 gallons of Crazy Patch, about $7,155 at the $135 project price.
  - Only Mike and Amber can say which Crazy Seal does. That's why every flat-roof estimate is a hint for now.
- **Roll width on single-ply.** 6 ft versus 12 ft is about 2×. Narrower rolls (72 and 81 in) were historically common [IIBEC], so older roofs, the ones being restored, may have them.
- **Edges, parapets, curbs and roof-to-wall flashing.**
  - These scale with the roof's outline, not its area: about 4 × √area for a square roof. That's 0.13 ft per sq ft at 1,000 sq ft and 0.04 at 10,000.
  - A long, narrow roof has more: a 4:1 roof has 25% more outline.
  - The prototype reports this separately (`edgeFt`) and doesn't add it to the seam feet. Penetrations are covered by Crazy Caulk (one tube per 400 sq ft) and, by the installation instructions, Crazy Patch. So a seam estimate of 0 must not leave a quote with no Crazy Patch.
- **Repairs and patches.** There's no published density for them.

## 3. Our data

All of these reads were from production and read-only. No rows were changed.

### Where seam numbers could be

| Place | What's there |
|---|---|
| `quotes.inputs.seamsFt` (new quotes) | 0 quotes yet |
| `contractor_quotes.seams`, `contractor_projects.seams` | 0 rows |
| `leads` (437) | `rv_length` on 242. `rv_year`, `rv_make` and `rv_model` on **none**. No seams field |
| `roof_assets` | 0 rows |
| `warranty_registrations` | No seam or roof-size fields, only photos and notes |
| `legacy_gf_entries`, form 10 "INSTANT QUOTE" (the old website, Dec 2021 – Aug 2026) | 1,358 entries. The seams question ("Approximate Linear Footage of Seams") was asked only for roofs measured in square feet (flat roofs and transportation). **150 answered**, 149 of them flat roofs. RV entries were never asked for seams |
| `legacy_gf_entries`, form 4 "Warranty Form PDF" (1,434) | Installers' notes describe seam work in words, never as a count |

So there are **no real seam counts for RVs at all**, and there are 150 self-reported footages (149 flat roofs, 1 transportation) from website visitors (not staff or contractors). That's too few for any roof type: the form never asked the roof type.

### The 150 answers (149 flat roofs)

Every number here can be re-run: `docs/pricing/seam-data.mjs` pulls a snapshot (read-only, and without names, emails, phones or IPs), and `docs/pricing/seam-analysis.mjs` prints the figures from it. The numbers:

**What was in them:**
- 263 entries with square feet (139 residential flat roofs, 119 commercial flat roofs, 5 transportation). The form asked for seams only on the 192 custom kits (flat roofs over 500 sq ft): no entry outside one has an answer. 150 of those 192 (78%) answered.
- 6 were exact same-day repeats.
- 2 were impossible (6,305,181,089 ft of seams; a 15,003,000 sq ft roof).
- 7 answered 0.
- 4 typed the roof's square feet as its seams.
- **27 of the 144 non-repeats (19%) are exactly 250 ft**, on roofs from 600 to 12,000 sq ft. That's probably the old form's example: the site's first port of the calculator (`src/components/InstantQuoteCalculator.tsx`, removed in commit 2d1115b) had the placeholder "e.g. 5 seams x 50 FT = 250".
- 99 of the 144 are round numbers (multiples of 50).

**What they show** (131 usable answers):
- Seam feet per sq ft: median 0.134 (commercial 0.10, residential 0.21). Middle half 0.06–0.30. Middle 80% 0.01–0.42.
- These answers follow roof size only weakly.
  - On log scales, seam feet rise only 0.43 for each 1.0 rise in area. If seams grew in step with the roof, that figure would be 1.0; with no link, 0.
  - Size explains 11% of the spread (r² = 0.11).
  - Commercial answers do rise with size (rank correlation 0.48). Residential answers don't.
- The best single rate lands between ⅔ and 1½ times what people typed for only 35 of 131 answers, and within 2× for 58.
- "Always 250 ft" lands within 2× for 73 of 131, likely because so many answers are that default.

**What that means:**
- We can't score a prediction against these answers. There are no measured seams to compare with, so we can't tell whether a prediction or a customer's answer is closer.
- What they do show is that customers' answers don't behave like measurements.
- The commercial median (0.10) sits where single-ply (TPO, EPDM) roofs would. It is well below the 0.365 modified-bitumen rate, and we don't know the mix of roof types behind it.

### Crazy Seal's flat-roof kits

The kit builder lists the flat-roof kits' contents (crazyseal.com/kit-builder, 2026-12-08; the old store links for these kits now redirect there):
- **Over an existing roof (the Seamless Roofing Kit, double layer):** 1 gallon of Crazy Patch at every size from up to 100 sq ft to 400–500 sq ft. That's at most 70 ft, about 0.14 ft per sq ft at 500 sq ft.
  - The every-lap rates for modified bitumen (0.365) or R-panel (0.35) would need 3 gallons at 500 sq ft.
  - So either Crazy Seal patches far fewer seams than every lap, or these small kits assume a smooth roof. It's one more reason the flat-roof estimates stay hints until question 8 is answered.
- **Direct to deck, by square feet:** the same contents as the Direct-to-Deck RV kits.
  - Wood-deck joints plus the outline (0.375 × area − 2√area, plus 4√area) come within one roll of their Crazy Tape at all six sizes: 2, 4, 5, 6, 8 and 9 rolls against the kits' 2, 4, 5, 7, 9 and 10.
  - That supports the wood-deck rule, though it's the same kits as the RV check, not new evidence.

### RV lengths on our leads

- 242 leads have an RV length. 26 are under 10 ft, most of them exactly 8.
- The other 216: median 32 ft, middle half 28–37 ft, middle 80% 22–40½ ft, longest 45.
- Lee's rule gives 8 seams (64 ft) for the median RV, and 5 to 10 seams for the middle 80%.

### How often seams matter

- **Old website quotes:** 56 of 1,095 RV quotes (5%) chose "Direct to wood decking".
- **Recent orders:** in the partial copy of Shopify orders in our database (420 orders, 2026-06-29 to 2026-12-08):
  - 17 Direct-to-Deck RV kits against 25 over-existing RV roofing kits
  - 8 flat Direct-to-Deck kits
  - 333 loose rolls of Crazy Tape

So direct-to-deck is a big share of RV kit sales, and the seam number matters for it.

## 4. The formulas (`predictSeams`)

`linearFt` is the engine's `seamsFt`: the seam feet, whichever product they end up sizing.

**RV, over existing roof:**
- count = 2 (front and rear caps)
- linearFt = 2 × W
- W = 8 ft (`RV_ROOF_WIDTH_FT`), or 8.5 ft on a wide body. The meeting called 8 to 8½ ft standard "unless you've got a wide body", so the 8 ft default may be up to 6% low; question 5.

**RV, direct to deck** (Lee's rule):
- count = max(2, floor(L ÷ 4)), where L is the RV's overall length
- linearFt = count × W
- edgeFt = 2L + 2W (the roof's outline)
- Crazy Tape ≈ linearFt + edgeFt. This is an empirical fit to the kits; the cap lines are counted in both.

**RV, hybrid** (d ft direct to deck, from one end):
- count = min(floor(L ÷ 4), ceil(d ÷ 4) + 2): the bare part's joints, the line to the old roof, and the far cap
- linearFt = count × W
- edgeFt = 2d + W

**Flat, over existing roof:**
- linearFt = area × rate for the roof type (table above)
- edgeFt = 4√area (outline if square, not included in linearFt)
- A bare wood roof type is treated as a wood deck

**Flat, direct to deck** (wood):
- linearFt = 0.375 × area − 2√area
- The deck is taken from `deck` when given, otherwise from the roof type: concrete or metal means no estimate. Failing both, 4 × 8 ft wood sheets are assumed, as a hint only (low), and the explanation says "If the deck is 4 by 8 ft wood sheets…".

**Flat, hybrid** (s sq ft direct to deck):
- linearFt = (area − s) × rate + (0.375s − 2√s) + 4√s, the last term being the line where new meets old
- A bare wood roof type is treated as all wood deck

**Ranges:**
- RVs, direct to deck: from the 8 ft panel count (floor(L ÷ 8)) or 2 fewer seams, whichever is lower, at 7½ ft each, up to 1 more seam at 8½ ft each (or the stated width when the body type is known).
- RVs over the existing roof: the width spread only (15 to 17 ft).
- RV hybrids: one seam either side, or down to the stripped part laid in 8 ft panels.
- Flat roofs: the rate's low and high.

**Confidence, and what a builder could do with it:**

| Confidence | When | Suggestion |
|---|---|---|
| High | RV over an existing membrane roof, or with no roof type or one that doesn't say (such as "RV roof"), where a one-piece roof is assumed and the assumptions say so | `hide`: fill it in, don't ask |
| Medium | RV direct to deck or hybrid; flat direct to deck where the deck or roof type says wood | `prefill`: show it, let them change it |
| Low | Every flat-roof covering, for now (explanations say "if every one is patched"); RV direct to deck whose roof type says aluminum, fiberglass or composite; RV over an existing aluminum or metal roof; RV lengths under 10 ft; flat direct to deck with an unknown deck | `ask`: show the estimate as a hint only |
| None | No length or area; flat roof with no or unknown type; concrete; steel, gypsum or plank deck, or a metal roof going direct to deck; hybrid without the stripped size; an install method or application it doesn't know | `ask` |

A prediction of 0 ft is always `ask`.

Every prediction carries a one-sentence `explanation`, worded so it works in a customer's or a staff "?" note, and its `assumptions` (for staff).

## 5. Recommendation

1. **Settle which products seam feet size (question 1) before any prediction reaches the engine.** By the instructions, a bare deck's seams take Crazy Tape (with Crazy Caulk under it in 2020), and Crazy Patch goes on the caps and penetrations. Then make sure a 0, predicted or typed, can't remove Crazy Patch from a quote (done 2026-12-09: at least a gallon on every roof).
2. **RV over the existing roof: stop asking, and treat 16 ft as a floor.**
   - Fill in 2 caps × 8 ft = 16 ft silently. That restores the gallon of Crazy Patch the over-existing RV kits ship for the cap termination strips and penetrations. On 2026-12-08 a blank answer gave 0; the engine's 1-gallon minimum now gives the same gallon.
   - Accuracy is as good as the team's own description of the job, for a membrane roof. Whether the side edges count is still open (question 7).
   - **An aluminum or metal roof has panel seams the count leaves out, but nothing can tell them apart yet.** No builder asks an RV's roof type: `roofType` only comes from a contractor project, whose list has "RV roof" and "Metal" but no "Aluminum" (`src/lib/contractor/types.ts`). With no roof type, or one that doesn't name a membrane or metal (such as "RV roof", the one RV type the app can pass today), the prototype assumes a one-piece roof and says so in its assumptions.
   - The choice: accept 16 ft as a floor for every over-existing RV (what the kits do today), or add a roof-type question for over-existing RVs ("rubber or TPO, fiberglass, aluminum") so aluminum roofs can be asked. Question 7 decides it.
3. **RV direct to deck: fill it in and let people change it.**
   - **Staff builders (admin, contractor portal):** show "About 9 seams (72 ft)", editable, with a "?" note that says why.
   - **Public builder:** show "About 9 seams" already filled in, with a way to change it and a "?" note. Don't hide it: on a deck of bigger panels the number is about double.
   - Expected accuracy on a deck of 4 ft sheets: the real count is likely up to 2 fewer or 1 more (see section 1 for what that costs).
   - What it can get wrong: decks of bigger panels (about half the seams, or only one or two), cap joints counted differently, tongue length, earlier repairs, wide-body filler strips, and roofs with no wood deck.
   - **The extra input that would help most is a roof-type question** ("rubber, TPO, aluminum, fiberglass"), not year, make or model. Add a wide-body yes/no only if Mike and Amber say wide-body seams are really longer or have a lengthwise strip. Otherwise it changes the feet by 6% and rarely the material count.
4. **RV hybrid: fill it in from the stripped length**, which the hybrid option asks anyway.
5. **Flat roofs: keep asking, and add "What's on the roof now?"**
   - With the roof type, show the estimate as a hint ("A 10,000 sq ft TPO roof typically has 900 to 2,300 ft"), worded "if every one is patched", as the prototype does.
   - **Until question 8 is answered, show the modified bitumen and metal hints to staff only, not in the public builder.** A customer who doesn't know will type the hint, and those every-lap numbers may be far too high for Crazy Seal's practice (section 2).
   - Once Mike and Amber say which laps they patch on each type, fill in modified bitumen and R-panel metal.
   - Keep asking for single-ply, metal of unknown profile, corrugated, standing seam, built-up, spray foam, concrete and unknown types.
6. **Flat roofs going direct to deck:** fill it in, editable, when the deck is known to be 4 × 8 ft wood sheets (the staff tools can ask the deck). Otherwise show it as a hint and ask, because older homes can have plank decks and commercial decks are often steel or concrete.
7. **Don't use year, make or model for seams.** We don't collect them, and a roof-type question catches most of the cases they would.
8. **Calibrate after launch.** Once quotes carry both the prediction and the number staff settled on, compare them by roof type after a few dozen jobs, and adjust the rates. The prototype's `rule` and `confidence` fields are there to make that comparison possible.

## 6. The prototype

```ts
import { predictSeams } from '@/lib/pricing/seam-prediction'

predictSeams({ application: 'rv', installMethod: 'direct-to-deck', rvLengthFt: 38 })
// → count 9, linearFt 72, seamLengthFt 8, range { low: 30, high: 85 }, edgeFt 92,
//   confidence 'medium', suggestion 'prefill', rule 'rv-deck',
//   explanation 'A 38 ft RV stripped to the deck usually has about 9 seams, one every 4 ft where the plywood sheets meet, each about 8 ft across: 72 ft in all.'

predictSeams({ application: 'commercial', installMethod: 'over-existing', sqft: 10000, roofType: 'Modified bitumen' })
// → count null, linearFt 3650, range { low: 3300, high: 4000 }, edgeFt 400, confidence 'low', suggestion 'ask'
```

**How it's built:**
- It is pure: no I/O, no clock, and it never changes its inputs.
- It accepts the engine's own parsed `RoofInputs` as is. Optional extras are `directToDeckFt`, `directToDeckSqft`, `wideBody` and `deck`.
- It accepts `installMethod: 'hybrid'` as a plain string, so it works before and after thread 7 adds hybrid to `INSTALL_METHODS`. Any other method it doesn't know returns "ask", never a guess.
- It reads the contractor portal's roof types (`ROOF_TYPES` in `src/lib/contractor/types.ts`) and the RV pages' types (TPO, EPDM, Rubber, Vinyl, Aluminum, Fiberglass). Steep-slope coverings (shingle, shake, tile, slate) get no estimate.

**Tests:** `npm test -- seam-prediction` runs 27 tests. They cover:
- Lee's 40 and 36 ft examples
- rounding
- the Direct-to-Deck kit table above, including the 30–35 ft gap
- the over-existing RV kits' gallon, and aluminum or metal RV roofs dropping to "ask"
- wide bodies
- ranges that always bracket the estimate and reach down to 8 ft panels
- hybrids, which never exceed a full direct-to-deck job and never drop as more is stripped
- every "ask" case, including 0 ft and unknown install methods and applications
- flat roofs by type, decks read from the roof type, and an assumed or plank deck worded as an assumption
- roof-type wording
- the explanations' wording ("an 8 ft RV", no instructions to staff)
- engine compatibility

## 7. Assumptions

- RV deck sheets are 4 ft wide and laid across the roof, with joints on rafters. The factory evidence is one bulletin (Entegra), and owner re-deck advice says the same. Panel makers also sell 8 ft wide and up to 24.5 ft long RV roof panels, and we couldn't find which factories use them.
- The length a customer gives is the overall length. Lee's rule is applied to it as is, and the count includes the joints at the caps.
- An RV seam is the roof's width: 8 ft standard (the engine's `RV_ROOF_WIDTH_FT`), 8½ ft on a wide body, as little as 7½ ft (Entegra).
- Over an existing RV roof, the two caps are the seams. Crazy Patch also goes around penetrations, and Crazy Caulk along the sides and gutters.
- On a bare deck, Crazy Seal's instructions put Crazy Tape on the seams and edges (with Crazy Caulk under it in 2020), and Crazy Patch on the cap termination strips and around penetrations. The prototype predicts seam feet only; which products they size is open.
- A hybrid's stripped part starts at a cap. A strip in the middle has one more seam.
- Flat-roof rates assume standard roll and panel sizes and that every field lap is treated. Edges, parapets and curbs are left out of the seam feet.
- Wood decks under flat direct-to-deck jobs are 4 × 8 ft sheets.
- Our data is as of 2026-12-08: the Shopify copy is partial (420 orders from 2026-06-29), and the legacy form data is self-reported by website visitors.

## 8. Questions for Mike and Amber

1. **Patch, tape or caulk?** On a direct-to-deck job, what goes on the seams between deck sheets: Crazy Tape, Crazy Patch, Crazy Caulk, or a mix?
   - Crazy Seal's instructions say tape on "seams and edges", and Crazy Patch on the cap termination strips and around vents and other penetrations.
   - The 2020 instructions also put Crazy Caulk under the tape "at seams where wood sheets meet". The Direct-to-Deck RV kits ship 1, 3, 4, 5, 6 and 6 tubes of caulk, while the engine gives one tube up to 50 ft (two from 51 ft).
   - The contractor portal's Systems page already treats deck seams as (b) below: tape for the deck's seams (since 2026-12-09, on an RV, its predicted seams and outline), on top of the engine's patch.

   The answer decides what the seam number does in the quote:
   - **(a) Tape only.** The seam feet plus the roof's outline size the Crazy Tape: rolls = ceil((seam ft + outline) ÷ 25), which matches every Direct-to-Deck RV kit within a roll at the top of its size (the kits ship more lower in each range). Crazy Patch is then sized for the caps and penetrations, roughly the kits' 1 gallon up to 29 ft and 2 gallons from 30 ft, not from the seams.
   - **(b) Tape and patch.** As (a), plus Crazy Patch = ceil(seam ft ÷ 70) on top.
   - **(c) Patch only** (what the engine does today). Crazy Patch = ceil(seam ft ÷ 70), and no tape.
   - **And caulk:** should Crazy Caulk on a bare deck also follow the seams (about 40 ft per tube of seams and outline, as the Crazy Caulk page says)?

   Does "how many seams" include the side edges?
2. **Lee's count and the caps.** When Lee says a 40 ft roof has 10 seams, does that include the joints at the front and rear caps? The prototype assumes it does. If not, the count should be about 2 lower.
3. **Which length.** Customers give bumper to bumper, which on a trailer includes the tongue. Is that the length you count seams from?
4. **Bigger panels.** Do you see RV decks with seams 8 ft apart, or only one or two, instead of every 4 ft? Which brands?
5. **Wide body.** Is a wide-body seam 8½ ft, or longer? Do wide-body roofs ever have a lengthwise seam, with 8 ft sheets plus a strip?
6. **"Every 2 to 5 seams of repair tape"** [00:20:08]. What was meant? Four readings:
   - **(a)** The tape's width. Crazy Tape is 4 in wide [Crazy Tape], so "2 to 5 inches" fits.
   - **(b)** How many seams a roll covers. A 25 ft roll covers about 3 seams of 8 ft.
   - **(c)** How many seams need tape on an over-membrane job (caps plus repairs).
   - **(d)** Seam spacing. The line follows "she's talking every 4 feet" [00:20:05], so it may mean seams every 2 to 5 ft get repair tape. If decks have seams closer than every 4 ft, the count goes up, and the prototype's range allows only one seam more. This ties to question 4.
7. **Over an existing RV roof.** Is two caps (16 ft, one gallon of Crazy Patch, with the penetrations) right? Should the side edges be included? And on an aluminum or metal RV roof, how do you treat its panel seams, and how many are there?
   - The live builders tell RV customers "Front, back and side seams" (`PublicQuoteBuilder.tsx`, `RoofQuestions.tsx`).
   - The contractor portal's Systems page used 60 ft of seams for its sample 30 ft RV over the existing roof (`src/lib/contractor/systems.ts`), which counts both sides. The samples dropped their seams on 2026-12-09.
   - Both disagree with "front and rear cap, that's about it". Whichever is right, those hints should change to match.
8. **Commercial seams.** On each roof type, which seams do you patch?
   - **Metal:** every side lap, or only end laps and failed laps?
   - **TPO and EPDM:** every seam, or only open ones?
   - **Modified bitumen:** every lap?

   The coating makers we checked patch every R-panel lap; Crazy Seal's small flat-roof kits suggest fewer. On R-panel the difference can be about 17×. Until it's answered, flat-roof estimates stay hints.
9. **Commercial details.** Do edges, parapets, curbs and roof-to-wall flashing count as "seams" in your quotes?
10. **Metal roofs.** Which metal roofs do you see most: R-panel, corrugated or standing seam?
11. **How long is a seam on a commercial roof?** (This question is in the build list.) The answer here is that it depends on the roof type, so we'd rather ask the type than a count. Does that work for you?
12. **Concrete roofs.** How do you size Crazy Patch on concrete today?
13. **Flat decks.** On flat roofs going direct to deck, do you see 4 × 8 ft sheets, plank (board) decks on older homes, or steel and concrete? Does every joint get taped?
14. **Roofs with no wood deck.** Do you ever see one-piece composite (Grand Design, from late 2025), aluminum or fiberglass roofs go direct to deck?
15. **How the number shows.** For your own quotes, would you rather the seam number be filled in ("about 9 seams"), or keep typing it?

## 9. For thread 7 (hybrid installs in the engine)

- **Seams for direct-to-deck RVs.** Brief 7's "length ÷ 4, rounded down, times the roof width" is what `predictSeams` does for direct-to-deck RVs. Its tests pin the kit table, so you can call it, or copy its numbers.
- **What the seams size.** By Crazy Seal's own instructions, a bare deck's seams take Crazy Tape (with Crazy Caulk under it in 2020), and Crazy Patch goes on the cap termination strips and penetrations. Question 1 above settles it. Until then, don't drop Crazy Patch for direct-to-deck jobs if seams move to tape.
- **Caulk.** The Direct-to-Deck RV kits ship 1 to 6 tubes of Crazy Caulk by length; the engine gives one tube (one per 400 sq ft) to any RV up to 50 ft. Question 1 covers this too.
- **Tape.** Seams plus the whole outline (`linearFt + edgeFt`) comes within one roll of the Direct-to-Deck RV kits' Crazy Tape at the top of each kit size; the kits ship more lower in each range (at 39 ft, 7 rolls against the kit's 9). It's an empirical fit: the cap lines are in both numbers.
- **Seams for over-existing RVs.** Hiding the seam question for over-existing jobs leaves seamsFt at 0, which on 2026-12-08 dropped Crazy Patch from the quote (since 2026-12-09 the engine gives every roof a gallon). For RVs, fill in 2 caps × width (16 ft) instead, to keep the gallon the kits ship. No builder asks an RV's roof type, so this applies to every RV until one does (recommendation 2).
- **Seams for over-existing flat roofs.** This report departs from brief 7 here: keep the seam question for flat roofs, because square feet alone can't predict it. If the question is hidden anyway, never let it drop Crazy Patch to 0; penetrations and flashing still need it.
- **The RV seam hint.** The builders' hint "Front, back and side seams" went with the seam question on 2026-12-09. So did the Systems page's 60 ft sample for a 30 ft RV, which counted the sides.
- **Hybrid inputs.** The prototype's optional inputs `directToDeckFt` and `directToDeckSqft` are named after the brief's "the direct-to-deck part". Rename them freely if the engine picks other names. An install method the prototype doesn't know returns "ask".

## Sources

RV construction:
- Jayco / Entegra Coach, *Roof Assembly – Plywood Decking Replacement*, bulletin 24-005 (March 2024): https://static.nhtsa.gov/odi/tsbs/2024/MC-10252389-0001.pdf
- Entegra Coach, 2024 Aspire (length 44' 11", width 101"): https://www.entegracoach.com/models/previous-model-years/2024/aspire/ and 2023 (40' 11" – 44' 11"): https://www.entegracoach.com/models/previous-model-years/2023/aspire/
- Tolko, T-Strand and T-Ply RV panels brochure: https://tolko.com/wp-content/uploads/2020/07/T-STRAND-T-PLY-RV-Panels-Brochure.pdf
- West Fraser, StableRV sheet: https://osb.westfraser.com/wp-content/uploads/2025/02/StableRV-Sheet-WF-2025-v1-WEB.pdf
- Dicor, Retro-Fit installation guide: https://dicorproducts.com/wp-content/uploads/2019/04/Retro-Fit-Installation-Guide4.19.pdf
- Dicor, EPDM rubber roofing: https://dicorproducts.com/product/dicor-epdm-rubber-roofing-2/
- Camping World, RV roof types: https://blog.campingworld.com/learn-to-rv/rv-roof-types/
- iRV2, replacing soft roof wood on a 2007 Gulfstream Conquest: https://www.irv2.com/threads/replacing-soft-roof-wood-on-a-2007-gulfstream-conquest.2205527/
- Good Sam Community, "4 x 9 plywood": https://community.goodsam.com/forums/technical-issues/4-x-9-plywood-1933672
- Good Sam Community, trailer length definition: https://community.goodsam.com/t5/travel-trailer-group/trailer-length-definition/m-p/1215655
- Forest River Forums, roof construction: https://www.forestriverforums.com/threads/roof-construction.141062/
- Grand Design RV, roof improvements: https://www.granddesignrv.com/cont-improvement
- RV News, Grand Design unveils seamless composite roof (2025-10-31): https://www.rvnews.com/grand-design-unveils-seamless-composite-roof/
- autoevolution, Azdel RV roof deck: https://www.autoevolution.com/news/azdel-drops-new-rv-roof-deck-tougher-lighter-waterproof-and-withstands-over-2300-lbs-of-load-273230.html

Crazy Seal:
- Direct-to-Deck installation (2023): https://media.crazyseal.com/site-assets/wp-media/2023/06/Crazy-Seal-Direct-To-Deck-Installation.pdf
- Direct-to-Deck installation (2020): https://media.crazyseal.com/site-assets/wp-media/2020/05/Crazy-Seal-Direct-To-Deck-Installation-Instructions.pdf
- Direct-to-Deck RV Roofing Kit, contents by size: https://crazyseal.com/store/direct-to-deck-rv-roofing-kit
- RV Roofing Kit, contents by size: https://crazyseal.com/store/rv-roofing-kit
- Kit builder, with the Seamless Roofing Kit (double layer) and Direct-to-Deck Kit contents by size: https://crazyseal.com/kit-builder/
- Crazy Tape (4 in × 25 ft): https://crazyseal.com/products/crazy-tape/
- Crazy Caulk ("approximately 40 feet per tube"): https://crazyseal.com/store/crazy-caulk/

Commercial roofs:
- GenFlex, SBS Cap product data sheet: https://www.genflex.com/wp-content/uploads/2026/01/PDS-506-SBS-CAP.pdf
- IKO, technical manual part 9, SBS application: https://www.iko.com/comm/documents/manual-part-09-sbs-application
- Metal Sales, PBR panel: https://www.metalsales.us.com/wp-content/uploads/2026/02/PBR-Panel-CTR-2026.pdf
- Metal Sales, 2.5" corrugated: https://www.buildsite.com/pdf/metalsales/2.5-Corrugated-Product-Data-2894725.pdf
- UL Construction No. 161 (Florida Building Code): https://www.floridabuilding.org/upload/PR_Instl_Docs/FL5735_R7_II_UL161.pdf
- McElroy Metal, panel widths: https://blog.mcelroymetal.com/metal-roofing-contractors/what-is-the-most-cost-effective-metal-roof-panel-width-to-specify-and-why
- Taylor Metal, Streamline spec: https://taylormetal.com/wp-content/uploads/2026/11/Streamline-PDF-11-26.pdf
- GAF, silicone over metal 5-step: https://www.gaf.com/en-us/document-library/documents/installation-instructions-&-guides/silicone-metal-restoration-5-step-info-sheet-comco605.pdf
- GAF, guide to estimating high-solids silicone for metal roofs: https://www.gaf.com/en-us/document-library/documents/manuals/guide-to-estimating-high-solids-silicone-for-metal-roofs.pdf
- Gaco, GacoFlex S20 over metal roof: https://gaco.com/wp-content/uploads/2021/03/MR-S20-30-15_-_GACOFLEX_S20_SERIES_OVER_METAL_ROOF.pdf
- Uniflex, estimating materials for metal roofing: https://www.uniflexroof.com/wp-content/uploads/2025/04/Estimating-Materials-For-Metal-Roofing.pdf
- JM, TPO selector guide: https://www.jm.com/content/dam/jm/global/en/commercial-roofing/Selector-Guides/RS-8401_TPO-SelectorGuide.pdf
- JM, EPDM selector guide: https://www.jm.com/content/dam/jm/global/en/commercial-roofing/Selector-Guides/RS-8501_EPDM-SelectorGuide.pdf
- IKO, TPO side lap (adhered): https://www.iko.com/comm/wp-content/uploads/sites/7/2026/03/T-SM-2-SEAMS-SIDE-LAP-ADHERED-SYSTEMS.pdf
- GAF, the benefits of 12-foot TPO: https://www.gaf.com/en-us/blog/building-science/the-benefits-of-12-foot-tpo--what-you-need-to-know-294c7b45-775b-42fc-998b-a44528e6fd46
- Sika, Sarnafil S 327-72: https://can.sika.com/dam/dms/ca01/b/sarnafil-s-327-72.pdf
- IIBEC (Murphy), All thermoplastic rolls are not equal: https://www.metalcoffeeshop.com/uploads/media/2024/01/all-thermoplastic-rolls-are-not-equal.pdf
- Duro-Last, comparison sheet: https://duro-last.com/media/marketing/literature/comparison_sheet.pdf
- EPDM Roofing Association, maximum sheet size: https://epdmroofs.org/faq/what-is-the-maximum-size-sheet-for-epdm-membrane/
- SPRI, EPDM tape splice guidelines: https://www.spri.org/wp-content/uploads/2023/06/spri_guidelines_for_fabrication_of_field_splices_using_tape_adhesive_for_epdm_2010.pdf
- IBHS / RICOWI, roof guide, spray foam: https://ibhs.org/guidance/ricowi-roof-guide-spray-foam/
- JLC, joints in concrete slabs (quoting the NRMCA guideline): https://www.jlconline.com/how-to/foundations/joints-in-concrete-slabs_o
- Building Enclosure, expansion joints: https://www.buildingenclosureonline.com/articles/82652-details-expansion-joints

**How the sources were checked.**
- **Read directly in this research:** the Jayco bulletin, Tolko, West Fraser, the Crazy Seal installation PDFs and kit pages, Gaco, GAF's estimating guide, Duro-Last, GenFlex and the Entegra spec.
- **Confirmed by an independent review:** most of the rest, including the forum threads. One forum quote that review couldn't find in any cited thread was removed.
- The forum threads are owners' accounts, not factory documents; treat them as such.

**What we couldn't find:**
- how many RVs are 102 in wide-body
- which factories use 8 ft wide or long one-piece roof panels
- a joint rule for concrete roofs specifically
- how many penetrations a typical roof has
