// Reading every record, a cursor page at a time, and showing long lists in pages.
// Pure, unit-tested. Base44's filter(query, { limit, cursor }) returns
// { items, next_cursor }; limit can be up to 5,000.
export const READ_PAGE = 2000;
export const TABLE_PAGE = 100;

const itemsOf = (res) => (Array.isArray(res) ? res : res?.items ?? []);

// fetchPage(cursor) -> one page. Walks next_cursor until it runs out.
// onPage(soFar) lets a screen show the first rows while the rest load.
export async function readAll(fetchPage, { onPage, maxPages = 500 } = {}) {
  const out = [];
  const seen = new Set();
  let cursor = null;
  for (let i = 0; i < maxPages; i++) {
    const res = await fetchPage(cursor);
    // A record edited mid-walk can shift pages; keep each id once.
    for (const r of itemsOf(res)) {
      if (r?.id != null && seen.has(r.id)) continue;
      if (r?.id != null) seen.add(r.id);
      out.push(r);
    }
    onPage?.(out.slice());
    cursor = Array.isArray(res) ? null : res?.next_cursor || null;
    if (!cursor) return out;
  }
  throw new Error("Too many records to load at once.");
}

// Every match for a query on a Base44 entity handler.
export const filterAll = (entity, query, { sort, pageSize = READ_PAGE, onPage } = {}) =>
  readAll((cursor) => entity.filter(query, cursor ? { cursor, limit: pageSize } : { sort, limit: pageSize }), { onPage });

export const pageCount = (n, size = TABLE_PAGE) => Math.max(1, Math.ceil(n / size));
export const clampPage = (page, n, size = TABLE_PAGE) => Math.min(Math.max(1, page), pageCount(n, size));

// Rows for one page, plus "101–200 of 2,350" bounds.
export function pageSlice(items, page, size = TABLE_PAGE) {
  const p = clampPage(page, items.length, size);
  const start = (p - 1) * size;
  const rows = items.slice(start, start + size);
  return { page: p, pages: pageCount(items.length, size), rows, from: rows.length ? start + 1 : 0, to: start + rows.length };
}
