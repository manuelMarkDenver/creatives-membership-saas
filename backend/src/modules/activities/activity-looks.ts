/**
 * What an activity's button can look like. Only the names are kept here; the drawings and the shades are in
 * frontend/lib/activity-looks.ts and the tablet's src/ui/activity-looks.ts. Never rename or remove one:
 * places use them. A tablet too old for an icon shows the name only.
 */
export const ACTIVITY_ICONS = [
  // Fun
  'swords', 'gamepad', 'tablet', 'tv', 'popcorn', 'music', 'toys', 'puzzle', 'dice', 'ball', 'party',
  // Learning
  'palette', 'book', 'school', 'laptop',
  // Home
  'meal', 'cooking', 'dishes', 'laundry', 'clothes', 'cleaning', 'trash', 'shopping', 'garden', 'pet', 'baby',
  // Care and rest
  'bath', 'shower', 'bed', 'moon', 'sofa', 'coffee', 'massage', 'health', 'medicine', 'gym', 'bike', 'walk',
  // Work and out
  'work', 'meeting', 'phone', 'support', 'repair', 'delivery', 'car', 'travel', 'place', 'church',
] as const;

/** For groups of activities. Not green, amber, red or grey: Out, End, a refused card and Cancel have those. */
export const ACTIVITY_COLORS = ['blue', 'purple', 'pink', 'brown', 'olive'] as const;
