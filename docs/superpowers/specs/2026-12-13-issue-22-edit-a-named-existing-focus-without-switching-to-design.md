# Edit a named focus without switching

Issue [#22](https://github.com/whitmo/pi-focus/issues/22).

## Goal

Edit a project focus or subfocus in the catalog without interrupting work
under the current session binding. Keep active-target edits working as
before.

## Approaches

Use exact IDs: `/focus edit <focus-id> [subfocus-id]`. This names a target
without another prompt or a display-name ambiguity. A catalog chooser
would improve discovery, but it adds a selection flow. Reusing the switch
chooser would risk binding the entry before the edit. Neither chooser is
needed for this change.

## Command behavior

| Command | Target | Revision used | On successful save |
| --- | --- | --- | --- |
| `/focus edit` | Active project focus or subfocus | Active snapshot | Refresh the calling session, without steering |
| `/focus edit alpha` | The `alpha` focus itself | Active snapshot only if this exact target is active, otherwise catalog snapshot | Refresh only if this exact target is active |
| `/focus edit alpha alpha-child` | The `alpha-child` subfocus under `alpha` | Active snapshot only if this exact target is active, otherwise catalog snapshot | Refresh only if this exact target is active |

An exact target matches both IDs, including the absence of a subfocus ID.
A parent and its active child are different targets. A different child
under the same parent is also a different target. Session-only foci and
subfoci are not catalog entries. They do not match a catalog selector,
even if IDs coincide. Without IDs, warn if no project target is active.
With IDs, the command works while unbound. Unknown IDs, a child under the
wrong parent, and extra arguments warn before any edit dialog opens.

Keep the existing interactive field picker and prefilled editor. The
fields are goals, scope, constraints, planning docs, refs, tools, loadout
preset, monitors, scripts, and agents. For an explicit selector, show the
selected ID or ID pair in the picker title. Canceling either prompt does
not save. Keep the existing field parsing and blank-value behavior.
Although the catalog supports name and notes, do not add those fields in
this change. Keep `/focus rename` and `/focus expand` unchanged.

## Persistence and session behavior

`extensions/index.ts` selects the edit target before the first dialog.
A different target comes from `findFocusPath(loadFocusCatalog(ctx.cwd),
...)`. For the active target, use the captured snapshot even when the
user names it. This preserves stale-revision protection for active edits.

Use the selected record's `createdAt` and `revision` for the optimistic
check. `updateFocusCatalog` saves under the existing catalog lock. Inside
that operation, `updateFocus` or `updateSubfocus` checks the current
record and applies the existing validation. A stale or invalid edit warns
without applying the change or refreshing the session. Do not retry with
a newer revision.

For a successful active edit, resolve the updated path from the saved
catalog and use `bindPath` without steering. This preserves the current
refresh of the whole path, including the parent of an active subfocus.
For a successful edit of a different target, notify the user and stop.
Do not append a binding, change active or last snapshots, refresh the
footer or title, send a steering message, or change tool policy. This
also applies when the edited record is the parent of the active subfocus.
The active policy continues to use the captured declarations.

## Scope and verification

This changes a command, not the architecture or domain model. The
extension owns target selection and session refresh. The existing catalog
modules keep revision checks, field validation, and persistence behind
the same interfaces. No new seam, adapter, storage format, or dependency
is needed. Browser design does not apply to this terminal command. Keep
the existing Pi dialogs and the interactive-host requirement.

Exercise the registered command with the existing Pi test harness and
real temporary catalogs. Verify catalog values and revisions, binding
history, footer and title calls, and live tool decisions. Cover successful
active and non-active edits, rejected and canceled edits, and edits while
unbound. Document the syntax in `/focus help` and `README.md`.

## Visual explanation

```text
/focus edit [IDs]
  no IDs or exact active project target -> captured snapshot
  different catalog target              -> catalog snapshot
              |
              v
     one picker and editor
              |
              v
     save with that snapshot's revision
       rejected  -> warn
       saved     -> refresh only for the active target
```
## Planning review

Combined scope: this design and the
[implementation plan](../plans/2026-12-13-issue-22-edit-a-named-existing-focus-without-switching-to-plan.md).
Both passes used canonical `reviewer`, `openai-codex/gpt-6-sol`, high
thinking, base `05b38b7be35c70fe97829d482e4a5a7b49201272`.

### Initial pass

- Design body SHA-256: `16878c3d3b01b841f740d831ae221a71a1da157acdceb75802e1daf30bdafa4a`
- Plan body SHA-256: `68656567d5ea1b2a681555ce4440e39444ce5a098affdc9717bde8d26f463fbc`
- The reviewer inspected command dispatch and binding refresh, catalog
  lookup, revision checks, session snapshots, and the Pi harness. The
  existing modules fit the change. No blockers.
- S1 accepted: the plan now checks explicit target routing on rejected edits.
- S2 accepted: the plan now checks parent context after an active-child edit.
- Limits: source and document inspection only. Dependencies were absent.

### Scoped confirmation

- Final design body SHA-256: `16878c3d3b01b841f740d831ae221a71a1da157acdceb75802e1daf30bdafa4a`
- Final plan body SHA-256: `c9548ebddd800c4183430adac51795ae02c2c50b9c85143369246aa62171f909`
- The reviewer confirmed the revised assertions against source and tests.
  No new findings. No tests ran.
- Outcome: `ready`.
