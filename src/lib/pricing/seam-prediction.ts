// Seam prediction: a RESEARCH PROTOTYPE, not used by any page yet. It guesses
// a roof's seams from what the quote builders already ask (what's being
// sealed, how it's installed, the RV's length or the roof's square feet,
// and the roof type when there is one), so the "How many feet of seams?"
// question could be filled in instead of asked. The research behind every
// number is in docs/pricing/seam-prediction.md; tests in
// tests/pricing/seam-prediction.test.mjs.
//
// PURE (no I/O, no clock, inputs never changed), like engine.ts. Its
// linearFt is what the engine calls seamsFt (Crazy Patch gallons =
// ceil(seamsFt / patchFtPerGallon)). Nothing here is wired into the engine
// or the builders: hybrid installs are being added to the engine separately,
// and "hybrid" is accepted here as a plain string so this file works before
// and after that change.
//
// The rules:
//
//   RV, over an existing roof: the front and rear caps, 2 seams, each the
//     roof's width (RV_ROOF_WIDTH_FT, 8 ft; 8.5 ft for a wide body).
//     2 x 8 = 16 ft, one gallon of Crazy Patch: what every over-existing RV
//     kit ships at every size.
//
//   RV, direct to deck: Lee's rule from the 2026-12-08 meeting, one seam
//     every 4 ft of the RV's length, rounded down:
//       seams = floor(length / 4), at least the 2 caps
//       feet  = seams x width
//     Decks are 4 ft plywood or OSB sheets laid across the roof, joined on a
//     rafter (Jayco/Entegra bulletin 24-005: ten 48 x 90.25 in sheets
//     numbered front to back). Counting from the overall length absorbs the
//     tongue, bumper and cap overhangs, and the count includes the joints at
//     the caps. Checked against the six Direct-to-Deck RV kit sizes: the
//     Crazy Patch gallons match at the top of every size, and seams plus the
//     roof's outline (edgeFt) match the kits' Crazy Tape within one 25 ft
//     roll. Typical error: about -2 to +1 seams.
//
//   RV, hybrid (part direct to deck): the joints in the stripped part, the
//     line where it meets the old roof, and the far cap:
//       seams = min(direct-to-deck count, ceil(stripped feet / 4) + 2)
//
//   Flat roofs (commercial, residential), over an existing roof: field seams
//     by roof type, linear feet per square foot from roll and panel widths
//     and their laps (FLAT_ROOF_RULES below). Mod bit and exposed-fastener
//     metal are fairly fixed; single-ply varies about 2x with roll width;
//     some types can't be predicted at all. There is no count for flat roofs:
//     their seams are lines of any length.
//
//   Flat roofs, direct to deck: a wood deck of 4 x 8 ft sheets has
//     3/8 ft of joint per square foot, less half the outline (its edge sheets
//     have no neighbour). Concrete, steel and gypsum decks can't be predicted.
//
//   Flat roofs, hybrid: the existing roof's seams on the part kept, the wood
//     deck's joints on the part stripped, and the stripped part's outline
//     where new meets old.
//
// What the prediction is worth: confidence 'high' or 'medium' means the
// builder could fill the number in (suggestion 'hide' or 'prefill'); 'low'
// means show it only as a hint and still ask; 'none' means ask.

import { RV_ROOF_WIDTH_FT } from './engine'
import type { Application, InstallMethod } from './types'

/** Width of a wide-body RV's roof seam, in feet (102 in body; the meeting's "8 and a half feet"). */
export const WIDE_BODY_SEAM_FT = 8.5
/** The narrowest RV deck seam documented (Entegra's 90.25 in deck on a 101 in coach). */
export const NARROW_SEAM_FT = 7.5
/** A plywood or OSB sheet's width: RV deck seams repeat every this many feet. */
export const DECK_SHEET_FT = 4
/** Joint per square foot of a deck of 4 x 8 ft sheets: each 32 sq ft sheet shares half its 24 ft outline, 12 ft. */
export const WOOD_DECK_FT_PER_SQFT = 0.375
/** The engine's RV lengths (parseRoofInputs takes 5 to 60 ft). */
const RV_MIN_FT = 5
const RV_MAX_FT = 60
/** Under this, an "RV length" is probably its width or a typo (25 of 242 leads say 8 ft). */
const RV_SHORT_FT = 10

