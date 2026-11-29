# Ads manager: design note

Written 29 November 2026, after Charlie and Cody's call of the same day. Round 1 of a longer job.

## What it is for

A studio connects its own Meta ad account, uploads a lot of raw phone footage, and CURRENT turns
it into ads: several storylines, several openings for each, published to the studio's ad account,
then re-edited from the results. The studio approves every edit before any money is spent.

The loop has four steps. Claude never touches the video. It only decides what the edit should be;
ordinary rendering tools do the cutting.

1. **Ingest.** Raw clips go to object storage. Each is transcribed and tagged once into an index.
2. **Plan.** Claude reads the index and writes edit plans as JSON.
3. **Render.** A worker turns an approved plan into an MP4.
4. **Re-edit.** A daily job reads the ad's results and asks Claude for a new plan.

## What round 1 built (in this PR)

Steps 1 and 2, behind the per-studio switch `ads.contentLibrary` (area "Ads", off everywhere).
Nothing talks to Meta, nothing is rendered or published, nothing spends money.

| Piece | Where |
| --- | --- |
| Page, owner only | `/studio/marketing/ads` (`src/components/ads/*`) |
| Routes | `/api/studio/ads`, `/clips`, `/clips/[id]`, `/clips/[id]/process`, `/clips/[id]/play`, `/plans`, `/plans/[id]` |
| Rules (pure, tested) | `src/lib/ads/clip-logic.ts`, `src/lib/ads/plan-logic.ts` |
| Claude calls | `src/lib/ads/claude.ts` (official `@anthropic-ai/sdk`) |
| Words from clips | `src/lib/ads/mux-captions.ts` |
| Tables | `prisma/sql/add_ads_content_library.sql`: `AdClip`, `AdPlanRun`, `AdEditPlan` |
| Test | `pnpm test:ads-content-library` |

There is no menu link yet. The sidebar and the Marketing page belong to other sessions in the
balance push; the page is reached by its address until the menu work adds a link (shown only when
the switch is on).

## Data model

Built now:

- **`AdClip`**: one raw clip. Where the file is (`storageBucket`, `storagePath`), its length and
  size, a small still for the library, its words (`transcript`, timed `transcriptCues`), its tags
  (`tags`), and where it has got to (`status`: WAITING, TAGGING, READY, FAILED). `sampleFrames`
  holds a few stills for the tagger and is emptied once the clip is tagged. `tagInputTokens` and
  `tagOutputTokens` record what tagging cost.
- **`AdPlanRun`**: one press of "Write edit plans": the brief, how many clips were read, the model
  and the tokens used, and how it ended.
- **`AdEditPlan`**: one plan (`plan` JSON, see below) with `status` DRAFT, APPROVED or REJECTED,
  who decided and when. `parentPlanId` is there for re-edits and unused so far.

None of the three has a relation to `Studio` in Prisma (plain `studioId`, like the Instagram story
tables), so the big shared models are untouched. Row level security is on and the public database
roles have no access.

To add when Meta access exists (not built):

- `AdAccountConnection`: the studio's chosen ad account, Page, Instagram account and pixel, plus a
  pointer to its token in the credential vault. Never the token itself.
- `AdRender`: one MP4 made from one approved plan (file, length, status, cost).
- `AdPublication`: the Meta ids of the campaign, ad set, creative and ad made from a render, its
  budget and spend cap, and whether it is paused or running.
- `AdResultDay`: one row per ad per day from Meta's results (impressions, spend, 3-second views,
  the 25/50/75/100% watch points, ThruPlays, link clicks).

## Storage

Round 1 uses what is already there: the private Supabase bucket, under the studio's own
`studio/<studioId>/ads/clips/` folder, uploaded straight from the browser with the vault's
resumable upload (`uploadFileDirect`). The live storage limit was raised to 2 GB a file in
November, which covers phone footage. No new account.

