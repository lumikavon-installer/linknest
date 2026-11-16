import { describe, expect, it } from "vitest";
import {
  DEFAULT_TOGGLE_SHORTCUT,
  formatShortcut,
  formatShortcutForDisplay,
  matchesShortcut,
  normalizeShortcut,
  parseShortcut,
  shortcutFromEvent,
} from "./shortcut";

function keyEvent(
  key: string,
  modifiers: Partial<
    Pick<KeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">
  > = {},
): KeyboardEvent {
  return {
    key,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    ...modifiers,
  } as KeyboardEvent;
}

describe("shortcut parsing", () => {
  it("parses the documented default in any modifier order", () => {
    expect(parseShortcut("Alt+Shift+B")).toMatchObject({
      alt: true,
      shift: true,
      key: "B",
    });
    expect(parseShortcut("shift+alt+b")).toMatchObject({
      alt: true,
      shift: true,
      key: "B",
    });
    expect(formatShortcut(parseShortcut("shift+alt+b")!)).toBe("Alt+Shift+B");
  });

  it("rejects modifier-only, duplicate-modifier and empty chords", () => {
    expect(parseShortcut("")).toBeNull();
    expect(parseShortcut("Alt")).toBeNull();
    expect(parseShortcut("B")).toBeNull();
    expect(parseShortcut("Alt+Alt+B")).toBeNull();
    expect(parseShortcut("Alt+Shift")).toBeNull();
  });

  it("falls back to the default for invalid stored values", () => {
    expect(normalizeShortcut("nonsense")).toBe(DEFAULT_TOGGLE_SHORTCUT);
    expect(normalizeShortcut(undefined)).toBe(DEFAULT_TOGGLE_SHORTCUT);
    expect(normalizeShortcut(42)).toBe(DEFAULT_TOGGLE_SHORTCUT);
    expect(normalizeShortcut("ctrl+k")).toBe("Ctrl+K");
  });

  it("matches keyboard events exactly, including extra modifiers", () => {
    const chord = DEFAULT_TOGGLE_SHORTCUT;
    expect(
      matchesShortcut(keyEvent("B", { altKey: true, shiftKey: true }), chord),
    ).toBe(true);
    expect(
      matchesShortcut(keyEvent("b", { altKey: true, shiftKey: true }), chord),
    ).toBe(true);
    expect(matchesShortcut(keyEvent("B", { altKey: true }), chord)).toBe(false);
    expect(
      matchesShortcut(
        keyEvent("B", { altKey: true, shiftKey: true, ctrlKey: true }),
        chord,
      ),
    ).toBe(false);
  });

  it("builds a chord from a keydown and ignores bare modifiers", () => {
    expect(shortcutFromEvent(keyEvent("Shift"))).toBeNull();
    expect(
      shortcutFromEvent(keyEvent("B", { altKey: true, shiftKey: true })),
    ).toBe("Alt+Shift+B");
    expect(shortcutFromEvent(keyEvent(" ", { ctrlKey: true }))).toBe(
      "Ctrl+Space",
    );
    expect(shortcutFromEvent(keyEvent("k", { metaKey: true }))).toBe("Meta+K");
  });

  it("renders a spaced label for the UI", () => {
    expect(formatShortcutForDisplay("Alt+Shift+B")).toBe("Alt + Shift + B");
    expect(formatShortcutForDisplay("broken")).toBe("broken");
  });
});
