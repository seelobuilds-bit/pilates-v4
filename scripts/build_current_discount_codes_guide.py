from pathlib import Path

from PIL import Image
from reportlab.lib.colors import HexColor, Color
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from reportlab.platypus import Paragraph


ROOT = Path("/Users/charlie/Development/pilates-v4")
OUT = ROOT / "output/pdf/CURRENT_Discount_Codes_Guide.pdf"
TMP = ROOT / "tmp/pdfs/current-discount-guide"
VIZ = Path("/Users/charlie/.codex/visualizations/2026/07/27/019fa3fc-f64c-7c80-8c4d-dc45b3d7a4df")
ASSETS = VIZ / "studio-owner-promotion-guide/assets"
QA = VIZ / "discount-codes-qa"

DISPLAY = "InstrumentSerif-Italic"
LIGHT = "Urbanist-Light"
MEDIUM = "Urbanist-Medium"
SEMIBOLD = "Urbanist-SemiBold"

RED = HexColor("#E3120B")
INK = HexColor("#0C0C0C")
MUTED = HexColor("#666666")
CREAM = HexColor("#F0ECE6")
OFF = HexColor("#E8E4DE")
WHITE = HexColor("#FFFFFF")
SOFT_WHITE = HexColor("#F5F5F5")

W, H = A4
MARGIN = 42
CONTENT_W = W - 2 * MARGIN
TOTAL_PAGES = 7


def register_fonts():
    pdfmetrics.registerFont(TTFont(DISPLAY, "/private/tmp/instrument-serif-italic.ttf"))
    pdfmetrics.registerFont(TTFont(LIGHT, "/private/tmp/urbanist-light.ttf"))
    pdfmetrics.registerFont(TTFont(MEDIUM, "/private/tmp/urbanist-medium.ttf"))
    pdfmetrics.registerFont(TTFont(SEMIBOLD, "/private/tmp/urbanist-semibold.ttf"))


def ensure_crop(name, source, box=None):
    TMP.mkdir(parents=True, exist_ok=True)
    dest = TMP / name
    with Image.open(source) as im:
        im = im.convert("RGB")
        if box:
            im = im.crop(box)
        im.save(dest, quality=94)
    return dest


def draw_tracked(c, text, x, y, size=8, color=INK, tracking=1.8, font=SEMIBOLD):
    t = c.beginText(x, y)
    t.setFont(font, size)
    t.setFillColor(color)
    t.setCharSpace(tracking)
    t.textLine(text)
    t.setCharSpace(0)
    c.drawText(t)


def draw_para(c, text, x, y, width, size=10.5, leading=15.5, color=INK, font=LIGHT, max_height=300):
    style = ParagraphStyle(
        name="body", fontName=font, fontSize=size, leading=leading,
        textColor=color, alignment=TA_LEFT, spaceAfter=0,
    )
    p = Paragraph(text, style)
    _, h = p.wrap(width, max_height)
    p.drawOn(c, x, y - h)
    return y - h


def draw_label(c, text, x, y, size=8, color=MUTED, tracking=1.5):
    draw_tracked(c, text.upper(), x, y, size=size, color=color, tracking=tracking, font=SEMIBOLD)


def draw_header(c, section, page_no, dark=False):
    fg = CREAM if dark else INK
    muted = SOFT_WHITE if dark else MUTED
    c.setFont(DISPLAY, 19)
    c.setFillColor(fg)
    c.drawString(MARGIN, H - 41, "CURRENT")
    draw_tracked(c, section.upper(), MARGIN + 105, H - 37, size=7.2, color=muted, tracking=1.45)
    c.setStrokeColor(RED)
    c.setLineWidth(1.6)
    c.line(MARGIN, H - 54, MARGIN + 28, H - 54)
    c.setStrokeColor(OFF if not dark else Color(1, 1, 1, alpha=0.18))
    c.setLineWidth(0.6)
    c.line(MARGIN + 36, H - 54, W - MARGIN, H - 54)
    draw_tracked(c, f"{page_no:02d}", W - MARGIN - 18, H - 37, size=7.2, color=muted, tracking=1.2)


