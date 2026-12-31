# Commodity Management — migration to the getChartV2 API contract

**Branch:** `FEATURE/HCMPRE-4876` · **Base:** `81cd372493` · **Contract:** *Commodity Management: API Contracts for the Console*, v5 (31 December 2026), `apiVersion` 3. The v4 corrections of 30 December 2026 are recorded in §7; what v5 changed is in §12.

This document records what the backend team built, what we changed in the console to
use it, and what each change actually fixes. It is the companion to
[`commodity-management-issues.md`](./commodity-management-issues.md), which describes
the defects themselves.

---

## 1. Why this migration exists

Every Commodity Management screen worked the same way: load **all** stock records for
the campaign in one call, then filter, count, sort and paginate them in the browser.

That design has a hard ceiling. The search store refuses to return results past
`index.max_result_window`, which is 10,000 by default. Beyond that point the screens did
not fail — they went **quietly wrong**. The tiles counted a truncated array. The tables
paged through a truncated array. Nothing told the user that two thirds of their campaign
was missing, because from the console's point of view the data simply was not there.

A second, smaller problem compounded it. The stock write path is
`stock service → Kafka → transformer → search index`, which lags **30–60 seconds**
(contract §4.1). The console treated that lag as an error — the user shipped 97 records,
the list did not show them, and the only fix was a manual refresh.

The contract moves filtering, counting, sorting and paging to the server, and gives us a
defined way to tell *"nothing matched"* apart from *"the query was refused"*.

---

## 2. What the backend built, and what we did with it

Every screen uses one endpoint, `POST /dashboard-analytics/dashboard/getChartV2`, with
chart `commodityFacilityStockBalance`. What differs between screens is which request
block is populated.

| # | Backend change (contract §) | What the console now does | What it fixes |
|---|---|---|---|
| 1 | **Cursor pagination** — `pagination.searchAfter` + `nextPageToken` (§3.1) | `useStockRecords` keeps a stack of page tokens and walks forward and back | Removes the 10,000-row ceiling entirely. A campaign of any size pages correctly. |
| 2 | **Server-side `termFilters`** (§3.1) | Each screen sends its own filter set — e.g. Pending Returns sends `stockEntryType: RETURNED`, `status: IN_TRANSIT` | The browser no longer filters a truncated array, so filters apply to the whole campaign |
| 3 | **Server-side `searchText`**, now including `nameOfUser` (§3.1) | Search is debounced 400 ms and sent with the query | Search covers every matching record, not only the loaded page |
| 4 | **A fixed list of sortable fields** (§3.1) | `SORT_FIELDS` in `commodityApi.js`; a column with no backing field refuses to sort rather than sorting one page | Sorting is campaign-wide and honest. A column that cannot sort correctly no longer pretends to. |
| 5 | **`transactionCounts` block** (§3.2) | `useTransactionCounts` asks the server for the tile figures | Tiles count the whole campaign instead of the loaded array |
| 6 | **`stockSummary` balances** (§3.3) | `useFacilityBalances` returns the server's `balance` | One availability figure, defined by the server. Until 31 December 2026 `balance` omitted accepted returns, so the console subtracted by hand; backend has since corrected the formula (§11.1). |
| 7 | **`totalInTransitIn`** added to §3.3/§3.4 *(added at our request)* | Surfaced next to availability | The user can see stock that is on the way, so "0 available" stops looking like a data error |
| 8 | **Facility stock list** (§3.4) | `useFacilityStockList`, with its own cursor | Stock Summary List no longer derives facilities in the browser |
| 9 | **`customData.apiVersion`** *(added at our request; 3 since 31 December 2026)* | `readChartResponse` refuses anything below 3 | An old backend silently drops every new field. We now show "could not load" instead of rendering a response that is quietly missing its filters. |
| 10 | **400 with a typed error code** *(added at our request)* | `BAD_REQUEST_CODES` distinguishes our bug from a transient fault | A malformed request no longer renders as an empty table. Retry is offered only where retrying can help. |
| 11 | **`completeness.<ds>.queryFailed`** (§2.4) | Rendered as a failure state, never as 0 | **The core fix.** A refused query is no longer indistinguishable from "no data". |
| 12 | **`Data.id.keyword` term filter** (§3.1) | `useStockIndexSync` polls by record ID until the write appears | Replaces the fixed 2-second refetch that raced the indexing pipeline and lost |

### Declined, and why it does not block us

We asked for `clientReferenceId` as a filterable field so the console could find a record
it had just written without knowing the server-assigned ID. The backend declined: not
every indexing-service version writes that field, so filtering on it returns
`400 INVALID_REQUEST_FIELD`. We use `Data.id.keyword` instead, which means the write path
must capture `r.id` from the create response. `useBatchStockCreation.js` currently
discards it — that is tracked in §6 below.

