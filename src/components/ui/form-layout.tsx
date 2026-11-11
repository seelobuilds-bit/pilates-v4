import * as React from "react"
import { Search } from "lucide-react"
import { cn } from "@/lib/utils"
import { Input, type InputProps } from "@/components/ui/input"

/**
 * Layout helpers for forms and filter rows. Layout only: they do not hold values.
 *
 * Field        – label, control, hint and error stacked the same way everywhere.
 * FormSection  – a titled group of fields; title on the left on wide screens.
 * FormGrid     – one column on phones, two from tablet up.
 * FormActions  – Save / Cancel row; primary button first in the DOM, right-aligned on desktop,
 *                full-width and stacked (primary on top) on phones.
 * FilterBar    – search + filters row that wraps instead of overflowing.
 * SearchInput  – an Input with the search icon inside.
 */

export interface FieldProps extends React.HTMLAttributes<HTMLDivElement> {
  label: React.ReactNode
  /** id of the control this label is for. */
  htmlFor?: string
  hint?: React.ReactNode
  error?: React.ReactNode
  required?: boolean
  /** "(optional)" marker for fields people can skip. */
  optional?: boolean
}

function Field({ label, htmlFor, hint, error, required, optional, className, children, ...props }: FieldProps) {
  return (
    <div className={cn("space-y-1.5", className)} {...props}>
      <label htmlFor={htmlFor} className="block text-sm font-medium leading-snug text-gray-900">
        {label}
        {required ? (
          <span className="ml-0.5 text-red-600" aria-hidden="true">
            *
          </span>
        ) : null}
        {optional ? <span className="ml-1 font-normal text-gray-500">(optional)</span> : null}
      </label>
      {children}
      {error ? (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs leading-relaxed text-gray-500">{hint}</p>
      ) : null}
    </div>
  )
}

export interface FormSectionProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title: React.ReactNode
  description?: React.ReactNode
}

function FormSection({ title, description, className, children, ...props }: FormSectionProps) {
  return (
    <section
      className={cn("grid gap-4 border-b border-gray-200 pb-6 last:border-b-0 last:pb-0 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] lg:gap-8", className)}
      {...props}
    >
      <div>
        <h2 className="text-base font-semibold leading-snug text-gray-900">{title}</h2>
        {description ? <p className="mt-1 text-sm leading-relaxed text-gray-500">{description}</p> : null}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  )
}

function FormGrid({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("grid grid-cols-1 gap-4 sm:grid-cols-2", className)} {...props} />
}

export interface FormActionsProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Keep the buttons in view at the bottom of the screen on phones for long forms. */
  sticky?: boolean
}

function FormActions({ sticky = false, className, ...props }: FormActionsProps) {
  return (
    <div
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end [&>*]:w-full sm:[&>*]:w-auto",
        sticky &&
          "sticky bottom-0 z-10 -mx-4 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none",
        className
      )}
      {...props}
    />
  )
}

function FilterBar({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3", className)}
      {...props}
    />
  )
}

export interface SearchInputProps extends Omit<InputProps, "type"> {
  /** Extra classes for the wrapper (width etc.). */
  wrapperClassName?: string
}

const SearchInput = React.forwardRef<HTMLInputElement, SearchInputProps>(
  ({ wrapperClassName, className, "aria-label": ariaLabel, placeholder, ...props }, ref) => (
    <div className={cn("relative w-full min-w-0 sm:max-w-sm sm:flex-1", wrapperClassName)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"
        aria-hidden="true"
      />
      <Input
        ref={ref}
        type="search"
        placeholder={placeholder}
        aria-label={ariaLabel ?? (typeof placeholder === "string" ? placeholder.replace(/\.+$|…$/, "") : "Search")}
        className={cn("pl-9", className)}
        {...props}
      />
    </div>
  )
)
SearchInput.displayName = "SearchInput"

export { Field, FormSection, FormGrid, FormActions, FilterBar, SearchInput }