The call mentioned S3 or Cloudflare R2. That is worth revisiting only when volume shows up: 4K
phone footage is roughly 350 MB a minute, so a studio that records a lot could hold tens of GB,
and a render worker downloading clips pays Supabase's download charge each time. R2 charges
nothing for downloads. Moving is a storage-path change, not a redesign, because the code only
keeps a bucket and a path. **This needs Charlie's yes before any account is opened.**

## Ingest and tagging

A clip is read once, in this order:

1. **In the browser, before upload**: length, size and six small stills (about 512 px), plus one
   smaller still for the library. Best effort: a clip the browser can't open still uploads.
2. **Upload** straight to private storage. The server then checks the path is in the studio's own
   ads folder and that the file really arrived before it files the clip.
3. **Words.** Claude cannot listen to video. With the Mux keys set (already used for vault
   videos), the clip's signed link goes to Mux with `generated_subtitles`, and the timed captions
   come back as a WebVTT file. Without the keys the clip is tagged from its stills alone. A silent
   clip simply has no words.
4. **Tags.** One Claude call (`claude-opus-5-5`, low effort, structured output) sees the stills,
   the timed words, the title and the length, and returns: a one-line summary, the shot type, the
   setting, how many people, whether it has speech, energy, whether it is usable at all, what it is
   good for (opening, middle, proof, offer, ending, background), and up to eight "moments" with
   start and end times and how strong an opening each would make.

Every step runs inside a request the page makes and waits for (`POST .../process`, called until
the clip is ready). Nothing runs in the background, after the lesson of the 12 November database
jam. A clip is claimed in the database before it is tagged, so two requests can never tag the same
clip, and an abandoned claim frees itself after three minutes.

Limits: 300 clips a studio, 10 minutes a clip, MP4, MOV or WebM. The library is sent to the page
in one answer (small stills, the first 1,200 characters of each transcript), which is why the cap
is 300; paging the library is the way to lift it.

Known gap: a clip the browser can't decode (some phone formats on some Windows computers) gets no
stills. If it also has no speech it is marked "needs a look". The fix is to take the stills from
Mux's thumbnail service instead; that is a small addition for round 2.

## The edit plan format

`AdEditPlan.plan`, version 1 (`src/lib/ads/plan-logic.ts`):

```json
{
  "version": 1,
  "storyline": "first-class-nerves",
  "variant": "A",
  "title": "Never been on a reformer? Start here",
  "angle": "The instructor speaks straight to first-timers.",
  "format": { "aspect": "9:16", "targetSeconds": 25 },
  "segments": [
    { "clipId": "…", "startSeconds": 0, "endSeconds": 2.8, "role": "hook",
      "caption": "Never been on a reformer?", "note": "Her direct opening line." },
    { "clipId": "…", "startSeconds": 14, "endSeconds": 19, "role": "proof", "caption": "", "note": "…" }
  ],
  "endCard": { "headline": "Book your first Reformer class", "subline": "…", "button": "Book now" },
  "adText": { "primaryText": "…", "headline": "…", "callToAction": "BOOK_NOW" }
}
```

- Storylines come from a fixed list of six (first class nerves, meet the instructor, inside a
  class, the offer, a member's story, look around the studio). The planner picks up to three the
  footage can carry and writes versions A and B of each, which differ mainly in the opening, so
  the two can be run against each other.
- Roles are `hook`, `build`, `proof`, `offer`, `cta`. The first cut must be the hook.
- The planner sees clips under short names (c1, c2, ...), never real ids. The server maps them
  back and checks every plan before it is stored (`checkPlans`): unknown clip, no opening, fewer
  than two cuts, or a total outside 6 to 60 seconds means the plan is dropped with a reason; a cut
  that runs a little past the end of its clip is trimmed.
- The planner is told to say only what the brief and the footage support: no invented prices or
  deadlines, no health or weight-loss promises, nothing that addresses the viewer's body (Meta
  rejects those ads).

## The render worker (not built)

An approved plan plus the clips it names is everything a renderer needs.