---

## 3. What we built

### Data layer (new)

| File | Responsibility |
|---|---|
| `src/utils/commodityApi.js` | Request building, the §2.4 failure ladder, response decoding, record mapping, the sort and term field lists, product and facility limits |
| `src/hooks/useCommodityChart.js` | Base hook over `getChartV2`; keeps the response envelope intact so callers can read `completeness` |
| `src/hooks/useStockRecords.js` | §3.1 record lists with cursor paging |
| `src/hooks/useTransactionCounts.js` | §3.2 tile figures |
| `src/hooks/useFacilityBalances.js` | §3.3 availability, in-transit, and the negative-balance clamp |
| `src/hooks/useFacilityStockList.js` | §3.4 facility stock list |
| `src/hooks/useStockIndexSync.js` | Polls the index by record ID until a write is visible |

### UI (new)

| File | Responsibility |
|---|---|
| `src/components/CommodityManagement/CursorPagination.js` | Previous / Next / range / page size. No page numbers, no last-page button. |
| `src/components/CommodityManagement/CommodityDataState.js` | Renders the §2.4 failure states; also exports `CommodityDataWarnings` for partial results |

### Changed

| File | Change |
|---|---|
| `ReusableTableWrapper.js` | Opt-in `cursorPagination` and `onExport` props. Existing callers are untouched, which is what lets the tabs migrate one at a time. |
| `PendingTransactionsTab.js` | Fully migrated to §3.1; accept/reject now polls the index |
| `TransactionSummaryTab.js` | Tiles on §3.2, list on §3.1 with facility scope as `facilityFilter` role `ANY` |
| `StockSummaryTab.js` | Cards on §3.3, Transaction List on §3.1 (role `SENDER`, `ISSUED`), Stock Summary List on §3.4. The BFS that derived child facilities in the browser is gone. |
| `CommodityDashboard.js` | Passes `campaignNumber` to the migrated tab; the "already actioned" bookkeeping no longer reads the campaign-wide array |
| `CommodityShipmentPopup.js` | Stock validation fixes (see §4) |
| `i18nKeyConstants.js` | New keys for pagination, failure states, index sync and stock verification |

---

## 4. Shipment dialog fixes (independent of the contract)

These were found while reading the validation path and do not depend on any backend change.

- **A negative available balance was compared against the entered quantity as if it were
  a real number.** A negative balance is never a real quantity; it means the figure could
  not be verified. The dialog now says so instead of silently allowing or blocking a shipment
  on a meaningless comparison.
- **The auto-add path guarded on `available > 0`.** With a balance of exactly zero that
  test is false, so validation was skipped entirely and the item was added unchecked.
- **Stale item errors survived adding and removing rows.** They are now cleared with the rows.
- **Accept and Reject shared one pending flag**, so acting on either disabled both buttons.
  Each now tracks its own action.

---

## 5. Decisions worth knowing when reviewing

**Cursor paging removes "jump to page N".** This is not an oversight. `searchAfter` can only
step forward from a known position; there is no way to address page 7 without walking pages
1–6. The footer therefore shows Previous, Next and a range.

**Export walks the cursor; it never writes a partial file.** Under cursor paging there is no
single call that returns a whole list, so `useCommodityExport` pages to the end itself — 5,000
rows a page for record lists, 200 facilities a page for §3.4 — passing the same filters, sort
and search the table is showing. If any page fails the export fails and writes nothing: a short
file that looks complete is worse than no file, because the user cannot tell the difference.

**Pending Returns deliberately sends no date filter.** `createdTime` comes from the mobile
device's clock. A phone a few days out would push a return outside the selected window and
off the screen — a pending return that nobody can action. Every other screen filters on
`Data.createdTime` via `rangeFilters`; `requestDate` does not filter stock data at all (§2.1).

**Settlement is confirmed by polling, not by absence.** The Pending Returns query filters to
`status: IN_TRANSIT`, so a settled record simply stops appearing. Absence is not proof — a page
that momentarily omits a row would un-hide a row the user had already actioned, which is the
exact double-action bug this branch fixes. The index-sync poll queries by `Data.id.keyword`
with no status filter, so it can confirm settlement positively.

**A negative balance is shown as a dash, not a number.** Availability is
`totalReceived − totalIssued − totalReturned`, and it goes negative when a facility ships
onward before accepting its own incoming stock. A deficit is not a quantity of stock, so
rendering it as one is what made a facility appear to hold −1411 units. The cards and the
Stock Summary List show `—`; `totalInTransitIn` sits beside it so the gap is explicable.

**§3.4 pages count facilities, not rows.** One facility with three products is three table
rows, so the usual "showing 1–10 of N" arithmetic would describe a wider span than the page
it labels. That table supplies its own range label, counted in facilities.

