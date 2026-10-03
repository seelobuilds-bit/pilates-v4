import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import type { StoryDesign } from "@/lib/instagram-stories/design"
import { verifyStoryImageSignature } from "@/lib/instagram-stories/links"
import { renderStoryJpeg } from "@/lib/instagram-stories/render"

// The picture for one auto story, drawn from the design saved with it. Instagram fetches it by
// this address when the story is posted, and the studio's log shows it. The address is signed.

export const runtime = "nodejs"
export const maxDuration = 30

const notFound = () => new NextResponse("Not found", { status: 404, headers: { "x-robots-tag": "noindex, nofollow" } })

export async function GET(request: NextRequest, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params
  const postId = file.replace(/\.jpe?g$/i, "")
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(postId)) return notFound()
  if (!verifyStoryImageSignature(postId, request.nextUrl.searchParams.get("sig"))) return notFound()

  const post = await db.instagramStoryPost.findUnique({ where: { id: postId }, select: { design: true } }).catch(() => null)
  if (!post) return notFound()

  try {
    const jpeg = await renderStoryJpeg(post.design as unknown as StoryDesign)
    return new NextResponse(new Uint8Array(jpeg), {
      status: 200,
      headers: {
        "content-type": "image/jpeg",
        "content-length": String(jpeg.byteLength),
        // The saved design never changes, so the picture can be kept.
        "cache-control": "public, max-age=86400, immutable",
        "x-robots-tag": "noindex, nofollow",
      },
    })
  } catch (error) {
    console.error("[instagram-stories] Could not draw a story picture", { postId, error })
    return new NextResponse("Could not draw the picture", { status: 500 })
  }
}
