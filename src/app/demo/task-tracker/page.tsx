import Link from "next/link"

export default function TaskTrackerPage(){return <div className="space-y-4 p-8"><h1 className="text-2xl font-semibold">Task Tracker</h1><p className="text-gray-600">Sign in to your studio admin to view and update your private tracker.</p><Link className="text-violet-700 underline" href="/login?callbackUrl=%2Fstudio%2Ftask-tracker">Open studio sign-in</Link></div>}