**§3.3 caps at 200 facilities and reports it.** The contract allows 1–200 facility IDs per
call. React cannot call a hook per chunk, so rather than silently trimming the list the hook
returns `facilitiesDropped` and the UI says the figures are partial.

---

## 6. Not done yet

Migration is incremental by design: `cursorPagination` is opt-in, and the dashboard passes
both the old array and the new `campaignNumber` during the transition.

| Screen / task | Status |
|---|---|
| Pending Returns (§3.1) | **Done** |
| Transaction Summary (§3.2 tiles + §3.1 list) | **Done** |
| Stock Summary (§3.3 cards + §3.1 list + §3.4 facilities) | **Done** |
| Ship / New Shipment stock check (§3.3) | **Done** |
| `useBatchStockCreation.js` — capture `r.id` | **Done** |
| `CommodityDashboard.js` — stop loading every record | **Done** |
| Paginated export (§5) | **Done** |
| Delete `stockDataProcessor.js` and the `/stock/v1/_search` fallback | **Done** |
| Contract corrections of 30 December 2026 (§7 below) | **Done** |

Nothing loads a whole campaign any more. `useStockData`, `useKibanaStockSearch`,
`useStockSearch` and `stockDataProcessor` are deleted, and `useStockData` is no longer
exported from the module's hook registry.

### Before release

- **Seed the new localisation keys** in `en_MZ`, `fr_MZ`, `pt_MZ`. French and Portuguese need
  a native speaker. Added by this work:
  `HCM_PAGINATION_PREVIOUS`, `HCM_PAGINATION_NEXT`, `HCM_PAGINATION_RANGE`,
  `HCM_DATA_LOAD_FAILED`, `HCM_RETRY`, `HCM_PRODUCTS_DROPPED`, `HCM_NO_MEASURES_MATCHED`,
  `HCM_STOCK_CHECK_FAILED`, `HCM_AVAILABLE_WITH_IN_TRANSIT`, `HCM_RETURN_ALREADY_ACTIONED`,
  `HCM_IN_TRANSIT_IN`, `HCM_EXPORTING`, `HCM_EXPORT_FAILED`, `HCM_SHIPMENT_SYNCING`,
  `HCM_SHIPMENT_SYNC_TIMEOUT`. Three pre-existing keys are also unseeded: `HCM_UPDATING`,
  `HCM_STOCK_UPDATE_FAILED`, `HCM_STOCK_RECORD_NOT_FOUND`.
- **Dev test campaigns are now available** (backend, 30 December 2026):

  | Campaign number | What it is | Use it for |
  |---|---|---|
  | `CMP-2025-09-18-006990` | Large — 16,420 stock records. Old test data, so some record ids repeat. | Cursor paging past the old 10,000 ceiling; §5 export. |
  | `CMP-2026-07-19-007743` | Small — 3 shipments. | Tiles (§3.2), cards (§3.3), both lists (§3.1, §3.4). |

- **Known dev limitation:** a new shipment or an accepted return *is* saved, but does not appear
  on the dashboard. Backend will say when that is corrected. So on dev, the index-sync poll in
  Pending Returns and the shipment flow will always run to their 60-second timeout and show
  `HCM_SHIPMENT_SYNC_TIMEOUT`. That is the dev environment, not a defect in this code — it is
  exactly the state the poll was written to report rather than hide.

### Needs product sign-off

The contract makes some current behaviour impossible to keep. These are deliberate and need
a decision, not a bug report:

- Search narrows from "any visible text" to a named set of fields.
- Stock Summary List becomes fixed A–Z with no sort control.
- Type and Boundary lose sorting in record lists.
- "Created by" sorts by `nameOfUser`, so rows showing a login name instead of a display name
  sort last in **both** directions.
- Users with no facility of their own lose the commodity cards.

### Product decision — no longer blocking

Contract §6: **can a facility ship stock that is on the way but not yet accepted?** The decision
is still open, but backend has given an interim rule (31 December 2026): build to contract §3.3
as written — stock in transit does **not** count as available, the shipment is blocked, and
`totalInTransitIn` is shown alongside as on the way. If the answer later turns out to be yes,
the only change is adding `totalInTransitIn` to the formula.

This is already what the code does, so nothing was blocked and nothing had to change. See §11.3.

### Open data check — cause now identified

The −1411 availability figure seen in the field is **explained**, by reading the aggregation
rules rather than the data: it is what the server's own `balance` field returns for a facility
that has had stock returned to it. Neither a frontend calculation error nor transformer
truncation. The derivation is in §11.1.

Confirming it against `CMP-2025-09-18-006990` is still worth doing, but it is now a
confirmation rather than an investigation.

---

## 7. Contract corrections of 30 December 2026

Five points the backend team corrected after v4 was published. Each one changes what the
console must do, so each is listed with what the document used to say, what is true now, and
what changed in code.

