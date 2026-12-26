// "Do this for me" workflows (migrations 215-216). Each workflow is rows in core.workflow_steps; a run walks them in the
// database, asks only for what is missing, waits on the outside world, and the workflow-sweep cron resumes it.

export type WorkflowStatus = "running" | "waiting_input" | "waiting_external" | "succeeded" | "failed" | "cancelled"

export type WorkflowAction = { label: string; href: string }

export type WorkflowNeed = {
  field: string
  kind: "text" | "textarea" | "choice"
  label: string
  help?: string | null
  example?: string | null
  pattern?: string | null
  error?: string | null
  options?: { value: string; label: string }[]
  step: string
  actions?: WorkflowAction[]
}

export type WorkflowEvent = {
  id: number
  step: string | null
  title: string
  status: "done" | "skipped" | "asked" | "waiting" | "failed" | "succeeded" | "cancelled" | "info"
  message: string | null
  at: string
}

export type WorkflowRun = {
  id: string
  workflow: string
  title: string
  subject: string | null
  status: WorkflowStatus
  current_step: string | null
  need: WorkflowNeed | null
  waiting_for: string | null
  outcome: { text?: string | null; actions?: WorkflowAction[] } | null
  next_check_at: string | null
  started_at: string
  finished_at: string | null
  steps: { key: string; title: string }[]
  events: WorkflowEvent[]
}

export type WorkflowResult = { ok: boolean; reason?: string; resumed?: boolean; run?: WorkflowRun | null }

export const ACTIVE: WorkflowStatus[] = ["running", "waiting_input", "waiting_external"]

export const WORKFLOW_REASONS: Record<string, string> = {
  sign_in_required: "Sign in first.",
  switched_off: "This is switched off right now.",
  unknown_workflow: "That workflow isn't available.",
  not_found: "That run isn't yours or no longer exists.",
  finished: "That run has already finished.",
}
