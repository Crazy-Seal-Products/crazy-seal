import type { Metadata } from 'next'
import { StaffNotesPanel } from '@/components/curtis/live/StaffNotesPanel'
import { notFound } from 'next/navigation'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { getProject, nextProjectNumber } from '@/lib/portal/admin/projects'
import { PROJECT_CATEGORIES } from '@/lib/projects'
import { dateLong } from '@/lib/portal/admin/format'
import { BackLink, Badge, PageHeader } from '@/components/portal/admin/ui'
import { ProjectEditor } from '@/components/portal/admin/ProjectEditor'

type Params = Promise<{ id: string }>

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params
  if (id === 'new') return { title: 'New project' }
  return { title: (await getProject(id))?.title ?? 'Project' }
}

export default async function AdminProjectPage({ params }: { params: Params }) {
  await requirePortalAdmin('projects')
  const { id } = await params
  const isNew = id === 'new'
  const [project, next] = await Promise.all([isNew ? null : getProject(id), nextProjectNumber()])
  if (!isNew && !project) notFound()

  return (
    <>
      <BackLink href="/portal/admin/projects/">Projects</BackLink>
      <PageHeader
        title={
          isNew ? (
            'New project'
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              #{project!.project_number} · {project!.title}
              <Badge tone={project!.published ? 'good' : 'neutral'}>{project!.published ? 'Published' : 'Hidden'}</Badge>
            </span>
          )
        }
        description={isNew ? 'Fill in the details, upload photos, then create.' : `Added ${dateLong(project!.created_at)}`}
        helpLabel={isNew ? undefined : 'this project'}
        help={
          isNew
            ? {
                what: 'Make a new project story for our website. Fill in the details, add photos, then click “Create project”.',
                points: [
                  'Only the title and the web address (URL slug) are needed. The web address fills in by itself.',
                  '“Published” is ticked at the start, so it goes on the website when you create it. Untick it to keep it hidden.',
                ],
              }
            : {
                what: 'One project story on our website. Change anything, then click “Save changes”.',
                points: [
                  'The badge shows if it’s Published (on the website) or Hidden.',
                  'Changes show on the website a few seconds after you save.',
                  '“Delete project” removes it for good. To take it off the website for now, untick “Published” and save.',
                ],
              }
        }
      />
      <ProjectEditor key={project?.id ?? 'new'} project={project} nextNumber={next} categories={PROJECT_CATEGORIES} />
      {!isNew && <StaffNotesPanel type="project" id={id} className="mt-2" />}
    </>
  )
}
