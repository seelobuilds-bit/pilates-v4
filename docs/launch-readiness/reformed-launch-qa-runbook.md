# Reformed Launch QA Runbook

This runbook is for final manual QA before Reformed client and teacher launch.

Do not send production customer emails, unlock Reformed outbound communications, enable internal rebilling, or charge live cards until the relevant approval step says to do so.

## Safety Gates

- Confirm Reformed outbound communications remain locked.
- Confirm no queued Reformed messages exist before testing.
- Confirm no active Reformed automations or scheduled campaigns exist.
- Confirm internal rebilling is disabled or Reformed is excluded.
- Confirm all email tests use an internal/test recipient only.
- Confirm Stripe tests use test mode or a controlled zero-risk path.

## Customer Launch Blast

1. Open the HQ/admin Reformed launch page.
2. Confirm customer recipient preview count equals all imported Reformed clients.
3. Confirm each recipient has an email address and a 72-hour setup-token expiry.
4. Send a test launch email to an internal address only.
5. Click the set-password link from the test email.
6. Set a password.
7. Confirm the user is automatically logged in.
8. Confirm the user lands on the customer account dashboard.
9. Confirm Donegal and Enniskillen credits are shown separately when applicable.
10. Confirm the booking entry point is visible from the account dashboard.
11. Confirm individual resend creates a new valid setup link.
12. Do not run the final live blast until customer copy and recipient count are approved.

## Teacher Launch Blast

1. Open the HQ/admin teacher launch section.
2. Confirm teacher recipient preview.
3. Send a teacher test email to an internal address only.
4. Click the set-password link.
5. Set a password.
6. Confirm the teacher lands on the teacher dashboard.
7. Confirm the teacher can view schedule/class details.
8. Confirm the teacher can access check-in functionality.

## Transactional Email Templates

Check these templates under studio email templates:

- Password setup/reset.
- Teacher invite/setup.
- Booking confirmation.
- Client booking cancellation.
- Owner class cancelled.
- Waitlist notification.

For each template:

1. Confirm enabled state.
2. Confirm subject.
3. Confirm required variables render.
4. Confirm from address is Reformed-branded.
5. Confirm replies route into inbox/reply handling.

## Booking Flow

Test public, embed, and account entry points:

- `/reformed/book`
- `/reformed/embed`
- `/reformed/account`

For each:

1. Book with existing credits.
2. Book with a card in test/safe mode.
3. Book a Donegal class and confirm EUR/Donegal routing.
4. Book an Enniskillen class and confirm GBP/Enniskillen routing.
5. Confirm booking confirmation email path is correct.
6. Confirm in-app communication is created where expected.

## Waitlist

1. Create or find a full test class.
2. Join waitlist as client A.
3. Join waitlist as client B.
4. Confirm both waitlist entries are visible.
5. Free one spot.
6. Confirm all waiting clients are notified.
7. Confirm no exclusive timed hold blocks other waitlisted clients.
8. Confirm first client to complete booking gets the place.
9. Confirm the class cannot overbook.

## Cancellations

Client cancellation:

1. Cancel outside non-refundable window and confirm credit/session is returned.
2. Cancel inside non-refundable window and confirm credit/session is forfeited.
3. Confirm the client sees the consequence before confirming.
4. Confirm client cancellation email/in-app communication.

Owner cancellation:

1. Cancel one class with bookings.
2. Confirm credits/sessions are returned.
3. Confirm affected clients receive owner class cancelled communication.
4. Confirm waitlist entries are handled.
5. Cancel future recurring classes.
6. Confirm impacted bookings and notifications are handled consistently.

## Booking Flow Visibility

1. In booking-flow settings, hide teacher names.
2. Confirm public/embed/account booking flow uses fallback teacher label.
3. Confirm owner/admin schedule and reports still show real teacher names.
4. Hide class type names.
5. Confirm customer-facing flow uses fallback class label.
6. Confirm internal schedule and reports still show real class type names.

## Class Type Archive/Delete

1. Create an unused class type and delete it.
2. Confirm it is hard deleted.
3. Archive a used class type.
4. Confirm warning counts show sessions/bookings.
5. Confirm archived class type disappears from new schedule dropdown.
6. Confirm API rejects creating new sessions with archived class type.
7. Confirm existing sessions using archived class type remain visible/bookable.
8. Confirm reports retain history.
9. Restore archived class type.
10. Confirm it can be scheduled again.

## Starter Offers

1. Enable starter offers in booking-flow settings.
2. Create a first-time-only offer.
3. Confirm a client with no previous bookings sees the offer.
4. Confirm a client with any previous booking does not see the offer.
5. Purchase the offer in test/safe mode.
6. Confirm credits, expiry, price, location, and currency are correct.
7. Confirm server-side eligibility blocks direct API attempts by non-eligible clients.

## Wallet Payments

1. Confirm card payment still works.
2. Confirm Apple Pay appears where browser/device/domain support it.
3. Confirm Google Pay appears where supported.
4. Confirm wallet payment intent uses the selected location connected account.
5. Confirm public booking, embed booking, and account booking use the intended wallet-enabled path.

## Rebilling

Before launch:

- Confirm automated rebilling disabled or Reformed excluded.
- Confirm customers can still manually buy class packs and memberships.

After LegitFit is disabled and launch is signed off:

1. Confirm Stripe mappings.
2. Confirm connected accounts are active.
3. Confirm no duplicate live billing exists in LegitFit.
4. Enable rebilling only after explicit approval.
5. Monitor first rebilling cycle with a small review window.
