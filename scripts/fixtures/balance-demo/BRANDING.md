# balance demo studio: where everything came from

Built by `scripts/seed-balance-demo.ts` for the staging studio `balance` (staging.thecurrent.app/balance).
Read from balance's public website, https://balancestudios.ie, on 29 Nov 2026 (home page, its style sheet,
its web app manifest and the site's own page bundle: pricing, class guide, studios, pop-ups, terms).
Nothing came from Momence and no real customer appears anywhere.

## From her website

| What | Value | Where on her site |
| --- | --- | --- |
| Logo | `/assets/balance-removebg-preview-CXrHYRuV.png` (black ring, line and small-b "balance"). The demo uses a copy with the see-through border cropped off (500x500 to 298x246), kept beside the script (`balance-logo.png` in this folder, never served) and stored in the studio's logo setting as image data, at 110% | header of every page |
| Light logo | none published (her site only uses the black logo on cream) | - |
| App icon | `/apple-touch-icon.png` (1024 px, logo on cream) | page head |
| Sage (buttons, brand colour) | `#A3C1AD` | manifest theme colour, "Buy Now" button gradient |
| Deep sage (strong colour) | `#40644C` | style sheet `--sage-deep: hsl(140 22% 32%)` |
| Cream (page background) | `#FAF3ED` | manifest background, `--background: hsl(27 47% 95%)` |
| Blush (soft panels) | `#EFE9E6` | `--accent: hsl(19 22% 92%)` |
| Text | black | `--foreground: hsl(0 0% 0%)` |
| Heading font | Libre Baskerville, italic (Google font) | `h1-h6` and `.font-heading` |
| Body font | Raleway (Google font) | `body` |
| Studios | Clane (Unit 4a, Yew Tree Square, W91 R642), Kildare Town (Unit 3 Claregate St, R51 E772), Blessington (1a The Green, W91 PNV2), Bray (IDA Business Park, Southern Cross Rd, A98 T276), Enfield (Unit 3, Main Street, A83 RP84), Limerick (The Coach House, Henry Street) | studios page, studio pages |
| Opening hours | Mon-Fri 6am-8pm, Sat-Sun 8am-2pm (all studios) | studios page |
| Classes | Reformer Classic, Sculpt, Challenge, Gentle Flow; Mat Pilates, Pilates Barre, Yoga (Limerick and Kildare Town). Descriptions written from her class guide's "who it's for" and bullet points | /classes |
| Reformer prices | single EUR 24; packs 3/65, 6/130, 10/215, 20/400 (6-month expiry, from her terms); memberships 4 a month 85, 8 a month 155, 12 a month 210, Unlimited 240 | /pricing |
| Mat, Barre & Yoga prices | single EUR 15; packs 3/42, 6/84; memberships 4 a month 50, 8 a month 90 | /pricing |
| Intro offers | 3 Reformer classes EUR 50; 3 Mat, Barre or Yoga classes EUR 40 (new clients only) | /pricing, intro pages |
| Pop-ups | Boo at balance (30 Oct), Movember (15 Nov), Reformer X Barre (13 Dec, Clane 2.30pm, Kildare 2pm), Sunday Reset (17 Jan), Valentine's Day (14 Feb), Throwback Class (19 Feb), with her descriptions | /events |
| Codes and offers based on her own | Black Friday on 6/10/20 packs (27-30 Nov), members save 15% on pop-ups | /pricing banner, /events |
| Rules | 24-hour cancellation, EUR 10 late cancel and EUR 20 no-show on Unlimited, rollover on limited memberships | /terms, /membership-faqs |

Photos on her site (not used yet: the platform has no photo field for class types or studios today; the
classes and events work may add one, then round 2 can use these):

- Studios: `/assets/studio-clane-D7cqL1YX.jpg`, `/assets/studio-kildare-CvBJ8RGA.jpg`, `/assets/studio-blessington-frHFkU0Y.jpg`,
  `/assets/studio-bray-HwpTWq-0.jpg`, `/assets/studio-enfield-CSvaXUOi.jpg`, `/assets/limerick-studio-3-hero-ShzYKmA2.jpg`
- Classes: Classic `/assets/limerick-reformer-instructor-SstEjynV.jpg`, Sculpt `/assets/studio-leg-raise-BXq3ftuK.jpg`,
  Challenge `/assets/studio-lunge-workout-CPBQYO3s.jpg`, Gentle Flow `/assets/studio-instructor-helping-BEvRsPSn.jpg`,
  Mat `/assets/clients-mat-workout-CauWVV4O.jpg`, Barre `/assets/stock-barre-CjBr3svm.jpg`, Yoga `/assets/stock-yoga-C-vp18Hk.jpg`
- Other: studio interior hero `/assets/balance-studio-interior-hero-8fENvNoc.jpg`, intro offer `/assets/intro-offer-hero-CJ1Wm9w5.jpeg`,
  grip socks `/assets/grip-socks-CmoRafU4.jpg`, tote bag `/assets/balance-tote-bag-BhNEHIrq.jpg`

Apart from the cropped logo, all pictures are linked from her site (prefix `https://balancestudios.ie`), not copied: demo builds can't upload
files, because previews and local copies write uploads to the live storage. If she renames a file, the
picture breaks until the script is updated.

## Made up (fake data)

- Weekly timetable: about 175 classes inside her opening hours, more at Clane, Kildare Town and Limerick.
- 46 instructors: Kelly herself (founder, teaches Clane's 9:30 on weekdays and Saturday) and 45 invented names.
- About 1,300 members with invented Irish names, @balance.test addresses and invented phone numbers.
- 26 weeks of classes, bookings (about 75% full) and sales, timetable to the end of February 2027.
  Sales come to roughly EUR 150-180k a month, in line with her business. Every place is paid the way the app
  records it: a pack, intro or membership credit (with its credit-history line), a next-month membership hold,
  or a paid drop-in. Packs are bought when the last one runs out; members are on the plan that fits their visits.
- 10 inbox conversations, 4 discount codes (with uses), 2 offer links, 4 QR codes, refer a friend.
- Running costs in Accounting: rent, rates, power, cleaning and Reformer finance per studio; insurance,
  ads, accountant and music licence for the business; a few one-off bills.

## Where the branding shows

- Booking pages and checkout (colours, logo, fonts), website booking box and events box (same branding).
- Emails: "balance studios" as sender name, her colours and logo in previews. Every real email and text
  from this studio is blocked.
- Phone apps: name "balance", her icon, cream splash with her logo, sage colours.
