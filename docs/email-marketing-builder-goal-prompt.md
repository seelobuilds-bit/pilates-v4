# Email Marketing Builder Goal Prompt

Use this prompt in a separate Codex thread/branch. This work should stay separate from the Reformed migration thread to avoid codebase clashes.

## Goal

Upgrade the studio marketing email composer so CURRENT has a more robust email-marketing editing experience, closer to systems like Klaviyo/Mailchimp, without changing the wider migration/import work.

The focus is email customization only: make it easy for a studio owner to design and preview branded marketing emails for campaigns, automations, and reusable templates.

Do not change how marketing campaigns, automations, template selection, audience targeting, segmentation, scheduling, sending, tracking, opt-outs, test-send, or SMS work. The thread should improve the email editing/building experience while preserving existing behavior and data flow.

## Branch / Scope Boundary

Recommended branch name:

```bash
codex/email-marketing-builder
```

Do not touch:

- `scripts/import-reformed-live-studio.ts`
- `scripts/seed-reformed-studio.ts`
- `imports/reformed/**`
- `docs/reformed-*`
- `prisma/schema.prisma` unless a schema change is absolutely required and explicitly justified
- reporting/dashboard performance files unless needed only for import/type compatibility

Preferred files/areas to inspect and work in:

- `src/components/studio/marketing-message-composer.tsx`
- `src/lib/marketing-message-preview.ts`
- `src/app/(dashboard)/studio/marketing/campaigns/new/page.tsx`
- `src/app/(dashboard)/studio/marketing/campaigns/[campaignId]/page.tsx`
- `src/app/(dashboard)/studio/marketing/automations/new/page.tsx`
- `src/app/(dashboard)/studio/marketing/automations/[automationId]/page.tsx`
- `src/app/(dashboard)/studio/marketing/templates/new/page.tsx`
- `src/app/(dashboard)/studio/marketing/templates/[templateId]/page.tsx`
- `src/app/api/studio/campaigns/**`
- `src/app/api/studio/automations/**`
- `src/app/api/studio/email-templates/**`
- `scripts/tests/marketing-*.ts`

## Current State

The current composer supports:

- Email subject
- Preview/preheader text
- Plain text body
- Raw HTML mode
- Variable insertion
- Branded preview iframe

This is useful, but it is not yet a real email-builder experience. Studio owners should not need to write raw HTML to customize emails well.

## Product Requirements

Build a richer email customization experience while preserving existing campaign/automation flows exactly.

Hard behavior constraints:

- Do not change when campaigns send.
- Do not change who campaigns send to.
- Do not change automation trigger logic.
- Do not change automation job creation/execution logic.
- Do not change segment/audience rules.
- Do not change unsubscribe/opt-out behavior.
- Do not change SMS behavior.
- Do not change reporting/analytics semantics.
- Do not change existing API request/response behavior except additive fields needed for editor state.
- Do not make database schema changes unless there is no safe additive alternative.
- Do not migrate or rewrite existing campaigns/templates.
- Do not call live send endpoints during development except the existing controlled test-send path to approved internal/test inboxes.

Minimum expected capabilities:

- Visual editor mode for email layout/content.
- Keep plain text fallback body for deliverability.
- Maintain raw HTML mode for advanced users.
- Live preview using studio branding.
- Editable sections/blocks such as heading, text, button/CTA, divider, spacer, image/logo, and footer.
- Easy variable insertion into text and CTA URLs.
- Basic styling controls:
  - text alignment
  - button label and URL
  - button color
  - section background
  - spacing
  - logo/header visibility
- Mobile-friendly email output.
- Safe generated HTML suitable for email clients.
- No arbitrary script execution in previews or generated email HTML.

Nice-to-have if time allows:

- Template presets such as announcement, win-back, class reminder, offer/promotion, newsletter.
- Duplicate/reorder blocks.
- Save reusable email templates.
- Preview desktop/mobile widths.
- Test-send using the existing approved test-send path.

## Technical Requirements

- Preserve the existing API contract where possible:
  - Campaigns and automations should still save `subject`, plain `body`, and email HTML where already supported.
  - Existing campaigns/templates should continue to load and send.
- If a new structured JSON layout is introduced, keep it additive, optional, and backward-compatible. Existing `subject`, `body`, and email HTML must remain the source used by current send paths unless the change is explicitly proven compatible.
- Prefer implementing editor state in component/local helper code and deriving the same existing saved fields.
- Do not break SMS composer behavior.
- Reuse existing UI components and styling conventions.
- Keep the UX work-focused and studio-operator friendly, not a marketing landing page.
- Avoid nested cards and oversized decorative UI.
- Ensure text does not overflow controls on mobile.
- Keep generated emails accessible enough for real use:
  - sensible alt text fields
  - readable contrast
  - clear CTA labels

## QA / Tests

Run at minimum:

```bash
pnpm typecheck
pnpm test:marketing:templates
pnpm test:marketing:editor
pnpm test:marketing:test-send
```

Add focused logic tests if new helpers are introduced, especially for:

- email builder JSON to HTML conversion
- variable rendering
- HTML sanitization/safety
- backward compatibility with plain/html existing templates

Manual QA:

- Create a new email campaign.
- Build an email visually with at least 4 blocks.
- Add variables to text and CTA.
- Switch preview modes if implemented.
- Save as draft.
- Reload and confirm content persists.
- Confirm the generated saved `subject`, plain `body`, and email HTML are compatible with the current campaign/automation APIs.
- Send/test-send only to approved internal/test inboxes.
- Create or edit an automation email step and confirm the composer still works.
- Confirm SMS campaign/automation composer still works.
- Confirm audience/segment/schedule settings are unchanged by editor changes.

## Definition Of Done

- Studio owners can customize campaign/automation/template emails without writing HTML.
- Existing raw HTML/plain-text behavior still works.
- Generated HTML previews and sends correctly.
- Existing marketing flows remain backward-compatible.
- Campaign/automation targeting, scheduling, sending, tracking, opt-outs, and SMS behavior are unchanged.
- Tests pass.
- No Reformed migration/import files are touched.
