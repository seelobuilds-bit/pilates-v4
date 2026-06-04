import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const source = readFileSync(path.join(process.cwd(), "src", "app", "(dashboard)", "studio", "clients", "page.tsx"), "utf8")

assert.match(source, /useDeferredValue\(searchQuery\)/, "Client search should defer heavy list filtering")
assert.match(source, /useTransition\(\)/, "Client filter and sort updates should be transition-wrapped")
assert.match(source, /const filteredClients = useMemo\(\(\) => \{/, "Filtered clients should be memoized")
assert.match(source, /const CLIENTS_PAGE_SIZE = 50/, "Client list should cap rendered rows")
assert.match(source, /const visibleClients = useMemo\(\(\) => \{/, "Rendered clients should be page-sliced before rendering")
assert.doesNotMatch(source, /\{filteredClients\.map\(\(client\)/, "Client render should not mount every filtered client")
assert.match(source, /visibleClients\.map\(\(client\)/, "Client render should use the page-sliced clients")
assert.match(source, /startFilterTransition\(\(\) => \{[\s\S]*setSortBy\(value\)/, "Sort dropdown should not synchronously block the menu")
assert.match(source, /startFilterTransition\(\(\) => \{[\s\S]*setStatusFilter\(value\)/, "Status dropdown should not synchronously block the menu")
assert.match(source, /startFilterTransition\(\(\) => \{[\s\S]*setBookingsFilter\(value\)/, "Bookings dropdown should not synchronously block the menu")
assert.match(source, /startFilterTransition\(\(\) => \{[\s\S]*setSegmentFilter\(value\)/, "Segment dropdown should not synchronously block the menu")

console.log("Client list filter performance logic passed")
