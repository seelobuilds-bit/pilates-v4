"use client"

import { use } from "react"
import { SegmentForm } from "@/components/studio/segment-form"

export default function EditSegmentPage({ params }: { params: Promise<{ segmentId: string }> }) {
  const { segmentId } = use(params)
  return <SegmentForm mode="edit" segmentId={segmentId} />
}
