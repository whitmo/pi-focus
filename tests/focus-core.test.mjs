import assert from "node:assert/strict";
import test from "node:test";
import { canAgentSelect, setHumanFocusLock, createLocalFocusBinding } from "../extensions/focus-session.mjs";

import {
  addFocusNote,
  addSubfocusNote,
  createEmptyCatalog,
  createFocus,
  createSubfocus,
  createSessionFocus,
  selectSessionPath,
  promoteSessionFocus,
  findFocusPath,
  findMatchingFoci,
  normalizeFocusCatalog,
  normalizeLegacyFocusState,
  retireFocus,
  summarizeFocusPath,
  updateFocus,
  updateSubfocus,
} from "../extensions/focus-core.mjs";

const NOW = "2026-09-02T00:00:00.000Z";
const LATER = "2026-09-02T00:00:01.000Z";
const LATEST = "2026-09-02T00:00:02.000Z";
const LAST = "2026-09-02T00:00:03.000Z";

test("session focus creation and selection stay private, with an optional captured project parent", () => {
  const project = createFocus(createEmptyCatalog(), { name: "Project" }, NOW);
  const parent = findFocusPath(project.catalog, project.focus.id);
  const empty = { agentSessionId: "session-a", capturedAt: NOW, active: null, last: null };
  const unparented = createSessionFocus(empty, { name: "Explore", scope: "private", notes: ["note"] }, null, NOW);
  assert.equal(unparented.path.focus.session, true);
  assert.equal(unparented.binding.sessionFoci.length, 1);
  assert.equal(selectSessionPath(unparented.binding, unparented.path.focus.id).focus.name, "Explore");
  const child = createSessionFocus({ ...unparented.binding, active: parent }, { name: "Slice" }, parent, NOW);
  assert.equal(child.path.focus.id, project.focus.id);
  assert.equal(child.path.subfocus.session, true);
  assert.equal(selectSessionPath(child.binding, child.path.subfocus.id).focus.id, project.focus.id);
  assert.equal(project.catalog.foci[0].subfocuses.length, 0);
  assert.throws(() => createSessionFocus(empty, { name: "bad" }, parent, NOW), /parent/i);
  assert.throws(() => createSessionFocus(empty, { name: "bad", notes: ["x".repeat(2001)] }), /invalid/i);
});

test("private child IDs cannot masquerade as durable exact-locked subfoci", () => {
  const parent = createFocus(createEmptyCatalog(), { name: "Project" }, NOW);
  const withChild = createSubfocus(parent.catalog, parent.focus.id, { name: "session-slice" }, NOW);
  const lockedPath = findFocusPath(withChild.catalog, parent.focus.id, withChild.subfocus.id);
  const selectedParent = findFocusPath(withChild.catalog, parent.focus.id);
  const binding = createLocalFocusBinding({ agentSessionId: "session", capturedAt: NOW, active: lockedPath, last: lockedPath });
  const locked = setHumanFocusLock(binding, { kind: "exact", focusId: parent.focus.id, subfocusId: withChild.subfocus.id });
  const created = createSessionFocus({ ...locked, active: selectedParent }, { name: "Slice" }, selectedParent, NOW);
  assert.equal(canAgentSelect(locked, created.path), false);
  assert.equal(canAgentSelect(locked, lockedPath), true);
});

test("promotion preserves scope and reuses only equivalent records in the same parent", () => {
  const empty = { agentSessionId: "session-a", capturedAt: NOW, active: null, last: null };
  const { binding, path } = createSessionFocus(empty, { name: "Explore", scope: "specific", notes: ["keep"] }, null, NOW);
  const result = promoteSessionFocus(createEmptyCatalog(), binding.sessionFoci[0], null);
  assert.equal(result.focus.scope, "specific");
  assert.deepEqual(result.focus.notes, ["keep"]);
  assert.equal(promoteSessionFocus(result.catalog, binding.sessionFoci[0], null).focus.id, result.focus.id);
  const other = createFocus(result.catalog, { name: "Explore", scope: "different" }, NOW);
  assert.equal(promoteSessionFocus(other.catalog, binding.sessionFoci[0], null).focus.id, result.focus.id);
  assert.equal(path.focus.session, true);
});

