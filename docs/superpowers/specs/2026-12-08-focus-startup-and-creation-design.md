# Focus startup and creation

## Intent

Keep focus out of the way until the user asks for it. Make creating a focus start with a visible name-and-description form, then ask the minimum questions needed to make the focus useful. Restore the focus captured by a resumed session rather than guessing across sessions.

## Goals and boundaries

- A fresh Pi session opens no focus chooser, starts unbound, and sends no inferred-focus prompt. If no valid saved binding exists on resume, it stays unbound without a dialog.
- Resume/reload restores the current session branch's valid captured binding, including the previous focus where applicable. Fork keeps its existing captured-binding behavior. No project-wide last-focus state is introduced.
- `/focus new` in the TUI immediately presents one form with **Name** and **Description** fields. Submit sends both fields to the creation skill. Cancel or empty required fields leave the catalog and binding unchanged. An optional command hint can prefill the description, not silently create a focus.
- The creation skill uses name and description as input, reads relevant project context, and asks the remaining outcome, boundary, completion, and constraint questions together in one `ask_user_question` call. It omits questions already answered; cancellation creates nothing. The existing `focus_create` tool remains responsible for writing the focus and starter wiki and binding the result.
- `/skill:infer-focus` is explicit and read-first. It may suggest an existing matching focus or `/focus on` for a saved session-local last focus; it does not run at startup, invent a focus, mutate a binding, or treat a weak match as certain. It tells the user how to confirm a choice with `/focus use <id>` or `/focus on`; if no defensible match exists, it stops.
- Keep `/focus` as an explicit chooser and preserve existing headless `/focus new` behavior when interactive input is unavailable. No automatic focus creation, cross-session restoration, unrelated style changes, or changes to Pi's session store.

## Approaches

1. **Extension-first form (chosen):** build the short two-field TUI form before dispatching the creation skill. It gives immediate input and keeps the conversational questionnaire in the skill. More UI code, but the requested first screen is deterministic.
2. **Skill-first prompts:** dispatch the skill and have the agent ask for name/description. Less extension code, but no immediate form; rejected.
3. **All questions in the extension:** deterministic, but duplicates the agent's ability to infer answers from project context; rejected.

## Flow and failure cases

```text
fresh Pi start             → no dialog; unbound
resume with valid binding  → restore saved focus; no dialog
resume without binding     → no dialog; unbound
/focus new                 → [Name] [Description] → Submit → remaining questions
                           → focus_create → focus and kb/overview.md; bind
                           → Cancel / invalid input → no changes
/skill:infer-focus         → inspect, suggest an existing ID or stop
                           → user explicitly runs /focus use <id>
```

Form submission is one action; the questionnaire starts only after both fields are present. The form should work with keyboard input, cancellation, small terminal widths, and non-ASCII text. Failure to dispatch the skill reports a warning rather than pretending the focus was created. The skill must distinguish supplied user words from inferred context and preserve a previously bound focus until creation succeeds.

## Delivery

Use the `pi-focus` repository and build on the local `whitmo/focus-conversational-new` branch, which has eight earlier unpublished commits. Configure Patchmill there, create a hosted issue, run its planning, implementation, and review phases, and publish **one PR total** containing the earlier commits, spec, plan, and this change. Use Patchmill's default non-required planning-PR gates; review its spec and plan interactively rather than opening separate gate PRs. Work in a separate `.agents/worktrees/` worktree; do not edit the currently loaded checkout. Verify startup/resume, new-form submit/cancel, inference boundaries, and existing focus tests. Follow Pi extension/TUI guidance and project test commands (`npm test`, `npm run typecheck`).

Patchmill setup is delivery plumbing, not a feature: do not include generated local run state or unrelated package updates in the PR. No infrastructure deployment or change to the parent `truth-migration` repository is part of this work.