### 7.1 Accepting or rejecting a return: the error name is in the message, not the code

`/stock/v1/_update` sets `Errors[0].code` to `VALIDATION_ERROR` for **every** failure. The name
that distinguishes one failure from another is written into the *text* of `Errors[0].message`,
as `errorCode=SOMETHING`.

| Name in the message | What happened |
|---|---|
| `INVALID_STOCK_STATUS_CHANGE` | The return was already accepted or rejected. |
| `MISMATCHED_ROW_VERSION` | Somebody changed the return after this screen loaded it. |

Both mean the row on screen is stale, so both show **"This return was already updated"**
(`HCM_RETURN_ALREADY_ACTIONED`) and refresh the list.

**Code:** `stockWriteErrorCode()` and `isStockAlreadyActioned()` in `src/utils/commodityApi.js`;
the `catch` in `handleAction` in `PendingTransactionsTab.js`. On a conflict the id stays in
`lockedIdsRef` — retrying would write the same stale row again — and the row is hidden and the
list refetched. Only a genuine failure unlocks for retry.

This is specific to the stock write endpoint. getChartV2 (§2.4) does put its code in
`Errors[0].code`, and `errorCodeOf()` still reads it there.

### 7.2 Stock Summary List: `page` is mandatory

Without `page`, the facility list does not come back — not an error, just an empty answer. Send
it even when there is nothing to put in it: `"page": {}`.

**Code:** already satisfied at both call sites (`useFacilityStockList.js`,
`useCommodityExport.js`), which always send `page: { size: … }`. A comment now says why neither
may drop it.

### 7.3 Stock Summary List: `nameOfUser` can be null

For a staff row, show `nameOfUser`; when it is null, show `facilityName`, which is that
person's **login name**.

**Code:** `resolveName()` in `StockSummaryTab.js` had the precedence the wrong way round — it
checked `facilityName` before `nameOfUser`, so a staff member who *did* have a display name was
shown their login name. Order is now facility API name → `nameOfUser` → `facilityName` → id.
The cell shows the login name on its second line when it differs from the name on the first,
and the id otherwise, so no name is announced twice.

### 7.4 Transaction List inside Stock Summary: no `facilities[]` block

That list does not return `facilities[]`. The receiver's name comes from each record's own
`transactingFacilityName` and the boundary from its own `boundaryHierarchyCode`.

**Code:** the boundary went through `facilityBoundaryHierarchyMap`, which keeps the first
occurrence per facility id and could therefore answer with a *different* transaction's
boundary. `boundaryDisplayFromCode()` now reads the record's own code; the map is only a
fallback for rows that carry none.

Chasing this down turned up a second, worse version of the same problem. `mapStockRecord()`
swaps sender and receiver depending on direction — on a `RECEIVED` row the *transacting*
facility is the sender — but the two names were not swapped with them. Any screen reading
`facilityName` as "the sender" therefore labelled every inbound row with the wrong end's name.
`mapStockRecord()` now emits `senderName` and `receiverName` alongside `senderId`/`receiverId`,
derived together so they cannot disagree, and all three lists read those.

A shared `resolveTransactionName(lookup, embedded, id)` now resolves every end of every
transaction in one order: facility API name → the record's own name → the id. Transaction
Summary and Pending Returns previously had no fallback at all and printed a raw UUID whenever
the facility API had not been asked about an id — which, with no `facilities[]` block, is
every staff member and every facility outside the project scope.

### 7.5 `noMeasuresMatched` can come on the facility list too

Previously documented as a commodity-cards-only warning. It means the totals could not be
calculated. Show the same warning, and **do not show 0**.

**Code:** the warning was already wired up for this list. What was missing is that the table
still printed `0` in every total. All seven figure columns now render `—` when the flag is set,
and the balance cell drops its deficit styling, because an uncomputed total is not a deficit.
The §5 export gets its own flag back from `exportFacilityStock()` — it makes its own calls, so
the screen's flag would not be the right one — and writes dashes in the file for the same
reason: a column of zeros in a spreadsheet outlives any warning on screen.

---

## 8. The last screen reading getChartV2 without the ladder

Not a contract correction — a gap found by applying §2.4 consistently across the module.

`useWarehouseManagerSync`, which feeds the **Data Sync card**, calls two charts outside the
stock contract (`commodityWarehouseManagerTotal`, `commodityWarehouseManagerSynced`). It was
still reading `data?.responseData?.customData?.rawResponse || {}` and then coercing with
`|| 0` — so a refused query rendered as **"0 of 0 synced, 0%"**. That is precisely the
conflation §2.4 exists to remove, surviving in the one place the migration had not touched.