test("keeps exact matches and caps related matches at five in stored order", () => {
  const foci = [
    { id: "related-1", name: "Related 1", goals: "Alligator" },
    { id: "alligator", name: "Alligator", goals: "Habitat" },
    { id: "related-2", name: "Related 2", goals: "Alligator" },
    { id: "related-3", name: "Related 3", goals: "Alligator" },
    { id: "related-4", name: "Related 4", goals: "Alligator" },
    { id: "related-5", name: "Related 5", goals: "Alligator" },
    { id: "related-6", name: "Related 6", goals: "Alligator" },
    { id: "related-7", name: "Related 7", goals: "Alligator" },
  ];

  assert.deepEqual(findMatchingFoci(foci, "ALLIGATOR").map((focus) => focus.id), [
    "alligator",
    "related-1",
    "related-2",
    "related-3",
    "related-4",
    "related-5",
  ]);
});

test("normalizes catalogs without exposing legacy selection fields", () => {
  const catalog = normalizeFocusCatalog({
    activeFocusId: "legacy",
    lastFocusId: "legacy",
    foci: [{
      id: "legacy",
      name: "Legacy",
      goals: "Keep working",
      revision: 1,
      createdAt: NOW,
      updatedAt: NOW,
    }],
    retiredFocusIds: [],
  });

  assert.deepEqual(catalog.foci[0].activation, undefined);
  assert.equal(catalog.foci[0].subfocuses.length, 0);
  assert.equal("activeFocusId" in catalog, false);
  assert.equal("lastFocusId" in catalog, false);
});

test("normalizes legacy state with nullable timestamps for deterministic migration", () => {
  const state = normalizeLegacyFocusState({
    activeFocusId: "legacy",
    lastFocusId: "legacy",
    foci: [{
      id: "legacy",
      name: "Legacy",
      createdAt: null,
      updatedAt: null,
      subfocuses: [{
        id: "legacy-child",
        name: "Legacy child",
        createdAt: null,
        updatedAt: null,
      }],
    }],
    updatedAt: null,
  });

  assert.equal(state.activeFocusId, "legacy");
  assert.equal(state.lastFocusId, "legacy");
  assert.equal(state.updatedAt, null);
  assert.equal(state.foci[0].createdAt, null);
  assert.equal(state.foci[0].updatedAt, null);
  assert.equal(state.foci[0].subfocuses[0].createdAt, null);
  assert.equal(state.foci[0].subfocuses[0].updatedAt, null);
});

test("creates and updates revisioned focus records without selection state", () => {
  const created = createFocus(createEmptyCatalog(), { name: "Focus A" }, NOW);
  assert.equal(created.focus.revision, 1);
  assert.equal(created.focus.createdAt, NOW);
  assert.equal(created.catalog.foci[0].id, "focus-a");
  assert.equal("activeFocusId" in created.catalog, false);

  const updated = updateFocus(
    created.catalog,
    created.focus.id,
    { createdAt: NOW, revision: 1 },
    { goals: "new goal" },
    LATER,
  );
  assert.equal(updated.focus.revision, 2);
  assert.equal(updated.focus.goals, "new goal");
  assert.throws(
    () => updateFocus(
      updated.catalog,
      updated.focus.id,
      { createdAt: NOW, revision: 1 },
      { scope: "stale" },
      LATER,
    ),
    /stale catalog revision/,
  );
  assert.throws(
    () => updateFocus(
      updated.catalog,
      updated.focus.id,
      { createdAt: LATER, revision: 2 },
      { scope: "replaced record" },
      LATEST,
    ),
    /stale catalog revision/,
  );
});

