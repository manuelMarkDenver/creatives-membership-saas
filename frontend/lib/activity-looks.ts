import {
  Baby, Bath, BedDouble, Bike, BookOpen, Briefcase, BrushCleaning, Car, Church, Coffee, CookingPot, Dices, Dog, Dumbbell,
  Footprints, Gamepad2, GraduationCap, HandHeart, Headset, HeartPulse, Laptop, MapPin, Moon, Music, Palette, PartyPopper,
  Phone, Pill, Plane, Popcorn, Puzzle, Shirt, ShoppingCart, ShowerHead, SoapDispenserDroplet, Sofa, Sprout, Swords, Tablet,
  ToyBrick, Trash2, Truck, Tv, Users, Utensils, Volleyball, WashingMachine, Wrench, type LucideIcon,
} from 'lucide-react'

/**
 * Icons and colors for an activity's button on the device. The keys are the server's
 * (backend activity-looks.ts) and the tablet app draws the same ones (src/ui/activity-looks.ts).
 */
export const ICON_GROUPS: { title: string; icons: Record<string, { name: string; Icon: LucideIcon }> }[] = [
  {
    title: 'Fun',
    icons: {
      swords: { name: 'Swords', Icon: Swords },
      gamepad: { name: 'Game controller', Icon: Gamepad2 },
      tablet: { name: 'Tablet', Icon: Tablet },
      tv: { name: 'TV', Icon: Tv },
      popcorn: { name: 'Popcorn', Icon: Popcorn },
      music: { name: 'Music', Icon: Music },
      toys: { name: 'Toy brick', Icon: ToyBrick },
      puzzle: { name: 'Puzzle', Icon: Puzzle },
      dice: { name: 'Dice', Icon: Dices },
      ball: { name: 'Ball', Icon: Volleyball },
      party: { name: 'Party', Icon: PartyPopper },
    },
  },
  {
    title: 'Learning',
    icons: {
      palette: { name: 'Paint', Icon: Palette },
      book: { name: 'Book', Icon: BookOpen },
      school: { name: 'School', Icon: GraduationCap },
      laptop: { name: 'Laptop', Icon: Laptop },
    },
  },
  {
    title: 'Home',
    icons: {
      meal: { name: 'Meal', Icon: Utensils },
      cooking: { name: 'Cooking', Icon: CookingPot },
      dishes: { name: 'Dish soap', Icon: SoapDispenserDroplet },
      laundry: { name: 'Washing machine', Icon: WashingMachine },
      clothes: { name: 'Clothes', Icon: Shirt },
      cleaning: { name: 'Cleaning', Icon: BrushCleaning },
      trash: { name: 'Trash', Icon: Trash2 },
      shopping: { name: 'Shopping', Icon: ShoppingCart },
      garden: { name: 'Garden', Icon: Sprout },
      pet: { name: 'Pet', Icon: Dog },
      baby: { name: 'Baby', Icon: Baby },
    },
  },
  {
    title: 'Care and rest',
    icons: {
      bath: { name: 'Bath', Icon: Bath },
      shower: { name: 'Shower', Icon: ShowerHead },
      bed: { name: 'Bed', Icon: BedDouble },
      moon: { name: 'Moon', Icon: Moon },
      sofa: { name: 'Sofa', Icon: Sofa },
      coffee: { name: 'Coffee', Icon: Coffee },
      massage: { name: 'Hand and heart', Icon: HandHeart },
      health: { name: 'Health', Icon: HeartPulse },
      medicine: { name: 'Medicine', Icon: Pill },
      gym: { name: 'Exercise', Icon: Dumbbell },
      bike: { name: 'Bike', Icon: Bike },
      walk: { name: 'Walk', Icon: Footprints },
    },
  },
  {
    title: 'Work and going out',
    icons: {
      work: { name: 'Briefcase', Icon: Briefcase },
      meeting: { name: 'People', Icon: Users },
      phone: { name: 'Phone', Icon: Phone },
      support: { name: 'Headset', Icon: Headset },
      repair: { name: 'Repair', Icon: Wrench },
      delivery: { name: 'Truck', Icon: Truck },
      car: { name: 'Car', Icon: Car },
      travel: { name: 'Plane', Icon: Plane },
      place: { name: 'Map pin', Icon: MapPin },
      church: { name: 'Church', Icon: Church },
    },
  },
]

const ICONS = Object.assign({}, ...ICON_GROUPS.map((g) => g.icons)) as (typeof ICON_GROUPS)[number]['icons']

/** null for none, or one this page doesn't know yet. */
export const activityIcon = (key: string | null | undefined): LucideIcon | null => (key && ICONS[key]?.Icon) || null

/** The device's shades: white text is easy to read on each. Exact values: this site's theme turns sky, pink and the like green. */
export const ACTIVITY_COLORS: { key: string | null; name: string; className: string }[] = [
  { key: null, name: 'Usual', className: 'bg-[#4f46e5]' },
  { key: 'blue', name: 'Blue', className: 'bg-[#0369a1]' },
  { key: 'purple', name: 'Purple', className: 'bg-[#86198f]' },
  { key: 'pink', name: 'Pink', className: 'bg-[#be185d]' },
  { key: 'brown', name: 'Brown', className: 'bg-[#7a4b2a]' },
  { key: 'olive', name: 'Olive', className: 'bg-[#5b6b16]' },
]

export const activityColor = (key: string | null | undefined): string =>
  (ACTIVITY_COLORS.find((c) => c.key === (key ?? null)) ?? ACTIVITY_COLORS[0]).className
