# Commodity Management — Data Flow, Before and After the getChartV2 Migration

How data reaches the three commodity screens, how every number on them is produced, and what
changed in the migration to the getChartV2 API contract.

**Part I** describes the system as it was at base commit `81cd372493` — kept because the bugs
it caused are the reason the contract exists, and because anyone reading an old screenshot, an
old bug report or an old branch needs it. **Part II** describes the system now. **Part III** is
reference material that applies to both.

Companion document: [`commodity-management-api-migration.md`](../../../commodity-management-api-migration.md)
— what the backend team built, request by request, and the correction history.
Contract: *Commodity Management: API Contracts for the Console*, v4 (30 December 2026), plus
the five corrections of the same date.

---

## Contents

- **Part I — Before**
  - [I.1 The shape of it](#i1-the-shape-of-it)
  - [I.2 The three data sources](#i2-the-three-data-sources)
  - [I.3 How every number on screen was produced](#i3-how-every-number-on-screen-was-produced)
  - [I.4 What went wrong](#i4-what-went-wrong)
- **Part II — After**
  - [II.1 The shape of it](#ii1-the-shape-of-it)
  - [II.2 One endpoint, five blocks](#ii2-one-endpoint-five-blocks)
  - [II.3 utils/commodityApi.js](#ii3-utilscommodityapijs)
  - [II.4 The hooks](#ii4-the-hooks)
  - [II.5 Where every number comes from now](#ii5-where-every-number-comes-from-now)
  - [II.6 The failure ladder (§2.4)](#ii6-the-failure-ladder-24)
  - [II.7 Paging is by cursor](#ii7-paging-is-by-cursor)
  - [II.8 Dates (§2.3)](#ii8-dates-23)
  - [II.9 Sorting: what is off, and why](#ii9-sorting-what-is-off-and-why)
  - [II.10 Writes and the index lag](#ii10-writes-and-the-index-lag)
  - [II.11 When a figure is withheld](#ii11-when-a-figure-is-withheld)
  - [II.12 Export (§5)](#ii12-export-5)
  - [II.13 Naming people and facilities](#ii13-naming-people-and-facilities)
  - [II.14 The Boundary column](#the-boundary-column)
- **Part III — Reference**
  - [III.1 Component tree](#iii1-component-tree)
  - [III.2 Every API the module calls](#iii2-every-api-the-module-calls)
  - [III.3 Shared UI components](#iii3-shared-ui-components)
  - [III.4 Duplicate facility names](#iii4-duplicate-facility-names)
  - [III.5 Still to do](#iii5-still-to-do)

---
---

# Part I — Before the migration

## I.1 The shape of it

One fetch at the top, one array, three tabs doing their own arithmetic on it.

```
                        CommodityDashboard.js
                                 |
                      useStockData({ campaignNumber, dateRange, ... })
                                 |
                 +---------------+----------------+
                 |  Kibana-first, with a fallback  |
                 |                                 |
      useKibanaStockSearch                  useStockSearch
      getChartV2, no paging                 /stock/v1/_search
      -> every record it could return       limit: 1000, hard-coded
                 |                                 |
                 +---------------+-----------------+
                                 |
                          rawStockData: []        <-- ONE array, whole campaign
                                 |
                    computeStockSummary(...)      <-- stockDataProcessor.js
                                 |
                          enrichedStockSummary
                                 |
        +------------------------+------------------------+
        |                        |                        |
  TransactionSummaryTab    StockSummaryTab        PendingTransactionsTab
        |                        |                        |
  filter -> map ->         filter -> BFS ->         filter -> map ->
  count statuses ->        tally x3 ->              slice page
  slice page               slice page

        Every tab re-derived its own numbers from the same array,
        in the browser, with no two tabs agreeing on the formula.
```

Each tab received `rawStockData` **and** `stockSummary` as props and used whichever suited the
value it was rendering.

## I.2 The three data sources

### `useKibanaStockSearch` — the primary path

Despite the name, this had already stopped talking to Kibana; it called getChartV2. What it did
**not** send was any pagination block.

```jsonc
POST /dashboard-analytics/dashboard/getChartV2
{
  "aggregationRequestDto": {
    "visualizationCode": "commodityFacilityStockBalance",
    "visualizationType": "metric",
    "queryType": "",
    "requestDate": { "startDate": <ms>, "endDate": <ms>, "interval": "day", "title": "home" },
    "filters": { "campaignNumber": "CMP-..." },
    "aggregationFactors": null
  },
  "headers": { "tenantId": "mz" }
}
// read back: responseData.customData.rawResponse.stockBalanceTransformer || []
```

Three details mattered later:

- **No `pagination` block**, so the number of records returned was whatever the search store
  chose to give — silently capped (see [I.4](#i4-what-went-wrong)).
- **`metadata` was hard-coded to `{ aggregations: null }`**, with a comment saying this
  "Forces computeStockSummary to use computeFromRawData path". The entire
  `computeFromAggregations` branch of `stockDataProcessor.js` was therefore **dead code** — and
  it carried a *different* balance formula from the branch that ran.
- **`createdTime: record.createdTime || record.dateOfEntry`.** A record missing `createdTime`
  displayed `dateOfEntry` instead, so its date column could contradict the date filter that
  had just let it through.

An error was *synthesised* rather than reported: if `rawRecords === undefined` once loading
finished, the hook manufactured `new Error("getChartV2 stock request failed")`. A genuinely
empty campaign and a failed call were indistinguishable at the point of use.

### `useStockSearch` — the fallback

```jsonc
POST /stock/v1/_search?tenantId=mz&offset=0&limit=1000
{ "Stock": { "fromDate": <ms>, "toDate": <ms>, "referenceId": "<projectId>" } }
```

`limit: 1000`, hard-coded, no paging. If the primary path errored once, `useStockData` latched
`kibanaFailed = true` for the life of the component and every screen quietly switched to a
1,000-record view of the campaign. Nothing on screen said so.

### `stockDataProcessor.js` — the shared tally

`computeStockSummary({ source, metadata, data })` chose between two implementations. Because
`metadata.aggregations` was always `null`, it always chose `computeFromRawData`.

## I.3 How every number on screen was produced

Every figure below was computed **in the browser**, from `rawStockData`.

### Transaction Summary — the four tiles

Counted the *display-status strings* of `tableData` — records already filtered down to those
where the project's facilities were sender or receiver:

| Tile | Counted rows whose display status was |
|---|---|
| Total Transactions | anything (`stats.total++` on every row) |
| Completed | `"Completed"` or `"Received"` |
| Pending | `"In-Transit"` or `"Return Initiated"` |
| Returned | `"Returned"` |
| (Rejected) | `"Rejected"` or `"Return Rejected"` |

The tiles counted strings produced by `transformStock`, two transformations away from the data.
A change to a label was a change to a tile.

### Stock Summary — the commodity cards

`facilityCommoditySummaries`, a per-product tally over every record, keeping only those where
the user's own facility was one end:

| Field | Rule |
|---|---|
| `totalIssued` | `ISSUED` + status `ACCEPTED` or `IN_TRANSIT`, user is **sender** |
| `totalReceived` | `ISSUED` + status `ACCEPTED`, user is **receiver**; plus `RETURNED` + `ACCEPTED`, user is receiver |
| `totalAccepted` | `ISSUED` + `ACCEPTED`, user is receiver |
| `totalRejected` | `ISSUED` + `REJECTED`, counted for **both** ends |
| `totalReturned` | `RETURNED` + `ACCEPTED` or `IN_TRANSIT`, user is sender |
| `balance` | `totalAccepted − totalIssued − totalReturned` |

`RECEIPT`, `EXCESS` and `LESS` were skipped here as duplicates of `ISSUED`/`ACCEPTED` — but
*counted* in `stockDataProcessor`, which is one of the places the two disagreed.

### Stock Summary — the facility list

Two passes, both over the same whole-campaign array:

1. **BFS.** Starting from the user's own facility ids, follow `ISSUED` sender → receiver edges
   outward, collecting descendants. Parents and siblings were excluded because the walk only
   ever moved outward.
2. **Re-tally.** Walk every record again, attributing quantities to any facility found in
   pass 1, with the same `ISSUED`/`RETURNED` rules as the cards.

Then `rows.sort((a, b) => a.facilityName.localeCompare(b.facilityName))`.

### Stock Summary — the shipment stock check

`facilityStockMap`: a signed running total per `facilityId` × `productVariantId`.

```
ISSUED,   status != REJECTED : sender -= qty ; if ACCEPTED, receiver += qty
RETURNED, status != REJECTED : sender -= qty ; if ACCEPTED, receiver += qty
RECEIPT / EXCESS / LESS      : skipped
```

This is the fifth tally of the same arithmetic. It credits the receiver only on `ACCEPTED`,
which is the asymmetry that produced the −1411 figure. The server's `balance` shared that
asymmetry until backend corrected it on 31 December 2026.

### Pending Returns — the list

`rawStockData.filter(s => s.stockEntryType === "RETURNED" && s.status === "IN_TRANSIT")`, then
filtered again to rows where the user's facility was the receiver, then sliced for the page.

### The same word, three different formulas

| Where | `balance` =  |
|---|---|
| `stockDataProcessor.computeFromRawData` (ran) | `totalReceived − totalIssued − totalReturned` |
| `stockDataProcessor.computeFromAggregations` (dead) | `totalReceived − totalIssued **+** totalReturned` |
| `StockSummaryTab.facilityCommoditySummaries` | `totalAccepted − totalIssued − totalReturned` |

Three definitions, one label on screen. Nothing reconciled them, and no test compared them.

## I.4 What went wrong

### 1. The 10,000-record ceiling — silent, not loud

Elasticsearch refuses results past `index.max_result_window`, 10,000 by default. With no
pagination block, a campaign above that returned a truncated array **with no error and no
marker**. Every figure in [I.3](#i3-how-every-number-on-screen-was-produced) was then computed
over a subset: tiles under-counted, balances were wrong, and the facility list omitted
facilities entirely, because a facility whose only records fell beyond the cut simply never
appeared in the BFS.

The screens did not fail. They went quietly wrong, and looked exactly as they do when correct.

### 2. A new shipment did not appear until a manual refresh

The write path and the read path are different stores: a shipment is written to the stock
service, reaches Kafka, is transformed, and lands in the search index **30–60 seconds later**.
The dashboard refetched the instant the write returned — re-reading a list that provably could
not contain the new rows yet. This is the 97-record shipment that "did not happen" until the
user pressed refresh.

### 3. A refused query was indistinguishable from no data

`useKibanaStockSearch` synthesised an error only from `rawRecords === undefined`. Downstream,
an empty array rendered as `0` and "no data found". A query the backend had *refused* and a
campaign with genuinely nothing in it produced the same screen.

### 4. A single error permanently halved the data

`useStockData` latched `kibanaFailed` on the first error and fell to `/stock/v1/_search` with
`limit: 1000` — a stricter ceiling than the one it was escaping — for the rest of the session,
without telling anyone.

### 5. Five tallies, no agreement

The same arithmetic was written five times ([I.3](#i3-how-every-number-on-screen-was-produced)),
with three different `balance` formulas and inconsistent treatment of `RECEIPT`/`EXCESS`/`LESS`.
Two screens could show different totals for the same facility and both be "working as written".

### 6. Negative availability rendered as a quantity

`facilityStockMap` is signed and can go negative when a facility ships onward before accepting
its own incoming stock. Nothing clamped or flagged it, so the dialog printed
*"exceeds available stock (-1411)"* — a sentence that tells the user nothing they can act on.
(Whether that specific figure came from this or from transformer truncation has **not** been
confirmed against data; see [III.5](#iii5-still-to-do).)

### 7. A pending return could be actioned twice

Accept and reject shared one in-flight flag, and the row stayed on screen until the next
refetch — which, per issue 2, raced the indexing pipeline and usually lost.

### 8. Work that could not scale

Sorting, searching, filtering and paging all ran over the whole array in the browser. Cost grew
with campaign size on the user's machine, and correctness depended on the array being complete,
which per issue 1 it was not.

---
---

# Part II — After the migration

## II.1 The shape of it

No shared array. Every screen asks the server for exactly what it renders, and the server does
the arithmetic.

```
                        CommodityDashboard.js
                     (no stock fetch of its own)
                                 |
             refreshToken counter  +  useStockIndexSync()
                                 |
        +------------------------+------------------------+
        |                        |                        |
  TransactionSummaryTab    StockSummaryTab        PendingTransactionsTab
        |                        |                        |
  useTransactionCounts     useFacilityBalances      useStockRecords
    (§3.2 tiles)             (§3.3 cards)             (§3.1, RETURNED
  useStockRecords          useStockRecords             + IN_TRANSIT)
    (§3.1 page)              (§3.1 ISSUED/SENDER)    useStockIndexSync
  useCommodityExport       useFacilityStockList        (confirms settled)
    (§5)                     (§3.4 facilities)
                           useCommodityExport
        |                        |                        |
        +------------------------+------------------------+
                                 |
                        useCommodityChart()
                 (applies the §2.4 ladder, keeps the envelope)
                                 |
              POST /dashboard-analytics/dashboard/getChartV2
                  visualizationCode: commodityFacilityStockBalance
```

Each hook owns its own query key, its own cursor and its own failure state. One screen failing
no longer blanks or corrupts another.

## II.2 One endpoint, five blocks

Every commodity screen calls **`POST /dashboard-analytics/dashboard/getChartV2`**, chart
`commodityFacilityStockBalance`, dataset `stockBalanceTransformer`. What differs between
screens is only which request block is populated.

| Block | Section | Used by |
|---|---|---|
| `pagination` (`searchAfter`, `sort`, `trackTotalHits`) | §3.1 | every record list |
| `termFilters`, `rangeFilters`, `facilityFilter`, `searchText` | §3.1 | every record list |
| `transactionCounts` | §3.2 | Transaction Summary tiles |
| `stockSummary.facilityIds` | §3.3 | commodity cards, both shipment checks |
| `stockSummary.facilityScope` + `stockSummary.page` | §3.4 | Stock Summary List |

A worked §3.1 request:

```jsonc
{
  "aggregationRequestDto": {
    "visualizationCode": "commodityFacilityStockBalance",
    "filters": { "campaignNumber": "CMP-2026-07-19-007743" },
    "pagination": { "size": 50, "searchAfter": [...], "sort": [{ "field": "Data.createdTime", "order": "desc" }] },
    "termFilters": { "Data.additionalDetails.stockEntryType.keyword": ["RETURNED"] },
    "rangeFilters": [{ "field": "Data.createdTime", "from": <ms>, "to": <ms> }],
    "facilityFilter": { "facilityIds": [...], "role": "SENDER" },
    "searchText": "..."
  },
  "headers": { "tenantId": "mz" }
}
```

## II.3 `utils/commodityApi.js`

Shared request building and response decoding. Pure — no React, so it is unit-testable and is
unit-tested.

| Export | Purpose |
|---|---|
| `buildChartRequest({ campaignNumber, tenantId, extra })` | Builds the body; `extra` holds the per-screen blocks. |
| `readChartResponse({ response, error, sentNewFields })` | The §2.4 ladder. Returns `{ failure, errorCode, customData, completeness }`. |
| `FAILURE` | `NONE` / `BAD_REQUEST` / `RETRYABLE` / `QUERY_FAILED` / `STALE_BACKEND` |
| `SORT_FIELDS`, `TERM_FIELDS` | The fixed list of fields the backend will sort and filter on. |
| `buildRangeFilters(mode, dateRange)` | §2.3 date rule: `cumulative` / `window` / `upTo` / `none`. |
| `mapStockRecord(record)` | Normalises a §3.1 record; derives `senderId`/`senderName` and `receiverId`/`receiverName` together. |
| `resolveTransactionName(lookup, embedded, id)` | One name-resolution order for all three lists. |
| `availableFromRow(row)` | The server's `balance`; falls back to `totalReceived − totalIssued − totalReturned`. |
| `productLimitFor(n)`, `chunkFacilityIds()` | §3.3 ceilings: 85 products for ≤50 facilities, 42 for ≤100, 21 for ≤200. |
| `hasNextPage(completeness, pageSize)` | Next is offered only when a token came back **and** the page was full. |
| `stockWriteErrorCode()`, `isStockAlreadyActioned()` | Parse the real error name out of a stock-write failure message. |

Constants: `EXPORT_PAGE_SIZE = 5000`, `EXPORT_FACILITY_PAGE_SIZE = 200`,
`FACILITY_CHUNK_SIZE = 50`, `MIN_API_VERSION = 3`.

**One tally, server-side.** The five browser tallies of Part I are gone. There is now exactly
one definition of availability, and the server owns it: `availableFromRow` returns the server's
`balance`, which since 31 December 2026 is `totalReceived − totalIssued − totalReturned`. The
subtraction survives only as a fallback for a response that omits the field.

## II.4 The hooks

All wrap `useCommodityChart`, which applies the ladder and keeps the response envelope intact
so callers can reach `completeness`.

| Hook | § | Notes |
|---|---|---|
| `useCommodityChart` | — | Base. Refuses to call without a `campaignNumber`: on an old backend that returned every campaign's records. |
| `useStockRecords` | §3.1 | Keeps a stack of page tokens so Previous works. Any change to filters, search, sort or page size returns to page 1. |
| `useTransactionCounts` | §3.2 | Deliberately sends no `searchText`: the tiles are campaign totals and should not move while the user searches the list beneath them. |
| `useFacilityBalances` | §3.3 | Caps at 200 facility ids and reports `facilitiesDropped` rather than silently trimming. Sends no date. |
| `useFacilityStockList` | §3.4 | Its own cursor. Pages count **facilities**, not rows. `page` is mandatory — omit it and the list comes back empty with no error, so send `page: {}` if nothing else. |
| `useStockIndexSync` | §3.1 | Imperative poll by `Data.id.keyword`. 3 s interval, 60 s timeout, 10 ids a call. |
| `useCommodityExport` | §5 | Imperative cursor walk. Not react-query: each call depends on the previous call's token. |

## II.5 Where every number comes from now

| On screen | Before | Now |
|---|---|---|
| Transaction Summary tiles | Counted display-status strings of loaded rows | §3.2 `transactionCounts`, campaign-wide, server-computed |
| Transaction Summary list | Browser filter + sort + slice | §3.1 page, `facilityFilter.role: "ANY"` |
| Commodity cards | `facilityCommoditySummaries`, `totalAccepted − totalIssued − totalReturned` | §3.3 balances, `availableFromRow()` |
| Stock Summary List | BFS over `ISSUED` edges, then a re-tally, then `localeCompare` | §3.4 `facilityScope`, server-side dispatch graph, fixed A–Z |
| Stock Summary transaction list | Browser filter to `ISSUED` where user is sender | §3.1 with `termFilters` + `facilityFilter.role: "SENDER"` |
| Shipment stock check | `facilityStockMap`, signed browser tally | §3.3 for the dispatching facility, with the product under validation pinned by `termFilters` |
| Pending Returns list | Browser filter `RETURNED` + `IN_TRANSIT` | §3.1 `termFilters`, no date filter |
| "In transit in" | Not shown — a low balance was inexplicable | §3.3 `totalInTransitIn`, added by the backend at our request |
| Data Sync card | `totalFacilities === syncedFacilities`, `syncRate: 0` — always "N of N, 0%" | `useWarehouseManagerSync` only, now through the §2.4 ladder; `—` on failure, no card when nothing was measured |
| Boundary column | Raw code (`..._ALIERO`); a facility could show another's area | Name via `t(code)`, store loaded on open; facility areas from `facilities[]` |
| Export | The rows currently on screen | Cursor walked to the end (§5) |

The Data Sync fallback was **removed rather than fixed**: it rendered a figure that said
nothing and was wrong twice over.

## II.6 The failure ladder (§2.4)

Applied in this order; order matters.

1. HTTP 400 with a known code → `BAD_REQUEST`. A console bug; **no Retry offered**.
2. HTTP 400, unrecognised → `RETRYABLE`.
3. HTTP 200 with no `responseData` → tenant missing, `RETRYABLE`.
4. `customData.apiVersion` missing or `< 3` → `STALE_BACKEND`. An old backend answered and
   silently dropped every new field, so `facilityFilter` had no effect — this is whole-campaign
   data wearing the wrong label.
5. `completeness.<ds>.queryFailed === true` → `QUERY_FAILED`.

Known 400 codes: `INVALID_PAGINATION`, `INVALID_RANGE_FILTER`, `INVALID_REQUEST_FIELD`,
`INVALID_STOCK_SUMMARY`, `MISSING_CAMPAIGN_NUMBER`, `INVALID_FACILITY_FILTER`,
`INVALID_SEARCH_TEXT`.

**A refused query is never rendered as 0 or "no data"** — issue 3 of Part I, closed. Callers
check `hasFailed` and render `CommodityDataState` *instead of* their table, never alongside it.

### A failed call must not look like a call still running

The ladder only runs once the request has settled, so the "still in flight" test in front of it
decides whether a response is judged at all. It asks `isFetching`, not `!error`.

The two look equivalent and are not. When a call fails without the hook surfacing an error
object, `data` is undefined and `!error` is true — so an `!error` test calls the request "in
flight" **for ever**, the ladder never runs, and the screen renders an empty list captioned
"no transactions". That is Part I issue 3 again, arriving through the loading state instead of
through the response. `isFetching` answers the question actually being asked — is a request
running right now — and once it settles an empty, error-less answer is reported as
`NO_RESPONSE_DATA` with a Retry.

### The ladder applies to every getChartV2 call, not just the stock contract

`useWarehouseManagerSync` (the Data Sync card) calls two *other* charts —
`commodityWarehouseManagerTotal` and `commodityWarehouseManagerSynced` — and was the last
place in the module still reading `rawResponse || {}` and coercing the result with `|| 0`.
A refused query arrived as `{}` and the card read **"0 of 0 synced, 0%"**: Part I issue 3,
still live, in the one place nobody had looked.

It now runs both calls through `readChartResponse`:

- **`sentNewFields: false`**, because these two send none of the fields the contract added.
  The `apiVersion` rung would otherwise condemn every response they give.
- **Each call is judged separately.** The old code raised an error only when *both* came back
  `undefined`. One failing left the other's figure standing beside a 0 — 50 managers, 0 synced,
  "0%" — which reads as a measurement rather than a gap.
- **A rate needs both halves.** `syncRate` is `null` unless both calls succeeded.
- A failed figure is `null`, never 0, and both tabs render `—`.

The `queryFailed` check scans **every** dataset in the `completeness` block rather than only
`stockBalanceTransformer`. Charts outside the stock contract report completeness under their
own dataset name, and looking for the wrong key would find nothing and read a refused query
as a clean empty answer.

## II.7 Paging is by cursor

`pagination.searchAfter` + `nextPageToken`. Jumping to page N is impossible — there is no way
to address page 7 without walking pages 1 to 6 — so page numbers and a last-page button cannot
work and are gone. `CursorPagination.js` renders Previous, Next and a range.

`hasNextPage` requires **both** a token and a full page. `truncated` is true on every page
including the last, so it must not drive this.

A full *last* page still carries a token, so that rule alone leaves Next live and the page after
it comes back empty — visible whenever the total is an exact multiple of the page size. Where
the server gave a total, `useStockRecords` also withholds Next once `(pageIndex + 1) * pageSize`
reaches `completeness.matched`. `matched` is null whenever the count is inexact (the `gte`
relation), and then the cursor rule stands alone and paging is not restricted.

§3.4 pages count **facilities**, not rows, so `CursorPagination` takes a `rangeLabel` override
there — otherwise a 50-facility page holding 137 rows reads "1–137 of 42".

## II.8 Dates (§2.3)

`requestDate` is sent because the endpoint expects the field, but it **does not filter stock
data**. Filtering is `rangeFilters` on `Data.createdTime`.

| Screen | Mode |
|---|---|
| Record lists, tiles | `window` (from + to) |
| Balances, facility list | `upTo` (to only — a balance needs every earlier movement) |
| Shipment checks | `none` |
| **Pending Returns** | `none`, deliberately. `createdTime` comes from the mobile device's clock; a phone a few days out would push a return outside the window and off the screen, leaving a pending return nobody can action. |

The old `createdTime || dateOfEntry` fallback is gone: the date column must show the same field
the filter uses, or a row can display a date that contradicts the filter that excluded it.

## II.9 Sorting: what is off, and why

A column is sortable only when one stored field orders it. Everything else is
`sortable: false` — a control that reorders the current page reads as a sort of the whole list
and is not one.

| Screen | Off | Reason |
|---|---|---|
| Transaction Summary | `sentFrom`, `sentTo` | Derived from `stockEntryType` + `eventType`; one raw field is the sender on some rows and the receiver on others. |
| Transaction Summary | `status`, `transactionType` | Displayed as a combined label ("Return Rejected"). |
| Transaction Summary | `createdBy` | `Data.nameOfUser.keyword` would sort it, but rows carrying only a login name sort last in **both** directions. Awaiting product sign-off. |
| Stock Summary transaction list | `type`, `boundary` | Both derived in the browser. |
| **Stock Summary List — every column** | all 10 | §3.4 returns a fixed A–Z order and exposes no sort field. |

Sortable fields, the complete list: `Data.createdTime`, `Data.physicalCount`, `Data.id.keyword`,
`Data.facilityName.keyword`, `Data.transactingFacilityName.keyword`, `Data.productName.keyword`,
`Data.nameOfUser.keyword`, `Data.additionalDetails.status.keyword`.

## II.10 Writes and the index lag

The write path and the read path are different stores; a write reaches the search index 30–60
seconds later (§4.1). Refreshing the moment a write returns re-reads a list that provably
cannot contain the new rows yet — Part I, issue 2.

Every write path now resolves the server-assigned record ids and **polls for them**:

| Write | Ids come from | Then |
|---|---|---|
| Ship Commodity | `/stock/v1/_search` by `clientReferenceId` after create | `onSuccess(createdIds)` → caller polls |
| Bulk upload | `useBatchStockCreation` verify step, which keeps `r.id` | `awaitIndexThenRefresh(batchCreatedIds)` |
| Accept / reject a return | the id being actioned | poll until `status !== "IN_TRANSIT"` |

`clientReferenceId` is **not** filterable on the search index — the backend declined, because
not every indexing-service version writes that field, and filtering on it returns
`400 INVALID_REQUEST_FIELD`. Hence the id lookup.

**Settlement is confirmed by the poll, not by absence.** Pending Returns filters to
`IN_TRANSIT`, so a settled record simply stops appearing — and a page that momentarily omits a
row is not proof it settled. Treating absence as proof would un-hide a row the user had already
actioned, re-opening Part I issue 7.

The dashboard holds a `refreshToken` counter. Bumping it tells the tabs to re-read; it replaces
the single shared refetch that existed when all three tabs read one array.

### When a write is refused

`/stock/v1/_update` stamps **every** failure `Errors[0].code = "VALIDATION_ERROR"`. The name
that tells two failures apart is in the *text* of `Errors[0].message`, as `errorCode=SOMETHING`
— so `stockWriteErrorCode()` parses the message, not the code field. (getChartV2 is the other
way round: §2.4 codes really are in `Errors[0].code`.)

| In the message | Meaning | What the console does |
|---|---|---|
| `INVALID_STOCK_STATUS_CHANGE` | Already accepted or rejected | Show "already updated", hide the row, refetch. **Stays locked** — retrying writes the same stale row. |
| `MISMATCHED_ROW_VERSION` | Changed after this screen loaded | Same. |
| anything else | A genuine failure | Unlock the id so the user can retry. |

## II.11 When a figure is withheld

Two different conditions put a `—` on screen instead of a number. They are not the same thing
and must not be styled the same.

### A negative availability

Availability is `totalReceived − totalIssued − totalReturned`. It can still go negative when a
facility ships onward before accepting its own incoming stock: `totalIssued` counts dispatches
that are `ACCEPTED` or `IN_TRANSIT`, while `totalReceived` counts only confirmed arrivals.

A negative is **not a quantity of stock**, so it is never rendered as one.

The −1411 seen in the field came from a *different* formula — one built on `totalAccepted`, the
third row of the table in Part I. The server's `balance` carried the same defect until
31 December 2026, when backend changed it to `totalReceived − totalIssued − totalReturned`. The
page now reads that field rather than subtracting by hand. Derivation in
`commodity-management-api-migration.md` §11.1.

- Commodity cards and Stock Summary List show `—`, with deficit styling.
- Shipment dialogs show **0**, never the negative, and block. §3.3 requires the zero rather
  than a dash here: a negative is a real figure, not a failed measurement, so saying the
  stock "could not be verified" would describe the wrong problem.
- `totalInTransitIn` is shown alongside, so being refused at zero is explicable.

### `noMeasuresMatched`

The server could not compute the totals **at all**. It arrives on the commodity cards *and on
the Stock Summary List* — the latter was a late contract correction. Under that flag every
figure on the row is `—`, in the table and in the exported file alike, and the balance cell
**drops** its deficit styling: "we could not work it out" is a different claim from "this
facility is short", and `0` would be a third claim again, false.

The export calls the API itself, so it reads its own `noMeasuresMatched` from
`exportFacilityStock()` rather than the screen's. A column of zeros in a spreadsheet outlives
any warning shown on screen.

## II.12 Export (§5)

Cursor paging means no single call returns a whole list, so an export walks the cursor itself —
5,000 rows a page for record lists, 200 facilities a page for §3.4 — passing the same filters,
sort and search the table is showing. A `MAX_PAGES = 2000` guard bounds the walk.

Export and table share their row mappers (`transformRecordForExport`,
`transformFacilityRowForExport`), so the file cannot drift from the screen it claims to copy.

**No partial file.** If any page fails, the export fails and writes nothing. A short file that
looks complete is worse than no file, because the user cannot tell the difference.

## II.13 Naming people and facilities

### The two ends of a transaction (§3.1)

§3.1 returns **no `facilities[]` block**. The only names a record list has are the ones on each
record — and which of them is the sender flips with direction:

| `stockEntryType` / `eventType` | Sender | Receiver |
|---|---|---|
| `RETURNED` (whatever the event) | `facilityId` / `facilityName` | `transactingFacility*` |
| `RECEIVED` | `transactingFacility*` | `facilityId` / `facilityName` |
| anything else | `facilityId` / `facilityName` | `transactingFacility*` |

`mapStockRecord()` derives `senderName` and `receiverName` in the same branch as
`senderId`/`receiverId`, so they cannot drift apart. **Read those, never `facilityName`
directly** — doing so labels every inbound row with the wrong end's name.

`resolveTransactionName(lookup, embedded, id)` then resolves in one order everywhere:
facility API name → the record's own name → the id. The fallback matters because with no
`facilities[]` block, every staff member and every facility outside the project scope is
absent from the facility API lookup and would otherwise render as a raw UUID.

Each record also carries its own `boundaryHierarchyCode`, and that is the one to display for a
*transaction*. Going through a per-facility map answers with whichever record for that facility
arrived first, which is a different transaction's boundary.

### A row in the Stock Summary List (§3.4)

A row there is either a facility or a **staff member**, because staff who received stock are
included. The facility API is the discriminator: if it knows the id, it is a facility. If not,
the row is a person, and §3.4 gives two names for them:

| Field | What it holds |
|---|---|
| `nameOfUser` | The display name. **Can be null.** |
| `facilityName` | That person's login name. |

So `resolveName()` resolves in this order, and no other:

1. the facility API's name,
2. `nameOfUser`,
3. `facilityName` — the login name, used when `nameOfUser` is null,
4. the id.

Checking `facilityName` before `nameOfUser` is the bug this order replaced: a staff member who
had a perfectly good display name was shown their login name instead. The second line of the
cell carries the login name when it differs from the first line, and the id otherwise, so the
same name is never printed — or announced — twice.

The API echoes the id back as a name when it holds neither, so an id-shaped name is skipped
rather than displayed.

**The login name lives in a different field in each list.** In a §3.1 record list it is
`userName`; in the §3.4 facility list it is `facilityName`, because `facilities[]` carries no
`userName`. Both lists show the display name with the login name beneath it, and neither prints
the same string twice. Backend confirmed this split on 31 December 2026.

---

## The Boundary column

### Showing the name, not the code

A `boundaryHierarchyCode` holds codes like `BOUNDARYTEST138_NI_01_01_ALIERO`. The readable
name — `Aliero` — comes from the localisation store, through `t(code)`. If that store is not
loaded, `t()` returns the code unchanged and the column shows the raw code.

`Module.js` cannot load it, because the store's name depends on the campaign's
`hierarchyType`, which is not known until the project is fetched. So `CommodityDashboard`
loads it itself, once, for every tab:

```js
Digit.Services.useStore({
  stateCode, language, modulePrefix: "hcm",
  moduleCode: [`boundary-${hierarchyType}`],
});
```

`NewShipmentPopup` does the same for itself. It used to be the only screen that did, which is
why names appeared there and codes appeared everywhere else.

### Which area belongs to which row

Two different questions, two different sources:

| Showing | Use | Because |
|---|---|---|
| **A transaction** (§3.1 lists) | the record's own `boundaryHierarchyCode` | It is that transaction's area. |
| **A facility** (§3.4 Stock Summary List) | `facilities[]` first | It is the only block that says where the facility itself is. |

A record's `boundaryHierarchyCode` belongs to that record's own `facilityId` — **not to both
ends of the transaction**. Attributing it to `senderId` and `receiverId` alike meant a store
that had *received* stock inherited the *sender's* area: RG Store Aliero 0027 showed Aliero
when it sits in Bagidara.

So the Stock Summary List resolves a facility's area in this order:

1. `facilities[]` from the §3.4 response,
2. the row's own `boundaryHierarchyCode`,
3. the shared fallback map (built from `facilityId` only, never from the other end).

The export walks every page, so it collects `facilities[]` across all of them and passes its
own lookup in — otherwise the file would only know the areas of the facilities that happened
to be on screen.

---
---

# Part III — Reference

## III.1 Component tree

```
CommodityDashboard.js                    <-- Entry point (route: /commodity-dashboard)
  |-- DateRangePicker.js                 <-- Date range selector (react-date-range)
  |-- useWarehouseManagerSync()          <-- Data Sync card figures (its own getChartV2 calls)
  |-- useStockIndexSync()                <-- Polls the index after a write, before refreshing
  |
  |-- TransactionSummaryTab.js           <-- Tab 1: fetches its own tiles + page
  |     |-- useTransactionCounts()       <-- §3.2 tile figures
  |     |-- useStockRecords()            <-- §3.1 record page
  |     |-- useCommodityExport()         <-- §5 full-list export
  |     |-- DataSyncCard.js
  |     |-- SummaryCard.js
  |     |-- GenericChart.js
  |     |     +-- ReusableTableWrapper.js
  |     |           +-- CursorPagination.js   <-- Previous/Next/range only
  |     |-- CommodityDataState.js        <-- §2.4 failure states
  |     +-- UserDetails.js
  |
  |-- StockSummaryTab.js                 <-- Tab 2: fetches its own cards, page and facilities
  |     |-- useFacilityBalances()        <-- §3.3 cards + the shipment stock check
  |     |-- useStockRecords()            <-- §3.1 Transaction List (ISSUED, role SENDER)
  |     |-- useFacilityStockList()       <-- §3.4 Stock Summary List
  |     |-- useCommodityExport()
  |     +-- CommodityShipmentPopup.js    <-- Ship Commodity dialog
  |
  +-- PendingTransactionsTab.js          <-- Tab 3: fetches its own page
        |-- useStockRecords()            <-- §3.1 (RETURNED, IN_TRANSIT)
        +-- useStockIndexSync()          <-- Confirms accept/reject settled

NewShipmentPopup.js                      <-- Opened from the dashboard
  |-- useFacilityBalances()              <-- §3.3 stock check for the dispatching facility
  +-- BulkUpload.js

BulkStockUpload.js                       <-- Separate page (route: /bulk-stock-upload)
  |-- StockComponent.js                  <-- Raw stock data table (debug/admin view)
  +-- BulkUpload.js
```

**Deleted in the migration:** `hooks/useStockData.js`, `hooks/useKibanaStockSearch.js`,
`hooks/useStockSearch.js`, `utils/stockDataProcessor.js`. `useStockData` is also no longer
exported from the module's hook registry. Nothing loads a whole campaign any more.

## III.2 Every API the module calls

| API Endpoint | Used By | Body Filter | Response Path |
|-------------|---------|-------------|---------------|
| `POST /dashboard-analytics/dashboard/getChartV2` | every commodity screen, via `useCommodityChart` | `{ aggregationRequestDto: { visualizationCode: "commodityFacilityStockBalance", filters: { campaignNumber }, ...blocks }, headers: { tenantId } }` | `responseData.customData` |
| `POST /stock/v1/_search` | StockComponent; id lookup after a write; accept/reject read-modify-write | `{ Stock: { id } }` or `{ Stock: { clientReferenceId } }` | `data.Stock[]` |
| `POST /stock/v1/_update` | PendingTransactionsTab (accept/reject) | `{ Stock: updatedStock }` | Updated record |
| `POST /stock/v1/bulk/_create` | CommodityShipmentPopup, useBatchStockCreation | `{ Stock: [...] }` | — |
| `POST /facility/v1/_search` | all three tabs (current page only) | `{ Facility: { id: [...] } }` | `data.Facilities[]` |
| `POST /product/variant/v1/_search` | all three tabs (current page only) | `{ ProductVariant: { id: [...] } }` | `data.ProductVariant[]` |
| `POST /product/v1/_search` | all three tabs (current page only) | `{ Product: { id: [...] } }` | `data.Product[]` |
| `POST /health-project/facility/v1/_search` | NewShipmentPopup, BulkStockUpload | `{ ProjectFacility: { projectId: [...] } }` | `data.ProjectFacilities[]` |
| `POST /health-project/v1/_search` | NewShipmentPopup, BulkStockUpload | `{ Projects: [{ id, tenantId }] }` | `data.Project[]` |
| `POST /project-factory/v1/project-type/search` | NewShipmentPopup, BulkStockUpload | `{ CampaignDetails: { campaignNumber } }` | `data.CampaignDetails[0]` |
| `POST /boundary-service/boundary-hierarchy-definition/_search` | NewShipmentPopup, BulkStockUpload | `{ BoundaryTypeHierarchySearchCriteria: { hierarchyType } }` | `data.BoundaryHierarchy[]` |
| `POST /boundary-service/boundary-relationships/_search` | NewShipmentPopup, BulkStockUpload | `{}` (params: hierarchyType, includeChildren) | `data.TenantBoundary[].boundary[]` |
| `POST /user/_search` | UserDetails | `{ uuid: [uuid] }` | `data.user[0]` |
| MDMS: HierarchySchema | NewShipmentPopup, BulkStockUpload | via `Digit.Hooks.useCustomMDMS` | `HCM-ADMIN-CONSOLE.HierarchySchema[].hierarchy` |

**No longer called:** `/stock/v1/_search` as a *bulk list* source (the `limit: 1000` fallback).
It remains in use for single-record lookups only.

Facility, product and product-variant lookups are scoped to **the ids on the current page**,
not the campaign — one of the reasons a name can be missing and the fallbacks in
[II.13](#ii13-naming-people-and-facilities) matter.

## III.3 Shared UI components

### DataSyncCard.js
**Props:** `{ items: [{ label, value }] }` — a horizontal metrics bar with a sync icon
(`SVG.Restore`). Each item shows `t(label)` above the value.

### SummaryCard.js
**Props:** `{ title, subtitle, items: [{ label, value }] }` — a card with optional header and
horizontal metric items. Numbers formatted with `toLocaleString()`.

### GenericChart.js
**Props:** `{ header, subHeader, className, showSearch, showDownload, onChange, children, ... }`
— DSS-pattern wrapper: header with tooltip, optional search input, ellipsis menu with
download/share (Image, PDF via `Digit.Download` / `Digit.ShareFiles`), renders `children`.

### ReusableTableWrapper.js
**Props:** `{ data, columns, isLoading, customCellRenderer, pagination, manualPagination, cursorPagination, onExport, enableExcelDownload, ... }`

Wraps `react-data-table-component`. `cursorPagination` is **opt-in** — that is what allowed the
migration to proceed one tab at a time without touching other callers. When present it supplies
`paginationComponent`, sets `sortServer`, and routes `handleSort` to `cursorPagination.onSortChange`.

### CursorPagination.js
Previous / Next / range, plus a page-size selector when `onPageSizeChange` is given. Accepts a
`rangeLabel` override for §3.4, whose pages count facilities rather than rows.

### CommodityDataState.js
Default export renders the §2.4 failure states (Retry suppressed for `BAD_REQUEST`). Named
export `CommodityDataWarnings` renders the partial-data warnings: `productsDropped`,
`facilitiesDropped`, `facilityScopeComplete`, and `noMeasuresMatched` — the last returns early,
because "no totals" outranks any other caveat.

### DateRangePicker.js
**Props:** `{ t, formData, onSelect, props }` — wraps `react-date-range`; a clickable input
showing "dd/MM/yyyy - dd/MM/yyyy" that opens a two-month picker.

### UserDetails.js
**Props:** `{ uuid, tenantId, tooltipPosition, ... }` — shows a masked UUID (e.g. "0a2d...0b17").
On click: checks `localStorage` (`"user-details-cache"`), else `POST /user/_search` with
`{ uuid: [uuid] }`; shows name, mobile, email, roles; auto-hides after 3 seconds.

## III.4 Duplicate facility names

All three tabs detect when multiple facility IDs resolve to the same name (e.g. two different
"IRS Facilities"). When duplicates are found, a short ID suffix is appended:

```
Before: "IRS Facilities" (F-2024-12-04-101227) and "IRS Facilities" (F-2024-12-04-101256)
After:  "IRS Facilities (101227)" and "IRS Facilities (101256)"
```

The suffix is the last segment of the facility ID after the final hyphen.

## III.5 Still to do

### Dev environment

| Campaign number | What it is | Use it for |
|---|---|---|
| `CMP-2026-12-11-008181` | Large — 12,240 records. | Cursor paging past the old 10,000 ceiling; §5 export. |
| `CMP-2026-12-16-008192` | Small — 10 records. | Tiles (§3.2), cards (§3.3), both lists (§3.1, §3.4). |

Expected figures for both are in **section 6 of the contract** — check against those, not
against what the screen happens to show.

New writes now index on dev: a new shipment, an accept and a reject all appear on the
dashboard, and records carry province, district and village. (Earlier test campaigns
`CMP-2025-09-18-006990` and `CMP-2026-07-19-007743` are superseded; the first had repeating
record ids, which made paging results hard to read.)

### Before release

- **Seed the localisation keys** in `en_MZ`, `fr_MZ`, `pt_MZ`. French and Portuguese need a
  native speaker. Added by this work:
  `HCM_PAGINATION_PREVIOUS`, `HCM_PAGINATION_NEXT`, `HCM_PAGINATION_RANGE`,
  `HCM_DATA_LOAD_FAILED`, `HCM_RETRY`, `HCM_PRODUCTS_DROPPED`, `HCM_NO_MEASURES_MATCHED`,
  `HCM_STOCK_CHECK_FAILED`, `HCM_AVAILABLE_WITH_IN_TRANSIT`, `HCM_RETURN_ALREADY_ACTIONED`,
  `HCM_IN_TRANSIT_IN`, `HCM_EXPORTING`, `HCM_EXPORT_FAILED`, `HCM_SHIPMENT_SYNCING`,
  `HCM_SHIPMENT_SYNC_TIMEOUT`. Three pre-existing keys are also unseeded: `HCM_UPDATING`,
  `HCM_STOCK_UPDATE_FAILED`, `HCM_STOCK_RECORD_NOT_FOUND`.
- **Reword one existing key.** Backend asked on 31 December 2026 for the `totalAccepted` tile to
  read "Dispatches accepted", because the figure excludes accepted *returns*. The label is
  `HCM_TOTAL_ACCEPTED`, rendered through the message service, so this is a change to the seeded
  message in all three locales — not a code change. Hardcoding the English would break `fr_MZ`
  and `pt_MZ`.

### Verification not yet run

- **The −1411 figure.** Investigation **closed** on 31 December 2026. It is what an
  accepted-based formula returns for a facility that has had stock returned to it — neither
  transformer truncation nor a browser arithmetic slip. It came from the old browser
  arithmetic; no screen has ever displayed the server's `balance`, though that field shared the
  same defect until backend changed it the same day. Nothing is left to verify here.
- **Diff the old BFS facility set against §3.4 output** on one campaign, to confirm the server's
  dispatch-graph rule matches what the browser used to derive.
- **Smoke-test `termFilters` with a non-existent product id** — expect 0 rows, not all rows.

### Cleanup candidate

`utils/genericFilterUtils.js` (`applyGenericFilters`) is now **dead source**. The commodity
screens were its only consumers and they filter server-side now; nothing in any package
imports it. Left in place because removing it is not required by any backend change — delete
it when someone is doing a tidy-up pass.

### Needs product sign-off

The contract makes some previous behaviour impossible to keep. These are deliberate:

- Search narrows from "any visible text" to a named set of fields.
- Stock Summary List becomes fixed A–Z with no sort control.
- Type and Boundary lose sorting in record lists.
- "Created by" would sort by `nameOfUser`, so rows showing a login name sort last in **both**
  directions (left off).
- Users with no facility of their own lose the commodity cards.

### Product decision — open, not blocking

Contract §6: **may a facility ship stock that is on the way but not yet accepted?** This decides
whether the shipment check uses availability alone or availability plus `totalInTransitIn`.

Backend gave an interim rule on 31 December 2026: build to §3.3 as written — in-transit stock is
not available, the shipment is blocked, and `totalInTransitIn` is shown alongside as on the way.
That is already what the dialogs do, so nothing is waiting on this. A later "yes" adds one term
to `availableFromRow`. A supply-chain owner is still needed for the permanent answer.
