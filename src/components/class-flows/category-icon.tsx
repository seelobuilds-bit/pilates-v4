import { createElement, type CSSProperties } from "react"
import {
  Armchair,
  BookOpen,
  BookOpenText,
  Brain,
  Dumbbell,
  Flame,
  Footprints,
  Layers,
  PersonStanding,
  Sparkles,
  Star,
  Stethoscope,
  Target,
  TrendingUp,
  Video,
  Wind,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * Category icons are still SAVED as the same short values as before (mostly emoji such as "📚"),
 * because the Android app prints that value next to the category name. On the web dashboard
 * we draw a matching line icon from the dashboard's own icon set instead of the emoji.
 */
export const CATEGORY_ICON_CHOICES: { value: string; label: string; Icon: LucideIcon }[] = [
  { value: "📚", label: "Library", Icon: BookOpen },
  { value: "🎥", label: "Video", Icon: Video },
  { value: "🧘", label: "Mobility", Icon: PersonStanding },
  { value: "🏃", label: "Footwork", Icon: Footprints },
  { value: "💪", label: "Strength", Icon: Dumbbell },
  { value: "🎯", label: "Focus", Icon: Target },
  { value: "🌀", label: "Flow", Icon: Wind },
  { value: "🩺", label: "Rehab", Icon: Stethoscope },
  { value: "🧠", label: "Theory", Icon: Brain },
  { value: "🪑", label: "Chair", Icon: Armchair },
  { value: "🔥", label: "Intense", Icon: Flame },
  { value: "⭐", label: "Favourites", Icon: Star },
]

const EXTRA_ICONS: Record<string, LucideIcon> = {
  "✨": Sparkles,
  "📖": BookOpenText,
  "📈": TrendingUp,
  Sparkles,
  BookOpen,
  Target,
  LineChart: TrendingUp,
}

export function categoryIconComponent(icon: string | null | undefined): LucideIcon {
  if (!icon) return Layers
  const choice = CATEGORY_ICON_CHOICES.find((option) => option.value === icon)
  return choice?.Icon ?? EXTRA_ICONS[icon] ?? Layers
}

export const CATEGORY_COLOR_CHOICES = [
  "#e3120b",
  "#db2777",
  "#7c3aed",
  "#2563eb",
  "#0f766e",
  "#16a34a",
  "#d97706",
  "#475569",
]

const HEX_COLOR = /^#[0-9a-f]{6}$/i

export function safeCategoryColor(color: string | null | undefined) {
  return color && HEX_COLOR.test(color) ? color : null
}

/** Soft tinted square with the category's line icon. */
export function ClassFlowCategoryIcon({
  icon,
  color,
  size = "md",
  className,
}: {
  icon: string | null | undefined
  color: string | null | undefined
  size?: "sm" | "md" | "lg"
  className?: string
}) {
  const hex = safeCategoryColor(color)
  const style: CSSProperties | undefined = hex ? { backgroundColor: `${hex}1a`, color: hex } : undefined
  return (
    <span
      aria-hidden="true"
      style={style}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-lg",
        !hex && "bg-violet-50 text-violet-600",
        size === "sm" && "h-6 w-6 rounded-md [&_svg]:h-3.5 [&_svg]:w-3.5",
        size === "md" && "h-9 w-9 [&_svg]:h-[18px] [&_svg]:w-[18px]",
        size === "lg" && "h-11 w-11 rounded-xl [&_svg]:h-5 [&_svg]:w-5",
        className
      )}
    >
      {createElement(categoryIconComponent(icon), { strokeWidth: 1.75 })}
    </span>
  )
}
