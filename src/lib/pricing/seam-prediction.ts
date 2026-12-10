// Seam prediction: a RESEARCH PROTOTYPE. Its only use so far is the contractor
// Systems page's Crazy Tape estimate for the RV deck system, which isn't asked
// for seams (deckTapeRolls in src/lib/contractor/systems.ts). It guesses
// a roof's seams from what the quote builders already ask (what's being
// sealed, how it's installed, the RV's length or the roof's square feet,
// and the roof type when there is one), so the "How many feet of seams?"
// question could be filled in instead of asked. The research behind every
// number is in docs/pricing/seam-prediction.md; tests in
// tests/pricing/seam-prediction.test.mjs.
//
// PURE (no I/O, no clock, inputs never changed), like engine.ts. Nothing
// here is wired into the engine or the builders: hybrid installs are being
// added to the engine separately, and "hybrid" is accepted here as a plain
// string so this file works before and after that change.
//
// What it predicts is seam FEET (linearFt, the engine's seamsFt). Which
// product those feet need is still open. The engine today sizes Crazy Patch
// from them (gallons = ceil(feet / 70)). Crazy Seal's own direct-to-deck
// instructions put Crazy Tape on a bare deck's seams and edges, and Crazy
// Patch on the cap termination strips and around penetrations. The report's
// first question for Mike and Amber settles it.
//
// The rules:
//
//   RV, over an existing roof: the front and rear caps, 2 seams, each the
//     roof's width (RV_ROOF_WIDTH_FT, 8 ft; 8.5 ft for a wide body).
//     2 x 8 = 16 ft, one gallon of Crazy Patch, which is what the
//     over-existing RV kits ship (the four sizes whose contents we could
//     read). That rests on a one-piece membrane staying in place: an
//     aluminum or metal roof has seams of its own, so there it's only a hint.
//
//   RV, direct to deck: Lee's rule from the 2026-12-08 meeting, one seam
//     every 4 ft of the RV's length, rounded down:
//       seams = floor(length / 4), at least the 2 caps
//       feet  = seams x width
//     Where the deck is 4 ft plywood or OSB sheets laid across the roof,
//     joined on a rafter (Jayco/Entegra bulletin 24-005: ten 48 x 90.25 in
//     sheets numbered front to back). Counting from the overall length absorbs
//     the tongue, bumper and cap overhangs, and the count includes the joints
//     at the caps. At the top of each kit size, seams plus the roof's
//     outline (edgeFt) come within one 25 ft roll of the Crazy Tape in the
//     Direct-to-Deck RV kits (lower in a size, the kit ships more). That
//     fit is empirical: the cap lines are in both numbers (about 16 ft).
//     On a deck of 4 ft sheets the real count is likely up to 2 fewer or
//     1 more. Some factories use 8 ft wide panels, or panels up to 24.5 ft
//     long (Tolko, West Fraser), which leave about half the seams or only
//     one or two; the range reaches down to the 8 ft panel case.
//
//   RV, hybrid (part direct to deck): the joints in the stripped part, the
//     line where it meets the old roof, and the far cap:
//       seams = min(direct-to-deck count, ceil(stripped feet / 4) + 2)
//
//   Flat roofs (commercial, residential), over an existing roof: field seams
//     by roof type, linear feet per square foot from roll and panel widths
//     and their laps (FLAT_ROOF_RULES below). The geometry is fairly fixed
//     for modified bitumen and R-panel metal, about 2x for single-ply, and
//     unknown for concrete. But which laps Crazy Seal actually patches isn't
//     confirmed, so every flat-roof estimate is 'low' (a hint; keep asking)
//     for now. There is no count for flat roofs: their seams are lines of any
//     length.
//
//   Flat roofs, direct to deck: a wood deck of 4 x 8 ft sheets has
//     3/8 ft of joint per square foot, less half the outline (its edge sheets
//     have no neighbour). Only 'medium' when the deck or roof type says wood;
//     an assumed deck is a hint (older homes can have plank decks). Concrete,
//     steel and gypsum decks, and metal roofs, can't be predicted.
//
//   Flat roofs, hybrid: the existing roof's seams on the part kept, the wood
//     deck's joints on the part stripped, and the stripped part's outline
//     where new meets old.
//
// What the prediction is worth: confidence 'high' or 'medium' means the
// builder could fill the number in (suggestion 'hide' or 'prefill'); 'low'
// means show it only as a hint and still ask; 'none' means ask. A
// prediction of 0 ft is always 'ask': a roof has penetrations and flashing
// whatever its seams, and 0 would read as "measured, none". (Since
// 2026-12-09 the builders ask a flat roof for its seams, optionally, and an
// RV not at all; with none, the engine gives an RV or a flat roof up to 500
// sq ft its kit's Crazy Patch, minPatchGallons. This stays as groundwork.)