def draw_footer(c, page_no, dark=False):
    fg = SOFT_WHITE if dark else MUTED
    c.setStrokeColor(Color(1, 1, 1, alpha=0.18) if dark else OFF)
    c.setLineWidth(0.6)
    c.line(MARGIN, 38, W - MARGIN, 38)
    c.setFont(MEDIUM, 7.2)
    c.setFillColor(fg)
    c.drawString(MARGIN, 25, "CURRENT - DISCOUNT CODES GUIDE")
    c.drawRightString(W - MARGIN, 25, f"PAGE {page_no} OF {TOTAL_PAGES}")


def draw_step_title(c, number, eyebrow, title, intro, y=747):
    c.setFont(SEMIBOLD, 40)
    c.setFillColor(RED)
    c.drawString(MARGIN, y - 3, f"{number:02d}")
    draw_label(c, eyebrow, MARGIN + 75, y + 15, size=7.3, color=RED, tracking=1.7)
    c.setFont(DISPLAY, 30)
    c.setFillColor(INK)
    c.drawString(MARGIN + 75, y - 16, title)
    next_y = draw_para(c, intro, MARGIN + 75, y - 31, CONTENT_W - 75, size=10, leading=14.5, color=MUTED)
    return next_y - 14


def image_box(c, path, x, y_top, width, height=None, border=OFF, bg=WHITE, pad=6):
    with Image.open(path) as im:
        iw, ih = im.size
    if height is None:
        height = (width - 2 * pad) * ih / iw + 2 * pad
    c.setFillColor(bg)
    c.setStrokeColor(border)
    c.setLineWidth(0.7)
    c.rect(x, y_top - height, width, height, stroke=1, fill=1)
    avail_w = width - 2 * pad
    avail_h = height - 2 * pad
    scale = min(avail_w / iw, avail_h / ih)
    dw, dh = iw * scale, ih * scale
    dx = x + pad + (avail_w - dw) / 2
    dy = y_top - height + pad + (avail_h - dh) / 2
    c.drawImage(ImageReader(str(path)), dx, dy, dw, dh, preserveAspectRatio=True, mask="auto")
    return (dx, dy, dw, dh), y_top - height


def marker(c, x, y, number, radius=9):
    c.setFillColor(RED)
    c.circle(x, y, radius, stroke=0, fill=1)
    c.setFillColor(WHITE)
    c.setFont(SEMIBOLD, 8)
    c.drawCentredString(x, y - 2.8, str(number))


def callout(c, title, body, x, y_top, width, fill=SOFT_WHITE, accent=RED, title_color=INK, body_color=MUTED):
    body_style = ParagraphStyle(name="callout", fontName=LIGHT, fontSize=8.8, leading=12.6, textColor=body_color)
    p = Paragraph(body, body_style)
    _, body_h = p.wrap(width - 34, 160)
    height = max(54, body_h + 34)
    c.setFillColor(fill)
    c.setStrokeColor(OFF)
    c.setLineWidth(0.5)
    c.rect(x, y_top - height, width, height, stroke=1, fill=1)
    c.setFillColor(accent)
    c.rect(x, y_top - height, 4, height, stroke=0, fill=1)
    c.setFont(SEMIBOLD, 8.5)
    c.setFillColor(title_color)
    c.drawString(x + 16, y_top - 18, title.upper())
    p.drawOn(c, x + 16, y_top - 29 - body_h)
    return y_top - height


def numbered_legend(c, items, x, y_top, width, columns=2, row_h=38):
    col_gap = 20
    col_w = (width - (columns - 1) * col_gap) / columns
    rows = (len(items) + columns - 1) // columns
    for i, item in enumerate(items):
        col = i // rows
        row = i % rows
        xx = x + col * (col_w + col_gap)
        yy = y_top - row * row_h
        marker(c, xx + 8, yy - 8, i + 1, radius=8)
        c.setFont(MEDIUM, 8.6)
        c.setFillColor(INK)
        c.drawString(xx + 23, yy - 5, item[0])
        draw_para(c, item[1], xx + 23, yy - 11, col_w - 23, size=7.7, leading=10.5, color=MUTED, max_height=30)
    return y_top - rows * row_h