| | Before | Now |
|---|---|---|
| Decoding | `rawResponse \|\| {}` | `readChartResponse(..., { sentNewFields: false })` |
| Failure detection | an error only when **both** calls returned `undefined` | each call judged on its own |
| A failed figure | `0` | `null` → both tabs render `—` |
| `syncRate` | derived even when one call failed | `null` unless both succeeded |
| Card on failure | silently showed zeros | shows dashes |

`sentNewFields: false` because these two calls send none of the fields the contract added;
the `apiVersion` rung would otherwise condemn every response they give.

One supporting change in `readChartResponse`: the `queryFailed` check now scans **every**
dataset in the `completeness` block instead of only `stockBalanceTransformer`. Charts outside
the stock contract report completeness under their own dataset name, so looking for the wrong
key found nothing and read a refused query as a clean empty answer. For the stock charts,
which report one dataset, behaviour is unchanged.

---

## 9. Boundary column fixes (31 December 2026)

Backend confirmed the dev environment now indexes new writes — shipments, accepts and
rejects all appear on the dashboard — and that records carry province, district and village.
Two problems with the Boundary column came with that.

### 9.1 The column showed a code, not a name

It read `BOUNDARYTEST138_NI_01_01_ALIERO` where it should read `Aliero`.

The name comes from the localisation store via `t(code)`. When that store is not loaded,
`t()` hands the code straight back. `Module.js` cannot load it, because the store name depends
on the campaign's `hierarchyType`, which is unknown until the project is fetched.

`NewShipmentPopup` was loading it for itself — the one screen that showed real names.
`CommodityDashboard` now does the same, once, so all three tabs benefit:

```js
Digit.Services.useStore({
  stateCode, language, modulePrefix: "hcm",
  moduleCode: [`boundary-${hierarchyType}`],
});
```

### 9.2 A facility could show another facility's area

In the small campaign, RG Store Aliero 0027 showed **Aliero**; it sits in **Bagidara**.

The shared boundary map assigned each record's `boundaryHierarchyCode` to `facilityId`,
`senderId` **and** `receiverId`. A record's area belongs to its own `facilityId` only, so a
store that had *received* stock picked up the *sender's* area, and first-match-wins made it
stick.

Fixed in two parts:

- The Stock Summary List now takes the area from the §3.4 **`facilities[]`** block first.
  That is the only block that says where a facility itself is. Order is `facilities[]` → the
  row's own code → the shared fallback map.
- The fallback map no longer attributes a record's area to the other end of the transaction.
  It reads `facilityId` only.

The §5 export collects `facilities[]` across every page it walks and passes its own lookup to
the row mapper, so the file is not limited to the areas of the facilities on screen.

### 9.3 Test campaigns

| Campaign number | Records | Use for |
|---|---|---|
| `CMP-2026-12-11-008181` | 12,240 | Paging past 10,000; export |
| `CMP-2026-12-16-008192` | 10 | Tiles, cards, both lists |

Expected figures for both are in **section 6 of the contract**.

---

## 10. Sorting and filtering: the chart projection, verified

The one question reading the backend source could not settle. `RawQueryEnhancer.requireAllowed`
checks every caller-named sort, filter and search field against the chart's own `_source`
projection, and refuses an unlisted one with `400 INVALID_REQUEST_FIELD` — a code our ladder
classes as `BAD_REQUEST`, so the user gets a dead end with no Retry. The projection is not in
the service repository; it is provisioned from the settings repository. Until it was read, all
eight `SORT_FIELDS` were unverified.

It has now been read.

**Where it lives:** `egovernments/configs`, file
`egov-dss-dashboards/dashboard-analytics/ChartApiConfig.json`, key
`commodityFacilityStockBalance`, on the branch each environment reads — `UNIFIED-DEV`,
`UNIFIED-QA`, `UNIFIED-UAT`. The service reads the projection from the chart's `aggrQuery`
string (`Constants.JsonPaths.AGGREGATION_QUERY = "aggrQuery"`), which parses cleanly and
carries a 17-entry `_source` array — so the restriction is live, not bypassed.

An identical copy sits in `egovernments/health-campaign-config` on the `DEMO` branch, which is
where we first found it. That repository is not what the environments read; `egovernments/configs`
is. Confirmed by backend on 31 December 2026.

### Three rules that decide the match

These are not in the contract and are not obvious from the request shape:

- **`.keyword` is stripped before comparison.** `Data.id.keyword` is tested as `Data.id`. A
  projection never lists the `.keyword` subfield, so without this rule every sort field we
  send would be refused.
- **A trailing `*` is a prefix match.** A projection of `Data.*` would allow anything beneath it.
- **An empty, absent or unparseable projection imposes no restriction at all.** `projectedFields`
  catches the parse error, logs a warning and returns an empty set, and `requireAllowed` returns
  early on an empty set. A malformed chart config therefore fails *open*. That is in our favour,
  but it also means a passing result does not by itself prove the config is well-formed — here
  it was confirmed to parse, so the result below is real.

