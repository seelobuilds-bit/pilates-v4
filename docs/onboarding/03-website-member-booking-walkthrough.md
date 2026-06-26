# Reformed Pilates — Website: MEMBER Login & "Book a Class" Walkthrough

**Audience:** members booking on the web (phone browser)
**Important URL facts (verified live):**
- The studio's marketing site is **https://reformed-topaz.vercel.app** — this is
  just the landing page.
- Its **"Member login"** link points to the real member portal at
  **https://www.thecurrent.app/reformed**.
- That portal is where login and booking actually happen:
  - Member account / login: `https://www.thecurrent.app/reformed/account`
  - Booking flow: `https://www.thecurrent.app/reformed/book`

**How to use this:** Record on a phone (or a phone-sized browser window) so the
footage matches the app's mobile feel. Follow the storyboard; your co-founder
narrates over it.

---

## At-a-glance flow

```
reformed-topaz.vercel.app  →  tap "Member login"  →  thecurrent.app/reformed
  →  Sign in  →  "Book a Class"  →  Location → Class → Teacher → Time
  →  Checkout  →  "Booking Confirmed!"
```

---

## SCENE-BY-SCENE STORYBOARD + NARRATION

### Scene 1 — Start on the studio website
**Page:** `https://reformed-topaz.vercel.app`
**On screen:** the Reformed marketing site with nav links and a **Member login**
link (top nav), plus **Book a class** buttons.

**Storyboard:** Show the homepage, then tap **Member login**. (This takes you to
`thecurrent.app/reformed`.)

**Narration:**
> "To book online, start on the Reformed website and tap 'Member login' up in the corner."

---

### Scene 2 — Sign in
**Page:** `https://www.thecurrent.app/reformed/account` (signed-out state shows the
login form)
**On screen:** **Email** (`you@example.com`), **Password** (`••••••••`), a
**Sign In** button, a **Forgot password?** link, and **"Don't have an account?
Sign up"**.

**Storyboard:** Type email → password → tap **Sign In**. (New members tap
**Sign up** and fill First name, Last name, etc.)

**Narration:**
> "Sign in with your email and password — same details as the app. New here? Tap 'Sign up' and it takes about thirty seconds to create your account."

---

### Scene 3 — Studio home / Ready to book
**Page:** `https://www.thecurrent.app/reformed`
**On screen:** the studio name, tagline *"Book your next class with us"*, and a
**Ready to book?** card with **Book a Class**, **My Account**, (and **Shop** if
enabled).

**Storyboard:** Tap **Book a Class**.

**Narration:**
> "Once you're in, tap 'Book a Class'."

---

### Scene 4 — Location → Class → Teacher
**Page:** `https://www.thecurrent.app/reformed/book` (steps: Location → Class →
Teacher → Time → Checkout)
**On screen:** step indicator across the top; cards for each location, then each
class (name, duration, price), then each teacher (with an **Any Teacher** option).

**Storyboard:** Tap a **location** card → tap a **class** card → tap a **teacher**
(or **Any Teacher**). Each selection advances automatically.

**Narration:**
> "It walks you through it: pick your location, choose your class, then a teacher — or just tap 'Any teacher' to see everything that's on."

---

### Scene 5 — Pick a time
**On screen:** a 14-day date strip (**Today**, **Tomorrow**, then *Day, Month Date*),
and time-slot buttons showing start time, spots left, teacher and location. Full
classes show a **Join Waitlist** option.

**Storyboard:** Tap a date → tap an available time slot.

**Narration:**
> "Pick the day, then tap your time. If a class is full, you can hop straight on the waitlist and we'll email you the moment a spot opens."

---

### Scene 6 — Checkout
**On screen:** a summary (class, date, time, location, teacher) and price. Options
for **single class**, **pack**, or **subscription**, plus a **Use Credit** toggle
if you have credits. Paying by card shows the Stripe card form / Apple Pay /
Google Pay and a **Pay {amount}** button; a free or credit booking shows
**Confirm Booking**.

**Storyboard:** (If credits) toggle **Use Credit** → **Confirm Booking**. (If
paying) enter card → tap **Pay …**.

**Narration:**
> "Last step — if you've got a credit, switch on 'Use Credit' and confirm. Otherwise pay securely by card, Apple Pay or Google Pay. One tap and you're booked."

---

### Scene 7 — Booking confirmed
**On screen:** green check, **"Booking Confirmed!"**, *"Your class has been booked
successfully."*, the booking details, a note that a confirmation email was sent,
and buttons **View My Bookings** and **Book Another Class**.

**Storyboard:** Hold on the confirmation. Optionally tap **View My Bookings** to
show the account's **Upcoming** bookings (where members can also **Cancel**).

**Narration:**
> "Done — 'Booking Confirmed', and a confirmation email is on its way. You can see all your upcoming classes any time under 'My Account', and cancel from there if your plans change."

---

## Recording checklist
- [ ] Member login details for the portal handy
- [ ] Account has a credit (so the "Use Credit" path shows) OR a test card ready
- [ ] A class scheduled in the next few days
- [ ] Record at phone width so it matches the mobile feel

## Note on automated recording
This web flow can be captured as a real mobile-view screen recording
automatically (iPhone viewport, .mp4) — that just needs a working member login to
get past the sign-in screen.