def draw_flow(c, steps, x, y, width, dark=False):
    fg = CREAM if dark else INK
    muted = SOFT_WHITE if dark else MUTED
    gap = 13
    box_w = (width - gap * (len(steps) - 1)) / len(steps)
    for i, (num, title, body) in enumerate(steps):
        xx = x + i * (box_w + gap)
        c.setFillColor(Color(1, 1, 1, alpha=0.06) if dark else SOFT_WHITE)
        c.setStrokeColor(Color(1, 1, 1, alpha=0.16) if dark else OFF)
        c.rect(xx, y, box_w, 88, stroke=1, fill=1)
        c.setFillColor(RED)
        c.rect(xx, y + 84, box_w, 4, stroke=0, fill=1)
        c.setFont(SEMIBOLD, 8)
        c.setFillColor(RED)
        c.drawString(xx + 12, y + 66, num)
        c.setFont(MEDIUM, 9)
        c.setFillColor(fg)
        c.drawString(xx + 12, y + 49, title)
        draw_para(c, body, xx + 12, y + 40, box_w - 24, size=7.4, leading=10.3, color=muted, max_height=34)


def new_page(c, page_no, section, dark=False):
    c.setFillColor(INK if dark else CREAM)
    c.rect(0, 0, W, H, stroke=0, fill=1)
    draw_header(c, section, page_no, dark=dark)
    draw_footer(c, page_no, dark=dark)


# ---------------------------------------------------------------- page 1: cover
def page_1(c, email_preview):
    c.setFillColor(CREAM)
    c.rect(0, 0, W, H, stroke=0, fill=1)
    draw_tracked(c, "STUDIO OWNER GUIDE - JULY 2026", MARGIN, H - 54, size=7.4, color=INK, tracking=1.65)
    c.setFillColor(RED)
    c.rect(MARGIN, H - 69, 30, 2.4, stroke=0, fill=1)
    c.setFont(DISPLAY, 64)
    c.setFillColor(INK)
    c.drawString(MARGIN, H - 160, "CURRENT")
    draw_label(c, "Discount codes + email campaigns", MARGIN, H - 208, size=7.4, color=RED, tracking=1.8)
    c.setFont(DISPLAY, 36)
    c.setFillColor(INK)
    c.drawString(MARGIN, H - 250, "Run an offer.")
    c.setFillColor(RED)
    c.drawString(MARGIN, H - 290, "Fill your classes.")
    draw_para(
        c,
        "Create a discount code, attach it to an email campaign, "
        "and give every client one button that opens booking with the "
        "saving already applied. No copying, no typing, no support emails.",
        MARGIN, H - 318, 265, size=11.5, leading=17.5, color=MUTED,
    )
    draw_para(
        c,
        "This guide takes about five minutes<br/>and covers the whole journey.",
        MARGIN, H - 435, 265, size=10, leading=15, color=INK, font=MEDIUM,
    )
    image_box(c, email_preview, W - MARGIN - 205, H - 205, 205, 288, border=OFF, bg=WHITE, pad=5)
    draw_label(c, "The email your clients receive", W - MARGIN - 205, H - 505, size=6.8, color=MUTED, tracking=1.4)
    c.setFillColor(INK)
    c.rect(0, 0, W, 222, stroke=0, fill=1)
    draw_label(c, "The whole journey", MARGIN, 188, size=7.4, color=RED, tracking=1.8)
    draw_flow(
        c,
        [
            ("01", "CREATE", "Set the saving,<br/>dates and limits."),
            ("02", "SEND", "Attach it to an<br/>email campaign."),
            ("03", "BOOK", "Clients see the saving<br/>before they pay."),
        ],
        MARGIN, 71, CONTENT_W, dark=True,
    )
    c.setFont(MEDIUM, 7.2)
    c.setFillColor(SOFT_WHITE)
    c.drawString(MARGIN, 38, "THE BOOKING PLATFORM FOR BOUTIQUE STUDIOS")
    c.drawRightString(W - MARGIN, 38, "THECURRENT.APP")
    c.showPage()


