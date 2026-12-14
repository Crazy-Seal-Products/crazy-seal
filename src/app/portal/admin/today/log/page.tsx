import type { Metadata } from 'next'
import { getAdminSections, requirePortalAdmin } from '@/lib/portal/admin/auth'
import { PageHeader, Panel } from '@/components/portal/admin/ui'
import { TaskForm } from '@/components/portal/admin/TaskForm'
import { taskInput, taskLabel, taskTextarea } from '@/components/portal/admin/styles'
import { Caller } from './Caller'
import { saveCall } from './actions'

export const metadata: Metadata = { title: 'Log a call' }

export default async function LogCallPage() {
  await requirePortalAdmin('today')
  const sections = await getAdminSections()
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Log a call" big description="Only staff can see your notes. Add a date to put the call in My follow-ups." />
      <Panel tone="info">
        <TaskForm saveAction={saveCall} submitLabel="Log call">
          <Caller canSearch={sections.includes('leads') || sections.includes('customers')} />
          <label className={`${taskLabel} sm:col-span-2`}>
            <span>Call notes</span>
            <textarea name="body" required maxLength={4000} placeholder="What did you discuss? What happens next?" className={taskTextarea} />
          </label>
          <label className={taskLabel}>
            <span>Follow-up date (optional)</span>
            <input name="followUpOn" type="date" className={taskInput} />
          </label>
        </TaskForm>
      </Panel>
    </div>
  )
}
