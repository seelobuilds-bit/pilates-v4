import { DM_Sans, Instrument_Serif } from "next/font/google"
import Link from "next/link"

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "700"],
  style: ["normal", "italic"],
})

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
})

const featureCards = [
  {
    title: "clean embed booking",
    body: "Seamless booking inside your site. No redirects. No third-party feel. Fully branded to you.",
  },
  {
    title: "invoicing on autopilot",
    body: "Teachers pick a date range. Current generates a perfect itemised invoice. You approve. You pay. Done.",
  },
  {
    title: "custom app",
    body: "A fully custom app on the App Store and Google Play. Your name. Your brand. Your clients connected to everything.",
  },
  {
    title: "easy reporting",
    body: "Revenue. Retention. Teacher performance. All in one clean, readable view built for studio owners.",
  },
  {
    title: "email & sms marketing",
    body: "Simple flows. Real engagement. Clients who come back. Or let us manage it completely for you.",
  },
  {
    title: "24/7 support",
    body: "Not \"24/7\" with an asterisk. Actually 24/7. We're always on because your studio never really stops.",
  },
]

const whyCards = [
  {
    title: "booking that feels like you",
    body: "Your booking lives inside your site. Same fonts. Same colours. Same vibe. Because the best technology is invisible.",
  },
  {
    title: "reporting that actually makes sense",
    body: "Clean, visual and built for studio owners — not accountants. See what's working, act on it immediately.",
  },
  {
    title: "your software, your way",
    body: "Want bare essentials? Done. Every metric front and centre? Also done. Current moulds around how you work.",
  },
]

const growthItems = [
  "Structured courses teaching you and your teachers to fill classes and grow a real following",
  "Daily inspiration — trend library and daily hook list so you can plug in and post",
  "Tracking & attribution — know exactly where every sale came from",
  "Teacher commissions — teachers earn on every subscription or product they sell",
]