# ------------------------------------------------------- page 2: create the code
def page_2(c, form):
    new_page(c, 2, "STEP 1 - CREATE THE CODE")
    y = draw_step_title(
        c, 1, "Two minutes, one form", "Create the discount code",
        "Open Marketing &gt; Promotions &amp; Discount Codes and complete the form. "
        "Only the name, code and discount are required - everything else is optional control.",
    )
    (dx, dy, dw, dh), y2 = image_box(c, form, MARGIN, y, CONTENT_W, 420, pad=5)
    for px, py, n in [
        (0.73, 0.883, 1),   # right of code value
        (0.273, 0.669, 2),  # discount type dropdown
        (0.754, 0.562, 3),  # left of per-client field
        (0.281, 0.455, 4),  # starts field
        (0.318, 0.294, 5),  # between eligibility columns
        (0.919, 0.125, 6),  # left of new-clients toggle
    ]:
        marker(c, dx + dw * px, dy + dh * py, n)
    y3 = numbered_legend(
        c,
        [
            ("CODE", "Short and memorable, e.g. SUMMER25."),
            ("DISCOUNT", "Percentage off, or a fixed amount."),
            ("LIMITS", "Total uses overall, and per client."),
            ("DATES", "Optional. Empty runs until you pause it."),
            ("ELIGIBILITY", "Purchases, locations, classes. Empty = all."),
            ("NEW CLIENTS ONLY", "Restrict the offer to first-time bookers."),
        ],
        MARGIN, y2 - 20, CONTENT_W, columns=2, row_h=38,
    )
    callout(
        c, "Good to know",
        "Codes are case-insensitive and never stack - one code per checkout. "
        "Screenshots show staging test data; your studio's real names and codes appear here.",
        MARGIN, y3 - 8, CONTENT_W, fill=WHITE,
    )
    c.showPage()


# ------------------------------------------------------ page 3: manage and share
def page_3(c, manage_code):
    new_page(c, 3, "STEP 2 - MANAGE AND SHARE")
    y = draw_step_title(
        c, 2, "Your codes at a glance", "Manage the live offer",
        "Every code appears under Existing codes with its status and redemption count.<br/>"
        "Pause a code at any time - history is kept, nothing is deleted.",
    )
    (dx, dy, dw, dh), y2 = image_box(c, manage_code, MARGIN, y, CONTENT_W, pad=6)
    marker(c, dx + dw * 0.715, dy + dh * 0.583, 1)
    marker(c, dx + dw * 0.935, dy + dh * 0.583, 2)
    marker(c, dx + dw * 0.315, dy + dh * 0.494, 3)
    y3 = numbered_legend(
        c,
        [
            ("COPY BOOKING LINK", "A ready-made link with the code attached - paste it anywhere."),
            ("ACTIVE / PAUSED", "Only active codes can be redeemed or used in campaigns."),
            ("REDEEMED COUNT", "Watch completed redemptions after launch."),
        ],
        MARGIN, y2 - 20, CONTENT_W, columns=1, row_h=36,
    )
    y4 = y3 - 24
    draw_label(c, "Two ways to share it", MARGIN, y4, size=7.4, color=RED, tracking=1.75)
    gap = 16
    col_w = (CONTENT_W - gap) / 2
    cy1 = callout(
        c, "01 - Email campaign (recommended)",
        "Attach the code to a CURRENT campaign. The email carries a personal booking "
        "button for every client - covered on the next two pages.",
        MARGIN, y4 - 12, col_w, fill=WHITE,
    )
    callout(
        c, "02 - Copy the booking link",
        "Paste the copied link into Instagram bio, WhatsApp, or anywhere else. "
        "Anyone who opens it books with the discount already applied.",
        MARGIN + col_w + gap, y4 - 12, col_w, fill=WHITE,
    )
    c.setFillColor(INK)
    panel_top = cy1 - 22
    c.rect(MARGIN, panel_top - 96, CONTENT_W, 96, stroke=0, fill=1)
    draw_label(c, "When the offer ends", MARGIN + 18, panel_top - 24, size=7.2, color=RED, tracking=1.7)
    draw_para(
        c,
        "Flip the switch to Paused. The code stops working instantly, campaigns can no "
        "longer select it, and every past redemption stays on record for reporting.",
        MARGIN + 18, panel_top - 36, CONTENT_W - 36, size=9.5, leading=14, color=CREAM,
    )
    c.showPage()


