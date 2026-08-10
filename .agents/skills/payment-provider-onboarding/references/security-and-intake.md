# Security and intake

## Required non-secret intake

Collect:

- studio name and CURRENT studio ID/subdomain;
- provider and sandbox/live environment;
- merchant account, profile, or location reference;
- intended locations and currencies;
- stable checkout/webhook hostname;
- card, wallet, saved-method, refund, and reporting requirements;
- whether the owner is signed in and can complete 2FA;
- explicit authority for provider-dashboard changes, support communication, transactions, refunds, and cancellations;
- separate database authority, if any.

Do not collect dashboard passwords or secrets in conversation. Ask the owner to enter credentials directly into CURRENT or an approved owner-only ignored staging file.

## Preflight

Confirm:

- branch is `codex/provider-agnostic-payments` unless the user names another non-Main branch;
- Vercel target is Preview and the stable hostname resolves to that Preview;
- provider mode is Sandbox/Test;
- live allowlists and rebilling remain off unless separately authorized;
- webhook paths use `/api/payments/webhooks/{PROVIDER}/{providerAccountId}`;
- no retired provider credential is being added;
- the account is owned by the studio.

Use one location/currency/provider account for all three purposes: on-session payment, saved-method setup, and off-session renewal. A studio can have several provider accounts across locations, but a single membership must never split initial payment and renewal across providers.

## Support communication

Before submitting a provider support form or live chat:

1. Confirm the message concerns the approved sandbox account.
2. Show or retain the exact message text and requested capability.
3. Include only public identifiers needed by support, such as merchant code, application/client ID, and staging domain.
4. Never include an API secret, password, refresh token, webhook secret, card number, or customer personal data.
5. Record ticket/chat reference and promised follow-up date.
6. Mark the capability approval-pending until the API proves it is enabled.

## Credential storage

Store studio credentials through CURRENT's provider settings so the encrypted credential Vault receives them. Keep only the opaque credential reference in application records. Treat credential rotation as additive: validate the replacement, make it current for new operations, retain the pinned historical credential until dependent payments/refunds/webhooks are terminal, then revoke it.
