import test from "node:test";
import assert from "node:assert/strict";
import { clampPage, filterAll, pageCount, pageSlice, readAll } from "../src/lib/paging.js";

// A fake entity holding n records, paged by cursor like Base44's v2 list.
function fakeEntity(n) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: i }));
  const calls = [];
  return {
    calls,
    async filter(query, opts) {
      calls.push(opts);
      const start = opts.cursor ? Number(opts.cursor) : 0;
      const items = rows.slice(start, start + opts.limit);
      const next = start + opts.limit < n ? String(start + opts.limit) : null;
      return { items, next_cursor: next };
    },
  };
}

test("reads every page, not just the first", async () => {
  const e = fakeEntity(4321);
  const seen = [];
  const all = await filterAll(e, { system_id: "s" }, { sort: "address", pageSize: 1000, onPage: (r) => seen.push(r.length) });
  assert.equal(all.length, 4321);
  assert.deepEqual(seen, [1000, 2000, 3000, 4000, 4321]);
  assert.deepEqual(e.calls[0], { sort: "address", limit: 1000 });
  assert.deepEqual(e.calls[1], { cursor: "1000", limit: 1000 }, "a cursor carries the sort; send only cursor and limit");
  assert.equal(new Set(all.map((r) => r.id)).size, 4321);
});

test("empty and array results", async () => {
  assert.deepEqual(await filterAll(fakeEntity(0), {}), []);
  assert.deepEqual(await readAll(async () => [{ id: 1 }]), [{ id: 1 }]);
  const pages = [{ items: [{ id: 1 }, { id: 2 }], next_cursor: "a" }, { items: [{ id: 2 }, { id: 3 }], next_cursor: null }];
  assert.deepEqual((await readAll(async (c) => pages[c ? 1 : 0])).map((r) => r.id), [1, 2, 3], "a record seen twice is kept once");
  await assert.rejects(readAll(async () => ({ items: [], next_cursor: "x" }), { maxPages: 3 }), /Too many/);
});

test("table pages", () => {
  const items = Array.from({ length: 250 }, (_, i) => i);
  assert.equal(pageCount(250), 3);
  assert.equal(pageCount(0), 1);
  assert.deepEqual(pageSlice(items, 3), { page: 3, pages: 3, rows: items.slice(200), from: 201, to: 250 });
  assert.equal(pageSlice(items, 9).page, 3, "past the end shows the last page");
  assert.equal(clampPage(0, 250), 1);
  assert.deepEqual(pageSlice([], 1), { page: 1, pages: 1, rows: [], from: 0, to: 0 });
});
