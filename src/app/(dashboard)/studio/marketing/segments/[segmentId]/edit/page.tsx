"use client"

import { useParams } from "next/navigation"
import { SegmentForm } from "@/components/studio/segment-form"

// Read the id straight from the address: waiting on the params promise made the server stream the
// loading placeholder first, and React then holds the real page back ~300 ms so it doesn't flash.
export default function EditSegmentPage() {
  const { segmentId } = useParams<{ segmentId: string }>()
  return <SegmentForm mode="edit" segmentId={segmentId} />
}
