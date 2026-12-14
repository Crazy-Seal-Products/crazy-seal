/**
 * Cleaning a prospect list's rows (scripts/import-prospects.mjs): fixing garbled characters,
 * reading the state and ZIP out of an address, phone numbers, emails and contact ranks.
 * Plain functions with no imports, so the import script can load this file with Node as is.
 */

// ─── Garbled characters ("Abeâ€™s Roofing" for "Abe’s Roofing") ─────────────────────────────

/** Windows-1252's characters for the bytes 0x80–0x9F (where it differs from Latin-1). */
const CP1252: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
  '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
}

const GARBLED = /[ÂÃâ][\u0080-¿€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/

/**
 * Text that was UTF-8 read as Windows-1252 turned back into what it said. Only touches text that
 * looks garbled, and leaves it as it was when it doesn't turn back cleanly.
 */
export function fixGarbled(text: string): string {
  if (!text || !GARBLED.test(text)) return text
  const bytes: number[] = []
  for (const ch of text) {
    const code = ch.codePointAt(0)!
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff) || (code >= 0x80 && code <= 0x9f)) bytes.push(code)
    else if (CP1252[ch] !== undefined) bytes.push(CP1252[ch])
    else return text
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes)).replace(/ | /g, ' ')
  } catch {
    return text
  }
}

/** Squeezed spaces, garbled characters fixed, '' for nothing. */
export function clean(value: unknown): string {
  if (value == null) return ''
  return fixGarbled(String(value)).replace(/\s+/g, ' ').trim()
}

// ─── States, addresses ───────────────────────────────────────────────────────────────────────

export const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
  DC: 'Washington, D.C.', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas',
  KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi',
  MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York',
  NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington',
  WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico', VI: 'U.S. Virgin Islands', GU: 'Guam',
}

export function isState(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(STATE_NAMES, code)
}

const TERRITORIES: [RegExp, string][] = [
  [/puerto rico$/i, 'PR'],
  [/(u\.?s\.? )?virgin islands$/i, 'VI'],
  [/guam$/i, 'GU'],
]

/** "sunnyvale" → "Sunnyvale", "st. paul" → "St. Paul". Leaves mixed-case words alone. */
export function titleCase(text: string): string {
  if (!text || text !== text.toLowerCase()) return text
  return text.replace(/(^|[\s\-/.(])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())
}

export interface ParsedAddress {
  address: string | null
  city: string | null
  state: string | null
  zip: string | null
}

/**
 * The state, ZIP and city from an address the list wrote as "street, city, ST 12345" (or
 * "city, ST", or "…, 00921, Puerto Rico"). Opening hours that landed in the column are dropped.
 */
export function parseAddress(raw: string): ParsedAddress {
  const written = clean(raw)
  // "605 e central, lorena, tx 76655" → "605 E Central, Lorena, TX 76655".
  const text =
    written && written === written.toLowerCase()
      ? titleCase(written).replace(/,\s*([A-Za-z]{2})(\s+\d{5}(?:-\d{4})?)?\s*$/, (_, st: string, zip?: string) => `, ${st.toUpperCase()}${zip ?? ''}`)
      : written
  if (!text || /^(opens|closes|closed|open 24)/i.test(text)) return { address: null, city: null, state: null, zip: null }
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean)
  const last = parts.at(-1) ?? ''
  for (const [re, code] of TERRITORIES) {
    if (re.test(last)) {
      const zip = parts.map((p) => /\b(\d{5})\b/.exec(p)?.[1]).filter(Boolean).at(-1) ?? null
      const cityPart = parts.length >= 3 ? parts.at(-3) : null
      const city = cityPart && !/\d/.test(cityPart) ? titleCase(cityPart) : null
      return { address: text, city, state: code, zip }
    }
  }
  const m = /^([A-Za-z]{2})(?:\s+(\d{5})(?:-\d{4})?)?$/.exec(last)
  if (m && isState(m[1].toUpperCase()) && parts.length >= 2) {
    const cityPart = parts.at(-2)!
    return { address: text, city: /\d/.test(cityPart) ? null : titleCase(cityPart), state: m[1].toUpperCase(), zip: m[2] ?? null }
  }
  return { address: text, city: null, state: null, zip: null }
}

