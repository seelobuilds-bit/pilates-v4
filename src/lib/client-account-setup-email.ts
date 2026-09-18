import { sendStudioEmailToClient } from "@/lib/email"
import { renderLaunchMessage } from "@/lib/reformed-launch-emails"
import { loadStudioEmailBranding } from "@/lib/studio-email-branding"

export const CLIENT_ACCOUNT_SETUP_LINK_TTL_HOURS = 30 * 24

export function buildClientAccountSetupUrl(args: {
  baseUrl: string
  subdomain: string
  token: string
}) {
  const baseUrl = args.baseUrl.replace(/\/$/, "")
  return `${baseUrl}/${args.subdomain}/reset-password?token=${args.token}&mode=setup`
}

export function defaultClientAccountSetupMessage(studioName: string) {
  return {
    subject: `Your ${studioName} account is ready`,
    body: [
      "Hi {{firstName}},",
      "",
      `Your ${studioName} account is ready on Current.`,
      "",
      "Set your password using this secure link within 30 days:",
      "{{setupUrl}}",
      "",
      "Once complete, you will be taken straight to your account dashboard.",
      "",
      studioName,
    ].join("\n"),
  }
}

export async function sendClientAccountSetupEmail(args: {
  studioId: string
  studioName: string
  studioSubdomain: string
  clientId: string
  clientEmail: string
  clientName: string
  clientFirstName: string
  token: string
  baseUrl: string
}) {
  const setupUrl = buildClientAccountSetupUrl({
    baseUrl: args.baseUrl,
    subdomain: args.studioSubdomain,
    token: args.token,
  })
  const message = defaultClientAccountSetupMessage(args.studioName)
  const rendered = renderLaunchMessage(message, {
    firstName: args.clientFirstName || "there",
    fullName: args.clientName,
    email: args.clientEmail,
    setupUrl,
    studioName: args.studioName,
    dashboardUrl: `${args.baseUrl.replace(/\/$/, "")}/${args.studioSubdomain}/account`,
  }, { buttonColor: (await loadStudioEmailBranding(args.studioId)).primaryColor })

  return sendStudioEmailToClient({
    studioId: args.studioId,
    clientId: args.clientId,
    clientEmail: args.clientEmail,
    clientName: args.clientName,
    subject: rendered.subject,
    body: rendered.text,
    htmlBody: rendered.html,
    bypassOutboundCommunicationLock: true,
  })
}
