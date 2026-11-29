"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { cn } from "@/lib/utils"

// The Add class / edit class page frame (balance polish, 29 Nov 2026): the whole width of the
// screen, two columns on desktop, one on phones and iPads held upright, and a save bar that stays
// at the bottom of the screen.

export function ClassTypeFormPage({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen flex-col bg-gray-50/50">{children}</div>
}

export function ClassTypeFormHeader({
  backHref,
  backLabel,
  title,
  subtitle,
  aside,
  children,
}: {
  backHref: string
  backLabel: string
  title: ReactNode
  subtitle?: ReactNode
  /** Badges on the right of the title. */
  aside?: ReactNode
  /** Under the title, for example the Settings / Reports switch. */
  children?: ReactNode
}) {
  return (
    <header className="px-3 pt-4 sm:px-4 sm:pt-5 lg:px-8 lg:pt-7">
      <Link href={backHref} className="mb-3 inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-900">
        <ArrowLeft className="h-4 w-4" />
        {backLabel}
      </Link>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          {subtitle ? <p className="mt-1 text-gray-500">{subtitle}</p> : null}
        </div>
        {aside ? <div className="flex flex-wrap items-center gap-2">{aside}</div> : null}
      </div>
      {children ? <div className="mt-4">{children}</div> : null}
    </header>
  )
}

/** Two columns from desktop width (1280px), one column below. */
export function ClassTypeFormColumns({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="grid flex-1 items-start gap-4 px-3 py-4 sm:px-4 sm:py-5 lg:px-8 xl:grid-cols-2 xl:gap-6">
      <div className="min-w-0 space-y-4 xl:space-y-6">{left}</div>
      <div className="min-w-0 space-y-4 xl:space-y-6">{right}</div>
    </div>
  )
}

export function ClassTypeFormSection({
  title,
  description,
  icon,
  action,
  children,
  className,
}: {
  title: string
  description?: ReactNode
  icon?: ReactNode
  /** A small button on the right of the heading. */
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn("rounded-2xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6", className)}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
            {icon ? <span className="text-violet-800">{icon}</span> : null}
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-sm text-gray-500">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  )
}

/** The save bar: the full width of the page, always at the bottom of the screen. */
export function ClassTypeFormFooter({ start, children }: { start?: ReactNode; children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-20 mt-auto border-t border-gray-200 bg-white/95 px-3 py-3 backdrop-blur sm:px-4 lg:px-8">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">{start}</div>
        <div className="flex items-center gap-2">{children}</div>
      </div>
    </div>
  )
}
