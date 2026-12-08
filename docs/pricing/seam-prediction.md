# Can we predict the seams instead of asking?

Research for brief 7b of the 2026-12-08 meeting (`docs/meetings/2026-12-08-build-list.md` in the main checkout). Written 2026-12-08.

The quote builders ask "How many feet of seams?" (`src/components/quotes/PublicQuoteBuilder.tsx`, the `seams` step). The engine turns the answer into Crazy Patch: gallons = ceil(seam feet ÷ 70) (`src/lib/pricing/engine.ts`, `materialsFor`). Asking is friction, and most customers don't know the answer. This report looks at whether we can work the number out from what the builder already knows: what's being sealed, how it's installed, and the RV's length or the roof's square feet.

The prototype is `predictSeams()` in `src/lib/pricing/seam-prediction.ts`, with tests in `tests/pricing/seam-prediction.test.mjs`. **It is not wired into the engine or the builders.** Thread 7 is adding hybrid installs to the engine.

## Short answer

| Job | Can we predict it? | How sure | Recommendation |
|---|---|---|---|
| RV, over the existing roof | **Yes.** It's the front and rear caps: 2 seams, 16 ft. That's one gallon of Crazy Patch, the gallon the over-existing RV kits ship. | High | **Don't ask.** Fill it in silently. |
| RV, direct to deck | **Yes, roughly.** Lee's rule (a seam every 4 ft of length, each the roof's width) fits decks of 4 ft sheets. | On those decks, about 2 seams under to 1 over. This is a judgement from one factory bulletin and the kits; no real job has been measured. Some factories use 8 ft wide or one-piece panels, which leave about half as many seams, or none. | **Fill it in and let people change it.** In the public builder, show it as "about 9 seams" on the materials line rather than asking. |
| RV, hybrid | **Yes, if we know how many feet go direct to deck.** The hybrid option will ask that anyway. | Same as above | Fill it in and let people change it. |
| Flat roof, roof type known | **Partly.** The roll and panel geometry is fairly fixed for modified bitumen and R-panel metal. Single-ply (TPO, PVC, EPDM) varies about 2× with roll width. Concrete can't be predicted. **But we don't know which laps Crazy Seal actually patches.** On R-panel that changes the answer about 17×. | Low for now | Show the estimate as a hint and keep asking. Once Mike and Amber say which laps they patch, fill in modified bitumen and R-panel. |
| Flat roof, roof type unknown | **No.** Square feet alone doesn't tell us. | None | Keep asking. Better, ask "What's on the roof now?" as well, so the estimate can be shown. |

What the data check found:
- **No real RV seam counts exist yet.** Quotes, contractor quotes and projects are all empty. Leads hold the RV's length, but never its year, make or model.
- **Old website answers can't settle it.** The old website's Instant Quote form collected 150 seam answers for flat roofs. They don't behave like measurements: they barely grow with roof size, and 19% are exactly 250 ft, which looks like a default on the old form. We can't tell whether a prediction or a customer's answer would be closer.
- **Crazy Seal's own Direct-to-Deck RV kits are consistent with Lee's rule.** Seams plus the roof's outline come within one roll of each kit's Crazy Tape. The Crazy Patch agrees at the top of each kit size too, but that's weak evidence: there are only two values (1 and 2 gallons), and the same kits are also sold by square feet.

**Two things to settle before any prediction goes into the engine:**
1. **Which product the seam feet are for.**
   - Crazy Seal's direct-to-deck instructions put **Crazy Tape** on a bare deck's seams and edges.
   - They put **Crazy Patch** over the termination strips at the front and rear caps and around penetrations.
   - The engine sizes Crazy Patch from the seam feet.
   - This is question 1 for Mike and Amber (section 8), with what changes in the engine under each answer.
2. **A predicted or blank 0 must never remove Crazy Patch.**
   - Today an over-existing quote with seams left blank comes out with no Crazy Patch, because the engine skips a product it needs 0 of.
   - The over-existing RV kits ship 1 gallon of it, for the caps and penetrations.
   - If thread 7 hides the seam question for over-existing jobs as planned, it should fill in the two caps (16 ft, one gallon) rather than 0.

