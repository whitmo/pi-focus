# Focus Startup and Creation Implementation Plan

> **For agentic workers:** Patchmill kernel run: execute inline with the
> `executing-plans` skill. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start Pi without a focus dialog, restore only the resumed session's
binding, and make `/focus new` start with a two-field form before the agent
questionnaire.

**Architecture:** Leave session-local binding storage intact. Put the
new-focus TUI form in one module, `extensions/focus-form.ts`; `index.ts` only
decides when to show it and what to send to the creation skill. Keep
inference in an explicit, suggestion-only skill.

**Tech Stack:** TypeScript Pi extension, `@earendil-works/pi-tui` `Input`,
Node test runner with `jiti`, Markdown Pi skills.

**Spec:**
`docs/superpowers/specs/2026-12-08-issue-48-quiet-focus-startup-and-guided-creation-design.md`
(read its "Resolved details" first). Moved from the approved
`2026-12-08-focus-startup-and-creation.md`.

## Global Constraints

- New sessions are quietly unbound; only the resumed session branch's valid
  binding restores, never a project-wide last focus.
- One immediate form contains Name and Description; cancellation or a blank
  field makes no message, catalog, or binding change.
- The form shows only when `ctx.hasUI && ctx.mode === "tui"`. RPC and
  headless `/focus new [hint]` keep sending `/skill:creating-focus [hint]`.
- The questionnaire asks unanswered outcome, boundary, completion, and
  constraint questions together in one `ask_user_question` call;
  `focus_create` persists only after answers.
- `/skill:infer-focus` is opt-in (`disable-model-invocation: true`),
  read-only, and suggestion-only.
- Do not change `session_tree`, fork, or `pi-focus:bind-child` handling.
- One PR total, including the eight earlier commits. No generated run state,
  no unrelated package changes.

## Review Focus

- `/new` (reason `new`) uses the startup branch; it must also be quiet
  (Task 2).
- RPC host: `hasUI` true but `custom()` returns `undefined`; it must not look
  like a cancel (Task 3).
- Whitespace-only fields: no dispatch; form stays open (Task 3).
- Non-ASCII text at narrow width: no line wider than `width`; text intact
  (Task 3).
- `sendUserMessage` throws after a focus is bound: warning; binding and
  catalog unchanged (Task 3).

## File Map

- `extensions/index.ts`: remove the startup chooser; route `/focus new`,
  chooser creation, and `/skill:focus` creation through async `handleNew`;
  add `mode` and `ui.custom` to `CommandContext`.
- `extensions/focus-form.ts` (new): the form component and `showFocusForm`.
  No catalog writes, binding changes, or messages.
- `tests/focus-form.test.mjs` (new): form behavior through `showFocusForm`
  with a fake `custom`.
- `tests/focus-extension.test.mjs`: startup, resume, and creation tests;
  harness gains `mode` and `custom`.
- `skills/creating-focus/SKILL.md`: read `Name:` and `Description:` lines.
- `skills/infer-focus/SKILL.md` (new): explicit inference guidance.
- `README.md`: binding lifecycle, `/focus new`, `/skill:infer-focus`.
- `package.json`, `package-lock.json`: add `@earendil-works/pi-tui` peer.
- `tsconfig.json`: add `extensions/focus-form.ts` to `include`.
- `.gitignore`: add `.patchmill/runs/`.

### Task 1: Branch hygiene

**Files:** `.gitignore`.

- [ ] **Step 1:** Confirm the branch has the earlier work:
  `git merge-base --is-ancestor d5b04a2 HEAD` → exit 0.
- [ ] **Step 2:** Add `.patchmill/runs/` to `.gitignore`. Check:
  `git check-ignore .patchmill/runs/x` prints the path.
- [ ] **Step 3:** Commit `chore: ignore Patchmill run state`.

### Task 2: Quiet startup

**Files:** `extensions/index.ts` (`session_start` handler, ~line 238–260),
`tests/focus-extension.test.mjs` (lifecycle test ~line 356 and new tests),
`README.md` "Binding lifecycle".

- [ ] **Step 1: Add failing tests.**
  - `fresh startup and /new with UI are silent and unbound`: for reasons
    `startup` and `new`, a harness with `hasUI: true`, `mode: "tui"`, and a
    `select` that records calls. Assert `selectCalls === 0`,
    `userMessages.length === 0`, `contextText(h) === ""`, and the last branch
    entry is an unbound `pi-focus:binding`.
  - `resume without a valid binding is silent`: reasons `resume` and
    `reload`, `hasUI: true`, empty branch and a branch with a malformed
    binding entry. Assert no select calls, no messages, unbound.
  - Extend the valid-resume assertion in the lifecycle test with
    `selectCalls === 0`.
- [ ] **Step 2:** Run
  `node --test --test-name-pattern 'silent' tests/focus-extension.test.mjs`
  → the startup test fails (chooser is called).
- [ ] **Step 3:** Delete
  `if (ctx.hasUI) await handleChooser(ctx, pi, bindCatalogFocus, "", capabilities());`
  from the `session_start` handler. Leave the rest unchanged.
