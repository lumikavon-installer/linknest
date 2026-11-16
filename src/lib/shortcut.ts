/**
 * Keyboard shortcut parsing for app-level chords such as "Alt+Shift+B".
 * Values are stored in a canonical order: Ctrl, Alt, Shift, Meta, then the key.
 */
export const DEFAULT_TOGGLE_SHORTCUT = "Alt+Shift+B";

export interface Shortcut {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  key: string;
}

const MODIFIER_KEYS = new Set([
  "Control",
  "Alt",
  "Shift",
  "Meta",
  "OS",
  "AltGraph",
]);

/** Parse a stored shortcut; returns null for malformed or modifier-only values. */
export function parseShortcut(value: string): Shortcut | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 40)
    return null;
  const parts = value
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;
  const shortcut: Shortcut = {
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
    key: "",
  };
  for (const part of parts) {
    const token = part.toLowerCase();
    if (token === "ctrl" || token === "control") {
      if (shortcut.ctrl) return null;
      shortcut.ctrl = true;
    } else if (token === "alt") {
      if (shortcut.alt) return null;
      shortcut.alt = true;
    } else if (token === "shift") {
      if (shortcut.shift) return null;
      shortcut.shift = true;
    } else if (token === "meta" || token === "cmd" || token === "super") {
      if (shortcut.meta) return null;
      shortcut.meta = true;
    } else {
      if (shortcut.key || part.length > 20) return null;
      shortcut.key = normalizeKey(part);
    }
  }
  if (!shortcut.key) return null;
  if (!shortcut.ctrl && !shortcut.alt && !shortcut.shift && !shortcut.meta)
    return null;
  return shortcut;
}

export function formatShortcut(shortcut: Shortcut): string {
  const parts: string[] = [];
  if (shortcut.ctrl) parts.push("Ctrl");
  if (shortcut.alt) parts.push("Alt");
  if (shortcut.shift) parts.push("Shift");
  if (shortcut.meta) parts.push("Meta");
  parts.push(shortcut.key);
  return parts.join("+");
}

/** Normalize a backup value, falling back to the documented default. */
export function normalizeShortcut(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_TOGGLE_SHORTCUT;
  const parsed = parseShortcut(value);
  return parsed ? formatShortcut(parsed) : DEFAULT_TOGGLE_SHORTCUT;
}

function normalizeKey(key: string): string {
  if (key === " " || key === "Spacebar") return "Space";
  return key.length === 1 ? key.toUpperCase() : key;
}

/** Read a chord from a keydown event; null while only modifiers are held. */
export function shortcutFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;
  const key = normalizeKey(event.key);
  if (!key) return null;
  return formatShortcut({
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
    key,
  });
}

export function matchesShortcut(event: KeyboardEvent, value: string): boolean {
  const parsed = parseShortcut(value);
  if (!parsed) return false;
  if (
    event.ctrlKey !== parsed.ctrl ||
    event.altKey !== parsed.alt ||
    event.shiftKey !== parsed.shift ||
    event.metaKey !== parsed.meta
  )
    return false;
  return normalizeKey(event.key).toLowerCase() === parsed.key.toLowerCase();
}

export function formatShortcutForDisplay(value: string): string {
  const parsed = parseShortcut(value);
  if (!parsed) return value;
  return formatShortcut(parsed).replaceAll("+", " + ");
}
