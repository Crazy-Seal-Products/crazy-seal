import type { ReactNode } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { FileText, Paperclip } from 'lucide-react'
import { twMerge } from 'tailwind-merge'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { answerUrls, entryAnswers, entryEmail, entryName, formTitle, getArchiveEntry, isImageUrl } from '@/lib/portal/admin/archive'
import { isWarrantyRegistrationForm } from '@/lib/warranty/legacy'
import { dateTime } from '@/lib/portal/admin/format'
import { BackLink, Badge, CellLink, HelpLabel, KV, PageHeader } from '@/components/portal/admin/ui'
import { BoxSection, PageBox } from '@/components/portal/admin/PageBox'
import { BUTTON } from '@/components/portal/admin/styles'
import { ResendConfirmation } from '@/components/portal/admin/archive/ResendConfirmation'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const found = await getArchiveEntry((await params).id)
  return { title: found ? `Form archive · ${entryName(found.entry)}` : 'Form archive' }
}

function fileName(url: string) {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? url)
  } catch {
    return url.split('/').pop() ?? url
  }
}

/** A value that is only HTML markup, like a hidden tracking field's "<input type='hidden' …>": nothing the person typed. */
function isMarkup(value: string) {
  return /^\s*<[a-z!/][\s\S]*>\s*$/i.test(value)
}

