// ═══════════════════════════════════════════════════════════
// CURRENT — Instagram Grid Builder
// ═══════════════════════════════════════════════════════════
//
// HOW TO USE:
// 1. Open your Figma file: https://www.figma.com/design/Ektzzdy0y8nfldakEdeQOn
// 2. Go to Plugins → Development → New Plugin → "Run once"
// 3. Paste this entire script and click Run
// 4. To export: Select each "Post XX" frame → right panel → Export → PNG
//
// Creates: 9 exportable Instagram grid posts (2160×2160 each)
//        + 1 profile picture (1080×1080)
// ═══════════════════════════════════════════════════════════

(async () => {
  await figma.loadFontAsync({ family: "Instrument Serif", style: "Italic" });
  await figma.loadFontAsync({ family: "Urbanist", style: "SemiBold" });
  await figma.loadFontAsync({ family: "Urbanist", style: "Light" });
  await figma.loadFontAsync({ family: "Urbanist", style: "Medium" });

  const cream = { r: 0.941, g: 0.925, b: 0.902 }; // #F0ECE6
  const ink   = { r: 0.047, g: 0.047, b: 0.047 }; // #0C0C0C
  const red   = { r: 0.89,  g: 0.071, b: 0.043 }; // #E3120B
  const white = { r: 1, g: 1, b: 1 };
  const muted = { r: 0.4, g: 0.4, b: 0.4 };       // #666
  const TILE  = 2160;
  const GAP   = 40;

  figma.currentPage.name = "Instagram Grid — Export Ready";

  // ─── Checkerboard background pattern ───
  const bgGrid   = [[cream,ink,cream],[ink,cream,ink],[cream,ink,cream]];
  const postNums = [[9,8,7],[6,5,4],[3,2,1]];
  const allFrames = [];

  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const pn   = postNums[r][c];
      const bg   = bgGrid[r][c];
      const dark = (bg === ink);
      const f    = figma.createFrame();
      f.name = "Post " + String(pn).padStart(2, '0');
      f.resize(TILE, TILE);
      f.fills = [{ type: 'SOLID', color: bg }];
      f.clipsContent = true;
      f.x = c * (TILE + GAP);
      f.y = r * (TILE + GAP);
      f.exportSettings = [{ format: 'PNG', suffix: '', constraint: { type: 'SCALE', value: 1 } }];
      allFrames.push({ f, r, c, pn, dark });
    }
  }

  // ─── Circle arcs at tile intersections (flow connectors) ───
  const circleConfigs = [
    { cx: TILE,   cy: TILE,   radius: 900, sw: 2.5 },
    { cx: TILE*2, cy: TILE*2, radius: 700, sw: 2 },
    { cx: TILE*2, cy: TILE,   radius: 500, sw: 2 },
    { cx: TILE,   cy: TILE*2, radius: 600, sw: 2 },
  ];
  for (const cc of circleConfigs) {
    const d = cc.radius * 2;
    for (const af of allFrames) {
      const rx = cc.cx - af.c * TILE;
      const ry = cc.cy - af.r * TILE;
      if (rx+cc.radius<0 || rx-cc.radius>TILE || ry+cc.radius<0 || ry-cc.radius>TILE) continue;
      const el = figma.createEllipse();
      el.name = "Arc";
      el.resize(d, d);
      af.f.appendChild(el);
      el.x = rx - cc.radius;
      el.y = ry - cc.radius;
      el.fills = [];
      el.strokes = [{ type: 'SOLID', color: red }];
      el.strokeWeight = cc.sw;
      el.opacity = af.dark ? 0.3 : 0.18;
    }
  }

  // ─── Red hairlines at top of each frame ───
  for (const af of allFrames) {
    const hl = figma.createRectangle();
    hl.name = "Hairline";
    hl.resize(TILE, 1.5);
    af.f.appendChild(hl);
    hl.x = 0; hl.y = 0;
    hl.fills = [{ type: 'SOLID', color: red }];
    hl.opacity = 0.2;
  }

  // ─── Red glow in center frame (Post 05) ───
  const cf = allFrames.find(a => a.pn === 5);
  const glow = figma.createEllipse();
  glow.name = "Red Glow";
  glow.resize(1800, 1800);
  cf.f.appendChild(glow);
  glow.x = (TILE - 1800) / 2;
  glow.y = (TILE - 1800) / 2;
  glow.fills = [{ type: 'SOLID', color: red }];
  glow.opacity = 0.04;

  // ═══ HELPER FUNCTIONS ═══
  function getF(n) { return allFrames.find(a => a.pn === n).f; }

  function mkContainer(parent, align) {
    const c = figma.createFrame();
    c.name = "Content";
    c.resize(TILE, TILE);
    c.layoutMode = 'VERTICAL';
    c.primaryAxisAlignItems = 'CENTER';
    c.counterAxisAlignItems = align;
    c.paddingTop = 200; c.paddingBottom = 180;
    c.paddingLeft = 180; c.paddingRight = 180;
    c.itemSpacing = 0;
    c.fills = [];
    parent.appendChild(c);
    c.x = 0; c.y = 0;
    return c;
  }

  function sp(p, h, fill) {
    const s = figma.createFrame();
    s.resize(10, fill ? 1 : h);
    s.fills = [];
    p.appendChild(s);
    if (fill) s.layoutSizingVertical = 'FILL';
  }

  function lbl(p, txt) {
    const t = figma.createText();
    t.fontName = { family: "Urbanist", style: "SemiBold" };
    t.characters = txt;
    t.fontSize = 36;
    t.letterSpacing = { unit: 'PIXELS', value: 8 };
    t.fills = [{ type: 'SOLID', color: red }];
    t.textAutoResize = 'WIDTH_AND_HEIGHT';
    p.appendChild(t);
    return t;
  }

  function dsh(p) {
    const d = figma.createRectangle();
    d.resize(60, 2);
    d.fills = [{ type: 'SOLID', color: red }];
    p.appendChild(d);
  }

  function hdl(p, txt, sz, col, lh) {
    const t = figma.createText();
    t.fontName = { family: "Instrument Serif", style: "Italic" };
    t.characters = txt;
    t.fontSize = sz;
    t.lineHeight = { unit: 'PIXELS', value: lh || sz };
    t.letterSpacing = { unit: 'PERCENT', value: -3 };
    t.fills = [{ type: 'SOLID', color: col }];
    t.textAutoResize = 'WIDTH_AND_HEIGHT';
    p.appendChild(t);
    return t;
  }

  function bdy(p, txt, col, op) {
    const t = figma.createText();
    t.fontName = { family: "Urbanist", style: "Light" };
    t.characters = txt;
    t.fontSize = 44;
    t.lineHeight = { unit: 'PIXELS', value: 64 };
    t.fills = [{ type: 'SOLID', color: col }];
    t.textAutoResize = 'WIDTH_AND_HEIGHT';
    if (op) t.opacity = op;
    p.appendChild(t);
    return t;
  }

  function wm(p, col) {
    const t = figma.createText();
    t.fontName = { family: "Instrument Serif", style: "Italic" };
    t.characters = "CURRENT";
    t.fontSize = 28;
    t.letterSpacing = { unit: 'PERCENT', value: -4 };
    t.fills = [{ type: 'SOLID', color: col }];
    t.textAutoResize = 'WIDTH_AND_HEIGHT';
    t.opacity = 0.2;
    p.appendChild(t);
  }

  // ═══════════════════════════════════════════
  // POST 09 — Cream — Hero Tagline
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(9), 'CENTER');
    lbl(c, "THE STUDIO PLATFORM");
    sp(c, 30); dsh(c); sp(c, 40);
    const h = hdl(c, "Stop managing\nsoftware. Start\ngrowing your studio.", 120, ink, 128);
    h.textAlignHorizontal = 'CENTER';
    // Make "growing your studio." red (chars 30-50)
    h.setRangeFills(30, 50, [{ type: 'SOLID', color: red }]);
    sp(c, 0, true);
    wm(c, ink);
  }

  // ═══════════════════════════════════════════
  // POST 08 — Dark — CURRENT Wordmark
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(8), 'CENTER');
    sp(c, 0, true);
    const h = hdl(c, "CURRENT", 200, white, 180);
    h.textAlignHorizontal = 'CENTER';
    sp(c, 24); dsh(c); sp(c, 24);
    const s = figma.createText();
    s.fontName = { family: "Urbanist", style: "Light" };
    s.characters = "The studio operating system";
    s.fontSize = 38;
    s.fills = [{ type: 'SOLID', color: white }];
    s.opacity = 0.6;
    s.textAutoResize = 'WIDTH_AND_HEIGHT';
    c.appendChild(s);
    sp(c, 0, true);
  }

  // ═══════════════════════════════════════════
  // POST 07 — Cream — 48h Setup Stat
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(7), 'CENTER');
    lbl(c, "ONBOARDING");
    sp(c, 50);
    const h = hdl(c, "48h", 400, red, 360);
    h.textAlignHorizontal = 'CENTER';
    sp(c, 20);
    const b = bdy(c, "From sign-up to fully live.\nFree migration.", muted);
    b.textAlignHorizontal = 'CENTER';
    sp(c, 0, true);
    wm(c, ink);
  }

  // ═══════════════════════════════════════════
  // POST 06 — Dark — Booking Feature
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(6), 'MIN');
    lbl(c, "01 — BOOKING");
    sp(c, 30);
    hdl(c, "Booking that\nfeels like you.", 120, white, 128);
    sp(c, 24); dsh(c); sp(c, 24);
    bdy(c, "Your booking lives inside your\nsite. Same fonts. Same colours.\nZero redirects.", white, 0.6);
    sp(c, 0, true);
    wm(c, white);
  }

  // ═══════════════════════════════════════════
  // POST 05 — Cream — HERO CENTER
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(5), 'CENTER');
    lbl(c, "THE STUDIO PLATFORM");
    sp(c, 30); dsh(c); sp(c, 60);
    const h = hdl(c, "CURRENT", 280, red, 260);
    h.textAlignHorizontal = 'CENTER';
    sp(c, 30);
    const s = figma.createText();
    s.fontName = { family: "Urbanist", style: "SemiBold" };
    s.characters = "ONE PLATFORM  ·  EVERY TOOL";
    s.fontSize = 28;
    s.letterSpacing = { unit: 'PIXELS', value: 6 };
    s.fills = [{ type: 'SOLID', color: red }];
    s.opacity = 0.6;
    s.textAutoResize = 'WIDTH_AND_HEIGHT';
    c.appendChild(s);
    sp(c, 0, true);
  }

  // ═══════════════════════════════════════════
  // POST 04 — Dark — Custom App Feature
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(4), 'MIN');
    lbl(c, "02 — CUSTOM APP");
    sp(c, 30);
    hdl(c, "Your name.\nYour app.", 130, white, 138);
    sp(c, 24); dsh(c); sp(c, 24);
    bdy(c, "A branded iOS & Android app\nwith your studio's name on\nthe App Store.", white, 0.6);
    sp(c, 0, true);
    wm(c, white);
  }

  // ═══════════════════════════════════════════
  // POST 03 — Cream — Features Overview
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(3), 'MIN');
    lbl(c, "FEATURES");
    sp(c, 30);
    hdl(c, "Everything\nyou need.", 130, ink, 138);
    sp(c, 24); dsh(c); sp(c, 24);
    const ft = figma.createText();
    ft.fontName = { family: "Urbanist", style: "Medium" };
    ft.characters = "BOOKING  ·  INVOICING  ·  CUSTOM APP\nREPORTING  ·  MARKETING  ·  SUPPORT";
    ft.fontSize = 34;
    ft.lineHeight = { unit: 'PIXELS', value: 54 };
    ft.letterSpacing = { unit: 'PIXELS', value: 5 };
    ft.fills = [{ type: 'SOLID', color: muted }];
    ft.textAutoResize = 'WIDTH_AND_HEIGHT';
    c.appendChild(ft);
    sp(c, 0, true);
    wm(c, ink);
  }

  // ═══════════════════════════════════════════
  // POST 02 — Dark — Invoicing Feature
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(2), 'MIN');
    lbl(c, "03 — INVOICING");
    sp(c, 30);
    hdl(c, "Stop chasing\ninvoices.", 130, white, 138);
    sp(c, 24); dsh(c); sp(c, 24);
    bdy(c, "Teachers pick dates. CURRENT\ngenerates invoices. You approve.\nDone.", white, 0.6);
    sp(c, 0, true);
    wm(c, white);
  }

  // ═══════════════════════════════════════════
  // POST 01 — Cream — 24/7 Support + CTA
  // ═══════════════════════════════════════════
  {
    const c = mkContainer(getF(1), 'CENTER');
    lbl(c, "SUPPORT");
    sp(c, 50);
    const h = hdl(c, "24/7", 350, red, 320);
    h.textAlignHorizontal = 'CENTER';
    sp(c, 10);
    const hs = figma.createText();
    hs.fontName = { family: "Urbanist", style: "SemiBold" };
    hs.characters = "Human Support";
    hs.fontSize = 56;
    hs.fills = [{ type: 'SOLID', color: ink }];
    hs.textAutoResize = 'WIDTH_AND_HEIGHT';
    c.appendChild(hs);
    sp(c, 20);
    const b = bdy(c, "Under 2 minutes.\nNo asterisks.", muted);
    b.textAlignHorizontal = 'CENTER';
    sp(c, 0, true);
    const u = figma.createText();
    u.fontName = { family: "Urbanist", style: "Light" };
    u.characters = "currentstudio.com";
    u.fontSize = 32;
    u.fills = [{ type: 'SOLID', color: muted }];
    u.opacity = 0.5;
    u.textAutoResize = 'WIDTH_AND_HEIGHT';
    c.appendChild(u);
  }

  // ═══════════════════════════════════════════
  // PROFILE PICTURE (1080×1080)
  // ═══════════════════════════════════════════
  const pfp = figma.createFrame();
  pfp.name = "Profile Picture — 1080x1080";
  pfp.resize(1080, 1080);
  pfp.fills = [{ type: 'SOLID', color: ink }];
  pfp.clipsContent = true;
  pfp.cornerRadius = 540;
  pfp.x = 0;
  pfp.y = 3 * (TILE + GAP) + 200;
  pfp.exportSettings = [{ format: 'PNG', suffix: '', constraint: { type: 'SCALE', value: 1 } }];

  const lc = figma.createText();
  lc.fontName = { family: "Instrument Serif", style: "Italic" };
  lc.characters = "C";
  lc.fontSize = 560;
  lc.lineHeight = { unit: 'PIXELS', value: 500 };
  lc.fills = [{ type: 'SOLID', color: white }];
  lc.textAutoResize = 'WIDTH_AND_HEIGHT';
  pfp.appendChild(lc);
  lc.x = (1080 - lc.width) / 2;
  lc.y = (1080 - lc.height) / 2 + 20;

  const pl = figma.createRectangle();
  pl.resize(120, 3);
  pl.fills = [{ type: 'SOLID', color: red }];
  pfp.appendChild(pl);
  pl.x = (1080 - 120) / 2;
  pl.y = lc.y + lc.height + 10;

  figma.closePlugin("Done! 9 grid posts + profile picture created.");
})();
