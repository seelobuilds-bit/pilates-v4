import * as React from "react"
import Link from "next/link"
import { ChevronLeft } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * FormShell – a form that uses the whole screen (Add class, Add pop-up / event, Edit class).
 * Title and a way back at the top, the fields in two columns on a computer and one column on a
 * phone or an upright iPad, and a footer that stays in view with the main button.
 *
 *   <FormShell
 *     title="Add a class"
 *     description="What it is, when it runs and who can book."
 *     back={{ href: "/studio/classes", label: "Classes" }}
 *     onSubmit={handleSubmit}
 *     footer={<>
 *       <FormShellStatus>{error}</FormShellStatus>
 *       <Button variant="outline" asChild><Link href="/studio/classes">Cancel</Link></Button>
 *       <Button type="submit">Add class</Button>
 *     </>}
 *   >
 *     <FormColumns>
 *       <FormSection title="The basics">…fields…</FormSection>
 *       <FormSection title="Who can book">…fields…</FormSection>
 *     </FormColumns>
 *     <FormSection title="Description" wide>…a field that wants the full width…</FormSection>
 *   </FormShell>
 *
 * It fills the dashboard's content area (not a pop-up), so the address bar, the back button and
 * the phone's own gestures all work.
 */
export interface FormShellProps extends Omit<React.FormHTMLAttributes<HTMLFormElement>, "title"> {
  title: React.ReactNode
  description?: React.ReactNode
  back?: { href: string; label: string }
  /** The buttons that stay in view at the bottom. Put the main button last. */
  footer: React.ReactNode
}

function FormShell({ title, description, back, footer, className, children, ...props }: FormShellProps) {
  return (
    <form
      className={cn(
        // The dashboard's content area ends with empty space (to keep the help bubble off the last
        // line of a page) and says how much in --dash-pad-b. The form reaches down through that
        // space, so its footer sits on the real bottom edge instead of floating above it. Where
        // there is no such space (the public demo) the value is 0 and nothing moves.
        "mb-[calc(-1*var(--dash-pad-b,0px))] flex min-h-[calc(100%+var(--dash-pad-b,0px))] flex-col bg-gray-50/50",
        className
      )}
      {...props}
    >
      <div className="flex-1 px-3 py-4 sm:px-4 sm:py-5 lg:px-8 lg:py-8">
        <div className="mx-auto w-full max-w-6xl">
          {back ? (
            <Link
              href={back.href}
              className="mb-2 inline-flex items-center gap-1 rounded text-sm font-medium text-gray-500 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              {back.label}
            </Link>
          ) : null}
          <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
          {description ? <p className="mt-1 text-gray-500">{description}</p> : null}
          <div className="mt-6 space-y-6">{children}</div>
        </div>
      </div>
      {/* Sticky edges are measured inside the content area's own bottom space, so the footer is
          pushed down by the same amount to reach the true bottom. Its right side stays clear of the
          round help button (bottom right of every dashboard page), which would cover the main button. */}
      <div className="sticky bottom-[calc(-1*var(--dash-pad-b,0px))] z-20 border-t border-gray-200 bg-white/95 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pl-3 pr-[4.75rem] pt-3 backdrop-blur sm:pl-4 sm:pr-[5.75rem] lg:pl-8">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-end gap-2">{footer}</div>
      </div>
    </form>
  )
}

/** Two columns from lg up (computers, an iPad on its side); one column below that. */
function FormColumns({ className, children, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("grid grid-cols-1 items-start gap-6 lg:grid-cols-2", className)} {...props}>
      {children}
    </div>
  )
}

export interface FormSectionProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title: React.ReactNode
  /** One short line. If it needs a paragraph, the form needs fewer choices. */
  description?: React.ReactNode
}

/** One group of fields, as a calm card with a title. */
function FormSection({ title, description, className, children, ...props }: FormSectionProps) {
  return (
    <section className={cn("rounded-lg border border-[#d7d2ca] bg-white p-5 shadow-sm sm:p-6", className)} {...props}>
      <h2 className="font-semibold tracking-[0.01em] text-gray-900">{title}</h2>
      {description ? <p className="mt-0.5 text-sm text-gray-500">{description}</p> : null}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  )
}

/** A message at the left of the footer (an error, "Saved"); it takes the spare width. */
function FormShellStatus({ className, children, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p aria-live="polite" className={cn("min-w-0 flex-1 text-sm text-gray-600", className)} {...props}>
      {children}
    </p>
  )
}

export { FormShell, FormColumns, FormSection, FormShellStatus }
