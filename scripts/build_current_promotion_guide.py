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
OUT = ROOT / "output/pdf/CURRENT_Promotion_Code_Guide.pdf"
TMP = ROOT / "tmp/pdfs/current-promo-guide"
VIZ = Path("/Users/charlie/.codex/visualizations/2026/07/27/019fa3fc-f64c-7c80-8c4d-dc45b3d7a4df")
ASSETS = VIZ / "studio-owner-promotion-guide/assets"
QA = VIZ / "discount-codes-qa"

FONT_DISPLAY_PATH = Path("/private/tmp/instrument-serif-italic.ttf")
FONT_LIGHT_PATH = Path("/private/tmp/urbanist-light.ttf")
FONT_MEDIUM_PATH = Path("/private/tmp/urbanist-medium.ttf")
FONT_SEMIBOLD_PATH = Path("/private/tmp/urbanist-semibold.ttf")

DISPLAY = "InstrumentSerif-Italic"
LIGHT = "Urbanist-Light"
MEDIUM = "Urbanist-Medium"
SEMIBOLD = "Urbanist-SemiBold"

RED = HexColor("#E3120B")
DARK_RED = HexColor("#B10E08")
INK = HexColor("#0C0C0C")
MUTED = HexColor("#666666")
CREAM = HexColor("#F0ECE6")
OFF = HexColor("#E8E4DE")
WHITE = HexColor("#FFFFFF")
SOFT_WHITE = HexColor("#F5F5F5")
MINT = HexColor("#EAFBF2")
MINT_TEXT = HexColor("#256448")

W, H = A4
MARGIN = 42
CONTENT_W = W - 2 * MARGIN
TOTAL_PAGES = 10


def register_fonts():
    pdfmetrics.registerFont(TTFont(DISPLAY, str(FONT_DISPLAY_PATH)))
    pdfmetrics.registerFont(TTFont(LIGHT, str(FONT_LIGHT_PATH)))
    pdfmetrics.registerFont(TTFont(MEDIUM, str(FONT_MEDIUM_PATH)))
    pdfmetrics.registerFont(TTFont(SEMIBOLD, str(FONT_SEMIBOLD_PATH)))
    pdfmetrics.registerFontFamily("Urbanist", normal=LIGHT, bold=SEMIBOLD, italic=LIGHT, boldItalic=SEMIBOLD)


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
    c.drawText(t)


