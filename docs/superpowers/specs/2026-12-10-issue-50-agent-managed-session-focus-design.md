# Agent-managed focus and session subfoci

Issue: [#50](https://github.com/whitmo/pi-focus/issues/50).

## Intent

Agents may organize work by creating and changing focus without waiting for a
command each time. Human guidance takes precedence: agents announce a change
and why before it happens, and an explicit hard lock prevents a change outside
its scope. Keep exploratory focus private to its session until it is worth
sharing with the project.

## Approaches

- **Session-local focus under a project focus (chosen):** store temporary
  focus identity and binding with the Pi session. A project focus may have
  session-only subfoci. Promotion materializes a durable project focus or
  subfocus. This keeps unfinished work out of the shared catalog, at the
  cost of a second lifetime and a promotion boundary.
- **Shared subfoci marked temporary:** reuse the existing catalog and retire
  unused records. Simpler storage but unfinished work is visible across
  sessions, and cleanup becomes a correctness burden. Rejected.

## Behavior

- Add agent-facing operations to create/select a session focus, create/select
  a session subfocus beneath an existing project focus, promote a session
  focus to a project focus or a session subfocus to a project subfocus, and
  select an existing project focus. Reuse catalog validation and binding
  logic; agents do not edit catalog files to perform these operations.
- Session focus is the default for agent-created work. It survives resume
  and stays out of `.agents/focus/foci/`. If no project focus is suitable,
  it may begin without a project parent. A project focus may have multiple
  independent session subfoci, selected one at a time. A fork inherits a
  snapshot but does not mutate its parent's session focus. A project focus
  remains durable and reusable across sessions.
- Agent-initiated selection, creation-and-selection, and promotion each
  require a nonempty reason. The extension shows an announcement containing
  the old and new focus and reason *before* changing the binding or promoting
  a record, and records the reason in session history. If it cannot announce
  visibly, it does not change focus. A failed operation leaves the prior
  binding intact. Human `/focus` commands remain immediate.
- Promotion is agent-initiated when the focus has reusable value. Announce
  why it is becoming shared, check for an equivalent existing project focus,
  and avoid duplicates. Preserve relevant description, scope, and notes;
  after success bind the durable record. If persistence fails, the session
  focus remains usable and no partial shared record is treated as complete.
  The user can correct or retire a promoted focus with existing controls.
- A human may explicitly hard-lock a project focus. That prohibits an agent
  from leaving the project, but permits switching among its session subfoci.
  A hard lock on a particular subfocus prohibits changing that subfocus too.
  Only the human can unlock or replace a hard lock. Without a lock, an
  explicitly chosen human focus is guidance, not a silent restriction: the
  agent may change it only after announcing its reason.
- A fresh session remains unbound and quiet, as in PR #49. Agents are not
  required to invent a focus at startup. `/focus use`, `/focus on`, and
  `/focus new` remain available. The explicit `infer-focus` skill may still
  suggest matches; no automatic inference or hidden switch is added.

## Acceptance

1. Agent creates and switches a session subfocus under a project focus;
   another session cannot see it in the shared catalog; resume restores it.
2. Agent creates an unparented session focus when useful, then promotes it
   to a project focus; a parented session subfocus promotes to a durable
   subfocus without losing its knowledge or leaving duplicate catalog entries.
3. Every agent-initiated switch and promotion surfaces a reason before the
   state changes. A failure, cancellation, or missing announcement makes no
   binding change; failed promotion leaves no incomplete durable record.
4. With a project hard lock, an agent may change session subfocus within
   that project but cannot leave it; an exact subfocus lock blocks both.
   Unlocking is human-only. Guidance without a lock permits announced changes.
5. Forks/child sessions get isolated snapshots. Existing catalog revision,
   tool-guard, binding-resume, and human-command behavior keeps passing.

## Exclusions

No silent focus changes, automatic focus at startup, cross-session sharing of
session subfoci, automatic bulk promotion, or replacement of the project
catalog. The issue is about focus lifecycle and authority, not a new planning
system or changes to unrelated project workflows.
