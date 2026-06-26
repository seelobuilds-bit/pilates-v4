# Reformed Pilates — iOS App: MEMBER "Book a Class" Walkthrough

**App:** Reformed Pilates Studio · v1.0.1 (build 18) · `com.reformedpilates.app`
**Audience:** new members
**How to use this:** Open the app on a real iPhone, start a screen recording
(Control Center → the round Record button), then follow the STORYBOARD column
tap-by-tap. Your co-founder reads the NARRATION column over the top afterward.

> Tip for a clean recording: turn on Do Not Disturb, set the phone to ~80%
> brightness, and use a demo/test member account that already has at least
> 1 class credit so the "Use credit" path shows.

---

## At-a-glance flow

```
Enter studio  →  Sign in  →  Bookings tab  →  Location  →  Class  →
Teacher  →  Time  →  Choose your plan  →  Confirm  →  Booking confirmed
```

---

## SCENE-BY-SCENE STORYBOARD + NARRATION

### Scene 1 — Find your studio
**Screen:** "Welcome" / *Enter your studio to get started.*
**On screen:** field labelled **Studio name**, placeholder `e.g. coastal-motion`, button **Continue**

**Storyboard:** Type `reformed` into the Studio name field → tap **Continue**
(button briefly reads "Finding your studio…").

**Narration:**
> "When you first open the app, just type in your studio name — Reformed — and tap Continue. You only ever do this once."

---

### Scene 2 — Sign in
**Screen:** "Sign in" / *Use your existing account details.*
**On screen:** **Email** (`you@example.com`), **Password** (`Your password`), button **Sign in**

**Storyboard:** Type the member's email → password → tap **Sign in** (reads
"Signing in…").

**Narration:**
> "Sign in with the same email and password you use for booking online. Tap Sign in, and you're straight into your account."

---

### Scene 3 — Your Bookings home
**Screen:** Bottom tab bar shows **Bookings · Vault · Inbox · Plans · Profile**.
Lands on **Bookings**.
**On screen:** header **BOOKINGS / Your classes / "X credits available"**, a
**Coming up** section, and a **Book a class** section.

**Storyboard:** Pause ~2s on the home screen so the credit count and "Coming up"
classes are visible. Then scroll to / tap into **Book a class**.

**Narration:**
> "This is your home screen. Up top you can see how many class credits you have. 'Coming up' shows everything you've already booked. To book something new, we head into 'Book a class'."

---

### Scene 4 — Step 1: Select location
**Screen:** "Select location" (progress bar = step 1 of 5)
**On screen:** one card per location — title is the location name, subtitle is the
city/state.

**Storyboard:** Tap the location card (e.g. the main studio). A checkmark appears;
it auto-advances.

**Narration:**
> "Booking is just five quick taps. First, pick your location."

---

### Scene 5 — Step 2: Select class
**Screen:** "Select class" (step 2 of 5)
**On screen:** one card per class type — title is the class name, subtitle reads
`{duration} min • from {price}` (e.g. *60 min • from $25.00*). A **Back** button
sits top-left.

**Storyboard:** Tap a class (e.g. Reformer Strength).

**Narration:**
> "Next, choose the class you want — you can see the length and price right on each one."

---

### Scene 6 — Step 3: Select teacher
**Screen:** "Select teacher" (step 3 of 5)
**On screen:** first card **Any teacher** (*Show every available class time.*),
then one card per teacher (*Filter times by this teacher.*).

**Storyboard:** Tap **Any teacher** (recommended for the demo so more times appear),
or tap a specific teacher.

**Narration:**
> "Pick a teacher, or tap 'Any teacher' to see every available time."

---

### Scene 7 — Step 4: Select time
**Screen:** "Select time" (step 4 of 5)
**On screen:** a date navigator (arrows to move days), then time-slot cards. Each
slot subtitle reads `{Teacher} • {N} spots left`. Full slots are greyed out.

**Storyboard:** If needed, tap the right arrow to a day with classes → tap an
available time slot.

**Narration:**
> "Choose your day with the arrows, then tap the time that works. You can see who's teaching and how many spots are left."

---

### Scene 8 — Step 5: Choose your plan & confirm
**Screen:** "Choose your plan" (checkout) — top shows a summary: class name,
📍 location, 🕐 time, 👤 teacher.
**On screen:** up to three cards — **Drop-in Class** (shows *Use credit* when you
have credits), **Membership**, **Class Pack** — then a **Total** panel and the
confirm button.
**Confirm button text changes with your choice:**
- **Use Credit & Confirm** (drop-in, you have a credit)
- **Pay {price} & Book** (drop-in, paying)
- **Buy Pack & Book** / **Start Membership** (pack / membership)

**Storyboard:** Leave **Drop-in Class** selected → tap **Use Credit & Confirm**
(or **Pay … & Book**).

**Narration:**
> "Last step — choose how you want to pay. If you've got a credit, just tap 'Use Credit and Confirm' and you're done. Or pay for a single class, a pack, or start a membership right here."

---

### Scene 9 — (Only if paying by card) Payment sheet
**Screen:** Apple's native Stripe payment sheet slides up.
**Storyboard:** Tap **Pay**. (Skip this scene entirely if booking with a credit.)

**Narration:**
> "If you're paying by card, the secure Apple payment sheet pops up — tap Pay and that's it."

---

### Scene 10 — Booking confirmed
**Screen:** Back on **Bookings**. The new class now appears under **Coming up**
with its date, time, teacher and location, and a **Manage** button. The credit
count at the top drops by one (if a credit was used).

**Storyboard:** Hold ~3s on the new "Coming up" card. Optionally tap **Manage** to
show reschedule/cancel options.

**Narration:**
> "And you're booked. Your new class shows up under 'Coming up' straight away, and if anything changes you can tap 'Manage' to reschedule or cancel. That's the whole thing — five taps to book a class."

---

## Recording checklist
- [ ] Test member account logged-in details handy
- [ ] Account has at least 1 credit (so the "Use credit" path shows)
- [ ] At least one class scheduled in the next few days for that location
- [ ] Do Not Disturb on, notifications silenced
- [ ] Screen recording started before Scene 1