## 1. RVs

### How the deck is built

- **Material.** Under the rubber or TPO membrane, the deck is thin wood sheet: 1/8" lauan on lighter and older units, and 3/8" plywood or OSB on many current ones.
  - Dicor's installation guide asks for at least 1/8" lauan and notes 3/8" is more common [Dicor, Camping World].
- **Sheet sizes are not only 4 × 8.** The panel makers sell RV roof sheathing bigger than that:
  - Tolko's OSB "RV Roof" sheathing comes 3/8" or 7/16" thick, in lengths of 8 ft and 9 ft and widths of 4 ft and 8 ft [Tolko].
  - West Fraser's StableRV panels are "for use in floor, roof and slide-out applications", "in widths from 48" to 99.5", and up to 294" in length", with a "One-piece per size requirement [that] eliminates seams" [West Fraser].
  - A deck of 8 ft wide panels has a seam every 8 ft instead of every 4 ft: half Lee's count. A one-piece deck has none between the caps.
  - **How many factories use these, we couldn't find.**
- **Which way the sheets run.** Where 4 ft sheets are used, they lay across the roof, so the joints run side to side, one every 4 ft of length.
  - The clearest evidence is Jayco's factory repair bulletin for 2022–24 Entegra Aspire, Anthem and Cornerstone coaches [Jayco 24-005].
  - Its parts list is "10 Sheets - PLYWOOD,12MMX48.00X90.25", and it tells the technician to "Number the decking pieces from front to back" and "Mark the seam locations".
  - It also says: "Roof decking seams must land on top of roof rafter."
  - These coaches have a bonded fiberglass roof skin, so they aren't direct-to-deck jobs themselves. They show how a factory lays out a deck.
  - The 2024 Aspire is 44 ft 11 in long and 101 in wide. In 2023 it also came at 40 ft 11 in [Entegra].
  - Owner rebuilds describe the same thing: "Rafters are approximately every 12", plywood joints every 48"", and "run 4x8 across not long" [Good Sam, iRV2].
- **Deck width.** The deck can be narrower than the body. On the Entegra it is 90¼ in (7½ ft) on a 101 in coach. Radius caps and trim cover the side edges.
- **Exceptions with no wood deck at all.** None of these fit the 4 ft pattern:
  - Airstream-style aluminum shells, riveted at their own seams [Camping World].
  - Some one-piece aluminum roofs [Forest River Forums].
  - The one-piece composite roofs Grand Design announced in late 2025 [Grand Design, RV News, 2025-10-31].
  - Composite decks such as Azdel's. They are laid as panels, and the roof-deck panel size isn't published [autoevolution].

  These roofs are rarely stripped to the deck, but they're why the prototype drops to "low" when the roof type says aluminum, fiberglass or composite.

### Where the seams are

- **Over an existing membrane.** Most RVs with a membrane roof have a one-piece membrane [Camping World]; Dicor's rolls are 8½ and 9½ ft wide [Dicor]. The old seams stay sealed underneath. What's left is where the membrane meets the front and rear caps. That's what Lee said at the meeting [00:19:56]: "typically you got your front and rear cap, that's about it."
- **On a bare deck**, Crazy Seal's direct-to-deck instructions [Crazy Seal D2D 2023, 2020] treat each product differently:
  - **Crazy Tape** is "created for sealing seams on a direct to deck installation", and the step is "Apply Crazy Tape to seams and edges". The 2020 version adds "on top of the Crazy Caulk".
  - **Crazy Caulk** "is generally used to seal seams, such as the seams along the sides of an RV or seams created where components such as gutter systems attach".
  - **Crazy Patch** "is generally used to seal all existing penetrations" and "is designed to be used over the termination strips on your front and back caps, around all of the flanges of skylights, vents, antenna bases".
  - So by the instructions, **a bare deck's seams take tape, not patch**, and the patch stays at the caps and penetrations. The engine today sizes Crazy Patch from the seam feet. Which one the predicted feet should drive is question 1 in section 8.