### Result

Every field the console sends, and every field the backend injects on its own behalf, resolves
against the projection. **22 of 22 pass, 0 refused.**

| Fields | Count | Outcome |
|---|---|---|
| `SORT_FIELDS` (§2.3 sorting) | 8 | all allowed |
| `TERM_FIELDS` (§2.3 term filters) | 5 | all allowed |
| `Data.createdTime` (§2.3 range filters) | 1 | allowed |
| `SEARCH_FIELDS` (injected by `searchText`) | 5 | all allowed |
| `facilityFilter` + `transactionCounts` internals | 5 | all allowed |

The projected fields:

```
Data.facilityId      Data.transactingFacilityId    Data.eventType
Data.physicalCount   Data.productVariant           Data.productName
Data.additionalDetails.stockEntryType              Data.additionalDetails.status
Data.campaignId      Data.facilityName             Data.transactingFacilityName
Data.id              Data.dateOfEntry              Data.createdTime
Data.nameOfUser      Data.userName                 Data.boundaryHierarchyCode
```

Two things this confirms in passing: `Data.boundaryHierarchyCode` is projected, so §9's
boundary work is in the configuration and not only in the code; and `requestQueryMap` is
`{"campaignNumber": "Data.campaignNumber.keyword"}`, which is what makes `requireCampaign`
treat `filters.campaignNumber` as mandatory — we always send it.

### What promotion needs

The chart entry is already present on all three environment branches, so **no configuration
change is needed** to promote. What is needed instead: the new **dashboard-analytics** and
**stock** builds must be deployed to QA and UAT before the page goes there. Without them the
service is the pre-contract version, every call fails the `apiVersion` rung of §2.4, and all
three tabs show the stale-backend message at once.

### `Data.userName`, confirmed

Backend confirmed `Data.userName` is the login name of the person who saved the record, and
that it should be the "Created by" login name — except in the Stock Summary List, where
`facilities[]` carries no `userName` and `facilityName` stays the fallback.

No change was needed: both record lists already read `row.userName` for the login line and
`nameOfUser` for the display line, and the Stock Summary List already falls back to
`facilityName`. The §7.3 rule stands, scoped to the facility list.

---

## 11. Backend answers of 31 December 2026

Seven answers to the questions in §10. Five needed no code change; one corrects a claim we
made; one is an open disagreement about a number on screen.

### 11.1 `balance` — objected to, fixed by backend, now adopted

**Backend first asked** that the page stop calculating and show the server's `balance`. We
objected, because at that point `balance` was `accepted - issued - returned` and a return
accepted back at its sender credited `RECEIVED` without `ACCEPTED`:

```java
new Rule("returnedReceivedCounterparty", FIELD_TRANSACTING_FACILITY,
         ENTRY_RETURNED, ACCEPTED_ONLY, null,
         Measure.RECEIVED);                 // RECEIVED only — not ACCEPTED
```

Every other inbound rule (`receivedIn`, `receivedCounterparty`) adds **both**. So accepted
returns reached `totalReceived` but never `totalAccepted`, and a store that had stock returned
to it read as still owing that stock.

**Backend fixed it** the same day. `StockSummaryAggregation` line 430 now reads:

```java
row.put("balance", received - issued - returned);
```

which is exactly what `availableFromRow` had been computing. Verified against the source on the
contract branch, and live on `unified-dev`.

**So the console now reads `balance`** in the commodity cards, the Stock Summary List and both
shipment checks. `availableFromRow` returns `row.balance` when it is a number and keeps the
subtraction only as a fallback for a response that omits the field. One definition, owned by the
server.

Negative values have not gone away and are still handled as before: clamp the display to a dash,
block the shipment, show `totalInTransitIn` alongside. On dev, `CMP-2026-12-16-008192` /
QA4812 Store Mixed Pair reads −1,225 (−1,270 before the fix).

#### A correction to what we claimed

We wrote that the −1411 "is what the server's `balance` returns". Backend rightly pushed back:
**no screen has ever displayed that field**, so it cannot be the origin. The accurate statement
is narrower:

- The −1411 came from the **old browser arithmetic**, which credited a receiver only on
  `ACCEPTED` — the `totalAccepted - totalIssued - totalReturned` shape listed as the third of
  three competing definitions in `DATA_FLOW.md` Part I.
- The server's `balance` *used to share that defect*, which is why adopting it then would have
  reproduced the figure. That reasoning held; the attribution did not.

The specific campaign, store and product behind the original −1411 are not recorded — the
sighting was a screen recording, and only the product (ITN) is known. Backend has offered to
trace it given those three values.

#### One risk worth noting

