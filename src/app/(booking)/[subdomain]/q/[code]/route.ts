// The QR code link with the studio in it ("www.thecurrent.app/reformed/q/k7q2mxp4"). The studio in
// the path only tells the phone which studio app may open it (src/lib/app-links.ts); without the
// app the website does exactly what the short link /q/{code} does. The code alone decides the studio.

export const dynamic = "force-dynamic"

export { GET } from "../../../../q/[code]/route"