### Lee's rule, tested

The rule from the meeting [00:20:26]: "plywood only comes in 4-foot by 8-foot sheets… If you got a 40-foot roof… you're going to have 10 seams. If you got a 36-foot roof… one less seam." In other words, seams = length ÷ 4, rounded down, and each seam is the roof's width.

**Against the factory example.**
- The bulletin's parts list has 10 deck sheets: 9 joints between them, plus a joint at each end where the sheets meet the plywood under the front and rear caps. That makes 11.
- The bulletin covers several coaches and doesn't give the length the 10 sheets are for. Taking the 44 ft 11 in Aspire, Lee's rule gives floor(44.9 ÷ 4) = 11.
- It matches only if the cap joints are counted. Counting only the joints between sheets, the rule is 2 high. That's question 2 for Mike and Amber.

**Against Crazy Seal's own Direct-to-Deck RV kits.** These are from the live store, crazyseal.com/store/direct-to-deck-rv-roofing-kit, on 2026-12-08.
- Each kit is compared at the top of its length range. The "over 45 ft" kit covers 375–450 sq ft, so its top is about 56 ft.
- Tape rolls = ceil((seam ft + outline) ÷ 25), where the outline is both sides plus both ends.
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
- **The Crazy Tape comes within one roll at every size.** The kits look sized as seams plus the whole outline, which matches the instructions: "seams and edges".
- **The kits can't tell length-based sizing from area-based sizing.** The same contents are also sold by square feet (0–75 up to 375–450 sq ft), and for an 8 ft wide roof length and area move together.
- **The Crazy Patch agreement is weak evidence.**
  - It only compares 1 gallon against 2.
  - By the instructions, the kit's patch is for the caps and penetrations, which also grow with length.
  - The table checks only the top of each range. Below the top, the kit ships more: a 30 to 35 ft RV comes to 1 gallon by the rule, and its 30–38 ft kit ships 2. That's 77 of the 216 believable RV lengths on our leads (36%).
- **The over-existing RV kits** ship 1 gallon of Crazy Patch at every size whose contents we could read (four of the five; the 400–500 sq ft size's contents weren't on the page). That matches 2 caps × 8 ft = 16 ft → 1 gallon.

**Where the rule breaks, and by how much.**
- **Bigger panels.** A deck of 8 ft wide panels has about half Lee's count, and a one-piece deck has none (see above). We can't say how common they are.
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