import { RV_ROOF_WIDTH_FT } from './engine'
import type { Application, InstallMethod } from './types'

/**
 * Width of a wide-body RV's roof seam, in feet: the 102 in (8.5 ft) legal maximum body width. The meeting
 * called 8 to 8.5 ft standard "unless you've got a wide body", so a standard roof may be up to 8.5 ft
 * (the 8 ft default could be about 6% low) and what a wide body adds is open (report, question 5).
 */
export const WIDE_BODY_SEAM_FT = 8.5
/** The narrowest RV deck seam documented (Entegra's 90.25 in deck on a 101 in coach). */
export const NARROW_SEAM_FT = 7.5
/** A plywood or OSB sheet's width: RV deck seams repeat every this many feet. */
export const DECK_SHEET_FT = 4
/** The widest RV roof sheathing sold as standard (Tolko: 4 ft and 8 ft widths). With these, seams repeat every 8 ft. */
export const WIDE_PANEL_FT = 8
/** Joint per square foot of a deck of 4 x 8 ft sheets: each 32 sq ft sheet shares half its 24 ft outline, 12 ft. */
export const WOOD_DECK_FT_PER_SQFT = 0.375
/** The engine's RV lengths (parseRoofInputs takes 5 to 60 ft). */
const RV_MIN_FT = 5
const RV_MAX_FT = 60
/** Under this, an "RV length" is probably its width or a typo (25 of 242 leads say 8 ft). */
const RV_SHORT_FT = 10

/** The engine's install methods, plus hybrid (part direct to deck, part over the existing roof). */
export type SeamInstallMethod = InstallMethod | 'hybrid'
const SEAM_INSTALL_METHODS: readonly string[] = ['over-existing', 'direct-to-deck', 'hybrid']
const SEAM_APPLICATIONS: readonly string[] = ['rv', 'commercial', 'residential']

/**
 * What the builders already know. The engine's RoofInputs fits as is
 * (predictSeams(parsed) works); the other fields are optional extras a
 * builder could add.
 */
export interface SeamPredictionInputs {
  application: Application
  installMethod: SeamInstallMethod
  /** RVs: overall length in feet, as the builder asks it ("bumper to bumper"). */
  rvLengthFt?: number | null
  /** Flat roofs: area in square feet. */
  sqft?: number | null
  /** Hybrid RVs: feet of the roof's length going direct to deck. */
  directToDeckFt?: number | null
  /** Hybrid flat roofs: square feet going direct to deck. */
  directToDeckSqft?: number | null
  /** RVs: a 102 in (8.5 ft) wide body. Null or missing: not asked. */
  wideBody?: boolean | null
  /** The roof's covering, picked or typed ("Modified bitumen", "TPO", "R-panel", "Fiberglass"...). */
  roofType?: string | null
  /** Flat roofs going direct to deck: the deck under the old roof (roof_assets.deck: Wood, Concrete, Steel, Gypsum). */
  deck?: string | null
}

export type SeamConfidence = 'high' | 'medium' | 'low' | 'none'

/** What a builder could do with the prediction: fill it in silently, fill it in and let them change it, or keep asking. */
export type SeamSuggestion = 'hide' | 'prefill' | 'ask'

export type SeamRule = 'rv-caps' | 'rv-deck' | 'rv-hybrid' | 'flat-seams' | 'flat-deck' | 'flat-hybrid' | 'unknown'

export interface SeamPrediction {
  /** RVs: seams across the roof. Null for flat roofs (their seams are lines of any length) and when it can't be predicted. */
  count: number | null
  /**
   * Linear feet of seam, whole feet: what the engine takes as seamsFt (today
   * it sizes Crazy Patch from them; on a bare deck, Crazy Seal's
   * instructions put Crazy Tape on these seams). Null when it can't be
   * predicted.
   */
  linearFt: number | null
  /** RVs: how far each seam runs, the roof's width in feet. Null for flat roofs. */
  seamLengthFt: number | null
  /** The likely spread of linearFt, whole feet. Null when there's nothing to go on. */
  range: { low: number; high: number } | null
  /**
   * The outline of what's going direct to deck, in feet: an RV's two sides
   * and two ends (direct to deck) or the stripped part's sides and end
   * (hybrid). Flat roofs: the perimeter of a square roof of that area (a
   * longer or odd-shaped roof has more). Null for an RV over an existing
   * roof. Crazy Tape on a direct-to-deck job is about linearFt + edgeFt.
   */
  edgeFt: number | null
  confidence: SeamConfidence
  suggestion: SeamSuggestion
  rule: SeamRule
  /** One plain sentence on where the number comes from, fit for a customer's or a staff "?" note. */
  explanation: string
  /** What the prediction assumed, for staff. */
  assumptions: string[]
}