/** The engine's install methods, plus hybrid (part direct to deck, part over the existing roof). */
export type SeamInstallMethod = InstallMethod | 'hybrid'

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
  /** Linear feet of seam for Crazy Patch, whole feet: the engine's seamsFt. Null when it can't be predicted. */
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
  /** One plain sentence on where the number comes from, for a "?" note or a staff hint. */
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
  confidence: SeamConfidence
  /** Why, in one line (the arithmetic is in the report). */
  basis: string
}

/**
 * Field seams per square foot by roof type, from roll and panel widths and
 * their laps: side seams = 1 / (width - side lap), end laps = 1 / (length -
 * end lap). Sources and arithmetic: docs/pricing/seam-prediction.md.
 */
export const FLAT_ROOF_RULES: Record<FlatRoofKind, FlatRoofRule> = {
  'modified-bitumen': { label: 'modified bitumen', ftPerSqft: 0.365, low: 0.33, high: 0.4, confidence: 'medium', basis: 'rolls are about 3 ft 3 in by 33 ft, so a side lap about every 3 ft plus an end lap every 32 ft' },
  'metal-r-panel': { label: 'R-panel metal', ftPerSqft: 0.35, low: 0.33, high: 0.4, confidence: 'medium', basis: 'panels cover 3 ft, so a side lap every 3 ft, plus end laps on long runs' },
  'metal-corrugated': { label: 'corrugated metal', ftPerSqft: 0.6, low: 0.5, high: 0.65, confidence: 'low', basis: 'sheets cover about 2 ft (21 to 24 in), so a side lap about every 2 ft' },
  'metal-standing-seam': { label: 'standing seam metal', ftPerSqft: 0, low: 0, high: 1, confidence: 'low', basis: 'raised seams usually need no treatment; if every seam is treated, 12 to 24 in apart' },
  metal: { label: 'metal', ftPerSqft: 0.35, low: 0, high: 0.6, confidence: 'low', basis: 'most metal roofs we coat are 3 ft R-panel; corrugated has more laps, standing seam usually none' },
  'tpo-pvc': { label: 'TPO or PVC', ftPerSqft: 0.12, low: 0.09, high: 0.23, confidence: 'low', basis: 'rolls are 5 to 12 ft wide (10 ft is common), lapped about 6 in' },
  epdm: { label: 'EPDM', ftPerSqft: 0.07, low: 0.03, high: 0.12, confidence: 'low', basis: 'sheets are 10 to 50 ft wide, so seams are far apart and vary a lot' },
  'built-up': { label: 'built-up', ftPerSqft: 0, low: 0, high: 0.05, confidence: 'low', basis: 'gravel or flood-coated built-up roofs have no field seams to treat' },
  foam: { label: 'spray foam', ftPerSqft: 0, low: 0, high: 0, confidence: 'medium', basis: 'spray foam is seamless; only its edges and penetrations get detail work' },
  concrete: { label: 'concrete', ftPerSqft: null, low: 0.01, high: 0.2, confidence: 'none', basis: 'joint spacing depends on the slab and its design; there is no standard' },
  'wood-deck': { label: 'wood deck', ftPerSqft: WOOD_DECK_FT_PER_SQFT, low: 0.3, high: 0.4, confidence: 'medium', basis: 'plywood and OSB come in 4 by 8 ft sheets' },
}

/** Patterns over the roof type text, most specific first. Matches the contractor ROOF_TYPES and the RV application's types. */
const ROOF_TYPE_PATTERNS: Array<[RegExp, FlatRoofKind]> = [
  [/standing[\s-]*seam/, 'metal-standing-seam'],
  [/\br[\s-]*panel|\bpbr\b|exposed[\s-]*fasten|screw[\s-]*down/, 'metal-r-panel'],
  [/corrugat/, 'metal-corrugated'],
  [/mod(ified)?[\s-]*bit|\bsbs\b|\bapp\b|torch/, 'modified-bitumen'],
  [/\btpo\b|\bpvc\b|vinyl|single[\s-]*ply|thermoplastic/, 'tpo-pvc'],
  [/epdm|rubber/, 'epdm'],
  [/built[\s-]*up|\bbur\b|gravel|\btar\b/, 'built-up'],
  [/foam|\bspf\b/, 'foam'],
  [/concrete/, 'concrete'],
  [/plywood|\bosb\b|\bwood\b|lauan|luan/, 'wood-deck'],
  [/metal|steel|\btin\b|alumin|galvan/, 'metal'],
]