# -------------------------------------------------- page 4: attach to a campaign
def page_4(c, campaign_select):
    new_page(c, 4, "STEP 3 - SEND IT IN A CAMPAIGN")
    y = draw_step_title(
        c, 3, "Attach the offer", "Add it to an email campaign",
        "Open Marketing &gt; Campaigns &gt; Create Campaign. Complete Basics and Audience "
        "as usual, then pick the code in the Campaign promotion box on the Content step.",
    )
    (dx, dy, dw, dh), y2 = image_box(c, campaign_select, MARGIN, y, CONTENT_W, pad=5)
    marker(c, dx + dw * 0.61, dy + dh * 0.61, 1)
    marker(c, dx + dw * 0.105, dy + dh * 0.09, 2)
    y3 = numbered_legend(
        c,
        [
            ("SELECT THE PROMOTION", "Choosing a code unlocks two dynamic fields for your message."),
            ("WRITE THE MESSAGE", "State the saving plainly and use the fields below - they fill in automatically."),
        ],
        MARGIN, y2 - 20, CONTENT_W, columns=1, row_h=36,
    )
    panel_top = y3 - 14
    c.setFillColor(INK)
    c.rect(MARGIN, panel_top - 128, CONTENT_W, 128, stroke=0, fill=1)
    draw_label(c, "Dynamic fields unlocked", MARGIN + 18, panel_top - 24, size=7.2, color=RED, tracking=1.7)
    c.setFont(MEDIUM, 12.5)
    c.setFillColor(CREAM)
    c.drawString(MARGIN + 18, panel_top - 52, "{promoCode}")
    c.setFont(LIGHT, 9)
    c.setFillColor(SOFT_WHITE)
    c.drawString(MARGIN + 200, panel_top - 52, "becomes the code, e.g. SUMMER25")
    c.setFont(MEDIUM, 12.5)
    c.setFillColor(CREAM)
    c.drawString(MARGIN + 18, panel_top - 78, "{promoBookingLink}")
    c.setFont(LIGHT, 9)
    c.setFillColor(SOFT_WHITE)
    c.drawString(MARGIN + 200, panel_top - 78, "becomes your booking page with the code pre-applied")
    draw_para(
        c,
        "Type them anywhere in the subject or body, curly brackets included. The editor "
        "preview shows sample values such as WELCOME20 - the real code is inserted when the campaign sends.",
        MARGIN + 18, panel_top - 92, CONTENT_W - 36, size=8.4, leading=12, color=SOFT_WHITE,
    )
    c.showPage()