- [ ] **Step 4:** In README "Binding lifecycle", replace "an interactive user
  is asked to choose again" with "no focus dialog opens; use `/focus` or
  `/skill:infer-focus` to choose".
- [ ] **Step 5:** Run `npm test` → PASS. Fix older tests only where they
  expected the startup chooser (for example `select` stubs that return
  `undefined` for title `"Focus"`; these can stay as they are harmless).
- [ ] **Step 6:** Commit `feat: start focus sessions quietly`.

### Task 3: Two-field form and creation dispatch

**Files:** create `extensions/focus-form.ts`, `tests/focus-form.test.mjs`;
modify `extensions/index.ts` (`CommandContext` type, command handler
`sub === "new"`, `handleChooser`, `handleNew`), `tests/focus-extension.test.mjs`
(harness, tests at ~766–815), `package.json`, `package-lock.json`, `README.md`
"Commands".

**Interface:**

```ts
// extensions/focus-form.ts
export type FocusFormValues = { name: string; description: string };
type CustomFactory<T> = (
  tui: { requestRender(): void },
  theme: { fg(color: string, text: string): string },
  keybindings: { matches(data: string, id: string): boolean },
  done: (value: T) => void,
) => Component;
export type FocusFormUI = {
  custom<T>(factory: CustomFactory<T>): Promise<T | undefined>;
};
export function showFocusForm(
  ui: FocusFormUI,
  initial?: Partial<FocusFormValues>,
): Promise<FocusFormValues | undefined>;
```

`undefined` means cancel. Values are trimmed and non-empty.

**Form behavior (from the spec):** two pi-tui `Input` fields labeled Name and
Description; Tab / Shift+Tab / Up / Down move focus; Enter on Name moves to
Description; Enter on Description submits; a blank field keeps the form open,
shows `Name and description are required.`, and focuses the first blank
field; Escape (`tui.select.cancel`) calls `done(undefined)`. Set `focused` on
the active `Input` and on the form (pi-tui `Focusable`) so the cursor marker
shows. Truncate every rendered line with `truncateToWidth(line, width)`.
Forward other keys to the active `Input`.

- [ ] **Step 1: Write failing form tests** in `tests/focus-form.test.mjs`.
  Load the module with `jiti` as the extension tests do. The fake `ui.custom`
  calls the factory with a stub `tui`, an identity `theme.fg`, the real
  pi-tui keybindings (`getKeybindings()` from `@earendil-works/pi-tui`), and
  a `done` that resolves the promise; the test keeps the component and sends
  raw key strings (`"\t"`, `"\r"`, `"\x1b"`, `"\x1b[A"`, `"\x1b[B"`, text).
  Cases:
  - type name, Enter, type description, Enter → exact trimmed values.
  - Escape → `undefined`.
  - `"  "` name, Enter twice → still open; render contains the required
    message; then fix the name and submit → values.
  - Up/Down/Tab move between fields (typing lands in the right field).
  - `initial: { description: "Ship 2.0" }` and `{ name: "Release" }` prefill.
  - Name `"Planification été 🚀"`, description `"中文说明"` → returned intact.
  - `render(20)`: every line has `visibleWidth(line) <= 20`.
- [ ] **Step 2:** Run `node --test tests/focus-form.test.mjs` → FAIL (module
  missing).
- [ ] **Step 3:** Implement `extensions/focus-form.ts` to the interface above.
  Add `"@earendil-works/pi-tui": "*"` to `peerDependencies` (Pi packages
  docs require host packages as `"*"` peers), then
  `npm install --package-lock-only` and check that the lock diff is only the
  root peer entry. `tsconfig.json` checks only `extensions/compact.ts`; add
  `extensions/focus-form.ts` to `include` so `npm run typecheck` covers the
  new module (do not add `index.ts` in this change).
