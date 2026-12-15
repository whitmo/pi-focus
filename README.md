# pi-focus

Project-local work focus for [Pi](https://github.com/badlogic/pi-mono). It keeps a running agent's bound work objective visible in provider context, offers an interactive `/focus` command UI, and guards tool calls against the bound focus path's declared tools.

## Install

```bash
pi install git:github.com/whitmo/pi-focus
```

Use `pi install -l` inside a project for project-local installation.

## Extensions

The package exposes two independently filterable extension roots:

- `extensions/index.ts` — focus selection, context, and tool-policy guard
- `extensions/compact.ts` — background compaction commands, tool, and hooks

Disable either root with Pi's package extension filtering without disabling the other.

## Storage

Focus definitions and resources are isolated to the project root found from Pi's current working directory:

```text
.agents/focus/
├── .catalog-v1.yaml           # completed-catalog marker; never a selection
├── .state.lock                # migration sentinel blocking v0.1 writers
└── foci/
    └── <focus-id>/
        ├── focus.md            # YAML frontmatter plus free-form Markdown
        ├── retired.yaml        # present instead of focus.md after retirement
        ├── kb/
        ├── state/
        └── subfocuses/
            └── <subfocus-id>/
                ├── subfocus.md # YAML frontmatter plus free-form Markdown
                ├── kb/
                └── state/
```

Directory enumeration is the catalog. `.catalog-v1.yaml` marks a completed v0.1 migration; it never stores an active or last selection. Focus and subfocus definition revisions are captured in immutable `pi-focus:binding` custom entries in Pi's session JSONL.

Project-owned focus metadata and new pi-focus runtime data use YAML/Markdown.
Pi-owned session JSONL and native configuration formats are unchanged.
Agent-created session foci live only in session binding entries, not in
`.agents/focus/foci/`. Each binding carries up to 32 private records (32 KB
serialized); resume restores them and fork copies an isolated snapshot.
Legacy artifacts and user-owned `state/` contents are preserved, not
converted or destructively cleaned up.

Retiring a focus removes its descriptor but preserves its `kb/` and `state/` data. Migration also preserves retired and neighboring KB/state data during the cross-version transition.

## Binding lifecycle

Each running agent owns its active and last focus snapshots. Editing the
exact active target refreshes only the calling session's binding. Other
catalog edits leave its binding unchanged. `/focus use` explicitly
captures the latest catalog revision, while `/focus on` restores the
previously captured revision.

- Initial startup, `/new`, and process restart start unbound; no focus dialog opens. Use `/focus` or `/skill:infer-focus` to choose.
- `/resume` and hot `/reload` restore the latest valid binding on the current session branch.
- `/fork` and `/clone` copy the selected source branch's latest binding, then the new session changes independently.
- A launcher may request `pi-focus:bind-child` on the child-local extension bus after extension binding and before the first prompt. The request selects catalog IDs, persists a local immutable snapshot, and acknowledges success or failure synchronously. It never inherits or changes the parent's binding, activates a loadout, or steers the child. `pi-subagents` exposes this as `Agent.focus`; omitted selectors retain the unbound behavior.

## Commands

- `/focus` — view, switch, or start creating a focus
- `/focus <query>` — choose an exact/related focus or start a new one
  (a new focus opens the form with the query as its description)
- `/focus new [description]` — in the TUI, open a form with Name and
  Description (the argument prefills Description). Escape or a blank field
  sends nothing and writes nothing. After submit, the agent asks the
  remaining outcome, boundary, completion, and constraint questions in one
  `ask_user_question` call (when available), then creates the focus and
  `kb/overview.md`. In RPC and headless hosts, the argument goes to the
  agent as a hint. A failed hand-off warns and keeps the current focus.
- `/skill:infer-focus` — on request only, suggest an existing focus that
  fits the project and conversation, or `/focus on`. It never binds or
  creates a focus; confirm with `/focus use <id>` or `/focus on`. It stops
  when nothing fits.
- `/focus edit [<focus-id> [<subfocus-id>]]` — edit metadata or activation
  declarations in an interactive host. `/focus edit` edits the active
  project focus or subfocus; `/focus edit alpha` edits the `alpha` focus
  itself; `/focus edit alpha alpha-child` edits its `alpha-child` subfocus.
  Naming a different target does not switch or refresh the active binding.
- `/focus rename [new name]` — rename the active focus or subfocus display
  name without changing IDs, paths, KB, or state. With no name, open an
  editor prefilled with the current name; cancel or blank input changes
  nothing. Headless hosts require an explicit name. Stale captured
  revisions are rejected; only the calling session refreshes its binding.
- `/focus drop` — leave the active subfocus for its captured parent
  snapshot, or unbind a top-level focus while retaining it for `/focus on`.
  No active focus is harmless. Works headlessly and never deletes data.
  The resulting binding is restored on `/resume`.
- `/focus on|use|delete|kb|expand|narrow|off|status|help`

- `/focus up` — return to the captured parent in this session without
  deleting the subfocus, its KB, or its state. Works headlessly and
  changes nothing without an active subfocus.
- `/focus on|use|edit|delete|kb|expand|narrow|off|status|help`
- `/focus lock project` — human-only: constrain agent changes to this
  project's focus or its session subfoci
- `/focus lock exact` — human-only: lock the active subfocus exactly
- `/focus unlock` — human-only: remove the session hard lock

Agent tools: `focus_session_create` accepts `name`, optional `parentFocusId`
(selected durable project focus), optional `goals`, `scope`, `constraints`,
`notes`, and required `reason`; `focus_session_select` accepts
`sessionFocusId` and `reason`; `focus_project_select` accepts `focusId`,
optional `subfocusId`, and `reason`; `focus_session_promote` accepts
`sessionFocusId` and `reason`. Session focus is the default for agent-created
work; an unparented one is allowed. Promotion reuses equivalent project
records, retains scope and notes, and binds the published record. A private
record has no project KB or state directory until promotion.

Every agent change announces old and new focus plus reason visibly before
writing binding or catalog history. TUI/RPC hosts support synchronous
announcements; print/JSON hosts reject these agent actions rather than
switch silently. Human selection without a hard lock is guidance: an agent
may change it after announcing why. Only humans set, replace, or remove
hard locks. `/focus new` and its `focus_create` tool continue to create
human-requested durable foci with a wiki.
- `/focus-compact` — schedule background compaction and return immediately
- `/focus-compact-model [provider:model|off]` — show or set the session-local summary model override
- `/focus-compact-history` — show background compactions from the active session branch

Agents can schedule the same work with the `focus_compact` tool. Repeated triggers coalesce into the one active job.

## Background compaction

At a trigger, `compact.ts` appends an invisible boundary before starting asynchronous summarization. Interaction continues while it summarizes the complete logical context before that boundary through the captured focus lens. When the result is ready and still valid, Pi's native compaction path replaces the pre-boundary logical context with the summary and preserves every post-boundary entry.

Automatic scheduling uses the exact soft cap `min(150,000, floor(0.75 × current model context window))`. Missing usage or context-window data disables only automatic scheduling; manual scheduling remains available.

The summary model defaults to the current session model at capture time. `/focus-compact-model` stores an optional override only in versioned entries on that session's active branch; it does not write project focus state or global Pi settings.

Pi's append-only session JSONL remains the archive: original entries are not rewritten or deleted. `/focus-compact-history` reads native compaction entries and creates no duplicate transcript or index file. An uncommitted job is in-memory only and does not resume across process restarts.

If hard context overflow occurs before a background result is ready, the extension leaves recovery to Pi's default blocking compaction.

## Rollout compatibility

Only one extension may own generic compaction hooks during rollout. Disable competing generic compaction and compact-model handlers before enabling `compact.ts`. Configurable `pi-vcc` and Goosedump workflows are deferred to the next PR.

## Guard-only tool policy

A bound focus or subfocus may declare allowed tool names. `pi-focus` guards each tool call: undeclared, unregistered, and inactive declared tools are blocked. A missing declaration adds no restriction; an explicit empty declaration blocks ordinary tools. `focus_create` and `ask_user_question` remain available for focus creation when active in the host. Focus-management tools bypass only the focus declaration, never host registration or activation. When both focus and subfocus declare tools, the effective declaration is their intersection.

`pi-focus` never calls `setActiveTools`. It neither enables nor disables host tools, and it does not restore tool sets. The declaration is only a guard over tools already active in the host.

`@earendil-works/pi-coding-agent` and `typebox` are required peers. `pi-loadout` and `@juicesharp/rpiv-ask-user-question` are optional peers; `pi-focus` works without either optional package.

When `pi-loadout` is installed, use `/loadout` to change the session's host tool set. The change applies live. `pi-focus` reads Pi's current active tools for every injected context and guarded tool call, so a declared focus policy is always intersected with the latest loadout. A focus with no tool declaration adds no guard: the current host loadout remains authoritative. `pi-focus` never calls `setActiveTools`, copies a session loadout into project focus metadata, or restores tools when a focus changes.

A `loadoutPreset` value is declarative metadata, not an automatic preset application. Apply it explicitly with pi-loadout (for example, `/loadout use <name>`). Older loadout extensions exposing an active `loadout_profile` tool are still reported as a legacy integration. If neither interface exists, focus context and guards continue to work with the host's existing tool set.

Monitor, script, and subagent intents are also declarative runbooks: they require explicit actions. Automatic runtime supervision is not included.

## Test

```bash
npm test
```