test("validates bounded inert activation declarations across focus mutations", () => {
  const monitors = Array.from({ length: 8 }, (_, index) => `monitor-${index}`);
  const scripts = Array.from({ length: 8 }, (_, index) => `script-${index}`);
  const agents = Array.from({ length: 8 }, (_, index) => `agent-${index}`);
  const created = createFocus(createEmptyCatalog(), {
    name: "Foo",
    activation: {
      loadoutPreset: "team-default",
      monitors,
      scripts,
      agents,
      command: "must be stripped",
    },
  }, NOW);

  const declarations = {
    loadoutPreset: "team-default",
    monitors: monitors.slice(0, 8),
    scripts: scripts.slice(0, 8),
    agents: agents.slice(0, 8),
  };
  assert.deepEqual(created.focus.activation, declarations);

  const noted = addFocusNote(
    created.catalog,
    created.focus.id,
    { createdAt: NOW, revision: 1 },
    "Keep this context",
    LATER,
  );
  const updated = updateFocus(
    noted.catalog,
    noted.focus.id,
    { createdAt: NOW, revision: 2 },
    { activation: { tools: ["bash"] } },
    LATEST,
  );
  assert.deepEqual(updated.focus.activation, { tools: ["bash"], ...declarations });
  assert.deepEqual(updated.focus.notes, ["Keep this context"]);
  assert.deepEqual(
    createFocus(createEmptyCatalog(), {
      name: "Nine tools",
      activation: { tools: Array.from({ length: 9 }, (_, index) => `tool-${index}`) },
    }, NOW).focus.activation,
    { tools: Array.from({ length: 9 }, (_, index) => `tool-${index}`) },
  );
  assert.throws(
    () => createFocus(createEmptyCatalog(), {
      name: "Long tool",
      activation: { tools: ["x".repeat(201)] },
    }, NOW),
    /invalid activation metadata/i,
  );
  assert.throws(
    () => createFocus(createEmptyCatalog(), {
      name: "Nine monitors",
      activation: { monitors: Array.from({ length: 9 }, (_, index) => `monitor-${index}`) },
    }, NOW),
    /invalid activation metadata/i,
  );

  assert.throws(
    () => updateFocus(
      updated.catalog,
      updated.focus.id,
      { createdAt: NOW, revision: 3 },
      { activation: null },
      LAST,
    ),
    /invalid activation metadata/i,
  );
  assert.throws(
    () => updateFocus(
      updated.catalog,
      updated.focus.id,
      { createdAt: NOW, revision: 3 },
      { activation: "not declarations" },
      LAST,
    ),
    /invalid activation metadata/i,
  );
});

test("retires focus IDs with revision checks and never reuses them", () => {
  const created = createFocus(createEmptyCatalog(), { name: "Foo" }, NOW);
  assert.throws(
    () => retireFocus(created.catalog, created.focus.id, { createdAt: NOW, revision: 2 }),
    /stale catalog revision/,
  );

  const retired = retireFocus(
    created.catalog,
    created.focus.id,
    { createdAt: NOW, revision: 1 },
  );
  assert.deepEqual(retired.catalog.retiredFocusIds, ["foo"]);
  assert.deepEqual(retired.catalog.foci, []);

  const replacement = createFocus(retired.catalog, { name: "Foo" }, LATER);
  assert.equal(replacement.focus.id, "foo-2");
});