/** The flat roof rule a roof type points to, or null ("Flat / low slope", "Other", blank...). */
export function classifyRoofType(roofType: string | null | undefined): FlatRoofKind | null {
  const text = (roofType ?? '').toLowerCase().trim()
  if (!text) return null
  return ROOF_TYPE_PATTERNS.find(([re]) => re.test(text))?.[1] ?? null
}

/** RV roofs with no wood deck to strip to: aluminum or fiberglass skins, one-piece composite roofs. */
const NO_WOOD_DECK = /alumin|fiberglass|fibreglass|composite|azdel|one[\s-]*piece|molded|moulded|metal/

// ─── Helpers ─────────────────────────────────────────────────────────────

/** Whole feet up or down, ignoring floating-point dust (10,000 x 0.07 is 700.0000000000001). */
const up = (n: number) => Math.ceil(Math.round(n * 1e6) / 1e6)
const down = (n: number) => Math.floor(Math.round(n * 1e6) / 1e6)

const ft = (n: number) => `${Math.round(n).toLocaleString('en-US')} ft`
const sqftText = (n: number) => `${Math.round(n).toLocaleString('en-US')} sq ft`
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** A positive finite number, or null. */
function positive(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}

/** The more cautious of two confidences. */
function weaker(a: SeamConfidence, b: SeamConfidence): SeamConfidence {
  const order: SeamConfidence[] = ['none', 'low', 'medium', 'high']
  return order[Math.min(order.indexOf(a), order.indexOf(b))]
}

function suggestionFor(confidence: SeamConfidence, rule: SeamRule): SeamSuggestion {
  if (confidence === 'high') return rule === 'rv-caps' ? 'hide' : 'prefill'
  return confidence === 'medium' ? 'prefill' : 'ask'
}

function cannotPredict(rule: SeamRule, explanation: string, assumptions: string[] = [], range: SeamPrediction['range'] = null): SeamPrediction {
  return { count: null, linearFt: null, seamLengthFt: null, range, edgeFt: null, confidence: 'none', suggestion: 'ask', rule, explanation, assumptions }
}

