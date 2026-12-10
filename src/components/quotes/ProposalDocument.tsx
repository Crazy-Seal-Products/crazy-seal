import Link from 'next/link'
import { ArrowLeft, Award, ShieldCheck } from 'lucide-react'
import { hybridText, roofSqft } from '@/lib/pricing/engine'
import { APPLICATIONS, INSTALL_METHODS, usd, type RoofInputs } from '@/lib/pricing/types'
import { qtyLabel, type Proposal, type ProposalBreakdown } from '@/lib/quotes/proposal'
import { PrintButton } from './PrintButton'

const CS_LOGO = 'https://media.crazyseal.com/site-assets/wp-media/2019/03/CRAZY-SEAL-LOGO-1000x800-400x320.png'
const dateFmt = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })

/** White or near-black, whichever reads on this color. */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return '#FFFFFF'
  const v = parseInt(m[1], 16)
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  const lum = 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255)
  return lum > 0.45 ? '#0B1F33' : '#FFFFFF'
}

const PRINT_CSS = `
@page { size: letter; margin: 0.45in 0.5in; }
@media print {
  html, body { background: #fff !important; }
  .no-print { display: none !important; }
  .cs-doc { max-width: none !important; box-shadow: none !important; border-radius: 0 !important; }
  .cs-doc-body { padding: 0 !important; }
  .cs-doc, .cs-doc * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .cs-keep { break-inside: avoid; }
  .cs-doc tr { break-inside: avoid; }
  .cs-doc thead { display: table-header-group; }
}
`

export interface ProposalDocumentProps {
  /** The quote's number, the proposal's reference. */
  number: string
  /** Where "Back" goes (the quote in the portal). */
  backHref: string
  inputs: RoofInputs
  proposal: Proposal
  breakdown: ProposalBreakdown
  /** When it was issued: the proposal's last save. */
  issued: Date
  /** The person who prepared it. */
  preparedBy: string
  contractor: {
    name: string
    tagline: string | null
    logoUrl: string | null
    colorPrimary: string | null
    colorAccent: string | null
    phone: string | null
    email: string | null
    street: string | null
    city: string | null
    state: string | null
    zip: string | null
  }
}

/**
 * The contractor's proposal to their customer as a document to print or save
 * as a PDF (the browser's print dialog), for /print/proposal/<id>/. Branded
 * with the contractor's logo, colors and contact details; the job broken into
 * its components (lib/quotes/proposal.ts) with the Crazy Seal products at the
 * contractor's price, never Crazy Seal's; totals with the deposit;
 * warranties, terms and a place to sign.
 */