export default async function AdminArchiveEntryPage({ params }: { params: Params }) {
  await requirePortalAdmin('archive')
  const found = await getArchiveEntry((await params).id)
  if (!found) notFound()
  const { entry: e, registration } = found
  const answers = entryAnswers(e).filter(([, v]) => !isMarkup(v))
  const files = e.file_urls ?? []
  const email = entryEmail(e)
  const warranty = isWarrantyRegistrationForm(e.gf_form_id)
  const sourceUrl = Object.entries(e.entry_data ?? {}).find(([k, v]) => /^source url/i.test(k) && v)?.[1]

  return (
    <>
      <BackLink href="/portal/admin/archive/">Form archive</BackLink>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="break-words">{entryName(e)}</span>
            <Badge tone={warranty ? 'gold' : 'neutral'} dot={false}>
              {formTitle(e)}
            </Badge>
          </span>
        }
        helpLabel="this form"
        help={{
          what: 'One form someone sent on our old website. It shows every answer they gave, and any files they attached.',
          points: [
            'The tag after the name says which form it was.',
            'It is a Gravity Forms entry from the old WordPress website. Its number and the date it was sent are at the top of the box.',
            ...(warranty ? ['This was a warranty sign-up, so you can send its confirmation email again (Confirmation emails, beside the answers).'] : []),
          ],
        }}
      />

      <PageBox
        icon={<FileText />}
        title={`Entry #${e.gf_entry_id}`}
        meta={`Submitted ${e.submitted_at ? dateTime(e.submitted_at) : 'date unknown'} on the old WordPress site`}
        helpLabel="this entry"
        help={{
          what: 'This form, all in one place: the answers, any files, and when it was sent.',
          points: [
            'Entry #: the number the old website gave this form when it was sent.',
            ...(warranty ? ['Confirmation emails: send the warranty email again.'] : []),
          ],
        }}
        summary={false}
      >
        {/* The answers (and files) take the room; the confirmation and the details sit beside them on a wide box, under them on a narrow one. */}
        <div className="grid min-w-0 @4xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0">
            <BoxSection title="Answers" meta={`${answers.length} ${answers.length === 1 ? 'field' : 'fields'}`} help="Everything the person typed into the form. The small heading above each answer is the question.">
              {answers.length ? (
                <dl className="grid gap-x-4 gap-y-2.5 @xl:grid-cols-2">
                  {answers.map(([k, v]) => {
                    const urls = answerUrls(v)
                    return (
                      <div key={k} className={twMerge('min-w-0', v.length > 120 && '@xl:col-span-2')}>
                        <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-adm-muted">{k}</dt>
                        {urls ? (
                          <dd className="mt-0.5 grid gap-0.5 text-[12.5px] leading-relaxed">
                            {urls.map((url) => (
                              <a key={url} href={url} target="_blank" rel="noopener noreferrer" className="break-all text-adm-blue-bright hover:underline">
                                {urls.length > 1 ? fileName(url) : url}
                              </a>
                            ))}
                          </dd>
                        ) : (
                          <dd className="mt-0.5 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-adm-text">{v}</dd>
                        )}
                      </div>
                    )
                  })}
                </dl>
              ) : (
                <p className="py-2 text-center text-[12.5px] text-adm-muted">This entry has no answers.</p>
              )}
            </BoxSection>

            {files.length > 0 && (
              <BoxSection title="Files" meta={`${files.length}`}>
                <div className="grid grid-cols-3 gap-1.5 @md:grid-cols-5 @3xl:grid-cols-7">
                  {files.map((url, i) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={fileName(url)}
                      className="block overflow-hidden rounded-md border border-adm-line transition hover:border-adm-blue-bright"
                    >
                      {isImageUrl(url) ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={url} alt={`File ${i + 1}`} loading="lazy" className="aspect-square w-full object-cover" />
                      ) : (
                        <span className="flex aspect-square w-full flex-col items-center justify-center gap-1 bg-adm-input px-1.5 text-center text-[10.5px] text-adm-muted">
                          <Paperclip className="h-4 w-4" />
                          <span className="line-clamp-2 break-all">{fileName(url)}</span>
                        </span>
                      )}
                    </a>
                  ))}
                </div>
              </BoxSection>
            )}
          </div>

          <div className="min-w-0 border-t border-adm-line @4xl:border-l @4xl:border-t-0">
            {warranty && (
              <BoxSection
                title="Confirmation emails"
                help="Use this when a customer says they never got their warranty email. The text below says who gets it. A sent email can’t be taken back."
              >
                <div className="grid gap-2 text-[12.5px] text-adm-muted">
                  {email ? (
                    <p>
                      Customer:{' '}
                      <a href={`mailto:${email}`} className="break-all text-adm-blue-bright hover:underline">
                        {email}
                      </a>
                    </p>
                  ) : (
                    <p>No customer email on this entry.</p>
                  )}
                  <p>
                    {registration ? (
                      <>
                        In Warranties as{' '}
                        <CellLink href={`/portal/admin/warranties/${registration.id}/`}>{registration.name || 'this registration'}</CellLink>. Re-sends its confirmation (with the certificate link) to the customer, and to the installer if they gave a different email.
                      </>
                    ) : (
                      'Not in Warranties yet. Sending adds it as an approved registration first, then emails the confirmation (with the certificate link) to the customer, and to the installer if they gave a different email.'
                    )}
                  </p>
                  {email ? (
                    <ResendConfirmation legacyId={e.id} gfEntryId={e.gf_entry_id} email={email} />
                  ) : (
                    <button type="button" disabled className={twMerge(BUTTON.default, 'justify-self-start')}>
                      Resend confirmation emails
                    </button>
                  )}
                </div>
              </BoxSection>
            )}
            <BoxSection title="Submission" help="When and where this form was sent, and when we copied it into this admin.">
              <KV
                className="-mx-3"
                rows={[
                  ['Form', formTitle(e)],
                  [<HelpLabel key="n" help="The number the old website gave this form when it was sent.">Entry #</HelpLabel>, `${e.gf_entry_id}`],
                  ['Submitted', e.submitted_at ? dateTime(e.submitted_at) : '—'],
                  [<HelpLabel key="i" help="When we copied this form from the old website into this admin.">Imported</HelpLabel>, dateTime(e.imported_at)],
                  ...(sourceUrl ? ([['From page', <span key="s" className="break-all">{String(sourceUrl)}</span>]] as [string, ReactNode][]) : []),
                  ['Files', files.length ? `${files.length}` : 'None'],
                ]}
              />
            </BoxSection>
          </div>
        </div>
      </PageBox>
    </>
  )
}