export default function DeckStylePreviewPage() {
  return (
    <main
      className={`${dmSans.className} bg-[#f3f3f3] text-[#131313]`}
      style={{
        background:
          "linear-gradient(180deg, #f4f4f4 0%, #f1f1f1 38%, #ececec 100%)",
      }}
    >
      <section className="mx-auto flex min-h-screen max-w-[1320px] flex-col px-6 pb-24 pt-12 md:px-10">
        <header className="mx-auto flex w-full max-w-[980px] items-center justify-between rounded-full border border-[#d8d8d8] bg-white/70 px-8 py-4 shadow-[0_16px_32px_rgba(0,0,0,0.08)] backdrop-blur-xl">
          <Link href="/" className="text-[1rem] font-normal text-[#2b2b2b]">
            Sign In
          </Link>
          <div
            className={`${instrumentSerif.className} text-[2.4rem] italic tracking-[-0.04em] text-[#111111]`}
          >
            CURRENT
          </div>
          <Link href="/" className="text-[1rem] font-normal text-[#2b2b2b]">
            Book a Demo
          </Link>
        </header>

        <div className="mx-auto flex flex-1 flex-col items-center justify-center px-4 py-16 text-center md:py-20">
          <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-[#dbd2cb] bg-[#f6f2ee] px-5 py-3 text-[0.78rem] font-medium uppercase tracking-[0.22em] text-[#4c4742]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#eb1c12]" />
            The studio platform built for growth
          </div>
          <h1
            className={`${instrumentSerif.className} max-w-[920px] text-[clamp(4rem,7vw,7rem)] leading-[0.9] tracking-[-0.055em] text-[#0d0d0d]`}
          >
            <span className="block italic font-normal">Stop managing software.</span>
            <span className="mt-1 block font-normal text-[#eb1c12]">
              Start growing your studio.
            </span>
          </h1>
          <p className="mt-8 max-w-[860px] text-[1.55rem] leading-[1.6] text-[#8b8783]">
            Bookings, payments, marketing, and reporting — all handled.
            <span className="font-medium text-[#171717]">
              {" "}
              You focus on teaching. We focus on everything else.
            </span>
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            <button className="inline-flex h-16 min-w-[240px] items-center justify-center rounded-2xl bg-[#eb1c12] px-10 text-[1.08rem] font-medium text-white shadow-[0_10px_24px_rgba(235,28,18,0.2)]">
              Book a Demo →
            </button>
            <button className="inline-flex h-16 min-w-[240px] items-center justify-center rounded-2xl border border-[#ddd6d0] bg-white/85 px-10 text-[1.08rem] font-medium text-[#171717]">
              ▷ See It in Action
            </button>
          </div>
          <div className="mt-12 flex flex-wrap items-center justify-center gap-8 text-[1rem] font-light text-[#9a9590]">
            <span>• Set up in 48 hours</span>
            <span>• Free migration from Mindbody</span>
            <span>• No credit card required</span>
          </div>
        </div>
      </section>

      <section className="px-6 pb-24 md:px-10">
        <div className="mx-auto max-w-[1260px]">
          <div className="text-center">
            <h2
              className={`${instrumentSerif.className} text-[clamp(3.3rem,5vw,5.4rem)] leading-[0.95] tracking-[-0.05em] text-[#121212]`}
            >
              <span className="block italic font-normal">everything you need.</span>
              <span className="block font-normal text-[#eb1c12]">nothing you don't.</span>
            </h2>
            <p className="mx-auto mt-8 max-w-[900px] text-[1.15rem] font-light text-[#8b8783]">
              No bloat. No complexity. Just the tools that actually move the needle for your studio.
            </p>
          </div>

          <div className="mt-16 grid gap-8 md:grid-cols-2 xl:grid-cols-3">
            {featureCards.map((card) => (
              <div
                key={card.title}
                className="rounded-[1.75rem] border border-[#d9d4cf] bg-[#f7f6f3] px-10 py-11 shadow-[0_10px_24px_rgba(0,0,0,0.03)]"
              >
                <div className="mb-8 h-[3px] w-9 bg-[#eb1c12]" />
                <h3
                  className={`${instrumentSerif.className} text-[2rem] italic font-normal tracking-[-0.03em] text-[#151515]`}
                >
                  {card.title}
                </h3>
                <p className="mt-4 max-w-[28ch] text-[1.05rem] font-light leading-9 text-[#7c7772]">
                  {card.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-[#0c0c0d] px-6 py-24 text-white md:px-10">
        <div className="mx-auto max-w-[1260px]">
          <div className="inline-flex items-center gap-3 rounded-full bg-[#141414] px-5 py-3 text-[0.82rem] font-medium uppercase tracking-[0.25em] text-[#b8b3ae]">
            <span className="h-2.5 w-2.5 rounded-full bg-[#eb1c12]" />
            Why Current
          </div>
          <div className="mt-10 max-w-[860px]">
            <h2
              className={`${instrumentSerif.className} text-[clamp(3.6rem,5.5vw,5.8rem)] leading-[0.95] tracking-[-0.05em] text-white`}
            >
              <span className="block italic font-normal">built for studios.</span>
              <span className="block italic font-normal text-[#6f6f73]">not for software companies.</span>
            </h2>
            <p className="mt-8 max-w-[760px] text-[1.2rem] font-light leading-10 text-[#7f8187]">
              We&apos;ve talked to hundreds of studio owners. The problem isn&apos;t finding software — it&apos;s finding software that doesn&apos;t create more work.
            </p>
          </div>
          <div className="mt-16 grid gap-8 xl:grid-cols-3">
            {whyCards.map((card) => (
              <div
                key={card.title}
                className="rounded-[1.6rem] border border-[#1f1f22] bg-[#111114] px-10 py-10 shadow-[0_18px_40px_rgba(0,0,0,0.22)]"
              >
                <div className="mb-8 h-[3px] w-9 bg-[#eb1c12]" />
                <h3
                  className={`${instrumentSerif.className} text-[1.9rem] italic font-normal tracking-[-0.03em] text-white`}
                >
                  {card.title}
                </h3>
                <p className="mt-4 text-[1.05rem] font-light leading-9 text-[#7f8187]">
                  {card.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="px-6 py-24 md:px-10">
        <div className="mx-auto grid max-w-[1260px] gap-14 xl:grid-cols-[1.05fr_0.95fr]">
          <div>
            <div className="inline-flex items-center gap-3 rounded-full bg-[#ebe8e4] px-5 py-3 text-[0.82rem] font-medium uppercase tracking-[0.25em] text-[#67615c]">
              <span className="h-2.5 w-2.5 rounded-full bg-[#eb1c12]" />
              Growth Academy
            </div>
            <h2
              className={`${instrumentSerif.className} mt-10 text-[clamp(3.6rem,5.4vw,5.6rem)] leading-[0.96] tracking-[-0.05em] text-[#131313]`}
            >
              <span className="block italic font-normal">social media.</span>
              <span className="block font-normal text-[#eb1c12]">finally figured out.</span>
            </h2>
            <p className="mt-8 max-w-[640px] text-[1.22rem] font-light leading-10 text-[#7a7570]">
              TikTok and Instagram are the most powerful tools your studio has right now — most studios just don&apos;t know how to use them yet. Current changes that.
            </p>

            <div className="mt-12 space-y-7">
              {growthItems.map((item) => (
                <div key={item} className="flex items-start gap-5">
                  <div className="mt-4 h-[2px] w-7 shrink-0 bg-[#eb1c12]" />
                  <p className="text-[1.12rem] font-light leading-9 text-[#7a7570]">
                    <span className="font-medium text-[#171717]">{item.split(" — ")[0]}</span>
                    {item.includes(" — ") ? ` — ${item.split(" — ")[1]}` : ""}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-[2rem] border border-[#d9d4cf] bg-[#f7f6f3] p-8 shadow-[0_14px_32px_rgba(0,0,0,0.04)]">
            <div className="flex items-center justify-between text-[0.82rem] font-medium uppercase tracking-[0.2em] text-[#8a857f]">
              <span>This month&apos;s growth snapshot</span>
              <span className="h-2.5 w-2.5 rounded-full bg-[#39b866]" />
            </div>
            <div className="mt-8 grid grid-cols-3 gap-6">
              <div>
                <div className={`${instrumentSerif.className} text-[2.4rem] italic text-[#151515]`}>+340</div>
                <div className="mt-1 text-[1rem] font-light text-[#8a857f]">classes filled</div>
              </div>
              <div>
                <div className={`${instrumentSerif.className} text-[2.4rem] italic text-[#151515]`}>186</div>
                <div className="mt-1 text-[1rem] font-light text-[#8a857f]">teacher posts</div>
              </div>
              <div>
                <div className={`${instrumentSerif.className} text-[2.4rem] italic text-[#151515]`}>2.4k</div>
                <div className="mt-1 text-[1rem] font-light text-[#8a857f]">new followers</div>
              </div>
            </div>
            <div className="mt-8 space-y-4">
              {[
                ["The Vault has 3 courses ready to publish", "Start earning → Publish now"],
                ["Thursday 7am is your most profitable slot", "Consider adding another class → View schedule"],
                ["Your store made 12 sales this week", "Top seller this month → See details"],
              ].map(([title, link]) => (
                <div
                  key={title}
                  className="rounded-[1.4rem] border border-[#ddd7d2] bg-white/65 px-7 py-6"
                >
                  <div className="text-[1.22rem] font-medium text-[#171717]">{title}</div>
                  <div className="mt-3 text-[1rem] font-medium text-[#eb1c12]">{link}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
