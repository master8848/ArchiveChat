export const THEME_PRESET_VALUES = [
  "luma",
  "github",
  "chatgpt",
  "claude",
  "classic",
] as const;
export type ThemePreset = (typeof THEME_PRESET_VALUES)[number];

export const ACCENT_COLOR_VALUES = [
  "ember",
  "cassis",
  "iris",
  "cobalt",
  "lagoon",
  "moss",
] as const;
export type AccentColor = (typeof ACCENT_COLOR_VALUES)[number];

export const DEFAULT_THEME_PRESET: ThemePreset = "luma";
export const DEFAULT_ACCENT_COLOR: AccentColor = "ember";

export const THEME_PRESET_OPTIONS: ReadonlyArray<{
  id: ThemePreset;
  label: string;
}> = [
  { id: "luma", label: "Olive" },
  { id: "github", label: "Slate" },
  { id: "chatgpt", label: "Graphite" },
  { id: "claude", label: "Paper" },
  { id: "classic", label: "Archive" },
];

export const ACCENT_COLOR_OPTIONS: ReadonlyArray<{
  id: AccentColor;
  label: string;
}> = [
  { id: "ember", label: "Ember" },
  { id: "cassis", label: "Cassis" },
  { id: "iris", label: "Iris" },
  { id: "cobalt", label: "Cobalt" },
  { id: "lagoon", label: "Lagoon" },
  { id: "moss", label: "Moss" },
];
