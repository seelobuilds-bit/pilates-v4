const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

async function main() {
  for (const studio of ['reformed', 'riverflow']) {
    const out = path.join(__dirname, studio);
    fs.mkdirSync(out, { recursive: true });
    const source = path.join(__dirname, '../assets/studios', studio, 'icon.png');
    // Mechanical store-size export of the existing approved app icon.
    await sharp(source).resize(512, 512).removeAlpha().png().toFile(path.join(out, 'icon-512.png'));
    const riverflow = studio === 'riverflow';
    const background = riverflow ? '#f6f4ea' : '#f9f9f7';
    const ink = riverflow ? '#526044' : '#111111';
    const logo = fs.readFileSync(source).toString('base64');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1024" height="500" viewBox="0 0 1024 500">
      <rect width="1024" height="500" fill="${background}"/>
      <path d="M550 530 C720 150 925 640 1120 290" fill="none" stroke="${ink}" stroke-opacity=".10" stroke-width="80"/>
      <image x="64" y="84" width="332" height="332" xlink:href="data:image/png;base64,${logo}"/>
      <text x="464" y="178" fill="${ink}" font-family="Georgia,serif" font-size="${riverflow ? 57 : 45}">${riverflow ? 'Riverflow' : 'Reformed Pilates'}</text>
      <text x="466" y="242" fill="${ink}" font-family="Arial,sans-serif" font-size="28">Your studio, in your pocket.</text>
      <text x="466" y="309" fill="${ink}" font-family="Arial,sans-serif" font-size="21">Book classes. Manage memberships.</text>
      <text x="466" y="344" fill="${ink}" font-family="Arial,sans-serif" font-size="21">Make time for movement.</text>
    </svg>`;
    fs.writeFileSync(path.join(out, 'feature-graphic.svg'), svg);
    await sharp(Buffer.from(svg)).removeAlpha().png().toFile(path.join(out, 'feature-graphic.png'));
    console.log(`${studio}: store icon 512×512 and feature graphic 1024×500`);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