def draw_para(c, text, x, y, width, size=10.5, leading=15.5, color=INK, font=LIGHT, max_height=300):
    style = ParagraphStyle(
        name="body",
        fontName=font,
        fontSize=size,
        leading=leading,
        textColor=color,
        alignment=TA_LEFT,
        spaceAfter=0,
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
    c.drawString(MARGIN, 25, "STUDIO OWNER + CLIENT GUIDE")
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


def marker(c, x, y, number, radius=10):
    c.setFillColor(RED)
    c.circle(x, y, radius, stroke=0, fill=1)
    c.setFillColor(WHITE)
    c.setFont(SEMIBOLD, 8)
    c.drawCentredString(x, y - 2.8, str(number))


def callout(c, title, body, x, y_top, width, fill=SOFT_WHITE, accent=RED, title_color=INK, body_color=MUTED):
    body_style = ParagraphStyle(name="callout", fontName=LIGHT, fontSize=8.8, leading=12.6, textColor=body_color)
    p = Paragraph(body, body_style)
    _, body_h = p.wrap(width - 34, 160)
    height = max(58, body_h + 34)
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


def numbered_legend(c, items, x, y_top, width, columns=2):
    col_gap = 18
    col_w = (width - (columns - 1) * col_gap) / columns
    rows = (len(items) + columns - 1) // columns
    row_h = 40
    for i, item in enumerate(items):
        col = i % columns
        row = i // columns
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


def page_1(c, marketing_hub):
    c.setFillColor(CREAM)
    c.rect(0, 0, W, H, stroke=0, fill=1)
    draw_tracked(c, "STUDIO OWNER PLAYBOOK - JULY 2026", MARGIN, H - 54, size=7.4, color=INK, tracking=1.65)
    c.setFillColor(RED)
    c.rect(MARGIN, H - 69, 30, 2.4, stroke=0, fill=1)
    c.setFont(DISPLAY, 73)
    c.setFillColor(INK)
    c.drawCentredString(W / 2, H - 195, "CURRENT")
    draw_label(c, "A practical guide", MARGIN, H - 269, size=7.4, color=RED, tracking=1.8)
    c.setFont(DISPLAY, 38)
    c.setFillColor(INK)
    c.drawString(MARGIN, H - 315, "Promotion codes")
    c.setFont(DISPLAY, 38)
    c.setFillColor(RED)
    c.drawString(MARGIN, H - 357, "without the friction.")
    draw_para(
        c,
        "Create the offer. Add it to a campaign.<br/>Give clients one booking button.<br/>The promotion travels with them.",
        MARGIN,
        H - 383,
        285,
        size=12,
        leading=18,
        color=MUTED,
    )
    image_box(c, marketing_hub, W - MARGIN - 175, H - 265, 175, 166, border=OFF, bg=WHITE, pad=4)
    c.setFillColor(INK)
    c.rect(0, 0, W, 222, stroke=0, fill=1)
    draw_label(c, "The whole journey", MARGIN, 188, size=7.4, color=RED, tracking=1.8)
    draw_flow(
        c,
        [
            ("01", "CREATE", "Set saving,<br/>dates and limits."),
            ("02", "SHARE", "Send a campaign<br/>or copy the link."),
            ("03", "BOOK", "See the saving<br/>before payment."),
        ],
        MARGIN,
        71,
        CONTENT_W,
        dark=True,
    )
    c.setFont(MEDIUM, 7.2)
    c.setFillColor(SOFT_WHITE)
    c.drawString(MARGIN, 38, "THE BOOKING PLATFORM FOR BOUTIQUE STUDIOS")
    c.drawRightString(W - MARGIN, 38, "THECURRENT.APP")
    c.showPage()


def page_2(c, form_top):
    new_page(c, 2, "PART 1 - STUDIO OWNER SETUP")
    y = draw_step_title(c, 1, "Create the promotion", "Start with the offer", "Open Marketing > Promotions & Discount Codes.<br/>Complete the Create discount code form.")
    (dx, dy, dw, dh), y2 = image_box(c, form_top, MARGIN, y, CONTENT_W, 360, pad=5)
    for px, py, n in [(0.75, 0.82, 1), (0.73, 0.57, 2), (0.84, 0.37, 3), (0.17, 0.09, 4)]:
        marker(c, dx + dw * px, dy + dh * py, n)
    y3 = numbered_legend(
        c,
        [
            ("CLIENT-FACING CODE", "Use something short and recognisable, such as INTRO25."),
            ("DISCOUNT", "Choose percentage off or a fixed cash amount."),
            ("LIMITS", "Set total uses and the maximum uses per client."),
            ("CREATE", "Save the offer, then confirm it appears under Existing codes."),
        ],
        MARGIN,
        y2 - 20,
        CONTENT_W,
        columns=1,
    )
    callout(c, "Example data", "The screenshots use staging test offers.<br/>Replace them with the studio's real name, code and discount.", MARGIN, y3 - 2, CONTENT_W)
    c.showPage()


def page_3(c, form_rules):
    new_page(c, 3, "PART 1 - STUDIO OWNER SETUP")
    y = draw_step_title(c, 2, "Control eligibility", "Choose exactly where it works", "CURRENT checks every selected rule during booking.<br/>Empty location or class-type lists mean the offer works across all of them.")
    (dx, dy, dw, dh), y2 = image_box(c, form_rules, MARGIN, y, CONTENT_W, 310, pad=5)
    for px, py, n in [(0.18, 0.68, 1), (0.52, 0.57, 2), (0.82, 0.57, 3), (0.77, 0.15, 4)]:
        marker(c, dx + dw * px, dy + dh * py, n)
    y3 = numbered_legend(
        c,
        [
            ("PURCHASE TYPES", "Single classes, intro offers, packs and first membership payments can be controlled separately."),
            ("LOCATIONS", "Leave blank for every studio, or select named locations."),
            ("CLASS TYPES", "Leave blank for every class, or narrow the promotion."),
            ("NEW CLIENTS ONLY", "Enable when the offer should only work before the first qualifying booking."),
        ],
        MARGIN,
        y2 - 18,
        CONTENT_W,
        columns=1,
    )
    callout(c, "Recommended first offer", "Use a percentage saving, a clear end date and a sensible limit.<br/>Start broad; add restrictions only when the campaign needs them.", MARGIN, y3 - 5, CONTENT_W, fill=WHITE)
    c.showPage()


def page_4(c, marketing_hub, manage_code):
    new_page(c, 4, "PART 1 - STUDIO OWNER SETUP")
    y = draw_step_title(c, 3, "Activate and share", "Manage the live offer", "Every promotion appears under Existing codes with its status,<br/>redemption count and sharing controls.")
    image_box(c, marketing_hub, MARGIN, y, 214, 150, pad=4)
    c.setFont(MEDIUM, 8.8)
    c.setFillColor(INK)
    c.drawString(MARGIN + 229, y - 26, "1. Open Marketing")
    draw_para(c, "Use Marketing to open<br/>Promotions & Discount Codes.", MARGIN + 229, y - 37, CONTENT_W - 229, size=8.6, leading=12.5, color=MUTED)
    c.setFont(MEDIUM, 8.8)
    c.setFillColor(INK)
    c.drawString(MARGIN + 229, y - 89, "2. Check the Active switch")
    draw_para(c, "Only active offers can appear<br/>in campaigns or be redeemed.", MARGIN + 229, y - 100, CONTENT_W - 229, size=8.6, leading=12.5, color=MUTED)
    y2 = y - 171
    (dx, dy, dw, dh), y3 = image_box(c, manage_code, MARGIN, y2, CONTENT_W, 220, pad=6)
    marker(c, dx + dw * 0.79, dy + dh * 0.67, 1)
    marker(c, dx + dw * 0.94, dy + dh * 0.67, 2)
    marker(c, dx + dw * 0.28, dy + dh * 0.32, 3)
    numbered_legend(
        c,
        [
            ("COPY BOOKING LINK", "The lowest-friction link: the promotion is attached automatically."),
            ("ACTIVE / PAUSED", "Pause without deleting redemption history."),
            ("REDEEMED COUNT", "Monitor completed redemptions after launch."),
        ],
        MARGIN,
        y3 - 18,
        CONTENT_W,
        columns=1,
    )
    c.showPage()


def page_5(c, campaign_select):
    new_page(c, 5, "PART 2 - SEND IT IN A CURRENT CAMPAIGN")
    y = draw_step_title(c, 4, "Attach the promotion", "Connect offer and campaign", "Open Marketing > Campaigns > Create Campaign.<br/>Complete Basics and Audience, then choose the promotion on Content.")
    (dx, dy, dw, dh), y2 = image_box(c, campaign_select, MARGIN, y, CONTENT_W, 300, pad=5)
    marker(c, dx + dw * 0.54, dy + dh * 0.69, 1)
    marker(c, dx + dw * 0.48, dy + dh * 0.28, 2)
    y3 = numbered_legend(
        c,
        [
            ("SELECT ONE PROMOTION", "The chosen offer becomes the source for dynamic code and booking-link variables."),
            ("WRITE THE MESSAGE", "State the saving clearly and mention only the restrictions the client needs to know."),
        ],
        MARGIN,
        y2 - 18,
        CONTENT_W,
        columns=1,
    )
    c.setFillColor(INK)
    c.rect(MARGIN, y3 - 110, CONTENT_W, 94, stroke=0, fill=1)
    draw_label(c, "Dynamic fields unlocked", MARGIN + 18, y3 - 37, size=7.2, color=RED, tracking=1.7)
    c.setFont(MEDIUM, 13)
    c.setFillColor(CREAM)
    c.drawString(MARGIN + 18, y3 - 62, "{promoCode}")
    c.drawString(MARGIN + 190, y3 - 62, "{promoBookingLink}")
    draw_para(c, "The sent message resolves these using the selected promotion and each recipient's real details.", MARGIN + 18, y3 - 72, CONTENT_W - 36, size=8, leading=11.5, color=SOFT_WHITE)
    c.showPage()


def page_6(c, button_settings, email_preview):
    new_page(c, 6, "PART 2 - SEND IT IN A CURRENT CAMPAIGN")
    y = draw_step_title(c, 5, "Make the button work", "Remove copying and typing", "Choose the Offer preset or add a Button block.<br/>Use the promotion booking link, not the ordinary booking link.")
    left_w = 220
    right_w = CONTENT_W - left_w - 16
    (ldx, ldy, ldw, ldh), y2 = image_box(c, button_settings, MARGIN, y, left_w, 330, pad=5)
    (rdx, rdy, rdw, rdh), _ = image_box(c, email_preview, MARGIN + left_w + 16, y, right_w, 330, pad=5)
    marker(c, ldx + ldw * 0.68, ldy + ldh * 0.76, 1)
    marker(c, rdx + rdw * 0.52, rdy + rdh * 0.38, 2)
    y3 = y2 - 18
    c.setFillColor(INK)
    c.rect(MARGIN, y3 - 82, CONTENT_W, 82, stroke=0, fill=1)
    draw_label(c, "Button URL", MARGIN + 18, y3 - 26, size=7.2, color=RED, tracking=1.7)
    c.setFont(MEDIUM, 16)
    c.setFillColor(CREAM)
    c.drawString(MARGIN + 18, y3 - 53, "{promoBookingLink}")
    c.setFont(LIGHT, 8.2)
    c.setFillColor(SOFT_WHITE)
    c.drawRightString(W - MARGIN - 18, y3 - 52, "including the curly brackets")
    y4 = y3 - 99
    numbered_legend(
        c,
        [
            ("SET THE DESTINATION", "Enter {promoBookingLink} exactly."),
            ("CHECK THE PREVIEW", "Use a direct label such as Book with 25% off."),
            ("TEST SEND", "Open the email in the owner's inbox and click the button before launch."),
        ],
        MARGIN,
        y4,
        CONTENT_W,
        columns=1,
    )
    c.showPage()


def page_7(c, client_link):
    new_page(c, 7, "PART 3 - WHAT THE CLIENT EXPERIENCES")
    y = draw_step_title(c, 6, "One click into booking", "The saving arrives with them", "The campaign button opens booking with the promotion already attached.<br/>The client does not need to remember or type the code.")
    shot_w = 315
    (dx, dy, dw, dh), y2 = image_box(c, client_link, MARGIN, y, shot_w, 470, pad=5)
    marker(c, dx + dw * 0.58, dy + dh * 0.28, 1)
    marker(c, dx + dw * 0.86, dy + dh * 0.13, 2)
    cx = MARGIN + shot_w + 22
    cw = CONTENT_W - shot_w - 22
    cy = callout(c, "1 - Promotion is present", "The order summary shows the code<br/>and its value before payment.", cx, y - 6, cw, fill=WHITE)
    cy = callout(c, "2 - Total is transparent", "Original price, saving and final<br/>cash total remain visible.", cx, cy - 12, cw, fill=WHITE)
    cy = callout(c, "Eligibility is rechecked", "CURRENT verifies dates, purchase type,<br/>location, class, client status and limits.", cx, cy - 12, cw, fill=SOFT_WHITE)
    panel_top = cy - 14
    c.setFillColor(RED)
    c.rect(cx, panel_top - 112, cw, 112, stroke=0, fill=1)
    draw_label(c, "Client outcome", cx + 16, panel_top - 28, size=7.2, color=WHITE, tracking=1.7)
    draw_para(c, "No code entry.<br/>No broken hand-off.", cx + 16, panel_top - 46, cw - 32, size=17, leading=20, color=WHITE, font=DISPLAY, max_height=60)
    c.showPage()


def page_8(c, credits_selected, cash_discount):
    new_page(c, 8, "PART 3 - WHAT THE CLIENT EXPERIENCES")
    y = draw_step_title(c, 7, "Credits do not stack", "One benefit at a time", "CURRENT protects the studio from double-discounting.<br/>The client uses either a credit or the promotional cash price.")
    gap = 16
    col_w = (CONTENT_W - gap) / 2
    draw_label(c, "Credits selected", MARGIN, y - 2, size=7.2, color=MUTED, tracking=1.45)
    draw_label(c, "Cash price selected", MARGIN + col_w + gap, y - 2, size=7.2, color=MUTED, tracking=1.45)
    (adx, ady, adw, adh), y2 = image_box(c, credits_selected, MARGIN, y - 16, col_w, 335, pad=5)
    (bdx, bdy, bdw, bdh), _ = image_box(c, cash_discount, MARGIN + col_w + gap, y - 16, col_w, 335, pad=5)
    marker(c, adx + adw * 0.83, ady + adh * 0.80, 1)
    marker(c, bdx + bdw * 0.80, bdy + bdh * 0.14, 2)
    y3 = y2 - 18
    c.setFillColor(INK)
    c.rect(MARGIN, y3 - 126, CONTENT_W, 126, stroke=0, fill=1)
    c.setFont(SEMIBOLD, 26)
    c.setFillColor(CREAM)
    c.drawString(MARGIN + 20, y3 - 42, "£0.00")
    c.setFont(MEDIUM, 9)
    c.drawString(MARGIN + 20, y3 - 61, "credit booking")
    c.setStrokeColor(Color(1,1,1,alpha=0.22));c.line(W/2, y3 - 104, W/2, y3 - 18)
    c.setFont(SEMIBOLD, 26)
    c.setFillColor(RED)
    c.drawString(W/2 + 22, y3 - 42, "£25.50")
    c.setFont(MEDIUM, 9)
    c.setFillColor(CREAM)
    c.drawString(W/2 + 22, y3 - 61, "promotional card payment")
    draw_para(c, "Credits on:<br/>the promotion does not apply.", MARGIN + 20, y3 - 70, CONTENT_W/2 - 45, size=8, leading=11, color=SOFT_WHITE)
    draw_para(c, "Credits off:<br/>the promotion reduces the cash total.", W/2 + 22, y3 - 70, CONTENT_W/2 - 45, size=8, leading=11, color=SOFT_WHITE)
    c.showPage()


def page_9(c, cash_discount, limit_message):
    new_page(c, 9, "PART 3 - WHAT THE CLIENT EXPERIENCES")
    y = draw_step_title(c, 8, "Complete and record", "Payment, reporting and limits", "After successful card payment the booking is confirmed.<br/>The redemption is recorded against that client.")
    (dx, dy, dw, dh), y2 = image_box(c, cash_discount, MARGIN, y, 295, 300, pad=5)
    cx = MARGIN + 315
    cw = CONTENT_W - 315
    callout(c, "Successful payment", "The client receives the normal booking confirmation and confirmation email.", cx, y, cw, fill=WHITE)
    callout(c, "Owner reporting", "The Existing codes card increases its redeemed count.", cx, y - 84, cw, fill=WHITE)
    callout(c, "Cancellation", "Any eligible refund is based on the discounted amount actually paid.", cx, y - 168, cw, fill=WHITE)
    y3 = min(y2, y - 266) - 22
    draw_label(c, "Sensible limits remain visible", MARGIN, y3, size=7.2, color=RED, tracking=1.7)
    (ldx, ldy, ldw, ldh), y4 = image_box(c, limit_message, MARGIN, y3 - 12, CONTENT_W, 105, pad=8)
    marker(c, ldx + ldw * 0.43, ldy + ldh * 0.26, 1)
    y5 = y4 - 18
    draw_para(c, "If the per-client limit is reached, CURRENT explains that the code has already been used.<br/>It also explains inactive, expired, minimum-spend, location, class and overall-limit failures.", MARGIN, y5, CONTENT_W, size=9.2, leading=13.5, color=MUTED)
    c.showPage()


def checkbox(c, x, y, label, detail, checked=False, width=220):
    c.setStrokeColor(RED if checked else MUTED)
    c.setLineWidth(1)
    c.rect(x, y - 10, 10, 10, stroke=1, fill=0)
    if checked:
        c.setStrokeColor(RED);c.setLineWidth(1.4);c.line(x+2,y-5,x+4.5,y-8);c.line(x+4.5,y-8,x+9,y-2)
    c.setFont(MEDIUM, 8.8);c.setFillColor(INK);c.drawString(x+18,y-2,label)
    draw_para(c, detail, x+18, y-9, width-18, size=7.4, leading=10.4, color=MUTED, max_height=30)


def page_10(c):
    new_page(c, 10, "FINAL CHECK")
    c.setFont(DISPLAY, 38)
    c.setFillColor(INK)
    c.drawString(MARGIN, 735, "Before you press send.")
    draw_para(c, "A final two-minute check protects the offer, the client experience and the studio's revenue.", MARGIN, 710, CONTENT_W, size=11, leading=16, color=MUTED)
    draw_label(c, "Studio owner launch checklist", MARGIN, 666, size=7.4, color=RED, tracking=1.75)
    checks = [
        ("OFFER", "Saving amount is correct."),
        ("DATES", "Dates cover the campaign."),
        ("LIMITS", "Total and per-client uses are correct."),
        ("ELIGIBILITY", "Purchases, locations and client rules are correct."),
        ("BUTTON", "URL is {promoBookingLink}."),
        ("TEST", "Test email reaches discounted booking."),
        ("AUDIENCE", "Campaign targets the intended segment."),
        ("AFTER LAUNCH", "Monitor redemptions and pause when finished."),
    ]
    for i, (label, detail) in enumerate(checks):
        checkbox(c, MARGIN, 641 - i * 48, label, detail, width=264)
    x2 = 344
    c.setFillColor(INK)
    c.rect(x2, 260, W - MARGIN - x2, 406, stroke=0, fill=1)
    draw_label(c, "How the dynamic promotion works", x2 + 20, 637, size=7.2, color=RED, tracking=1.65)
    draw_para(c, "One selected offer.<br/>Two useful variables.", x2 + 20, 607, W - MARGIN - x2 - 40, size=19, leading=22, color=CREAM, font=DISPLAY, max_height=60)
    steps = [
        ("01", "SELECT", "Choose the promotion<br/>on Content."),
        ("02", "RESOLVE", "{promoCode} becomes<br/>the selected code."),
        ("03", "CARRY", "{promoBookingLink}<br/>opens discounted booking."),
    ]
    sy = 527
    for num, title, body in steps:
        marker(c, x2 + 31, sy + 2, num, radius=10)
        c.setFont(MEDIUM, 8.8);c.setFillColor(CREAM);c.drawString(x2 + 50, sy + 5, title)
        draw_para(c, body, x2 + 50, sy - 3, W - MARGIN - x2 - 68, size=6.8, leading=9.6, color=SOFT_WHITE, max_height=46)
        sy -= 76
    c.setFillColor(RED)
    c.rect(x2 + 20, 286, W - MARGIN - x2 - 40, 52, stroke=0, fill=1)
    c.setFont(SEMIBOLD, 8)
    c.setFillColor(WHITE)
    c.drawCentredString((x2 + W - MARGIN) / 2, 306, "TEST > CLICK > CHECK")
    callout(c, "Best-practice message", "State the saving and any important restriction.<br/>Use one prominent booking button; CURRENT checks eligibility.", MARGIN, 213, CONTENT_W, fill=WHITE)
    c.setFont(DISPLAY, 27)
    c.setFillColor(RED)
    c.drawString(MARGIN, 119, "Ready when you are.")
    c.showPage()


def build():
    OUT.parent.mkdir(parents=True, exist_ok=True)
    TMP.mkdir(parents=True, exist_ok=True)
    register_fonts()

    form = ASSETS / "promotion-form.png"
    form_top = ensure_crop("form-top.jpg", form, (0, 0, 1025, 560))
    form_rules = ensure_crop("form-rules.jpg", form, (0, 280, 1025, 850))
    marketing_hub = ensure_crop("marketing-hub.jpg", QA / "01-marketing-hub.png", (255, 70, 1240, 690))

    c = canvas.Canvas(str(OUT), pagesize=A4, pageCompression=1)
    c.setTitle("CURRENT Promotion Code Guide")
    c.setAuthor("CURRENT")
    c.setSubject("Studio owner and client guide for promotion codes in CURRENT")
    c.setKeywords("CURRENT, promotion codes, discount codes, campaigns, booking")

    page_1(c, marketing_hub)
    page_2(c, form_top)
    page_3(c, form_rules)
    page_4(c, marketing_hub, ASSETS / "manage-code.png")
    page_5(c, ASSETS / "campaign-select.png")
    page_6(c, ASSETS / "button-settings.png", ASSETS / "email-preview.png")
    page_7(c, ASSETS / "client-link.png")
    page_8(c, ASSETS / "credits-selected.png", ASSETS / "cash-discount.png")
    page_9(c, ASSETS / "cash-discount.png", ASSETS / "limit-message.png")
    page_10(c)
    c.save()
    print(OUT)


if __name__ == "__main__":
    build()
