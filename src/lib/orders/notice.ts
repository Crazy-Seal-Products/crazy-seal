/**
 * "Your order may arrive in more than one box, on different days."
 *
 * FedEx often delivers one order in pieces, on different days, and customers
 * call when only part of it has arrived (about once a week, from the
 * 2026-12-08 meeting). Telling them up front, in bold, cuts those calls. The
 * same words go on the order page, the "on its way" email, the website
 * assistant's answers, and (pasted by staff) Shopify's own order emails, so
 * they live here.
 */

export const SEPARATE_BOXES_HEADLINE = 'Your order may arrive in more than one box, on different days.'

export const SEPARATE_BOXES_DETAIL =
  'Bigger orders often ship as several boxes, and FedEx can deliver them on different days. Each box has its own tracking number. If only part of your order has arrived, the rest is usually on its way.'

/** The notice as plain text, for text emails, texts and the assistant. */
export function separateBoxesNoticeText(): string {
  return `${SEPARATE_BOXES_HEADLINE} ${SEPARATE_BOXES_DETAIL}`
}

/**
 * The notice as an email block: a bold headline in a tinted box. Inline
 * styles only, since email apps drop style sheets.
 */
export function separateBoxesNoticeHtml(): string {
  return `<div style="margin:20px 0;padding:14px 16px;border-radius:8px;background:#FFF7E0;border:2px solid #F2B705;color:#3D2E00;">
  <p style="margin:0 0 6px;font-size:17px;line-height:1.35;font-weight:bold;">${SEPARATE_BOXES_HEADLINE}</p>
  <p style="margin:0;font-size:14px;line-height:1.5;">${SEPARATE_BOXES_DETAIL}</p>
</div>`
}
