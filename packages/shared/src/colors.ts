/** Colours given to new top-level groups in turn; subgroups take their parent's colour. */
export const GROUP_COLORS = ['#4a8fe7', '#5bb974', '#a46ee0', '#e5534b', '#f0883e', '#f0b429', '#3fb8af', '#d16ba5'];

/** Group › Subgroup. The model allows more, but the UI shows two levels. */
export const MAX_GROUP_DEPTH = 2;

export const colorForNewGroup = (topLevelCount: number, parentColor?: string) =>
  parentColor ?? GROUP_COLORS[topLevelCount % GROUP_COLORS.length];