// ─── Flat roof types ─────────────────────────────────────────────────────

export type FlatRoofKind =
  | 'modified-bitumen'
  | 'metal-r-panel'
  | 'metal-corrugated'
  | 'metal-standing-seam'
  | 'metal'
  | 'tpo-pvc'
  | 'epdm'
  | 'built-up'
  | 'foam'
  | 'concrete'
  | 'wood-deck'

export interface FlatRoofRule {
  label: string
  /** Linear feet of field seam per square foot: typical, and the likely spread. Null: no rule. */
  ftPerSqft: number | null
  low: number
  high: number
  /** How far to trust the estimate today. */
  confidence: SeamConfidence
  /** Why, in one line (the arithmetic is in the report). */
  basis: string
}

/**
 * Field seams per square foot by roof type, from roll and panel widths and
 * their laps: side seams = 1 / (width - side lap), end laps = 1 / (length -
 * end lap). Sources and arithmetic: docs/pricing/seam-prediction.md.
 *
 * Modified bitumen and R-panel would be 'medium' on geometry alone. They're
 * 'low' until Mike and Amber confirm which laps Crazy Seal patches: patching
 * only the end laps of an R-panel roof is about 0.02 ft per sq ft, not 0.35.
 */
export const FLAT_ROOF_RULES: Record<FlatRoofKind, FlatRoofRule> = {
  'modified-bitumen': { label: 'modified bitumen', ftPerSqft: 0.365, low: 0.33, high: 0.4, confidence: 'low', basis: 'its rolls are about 3 ft 3 in by 33 ft, so there’s a side lap about every 3 ft and an end lap about every 32 ft' },
  'metal-r-panel': { label: 'R-panel metal', ftPerSqft: 0.35, low: 0.33, high: 0.4, confidence: 'low', basis: 'its panels cover 3 ft each, so there’s a side lap every 3 ft, plus end laps on long runs' },
  'metal-corrugated': { label: 'corrugated metal', ftPerSqft: 0.6, low: 0.5, high: 0.65, confidence: 'low', basis: 'its sheets cover about 2 ft each (21 to 24 in), so there’s a side lap about every 2 ft' },
  'metal-standing-seam': { label: 'standing seam metal', ftPerSqft: 0, low: 0, high: 1, confidence: 'low', basis: 'its raised seams usually need no treatment (if every seam is treated, they’re 12 to 24 in apart)' },
  metal: { label: 'metal', ftPerSqft: 0.35, low: 0, high: 0.6, confidence: 'low', basis: 'the panel type isn’t known, so this assumes R-panel (3 ft); corrugated has more laps, and standing seam usually needs none' },
  'tpo-pvc': { label: 'TPO or PVC', ftPerSqft: 0.12, low: 0.09, high: 0.23, confidence: 'low', basis: 'its rolls are 5 to 12 ft wide (10 ft is common), lapped about 6 in' },
  epdm: { label: 'EPDM', ftPerSqft: 0.07, low: 0.03, high: 0.12, confidence: 'low', basis: 'its sheets are 10 to 50 ft wide, so seams are far apart and vary a lot' },
  'built-up': { label: 'built-up', ftPerSqft: 0, low: 0, high: 0.05, confidence: 'low', basis: 'its gravel or flood coat goes on in one piece' },
  foam: { label: 'spray foam', ftPerSqft: 0, low: 0, high: 0, confidence: 'low', basis: 'it’s sprayed on in one piece, and only its edges and penetrations need detail work' },
  concrete: { label: 'concrete', ftPerSqft: null, low: 0.01, high: 0.2, confidence: 'none', basis: 'its joint spacing depends on the slab and its design, with no standard' },
  'wood-deck': { label: 'wood deck', ftPerSqft: WOOD_DECK_FT_PER_SQFT, low: 0.3, high: 0.4, confidence: 'medium', basis: 'plywood and OSB come in 4 by 8 ft sheets' },
}