**Expected accuracy** on a deck of 4 ft sheets: about 2 seams under to 1 over, which is −16 to +8 ft on a standard roof. This is a judgement from the factory example and the kits. **No real job has been measured against it**, because no seam counts exist in our data. What an error of that size costs depends on question 1:
- **If seam feet size Crazy Patch,** as the engine does today: a gallon covers 70 ft, almost 9 seams. For about half of real RV lengths (52% of our leads, mostly 32 to 43 ft), an error at the edge of that range moves the patch by one gallon, $225 at retail.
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
| R-panel / PBR metal | 36 in coverage, panels up to about 45 ft [Metal Sales PBR]. End laps 3–6 in [UL 161] on longer runs. 12 ÷ 36 + end laps | 0.35 (0.33–0.40) if every side lap is patched; about 0.02 if only end laps | 3,500 ft | Low, same reason |
| Corrugated metal | 21⅓ in coverage on one common profile [Metal Sales 2.5" corrugated]; others are wider. 12 ÷ 21.3 + end laps | 0.60 (0.50–0.65) | 6,000 ft | Low |
| Standing seam metal | Panels 12–24 in [McElroy], full length with no end laps [Taylor Metal]. GAF: "typical standing seam profiles do not require seam treatment" | 0 (0–1.0) | 0 | Low |
| Metal, profile unknown | R-panel is a common profile, but we have no figures on what Crazy Seal's customers have, so this is a placeholder | 0.35 (0–0.6) | 3,500 ft | Low |
| TPO / PVC | Rolls 5–12 ft wide × 100 ft [JM TPO, Sika], with 3–6 in laps [IKO, GAF]. 10 ft rolls: 1 ÷ 9.5 + 1 ÷ 99.5 | 0.12 (0.09–0.23) | 1,200 ft | Low: roll width is unknown |
| EPDM | Sheets 10–50 ft wide [JM EPDM, EPDM Roofing Association], with 3 in laps [SPRI]. 10 ft: 0.11; 20 ft: 0.06; 40 ft: 0.035 | 0.07 (0.03–0.12) | 700 ft | Low |
| Built-up (gravel or flood coat) | No separate field seams to treat | 0 (0–0.05) | 0 | Low |
| Spray foam | "sprayed in place, fully adhered and seamless" [IBHS/RICOWI] | 0 | 0 | Low. 0 ft is never filled in |
| Concrete | Joints depend on the slab. For slabs on grade, the NRMCA guideline (quoted by JLC) is joints no more than 24–36 × the thickness, never over 15 ft [JLC]. Roof area dividers every 150–200 ft [Building Enclosure] | No rule (0.01–0.2) | Ask | None |
| Wood deck (direct to deck) | 4 × 8 ft sheets: each shares half of its 24 ft outline, 12 ft per 32 sq ft = 0.375, less half the roof's outline (edge sheets have no neighbour) | 0.375 − 2 ÷ √area (0.30–0.40) | 3,550 ft | Medium on homes. Low on commercial unless the deck is known to be wood (commercial decks are often steel or concrete) |

**Cross-checks against published totals.**
- **Duro-Last.** On a 50,000 sq ft roof, 7,968 ft of field seams with 6 ft rolls (0.159 per sq ft) and 5,130 ft with 10 ft rolls (0.103) [Duro-Last]. The formula above gives 0.19 and 0.115, so it runs 12–20% high. That's the half-sheet and layout detail it ignores.
- **Uniflex.** A 100 × 50 ft metal roof has "34 side laps at 50' each = 1,700 linear feet" (0.34). With its end laps, ridge, rakes and skylights it comes to "Total Linear Feet of metal laps: 2,498 lf" (0.50) [Uniflex].
- **Gaco.** Gaco's silicone spec for metal roofs puts its seam mastic at "approx. 70 LF / gal" at 3 in wide [Gaco], the same 70 ft per gallon the engine uses for Crazy Patch.

### What square feet and roof type can't tell you

- **Which seams Crazy Seal actually patches.** This matters most.
  - Gaco treats every side lap and end lap on metal [Gaco]. GAF lets intact side laps go [GAF estimating].
  - On R-panel that's about a 17× swing (0.35 against about 0.02 per sq ft for end laps only).
  - A wrong prefill is expensive: 3,650 ft on a 10,000 sq ft modified bitumen roof is 53 gallons of Crazy Patch, about $7,155 at the $135 project price.
  - Only Mike and Amber can say which Crazy Seal does. That's why every flat-roof estimate is a hint for now.
- **Roll width on single-ply.** 6 ft versus 12 ft is about 2×. Older roofs, the ones being restored, often have narrower sheets [IIBEC].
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
| `legacy_gf_entries`, form 10 "INSTANT QUOTE" (the old website, Dec 2021 – Aug 2026) | 1,358 entries. The seams question ("Approximate Linear Footage of Seams") was asked only for flat roofs. **150 answered.** RV entries were never asked for seams |
| `legacy_gf_entries`, form 4 "Warranty Form PDF" (1,434) | Installers' notes describe seam work in words, never as a count |

So there are **no real seam counts for RVs at all**, and there are 150 self-reported footages for flat roofs from website visitors (not staff or contractors). That's too few for any roof type: the form never asked the roof type.

### The 150 flat-roof answers

The script and its full output are in the research thread's scratchpad, not in the repo. The numbers:

**What was in them:**
- 263 flat-roof entries; 150 (57%) answered the seams question.
- 6 were exact same-day repeats.
- 2 were impossible (6,305,181,089 ft of seams; a 15,003,000 sq ft roof).
- 7 answered 0.
- 4 typed the roof's square feet as its seams.
- **27 of the 144 non-repeats (19%) are exactly 250 ft**, on roofs from 600 to 12,000 sq ft. That looks like a default or example value on the old form; we can't confirm which.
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
- What they do show is that customers' answers don't behave like measurements. Replacing the question with an estimate shown as a hint loses little information.
- The commercial median (0.10) sits where single-ply (TPO, EPDM) roofs would. It is well below the 0.365 modified-bitumen rate, and we don't know the mix of roof types behind it.

### RV lengths on our leads

- 242 leads have an RV length. 26 are under 10 ft, most of them exactly 8.
- The other 216: median 32 ft, middle half 28–37 ft, middle 80% 22–40 ft, longest 45.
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
- W = 8 ft (`RV_ROOF_WIDTH_FT`), or 8.5 ft on a wide body

**RV, direct to deck** (Lee's rule):
- count = max(2, floor(L ÷ 4)), where L is the RV's overall length
- linearFt = count × W
- edgeFt = 2L + 2W (the roof's outline)
- Crazy Tape ≈ linearFt + edgeFt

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
- The deck is taken from `deck` when given, otherwise from the roof type: concrete or metal means no estimate. Failing both, wood is assumed (medium on homes, low on commercial).

**Flat, hybrid** (s sq ft direct to deck):
- linearFt = (area − s) × rate + (0.375s − 2√s) + 4√s, the last term being the line where new meets old

**Ranges:**
- RVs, direct to deck: from the 8 ft panel count (floor(L ÷ 8)) or 2 fewer seams, whichever is lower, at 7½ ft each, up to 1 more seam at 8½ ft each (or the stated width when the body type is known).
- RVs over the existing roof: the width spread only (15 to 17 ft).
- RV hybrids: one seam either side.
- Flat roofs: the rate's low and high.

**Confidence, and what a builder could do with it:**

| Confidence | When | Suggestion |
|---|---|---|
| High | RV over existing roof | `hide`: fill it in, don't ask |
| Medium | RV direct to deck or hybrid; flat wood deck on a home, or where the deck or roof type says wood | `prefill`: show it, let them change it |
| Low | Every flat-roof covering, for now; RVs whose roof type says aluminum, fiberglass or composite; RV lengths under 10 ft; commercial direct to deck with an unknown deck | `ask`: show the estimate as a hint only |
| None | No length or area; flat roof with no or unknown type; concrete; steel or gypsum deck, or a metal roof going direct to deck; hybrid without the stripped size; an install method it doesn't know | `ask` |

A prediction of 0 ft is always `ask`.

Every prediction carries a one-sentence `explanation`, worded so it works in a customer's or a staff "?" note, and its `assumptions` (for staff).

## 5. Recommendation

1. **Settle which product seam feet size (question 1) before any prediction reaches the engine.** By the instructions, a bare deck's seams take Crazy Tape, and Crazy Patch goes on the caps and penetrations. Then make sure a 0, predicted or typed, can't remove Crazy Patch from a quote.
2. **RV over the existing roof: stop asking.**
   - Fill in 2 caps × 8 ft = 16 ft silently. That restores the gallon of Crazy Patch the over-existing RV kits ship for the cap termination strips and penetrations. Today a blank answer gives 0.
   - Accuracy is as good as the team's own description of the job.
3. **RV direct to deck: fill it in and let people change it.**
   - **Staff builders (admin, contractor portal):** show "About 9 seams (72 ft)", editable, with a "?" note that says why.
   - **Public builder:** don't ask. Show the assumption on the materials line ("for about 9 seams") so the customer sees it, and let staff adjust the quote.
   - Expected accuracy on a deck of 4 ft sheets: about 2 seams under to 1 seam over (see section 1 for what that costs).
   - What it can get wrong: decks of bigger panels (about half the seams, or none), cap joints counted differently, tongue length, earlier repairs, wide-body filler strips, and roofs with no wood deck.
   - **The extra input that would help most is a roof-type question** ("rubber, TPO, aluminum, fiberglass"), not year, make or model. Add a wide-body yes/no only if Mike and Amber say wide-body seams are really longer or have a lengthwise strip. Otherwise it changes the feet by 6% and rarely the material count.
4. **RV hybrid: fill it in from the stripped length**, which the hybrid option asks anyway.
5. **Flat roofs: keep asking, and add "What's on the roof now?"**
   - With the roof type, show the estimate as a hint ("A 10,000 sq ft TPO roof typically has 900 to 2,300 ft").
   - Once Mike and Amber say which laps they patch on each type, fill in modified bitumen and R-panel metal.
   - Keep asking for single-ply, metal of unknown profile, corrugated, standing seam, built-up, spray foam, concrete and unknown types.
6. **Don't use year, make or model for seams.** We don't collect them, and a roof-type question catches most of the cases they would.
7. **Calibrate after launch.** Once quotes carry both the prediction and the number staff settled on, compare them by roof type after a few dozen jobs, and adjust the rates. The prototype's `rule` and `confidence` fields are there to make that comparison possible.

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

**Tests:** `npm test -- seam-prediction` runs 20 tests. They cover:
- Lee's 40 and 36 ft examples
- rounding
- the Direct-to-Deck kit table above, including the 30–35 ft gap
- the over-existing RV kits' gallon
- wide bodies
- ranges that always bracket the estimate and reach down to 8 ft panels
- hybrids, which never exceed a full direct-to-deck job and never drop as more is stripped
- every "ask" case, including 0 ft and unknown install methods
- flat roofs by type, and decks read from the roof type
- roof-type wording
- the explanations' wording ("an 8 ft RV", no instructions to staff)
- engine compatibility

## 7. Assumptions

- RV deck sheets are 4 ft wide and laid across the roof, with joints on rafters. This is documented at Entegra and in owner rebuilds. Panel makers also sell 8 ft wide and one-piece RV roof panels, and we couldn't find which factories use them.
- The length a customer gives is the overall length. Lee's rule is applied to it as is, and the count includes the joints at the caps.
- An RV seam is the roof's width: 8 ft standard (the engine's `RV_ROOF_WIDTH_FT`), 8½ ft on a wide body, as little as 7½ ft (Entegra).
- Over an existing RV roof, the two caps are the seams. Crazy Patch also goes around penetrations, and Crazy Caulk along the sides and gutters.
- On a bare deck, Crazy Seal's instructions put Crazy Tape on the seams and edges, and Crazy Patch on the cap termination strips and around penetrations. The prototype predicts seam feet only; which product they size is open.
- A hybrid's stripped part starts at a cap. A strip in the middle has one more seam.
- Flat-roof rates assume standard roll and panel sizes and that every field lap is treated. Edges, parapets and curbs are left out of the seam feet.
- Wood decks under flat direct-to-deck jobs are 4 × 8 ft sheets.
- Our data is as of 2026-12-08: the Shopify copy is partial (420 orders from 2026-06-29), and the legacy form data is self-reported by website visitors.

## 8. Questions for Mike and Amber

1. **Patch or tape?** On a direct-to-deck job, do the seams between deck sheets get Crazy Tape, Crazy Patch, or both? Crazy Seal's instructions say tape on "seams and edges", and Crazy Patch on the cap termination strips and around vents and other penetrations. The answer decides what the seam number does in the quote:
   - **(a) Tape only.** The seam feet plus the roof's outline size the Crazy Tape: rolls = ceil((seam ft + outline) ÷ 25), which matches every Direct-to-Deck RV kit within a roll. Crazy Patch is then sized for the caps and penetrations, roughly the kits' 1 gallon up to 29 ft and 2 gallons from 30 ft, not from the seams.
   - **(b) Tape and patch.** As (a), plus Crazy Patch = ceil(seam ft ÷ 70) on top.
   - **(c) Patch only** (what the engine does today). Crazy Patch = ceil(seam ft ÷ 70), and no tape.

   Does "how many seams" include the side edges?
2. **Lee's count and the caps.** When Lee says a 40 ft roof has 10 seams, does that include the joints at the front and rear caps? The prototype assumes it does. If not, the count should be about 2 lower.
3. **Which length.** Customers give bumper to bumper, which on a trailer includes the tongue. Is that the length you count seams from?
4. **Bigger panels.** Do you see RV decks with seams 8 ft apart, or none (one-piece), instead of every 4 ft? Which brands?
5. **Wide body.** Is a wide-body seam 8½ ft, or longer? Do wide-body roofs ever have a lengthwise seam, with 8 ft sheets plus a strip?
6. **"Every 2 to 5 seams of repair tape"** [00:20:08]. What was meant? Three readings:
   - **(a)** The tape's width. Crazy Tape is 4 in wide [Crazy Tape], so "2 to 5 inches" fits.
   - **(b)** How many seams a roll covers. A 25 ft roll covers about 3 seams of 8 ft.
   - **(c)** How many seams need tape on an over-membrane job (caps plus repairs).
7. **Over an existing RV roof.** Is two caps (16 ft, one gallon of Crazy Patch, with the penetrations) right? Should the side edges be included?
8. **Commercial seams.** On each roof type, which seams do you patch?
   - **Metal:** every side lap, or only end laps and failed laps?
   - **TPO and EPDM:** every seam, or only open ones?
   - **Modified bitumen:** every lap?

   On R-panel this changes the estimate about 17×. Until it's answered, flat-roof estimates stay hints.
9. **Commercial details.** Do edges, parapets, curbs and roof-to-wall flashing count as "seams" in your quotes?
10. **Metal roofs.** Which metal roofs do you see most: R-panel, corrugated or standing seam?
11. **How long is a seam on a commercial roof?** (This question is in the build list.) The answer here is that it depends on the roof type, so we'd rather ask the type than a count. Does that work for you?
12. **Concrete roofs.** How do you size Crazy Patch on concrete today?
13. **Roofs with no wood deck.** Do you ever see one-piece composite (Grand Design, from late 2025), aluminum or fiberglass roofs go direct to deck?
14. **How the number shows.** For your own quotes, would you rather the seam number be filled in ("about 9 seams"), or keep typing it?

## 9. For thread 7 (hybrid installs in the engine)

- **Seams for direct-to-deck RVs.** Brief 7's "length ÷ 4, rounded down, times the roof width" is what `predictSeams` does for direct-to-deck RVs. Its tests pin the kit table, so you can call it, or copy its numbers.
- **What the seams size.** By Crazy Seal's own instructions, a bare deck's seams take Crazy Tape, and Crazy Patch goes on the cap termination strips and penetrations. Question 1 above settles it. Until then, don't drop Crazy Patch for direct-to-deck jobs if seams move to tape.
- **Tape.** Seams plus the whole outline (`linearFt + edgeFt`) comes within one roll of the Direct-to-Deck RV kits' Crazy Tape at every size.
- **Seams for over-existing jobs.** Hiding the seam question for over-existing jobs leaves seamsFt at 0 and drops Crazy Patch from the quote. Fill in 2 caps × width (16 ft) instead, to keep the gallon the kits ship.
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
- Good Sam Community, 5th wheel rebuild from water damage: https://community.goodsam.com/forums/diy-maintenance/5th-wheel-rebuild-from-major-water-damage-2285107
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
- Crazy Tape (4 in × 25 ft): https://crazyseal.com/products/crazy-tape/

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
- **Read directly in this research:** the Jayco bulletin, Tolko, West Fraser, the Crazy Seal installation PDF and kit pages, Gaco, Duro-Last, GenFlex and the Entegra spec.
- **Confirmed by an independent review:** most of the rest.
- **Not re-checked (the sites refused automated reading):** the iRV2 and Good Sam forum threads and GAF's 5-step sheet. They come from research notes with quoted passages. Spot-check them before quoting them elsewhere.

**What we couldn't find:**
- how many RVs are 102 in wide-body
- which factories use 8 ft wide or one-piece roof panels
- a joint rule for concrete roofs specifically
- how many penetrations a typical roof has
