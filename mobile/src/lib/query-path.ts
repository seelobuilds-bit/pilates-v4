// Expo's global URLSearchParams has no `size` (it is undefined on device), so
// check the encoded string; otherwise every filter is silently dropped.
export function withQuery(path: string, search: URLSearchParams) {
  const query = search.toString()
  return query ? `${path}?${query}` : path
}