// ─── Phones ─────────────────────────────────────────────────────────────────────────────────

/** "(347) 698-0360" for any US number with or without the 1; anything else as written. */
export function formatPhone(raw: string): string | null {
  const text = clean(raw)
  if (!text) return null
  let digits = text.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1)
  if (digits.length !== 10) return text
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`
}

/** Area codes by state (and DC, Puerto Rico, the Virgin Islands and Guam). */
const AREA_CODES: Record<string, string> = {
  AL: '205 251 256 334 659 938', AK: '907', AZ: '480 520 602 623 928', AR: '327 479 501 870',
  CA: '209 213 279 310 323 341 350 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 747 760 805 818 820 831 840 858 909 916 925 949 951',
  CO: '303 719 720 970 983', CT: '203 475 860 959', DE: '302', DC: '202 771',
  FL: '239 305 321 324 352 386 407 448 561 645 656 689 727 728 754 772 786 813 850 863 904 941 954',
  GA: '229 404 470 478 678 706 762 770 912 943', HI: '808', ID: '208 986',
  IL: '217 224 309 312 331 447 464 618 630 708 730 773 779 815 847 861 872', IN: '219 260 317 463 574 765 812 930',
  IA: '319 515 563 641 712', KS: '316 620 785 913', KY: '270 364 502 606 859', LA: '225 318 337 504 985', ME: '207',
  MD: '227 240 301 410 443 667', MA: '339 351 413 508 617 774 781 857 978', MI: '231 248 269 313 517 586 616 679 734 810 906 947 989',
  MN: '218 320 507 612 651 763 924 952', MS: '228 601 662 769', MO: '235 314 417 557 573 636 660 816 975', MT: '406',
  NE: '308 402 531', NV: '702 725 775', NH: '603', NJ: '201 551 609 640 732 848 856 862 908 973', NM: '505 575',
  NY: '212 315 329 332 347 363 516 518 585 607 624 631 646 680 716 718 838 845 914 917 929 934',
  NC: '252 336 472 704 743 828 910 919 980 984', ND: '701', OH: '216 220 234 283 326 330 380 419 436 440 513 567 614 740 937',
  OK: '405 539 572 580 918', OR: '458 503 541 971', PA: '215 223 267 272 412 445 484 570 582 610 717 724 814 835 878', RI: '401',
  SC: '803 821 839 843 854 864', SD: '605', TN: '423 615 629 731 865 901 931',
  TX: '210 214 254 281 325 346 361 409 430 432 469 512 682 713 726 737 806 817 830 832 903 915 936 940 945 956 972 979',
  UT: '385 435 801', VT: '802', VA: '276 434 540 571 686 703 757 804 826 948', WA: '206 253 360 425 509 564', WV: '304 681',
  WI: '262 274 353 414 534 608 715 920', WY: '307', PR: '787 939', VI: '340', GU: '671',
}

const STATE_BY_AREA: Map<string, string> = new Map(Object.entries(AREA_CODES).flatMap(([state, codes]) => codes.split(' ').map((c) => [c, state] as [string, string])))

/** The state a US phone number's area code belongs to, or null. */
export function stateFromPhone(raw: string | null | undefined): string | null {
  let digits = String(raw ?? '').replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1)
  if (digits.length !== 10) return null
  return STATE_BY_AREA.get(digits.slice(0, 3)) ?? null
}

// ─── Websites ───────────────────────────────────────────────────────────────────────────────

/** A website address that opens: http(s) only, with a host. */
export function cleanWebsite(raw: string): string | null {
  const text = clean(raw)
  if (!text) return null
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname.includes('.')) return null
    return url.href
  } catch {
    return null
  }
}

/** "www.abcroofing.com" → "abcroofing.com". */
export function cleanDomain(raw: string, website: string | null): string | null {
  const text = clean(raw).toLowerCase().replace(/^www\./, '')
  if (text && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(text)) return text
  if (!website) return null
  try {
    return new URL(website).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return null
  }
}

/** Email domains anyone can sign up for: a contractor with one of these doesn't share a company with another. */
export const FREE_MAIL = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com', 'icloud.com', 'msn.com', 'live.com', 'comcast.net', 'att.net',
  'sbcglobal.net', 'verizon.net', 'me.com', 'ymail.com', 'bellsouth.net', 'cox.net', 'charter.net', 'protonmail.com', 'mail.com',
])

// ─── Contacts ───────────────────────────────────────────────────────────────────────────────

/** "6 manager / supervisor" → 6. */
export function parseLevel(raw: string): number | null {
  const m = /^\s*(\d)\b/.exec(String(raw ?? ''))
  return m ? Number(m[1]) : null
}

/** The list's email_category as what the address is: a person's work mailbox, a shared inbox, or a personal (Gmail-type) one. */
export function emailKind(category: string, type: string): 'work' | 'shared' | 'personal' | null {
  const c = clean(category).toLowerCase()
  if (c === 'business') return 'work'
  if (c === 'company') return 'shared'
  if (c === 'personal') return 'personal'
  const t = clean(type).toLowerCase()
  if (t === 'generic') return 'shared'
  if (t === 'personal') return 'work'
  return null
}

export function linkedinMatch(raw: string): string | null {
  const t = clean(raw).toLowerCase()
  if (!t) return null
  if (t.startsWith('domain')) return 'domain'
  if (t.startsWith('exact')) return 'exact_name'
  if (t.includes('canonical')) return 'canonical_name'
  return t.slice(0, 40)
}

/** A profile address that opens on LinkedIn, or null. */
export function cleanLinkedin(raw: string): string | null {
  const text = clean(raw)
  if (!text) return null
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return null
    url.protocol = 'https:'
    return url.href
  } catch {
    return null
  }
}

export interface ContactRow {
  full_name: string | null
  position: string | null
  level: number | null
  email: string | null
  email_kind: 'work' | 'shared' | 'personal' | null
  linkedin_url: string | null
  linkedin_match: string | null
  source: string | null
}

/** What makes a contact the same row on the next import: the email, else the profile, else the name and title. */
export function contactKey(c: ContactRow): string | null {
  if (c.email) return c.email.toLowerCase()
  if (c.linkedin_url) return `li:${c.linkedin_url.toLowerCase().replace(/\/+$/, '')}`
  if (c.full_name) return `name:${c.full_name.toLowerCase()}|${(c.position ?? '').toLowerCase()}`
  return null
}

const EMAIL_ORDER = { work: 0, personal: 1, shared: 2 } as const

/**
 * Contacts best first: people before inboxes, then owners and presidents (level 1, 2), VPs,
 * directors, managers, other staff; then a person's own mailbox over a personal or shared one;
 * then ones with a LinkedIn profile.
 */
export function compareContacts(a: ContactRow, b: ContactRow): number {
  const named = Number(!a.full_name) - Number(!b.full_name)
  if (named) return named
  const level = (a.level ?? 9) - (b.level ?? 9)
  if (level) return level
  const mail = (a.email_kind ? EMAIL_ORDER[a.email_kind] : 3) - (b.email_kind ? EMAIL_ORDER[b.email_kind] : 3)
  if (mail) return mail
  const li = Number(!a.linkedin_url) - Number(!b.linkedin_url)
  if (li) return li
  return (a.full_name ?? a.email ?? '').localeCompare(b.full_name ?? b.email ?? '')
}

/** An owner, partner, president or other C-level, or a VP (levels 1 to 3). */
export function isDecisionMaker(c: Pick<ContactRow, 'level'>): boolean {
  return c.level != null && c.level <= 3
}
