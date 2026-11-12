"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, Camera, CheckCircle2, ChevronLeft, ChevronRight, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { ReceiptView } from "@/lib/accountancy/receipts-service"
import { useConfirm } from "./confirm-dialog"
import { ReceiptDialog, type ReceiptDialogMode } from "./receipts/receipt-dialog"
import { formatReceiptMonth, ReceiptRow, type ReceiptRowActions } from "./receipts/receipt-row"
import { type MonthsReply, receiptFileProblem, receiptsApi, uploadReceipt } from "./receipts/upload-receipt"
import type { AccountancySectionProps } from "./types"

// Reports > Accountancy > Receipts. Snap or pick a receipt; it is dated, renamed and filed by month.

type UploadItem = {
  key: string
  name: string
  stage: "waiting" | "uploading" | "reading" | "done" | "error"
  message?: string
  receipt?: ReceiptView
}

const STAGE_WORDS: Record<UploadItem["stage"], string> = {
  waiting: "Waiting…",
  uploading: "Uploading…",
  reading: "Reading the receipt…",
  done: "Filed",
  error: "Not added",
}

function thisMonth() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
}

function shiftMonth(month: string, by: number) {
  const [year, number] = month.split("-").map(Number)
  const date = new Date(Date.UTC(year, number - 1 + by, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`
}

export function ReceiptsSection({ businesses }: AccountancySectionProps) {
  const { confirm, confirmDialog } = useConfirm()
  const [month, setMonth] = useState(thisMonth)
  const [overview, setOverview] = useState<MonthsReply | null>(null)
  const [receipts, setReceipts] = useState<ReceiptView[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [uploads, setUploads] = useState<UploadItem[]>([])
  const [dialog, setDialog] = useState<{ receipt: ReceiptView; mode: ReceiptDialogMode } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: "ok" | "warn"; text: string } | null>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const queue = useRef(Promise.resolve())
  const monthRef = useRef(month)
  monthRef.current = month

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await receiptsApi.months())
      setLoadError(null)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "We couldn't load your receipts.")
    }
  }, [])

  const loadMonth = useCallback(async (which: string) => {
    try {
      const rows = await receiptsApi.month(which)
      if (monthRef.current === which) setReceipts(rows)
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "We couldn't load your receipts.")
    }
  }, [])

  const refresh = useCallback(() => Promise.all([loadOverview(), loadMonth(monthRef.current)]), [loadOverview, loadMonth])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  useEffect(() => {
    setReceipts(null)
    void loadMonth(month)
  }, [month, loadMonth])

  const monthOptions = useMemo(() => {
    const counts = new Map((overview?.months ?? []).map((row) => [row.month, row.count]))
    const all = new Set([thisMonth(), month, ...counts.keys()])
    return [...all].sort().reverse().map((value) => ({ value, count: counts.get(value) ?? 0 }))
  }, [overview, month])

  // --- Adding receipts ---------------------------------------------------------------------------

  const setUpload = (key: string, change: Partial<UploadItem>) =>
    setUploads((items) => items.map((item) => (item.key === key ? { ...item, ...change } : item)))

  const addFiles = (list: FileList | null) => {
    const files = Array.from(list ?? [])
    if (files.length === 0) return
    setNotice(null)
    const items = files.map((file, index) => ({ file, key: `${Date.now()}-${index}-${file.name}` }))
    setUploads((current) => [
      ...items.map(({ file, key }) => {
        const problem = receiptFileProblem(file)
        return { key, name: file.name || "Photo", stage: problem ? "error" : "waiting", message: problem ?? undefined } as UploadItem
      }),
      ...current.filter((item) => item.stage !== "done" && item.stage !== "error"),
    ])
    // One at a time, so a phone on poor signal isn't sending five photos at once.
    for (const { file, key } of items) {
      if (receiptFileProblem(file)) continue
      queue.current = queue.current.then(async () => {
        try {
          const receipt = await uploadReceipt(file, (stage) => setUpload(key, { stage }))
          setUpload(key, { stage: "done", receipt })
        } catch (error) {
          setUpload(key, { stage: "error", message: error instanceof Error ? error.message : "Please try again." })
        }
        await refresh()
      })
    }
  }

  // --- Row actions -------------------------------------------------------------------------------

  const actions: ReceiptRowActions = {
    busyId,
    onEdit: (receipt) => setDialog({ receipt, mode: "edit" }),
    onAddToCosts: (receipt) => setDialog({ receipt, mode: "cost" }),
    onReread: async (receipt) => {
      setBusyId(receipt.id)
      setNotice(null)
      try {
        const { found } = await receiptsApi.reread(receipt)
        setNotice(
          found
            ? { tone: "ok", text: "Read again. Check the details look right." }
            : { tone: "warn", text: "We still couldn't read more from it. Tap “Check details” to fill it in." }
        )
        await refresh()
      } catch (error) {
        setNotice({ tone: "warn", text: error instanceof Error ? error.message : "Please try again." })
      } finally {
        setBusyId(null)
      }
    },
    onDelete: async (receipt) => {
      const warning = receipt.expenseId
        ? `Delete ${receipt.fileName}? The cost made from it stays in Costs.`
        : `Delete ${receipt.fileName}? This can't be undone.`
      if (!(await confirm(warning))) return
      setBusyId(receipt.id)
      setNotice(null)
      try {
        await receiptsApi.remove(receipt.id)
        setNotice({ tone: "ok", text: "Receipt deleted." })
        await refresh()
      } catch (error) {
        setNotice({ tone: "warn", text: error instanceof Error ? error.message : "Please try again." })
      } finally {
        setBusyId(null)
      }
    },
  }

  const onSaved = async (receipt: ReceiptView, addedToCosts: boolean) => {
    setDialog(null)
    setNotice({
      tone: "ok",
      text: addedToCosts
        ? `Added to costs. Filed as ${receipt.fileName}.`
        : `Saved. Filed as ${receipt.fileName} in ${formatReceiptMonth(receipt.folderMonth)}.`,
    })
    await refresh()
  }

  const toCheck = overview?.toCheck ?? []
  const working = uploads.some((item) => item.stage === "waiting" || item.stage === "uploading" || item.stage === "reading")

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        Take a photo of a receipt or add a photo or PDF. We read the date, rename it (for example “2026-11-03 Rent - Landlord.jpg”) and
        file it in that month&apos;s folder for your accountant.
      </p>

      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-4 p-5">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button className="h-11 bg-violet-600 hover:bg-violet-700" onClick={() => cameraInput.current?.click()}>
              <Camera className="mr-2 h-4 w-4" /> Take a photo
            </Button>
            <Button variant="outline" className="h-11" onClick={() => fileInput.current?.click()}>
              <Upload className="mr-2 h-4 w-4" /> Choose photos or PDFs
            </Button>
          </div>
          <input
            ref={cameraInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => {
              addFiles(event.target.files)
              event.target.value = ""
            }}
          />
          <input
            ref={fileInput}
            type="file"
            accept="image/*,application/pdf"
            multiple
            className="hidden"
            onChange={(event) => {
              addFiles(event.target.files)
              event.target.value = ""
            }}
          />
          {uploads.length > 0 ? (
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100">
              {uploads.map((item) => (
                <li key={item.key} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                  {item.stage === "done" ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  ) : item.stage === "error" ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  ) : (
                    <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-violet-600" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="break-words font-medium text-gray-900">{item.receipt?.fileName ?? item.name}</p>
                    <p className={item.stage === "error" ? "text-xs text-red-600" : "text-xs text-gray-500"}>
                      {item.stage === "done" && item.receipt
                        ? `Filed in ${formatReceiptMonth(item.receipt.folderMonth)}${item.receipt.needsCheck ? ". Please check the details below." : "."}`
                        : (item.message ?? STAGE_WORDS[item.stage])}
                    </p>
                  </div>
                  {item.stage === "done" && item.receipt && item.receipt.folderMonth !== month ? (
                    <Button size="sm" variant="ghost" className="h-8 shrink-0" onClick={() => setMonth(item.receipt!.folderMonth)}>
                      Show
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {!working && uploads.length > 0 ? (
            <button type="button" className="text-xs text-gray-500 underline" onClick={() => setUploads([])}>
              Clear this list
            </button>
          ) : null}
        </CardContent>
      </Card>

      {notice ? (
        <p className={notice.tone === "ok" ? "text-sm text-emerald-700" : "text-sm text-amber-700"} role="status">
          {notice.text}
        </p>
      ) : null}
      {loadError ? <p className="text-sm text-red-600">{loadError}</p> : null}

      {toCheck.length > 0 ? (
        <Card className="border-0 shadow-sm ring-1 ring-amber-200">
          <CardContent className="p-5">
            <h3 className="font-semibold text-gray-900">Please check {toCheck.length === 1 ? "this one" : `these ${toCheck.length}`}</h3>
            <p className="text-xs text-gray-500">We weren&apos;t sure about some details. Check them so your accountant gets them right.</p>
            <div className="divide-y divide-gray-100">
              {toCheck.map((receipt) => (
                <ReceiptRow key={receipt.id} receipt={receipt} businesses={businesses} actions={actions} showMonth />
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="border-0 shadow-sm">
        <CardContent className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Button size="icon" variant="outline" className="h-10 w-10 shrink-0" aria-label="Month before" onClick={() => setMonth(shiftMonth(month, -1))}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Select value={month} onValueChange={setMonth}>
              <SelectTrigger className="h-10 min-w-0 flex-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {monthOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {formatReceiptMonth(option.value)}
                    {option.count ? ` (${option.count})` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="icon" variant="outline" className="h-10 w-10 shrink-0" aria-label="Month after" onClick={() => setMonth(shiftMonth(month, 1))}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {receipts === null ? (
            <p className="flex items-center gap-2 py-4 text-sm text-gray-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </p>
          ) : receipts.length === 0 ? (
            <p className="py-4 text-sm text-gray-500">No receipts filed in {formatReceiptMonth(month)}.</p>
          ) : (
            <>
              <p className="text-xs text-gray-500">
                {receipts.length} {receipts.length === 1 ? "receipt" : "receipts"} in {formatReceiptMonth(month)}
              </p>
              <div className="divide-y divide-gray-100">
                {receipts.map((receipt) => (
                  <ReceiptRow key={receipt.id} receipt={receipt} businesses={businesses} actions={actions} />
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <ReceiptDialog
        receipt={dialog?.receipt ?? null}
        mode={dialog?.mode ?? "edit"}
        businesses={businesses}
        onClose={() => setDialog(null)}
        onSaved={onSaved}
      />
      {confirmDialog}
    </div>
  )
}
