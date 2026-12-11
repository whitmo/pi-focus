import { Input, matchesKey, truncateToWidth, visibleWidth, type Component, type Focusable } from "@earendil-works/pi-tui";

/** Values from a submitted new-focus form. Both are trimmed and non-empty. */
export type FocusFormValues = { name: string; description: string };

type FormKeybindings = { matches(data: string, id: string): boolean };
type FormTheme = { fg(color: string, text: string): string };
type FormTUI = { requestRender(): void };

export type CustomFactory<T> = (
  tui: FormTUI,
  theme: FormTheme,
  keybindings: FormKeybindings,
  done: (value: T) => void,
) => Component | Promise<Component>;

export type FocusFormUI = {
  custom<T>(factory: CustomFactory<T>): Promise<T | undefined>;
};

const LABELS = ["Name", "Description"] as const;
const LABEL_WIDTH = Math.max(...LABELS.map((label) => label.length)) + 2;
const REQUIRED = "Name and description are required.";
const HINT = "Tab/↑↓ move · Enter next/submit · Esc cancel";

/**
 * Show the two-field new-focus form. Resolves to trimmed values on submit,
 * or `undefined` when the user cancels. Never writes state or sends messages.
 */
export async function showFocusForm(
  ui: FocusFormUI,
  initial: Partial<FocusFormValues> = {},
): Promise<FocusFormValues | undefined> {
  const result = await ui.custom<FocusFormValues | undefined>((tui, theme, keybindings, done) =>
    new FocusForm(tui, theme, keybindings, done, initial));
  return result ?? undefined;
}

class FocusForm implements Component, Focusable {
  private readonly inputs: [Input, Input];
  private active = 0;
  private showRequired = false;
  private finished = false;
  private _focused = false;

  constructor(
    private readonly tui: FormTUI,
    private readonly theme: FormTheme,
    private readonly keybindings: FormKeybindings,
    private readonly done: (value: FocusFormValues | undefined) => void,
    initial: Partial<FocusFormValues>,
  ) {
    this.inputs = [new Input({ prompt: "" }), new Input({ prompt: "" })];
    // A bracketed paste fills the field and leaves the cursor at the end.
    [initial.name, initial.description].forEach((value, index) => {
      if (value) this.inputs[index].handleInput(`\x1b[200~${value}\x1b[201~`);
    });
    // Start where the user still has to type.
    this.active = initial.name?.trim() && !initial.description?.trim() ? 1 : 0;
    this.syncFocus();
  }

  get focused(): boolean {
    return this._focused;
  }

  set focused(value: boolean) {
    this._focused = value;
    this.syncFocus();
  }

  handleInput(data: string): void {
    if (this.finished) return;
    const kb = this.keybindings;
    if (kb.matches(data, "tui.select.cancel")) {
      this.finish(undefined);
      return;
    }
    if (matchesKey(data, "shift+tab")) {
      this.move(-1);
    } else if (kb.matches(data, "tui.input.tab") || kb.matches(data, "tui.select.down")) {
      this.move(1);
    } else if (kb.matches(data, "tui.select.up")) {
      this.move(-1);
    } else if (kb.matches(data, "tui.input.submit") || data === "\n") {
      if (this.active === 0) this.move(1);
      else this.submit();
    } else {
      this.inputs[this.active].handleInput(data);
    }
    this.tui.requestRender();
  }

  render(width: number): string[] {
    const fit = (line: string) => truncateToWidth(line, Math.max(0, width), "");
    const lines = [fit(this.theme.fg("accent", "New focus"))];
    LABELS.forEach((label, index) => {
      const marker = index === this.active ? "›" : " ";
      const prefix = `${marker}${label.padEnd(LABEL_WIDTH - 1)}`;
      const fieldWidth = width - visibleWidth(prefix);
      if (fieldWidth <= 0) {
        lines.push(fit(prefix));
        return;
      }
      const field = this.inputs[index].render(fieldWidth)[0] ?? "";
      lines.push(fit(prefix + field));
    });
    if (this.showRequired) lines.push(fit(this.theme.fg("warning", REQUIRED)));
    lines.push(fit(this.theme.fg("dim", HINT)));
    return lines;
  }

  invalidate(): void {
    for (const input of this.inputs) input.invalidate();
  }

  private move(step: number): void {
    this.active = (this.active + step + this.inputs.length) % this.inputs.length;
    this.syncFocus();
  }

  private submit(): void {
    const [name, description] = this.inputs.map((input) => input.getValue().trim());
    if (!name || !description) {
      this.showRequired = true;
      this.active = name ? 1 : 0;
      this.syncFocus();
      return;
    }
    this.finish({ name, description });
  }

  private finish(value: FocusFormValues | undefined): void {
    this.finished = true;
    this.done(value);
  }

  private syncFocus(): void {
    this.inputs.forEach((input, index) => {
      input.focused = this._focused && index === this.active;
    });
  }
}
