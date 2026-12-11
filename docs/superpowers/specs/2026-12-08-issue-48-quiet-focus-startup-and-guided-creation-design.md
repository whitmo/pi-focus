# Focus startup and creation

Issue: [#48](https://github.com/whitmo/pi-focus/issues/48). Moved from the
approved `2026-12-08-focus-startup-and-creation-design.md`; the decisions in
"Resolved details" are new.

## Intent

Keep focus out of the way until the user asks for it. Make creating a focus
start with a visible name-and-description form, then ask the minimum questions
needed to make the focus useful. Restore the focus captured by a resumed
session rather than guessing across sessions.

## Goals and boundaries

- A fresh Pi session opens no focus chooser, starts unbound, and sends no
  inferred-focus prompt. If no valid saved binding exists on resume, it stays
  unbound without a dialog.
- Resume/reload restores the current session branch's valid captured binding,
  including the previous focus where applicable. Fork and child binding keep
  their existing behavior. No project-wide last-focus state is introduced.
- `/focus new` in the TUI immediately presents one form with **Name** and
  **Description** fields. Submit sends both fields to the creation skill.
  Cancel or empty required fields leave the catalog and binding unchanged. An
  optional command hint can prefill the form, not silently create a focus.
- The creation skill uses name and description as input, reads relevant
  project context, and asks the remaining outcome, boundary, completion, and
  constraint questions together in one `ask_user_question` call. It omits
  questions already answered; cancellation creates nothing. The existing
  `focus_create` tool remains responsible for writing the focus and starter
  wiki and binding the result.
- `/skill:infer-focus` is explicit and read-first. It may suggest an existing
  matching focus or `/focus on` for this session's previous focus; it does not
  run at startup, invent a focus, mutate a binding, or treat a weak match as
  certain. It tells the user how to confirm a choice with `/focus use <id>` or
  `/focus on`; if no defensible match exists, it stops.
- Keep `/focus` as an explicit chooser and preserve existing headless
  `/focus new` behavior when interactive input is unavailable. No automatic
  focus creation, cross-session restoration, unrelated style changes, or
  changes to Pi's session store.

## Approaches

1. **Extension-first form (chosen):** build the short two-field TUI form
   before dispatching the creation skill. It gives immediate input and keeps
   the conversational questionnaire in the skill. More UI code, but the
   requested first screen is deterministic.
2. **Skill-first prompts:** dispatch the skill and have the agent ask for
   name/description. Less extension code, but no immediate form; rejected.
3. **All questions in the extension:** deterministic, but duplicates the
   agent's ability to infer answers from project context; rejected.

## Flow and failure cases

```text
fresh start or /new        → no dialog; unbound
resume/reload, valid       → restore saved focus; no dialog
resume/reload, none/invalid→ no dialog; unbound
fork, bind-child           → unchanged
/focus new (TUI)           → [Name] [Description] → Submit → remaining questions
                           → focus_create → focus and kb/overview.md; bind
                           → Cancel / blank field → no dispatch, no writes
/focus new (RPC, headless) → existing skill dispatch with the hint
/skill:infer-focus         → inspect, suggest an existing ID or stop
                           → user explicitly runs /focus use <id>
```

Form submission is one action; the questionnaire starts only after both fields
are present. The form must work with keyboard input, cancellation, small
terminal widths, and non-ASCII text. Failure to dispatch the skill reports a
warning rather than pretending the focus was created. The skill must
distinguish supplied user words from inferred context and preserve a
previously bound focus until creation succeeds.

## Resolved details

These close gaps found while checking the approved design against the code on
this branch (`extensions/index.ts`).

**Startup.** The `session_start` handler sends `startup` and `new` to the same
branch: it appends an unbound local entry, then calls `handleChooser`. Remove
only that `handleChooser` call. The `reload`/`resume` and `fork` branches, the
`session_tree` handler, and `pi-focus:bind-child` do not change.

**When the form shows.** Show the form only when `ctx.hasUI` is true and
`ctx.mode === "tui"`. Pi's RPC mode has `hasUI` true, but `ui.custom()`
returns `undefined` there, so the form would look like a cancel. In RPC and
headless hosts, `/focus new [hint]` keeps today's behavior: it sends
`/skill:creating-focus [hint]`.

**Form module.** New `extensions/focus-form.ts` owns the form. Its interface:

```ts
type FocusFormValues = { name: string; description: string };
showFocusForm(ui: { custom: CustomUI }, initial?: Partial<FocusFormValues>)
  : Promise<FocusFormValues | undefined>
```

`undefined` means cancel. Returned values are trimmed and both are non-empty.
The module does not write the catalog, change a binding, or send messages. It
uses two single-line pi-tui `Input` components inside one `ui.custom()`
screen.

```text
 New focus
 Name         [Release planning▏               ]
 Description  [Ship 2.0 to the store           ]
 Name and description are required.        ← only after a failed submit
 Tab/↑↓ move · Enter next/submit · Esc cancel
```

- Tab, Shift+Tab, Up, and Down move between fields.
- Enter on Name moves to Description. Enter on Description submits.
- A submit with a blank field keeps the form open, shows the required
  message, and moves to the first blank field.
- Escape cancels.
- Every line fits the given width. Pi-tui `Input` handles editing, scrolling,
  and wide characters.

**Prefill.** `/focus new <text>` puts the text in Description, as the
approved design says. The chooser's `Create new focus "<query>"` choice also puts the query
in Description, leaving Name for the user to provide. The chooser's plain
`Create a new focus` choice opens an empty form.

**Dispatch.** `handleNew` becomes async and is awaited by every caller. After
a submit, it sends one message with `expandPromptTemplates: true`:

```text
/skill:creating-focus
Name: <name>
Description: <description>
```

If `pi.sendUserMessage` is missing or throws, `handleNew` shows a warning. It
makes no catalog write and no binding change, so a prior focus stays bound.

**Creation skill.** `skills/creating-focus/SKILL.md` reads `Name:` and
`Description:` lines as user input. It uses the name as given and does not
rename it. It uses the description to omit questionnaire topics that it
already answers. Without these lines (RPC, headless), it treats the text as a
hint, as it does today.

**Inference skill.** New `skills/infer-focus/SKILL.md` with
`disable-model-invocation: true`, so it runs only as `/skill:infer-focus`. It
reads the focus catalog (`.agents/focus/foci/*/`), the injected current-focus
context, the conversation, and local project files. Then:

- One defensible match: name it, give the evidence, and tell the user to run
  `/focus use <id>`.
- Several possible matches: list them with evidence and ask the user to choose
  one by running `/focus use <id>`.
- The current session's saved binding history establishes a previous
  focus: suggest `/focus on`. Conversation text alone is not proof of a
  previous binding; when that history is not observable, do not guess.
- No defensible match: say so and stop. It may mention `/focus new`.

It never calls `focus_create`, never changes a binding, and never writes files.

**Run state.** Add `.patchmill/runs/` to `.gitignore` so Patchmill run state
cannot enter the PR.

## Architecture and design assessment

- **Domain modeling:** not applicable. The change uses existing terms
  (focus, binding, catalog, session branch) without new meanings. The
  repository has no glossary or ADRs.
- **Codebase design:** one new module, `focus-form.ts`. It hides the key
  handling, focus movement, validation, and rendering behind one function
  that returns values or `undefined`. `index.ts` keeps the decision of when to
  show it and what to send. The `ui.custom` seam already exists in Pi; tests
  use a fake `custom` that drives the form component directly. No new
  adapter.
- **Frontend design:** not applicable. This is a terminal form, not a
  browser page, so no HTML mockup. The text sketch above shows the layout.

## Testing

Automated tests (Node test runner, existing extension harness):

- Fresh startup with UI: no chooser, no message, unbound.
- Resume/reload without a valid binding: no UI, unbound. Valid resume: binding
  restored, no UI.
- Form: field editing, field movement, submit, cancel, blank fields, non-ASCII
  text, narrow width.
- `/focus new` in TUI: form first; submit sends one labeled message; cancel
  sends nothing and writes nothing.
- Chooser and `/skill:focus <query>` creation: form prefilled with the query.
- RPC and headless `/focus new`: today's dispatch.
- Dispatch failure: warning; prior binding and catalog unchanged.

Skill and README text: direct inspection only, per the Testing Value Gate.
Full check: `npm test && npm run typecheck`.

## Delivery

The issue branch now contains the eight earlier commits from
`whitmo/focus-conversational-new`, the Patchmill configuration, and this spec
and plan. One PR total against `main`. Do not merge into local `main`.
Exclude generated run state and unrelated package updates. No infrastructure
change.

## Visual explanation

How `/focus new` moves from command to focus, and where each step can stop
without writes:

```mermaid
flowchart TD
    A["/focus new [hint]"] --> B{"TUI?"}
    B -- "no (RPC, headless)" --> H["send /skill:creating-focus hint"]
    B -- yes --> F["showFocusForm: Name, Description"]
    F -- "Esc" --> X["stop: no message, no writes"]
    F -- "blank field" --> F
    F -- submit --> D["send skill + Name/Description"]
    D -- "send fails" --> W["warn: prior focus kept"]
    D --> Q["one ask_user_question for missing topics"]
    H --> Q
    Q -- cancel --> X
    Q --> C["focus_create: catalog, kb/overview.md, bind"]
```

Session start, by reason:

```text
session_start
  startup | new   → append unbound entry          (chooser call removed)
  resume | reload → restore branch binding or stay unbound
  fork            → copy source binding           (unchanged)
```

## Planning review

### Pass 1 — combined spec and plan

- Scope: spec and plan together (no gate; start of implementation). Other document: the plan.
- Reviewer: `reviewer`, model `anthropic/claude-opus-4-5`, thinking
  `high`. Base: `origin/main` `427dd38`; branch head `dc9237a`.
- Reviewed body SHA-256: spec `e815bf6fc7514650bb2f6882c6f417e2a27243ef1f7edb6438fd1b5a0127e465`; plan `25ff80f26ff02a9ead9851828aa8f9b2f7e4700d08d60b79d0f8f0a6f5ca9982`.
- Spec hash compared with the plan: `f698155783048a4b78245e3512ac26355493da17dc429d77a77482028f6d5d2c`.
- Survey: confirmed `startup`/`new` reach `handleChooser` in
  `session_start`; RPC has `hasUI` true with `custom()` undefined;
  pi-tui exports `Input`, `getKeybindings`, `truncateToWidth`,
  `visibleWidth`; `tsconfig.json` checks only `compact.ts`; host
  packages are `"*"` peers; harness lacks `mode` and `custom`.
- Findings:
  - S-1 (plan, suggestion): `--test-name-pattern 'silent'` may not match.
    **Rejected:** the pattern is a regular expression matched against test
    names; both new test names contain "silent".
  - S-2 (spec, suggestion): name the keybinding ID for Tab. **Rejected:**
    the spec fixes the keys; the choice of binding ID is the builder's, and
    tests send default key strings.
  - S-3 (plan, suggestion): note that `handleNew` gains `try/catch`.
    **Rejected:** the plan already says this; no change.
- Limits: did not read the full pi-tui `Input` source, the
  `ask_user_question` schema, or the eight earlier commits in detail.
- Confirmation: not needed (no blockers).
- Final body SHA-256: spec `f698155783048a4b78245e3512ac26355493da17dc429d77a77482028f6d5d2c`; plan `483861db81dc6cabfbf84f664349944ac4030e7f2cc3458cf384618dce3746f6`. These differ from the
  reviewed hashes only by the blank line added before this record.
- Outcome: `ready` for the reviewed revision. Later operator corrections
  align chooser prefill and session-local history with the approved design;
  the hashes above refer to the earlier revision. Review those corrections
  before implementing.
