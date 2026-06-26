# Reformed Pilates — iOS App: TEACHER Navigation & Check-in Walkthrough

**App:** Reformed Pilates Studio · v1.0.1 (build 18) · `com.reformedpilates.app`
**Audience:** teachers / front desk
**How to use this:** Sign in on a real iPhone with a **teacher** account, start a
screen recording, and follow the storyboard. The app automatically shows the
teacher layout because the account's role is `TEACHER` — there's no separate
"teacher mode" to switch on.

> For a good demo: pick a class that has several people booked, and ideally one
> that's happening today, so the roster and check-in buttons are meaningful.

---

## At-a-glance flow

```
Sign in (teacher)  →  Schedule tab  →  tap a class  →  see the roster  →
Check in / No show / Undo each client
```

The teacher tab bar is: **Schedule · Growth · Flows · Workspace · Profile**
(Growth and Flows only appear if those features are enabled for the studio).

---

## SCENE-BY-SCENE STORYBOARD + NARRATION

### Scene 1 — Sign in as a teacher
**Storyboard:** Same "Enter studio → Sign in" screens as the member app, but using
the teacher's email/password. The app opens on the **Schedule** tab automatically.

**Narration:**
> "As a teacher, you sign in exactly the same way — and the app automatically gives you your teaching view. You land straight on your Schedule."

---

### Scene 2 — Your Schedule (teacher home)
**Screen:** **Schedule** tab.
**On screen:** header **SCHEDULE / Today / "You teach 4 classes today. First class
starts in 22 minutes."**, then a **Your classes** timeline of class cards (start &
end time, class name, "12 clients booked", location, a status like "Up next", and
occupancy like **12/12**), then a **Get ready** section (Open class flow, Review
client notes, Request swap).

**Storyboard:** Pause ~2s on the schedule. Lightly scroll so the day's classes and
the "Get ready" actions are visible.

**Narration:**
> "This is your day at a glance — every class you're teaching, when it starts, how many people are booked, and where. Down here under 'Get ready' you can jump into your class flow or review client notes before you start."

---

### Scene 3 — Open a class
**Screen:** tap a class card on the timeline → class detail screen.
**On screen:** header **TEACHING / {Class name} / {Day} • {start}-{end}** with the
location on the right. Then an **Overview** metrics grid (**Booked**, **Waitlist**,
**Confirmed**, **Cancelled**), a **Details** section (teacher, location, duration,
notes), and a **Who's booked** list.

**Storyboard:** Tap the class you want to run. Pause on the Overview grid so the
booked/waitlist numbers read clearly.

**Narration:**
> "Tap any class to open it. Right at the top you get the numbers — how many are booked, waitlisted, confirmed. Scroll down and you've got the full list of who's coming."

---

### Scene 4 — The roster (Who's booked)
**Screen:** **Who's booked** — one card per client.
**On screen:** each card shows the client's **name**, **email**, their current
**status** (e.g. Confirmed), and how long ago they booked. Below each client are
the attendance buttons.

**Storyboard:** Scroll slowly through the roster so the names and statuses show.

**Narration:**
> "Here's your roster for the class — everyone who's booked in, with their status. This is what you use at the door to check people in."

---

### Scene 5 — Check a client in
**On screen (per client):** three buttons —
- **Check in** (green / checkmark icon) — marks the client as attended (COMPLETED)
- **No show** (orange / x icon) — marks them as a no-show (NO_SHOW)
- **Undo** (grey / undo icon) — resets them back to Confirmed

**Storyboard:** Tap **Check in** on a client. The button shows **Saving** briefly,
then the roster refreshes and that client's status updates. Then demo **No show**
on another client, and **Undo** to reset.

**Narration:**
> "As each person arrives, tap 'Check in' — that's it, they're marked as attended. If someone doesn't turn up, tap 'No show'. Made a mistake? 'Undo' puts them right back. Everything saves instantly, so the studio always has an accurate attendance record."

---

### Scene 6 — Workspace (the rest of the teacher tools) — optional
**Screen:** **Workspace** tab.
**On screen:** module cards — **Inbox** (Your messages), **Leaderboards**, **Vault**
(Courses and resources), **Invoices** (Your earnings), **Time Off** (Book time
away). (Which appear depends on enabled features.)

**Storyboard:** Tap **Workspace**, pan across the cards, optionally open **Time Off**.

**Narration:**
> "Beyond your classes, the Workspace tab is your home base — messages, your invoices and earnings, resources in the Vault, and you can even request time off right from here."

---

## Recording checklist
- [ ] Teacher account login details handy
- [ ] At least one class today/soon with several clients booked
- [ ] Decide which client you'll demo Check in / No show / Undo on
- [ ] Do Not Disturb on
- [ ] Screen recording started before Scene 1

## Quick reference — what each check-in state means
| Button | Sets status to | Use when |
|---|---|---|
| **Check in** | COMPLETED | The client has arrived / attended |
| **No show** | NO_SHOW | The client didn't turn up |
| **Undo** | CONFIRMED | You tapped the wrong one — resets it |