/** Roofs the coating isn't sold for as a flat roof (steep-slope coverings): no rule. Checked before the patterns below. */
const NOT_A_FLAT_ROOF = /shingle|shake|\btile\b|slate/

/** Patterns over the roof type text, most specific first. Matches the contractor ROOF_TYPES and the RV application's types. */
const ROOF_TYPE_PATTERNS: Array<[RegExp, FlatRoofKind]> = [
  [/standing[\s-]*seam/, 'metal-standing-seam'],
  [/\br[\s-]*panel|\bpbr\b|exposed[\s-]*fasten|screw[\s-]*down/, 'metal-r-panel'],
  [/corrugat/, 'metal-corrugated'],
  [/mod(ified)?[\s-]*bit|\bsbs\b|torch/, 'modified-bitumen'],
  [/\btpo\b|\bpvc\b|vinyl|single[\s-]*ply|thermoplastic/, 'tpo-pvc'],
  [/epdm|\brubber\b/, 'epdm'],
  [/built[\s-]*up|\bbur\b|gravel|\btar\b/, 'built-up'],
  [/foam|\bspf\b/, 'foam'],
  [/concrete/, 'concrete'],
  [/plywood|\bosb\b|\bwood\b|lauan|luan/, 'wood-deck'],
  [/metal|steel|\btin\b|alumin|galvan/, 'metal'],
]

const METAL_KINDS: readonly FlatRoofKind[] = ['metal', 'metal-r-panel', 'metal-corrugated', 'metal-standing-seam']

/** The flat roof rule a roof type points to, or null ("Flat / low slope", "Other", "Shingle", blank...). */
export function classifyRoofType(roofType: string | null | undefined): FlatRoofKind | null {
  const text = (roofType ?? '').toLowerCase().trim()
  if (!text || NOT_A_FLAT_ROOF.test(text)) return null
  return ROOF_TYPE_PATTERNS.find(([re]) => re.test(text))?.[1] ?? null
}

/** RV roofs with no wood deck to strip to: aluminum or fiberglass skins, one-piece composite roofs. */
const NO_WOOD_DECK = /fiberglass|fibreglass|composite|azdel|alumin|metal|steel|\btin\b|galvan/
/** RV roofs that are their own seams: aluminum or steel panels riveted or fastened together, not a one-piece membrane. */
const METAL_RV_ROOF = /alumin|metal|steel|\btin\b|galvan/
/** RV roof types that name a membrane, where the caps-only rule is on firm ground. */
const MEMBRANE_RV_ROOF = /\btpo\b|\bpvc\b|epdm|\brubber\b|vinyl|membrane/

// ─── Helpers ─────────────────────────────────────────────────────────────

/** Whole feet up or down, ignoring floating-point dust (10,000 x 0.07 is 700.0000000000001). */
const up = (n: number) => Math.ceil(Math.round(n * 1e6) / 1e6)
const down = (n: number) => Math.floor(Math.round(n * 1e6) / 1e6)

