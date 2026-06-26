# Reformed Pilates — Adding the Studio Owner as a TestFlight Tester

**App:** Reformed Pilates Studio · v1.0.1 (build 18) · `com.reformedpilates.app`
**Apple Team ID:** QD4897N7DH

This doc has two parts:
- **Part A** — what *you* (founder) do once in App Store Connect to invite him.
- **Part B** — the plain-English steps to send the studio owner. Copy/paste Part B
  straight into a message to him.

---

## PART A — What you do first (App Store Connect)

> Prerequisite: build **1.0.1 (18)** must be uploaded to App Store Connect and
> finished "Processing" under **TestFlight**. (The archive exists locally at
> `build/ReformedPilates-1.0.1-18.xcarchive`; if it isn't uploaded yet, upload it
> via Xcode → Organizer → Distribute App → App Store Connect, or Transporter.)

You have two ways to invite him. **Email invite** is the most reliable for a single
known person; **public link** is fastest if you want zero typing.

### Option 1 — Email invite (recommended for the owner)
1. Go to **https://appstoreconnect.apple.com** → **My Apps** → **Reformed Pilates
   Studio** → **TestFlight** tab.
2. In the left sidebar under **Testers & Groups**, click the **+** next to a group
   (e.g. create/use a group called **Studio Owners**), or use **External Testing**.
   - Internal testers = people on your App Store Connect team (no review needed,
     up to 100). Use this if you add him to your team.
   - External testers = anyone by email (up to 10,000, the build needs a one-time
     Beta App Review — usually approved within a day, so do this **today** not
     tomorrow morning).
3. Click **Add Testers** → **Add New Testers** → enter the owner's **first name,
   last name, and email** → **Add**.
4. Make sure build **1.0.1 (18)** is attached to that group (Builds → **+** →
   select build 18). For external groups, submit for Beta App Review if prompted
   and add brief test notes + a demo login.
5. He'll get an Apple email titled *"You're invited to test Reformed Pilates
   Studio."* (Send him Part B so he knows what to do with it.)

### Option 2 — Public link (fastest, no email needed)
1. TestFlight tab → under your external group, toggle **Enable Public Link**.
2. Copy the link (looks like `https://testflight.apple.com/join/XXXXXXXX`).
3. Send him that link plus Part B. Anyone with the link can install (you can cap
   the number of testers).

> Either way, also send him the **member or owner login** you mentioned you'd give
> him, so he can actually sign in once the app opens.

---

## PART B — Send this to the studio owner (copy/paste)

> **Getting the Reformed Pilates app on your iPhone (takes ~3 minutes)**
>
> Our app is in a free Apple tool called **TestFlight** while we finish testing.
> Here's all you do:
>
> **1. Install TestFlight first**
> - Open the **App Store** on your iPhone.
> - Search for **TestFlight** (it's made by Apple, blue icon).
> - Tap **Get** to install it. (If it asks for your Apple ID / Face ID, that's
>   normal.)
>
> **2. Open my invite**
> - *(If I emailed you the invite:)* Open the email from Apple titled
>   **"You're invited to test Reformed Pilates Studio"** and tap **View in
>   TestFlight**.
> - *(If I sent you a link instead:)* Just tap the link I sent
>   (`testflight.apple.com/join/…`) on your iPhone.
>
> **3. Install the app**
> - TestFlight opens to the **Reformed Pilates Studio** app.
> - Tap **Accept**, then tap **Install**.
> - When it finishes, tap **Open** (or find the **Reformed Pilates** icon on your
>   home screen).
>
> **4. Sign in**
> - If it asks for a studio, type **reformed**.
> - Sign in with the email and password I gave you.
> - You're in 👍
>
> That's it. If you ever see a banner saying a new version is ready, tap
> **Update** in TestFlight — that just means I've pushed an improvement.
>
> Any trouble, text me and I'll jump on a call.

---

## Troubleshooting (for you)
- **He never gets the email:** check the address is exact; have him check spam;
  or just use the public link instead.
- **"This beta isn't accepting new testers":** the build expired (TestFlight builds
  last 90 days) or you hit the tester cap — attach the latest build / raise the cap.
- **Build stuck "Processing":** can take 15–60 min after upload; he can't install
  until it clears and (for external) passes Beta App Review.
- **He's on Android:** TestFlight is iOS only — point him to the web portal at
  `https://www.thecurrent.app/reformed` instead.
