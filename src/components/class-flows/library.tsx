"use client"

import { createElement, useMemo, useState, type ReactNode } from "react"
import { FolderPlus, MoreHorizontal, Plus, Search, SearchX, Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { EmptyState } from "@/components/ui/empty-state"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { ClassFlowCategoryIcon, categoryIconComponent, safeCategoryColor } from "./category-icon"
import { DIFFICULTY_OPTIONS, difficultyDotClass, difficultyLabel, type ClassFlowDifficulty } from "./labels"
import { ClassFlowThumbnail, type ThumbnailContent } from "./thumbnail"

export type LibraryItem = ThumbnailContent & {
  id: string
  description: string | null
  difficulty: ClassFlowDifficulty
  tags: string[]
  isPublished?: boolean
  isFeatured?: boolean
  createdByTeacher?: { user: { firstName: string; lastName: string } } | null
}

export type LibraryCategory<T extends LibraryItem> = {
  id: string
  name: string
  description: string | null
  icon: string | null
  color: string | null
  count: number
  contents: T[]
}

export type CardMenuAction = {
  label: string
  icon?: ReactNode
  onSelect: () => void
  destructive?: boolean
}

export function ClassFlowCardMenu({ actions, label }: { actions: CardMenuAction[]; label: string }) {
  if (actions.length === 0) return null
  const regular = actions.filter((action) => !action.destructive)
  const destructive = actions.filter((action) => action.destructive)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-mr-2 -mt-1 h-8 w-8 shrink-0 p-0 text-gray-500 hover:text-gray-900"
          aria-label={`More for ${label}`}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {regular.map((action) => (
          <DropdownMenuItem key={action.label} onSelect={action.onSelect} className="gap-2">
            {action.icon}
            {action.label}
          </DropdownMenuItem>
        ))}
        {regular.length > 0 && destructive.length > 0 ? <DropdownMenuSeparator /> : null}
        {destructive.map((action) => (
          <DropdownMenuItem
            key={action.label}
            onSelect={action.onSelect}
            className="gap-2 text-red-600 focus:bg-red-50 focus:text-red-700"
          >
            {action.icon}
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ClassFlowContentCard<T extends LibraryItem>({
  item,
  categoryName,
  categoryColor,
  completed,
  onOpen,
  menuActions = [],
}: {
  item: T
  categoryName?: string
  categoryColor?: string | null
  completed?: boolean
  onOpen: () => void
  menuActions?: CardMenuAction[]
}) {
  const author = item.createdByTeacher
    ? `${item.createdByTeacher.user.firstName} ${item.createdByTeacher.user.lastName}`.trim()
    : null
  return (
    <article className="group flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm transition hover:border-gray-300 hover:shadow-md">
      <button
        type="button"
        onClick={onOpen}
        className="block text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500"
        aria-label={`Open ${item.title}`}
      >
        <ClassFlowThumbnail
          content={item}
          categoryColor={categoryColor}
          featured={Boolean(item.isFeatured)}
          completed={completed}
          draft={item.isPublished === false}
        />
      </button>
      <div className="flex flex-1 items-start gap-2 p-3.5">
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:underline"
        >
          <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-gray-900">{item.title}</h3>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
            <span className="inline-flex items-center gap-1.5">
              <span className={cn("h-1.5 w-1.5 rounded-full", difficultyDotClass(item.difficulty))} aria-hidden="true" />
              {difficultyLabel(item.difficulty)}
            </span>
            {categoryName ? (
              <>
                <span aria-hidden="true" className="text-gray-300">·</span>
                <span className="truncate">{categoryName}</span>
              </>
            ) : null}
          </p>
          {author ? <p className="mt-1 truncate text-xs text-gray-400">Added by {author}</p> : null}
        </button>
        <ClassFlowCardMenu actions={menuActions} label={item.title} />
      </div>
    </article>
  )
}

function matchesSearch(item: LibraryItem, query: string) {
  if (!query) return true
  const haystack = [item.title, item.description ?? "", ...item.tags].join(" ").toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word))
}

/**
 * The library: category chips, search and level filter, then the cards. With "All" chosen the
 * cards are grouped by category, so the folders stay visible.
 */
export function ClassFlowLibrary<T extends LibraryItem>({
  categories,
  selectedCategoryId,
  onSelectCategory,
  onOpen,
  cardMenu,
  isCompleted,
  onNewCategory,
  onAddToCategory,
  addLabel = "Add",
}: {
  categories: LibraryCategory<T>[]
  /** "" means all categories. */
  selectedCategoryId: string
  onSelectCategory: (id: string) => void
  onOpen: (item: T, category: LibraryCategory<T>) => void
  cardMenu?: (item: T, category: LibraryCategory<T>) => CardMenuAction[]
  isCompleted?: (item: T) => boolean
  onNewCategory?: () => void
  onAddToCategory?: (categoryId: string) => void
  addLabel?: string
}) {
  const [query, setQuery] = useState("")
  const [level, setLevel] = useState<string>("all")
  const filtering = query.trim() !== "" || level !== "all"

  const visibleCategories = useMemo(() => {
    const chosen = selectedCategoryId
      ? categories.filter((category) => category.id === selectedCategoryId)
      : categories
    return chosen.map((category) => ({
      category,
      items: category.contents.filter(
        (item) => (level === "all" || item.difficulty === level) && matchesSearch(item, query.trim())
      ),
    }))
  }, [categories, selectedCategoryId, level, query])

  const shownCount = visibleCategories.reduce((sum, entry) => sum + entry.items.length, 0)
  const totalCount = categories.reduce((sum, category) => sum + category.contents.length, 0)
  const categoryOptions = [
    { value: "", label: "All", count: totalCount },
    ...categories.map((category) => ({
      value: category.id,
      label: <span className="block max-w-[12rem] truncate">{category.name}</span>,
      icon: createElement(categoryIconComponent(category.icon), { strokeWidth: 1.75, "aria-hidden": true }),
      count: category.count,
    })),
  ]

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div className="flex items-start gap-2">
          <SegmentedControl
            look="chips"
            label="Category"
            value={selectedCategoryId}
            onChange={onSelectCategory}
            options={categoryOptions}
            // Phones: one row that scrolls sideways instead of a tall stack of chips.
            className="-ml-3 min-w-0 flex-1 pl-3 pb-1 scrollbar-none max-sm:flex-nowrap max-sm:overflow-x-auto sm:ml-0 sm:pl-0"
          />
          {onNewCategory ? (
            <Button
              type="button"
              variant="outline"
              onClick={onNewCategory}
              aria-label="New category"
              className="h-9 shrink-0 rounded-full border-dashed px-3 text-gray-600 hover:text-gray-900"
            >
              <FolderPlus className="h-4 w-4 sm:mr-1.5" />
              <span className="hidden sm:inline">New category</span>
            </Button>
          ) : null}
        </div>

        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              className="border-gray-200 bg-white pl-9"
              aria-label="Search class flows"
            />
          </div>
          <Select value={level} onValueChange={setLevel}>
            <SelectTrigger className="w-36 shrink-0 border-gray-200 bg-white sm:w-44" aria-label="Level">
              <SelectValue placeholder="All levels" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All levels</SelectItem>
              {DIFFICULTY_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {filtering && shownCount === 0 ? (
        <EmptyState
          variant="card"
          icon={<SearchX />}
          title="Nothing matches"
          description="Try another word or level."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setQuery("")
                setLevel("all")
              }}
            >
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="space-y-5 sm:space-y-6">
          {visibleCategories
            .filter((entry) => !filtering || entry.items.length > 0)
            .map(({ category, items }) => (
              <CategorySection
                key={category.id}
                category={category}
                addLabel={addLabel}
                onAdd={onAddToCategory ? () => onAddToCategory(category.id) : undefined}
              >
                {items.length === 0 ? (
                  <EmptyState
                    size="sm"
                    icon={<Video />}
                    title="Nothing in this category yet"
                    description={onAddToCategory ? "Add a video, PDF or article to get started." : "New class flows will show up here."}
                    action={
                      onAddToCategory ? (
                        <Button
                          type="button"
                          size="sm"
                          className="bg-violet-600 hover:bg-violet-700"
                          onClick={() => onAddToCategory(category.id)}
                        >
                          <Plus className="mr-1.5 h-4 w-4" />
                          {addLabel}
                        </Button>
                      ) : null
                    }
                  />
                ) : (
                  <div className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {items.map((item) => (
                      <ClassFlowContentCard
                        key={item.id}
                        item={item}
                        categoryColor={category.color}
                        completed={isCompleted?.(item)}
                        onOpen={() => onOpen(item, category)}
                        menuActions={cardMenu?.(item, category) ?? []}
                      />
                    ))}
                  </div>
                )}
              </CategorySection>
            ))}
        </div>
      )}
    </div>
  )
}

function classFlowCountLabel(count: number) {
  return count === 1 ? "1 class flow" : `${count} class flows`
}

/**
 * One category as its own panel: a header with the icon, name and count, a stripe in the
 * category colour down the left, and the cards on a soft grey floor, so two categories
 * next to each other are easy to tell apart.
 */
function CategorySection<T extends LibraryItem>({
  category,
  addLabel,
  onAdd,
  children,
}: {
  category: LibraryCategory<T>
  addLabel: string
  onAdd?: () => void
  children: ReactNode
}) {
  const hex = safeCategoryColor(category.color)
  const headingId = `class-flow-category-${category.id}`
  return (
    <section
      aria-labelledby={headingId}
      className="relative overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm"
    >
      <span
        aria-hidden="true"
        className={cn("absolute inset-y-0 left-0 w-1", !hex && "bg-violet-600")}
        style={hex ? { backgroundColor: hex } : undefined}
      />
      <div className="flex items-center gap-3 border-b border-gray-100 py-3.5 pl-5 pr-3 sm:py-4 sm:pl-6 sm:pr-4">
        <ClassFlowCategoryIcon icon={category.icon} color={category.color} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="truncate text-base font-semibold leading-tight text-gray-900 sm:text-lg">
            {category.name}
          </h2>
          <p className="mt-0.5 truncate text-sm text-gray-500">
            {classFlowCountLabel(category.count)}
            {category.description ? (
              <>
                <span aria-hidden="true" className="mx-1.5 text-gray-300">
                  ·
                </span>
                {category.description}
              </>
            ) : null}
          </p>
        </div>
        {onAdd ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0"
            aria-label={`${addLabel} to ${category.name}`}
            onClick={onAdd}
          >
            <Plus className="h-4 w-4 sm:mr-1.5" />
            <span className="hidden sm:inline">{addLabel}</span>
          </Button>
        ) : null}
      </div>
      <div className="bg-gray-50/80 p-3 pl-4 sm:p-4 sm:pl-5">{children}</div>
    </section>
  )
}
