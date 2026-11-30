import { type AppData } from "./model";
import { DEFAULT_TOGGLE_SHORTCUT } from "./shortcut";

export function createInitialData(): AppData {
  return {
    schemaVersion: 1,
    categories: [],
    groups: [],
    websites: [],
    settings: {
      theme: "light",
      view: "grid",
      density: "comfortable",
      confirmBeforeDelete: true,
      autoStart: false,
      silentStart: false,
      closeToTray: false,
      toggleShortcut: DEFAULT_TOGGLE_SHORTCUT,
    },
  };
}