- [ ] **Step 4:** Run `node --test tests/focus-form.test.mjs` → PASS.
- [ ] **Step 5: Update extension tests.** Harness: add `mode` (default
  `"tui"` when `hasUI`, else `undefined`; allow override) and `ui.custom`
  that calls `options.custom?.(factory)` (default `undefined`). Add a helper
  that answers the form with given values by driving the component, or
  returns `undefined` for cancel. Replace the "must not use fixed input
  dialogs" tests with:
  - `/focus new Ship 2.0` in TUI: form opens with Description `Ship 2.0`;
    submit `{ name: "Release", description: "Ship 2.0" }` → one message
    `"/skill:creating-focus\nName: Release\nDescription: Ship 2.0"` with
    `expandPromptTemplates: true`; catalog still has 2 foci.
  - Cancel → no message, catalog unchanged, binding unchanged.
  - Chooser `Create new focus "New Initiative"` via
    `/skill:focus focus on New Initiative` → form Description prefilled
    `New Initiative`, Name empty; submit → one message.
  - `mode: "rpc"`, `hasUI: true` and headless `hasUI: false`:
    `/focus new Release planning` → no `custom` call; one message
    `/skill:creating-focus Release planning` (today's format).
  - Bound to Alpha, `sendUserMessage` throws → warning notice; still bound
    to Alpha; catalog unchanged. Keep the existing
    `omitSendUserMessage` test.
- [ ] **Step 6:** Run
  `node --test --test-name-pattern 'new focus|chooser' tests/focus-extension.test.mjs`
  → FAIL.
- [ ] **Step 7: Wire `index.ts`.** Add `mode?: string` and
  `custom` (as `FocusFormUI["custom"]`) to `CommandContext.ui`/`ctx`. Make
  `handleNew(ctx, pi, initial: Partial<FocusFormValues> = {}, hint = "")`
  async:
  1. If `!pi.sendUserMessage`: warn (existing text) and return.
  2. If `ctx.hasUI && ctx.mode === "tui"`: `await showFocusForm(ctx.ui,
     initial)`; on `undefined` return; build the labeled message.
     Otherwise use `/skill:creating-focus` plus the trimmed hint.
  3. Send through `sendFocusMessage(..., true)` inside `try`; on error
     `ctx.ui.notify("focus: could not start focus creation: <message>", "warning")`.
  Callers: command `new` →
  `await handleNew(ctx, pi, { description: hint }, hint)`; chooser
  `Create a new focus` → `handleNew(ctx, pi)`; chooser
  `Create new focus "<query>"` → `handleNew(ctx, pi, { description: query }, query)`.
- [ ] **Step 8:** In README "Commands", describe `/focus new [description]`:
  TUI opens a Name/Description form, then one questionnaire for missing
  topics; other hosts send the hint to the skill.
- [ ] **Step 9:** Run
  `node --test tests/focus-form.test.mjs tests/focus-extension.test.mjs && npm run typecheck`
  → PASS. Commit `feat: open a name and description form for /focus new`.

### Task 4: Skills and README

**Files:** `skills/creating-focus/SKILL.md`, create
`skills/infer-focus/SKILL.md`, `README.md`.

- [ ] **Step 1:** Creation skill: add that `Name:` and `Description:` lines
  are user input; use the name as given; omit questionnaire topics the
  description already answers; without those lines, treat the text as a
  hint (current rule). Keep the one-call questionnaire, cancel-without-write,
  and single `focus_create` rules.
- [ ] **Step 2:** Create `skills/infer-focus/SKILL.md` with frontmatter
  `name: infer-focus`, a `description` that starts "Use only when the user
  runs /skill:infer-focus", and `disable-model-invocation: true`. Body: the
  read sources, the four outcomes (one match → `/focus use <id>`; several →
  list and ask the user to pick with `/focus use <id>`; observable saved
  prior binding in this session → `/focus on` without inferring it solely
  from conversation text; none → say so and stop, may mention `/focus new`),
  and the prohibitions (no `focus_create`, no binding change, no writes, no
  weak match stated as certain). Skills load from `skills/` via
  `resources_discover`; no code change.
- [ ] **Step 3:** README: add `/skill:infer-focus` under "Commands".
- [ ] **Step 4:** Verify by inspection: frontmatter parses (three fields),
  commands named in the skills exist in `focusHelp()`/`SUBCOMMANDS`. No new
  tests for Markdown text (Testing Value Gate).
- [ ] **Step 5:** Run `npm test && npm run typecheck` → PASS. Commit
  `feat: add explicit infer-focus skill and guided creation input`.

### Task 5: Verify and hand off

- [ ] **Step 1:** `npm test && npm run typecheck && git diff --check && git show --check HEAD` → PASS.
- [ ] **Step 2:** Fetch `origin/main`, inspect `git diff origin/main...HEAD`
  (not just `--stat`) for all earlier focus commits, `.patchmill/` skills,
  `patchmill.config.json`, the docs, and this change. Confirm no generated
  `.patchmill/runs/`, unrelated package changes, or missing prior commits.
- [ ] **Step 3:** Confirm one implementation PR targets current `main`,
  links issue #48, and reports checks and exclusions. Do not merge into
  local `main`; clean idle owned worktrees/branches after handoff.

## Visual explanation

Task order and what each task owns:

```mermaid
flowchart LR
    T1["1 Branch hygiene\n.gitignore"] --> T2["2 Quiet startup\nindex.ts session_start"]
    T2 --> T3["3 Form + dispatch\nfocus-form.ts, handleNew"]
    T3 --> T4["4 Skills + README\ncreating-focus, infer-focus"]
    T4 --> T5["5 Verify, one PR"]
```

Call change for `/focus new` (Task 3):

```diff
 focus command "new"
-  handleNew(ctx, pi, hint)            // sync, sends hint
+  await handleNew(ctx, pi, { description: hint }, hint)
+    if TUI: showFocusForm(ctx.ui, initial) → values | undefined
+    send "/skill:creating-focus\nName: …\nDescription: …"
+    else: send "/skill:creating-focus <hint>"
+    on send error: warn, binding unchanged
```

## Planning review

### Pass 1 — combined spec and plan

- Scope: spec and plan together (no gate; start of implementation). Other document: the spec.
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
- Outcome: `ready` for the reviewed revision. Subsequent operator corrections
  align the chooser hint, session-local history wording, and final PR checks
  with the approved source design/plan. The hashes above describe the earlier
  reviewed revision, not the current document; review these corrections before
  implementation.