const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 })
const ft = (n: number) => `${num(n)} ft`
const sqftText = (n: number) => `${num(n)} sq ft`
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`

/**
 * "a" or "an" before a number as it's read aloud: an 8, an 11, an 18,
 * an 80 to 89, an 800s, an 8,000s, an 11,000; a 1, a 10, a 110.
 */
export function aOrAn(n: number): 'a' | 'an' {
  let lead = Math.floor(Math.abs(n))
  while (lead >= 1000) lead = Math.floor(lead / 1000)
  return String(lead).startsWith('8') || lead === 11 || lead === 18 ? 'an' : 'a'
}
/** "a 38 ft", "an 8 ft", "an 11,000 sq ft"; capitalised to start a sentence. */
const article = (n: number, text: string, capital = false) => {
  const a = aOrAn(n)
  return `${capital ? a[0].toUpperCase() + a.slice(1) : a} ${text}`
}

/** A positive finite number, or null. */
function positive(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}

/** The more cautious of two confidences. */
function weaker(a: SeamConfidence, b: SeamConfidence): SeamConfidence {
  const order: SeamConfidence[] = ['none', 'low', 'medium', 'high']
  return order[Math.min(order.indexOf(a), order.indexOf(b))]
}

/** What to do with a prediction. 0 ft is always 'ask': it would read as "measured, none". */
function suggestionFor(confidence: SeamConfidence, rule: SeamRule, linearFt: number): SeamSuggestion {
  if (linearFt <= 0) return 'ask'
  if (confidence === 'high') return rule === 'rv-caps' ? 'hide' : 'prefill'
  return confidence === 'medium' ? 'prefill' : 'ask'
}

function cannotPredict(rule: SeamRule, explanation: string, assumptions: string[] = [], range: SeamPrediction['range'] = null): SeamPrediction {
  return { count: null, linearFt: null, seamLengthFt: null, range, edgeFt: null, confidence: 'none', suggestion: 'ask', rule, explanation, assumptions }
}

/** "Modified bitumen: its rolls are about 3 ft 3 in…" */
function ruleNote(rule: FlatRoofRule): string {
  return `${rule.label[0].toUpperCase()}${rule.label.slice(1)}: ${rule.basis}.`
}

const PATCH_NOT_ONLY_SEAMS = 'Crazy Patch for penetrations and flashing is separate from this number; a 0 here must not take Crazy Patch off the quote.'

/** Joints in a wood deck of 4 x 8 ft sheets: 3/8 ft per sq ft, less half its outline (edge sheets have no neighbour). */
function woodDeckJointFt(sqft: number): number {
  return Math.max(0, WOOD_DECK_FT_PER_SQFT * sqft - 2 * Math.sqrt(sqft))
}

// ─── RVs ─────────────────────────────────────────────────────────────────

/** Lee's rule: one seam per 4 ft of overall length, rounded down, never fewer than the two caps. */
export function rvDeckSeamCount(lengthFt: number): number {
  return Math.max(2, down(lengthFt / DECK_SHEET_FT))
}

function predictRv(inputs: SeamPredictionInputs): SeamPrediction {
  const length = positive(inputs.rvLengthFt)
  const method = inputs.installMethod
  const seamFt = inputs.wideBody ? WIDE_BODY_SEAM_FT : RV_ROOF_WIDTH_FT
  const lowSeamFt = inputs.wideBody ? RV_ROOF_WIDTH_FT : NARROW_SEAM_FT
  const highSeamFt = inputs.wideBody === false ? RV_ROOF_WIDTH_FT : WIDE_BODY_SEAM_FT
  const widthNote = inputs.wideBody
    ? `Wide body: each seam is ${WIDE_BODY_SEAM_FT} ft across.`
    : inputs.wideBody === false
      ? `Standard body: each seam is ${RV_ROOF_WIDTH_FT} ft across.`
      : `Each seam is ${RV_ROOF_WIDTH_FT} ft across (${WIDE_BODY_SEAM_FT} ft on a wide body, which wasn’t asked).`

  if (method === 'over-existing') {
    const linearFt = up(2 * seamFt)
    // The caps-only rule rests on a one-piece membrane staying in place. A metal roof has seams of its own.
    const metalRoof = METAL_RV_ROOF.test((inputs.roofType ?? '').toLowerCase())
    const confidence: SeamConfidence = metalRoof ? 'low' : 'high'
    return {
      count: 2,
      linearFt,
      seamLengthFt: seamFt,
      range: { low: down(2 * lowSeamFt), high: up(2 * highSeamFt) },
      edgeFt: null,
      confidence,
      suggestion: suggestionFor(confidence, 'rv-caps', linearFt),
      rule: 'rv-caps',
      explanation: metalRoof
        ? `Over an existing roof, an RV usually has 2 seams to patch, where the roof meets the front and rear caps (${ft(linearFt)}), but an aluminum or metal roof has seams of its own as well.`
        : `Over an existing roof, an RV has 2 seams to patch, where the roof meets the front and rear caps: ${ft(linearFt)} in all.`,
      assumptions: metalRoof
        ? [`“${inputs.roofType}” is panels riveted or fastened together, so its own seams aren’t counted here.`, widthNote]
        : [
            'The old membrane stays, so its own joints stay sealed underneath.',
            ...(!(inputs.roofType ?? '').trim()
              ? ['No roof type was given, so this assumes a membrane roof; an aluminum or metal roof has seams of its own.']
              : MEMBRANE_RV_ROOF.test((inputs.roofType ?? '').toLowerCase())
                ? []
                : [`“${inputs.roofType}” doesn’t name a membrane, so this assumes the roof is one piece with only the caps as seams; an aluminum or metal roof has seams of its own.`]),
            widthNote,
          ],
    }
  }

  if (length == null || length < RV_MIN_FT || length > RV_MAX_FT) {
    return cannotPredict('unknown', 'The RV’s length is needed to estimate its seams.', [`RV lengths from ${RV_MIN_FT} to ${RV_MAX_FT} ft.`])
  }

  const roofType = (inputs.roofType ?? '').toLowerCase()
  const noWoodDeck = NO_WOOD_DECK.test(roofType)
  const noDeckNote = `“${inputs.roofType}” may not have a plywood deck (aluminum, fiberglass and one-piece composite roofs don’t), so the 4 ft rule may not hold.`
  const shortNote = `${ft(length)} is short for an RV: check it’s the length, not the width.`
  const fullCount = rvDeckSeamCount(length)

  if (method === 'hybrid') {
    const stripped = positive(inputs.directToDeckFt)
    if (stripped == null) {
      return cannotPredict('rv-hybrid', 'How many feet go direct to deck is needed to estimate the seams.', [widthNote], {
        low: down(2 * lowSeamFt),
        high: up((fullCount + 1) * highSeamFt),
      })
    }
    if (stripped >= length) return predictRv({ ...inputs, installMethod: 'direct-to-deck' })
    const uncapped = up(stripped / DECK_SHEET_FT) + 2
    const count = Math.min(fullCount, uncapped)
    // The same part laid in 8 ft panels, for the range.
    const wideCount = Math.min(Math.max(2, down(length / WIDE_PANEL_FT)), up(stripped / WIDE_PANEL_FT) + 2)
    const assumptions = ['The stripped part runs from the front or the rear cap; a strip in the middle has one more seam.', widthNote]
    let confidence: SeamConfidence = 'medium'
    if (noWoodDeck) {
      confidence = 'low'
      assumptions.push(noDeckNote)
    }
    if (length < RV_SHORT_FT) {
      confidence = 'low'
      assumptions.push(shortNote)
    }
    const linearFt = up(count * seamFt)
    const why =
      count < uncapped
        ? `about ${plural(count, 'seam')}, as many as the whole roof stripped to the deck`
        : `about ${plural(count, 'seam')}: the joints in the bare wood (one every ${DECK_SHEET_FT} ft), the line where it meets the old roof, and the far cap`
    return {
      count,
      linearFt,
      seamLengthFt: seamFt,
      range: { low: down(Math.min(wideCount, Math.max(2, count - 1)) * lowSeamFt), high: up((count + 1) * highSeamFt) },
      edgeFt: up(2 * stripped + seamFt),
      confidence,
      suggestion: suggestionFor(confidence, 'rv-hybrid', linearFt),
      rule: 'rv-hybrid',
      explanation: `With ${ft(stripped)} of ${article(length, `${ft(length)} RV`)} going direct to deck, expect ${why}. That’s ${ft(linearFt)}.`,
      assumptions,
    }
  }

  // Direct to deck: Lee's rule.
  let confidence: SeamConfidence = 'medium'
  const assumptions = [
    `Plywood and OSB decks are usually 4 ft sheets laid across the roof, so there’s a seam about every ${DECK_SHEET_FT} ft of length.`,
    `Some factories use ${WIDE_PANEL_FT} ft wide panels, or panels up to 24.5 ft long, which leave about half as many seams, or only one or two; the range reaches down to ${WIDE_PANEL_FT} ft panels.`,
    'Counted from the overall length (bumper to bumper), which also covers the joints at the front and rear caps.',
    widthNote,
  ]
  if (noWoodDeck) {
    confidence = 'low'
    assumptions.push(noDeckNote)
  }
  if (length < RV_SHORT_FT) {
    confidence = 'low'
    assumptions.push(shortNote)
  }
  const linearFt = up(fullCount * seamFt)
  const wideCount = Math.max(2, down(length / WIDE_PANEL_FT))
  return {
    count: fullCount,
    linearFt,
    seamLengthFt: seamFt,
    range: { low: down(Math.min(wideCount, Math.max(2, fullCount - 2)) * lowSeamFt), high: up((fullCount + 1) * highSeamFt) },
    edgeFt: up(2 * length + 2 * seamFt),
    confidence,
    suggestion: suggestionFor(confidence, 'rv-deck', linearFt),
    rule: 'rv-deck',
    explanation: `${article(length, `${ft(length)} RV`, true)} stripped to the deck usually has about ${plural(fullCount, 'seam')}, one every ${DECK_SHEET_FT} ft where the plywood sheets meet, each about ${ft(seamFt)} across: ${ft(linearFt)} in all.`,
    assumptions,
  }
}

// ─── Flat roofs ──────────────────────────────────────────────────────────

/**
 * The deck under a flat roof going direct to deck: a rule, or why there
 * isn't one. Uses the deck when given, then the roof type, then the kind of
 * building.
 */
function deckRule(inputs: SeamPredictionInputs, kind: FlatRoofKind | null): { wood: boolean; known: boolean; confidence: SeamConfidence; note: string } {
  const deck = (inputs.deck ?? '').toLowerCase().trim()
  if (/concrete/.test(deck)) return { wood: false, known: true, confidence: 'none', note: 'A concrete deck’s joints depend on the slab.' }
  if (/steel|metal|gypsum/.test(deck)) return { wood: false, known: true, confidence: 'none', note: 'A steel, metal or gypsum deck has no 4 by 8 ft sheet pattern to count.' }
  if (/plank/.test(deck) || (/board/.test(deck) && !/osb|plywood/.test(deck))) {
    return { wood: false, known: true, confidence: 'none', note: 'A plank or board deck has a joint at every board, far more than 4 by 8 ft sheets, and boards come in many widths.' }
  }
  if (/wood|plywood|osb/.test(deck)) return { wood: true, known: true, confidence: 'medium', note: 'Wood deck of 4 by 8 ft sheets.' }
  if (kind === 'concrete') return { wood: false, known: true, confidence: 'none', note: 'A concrete roof’s joints depend on the slab.' }
  if (kind && METAL_KINDS.includes(kind)) return { wood: false, known: true, confidence: 'none', note: 'A metal roof usually sits on purlins or a steel deck, with no 4 by 8 ft sheets to count.' }
  if (kind === 'wood-deck') return { wood: true, known: true, confidence: 'medium', note: 'Wood deck of 4 by 8 ft sheets.' }
  // Not given: assume 4 by 8 ft wood sheets, but only as a hint. Older homes can have plank decks with far
  // more joints; commercial decks are often steel or concrete.
  return inputs.application === 'residential'
    ? { wood: true, known: false, confidence: 'low', note: 'Assumed a deck of 4 by 8 ft wood sheets; older homes can have plank decks with many more joints, so check.' }
    : { wood: true, known: false, confidence: 'low', note: 'Assumed a deck of 4 by 8 ft wood sheets; commercial decks are often steel or concrete, so check.' }
}

function predictFlat(inputs: SeamPredictionInputs): SeamPrediction {
  const area = positive(inputs.sqft)
  if (area == null) return cannotPredict('unknown', 'The roof’s square feet are needed to estimate its seams.')
  const outline = up(4 * Math.sqrt(area))
  const kind = classifyRoofType(inputs.roofType)
  const typeRule = kind ? FLAT_ROOF_RULES[kind] : null
  const wood = FLAT_ROOF_RULES['wood-deck']
  const roofTypeMissing = typeRule
    ? `We can’t estimate seams on a ${typeRule.label} roof.`
    : (inputs.roofType ?? '').trim()
      ? 'We can’t estimate seams on this roof type.'
      : 'We can’t estimate seams without the roof type.'

  if (inputs.installMethod === 'direct-to-deck') {
    const deck = deckRule(inputs, kind)
    if (!deck.wood) return cannotPredict('flat-deck', 'We can’t estimate seams on this deck.', [deck.note])
    const joints = woodDeckJointFt(area)
    const linearFt = up(joints)
    return {
      count: null,
      linearFt,
      seamLengthFt: null,
      range: { low: down(joints * (wood.low / WOOD_DECK_FT_PER_SQFT)), high: up(joints * (wood.high / WOOD_DECK_FT_PER_SQFT)) },
      edgeFt: outline,
      confidence: deck.confidence,
      suggestion: suggestionFor(deck.confidence, 'flat-deck', linearFt),
      rule: 'flat-deck',
      explanation:
        linearFt > 0
          ? deck.known
            ? `${article(area, `${sqftText(area)} wood deck`, true)} has about ${ft(linearFt)} of seams where its 4 by 8 ft sheets meet.`
            : `If the deck is 4 by 8 ft wood sheets, ${article(area, `${sqftText(area)} deck`)} has about ${ft(linearFt)} of seams where they meet.`
          : `${article(area, `${sqftText(area)} deck`, true)} is about one 4 by 8 ft sheet, with no seams between sheets.`,
      assumptions: [deck.note, `The roof’s outline (about ${ft(outline)} if it’s square) is counted separately.`],
    }
  }

  if (inputs.installMethod === 'hybrid') {
    const stripped = positive(inputs.directToDeckSqft)
    if (stripped == null) return cannotPredict('flat-hybrid', 'How many square feet go direct to deck is needed to estimate the seams.')
    if (stripped >= area || kind === 'wood-deck') return predictFlat({ ...inputs, installMethod: 'direct-to-deck' })
    if (!typeRule || typeRule.ftPerSqft == null) return cannotPredict('flat-hybrid', roofTypeMissing, typeRule ? [ruleNote(typeRule)] : [])
    const deck = deckRule(inputs, kind)
    if (!deck.wood) return cannotPredict('flat-hybrid', 'We can’t estimate seams on this deck.', [deck.note])
    const kept = area - stripped
    const transition = 4 * Math.sqrt(stripped)
    const deckFt = woodDeckJointFt(stripped)
    const linearFt = up(kept * typeRule.ftPerSqft + deckFt + transition)
    const confidence = weaker(typeRule.confidence, deck.confidence)
    const keptPart = typeRule.ftPerSqft > 0 ? `the ${typeRule.label} roof’s laps on the ${sqftText(kept)} that stays, ` : `no field seams on the ${sqftText(kept)} of ${typeRule.label} that stays, `
    return {
      count: null,
      linearFt,
      seamLengthFt: null,
      range: {
        low: down(kept * typeRule.low + deckFt * (wood.low / WOOD_DECK_FT_PER_SQFT) + transition),
        high: up(kept * typeRule.high + deckFt * (wood.high / WOOD_DECK_FT_PER_SQFT) + transition),
      },
      edgeFt: up(transition),
      confidence,
      suggestion: suggestionFor(confidence, 'flat-hybrid', linearFt),
      rule: 'flat-hybrid',
      explanation: `About ${ft(linearFt)} of seams if every one is patched: ${keptPart}the wood joints on the ${sqftText(stripped)} going direct to deck, and the line where they meet.`,
      assumptions: [ruleNote(typeRule), deck.note, 'The stripped part is taken as a square patch; along an edge, its line to the old roof is shorter.'],
    }
  }

  if (inputs.installMethod !== 'over-existing') return cannotPredict('unknown', 'We can’t estimate seams for this kind of install.')

  // Over the existing roof.
  if (!typeRule || typeRule.ftPerSqft == null) {
    return cannotPredict(
      'flat-seams',
      roofTypeMissing,
      typeRule ? [ruleNote(typeRule)] : [],
      typeRule ? { low: down(area * typeRule.low), high: up(area * typeRule.high) } : null,
    )
  }
  // A bare wood roof is a wood deck, whatever the install is called.
  if (kind === 'wood-deck') return predictFlat({ ...inputs, installMethod: 'direct-to-deck' })
  const linearFt = up(area * typeRule.ftPerSqft)
  return {
    count: null,
    linearFt,
    seamLengthFt: null,
    range: { low: down(area * typeRule.low), high: up(area * typeRule.high) },
    edgeFt: outline,
    confidence: typeRule.confidence,
    suggestion: suggestionFor(typeRule.confidence, 'flat-seams', linearFt),
    rule: 'flat-seams',
    explanation:
      linearFt > 0
        ? `${article(area, `${sqftText(area)} ${typeRule.label} roof`, true)} has about ${ft(linearFt)} of seams if every one is patched: ${typeRule.basis}.`
        : `${/^[aeiou]/i.test(typeRule.label) ? 'An' : 'A'} ${typeRule.label} roof usually has no field seams to patch: ${typeRule.basis}.`,
    assumptions: [
      ruleNote(typeRule),
      `Edges, parapets and curbs (about ${ft(outline)} of outline if it’s square) aren’t included.`,
      ...(linearFt > 0 ? [] : [PATCH_NOT_ONLY_SEAMS]),
    ],
  }
}

// ─── The prediction ──────────────────────────────────────────────────────

/** A roof's seams from what the builder already knows, with how far to trust it. Pure. */
export function predictSeams(inputs: SeamPredictionInputs): SeamPrediction {
  // An install method this prototype doesn't know (a later rename, a typo) is never guessed at.
  if (!SEAM_INSTALL_METHODS.includes(inputs.installMethod)) return cannotPredict('unknown', 'We can’t estimate seams for this kind of install.')
  // Likewise an application it doesn't know (Transportation, a typo) isn't treated as a flat roof.
  if (!SEAM_APPLICATIONS.includes(inputs.application)) return cannotPredict('unknown', 'We can’t estimate seams for this kind of roof.')
  if (inputs.application === 'rv') return predictRv(inputs)
  return predictFlat(inputs)
}