An older dashboard-analytics build still returns a `balance` field, with the old meaning, and
neither the field name nor `apiVersion` changes. The console therefore **cannot detect** a
stale backend and would display the old figures as though they were correct. This makes the
§11.7 deployment prerequisite load-bearing rather than procedural: QA and UAT must get the new
build before this page reaches them.

### 11.2 Null `clientReferenceId` — our report was wrong

We reported that `Collectors.toMap(Stock::getClientReferenceId, ...)` would throw on a null key
and fail the whole bulk request. It does not: `toMap` accepts a null key, and only a null
*value* throws. Backend tested a bulk request containing such records and only the offending
record was refused.

The real consequence is narrower and still worth knowing: **a return with no
`clientReferenceId` is not covered by the accepted/rejected check at all.** It can be actioned
twice without the server objecting. This is the reason to keep sending back exactly what
`/stock/v1/_search` returned rather than reconstructing the record — which the write path
already does.

### 11.3 Stock in transit — build to §3.3, no change needed

Interim rule while the product decision stays open: in-transit stock is not available, the
shipment is blocked, and `totalInTransitIn` is displayed as on the way.

Already implemented. `NewShipmentPopup` blocks when the requested total exceeds availability
and appends `HCM_AVAILABLE_WITH_IN_TRANSIT` when there is stock inbound;
`CommodityShipmentPopup.stockErrorFor` does the same for the per-product message. Adding
`totalInTransitIn` to the formula later is a one-line change in `availableFromRow`.

### 11.4 Same-status resend — confirmed intended

Re-sending the status a record already has succeeds silently; only the opposite action raises
`INVALID_STOCK_STATUS_CHANGE`. Backend confirms this is deliberate and that our handling is
correct: on the conflict we show "This return was already updated", keep the row locked and
refetch; on a silent success the refetch settles it.

### 11.5 `Data.userName` — confirmed, already correct

See §10. It is the login name of the person who saved the record, and both record lists already
use it. The Stock Summary List keeps `facilityName` because `facilities[]` carries no
`userName`.

### 11.6 Configuration — right repository, wrong one found first

The environments read `egovernments/configs`, not `health-campaign-config`. The chart entry is
identical in both and is already present on `UNIFIED-DEV`, `UNIFIED-QA` and `UNIFIED-UAT`, so
the §10 verification stands unchanged and no configuration work is needed.

### 11.7 Promotion prerequisite

Before this page goes to QA or UAT, the new **dashboard-analytics** and **stock** builds must be
deployed there. This is now the only environment-side dependency.

---

## 12. Contract v5 (31 December 2026) and the `apiVersion` 3 bump

Backend raised `apiVersion` to 3 because the meaning of `balance` changed, and reissued the
contract. Reviewing our implementation against v5 found four gaps; all four are fixed here.

### 12.1 `MIN_API_VERSION` is now 3

`readChartResponse` refuses anything below 3. This is what makes the `balance` change safe to
depend on: an older build answers with the same field names, the same shape and no error, so
the version number is the **only** thing that distinguishes the old meaning from the new one.
Without the bump a console pointed at a stale environment would have rendered old balances as
though they were current.

Calls that send none of the contract's new fields — the two warehouse-sync charts — stay exempt
via `sentNewFields: false`, because the server emits no `apiVersion` for them.

### 12.2 A negative balance now shows 0, not "could not be verified"

Previously, every shipment check treated a negative as a figure that could not be trusted and
refused with *"available stock could not be verified"*. That was a reasonable reading while the
console owned the arithmetic and a negative implied the sum was wrong.

It is wrong now. §3.3 states plainly that `balance` **can** be below 0 — "for example when
stock was sent out before the incoming stock was accepted" — and §6 gives the expected
behaviour as a test case: *shows 0, never a negative number, shows 1,500 on the way, shipment
is blocked*. The figure is not unknown; it is known and negative.

Saying "could not be verified" also collided with the genuine failure case, which has its own
message (`HCM_STOCK_CHECK_FAILED`, "available stock could not be checked"). Two different
situations were reaching the user as one sentence.

Both dialogs now clamp to 0 at every validation site — four in `CommodityShipmentPopup`
(add, auto-add, re-validation) and one in `NewShipmentPopup` — and `HCM_AVAILABLE_WITH_IN_TRANSIT`
continues to show what is on the way, so the zero stays explicable.

`HCM_STOCK_COULD_NOT_BE_VERIFIED` is now unused and has been removed from
`i18nKeyConstants.js`. It is one fewer key to seed.

The Stock Summary List still shows a dash for a negative rather than 0, which backend confirmed
on 31 December. The list reports a state; the dialog blocks an action. They are allowed to
differ.

### 12.3 The Data Sync card shows 0 instead of hiding

§4.3 asks for 0 when both counts are 0. The card was hidden in that case, which left the user
unable to tell "nobody has synced" from "the card did not load" — the same conflation §2.4
exists to remove, in the one place the earlier pass had reversed it. The failure case still
shows dashes.