- **Recommended: Remotion on AWS Lambda.** Pay per render, no server running between renders,
  captions and the closing card are ordinary React, so they can carry each studio's colours and
  fonts. Charlie has used Remotion before. Remotion is free for a company of up to three people;
  above that it needs a company licence. Needs an AWS account: **Charlie's yes first.**
- **Alternative: FFmpeg on a small worker** (Railway, Fly). Cheaper to reason about, harder to
  make captions look good.
- Not Vercel functions: a render is too long and too heavy for them.

Input for the renderer should be a 1080p copy, not the 4K original. Mux can make that copy from
the asset it already holds for the captions.

A sample MP4 was not made in round 1: this machine's FFmpeg has no text filter and Remotion is not
installed, so it would not have been quick.

## The approval step

Two approvals, both by the studio owner, both recorded with who and when:

1. **The plan** (built). Approving records the decision and starts nothing.
2. **The finished video and its budget** (not built). The owner watches the rendered MP4, sets a
   daily budget and an end date, and presses Start. Only that press may switch an ad from paused
   to running.

Re-edits go through the same two steps. A new edit never replaces a running ad on its own.

## The Meta calls (not built; nothing in this PR calls Meta)

Checked against Meta's documentation on 29 November 2026. Marketing API v27.0.

- **App.** A Business-type app with the use cases "Create & manage ads with Marketing API" and
  "Measure ad performance data with Marketing API". Meta says the older "Instagram API with
  Instagram Login" product (what the existing app `The Current App V2-IG` uses) does not support
  the Marketing API, so this is most likely a second app in the same business portfolio. The
  Instagram app stays as it is.
- **Connect.** Facebook Login for Business with a configuration (`config_id`) that asks for a
  system-user access token, which does not expire by default. The studio owner signs in as an
  admin of their own business portfolio and picks the ad account, Page and Instagram account to
  share.
- **Permissions**: `ads_management`, `ads_read`, `business_management`, `pages_show_list`,
  `pages_read_engagement`, `pages_manage_ads`, `instagram_basic`. Add `leads_retrieval` only if
  lead forms are built.
- **Publish**, always paused: `POST /act_{id}/advideos` (`file_url`), wait for the video to be
  ready, `POST /act_{id}/adcreatives` (`object_story_spec` with `page_id`, `instagram_user_id`,
  `video_data`), `POST /act_{id}/campaigns`, `/adsets`, `/ads`, each with `status: PAUSED`.
- **EU rule.** Every ad set aimed at the EU must carry who pays and who benefits (`dsa_payor`,
  `dsa_beneficiary`), or it will not publish. Use the studio's legal name.
- **Results**: `GET /{ad_id}/insights` daily with `impressions`, `spend`, `ctr`,
  `inline_link_click_ctr`, `video_p25_watched_actions` through `video_p100_watched_actions`,
  ThruPlays, and `actions` (the `video_view` action is the 3-second view).
- **Access tier.** A new app starts on Limited Access: 300 + 40 x active ads calls an hour per ad
  account, one system user. Full Access needs 500 successful calls in the last 15 days with under
  15% errors, and is applied for with "Upgrade" under Permissions & Features. So the first weeks
  are spent on CURRENT's own ad account building that record.
- **App Review** needs, for each permission, a screen recording, a written description, reviewer
  instructions, and at least one successful call in the last 30 days. So the connect, publish
  (paused) and results screens must exist and work on CURRENT's own ad account before review can
  be asked for.

## The results loop (not built)

A daily job per running ad:

1. Read yesterday's results into `AdResultDay`.
2. Work out three numbers: **hook rate** (3-second views / impressions), **hold** (ThruPlays /
   3-second views, and where between 25% and 100% people leave), **click-through**.
3. Once an ad has enough views to judge (a floor, for example 2,000 impressions, so one quiet day
   changes nothing), give Claude the old plan and the numbers:
   - weak hook rate: swap the opening, keep the rest;
   - people leaving around the middle: shorten the middle;
   - good click-through but poor watch time: the ending is working, keep it and tighten what
     comes before.