/** "Modified bitumen: rolls are about 3 ft 3 in…" */
function ruleNote(rule: FlatRoofRule): string {
  return `${rule.label[0].toUpperCase()}${rule.label.slice(1)}: ${rule.basis}.`
}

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
    return {
      count: 2,
      linearFt,
      seamLengthFt: seamFt,
      range: { low: down(2 * lowSeamFt), high: up(2 * highSeamFt) },
      edgeFt: null,
      confidence: 'high',
      suggestion: 'hide',
      rule: 'rv-caps',
      explanation: `Over an existing roof, an RV has 2 seams to patch, the front and rear caps: ${ft(linearFt)} in all.`,
      assumptions: ['The old membrane stays, so its own joints stay sealed underneath.', widthNote],
    }
  }

  if (length == null || length < RV_MIN_FT || length > RV_MAX_FT) {
    return cannotPredict('unknown', 'Enter the RV’s length to estimate its seams.', [`RV lengths from ${RV_MIN_FT} to ${RV_MAX_FT} ft.`])
  }

  const roofType = (inputs.roofType ?? '').toLowerCase()
  const noWoodDeck = NO_WOOD_DECK.test(roofType)
  const fullCount = rvDeckSeamCount(length)

  if (method === 'hybrid') {
    const stripped = positive(inputs.directToDeckFt)
    if (stripped == null) {
      return cannotPredict('rv-hybrid', 'Enter how many feet go direct to deck to estimate the seams.', [widthNote], {
        low: down(2 * lowSeamFt),
        high: up((fullCount + 1) * highSeamFt),
      })
    }
    if (stripped >= length) return predictRv({ ...inputs, installMethod: 'direct-to-deck' })
    const count = Math.min(fullCount, up(stripped / DECK_SHEET_FT) + 2)
    let confidence: SeamConfidence = noWoodDeck ? 'low' : 'medium'
    if (length < RV_SHORT_FT) confidence = 'low'
    const linearFt = up(count * seamFt)
    return {
      count,
      linearFt,
      seamLengthFt: seamFt,
      range: { low: down(Math.max(2, count - 1) * lowSeamFt), high: up((count + 1) * highSeamFt) },
      edgeFt: up(2 * stripped + seamFt),
      confidence,
      suggestion: suggestionFor(confidence, 'rv-hybrid'),
      rule: 'rv-hybrid',
      explanation: `With ${ft(stripped)} of a ${ft(length)} RV going direct to deck, expect about ${plural(count, 'seam')}: the joints in the bare wood (one every ${DECK_SHEET_FT} ft), the line where it meets the old roof, and the far cap. That’s ${ft(linearFt)}.`,
      assumptions: [
        'The stripped part runs from the front or the rear cap; a strip in the middle has one more seam.',
        widthNote,
        ...(noWoodDeck ? [`“${inputs.roofType}” may not have a plywood deck, so the 4 ft rule may not hold.`] : []),
      ],
    }
  }

  // Direct to deck: Lee's rule.
  let confidence: SeamConfidence = 'medium'
  const assumptions = [
    `Plywood and OSB decks are 4 ft sheets laid across the roof, so there’s a seam about every ${DECK_SHEET_FT} ft of length.`,
    'Counted from the overall length (bumper to bumper), which also covers the joints at the front and rear caps.',
    widthNote,
  ]
  if (noWoodDeck) {
    confidence = 'low'
    assumptions.push(`“${inputs.roofType}” may not have a plywood deck (aluminum, fiberglass and one-piece composite roofs don’t), so the 4 ft rule may not hold.`)
  }
  if (length < RV_SHORT_FT) {
    confidence = 'low'
    assumptions.push(`${ft(length)} is short for an RV: check it’s the length, not the width.`)
  }
  const linearFt = up(fullCount * seamFt)
  return {
    count: fullCount,
    linearFt,
    seamLengthFt: seamFt,
    range: { low: down(Math.max(2, fullCount - 2) * lowSeamFt), high: up((fullCount + 1) * highSeamFt) },
    edgeFt: up(2 * length + 2 * seamFt),
    confidence,
    suggestion: suggestionFor(confidence, 'rv-deck'),
    rule: 'rv-deck',
    explanation: `A ${ft(length)} RV stripped to the deck has about ${plural(fullCount, 'seam')}, one every ${DECK_SHEET_FT} ft where the plywood sheets meet, each about ${ft(seamFt)} across: ${ft(linearFt)} in all.`,
    assumptions,
  }
}

// ─── Flat roofs ──────────────────────────────────────────────────────────

/** The deck under a flat roof going direct to deck: a rule, or why there isn't one. */
function deckRule(inputs: SeamPredictionInputs): { kind: FlatRoofKind | null; confidence: SeamConfidence; note: string } {
  const deck = (inputs.deck ?? '').toLowerCase().trim()
  if (/concrete/.test(deck)) return { kind: 'concrete', confidence: 'none', note: 'A concrete deck’s joints depend on the slab.' }
  if (/steel|metal|gypsum/.test(deck)) return { kind: null, confidence: 'none', note: `A ${inputs.deck} deck has no 4 by 8 ft sheet pattern to count.` }
  if (/wood|plywood|osb/.test(deck)) return { kind: 'wood-deck', confidence: 'medium', note: 'Wood deck of 4 by 8 ft sheets.' }
  // Not given: homes have wood decks; commercial decks are often steel or concrete.
  return inputs.application === 'residential'
    ? { kind: 'wood-deck', confidence: 'medium', note: 'Assumed a wood deck of 4 by 8 ft sheets (usual on homes).' }
    : { kind: 'wood-deck', confidence: 'low', note: 'Assumed a wood deck of 4 by 8 ft sheets; commercial decks are often steel or concrete, so check.' }
}

