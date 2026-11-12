"use client"

import type { ReactNode } from "react"
import { FlaskConical } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import {
  MarketingMessageComposer,
  type MarketingOfferLink,
} from "@/components/studio/marketing-message-composer"
import {
  buildMarketingEmailHtml,
  buildPlainTextFromMarketingEmailBuilder,
  parseMarketingEmailBuilderDocument,
  parseMarketingEmailGeneratedMetadata,
  type MarketingEmailPresetKey,
  type MarketingPreviewBranding,
} from "@/lib/marketing-message-preview"

type EmailMode = "builder" | "plain" | "html"

/** The editable second version of an email (campaign or automation step). */
export type EmailVersionForm = {
  subject: string
  preheader: string
  body: string
  htmlBody: string
  emailMode: EmailMode
}

export function emptyEmailVersion(): EmailVersionForm {
  return { subject: "", preheader: "", body: "", htmlBody: "", emailMode: "builder" }
}

/** A saved version B back into the editor. */
export function emailVersionFromSaved(saved: { subject?: string | null; body?: string | null; htmlBody?: string | null } | null | undefined): EmailVersionForm | null {
  if (!saved) return null
  const htmlBody = saved.htmlBody || ""
  return {
    subject: saved.subject || "",
    preheader: parseMarketingEmailGeneratedMetadata(htmlBody)?.preheader || "",
    body: saved.body || "",
    htmlBody,
    emailMode: htmlBody ? (parseMarketingEmailBuilderDocument(htmlBody) ? "builder" : "html") : "plain",
  }
}

/** What is saved (and what a test sends) as version B's HTML: same rule as version A. */
export function emailVersionHtml(
  version: EmailVersionForm,
  branding: MarketingPreviewBranding | null,
  renderMode?: "template"
) {
  if (version.emailMode === "html") return version.htmlBody
  if (version.emailMode === "builder" && version.htmlBody) return version.htmlBody
  return buildMarketingEmailHtml({ subject: version.subject, preheader: version.preheader, body: version.body, branding, ...(renderMode ? { renderMode } : {}) })
}

export function emailVersionIsComplete(version: EmailVersionForm | null | undefined) {
  return Boolean(version && version.subject.trim() && version.body.trim())
}

/**
 * "Test two versions": a switch, and when it's on a second editor for version B. Half the people
 * get version A (the email above) and half get version B, picked at random.
 */
export function AbTestVersionB(props: {
  enabled: boolean
  version: EmailVersionForm | null | undefined
  onEnabledChange: (enabled: boolean) => void
  onChange: (version: EmailVersionForm) => void
  branding: MarketingPreviewBranding | null
  availableVariables?: readonly string[]
  availableUrlVariables?: readonly string[]
  availablePresets?: readonly MarketingEmailPresetKey[]
  offerLinks?: readonly MarketingOfferLink[]
  /** Offer "Insert personal link" (refer a friend is on for members). */
  personalReferralLink?: boolean | null
  /** Extra content under the editor, such as "Send a test" for version B. */
  children?: ReactNode
  idPrefix: string
}) {
  const version = props.version || emptyEmailVersion()
  const update = (patch: Partial<EmailVersionForm>) => props.onChange({ ...version, ...patch })
  return (
    <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/40 p-4" data-testid="ab-test-version-b">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <FlaskConical className="mt-0.5 h-5 w-5 shrink-0 text-indigo-600" />
          <div className="min-w-0">
            <label htmlFor={`${props.idPrefix}-ab-switch`} className="text-sm font-semibold text-gray-900">
              Test two versions (A/B test)
            </label>
            <p className="text-xs text-gray-500">
              Half the people get the email above (version A) and half get version B, picked at random. Change the subject,
              the words or the offer link, then compare opens, clicks and bookings on the results.
            </p>
          </div>
        </div>
        <Switch
          id={`${props.idPrefix}-ab-switch`}
          checked={props.enabled}
          onCheckedChange={(checked) => props.onEnabledChange(checked)}
          aria-label="Test two versions"
        />
      </div>
      {props.enabled ? (
        <div className="mt-4 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Version B</p>
          <MarketingMessageComposer
            channel="EMAIL"
            subject={version.subject}
            preheader={version.preheader}
            body={version.body}
            htmlBody={version.htmlBody}
            emailMode={version.emailMode}
            branding={props.branding}
            availableVariables={props.availableVariables}
            availableUrlVariables={props.availableUrlVariables}
            availablePresets={props.availablePresets}
            offerLinks={props.offerLinks}
            personalReferralLink={props.personalReferralLink}
            onSubjectChange={(value) => update({ subject: value })}
            onPreheaderChange={(value) => update({ preheader: value })}
            onBodyChange={(value) => update({ body: value })}
            onHtmlBodyChange={(value) => {
              // The builder's words are also the plain-text version, as on version A.
              const builderDocument = parseMarketingEmailBuilderDocument(value)
              update({ htmlBody: value, ...(builderDocument ? { body: buildPlainTextFromMarketingEmailBuilder(builderDocument) } : {}) })
            }}
            onEmailModeChange={(value) => update({ emailMode: value })}
          />
          {props.children}
        </div>
      ) : null}
    </div>
  )
}
