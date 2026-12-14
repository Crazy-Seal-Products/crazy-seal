import type { Metadata } from 'next'
import { requirePortalAdmin } from '@/lib/portal/admin/auth'
import { PageHeader, Panel } from '@/components/portal/admin/ui'
import { TaskForm } from '@/components/portal/admin/TaskForm'
import { taskInput, taskLabel, taskTextarea } from '@/components/portal/admin/styles'
import { addStaffLead } from './actions'

export const metadata: Metadata = { title: 'Add a lead' }

export default async function NewLeadPage() {
  await requirePortalAdmin('leads')
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Add a lead" big description="Enter a name and at least one way to reach them." />
      <Panel tone="sales">
        <TaskForm saveAction={addStaffLead} submitLabel="Add lead">
          <label className={taskLabel}>
            <span>Full name</span>
            <input name="name" required maxLength={120} className={taskInput} />
          </label>
          <label className={taskLabel}>
            <span>Company</span>
            <input name="company" maxLength={160} className={taskInput} />
          </label>
          <label className={taskLabel}>
            <span>Phone</span>
            <input name="phone" type="tel" maxLength={40} className={taskInput} />
          </label>
          <label className={taskLabel}>
            <span>Email</span>
            <input name="email" type="email" maxLength={160} className={taskInput} />
          </label>
          <label className={taskLabel}>
            <span>Interest</span>
            <select name="wants" className={taskInput}>
              <option value="contact">General inquiry</option>
              <option value="quote">Request a quote</option>
              <option value="business">Dealer or contractor</option>
            </select>
          </label>
          <div className="grid min-w-0 grid-cols-[3fr_2fr] gap-3">
            <label className={taskLabel}>
              <span>Project type</span>
              <select name="project" className={taskInput}>
                <option value="">Unspecified</option>
                <option value="rv">RV</option>
                <option value="residential">Residential</option>
                <option value="commercial">Commercial</option>
              </select>
            </label>
            <label className={taskLabel}>
              <span>ZIP code</span>
              <input name="zip" maxLength={10} className={taskInput} />
            </label>
          </div>
          <label className={`${taskLabel} sm:col-span-2`}>
            <span>Details</span>
            <textarea name="details" maxLength={2000} placeholder="What are they looking for?" className={taskTextarea} />
          </label>
        </TaskForm>
      </Panel>
    </div>
  )
}