test("subfocuses own revisions, context, activation, notes, and path snapshots", () => {
  const created = createFocus(createEmptyCatalog(), {
    name: "Focus A",
    goals: "parent goal",
  }, NOW);
  const childCreated = createSubfocus(created.catalog, created.focus.id, {
    name: "Subfocus A",
    goals: "child goal",
    scope: "child scope",
    constraints: "child constraint",
    planningDocs: ["docs/child.md"],
    refs: ["DISC-1000"],
    notes: ["first note"],
    activation: { tools: [], command: "must be stripped" },
  }, LATER);

  assert.equal(childCreated.focus.revision, 1);
  assert.equal(childCreated.focus.updatedAt, NOW);
  assert.equal(childCreated.subfocus.revision, 1);
  assert.equal(childCreated.subfocus.parentId, created.focus.id);
  assert.deepEqual(childCreated.subfocus.activation, { tools: [] });
  assert.deepEqual(childCreated.subfocus.planningDocs, ["docs/child.md"]);
  assert.deepEqual(childCreated.subfocus.refs, ["DISC-1000"]);

  const childUpdated = updateSubfocus(
    childCreated.catalog,
    created.focus.id,
    childCreated.subfocus.id,
    { createdAt: LATER, revision: 1 },
    { goals: "updated child goal", activation: { tools: ["bash"] } },
    LATEST,
  );
  assert.equal(childUpdated.focus.revision, 1);
  assert.equal(childUpdated.subfocus.revision, 2);
  assert.equal(childUpdated.subfocus.goals, "updated child goal");
  assert.deepEqual(childUpdated.subfocus.activation, { tools: ["bash"] });
  assert.throws(
    () => updateSubfocus(
      childUpdated.catalog,
      created.focus.id,
      childUpdated.subfocus.id,
      { createdAt: LATER, revision: 1 },
      { scope: "stale" },
      LAST,
    ),
    /stale catalog revision/,
  );

  const noted = addSubfocusNote(
    childUpdated.catalog,
    created.focus.id,
    childUpdated.subfocus.id,
    { createdAt: LATER, revision: 2 },
    "second note",
    LAST,
  );
  assert.equal(noted.focus.revision, 1);
  assert.equal(noted.subfocus.revision, 3);
  assert.deepEqual(noted.subfocus.notes, ["first note", "second note"]);

  const path = findFocusPath(
    noted.catalog,
    created.focus.id,
    childCreated.subfocus.id,
  );
  assert.deepEqual(path, {
    focus: {
      kind: "focus",
      id: "focus-a",
      parentId: null,
      name: "Focus A",
      createdAt: NOW,
      updatedAt: NOW,
      revision: 1,
      goals: "parent goal",
      scope: "",
      constraints: "",
      planningDocs: [],
      refs: [],
      notes: [],
    },
    subfocus: {
      kind: "subfocus",
      id: "subfocus-a",
      parentId: "focus-a",
      name: "Subfocus A",
      createdAt: LATER,
      updatedAt: LAST,
      revision: 3,
      goals: "updated child goal",
      scope: "child scope",
      constraints: "child constraint",
      planningDocs: ["docs/child.md"],
      refs: ["DISC-1000"],
      notes: ["first note", "second note"],
      activation: { tools: ["bash"] },
    },
  });
  assert.equal(Object.isFrozen(path), true);
  assert.equal(Object.isFrozen(path.subfocus), true);
  assert.equal(summarizeFocusPath(path), [
    "Focus: Focus A",
    "Goals: parent goal",
    "Subfocus: Subfocus A",
    "Subfocus goals: updated child goal",
    "Subfocus scope: child scope",
    "Subfocus constraints: child constraint",
  ].join("\n"));
});

test("rejects sparse catalog and activation lists", () => {
  const sparseFoci = Array(1);
  const sparsePlanningDocs = ["plan", , "reference"];
  const sparseTools = ["read", , "grep"];

  assert.throws(
    () => normalizeFocusCatalog({ foci: sparseFoci }),
    /invalid catalog schema/i,
  );
  assert.throws(
    () => createFocus(createEmptyCatalog(), { name: "Sparse planning", planningDocs: sparsePlanningDocs }, NOW),
    /invalid catalog schema/i,
  );
  assert.throws(
    () => createFocus(createEmptyCatalog(), { name: "Sparse tools", activation: { tools: sparseTools } }, NOW),
    /invalid activation metadata/i,
  );
});

test("focus and subfocus IDs reserve suffix space within 200 characters", () => {
  const longName = "A".repeat(250);
  const first = createFocus(createEmptyCatalog(), { name: longName }, NOW);
  const second = createFocus(first.catalog, { name: longName }, LATER);
  assert.equal(first.focus.id, "a".repeat(200));
  assert.equal(second.focus.id, `${"a".repeat(198)}-2`);
  assert.equal(first.focus.id.length, 200);
  assert.equal(second.focus.id.length, 200);

  const firstChild = createSubfocus(second.catalog, first.focus.id, { name: longName }, LATEST);
  const secondChild = createSubfocus(firstChild.catalog, first.focus.id, { name: longName }, LAST);
  assert.equal(firstChild.subfocus.id, "a".repeat(200));
  assert.equal(secondChild.subfocus.id, `${"a".repeat(198)}-2`);
  assert.equal(firstChild.subfocus.id.length, 200);
  assert.equal(secondChild.subfocus.id.length, 200);
});
