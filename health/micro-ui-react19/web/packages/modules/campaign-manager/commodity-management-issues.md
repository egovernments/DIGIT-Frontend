# Commodity Management — Issues, Backend Contract, and Plan

Context, every known issue, the backend changes agreed with the platform team, and what remains to
be done.

- **Branch:** `FEATURE/HCMPRE-4876`, based on `81cd372493`
- **Line numbers** verified against this branch on 2026-12-30, **after** the changes in
  [What changed in this branch](#what-changed-in-this-branch)
- **Paths** are relative to `campaign-manager/src/`
- **§ references** point at the backend API contract, *Commodity Management: API Contracts for the
  Console*, v4, 30 December 2026

---

## Context

The Commodity Management dashboard tracks stock moving between facilities in a health campaign —
dispatches from a state warehouse down to health facilities, and returns back up.

Its original design loads **every stock record for the campaign in one call** and computes every
number in the browser. That single decision is behind most of the issues below: it caps the data at
10,000 records, makes the date filter inert, forces three tabs to share one cache entry, and puts
the available-stock calculation in a component rather than in the service that owns the data.

The platform team has agreed a contract that moves filtering, counting and aggregation to the
backend. The console will ask only for the page or the totals it needs. That contract is summarised
in [Backend changes](#backend-changes-the-api-contract).

### Screens

`components/CommodityManagement/CommodityDashboard.js` has three tabs:

| Tab | Component | Shows |
|---|---|---|
| Transaction Summary | `TransactionSummaryTab.js` | Transactions involving the state facility |
| Stock Summary | `StockSummaryTab.js` | Two inner tabs: **Transaction List** (state → HF) and **Stock Summary** (aggregates per HF) |
| Pending Returns | `PendingTransactionsTab.js` | Returns to the state not yet accepted or rejected |

Two dialogs write stock:

- **Ship Commodity** — `CommodityShipmentPopup.js`, opened from a row in Stock Summary
- **New Shipment** — `NewShipmentPopup.js` + `BulkStockUpload.js`, XLSX sheet upload

---

## What changed in this branch

> **Status note (31 December 2026).** This document was written *before* the migration, to
> record the issues and agree the contract. It is kept as the record of why each change was
> made. The contract work has since been implemented on this branch — issues 1, 2, 3 and 4 are
> now **done**, not pending. For what was actually built and how the data flows today, read
> [`commodity-management-api-migration.md`](commodity-management-api-migration.md) and
> [`src/components/CommodityManagement/DATA_FLOW.md`](src/components/CommodityManagement/DATA_FLOW.md).

The six issues below were fixed first, before the contract landed. All are console-only.

| # | Issue | Files |
|---|---|---|
| 5 | Ship Commodity button did nothing, silently | `CommodityShipmentPopup.js` |
| 6 | Negative available stock shown as a number *(interim)* | `CommodityShipmentPopup.js`, `utils/i18nKeyConstants.js` |
| 7 | Stale error survived after Remove | `CommodityShipmentPopup.js` |
| 8 | "Please select a commodity" when one was already added | `CommodityShipmentPopup.js` |
| 9 | Both Accept and Reject showed "Updating…" | `PendingTransactionsTab.js` |
| 11 | A pending return could be actioned twice | `PendingTransactionsTab.js`, `CommodityDashboard.js` |

Issue 11 was fixed on another branch and is applied here by cherry-picking `00eef93dc7`.

A message key `HCM_STOCK_COULD_NOT_BE_VERIFIED` was added here and later **removed** — contract
v5 replaced that behaviour with "show 0" (see
`commodity-management-api-migration.md` §12.2). The other new keys still need seeding before
release; see issue [10](#10-missing-localisation-codes).

---

## Index

| # | Issue | Area | Severity | State |
|---|---|---|---|---|
| [1](#1-10000-record-cap-on-the-dashboards-data) | 10,000-record cap on the dashboard's data | Data layer | **Critical** | **Done** — contract implemented |
| [2](#2-one-api-call-feeds-all-three-tabs) | One API call feeds all three tabs | Architecture | **High** | **Done** — contract implemented |
| [3](#3-the-date-range-filter-does-nothing) | The date range filter does nothing | Data layer | **High** | **Done** — contract implemented |
| [4](#4-new-shipments-do-not-appear-until-refresh) | New shipments do not appear until refresh | Data freshness | **High** | **Done** — writes are polled until indexed |
| [5](#5-ship-commodity-button-does-nothing-and-shows-no-error) | Ship Commodity button does nothing, silently | Ship dialog | **Critical** | **Fixed here** |
| [6](#6-available-stock-shows-a-negative-number) | Available stock shows a negative number | Calculation | **High** | **Clamped here**; cause confirmed 31 Dec 2026 |
| [7](#7-stale-error-message-survives-after-remove) | Stale error message survives after Remove | Ship dialog | Medium | **Fixed here** |
| [8](#8-please-select-a-commodity-when-one-is-already-added) | "Please select a commodity" when one is already added | Ship dialog | Medium | **Fixed here** |
| [9](#9-both-accept-and-reject-show-updating) | Both Accept and Reject show "Updating…" | Pending Returns | Low | **Fixed here** |
| [10](#10-missing-localisation-codes) | Missing localisation codes | Localisation | Low | Needs seeding |
| [11](#11-a-pending-return-could-be-actioned-twice) | A pending return could be actioned twice | Pending Returns | **High** | **Fixed here** (cherry-pick) |

---

## Backend changes: the API contract

Agreed with the platform team over four review rounds. The new backend has been on dev since
30 December with every NEW item except `INVALID_STOCK_STATUS_CHANGE`.

### How it works

Everything goes through `POST /dashboard-analytics/dashboard/getChartV2` with the chart
`commodityFacilityStockBalance`. What differs per screen is which block of the request is populated.

| Screen | Contract | Status |
|---|---|---|
| Transaction Summary — 4 tiles | §3.2 `transactionCounts` | NEW |
| Transaction Summary — list | §3.1 records, role `ANY` | paging READY, facility filter + search NEW |
| Stock Summary — commodity cards | §3.3 balances | NEW |
| Stock Summary — Transaction List | §3.1 records, role `SENDER`, `ISSUED` | paging READY, filter + search NEW |
| Stock Summary — Stock Summary List | §3.4 facility list with balances | NEW |
| Pending Returns — list | §3.1, READY fields only | READY (search is NEW) |
| Pending Returns — accept/reject | §4.1 stock update | READY, one new error |
| Ship Commodity / New Shipment — stock check | §3.3 balances | NEW |

### The parts that change how we write code

**Paging is cursor-based, not offset-based.** Send `pagination.sort` and `trackTotalHits: true` on
page 1; send back `nextPageToken` unchanged as `searchAfter` for each later page. **Jumping to page
N is impossible** — the last-page button and page numbers have to go. Keep earlier tokens for
Previous. Reset to page 1 on any filter, search, sort or page-size change.

**Failures must never look like empty data.** §2.4 defines the order to check:

| Response | Meaning | Console shows |
|---|---|---|
| `400` `INVALID_PAGINATION` / `INVALID_RANGE_FILTER` / `INVALID_REQUEST_FIELD` / `INVALID_STOCK_SUMMARY` | Bad request — our bug | "Could not load" |
| `400` `MISSING_CAMPAIGN_NUMBER` / `INVALID_FACILITY_FILTER` / `INVALID_SEARCH_TEXT` | Bad request | "Could not load" |
| `400` unhandled exception | Search store unreachable | "Could not load" + Retry |
| `200`, no `responseData` | Tenant missing | "Could not load" + Retry |
| `200`, `completeness.<dataset>.queryFailed: true` | Store refused the query | **Never** 0 or "no data found" |

**Check `apiVersion` on every response.** If it is missing or below 3, an old backend answered and
every NEW field we sent was silently ignored — meaning `facilityFilter` had no effect and the user
is looking at the whole campaign rather than their own facilities. Show "could not load" instead.

**Dates move to `rangeFilters` on `Data.createdTime`.** `requestDate` stays inert; §2.1 says so
explicitly. Per screen: lists and tiles send `from` and `to`; Stock Summary cards and list send only
`to` (a balance needs all earlier movement); "cumulative" sends nothing; shipment checks send
nothing; **Pending Returns sends nothing, deliberately** — `createdTime` comes from the mobile
device's clock, and a wrong clock would otherwise drop a return out of the window and off the
screen entirely.

**Sort fields are a fixed list:** `Data.createdTime`, `Data.physicalCount`, `Data.id.keyword`,
`Data.facilityName.keyword`, `Data.transactingFacilityName.keyword`, `Data.productName.keyword`,
`Data.nameOfUser.keyword`, `Data.additionalDetails.status.keyword`. Anything else must have sorting
turned off.

### Deliberate regressions — need product sign-off

| Change | Today | After |
|---|---|---|
| Search scope | Every column, including status, type, boundary | Record id, both facility names, product name, `nameOfUser` |
| Stock Summary List sorting | All columns sortable | Fixed A–Z, **no sort control at all** |
| Record list sorting | All columns | Type and Boundary turned off |
| "Created by" sorting | By displayed value | By `Data.nameOfUser.keyword` — rows showing a login name sort last in **both** directions |
| Users with no own facility | See campaign-wide commodity cards | See no cards |

### Decision blocking release

> **Can a facility ship stock that is on the way but not yet accepted?**

If yes, the console adds `totalInTransitIn` to the availability formula and the negative balance in
issue [6](#6-available-stock-shows-a-negative-number) stops occurring. No field or backend change is
needed either way. This is a supply-chain question and needs a named product owner — the backend
team cannot assign it.

---

## 1. 10,000-record cap on the dashboard's data

> **Done** — the contract is implemented in this branch.

### Context

Every number on the dashboard — all three tabs — is calculated in the browser from one list of raw
stock records, fetched by a single Elasticsearch query.

### The issue

That query is capped at **10,000 records**. Past that, the rest are silently dropped. No error, no
warning, no indication on screen that anything is missing.

### How it occurs

`hooks/useKibanaStockSearch.js:24` requests `getChartV2` with
`visualizationCode: "commodityFacilityStockBalance"`. In the chart configuration that visualization
runs a `rawDocuments` query with `size: 10000`.

Of the four commodity visualization codes (six queries), three are capped:

| Visualization code | Query | Mode | size | Used by |
|---|---|---|---|---|
| `commodityFacilityStockBalance` | q0 | `rawDocuments` | **10000** | the whole dashboard |
| `commodityFacilityStockByFacility` | q0, q1 | `rawDocuments` | **10000** each | `NewShipmentPopup.js` |
| `commodityWarehouseManagerTotal` | q0 | `linearAggregation` | 1 | Data Sync card |
| `commodityWarehouseManagerSynced` | q0, q1 | `linearAggregation` | 1 | Data Sync card |

The two `linearAggregation` queries are fine — Elasticsearch aggregates server-side and returns one
row. The three `rawDocuments` queries are the problem, and two details make it worse:

- **No `track_total_hits`** — the response never says how many records actually matched, so the
  frontend cannot detect that it was truncated.
- **No sort order** — which 10,000 you get is arbitrary and can change between calls. It is not
  "the most recent 10,000".

### Currently what happens

Under 10,000 records everything is correct. Over it, you get an arbitrary subset and every number on
every tab is wrong in an unpredictable direction. Because there is no sort order, refreshing can
change the numbers without any data changing.

Symptoms consistent with this: Pending Returns showing nothing in Taraba (a thin slice of the full
set, so truncation can drop it entirely), and the Cycle 2 dashboard being empty in MC.

### Solution — the API contract

The cap is removed by deleting the thing that was capped. The dashboard stops pulling raw documents
altogether: the backend aggregates server-side (§3.2, §3.3, §3.4) and lists arrive one page at a
time through `searchAfter` cursor paging (§3.1), which is not subject to `index.max_result_window`.

Raising `size` was never an option — `index.max_result_window` defaults to 10,000, a query asking
for more returns an empty list, and the dashboard would show zeros. Raising the window setting
itself trades a wrong answer for a slow one and pushes the problem to a larger campaign.

### What carries forward

Nothing specific to build; it is subsumed by issue [2](#2-one-api-call-feeds-all-three-tabs). What
does carry forward is the §2.4 error handling above — `queryFailed` and the `apiVersion` check exist
precisely so that a failure can never again be rendered as valid data.

> **Cannot be tested yet.** This bug does not reproduce below 10,000 records. A test campaign above
> that threshold is pending on dev.

---

## 2. One API call feeds all three tabs

> **Done** — the contract is implemented in this branch.

### Context

The architectural cause behind issue [1](#1-10000-record-cap-on-the-dashboards-data), separated
because the fix is much larger.

### The issue

The dashboard fetches every stock record for the campaign in one request, then does all filtering,
grouping and aggregation in the browser.

### How it occurs

`CommodityDashboard.js:396` makes one `useStockData` call, and that one array is passed as a prop to
all three tabs. No tab fetches stock data of its own — their own calls are only lookups
(facilities, product variants, products, project staff).

Aggregation is deliberately forced onto the client. `hooks/useKibanaStockSearch.js:105`:

```js
metadata: { aggregations: null }, // Forces computeStockSummary to use computeFromRawData path
```

`utils/stockDataProcessor.js` has both paths, but the aggregation path is permanently bypassed.

**Pagination is not real.** Three tables pass `manualPagination={true}`, which reads like
server-side paging. It is not: `ReusableTableWrapper.js` slices the already-loaded array in memory
and sets `paginationServer` purely so the paging control renders. Every record is in the browser
before page 1 draws.

### Currently what happens

- All stock data downloads before anything renders — slow first paint
- Memory grows with campaign size
- The 10,000 cap applies to every tab at once
- Filters only ever filter the truncated subset

### Solution — the API contract

Each screen gets its own call, per the table in [Backend changes](#backend-changes-the-api-contract).

### What we build

§5 of the contract names every file:

| File | Change |
|---|---|
| `hooks/useKibanaStockSearch.js` | Take page, sort, filters, search as inputs; return records, `matched`, `nextPageToken`. **Keep** the sender/receiver derivation. A failed query currently becomes an empty list — return an error instead. |
| `hooks/useStockData.js`, `hooks/useStockSearch.js` | Remove the `/stock/v1/_search` fallback. It reads only 1,000 records and shows wrong numbers with no message. |
| `CommodityDashboard.js` | Stop loading all records at the top. Pass campaign, dates and own facilities down; each tab calls its own API. Remove `computeStockSummary`. |
| `ReusableTableWrapper.js`, `GenericChart.js` | Real server paging. Turn off the last-page button and page numbers. Debounce search ~400 ms. |
| `TransactionSummaryTab.js` | Tiles from `transactionCounts`; list from §3.1. Remove browser filtering and counting. |
| `StockSummaryTab.js` | Cards from §3.3, Transaction List from §3.1, facility list from §3.4. Remove `facilityCommoditySummaries`, `facilityStockSummaryRows`, `facilityStockMap`. Boundary and staff name come from `facilities[]`. |
| `PendingTransactionsTab.js` | READY filters, `IN_TRANSIT` re-check after the read, two new error codes. |
| `NewShipmentPopup.js` | Replace `commodityFacilityStockByFacility` and the browser calculation with §3.3. |
| `CommodityShipmentPopup.js` | Available stock from §3.3 on open, not from the parent. Product list from the campaign's delivery rules, as New Shipment already does. |
| `utils/stockDataProcessor.js` | Delete, once the Data Sync card stops reading `dataSyncStats` from it. Update `CommodityManagement/DATA_FLOW.md`. |

Deleting `stockDataProcessor.js` also resolves a latent conflict: its two balance formulas disagree
on the sign of `returned` — `:56` computes `received − issued + returned` while `:169` computes
`received − issued − returned`. Balance now comes from the backend, and §3.3 is explicit: *"Show it
as it is. Do not calculate it again in the console."*

Two cautions:

> **Validate before deleting the facility derivation.** §3.4 says the backend finds facilities "by
> following dispatches, same as the screen does today". Ours is a breadth-first walk over `ISSUED`
> sender→receiver edges in `StockSummaryTab.js`. Run both against one real campaign and diff the
> lists before removing ours.

> **The `actionedStockIds` move is a regression risk.** §5 requires moving the code that clears it
> into the Pending Returns page data. That code is the fix for issue
> [11](#11-a-pending-return-could-be-actioned-twice), and the bug it prevents only appears under a
> race, so a regression will not show up in ordinary testing.

Priority: Pending Returns first. Smallest tab, strict subset of the data, entirely READY, and the
one with a confirmed field failure.

---

## 3. The date range filter does nothing

> **Done** — the contract is implemented in this branch.

### Context

The dashboard has a date range control with Custom / Today / Cumulative presets.

### The issue

Selecting a date range changes nothing. It is inert on both the server and the client.

### How it occurs

**Server side.** `useKibanaStockSearch.js:30` sends `requestDate`, but in the chart configuration
`dateRefField` is `""` on `commodityFacilityStockBalance`. With no date reference field,
dashboard-analytics has no column to filter on and ignores `requestDate` entirely. Confirmed by the
backend team; only `commodityWarehouseManagerSynced` q1 sets a real `dateRefField`.

**Client side.** The three tabs never receive the date range. Grepping them for `startDate`,
`endDate` or `dateRange` returns **zero hits**. `createdTime` is used only for display and sorting.

### Currently what happens

The picker changes which `requestDate` is sent and nothing downstream acts on it. The displayed data
is identical for every selection.

### Solution — the API contract

Filtering moves to `rangeFilters` on `Data.createdTime` (§2.3). `requestDate` is **not** fixed and
stays inert.

Two rules that are easy to get wrong:

- **Display and filter must use the same field.** §2.3 forbids falling back to `dateOfEntry` for
  display. `useKibanaStockSearch.js:91` currently does exactly that
  (`createdTime: record.createdTime || record.dateOfEntry`). If display falls back and the filter
  does not, a record shows a date that contradicts the filter excluding it.
- **Pending Returns gets no date filter**, for the reason given in
  [Backend changes](#backend-changes-the-api-contract).

Elsewhere the residual clock-drift risk is accepted: because display and filter read the same
field, a user who can see a record can also find it.

### Note on the MC workaround

A date filter was added for MC specifically to limit the dashboard to current-cycle data and work
around issue [1](#1-10000-record-cap-on-the-dashboards-data). **In this codebase that workaround
cannot have had any effect.** If MC genuinely improved, the cause was something else — worth
confirming before anyone relies on this lever again.

---

## 4. New shipments do not appear until refresh

> **Done** — writes are polled until the record is indexed.

### Context

After shipping — one shipment through the dialog or a bulk sheet upload — the success message
appears but the new rows do not.

### The issue

Writes go to one database; the dashboard reads from another. The copy between them is not instant,
and the UI asks for fresh data once, too early, then never asks again.

```
Ship Commodity
      ↓
POST /stock/v1/bulk/_create   →  stock service (transactional)   ← saved here immediately
                                        ↓
                                   Kafka → transformer           ← 30-60 seconds
                                        ↓
                                 Elasticsearch index             ← dashboard reads here
```

§4.1 of the contract states the lag directly: *"the search store, which gets the change later,
sometimes after 30 to 60 seconds"*.

### How it occurs

Write at `CommodityShipmentPopup.js:375`; read via `getChartV2` at `useKibanaStockSearch.js:24`. The
refresh after a write is a single attempt:

| Path | Where | Delay before the one refetch |
|---|---|---|
| Ship Commodity dialog | `StockSummaryTab.js:1031` | `setTimeout(..., 2000)` |
| Bulk sheet upload | `CommodityDashboard.js:288`, `:298` | none — immediate |
| Accept / reject a return | `PendingTransactionsTab.js` | `setTimeout(..., 2000)` |

Nothing retries afterwards. There is no `refetchInterval` anywhere in the module, and
`refetchOnWindowFocus` is `false` in `useCustomAPIHook`'s defaults. The only other thing that
re-queries is clicking a main tab.

**The bulk path has a twist.** `hooks/useBatchStockCreation.js` already contains retry-until-visible
logic — 30 records per batch, then up to 5 polls at 5-second intervals until the records appear. The
user sees "Verifying…". But that polling targets `/stock/v1/_search` — the transactional service it
just wrote to. Of course the records are there. It proves nothing about the index the dashboard
reads. So the upload reports success after ~20 seconds of verifying, and the list is still empty.

### Currently what happens

Observed on `oyo-hcm.digit.org`, single shipment, quantity 99:

| Time | What the user sees |
|---|---|
| 0:20 | Toast "Shipment created successfully"; list still shows the old 6 rows |
| 0:24–0:48 | Scrolling, switching sub-tabs — still 6 rows |
| 0:52 | Switched to Transaction Summary (which *does* refetch) — still 6 rows |
| 0:56 | Browser refresh |
| 1:08 | New row appears |

Nothing is lost — the records are in the stock service from the moment the toast appears. Only the
display is stale. But it looks exactly like data loss, which risks users re-uploading and creating
duplicates.

### Solution

Two changes together:

1. **Poll the right database**, until the record appears or 60 seconds elapse.
2. **Tell the truth when polling gives up.** Polling cannot fix a delay longer than its timeout, so
   the message is the fallback rather than a stopgap.

| When | Message |
|---|---|
| Immediately after shipping | "N shipments created. Syncing — this may take up to a minute." |
| Records appear | Rows appear on their own; message clears |
| Timeout reached | "The change is saved, but the list does not show it yet." |

In all three states the promise is the same: **the records are saved.** That is what stops people
re-uploading.

An optimistic row drawn locally before the server confirms was considered and rejected — it shows a
row that may not exist if the write later turns out to have failed.

### How to match the record — by server id, not `clientReferenceId`

§3.1 defines this under *"Finding your own record after accept, reject or shipment"*. An earlier
proposal was to match on `clientReferenceId`; the backend team **declined** to add it, because not
every version of their indexing service writes it. Filtering by it returns
`400 INVALID_REQUEST_FIELD`.

```jsonc
"termFilters": { "Data.id.keyword": ["S-2026-12-01-000010"] },
"pagination":  { "size": 1 }
```

| Action | Where the id comes from | Stop when |
|---|---|---|
| Accept / reject | Already held — the row being actioned | `status` shows the new value |
| Shipment | `/stock/v1/_search` by `clientReferenceId`, which `useBatchStockCreation.js` already calls | The record comes back at all |

Until the record is indexed the request returns 0 rows and no error — the expected intermediate
state, not a failure.

### What to build

**Capture the server ids we already fetch and discard.** `useBatchStockCreation.js` reads the
created records back from the stock service but keeps only `clientReferenceId`:

```js
const foundRecords = response?.Stock || [];
const foundIds = new Set(foundRecords.map((r) => r.clientReferenceId));
```

`r.id` is on every one of those records. Collect it alongside and return it, so the caller can poll
with it. The round-trip already exists and already succeeds — this is the only change needed to make
the contract's flow fit.

**New hook** — `hooks/useStockIndexSync.js`, polling §3.1 by id, 3-second interval, 60-second
timeout, cancelled on unmount. For a bulk upload, poll a **sample** of ids rather than all of them:
sending 5,000 ids twenty times is far more traffic than the answer is worth, and the transformer
writes a batch in order, so if the first have landed the rest have too.

**Wire it in** at `StockSummaryTab.js:1031`, `CommodityDashboard.js:288` and `:298`, and the
equivalent site in `PendingTransactionsTab.js`.

**Keep the existing bulk verification.** `searchStockWithRetry` is doing a genuine job — confirming
the write landed, and now also yielding the ids. Chain the new wait after the final batch, with
"Verifying…" still visible so the delay is not dead air.

---

## 5. Ship Commodity button does nothing and shows no error

> **Fixed in this branch.**

### Context

In the Ship Commodity dialog, with every required field filled and a commodity added to the list,
clicking **Ship Commodity** did nothing at all.

### The issue

The submit was blocked by validation, but the validation message was hidden by a render condition
that could never be true at the same time as the error. No error, no network request, no change.

### How it occurred

Two lines, in different places. The block set `newErrors.items` while iterating the item list:

```js
if (!isTopLevel) {
  effectiveItems.forEach((item) => {
    const available = warehouseStock[item.productVariantId] || 0;   // -1411, see issue 6
    if (item.quantity > available) {                                 // 1 > -1411 → true
      newErrors.items = `${item.name}: ...`;
    }
  });
}
if (Object.keys(newErrors).length) { setErrors(newErrors); return; }   // no submit
```

The render guard showed `errors.items` **only when the item list was empty**:

```js
{errors.items && !shipmentItems.length && !selectedCommodity && (
  <ErrorMessage message={errors.items} showIcon={true} />
)}
```

The loop that set it can only fire when the list is **non-empty**. The two conditions are mutually
exclusive, so this error was structurally unreachable on screen.

The root cause is that `errors.items` carried two different meanings:

| Meaning | Set when | Render guard fits? |
|---|---|---|
| "Add at least one commodity" | list is empty | yes |
| "X: quantity exceeds available stock" | list is non-empty | **no — hidden** |

### Currently what happened

Confirmed on `sierraleone-hcm.digit.org`: the user clicks Ship Commodity repeatedly on a valid form.
The browser Network tab shows only `_search` requests — no `_create`. The dialog stays open. No
message appears anywhere. Any future validation routed to `errors.items` would behave the same way.

### The fix

A distinct `errors.itemStock` key, whose render condition matches when it is set.

`CommodityShipmentPopup.js:294-305` sets it:

```js
const available = rawItem < 0 ? 0 : rawItem;   // v5 §3.3: clamp, do not refuse
if (item.quantity > available) {
  newErrors.itemStock = `${item.name}: ${stockErrorFor(item.productVariantId, available)}`;
}
```

`CommodityShipmentPopup.js:624` renders it unconditionally, alongside the existing guarded message.

> **This had to be fixed before the migration.** §3.3 adds a new blocking message — "Available stock
> could not be checked, so the shipment is blocked" — which would have landed in the same place and
> been swallowed the same way.

---

## 6. Available stock shows a negative number

> **Clamped in this branch. Cause confirmed on 31 December 2026 — see below.**

### Context

The Ship Commodity dialog reported "Quantity exceeds available stock (-1411)". A negative available
stock is not a meaningful quantity.

### The issue

The balance is computed in the browser with an asymmetric rule: a facility is debited when stock
leaves, but credited only when the receiver explicitly accepts. Dispatch repeatedly from a facility
whose incoming stock has not been accepted, and the figure goes negative.

> **Cause confirmed (31 December 2026).** It is this asymmetry, not the truncation in issue
> [1](#1-10000-record-cap-on-the-dashboards-data), which was the other candidate. Reading
> `StockSummaryAggregation` on the contract branch settled it: the server's own `balance` field
> has the *same* defect as the browser code below. `balance = accepted - issued - returned`, and
> the rule for a return arriving back at its sender (`returnedReceivedCounterparty`) credits
> `RECEIVED` without `ACCEPTED` — so accepted returns never reach `totalAccepted`. A facility that
> issued 1,411 units and had all of them returned and accepted scores `issued = 1411`,
> `accepted = 0`, giving exactly `-1411`. Computing from `totalReceived` instead gives 0, which is
> correct. Full derivation in `commodity-management-api-migration.md` §11.1.

### How it occurs

`StockSummaryTab.js:464` builds `facilityStockMap`, and at `:477`:

```js
if (stockEntryType === "ISSUED") {
  const status = stock.status || "";
  if (status === "REJECTED") {
    // Rejected dispatch: stock came back, net zero
  } else {
    // ACCEPTED or IN_TRANSIT: stock physically left sender
    if (stock.senderId) { map[stock.senderId][pvId] -= qty; }
    // ACCEPTED only: receiver gained stock
    if (status === "ACCEPTED" && stock.receiverId) { map[stock.receiverId][pvId] += qty; }
  }
}
```

The sender is debited on `ACCEPTED` **or** `IN_TRANSIT`; the receiver is credited on `ACCEPTED`
**only**. The same asymmetry applies to `RETURNED`.

Every web creation path writes `status: "IN_TRANSIT"`. Acceptance happens in the mobile app. So
wherever stock is dispatched from the web and never accepted in the app, balances only go down.

`RECEIPT`, `EXCESS` and `LESS` entries are skipped entirely as duplicates of `ISSUED`/`ACCEPTED`,
removing another source of credit. The map reaches the dialog at `StockSummaryTab.js:1024`.

### The asymmetry survives into the contract

This is the important point. §3.3 defines:

| Field | Counts |
|---|---|
| `totalReceived` | Accepted dispatches that came in, plus returns this facility accepted |
| `totalIssued` | Dispatches sent out, status **`ACCEPTED` or `IN_TRANSIT`** |
| `totalInTransitIn` | Dispatches on the way here, `IN_TRANSIT`, not yet accepted. **Not in any other total.** |

with `available = totalReceived − totalIssued − totalReturned`. Outgoing in-transit still debits;
incoming in-transit still does not credit. The same facility produces the same negative:

```
1,500 received, still IN_TRANSIT, never accepted  → totalReceived    = 0
1,400 dispatched onward                           → totalIssued      = 1400
                                                    totalInTransitIn = 1500
available = 0 − 1400 − 0 = −1400
```

What changes is that the number becomes **explicable** — `totalInTransitIn` sits beside it and says
where the stock went — and that the contract mandates how to present it.

### The fix in this branch — clamp and explain

Never show the negative. `CommodityShipmentPopup.js` clamps it to 0 at all three validation
sites — Add, auto-add on submit, and the re-validation loop:

```js
const raw = warehouseStock[productVariantId] || 0;
const available = raw < 0 ? 0 : raw;
if (qty > available) {
  newErrors.quantity = stockErrorFor(productVariantId, available);
}
```

> **Changed on 31 December 2026.** This first refused with "available stock could not be
> verified". Contract v5 §3.3 states that `balance` can legitimately be below 0, and §6 gives
> the expected behaviour as a test case: show 0, show what is on the way, block the shipment.
> A negative is a known figure, not a failed measurement, so the old wording described the
> wrong problem — and collided with `HCM_STOCK_CHECK_FAILED`, which is the real
> "could not be checked" case. See `commodity-management-api-migration.md` §12.2.

The auto-add path at `:260` also had a separate bug, fixed at the same time. It read:

```js
if (!isTopLevel && available > 0 && qty > available) {
```

`0 > 0` is false, so a facility with a genuinely **empty** balance skipped validation entirely and
auto-added any quantity. It only ever looked harmless because the re-validation loop caught the case
afterwards. Negative and zero are now handled separately.

> Note the ordering. `Math.max(0, available)` alone would not be enough either — showing a bare 0
> replaces an alarming wrong number with a quiet one and hides the reason.

### What the contract requires at migration

When available stock is below 0: **show 0, block the shipment, and show the quantity on the way.**

> Available: 0. On the way, not yet accepted: 1,500

Four more §3.3 rules for the shipment check:

- **Use `balance`** — since 31 December 2026 it is `totalReceived - totalIssued - totalReturned`,
  the same figure as the subtraction above. Before that date it omitted accepted returns.
- **Send the shipment's products in `termFilters`** — `"Data.productVariant.keyword": [...]` — so a
  needed product cannot be dropped by `productLimit`.
- **If the call fails, block and show an error.** Do not treat missing stock as 0 or unlimited.
- **Top-level users skip the check**, as today.

Call §3.3 with **50 facilities at a time**: `productLimit` allows 85 products at that page size but
only 21 at 200, and exceeding it sets `productsDropped`, which forbids shipping on that response.

### Still worth confirming

Whether the mobile app computes availability the same way. If the app credits only on `ACCEPTED`
while the console (after the decision) counts in-transit, the two will disagree — a different and
more confusing bug than this one.

---

## 7. Stale error message survives after Remove

> **Fixed in this branch.**

### Context

With no commodity selected and an empty item list, an error appeared naming a commodity that was not
there: "ITN - ITN: Quantity exceeds available stock (-1411)".

### How it occurred

The other half of issue [5](#5-ship-commodity-button-does-nothing-and-shows-no-error). The error was
set by an earlier click while the list was non-empty, and hidden by the render guard. Removing the
last item made `!shipmentItems.length && !selectedCommodity` true, so the **old** message became
visible — describing an item that had since been removed.

`handleRemoveItem` only filtered the array:

```js
const handleRemoveItem = useCallback((index) => {
  setShipmentItems((prev) => prev.filter((_, i) => i !== index));
}, []);
```

### The fix

`CommodityShipmentPopup.js:219-225` now clears both item error keys on removal, and
`handleAddCommodity` at `:215` clears `itemStock` alongside the keys it already cleared.

---

## 8. "Please select a commodity" when one is already added

> **Fixed in this branch.**

### Context

The dialog has an entry row (Commodity dropdown + Quantity + Add) above a table of added items.
After clicking Add the dropdown resets, but a quantity typed afterwards stays in the field. Clicking
Ship Commodity then reported "Please select a commodity" — even though the table below already held
a valid item.

### How it occurred

A leftover quantity with no commodity selected triggered the error regardless of what was already in
`shipmentItems`.

### The fix

`CommodityShipmentPopup.js:279`: a half-filled entry row is only an error when there is nothing else
to ship.

```js
} else if (!selectedCommodity && parseInt(quantity, 10) > 0 && !shipmentItems.length) {
```

> Worth a follow-up: clear the quantity field in `handleAddCommodity` alongside the commodity.
> `setQuantity("")` is already called — confirm it is not being repopulated by the
> `defaultCommodityId` effect.

---

## 9. Both Accept and Reject show "Updating…"

> **Fixed in this branch.**

### Context

In Pending Returns, each row has Accept and Reject buttons. Clicking either turned **both** labels
into "Updating…".

### How it occurred

`updatingIds` was a `Set` of stock IDs. It recorded *that* the row was busy, not *which action* was
chosen, so both buttons read the same flag.

Cosmetic, but it removed the user's confirmation of which action they took — which matters on a
screen where accept and reject are opposites and the row disappears afterwards.

### The fix

`updatingIds` is now a `Map` of `stockId → "accept" | "reject"`:

- `PendingTransactionsTab.js:29` — `useState(() => new Map())`
- `:225` — `new Map(prev).set(stockId, action)`
- `:316` — delete from a `Map` copy
- `:417` — each button checks its own action

Both buttons stay disabled while either is in flight; only the label becomes specific.

---

## 10. Missing localisation codes

> **Needs seeding** — outside this repository; see below.

### Context

Buttons and toasts in Pending Returns display raw codes instead of text.

### How it occurs

Three codes used by `PendingTransactionsTab.js` are not seeded in the `hcm-campaignmanager` module.
Checked against `https://unified-qa.digit.org/localization/messages/v1/_search` for all 23 codes the
tab uses, across `en_MZ`, `fr_MZ` and `pt_MZ`: 20 present, 3 missing in all three locales.

| Code | Status |
|---|---|
| `HCM_UPDATING` | Missing in en_MZ, fr_MZ, pt_MZ |
| `HCM_STOCK_UPDATE_FAILED` | Missing in en_MZ, fr_MZ, pt_MZ |
| `HCM_STOCK_RECORD_NOT_FOUND` | Missing in en_MZ, fr_MZ, pt_MZ |

### Currently what happens

The raw code shows on screen — e.g. a button reading `HCM_UPDATING`.

### Solution

Seed the codes in `hcm-campaignmanager` for all three locales. No frontend change:

```json
{
  "messages": [
    { "code": "HCM_UPDATING", "message": "Updating…", "module": "hcm-campaignmanager", "locale": "en_MZ" },
    { "code": "HCM_STOCK_UPDATE_FAILED", "message": "Could not update the stock record. Please try again.", "module": "hcm-campaignmanager", "locale": "en_MZ" },
    { "code": "HCM_STOCK_RECORD_NOT_FOUND", "message": "This stock record could not be found. It may have already been actioned.", "module": "hcm-campaignmanager", "locale": "en_MZ" }
  ]
}
```

`HCM_STOCK_CHECK_FAILED` covers the case where the §3.3 call itself fails. A negative balance is
**not** that case: since contract v5 it is clamped to 0, so no separate key is needed for it.

### Codes the migration will add

§5 of the contract lists seven more. With the two from issue
[4](#4-new-shipments-do-not-appear-until-refresh), all need seeding before the migration ships:

| Code | English | From |
|---|---|---|
| `HCM_DATA_LOAD_FAILED` | Data could not be loaded. | §2.4 — with a Retry action |
| `HCM_PRODUCTS_DROPPED` | Some products are not shown. Some facilities may be missing. | `productsDropped`, `facilitiesDropped`, `facilityScopeComplete: false` |
| `HCM_NO_MEASURES_MATCHED` | Stock records have no entry type or status, so totals cannot be shown. | `noMeasuresMatched` — show this, never zeros |
| `HCM_RETURN_ALREADY_ACTIONED` | This return has already been accepted or rejected. | §4.1 `INVALID_STOCK_STATUS_CHANGE` |
| `HCM_STOCK_CHECK_FAILED` | Available stock could not be checked, so the shipment is blocked. | §3.3 — stock check call failed |
| `HCM_AVAILABLE_WITH_IN_TRANSIT` | Available: {0}. On the way, not yet accepted: {1}. | §3.3 — the negative-stock clamp |
| `HCM_SHIPMENT_SYNCING` | Syncing — this may take up to a minute. | issue 4 |
| `HCM_SHIPMENT_SYNC_TIMEOUT` | The change is saved, but the list does not show it yet. | issue 4, §3.1 |

`HCM_DATA_LOAD_FAILED` matters most of these. §2.4 is emphatic that a refused query must never
render as 0 or "no data found".

### Notes for whoever seeds the translations

- `pt_MZ` in this module currently uses **Brazilian** Portuguese (`Estoque`, `registros`,
  `aplicativo`) rather than European/Mozambican forms. Worth deciding deliberately rather than
  inheriting by accident.
- `fr_MZ` leaves "stock" untranslated throughout. Consistent, but confirm it is intended.

French and Portuguese versions need a native speaker — machine translation of UI microcopy in a
clinical supply chain is not worth the risk.

---

## 11. A pending return could be actioned twice

> **Fixed in this branch**, by cherry-picking `00eef93dc7`.

### Context

In Pending Returns, a user could click Accept and then immediately click Reject on the same row.
Both writes went through, and only the last one was stored.

### How it occurred

Three causes together:

1. Row visibility derived purely from server data, so the row stayed on screen after an action.
2. The refetch 2 seconds later raced the Elasticsearch indexing pipeline and still reported the
   record as pending.
3. The in-flight guard read batched React state, so two clicks in the same tick both saw a stale
   value.

### The fix

- A `lockedIdsRef` ref — not state — in `PendingTransactionsTab.js:37`, so the duplicate check is
  immediate rather than batched.
- An `actionedStockIds` set held in `CommodityDashboard.js:414` — in the dashboard rather than the
  tab, because the tab unmounts on every tab switch and would forget them.
- The tab hides actioned rows immediately; an effect clears an ID only once the index confirms a
  non-pending status, so the server becomes the source of truth again.
- The lock is released on failure so the user can retry.

### Remaining gaps

- The `HCM_TOTAL_PENDING` tile is computed independently in `TransactionSummaryTab.js` from that
  tab's own `tableData`, not from the actioned-ID set, so it still lags behind the list.
- Unmounting mid-request resets `lockedIdsRef`, leaving a short window.
- Two browser tabs, or two users, can still race each other. **The contract closes this**: §4.1 adds
  a re-read before updating, proceeding only if the status is still `IN_TRANSIT`, plus a new
  `INVALID_STOCK_STATUS_CHANGE` error for when the backend catches it first. Match error codes with
  "contains" — the stock service can join several codes into one string.

---

## 12. Three screens crashed on an identifier that was never declared

> **Status: fixed.** All three found and fixed on 31 December 2026. The first was reported by
> backend; the other two came out of auditing for the same class.

### Context

JavaScript gives no warning for a reference to a name that does not exist. The code parses, the
bundle builds, and the failure arrives at runtime as a `ReferenceError` the moment that line is
reached — taking the whole React subtree with it.

### How it occurred

Three separate cases, two of them the same mistake:

| Where | Reference | When it fired |
|---|---|---|
| `NewShipmentPopup.js` | `seen` — the memo declares `seenIds` and `seenNames` | Campaign with no delivery rules, so the MDMS fallback runs |
| `BulkStockUpload.js` | `seen`, identical defect on the same fallback path | Same condition |
| `CommodityDashboard.js` | `useStockIndexSync`, used but never imported | **Every mount of the dashboard** |

The first two sit on a fallback branch that only runs for a campaign whose delivery rules are
not configured yet, which is why normal testing never reached them. The third is in the
component body and ran unconditionally: the dashboard could not render at all.

### Why the existing check did not catch it

A TypeScript pass over the module had been reporting no undeclared identifiers. It was not
checking. The TypeScript version pinned in this repository cannot parse the type definitions the
imports pull in, so it stopped at those syntax errors and skipped the semantic pass — on **55 of
62** files, while exiting as though the module were clean.

Re-run as a scope analysis over the parsed syntax tree, all 62 files were examined and all three
references appeared immediately.

### The fix

The two `seen` sites now use `seenIds` and `seenNames`, mirroring the dedup the delivery-rules
branch already does. `CommodityDashboard` imports `useStockIndexSync`.

### Worth keeping

A check that cannot fail is worse than no check: it was cited as evidence the module was clean.
Any future "no problems found" from a tool needs a control case proving the tool would have
spoken up.

---

## What needs to be done

### Done in this branch

Issues 5, 6 (clamp), 7, 8, 9, 11, 12. See
[What changed in this branch](#what-changed-in-this-branch).

### Next — Phase 1, READY items

No new backend work needed; the dashboard service on dev already supports these.

- Cursor paging in `ReusableTableWrapper.js` — Next/Previous with a token stack, no last-page
  button, no page numbers
- Pending Returns list with the READY `termFilters`, and accept/reject with the §4.1 re-read
- Error handling per §2.4, including `queryFailed` and the `apiVersion` check
- Remove the `/stock/v1/_search` fallback
- Issue [4](#4-new-shipments-do-not-appear-until-refresh) — poll-by-id

Pending Returns first: smallest tab, strict subset, entirely READY, confirmed field failure.

### Then — Phase 2, NEW items

Build against the example responses in §3 now; integrate when the chart configuration lands on dev.
Tiles (§3.2), commodity cards and shipment checks (§3.3), Stock Summary List (§3.4), own-facility
filter and search (§3.1).

### Before release

- The blocking product decision on issue [6](#6-available-stock-shows-a-negative-number)
- Product sign-off on the deliberate regressions in
  [Backend changes](#backend-changes-the-api-contract)
- Seed the localisation codes in issue [10](#10-missing-localisation-codes)
- **Reword `HCM_TOTAL_ACCEPTED`** to "Dispatches accepted" in all three locales. Backend asked
  for this on 31 December 2026, because the figure excludes accepted returns. It is a seeded
  message, not a string in the code — hardcoding the English would break `fr_MZ` and `pt_MZ`.
- Diff our breadth-first facility derivation against §3.4's output on one real campaign
- Smoke test `termFilters` with a non-existent product id — confirm zero rows, not all rows

---

## Open questions

### Answered by the contract

| Question | Answer |
|---|---|
| What is the real Elasticsearch lag? | 30–60 seconds (§4.1). Sets the 60-second polling timeout. |
| Is `clientReferenceId` available for matching? | No. Not every version of the indexing service writes it; filtering on it returns `400`. Poll by `Data.id.keyword` instead. |
| Which balance formula is correct? | Moot — `utils/stockDataProcessor.js` is deleted and balance comes from the backend. |

### Answered (31 December 2026)

**Where did `-1411` come from — the in-transit asymmetry or truncation?** The asymmetry, not
truncation. It came from the **old browser arithmetic**, which credited a receiver only on
`ACCEPTED` — the `totalAccepted - totalIssued - totalReturned` shape listed as the third of the
three competing definitions above. A store that issued 1,411 units and had all of them returned
and accepted scored `issued = 1411`, `accepted = 0`, giving exactly `-1411`, where the stock had
in fact come back.

The server's `balance` field carried the same defect until 31 December 2026, when backend changed
it to `totalReceived - totalIssued - totalReturned`. The console now reads that field instead of
subtracting by hand.

> **Earlier note corrected.** We briefly recorded that the −1411 *was* the server's `balance`.
> It was not: no screen has ever displayed that field. The two formulas shared a defect; the
> figure came from the browser. See `commodity-management-api-migration.md` §11.1.

The campaign, store and product behind the original sighting are not recorded — only the product
(ITN) is known.

### Still open

1. **Can a facility ship stock that is on the way but not yet accepted?** Undecided, but **no
   longer blocking.** Backend's interim rule (31 December 2026): build to contract §3.3 —
   in-transit stock is not available, the shipment is blocked, and `totalInTransitIn` is shown as
   on the way. That is already what the code does, and a later "yes" adds one term to the formula.
   A supply-chain owner is still needed for the permanent answer.
2. **Does the mobile app calculate availability the same way?** If the app credits only on
   `ACCEPTED` while the console counts in-transit, web and app will disagree.
3. **Did the MC date filter actually help?** Issue [3](#3-the-date-range-filter-does-nothing) shows
   it cannot have. If MC improved, the cause is still unidentified.

### Dev — unblocked (31 December 2026)

Both blockers are cleared. Integration testing can run.

- **The commodity chart configuration** is merged. The dashboard loads on dev, new shipments,
  accepts and rejects appear, and records carry province, district and village.
- **Test campaigns are available:** `CMP-2026-12-11-008181` (12,240 records — proves issue
  [1](#1-10000-record-cap-on-the-dashboards-data) is fixed) and `CMP-2026-12-16-008192`
  (10 records). Expected figures for both are in section 6 of the contract.

Still unverified: the >10,000 walk has not actually been run against
`CMP-2026-12-11-008181` yet.
