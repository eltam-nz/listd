/**
 * Colours given to new top-level groups in turn; subgroups take their parent's colour.
 * The theme's pastels in tile order: mint, peach, lilac, butter, sky, rose.
 */
export const GROUP_COLORS = ['#c1ebcc', '#ffd3b8', '#dcd0f7', '#fbe9ac', '#bfe0f5', '#ffc6bd'];

/** The saturated colours groups were given before the pastel theme, and their pastel now. */
export const LEGACY_GROUP_COLORS: Record<string, string> = {
  '#4a8fe7': '#bfe0f5',
  '#5bb974': '#c1ebcc',
  '#a46ee0': '#dcd0f7',
  '#e5534b': '#ffc6bd',
  '#f0883e': '#ffd3b8',
  '#f0b429': '#fbe9ac',
  '#3fb8af': '#bfe0f5',
  '#d16ba5': '#ffc6bd',
};

/** A group's colour as shown: older saturated colours become their pastel. */
export const displayColor = (color: string) => LEGACY_GROUP_COLORS[color.toLowerCase()] ?? color;

/** Group › Subgroup. The model allows more, but the UI shows two levels. */
export const MAX_GROUP_DEPTH = 2;

export const colorForNewGroup = (topLevelCount: number, parentColor?: string) =>
  parentColor ?? GROUP_COLORS[topLevelCount % GROUP_COLORS.length];
