import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const source = readFileSync(path.join(process.cwd(), "src", "app", "(dashboard)", "studio", "clients", "page.tsx"), "utf8")

assert.match(source, /useDeferredValue\(searchQuery\)/, "Client search should defer heavy list filtering")
assert.match(source, /useTransition\(\)/, "Client filter and sort updates should be transition-wrapped")
assert.match(source, /const filteredClients = useMemo\(\(\) => \{/, "Filtered clients should be memoized")
assert.match(source, /startFilterTransition\(\(\) => setSortBy\(value\)\)/, "Sort dropdown should not synchronously block the menu")
assert.match(source, /startFilterTransition\(\(\) => setStatusFilter\(value\)\)/, "Status dropdown should not synchronously block the menu")
assert.match(source, /startFilterTransition\(\(\) => setBookingsFilter\(value\)\)/, "Bookings dropdown should not synchronously block the menu")
assert.match(source, /startFilterTransition\(\(\) => setSegmentFilter\(value\)\)/, "Segment dropdown should not synchronously block the menu")

console.log("Client list filter performance logic passed")
