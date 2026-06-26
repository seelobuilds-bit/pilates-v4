# Reformed Multi-Stripe Production Walkthrough For Thomas

Purpose: guide Thomas through setting up the two Reformed Stripe accounts on production and checking the location-specific booking prices.

Production URL: `https://www.thecurrent.app/login`

Screenshot note: these screenshots were captured in the safe Reformed review tenant so no production Stripe accounts were created during documentation. The production UI and steps are the same; Thomas should use the production URL above.

## Before Starting

- Use the Reformed owner login on production.
- Have Stripe owner/business/payout information ready for both entities.
- Do not use the default fallback Stripe account as the main setup. Reformed should use location-specific Stripe accounts:
  - Donegal Town: `IE`, `EUR`
  - Enniskillen: `GB`, `GBP`

## 1. Open Settings

1. Log in at `https://www.thecurrent.app/login`.
2. In the left sidebar, click **Settings**.
3. Scroll to **Location Stripe Accounts**.

![Settings page showing Location Stripe Accounts](assets/reformed-multi-stripe-walkthrough/02-location-stripe-accounts-current.png)

## 2. Add Donegal Town Stripe Account

In **Location Stripe Accounts**, fill the new account form:

- **Account Label:** `Donegal Town EUR`
- **Location:** `Donegal Town`
- **Currency:** `EUR`
- **Stripe Country:** `IE`
- **Default fallback:** leave off unless Charlie specifically asks for this to be the fallback
- **Create in Stripe now:** on

Click **Add Stripe Account**.

![Donegal Stripe account form](assets/reformed-multi-stripe-walkthrough/03-add-donegal-stripe-account.png)

Stripe will open its onboarding flow. Complete the Stripe steps for the Donegal/Ireland account. When Stripe returns you to Current, come back to **Settings** and confirm Donegal is listed as `Donegal Town · EUR`.

## 3. Add Enniskillen Stripe Account

Back in **Location Stripe Accounts**, fill the new account form again:

- **Account Label:** `Enniskillen GBP`
- **Location:** `Enniskillen`
- **Currency:** `GBP`
- **Stripe Country:** `GB`
- **Default fallback:** leave off unless Charlie specifically asks for this to be the fallback
- **Create in Stripe now:** on

Click **Add Stripe Account**.

![Enniskillen Stripe account form](assets/reformed-multi-stripe-walkthrough/04-add-enniskillen-stripe-account.png)

Complete the Stripe onboarding flow for the Enniskillen/Northern Ireland account.

## 4. Check Both Accounts

When both accounts are created, **Location Stripe Accounts** should show:

- **Active accounts:** `2`
- **Routing:** `Location/currency active`
- Donegal account mapped to `Donegal Town · EUR`
- Enniskillen account mapped to `Enniskillen · GBP`
- Each account should be **Charge-ready** once onboarding is complete

If either account is not finished, click **Continue Setup** on that account and complete the Stripe steps.

![Connected Stripe account cards](assets/reformed-multi-stripe-walkthrough/05-connected-account-cards.png)

## 5. Set Location Pricing

1. Open **Booking Flow** from the sidebar or go directly to `https://www.thecurrent.app/studio/booking-flow`.
2. Scroll to **Location Pricing**.
3. Check the Donegal Town and Enniskillen prices.

Donegal Town, `EUR`:

- Single Class: `21`
- 5 Class Pack: `100`
- 10 Class Pack: `180`
- 20 Class Pack: `340`
- 4 Class Membership: `70`
- 8 Class Membership: `140`
- 12 Class Membership: `210`

Enniskillen, `GBP`:

- Single Class: `14`
- 5 Class Pack: `80`
- 10 Class Pack: `150`
- 20 Class Pack: `280`
- 4 Class Membership: `55`
- 8 Class Membership: `110`
- 12 Class Membership: `165`

![Donegal location pricing](assets/reformed-multi-stripe-walkthrough/06-booking-flow-location-pricing-donegal.png)

![Enniskillen location pricing](assets/reformed-multi-stripe-walkthrough/07-booking-flow-location-pricing-enniskillen.png)

Click **Save Booking Flow** after confirming the production values.

Important: if the production page does not show the 4, 8, and 12 class membership fields, stop and ask Charlie to apply the Reformed booking-pricing config before saving changes.

## Final Check

Open the public booking flow and choose each location:

- Donegal Town should show EUR pricing.
- Enniskillen should show GBP pricing.
- Payments should route through the matching location Stripe account.