### 12.4 Export retries a failed page three times

§5 requires that a failed page be re-sent with the same `searchAfter`, with the rows already
read staying valid, and that the export give up only after three tries — writing no file rather
than a short one. The walk aborted on the first failure, so one transient hiccup lost an entire
multi-page export.

`useCommodityExport` now retries up to three times with a 1s then 2s wait. `BAD_REQUEST` and
`STALE_BACKEND` are **not** retried: they describe the request or the deployed backend, so the
same call would fail identically three times and only delay the error the user needs.

### 12.5 Checked and already correct

| v5 point | State |
|---|---|
| §3.4 Next uses `nextPage` presence alone, §3.1 uses token **and** a full page | Two distinct rules, both right |
| `balance` used as sent, not recomputed | §11.1 |
| `page` always sent on §3.4, `facilityScope` always alongside | `useFacilityStockList` |
| `searchText` and `facilitySearchText` capped at 100 | Both |
| `stockDataProcessor.js` deleted | Gone |
| `productLimit` 85 / 42 / 21 by page size | `productLimitFor` |
| Tiles: `total` may exceed the other four | Documented, never asserted |

### 12.6 `LOST` and `DAMAGED` had no display text — closed

§3.1 says `status` can also be `LOST` (entry type `LOSS`) or `DAMAGED`. The status derivation
handled `ISSUED`, `RETURNED`, `RECEIPT`, `EXCESS` and `LESS`; anything else fell through to
`"N/A"`, so those records rendered with no status at all — in the transaction table, in the
stock table, and in the CSV export, which shares `statusDisplayMap`.

Left open at first because displaying them looked like it needed two new localisation keys, and
seeding is an external step. Backend settled it on 31 December 2026: show them as the fixed
words "Lost" and "Damaged", no seeding. Both are now tagged as errors, so they read as problems
rather than as ordinary movements. Test campaign: `CMP-2026-12-31-008202`.

---

## 13. Backend review of 31 December 2026

Backend reviewed the console against v5 and reported four defects. All four were real and are
fixed. Auditing for the *class* of one of them turned up two more.

### 13.1 The four they found

| # | Where | Defect | Effect |
|---|---|---|---|
| 1 | `TransactionSummaryTab`, `StockSummaryTab` | `LOST` / `DAMAGED` had no display text | Blank status on screen and in the export. §12.6 |
| 2 | `useCommodityChart` | in-flight test was `!error`, not `isFetching` | A failed call was reported as "no transactions" for ever |
| 3 | `useStockRecords` | `canNext` ignored the known total | Next stayed live on a full last page |
| 4 | `NewShipmentPopup` | undeclared `seen` on the MDMS fallback | `ReferenceError` for a campaign with no delivery rules |

### 13.2 Two more of the same kind

`NewShipmentPopup` failed on an identifier that was never declared — the memo declares `seenIds`
and `seenNames`. That is a whole class of defect, so we looked for the rest of it.

Our existing check could not have found any of them. The TypeScript version pinned in this
repository cannot parse the type definitions our imports pull in; it stops at the syntax errors
and skips the semantic pass, which it did on **55 of 62** files while reporting nothing. The
check had been passing without checking.

Re-run as a scope analysis over the parsed syntax tree, all 62 files were examined and two more
undeclared references appeared:

- **`CommodityDashboard` called `useStockIndexSync` without importing it.** It is imported in
  `StockSummaryTab` and `PendingTransactionsTab`, but not here. The call sits in the component
  body, so this threw on **every mount of the dashboard** — the screen could not render at all.
- **`BulkStockUpload` had the identical `seen` defect**, on the same MDMS fallback path.

The dashboard crash would have stopped browser testing at the first click.

### 13.3 One point that is not a code change

Backend asked for the `totalAccepted` tile's label to become "Dispatches accepted", since the
figure excludes accepted returns. The tile itself is unchanged and correct. The label is not a
string in the component: it is `t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TOTAL_ACCEPTED)`, rendered
through the message service at `StockSummaryTab.js:795` and `:1236`.

Writing the English in would break `fr_MZ` and `pt_MZ`. This is a change to the seeded message
for `HCM_TOTAL_ACCEPTED` in all three locales, which is the same external step as the other
keys. The key itself stays.

### 13.4 Confirmed as needing nothing

- The Data Sync card no longer counts removed managers — a backend change; the card reads what
  it is given. Example `CMP-2026-12-31-008203` (2 managers, 1 synced).
- "Synced" staying 0 on dev for managers who only save stock records is a dev setting, not a
  defect in the page.

### 13.5 Release step, restated

With `MIN_API_VERSION` at 3 the console refuses any older backend outright, by design. For QA
and UAT: **backend first, console last.**