# -------------------------------------------- page 5: button + the email received
def page_5(c, button_settings, email_preview):
    new_page(c, 5, "STEP 4 - THE BOOKING BUTTON")
    y = draw_step_title(
        c, 4, "One button, zero typing", "Make the button do the work",
        "Add a Button block to the email. Set its URL to {promoBookingLink} - clicking it "
        "opens your booking page with the discount already attached to that client.",
    )
    left_w = 230
    right_w = CONTENT_W - left_w - 16
    (ldx, ldy, ldw, ldh), lb = image_box(c, button_settings, MARGIN, y, left_w, pad=6)
    draw_label(c, "Button block settings", MARGIN, lb - 14, size=6.8, color=MUTED, tracking=1.4)
    marker(c, ldx + ldw * 0.71, ldy + ldh * 0.68, 1)
    (rdx, rdy, rdw, rdh), rb = image_box(c, email_preview, MARGIN + left_w + 16, y, right_w, lb and (y - lb), pad=6)
    draw_label(c, "Live preview in your studio branding", MARGIN + left_w + 16, rb - 14, size=6.8, color=MUTED, tracking=1.4)
    marker(c, rdx + rdw * 0.85, rdy + rdh * 0.44, 2)
    y2 = min(lb, rb) - 34
    y3 = numbered_legend(
        c,
        [
            ("BUTTON URL", "Enter {promoBookingLink} exactly, curly brackets included. A label like Book with 25% off works well."),
            ("CHECK THE PREVIEW", "The preview uses your studio colours and fonts, with sample values in place of the real code."),
        ],
        MARGIN, y2, CONTENT_W, columns=1, row_h=38,
    )
    callout(
        c, "Always test send first",
        "On the Schedule step, send a test to your own inbox. Open it, click the button, and "
        "confirm the booking page shows the discount before you send to clients.",
        MARGIN, y3 - 10, CONTENT_W, fill=WHITE,
    )
    c.showPage()


# ----------------------------------------------- page 6: what the client sees
def page_6(c, cash_discount, limit_message):
    new_page(c, 6, "STEP 5 - WHAT THE CLIENT SEES")
    y = draw_step_title(
        c, 5, "Transparent checkout", "The saving arrives with them",
        "The button opens booking with the code applied. The order summary shows the code, "
        "the amount off, and the final price - the client never types anything.",
    )
    shot_w = 280
    (dx, dy, dw, dh), y2 = image_box(c, cash_discount, MARGIN, y, shot_w, pad=5)
    marker(c, dx + dw * 0.70, dy + dh * 0.19, 1)
    marker(c, dx + dw * 0.72, dy + dh * 0.095, 2)
    cx = MARGIN + shot_w + 18
    cw = CONTENT_W - shot_w - 18
    cy = callout(c, "1 - The code is visible", "The order summary names the code and shows the exact amount off.", cx, y, cw, fill=WHITE)
    cy = callout(c, "2 - The price is honest", "Original price, saving and final total all stay on screen through payment.", cx, cy - 10, cw, fill=WHITE)
    cy = callout(c, "Checked at booking", "CURRENT re-verifies dates, eligibility, and limits at checkout - an expired or exhausted code politely declines.", cx, cy - 10, cw, fill=WHITE)
    cy = callout(c, "Credits never stack", "If the client pays with class credits, the class costs £0.00 and the discount simply does not apply. One benefit at a time.", cx, cy - 10, cw, fill=SOFT_WHITE)
    y3 = min(y2, cy) - 24
    draw_label(c, "Clear messages when a code cannot apply", MARGIN, y3, size=7.4, color=RED, tracking=1.75)
    (ldx, ldy, ldw, ldh), y4 = image_box(c, limit_message, MARGIN, y3 - 12, CONTENT_W, pad=8)
    marker(c, ldx + ldw * 0.455, ldy + ldh * 0.30, 3)
    draw_para(
        c,
        "Clients are told exactly why: already used, expired, not started, below minimum spend, "
        "wrong location or class, or the offer is fully redeemed.",
        MARGIN, y4 - 12, CONTENT_W, size=9.2, leading=13.5, color=MUTED,
    )
    c.showPage()


# ----------------------------------------------------------- page 7: final check
def checkbox(c, x, y, label, detail, width=250):
    c.setStrokeColor(MUTED)
    c.setLineWidth(1)
    c.rect(x, y - 10, 10, 10, stroke=1, fill=0)
    c.setFont(MEDIUM, 8.8)
    c.setFillColor(INK)
    c.drawString(x + 18, y - 2, label)
    draw_para(c, detail, x + 18, y - 9, width - 18, size=7.6, leading=10.6, color=MUTED, max_height=30)