function predictFlat(inputs: SeamPredictionInputs): SeamPrediction {
  const area = positive(inputs.sqft)
  if (area == null) return cannotPredict('unknown', 'Enter the roof’s square feet to estimate its seams.')
  const outline = up(4 * Math.sqrt(area))
  const kind = classifyRoofType(inputs.roofType)
  const typeRule = kind ? FLAT_ROOF_RULES[kind] : null

  if (inputs.installMethod === 'direct-to-deck') {
    const deck = deckRule(inputs)
    if (deck.kind !== 'wood-deck') {
      return cannotPredict('flat-deck', 'We can’t estimate seams on this deck. Ask how many feet of seams there are.', [deck.note])
    }
    const linearFt = up(woodDeckJointFt(area))
    const rule = FLAT_ROOF_RULES['wood-deck']
    return {
      count: null,
      linearFt,
      seamLengthFt: null,
      range: { low: down(woodDeckJointFt(area) * (rule.low / WOOD_DECK_FT_PER_SQFT)), high: up(woodDeckJointFt(area) * (rule.high / WOOD_DECK_FT_PER_SQFT)) },
      edgeFt: outline,
      confidence: deck.confidence,
      suggestion: suggestionFor(deck.confidence, 'flat-deck'),
      rule: 'flat-deck',
      explanation: `A ${sqftText(area)} wood deck has about ${ft(linearFt)} of seams where its 4 by 8 ft sheets meet.`,
      assumptions: [deck.note, `The roof’s outline (about ${ft(outline)} if it’s square) is counted separately.`],
    }
  }

  if (inputs.installMethod === 'hybrid') {
    const stripped = positive(inputs.directToDeckSqft)
    if (stripped == null) return cannotPredict('flat-hybrid', 'Enter how many square feet go direct to deck to estimate the seams.')
    if (stripped >= area) return predictFlat({ ...inputs, installMethod: 'direct-to-deck' })
    if (!typeRule || typeRule.ftPerSqft == null) {
      return cannotPredict('flat-hybrid', 'We need the roof type to estimate the seams on the part that stays. Ask how many feet of seams there are.')
    }
    const deck = deckRule(inputs)
    if (deck.kind !== 'wood-deck') {
      return cannotPredict('flat-hybrid', 'We can’t estimate seams on this deck. Ask how many feet of seams there are.', [deck.note])
    }
    const kept = area - stripped
    const transition = 4 * Math.sqrt(stripped)
    const deckFt = woodDeckJointFt(stripped)
    const wood = FLAT_ROOF_RULES['wood-deck']
    const linearFt = up(kept * typeRule.ftPerSqft + deckFt + transition)
    const confidence = weaker(typeRule.confidence, deck.confidence)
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
      suggestion: suggestionFor(confidence, 'flat-hybrid'),
      rule: 'flat-hybrid',
      explanation: `About ${ft(linearFt)} of seams: the ${typeRule.label} roof’s laps on the ${sqftText(kept)} that stays, the wood joints on the ${sqftText(stripped)} going direct to deck, and the line where they meet.`,
      assumptions: [ruleNote(typeRule), deck.note, 'The stripped part is taken as a square patch; along an edge, its line to the old roof is shorter.'],
    }
  }

  // Over the existing roof.
  if (!typeRule || typeRule.ftPerSqft == null) {
    return cannotPredict(
      'flat-seams',
      typeRule ? `We can’t estimate seams on a ${typeRule.label} roof. Ask how many feet of seams there are.` : 'We need the roof type to estimate the seams. Ask how many feet of seams there are.',
      typeRule ? [ruleNote(typeRule)] : [],
      typeRule ? { low: down(area * typeRule.low), high: up(area * typeRule.high) } : null,
    )
  }
  const linearFt = up(area * typeRule.ftPerSqft)
  return {
    count: null,
    linearFt,
    seamLengthFt: null,
    range: { low: down(area * typeRule.low), high: up(area * typeRule.high) },
    edgeFt: outline,
    confidence: typeRule.confidence,
    suggestion: suggestionFor(typeRule.confidence, 'flat-seams'),
    rule: 'flat-seams',
    explanation:
      linearFt > 0
        ? `A ${sqftText(area)} ${typeRule.label} roof has about ${ft(linearFt)} of seams: ${typeRule.basis}.`
        : `A ${typeRule.label} roof usually has no field seams to patch: ${typeRule.basis}.`,
    assumptions: [ruleNote(typeRule), `Edges, parapets and curbs (about ${ft(outline)} of outline if it’s square) aren’t included.`],
  }
}

// ─── The prediction ──────────────────────────────────────────────────────

/** A roof's seams from what the builder already knows, with how far to trust it. Pure. */
export function predictSeams(inputs: SeamPredictionInputs): SeamPrediction {
  if (inputs.application === 'rv') return predictRv(inputs)
  return predictFlat(inputs)
}
