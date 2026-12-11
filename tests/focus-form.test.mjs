import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { getKeybindings, visibleWidth } from "@earendil-works/pi-tui";

const require = createRequire(import.meta.url);
const { createJiti } = require("jiti");
const jiti = createJiti(import.meta.url, { moduleCache: false });
const { showFocusForm } = await jiti.import("../extensions/focus-form.ts");

const KEY = { tab: "\t", shiftTab: "\x1b[Z", enter: "\r", esc: "\x1b", up: "\x1b[A", down: "\x1b[B", backspace: "\x7f" };

/** Open the form through a fake ui.custom and return a driver. */
function openForm(initial) {
  let component;
  let renders = 0;
  const ui = {
    custom(factory) {
      return new Promise((resolve) => {
        component = factory(
          { requestRender() { renders += 1; } },
          { fg(_color, text) { return text; } },
          getKeybindings(),
          resolve,
        );
      });
    },
  };
  const result = showFocusForm(ui, initial);
  return {
    result,
    type(text) { for (const ch of text) component.handleInput(ch); },
    key(name) { component.handleInput(KEY[name]); },
    render(width = 80) { return component.render(width); },
    get renders() { return renders; },
  };
}

test("submits trimmed name and description after Enter on each field", async () => {
  const form = openForm();
  form.type("  Release planning ");
  form.key("enter");
  form.type(" Ship 2.0 ");
  form.key("enter");
  assert.deepEqual(await form.result, { name: "Release planning", description: "Ship 2.0" });
});

test("Escape cancels with undefined", async () => {
  const form = openForm({ description: "Ship 2.0" });
  form.type("Release");
  form.key("esc");
  assert.equal(await form.result, undefined);
});

test("blank fields keep the form open, show the required message, and focus the blank field", async () => {
  const form = openForm();
  let settled = false;
  form.result.then(() => { settled = true; });
  form.type("  ");
  form.key("enter");
  form.type("Some description");
  form.key("enter");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, "blank name must not submit");
  assert.ok(form.render().some((line) => line.includes("Name and description are required.")));
  // Focus returned to Name: typing lands there.
  form.type("Named");
  form.key("down");
  form.key("enter");
  assert.deepEqual(await form.result, { name: "Named", description: "Some description" });
});

test("Tab, Shift+Tab, Up and Down move between fields", async () => {
  const form = openForm();
  form.key("tab");
  form.type("D");
  form.key("shiftTab");
  form.type("N");
  form.key("down");
  form.type("e");
  form.key("up");
  form.type("a");
  form.key("tab");
  form.key("enter");
  assert.deepEqual(await form.result, { name: "Na", description: "De" });
});

test("prefill puts initial values in their fields and starts at the missing one", async () => {
  const described = openForm({ description: "Ship 2.0" });
  described.type("Release");
  described.key("enter");
  described.key("enter");
  assert.deepEqual(await described.result, { name: "Release", description: "Ship 2.0" });

  const appended = openForm({ description: "Ship" });
  appended.key("tab");
  appended.type(" 2.0");
  appended.key("shiftTab");
  appended.type("R");
  appended.key("tab");
  appended.key("enter");
  assert.deepEqual(await appended.result, { name: "R", description: "Ship 2.0" }, "typing after prefill appends");

  const named = openForm({ name: "Release" });
  named.type("Ship it");
  named.key("enter");
  assert.deepEqual(await named.result, { name: "Release", description: "Ship it" });
});

test("non-ASCII text is returned intact and narrow renders fit the width", async () => {
  const form = openForm();
  form.type("Planification été 🚀");
  for (const width of [80, 20, 8, 3]) {
    for (const line of form.render(width)) assert.ok(visibleWidth(line) <= width, `${JSON.stringify(line)} > ${width}`);
  }
  form.key("enter");
  form.type("中文说明");
  for (const line of form.render(20)) assert.ok(visibleWidth(line) <= 20);
  form.key("enter");
  assert.deepEqual(await form.result, { name: "Planification été 🚀", description: "中文说明" });
  assert.ok(form.renders > 0);
});