def page_7(c):
    new_page(c, 7, "BEFORE YOU PRESS SEND")
    c.setFont(DISPLAY, 36)
    c.setFillColor(INK)
    c.drawString(MARGIN, 738, "Before you press send.")
    draw_para(c, "A two-minute check that protects the offer, the client experience and your revenue.", MARGIN, 714, CONTENT_W, size=10.5, leading=15, color=MUTED)
    draw_label(c, "Launch checklist", MARGIN, 668, size=7.4, color=RED, tracking=1.75)
    checks = [
        ("OFFER", "Saving amount and code spelling are correct."),
        ("DATES + LIMITS", "Dates cover the campaign; total and per-client uses are set."),
        ("ELIGIBILITY", "Purchases, locations and client rules match the offer."),
        ("BUTTON", "Button URL is {promoBookingLink}, brackets included."),
        ("TEST SEND", "The test email's button reaches a discounted booking page."),
        ("AUDIENCE", "The campaign targets the segment you intend."),
        ("AFTER LAUNCH", "Watch the redeemed count; pause the code when the offer ends."),
    ]
    for i, (label, detail) in enumerate(checks):
        checkbox(c, MARGIN, 640 - i * 50, label, detail, width=268)
    x2 = 330
    c.setFillColor(INK)
    c.rect(x2, 288, W - MARGIN - x2, 380, stroke=0, fill=1)
    draw_label(c, "Worth knowing", x2 + 20, 640, size=7.2, color=RED, tracking=1.65)
    draw_para(c, "Three quick answers,<br/>before you need them.", x2 + 20, 612, W - MARGIN - x2 - 40, size=18, leading=21, color=CREAM, font=DISPLAY, max_height=60)
    faqs = [
        ("REFUNDS", "If a discounted booking is cancelled, the refund is the discounted amount the client actually paid."),
        ("REPORTING", "Each code shows its redeemed count under Existing codes, recorded per client."),
        ("STACKING", "Codes never stack with each other or with class credits - one benefit per checkout."),
    ]
    sy = 528
    for title, body in faqs:
        c.setFillColor(RED)
        c.rect(x2 + 20, sy + 2, 14, 2, stroke=0, fill=1)
        c.setFont(MEDIUM, 8.8)
        c.setFillColor(CREAM)
        c.drawString(x2 + 42, sy, title)
        draw_para(c, body, x2 + 42, sy - 8, W - MARGIN - x2 - 58, size=7.6, leading=10.8, color=SOFT_WHITE, max_height=50)
        sy -= 72
    c.setFillColor(RED)
    c.rect(x2 + 20, 310, W - MARGIN - x2 - 40, 44, stroke=0, fill=1)
    c.setFont(SEMIBOLD, 8)
    c.setFillColor(WHITE)
    c.drawCentredString((x2 + W - MARGIN) / 2, 328, "TEST  >  CLICK  >  SEND")
    callout(
        c, "Need a hand?",
        "Reply to any CURRENT email or write to your studio success contact - we are happy to review your first campaign with you.",
        MARGIN, 240, CONTENT_W, fill=WHITE,
    )
    c.setFont(DISPLAY, 27)
    c.setFillColor(RED)
    c.drawString(MARGIN, 130, "Ready when you are.")
    c.showPage()


def build():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    register_fonts()

    form_crop = ensure_crop("form-crop.jpg", ASSETS / "promotion-form.png", (20, 0, 972, 822))
    manage_crop = ensure_crop("manage-crop.jpg", ASSETS / "manage-code.png", (0, 12, 1020, 336))

    c = canvas.Canvas(str(OUT), pagesize=A4, pageCompression=1)
    c.setTitle("CURRENT Discount Codes Guide")
    c.setAuthor("CURRENT")
    c.setSubject("How discount codes work in CURRENT and how to send them in an email campaign")
    c.setKeywords("CURRENT, discount codes, promotions, email campaigns, booking")

    page_1(c, ASSETS / "email-preview.png")
    page_2(c, form_crop)
    page_3(c, manage_crop)
    page_4(c, ASSETS / "campaign-select.png")
    page_5(c, ASSETS / "button-settings.png", ASSETS / "email-preview.png")
    page_6(c, ASSETS / "cash-discount.png", ASSETS / "limit-message.png")
    page_7(c)
    c.save()
    print(OUT)


if __name__ == "__main__":
    build()