export function ProposalDocument({ number, backHref, inputs, proposal: p, breakdown: b, issued, preparedBy, contractor: c }: ProposalDocumentProps) {
  const name = c.name
  const brand = c.colorPrimary || '#003365'
  const accent = c.colorAccent || '#5BA411'
  const brandInk = inkOn(brand)
  const validUntil = new Date(issued.getTime() + p.validDays * 86_400_000)
  const address = [c.street, c.city, [c.state, c.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  const contact = [c.phone, c.email].filter(Boolean)
  const components = b.components.filter((x) => x.rows.length)
  const sqft = roofSqft(inputs)
  // Seams only when someone measured them: the builders don't ask, so 0 means "not measured", not "none".
  const spec: Array<[string, string]> = [
    ['Roof', APPLICATIONS.find((a) => a.key === inputs.application)?.label ?? 'Roof'],
    ['Area', inputs.application === 'rv' && inputs.rvLengthFt ? `${inputs.rvLengthFt} ft RV (${sqft.toLocaleString('en-US')} sq ft)` : `${sqft.toLocaleString('en-US')} sq ft`],
    ['Applied', inputs.installMethod === 'hybrid' ? `Hybrid: ${hybridText(inputs)}` : (INSTALL_METHODS.find((m) => m.key === inputs.installMethod)?.label ?? '')],
    ...(inputs.seamsFt > 0 ? [['Seams & flashing', `${inputs.seamsFt.toLocaleString('en-US')} ln ft`] as [string, string]] : []),
    ['Finish', `${inputs.color} silicone`],
    ['System', 'Crazy Seal fiber-infused silicone'],
  ]
  const terms = (p.terms ?? '')
    .split('\n')
    .map((t) => t.replace(/^\s*[-•*]\s*/, '').trim())
    .filter(Boolean)
  const lp = p.showLinePrices

  return (
    <div className="min-h-screen bg-[#E9EDF2] py-6 text-slate-800 print:bg-white print:py-0 sm:py-10">
      <style>{PRINT_CSS}</style>

      <div className="no-print mx-auto mb-5 flex max-w-[8.5in] flex-wrap items-center justify-between gap-3 px-4 sm:px-0">
        <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition hover:text-slate-900">
          <ArrowLeft className="h-4 w-4" /> Back to {number}
        </Link>
        <div className="flex items-center gap-3">
          <span className="hidden text-xs text-slate-500 sm:inline">Choose “Save as PDF” as the printer for a PDF.</span>
          <PrintButton className="inline-flex items-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition hover:bg-slate-700" />
        </div>
      </div>

      <article className="cs-doc mx-auto w-full max-w-[8.5in] overflow-hidden bg-white shadow-[0_30px_80px_-30px_rgba(15,23,42,0.45)] sm:rounded-xl">
        <div className="h-2" style={{ background: `linear-gradient(90deg, ${brand}, ${accent})` }} />
        <div className="cs-doc-body px-6 pb-10 pt-8 sm:px-12 sm:pt-10">
          {/* Letterhead */}
          <header className="flex flex-wrap items-start justify-between gap-6 sm:flex-nowrap">
            <div className="flex min-w-0 flex-1 items-center gap-4">
              {c.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={c.logoUrl} alt="" className="h-16 w-auto max-w-[200px] object-contain" />
              ) : (
                <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl text-2xl font-black" style={{ background: brand, color: brandInk }}>
                  {name.trim().slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <p className="text-2xl font-extrabold leading-tight tracking-tight" style={{ color: brand }}>
                  {name}
                </p>
                {c.tagline && <p className="text-sm text-slate-500">{c.tagline}</p>}
                {(address || contact.length > 0) && <p className="mt-1 text-xs leading-relaxed text-slate-500">{[address, ...contact].filter(Boolean).join('  ·  ')}</p>}
              </div>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[11px] font-bold uppercase tracking-[0.32em]" style={{ color: accent }}>
                Proposal
              </p>
              <p className="mt-1 text-2xl font-extrabold tabular-nums text-slate-900">{number}</p>
              <dl className="mt-2 grid grid-cols-[auto_auto] justify-end gap-x-3 gap-y-0.5 text-xs">
                <dt className="text-slate-400">Date</dt>
                <dd className="font-medium text-slate-700">{dateFmt.format(issued)}</dd>
                <dt className="text-slate-400">Valid until</dt>
                <dd className="font-medium text-slate-700">{dateFmt.format(validUntil)}</dd>
              </dl>
            </div>
          </header>

          {/* Who, where, by whom */}
          <section className="cs-keep mt-8 grid overflow-hidden rounded-xl border border-slate-200 sm:grid-cols-3">
            <InfoCell label="Prepared for">
              <p className="font-semibold text-slate-900">{p.customerName || 'Customer'}</p>
              {p.customerEmail && <p>{p.customerEmail}</p>}
              {p.customerPhone && <p>{p.customerPhone}</p>}
            </InfoCell>
            <InfoCell label="Job site">
              <p className="text-slate-900">{p.siteAddress || 'To be confirmed'}</p>
            </InfoCell>
            <InfoCell label="Prepared by">
              <p className="font-semibold text-slate-900">{preparedBy}</p>
              <p>{name}</p>
              {c.phone && <p>{c.phone}</p>}
            </InfoCell>
          </section>

          {/* The job */}
          <section className="mt-9">
            <h1 className="text-[28px] font-extrabold leading-tight tracking-tight text-slate-900">{p.title}</h1>
            {p.scope && <p className="mt-3 whitespace-pre-line text-[14.5px] leading-relaxed text-slate-600">{p.scope}</p>}
          </section>

          <section className="cs-keep mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-3">
            {spec.map(([k, v]) => (
              <div key={k} className="bg-slate-50/80 px-4 py-3">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">{k}</p>
                <p className="mt-0.5 text-sm font-semibold text-slate-800">{v}</p>
              </div>
            ))}
          </section>

          {/* The components */}
          <section className="mt-10">
            <SectionLabel color={accent}>Scope and pricing</SectionLabel>
            <div className="mt-3 space-y-7">
              {components.map((comp, i) => (
                <div key={comp.key} className="cs-keep">
                  <div className="flex items-end justify-between gap-4 border-b-2 pb-2" style={{ borderColor: brand }}>
                    <h2 className="flex items-baseline gap-3 text-lg font-extrabold text-slate-900">
                      <span className="text-sm font-black tabular-nums" style={{ color: accent }}>
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      {comp.title}
                    </h2>
                    {!lp && <p className="text-base font-bold tabular-nums text-slate-900">{usd(comp.subtotal)}</p>}
                  </div>
                  <p className="mt-2 text-[13px] leading-relaxed text-slate-500">{comp.summary}</p>
                  {/* On phones the unit price column is left out and nothing has a fixed width, so the amounts
                      stay on the page; from sm, and in print, the table is unchanged. */}
                  <table className="mt-2 w-full text-[13px]">
                    <thead>
                      <tr className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
                        <th className="py-1.5 text-left font-bold">Item</th>
                        <th className="py-1.5 text-right font-bold sm:w-24 print:w-24">Qty</th>
                        {lp && <th className="hidden py-1.5 text-right font-bold sm:table-cell sm:w-28 print:table-cell print:w-28">Unit price</th>}
                        {lp && <th className="py-1.5 pl-3 text-right font-bold sm:w-28 sm:pl-0 print:w-28 print:pl-0">Amount</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {comp.rows.map((r) => (
                        <tr key={r.key} className="border-t border-slate-100 align-top">
                          <td className="py-2 pr-4">
                            <p className="font-medium text-slate-800">{r.description}</p>
                            {r.detail && <p className="text-xs text-slate-500">{r.detail}</p>}
                          </td>
                          <td className="py-2 text-right tabular-nums text-slate-600">{qtyLabel(r.quantity, r.unit)}</td>
                          {lp && <td className="hidden py-2 text-right tabular-nums text-slate-600 sm:table-cell print:table-cell">{r.amount ? usd(r.unitPrice) : ''}</td>}
                          {lp && <td className="py-2 pl-3 text-right font-semibold tabular-nums text-slate-900 sm:pl-0 print:pl-0">{r.amount ? usd(r.amount) : <span className="font-medium text-slate-500">Included</span>}</td>}
                        </tr>
                      ))}
                    </tbody>
                    {lp && (
                      <tfoot>
                        <tr className="border-t border-slate-200">
                          <td colSpan={3} className="hidden pt-2 text-right text-xs font-semibold uppercase tracking-[0.12em] text-slate-400 sm:table-cell print:table-cell">
                            {comp.title} subtotal
                          </td>
                          <td colSpan={2} className="pt-2 text-right text-xs font-semibold uppercase tracking-[0.12em] text-slate-400 sm:hidden print:hidden">
                            {comp.title} subtotal
                          </td>
                          <td className="pt-2 text-right font-bold tabular-nums text-slate-900">{usd(comp.subtotal)}</td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              ))}
            </div>
          </section>

          {/* Totals */}
          <section className="cs-keep mt-10 flex justify-end">
            <div className="w-full max-w-sm">
              <dl className="space-y-1.5 text-sm tabular-nums">
                <TotalRow label="Materials" value={b.materials} />
                <TotalRow label="Labor and installation" value={b.work} />
                {b.freight > 0 && <TotalRow label="Delivery" value={b.freight} />}
                <TotalRow label="Subtotal" value={b.subtotal} strong />
                {b.discount > 0 && <TotalRow label="Discount" value={-b.discount} />}
                {b.tax > 0 && <TotalRow label={`Sales tax (${p.taxPct}%${p.taxMaterialsOnly ? ', materials' : ''})`} value={b.tax} />}
              </dl>
              <div className="mt-3 flex items-center justify-between rounded-xl px-5 py-4" style={{ background: brand, color: brandInk }}>
                <span className="text-sm font-bold uppercase tracking-[0.16em]">Total</span>
                <span className="text-2xl font-black tabular-nums">{usd(b.total)}</span>
              </div>
              {b.deposit > 0 && (
                <dl className="mt-3 space-y-1.5 text-sm tabular-nums">
                  <TotalRow label={`Deposit to schedule (${p.depositPct}%)`} value={b.deposit} strong />
                  <TotalRow label="Balance on completion" value={b.balance} />
                </dl>
              )}
            </div>
          </section>

          {/* Warranties */}
          <section className="cs-keep mt-10">
            <SectionLabel color={accent}>Warranty</SectionLabel>
            <div className={`mt-3 grid gap-3 ${p.workmanshipYears ? 'sm:grid-cols-2' : ''}`}>
              <div className="flex gap-3 rounded-xl border border-slate-200 p-4">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" style={{ color: accent }} />
                <div>
                  <p className="font-bold text-slate-900">50 year Crazy Seal product warranty</p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-slate-500">The Crazy Seal roof system is backed by its 50 year product warranty when the roof is registered with Crazy Seal.</p>
                </div>
              </div>
              {p.workmanshipYears ? (
                <div className="flex gap-3 rounded-xl border border-slate-200 p-4">
                  <Award className="mt-0.5 h-5 w-5 shrink-0" style={{ color: accent }} />
                  <div>
                    <p className="font-bold text-slate-900">
                      {p.workmanshipYears} year workmanship warranty
                    </p>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-slate-500">{name} warrants the installation for {p.workmanshipYears} year{p.workmanshipYears === 1 ? '' : 's'} from completion.</p>
                  </div>
                </div>
              ) : null}
            </div>
          </section>

          {/* Terms */}
          {terms.length > 0 && (
            <section className="cs-keep mt-9">
              <SectionLabel color={accent}>Terms</SectionLabel>
              <ul className="mt-3 space-y-1.5 text-[13px] leading-relaxed text-slate-600">
                {terms.map((t) => (
                  <li key={t} className="flex gap-2.5">
                    <span className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: accent }} />
                    {t}
                  </li>
                ))}
                <li className="flex gap-2.5">
                  <span className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: accent }} />
                  This price holds until {dateFmt.format(validUntil)}.
                </li>
              </ul>
            </section>
          )}

          {/* Acceptance */}
          <section className="cs-keep mt-10 rounded-xl border border-slate-200 p-6">
            <SectionLabel color={accent}>Acceptance</SectionLabel>
            <p className="mt-2 text-[13px] leading-relaxed text-slate-600">
              By signing below, you accept this proposal, its price and its terms, and authorize {name} to do the work it describes.
            </p>
            <div className="mt-6 grid gap-x-10 gap-y-6 sm:grid-cols-2">
              <div className="space-y-6">
                <SignLine label="Customer signature" />
                <SignLine label="Printed name" />
                <SignLine label="Date" />
              </div>
              <div className="space-y-6">
                <SignLine label={`For ${name}`} />
                <SignLine label="Name and title" />
                <SignLine label="Date" />
              </div>
            </div>
          </section>

          <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 text-[11px] text-slate-400">
            <span>
              {name} · Proposal {number}
            </span>
            <span className="inline-flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={CS_LOGO} alt="" className="h-5 w-auto" /> Installed with the Crazy Seal roof system
            </span>
          </footer>
        </div>
      </article>
    </div>
  )
}


function SectionLabel({ children, color }: { children: React.ReactNode; color: string }) {
  return (
    <p className="flex items-center gap-3 text-[11px] font-bold uppercase tracking-[0.24em] text-slate-500">
      <span className="h-px w-6" style={{ background: color }} />
      {children}
    </p>
  )
}

function InfoCell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="break-words border-slate-200 px-4 py-3.5 text-[13px] leading-relaxed text-slate-500 [&:not(:first-child)]:border-t sm:[&:not(:first-child)]:border-l sm:[&:not(:first-child)]:border-t-0">
      <p className="mb-1 text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">{label}</p>
      {children}
    </div>
  )
}

function TotalRow({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'border-t border-slate-200 pt-1.5 font-semibold text-slate-900' : 'text-slate-600'}`}>
      <dt>{label}</dt>
      <dd>{value < 0 ? `−${usd(-value)}` : usd(value)}</dd>
    </div>
  )
}

function SignLine({ label }: { label: string }) {
  return (
    <div>
      <div className="h-10 border-b border-slate-400" />
      <p className="mt-1.5 text-[11px] font-medium uppercase tracking-[0.14em] text-slate-400">{label}</p>
    </div>
  )
}