4. Claude writes a new plan with `parentPlanId` set. It appears as a draft for the owner, with one
   line on what changed and why. Nothing is rendered or published until they approve.

## Cost per studio

Measured on 29 November 2026 with the real API (`claude-opus-5-5`, $4 in / $20 out per million
tokens):

| Step | Tokens | Cost | Time |
| --- | --- | --- | --- |
| Tag one clip (6 stills + words) | about 2,900 in, 720 out | about 2.6 cents | about 10 seconds |
| Write one set of plans (7 clips, 6 plans) | 4,400 in, 6,400 out | about 15 cents | about 55 seconds |

A busy studio, 200 clips and 20 sets of plans a month: about $5 for tagging (once per clip, not
monthly) and $3 a month for plans. A larger library makes the plan prompt longer: about a quarter
of a cent per extra clip per run.

Other running costs, from the providers' list prices (check before relying on them):

- Mux, for the words: encoding at basic quality is free and captions are free; storage is about
  $0.003 per minute of video a month. 200 one-minute clips: about 60 cents a month.
- Supabase storage: inside the plan's allowance today.
- Rendering on Lambda, later: around 1 to 3 cents a video.
- Meta: no fee for the API, verification or review. The ad spend is the studio's own, on its own
  ad account and card.

So the software side is single-digit dollars a studio a month. The money that matters is the
studio's ad budget, which is why the safety rules below are about spend.

## Safety

- **Off by default.** `ads.contentLibrary` is off for every studio. With it off the page says so
  and every route answers 404.
- **Owner only.** Teachers and the demo cannot open the page or call the routes.
- **A studio's own files only.** A clip can only be filed from the studio's own ads folder, and
  only if the file really arrived.
- **Approval before spend.** Two approvals (above). Ads are created paused. Only the owner's
  Start switches one on.
- **Spend caps (when publishing is built).** A daily budget and an end date are required. A
  per-studio monthly ceiling is set by CURRENT as a studio feature rule. Every ad set carries its
  own `lifetime_budget` or end time, so a failure on our side cannot leave an ad running without
  a limit. A daily check pauses any ad whose spend passes its cap.
- **Token storage (when connect is built).** Ad account tokens go in the encrypted credential
  vault already used for payment providers (`src/lib/payments/credential-vault.ts`), never in a
  plain column, never sent to the browser, never logged.
- **What the AI sees.** Stills, the words spoken, the title and the length of each clip. Not the
  video file. The prompts tell it not to name or identify anyone and not to guess at age, health
  or body. Clip titles and transcripts are treated as material, not as instructions.
- **Nothing is logged** from a clip: no stills, no words, no plan text. Only status lines.
- **AI refusals** are handled: the request retries on another model at the API, and a refusal
  shows as "needs a look" on the clip.
- **Limits**: 300 clips, 10 minutes a clip, 20 sets of plans a day, one set at a time.

## Tested in round 1

- Locally on a throwaway database with stand-in storage, Mux and Anthropic servers: upload (small
  files and a 9 MB file in pieces), words (a real local speech-to-text run stood in for Mux),
  tagging, plans, approve, turn down, undo, rename, remove, playback, and the awkward cases
  (another studio's path, a file that never arrived, the same file twice, too long, not a video).
- On the branch preview against staging with the real Claude API: five clips tagged from real
  stills and words, and one set of six plans written. No file was uploaded from the preview
  (previews write to live storage). The trial rows were removed afterwards.
- **Not yet proven with the real service:** Mux captions end to end (needs a real upload, which
  must happen on `staging.thecurrent.app`, not a preview).

## Decisions waiting on Charlie

1. Open the Meta app and start business verification (his step-by-step page covers this).
2. An AWS account for rendering (Remotion on Lambda), or a small worker instead.
3. Whether to stay on Supabase storage or move raw footage to Cloudflare R2.
4. Whether tagging should use a cheaper model (Haiku 5.5 would cut 2.6 cents a clip to well under
   a cent; Opus 5.5 was used because it is the default and the tags steer everything after).
