/**
 * Commodity Management - backend API contract (v5, 31 December 2026).
 *
 * Every commodity screen goes through POST /dashboard-analytics/dashboard/getChartV2
 * with the chart `commodityFacilityStockBalance`. One endpoint, one chart: what
 * differs per screen is only which block of the request is filled in.
 *
 *   §3.1  pagination + facilityFilter + searchText   -> record lists
 *   §3.2  transactionCounts: true                    -> the four tiles
 *   §3.3  stockSummary.facilityIds                   -> balances for known facilities
 *   §3.4  stockSummary.facilityScope                 -> facility list with balances
 *
 * This module owns the request shapes, the response envelope and the §2.4 error
 * ladder, so no component has to know about `stockBalanceTransformer` or where
 * `apiVersion` lives.
 *
 * Two rules worth knowing before changing anything here:
 *
 * 1. A refused query is not an empty list. The server can answer 200 with no
 *    rows because the search store turned the query down. Rendering that as
 *    "no data" is the bug this whole migration exists to remove, so every read
 *    goes through `readChartResponse` and nothing reads `rawResponse` directly.
 *
 * 2. An old backend answers in the same shape. It accepts the request, ignores
 *    the fields it does not know, and returns whole-campaign data that looks
 *    correct. `apiVersion` is the only thing that gives it away.
 */

export const CHART_URL = "/dashboard-analytics/dashboard/getChartV2";
export const VISUALIZATION_CODE = "commodityFacilityStockBalance";

/** Every block of customData is keyed by the dataset name. */
const DATASET = "stockBalanceTransformer";

/**
 * Responses below this came from a backend that silently ignored our NEW fields.
 *
 * Raised to 3 on 31 December 2026, when the meaning of `balance` changed. An
 * older build still answers with the same field names and no error, so the
 * version is the only thing that tells the two apart.
 */
const MIN_API_VERSION = 3;

/** §2.3 — the only date field. Never fall back to dateOfEntry. */
export const DATE_FIELD = "Data.createdTime";

/** §3.1 — sorting on anything outside this list must be turned off in the UI. */
export const SORT_FIELDS = {
  createdTime: "Data.createdTime",
  quantity: "Data.physicalCount",
  recordId: "Data.id.keyword",
  facilityName: "Data.facilityName.keyword",
  transactingFacilityName: "Data.transactingFacilityName.keyword",
  productName: "Data.productName.keyword",
  nameOfUser: "Data.nameOfUser.keyword",
  status: "Data.additionalDetails.status.keyword",
};

/** §2.3 — term filter paths used by the commodity screens. */
export const TERM_FIELDS = {
  stockEntryType: "Data.additionalDetails.stockEntryType.keyword",
  status: "Data.additionalDetails.status.keyword",
  transactingFacilityId: "Data.transactingFacilityId.keyword",
  productVariant: "Data.productVariant.keyword",
  recordId: "Data.id.keyword",
};

/**
 * How a failed call should be presented. §2.4 is emphatic that a refused query is
 * never "no data" — showing 0 rows for one of these is the bug this contract exists
 * to remove.
 */
export const FAILURE = {
  NONE: "NONE",
  /** Our request was malformed. A console bug to fix; retrying will not help. */
  BAD_REQUEST: "BAD_REQUEST",
  /** Transient — search store unreachable, tenant missing. Offer Retry. */
  RETRYABLE: "RETRYABLE",
  /** The search store refused the query. Empty list, but NOT "no data found". */
  QUERY_FAILED: "QUERY_FAILED",
  /** An old backend answered: facilityFilter/searchText were silently dropped. */
  STALE_BACKEND: "STALE_BACKEND",
};

/** §2.4 — 400s that mean we built the request wrong. */
const BAD_REQUEST_CODES = [
  "INVALID_PAGINATION",
  "INVALID_RANGE_FILTER",
  "INVALID_REQUEST_FIELD",
  "INVALID_STOCK_SUMMARY",
  "MISSING_CAMPAIGN_NUMBER",
  "INVALID_FACILITY_FILTER",
  "INVALID_SEARCH_TEXT",
];

/**
 * §3.3 / §3.4 — the ceiling moves with how many facilities one call covers.
 * Always send it: the server default is only 15.
 */
export const productLimitFor = (facilityCount) => {
  if (facilityCount <= 50) return 85;
  if (facilityCount <= 100) return 42;
  return 21;
};

/**
 * Longest search text the server accepts, for both `searchText` and
 * `stockSummary.facilitySearchText`.
 *
 * Over this the server answers 400 INVALID_SEARCH_TEXT, which the ladder treats
 * as a console bug and offers no Retry for - a dead end the user cannot escape
 * by editing the box. Cut the text here instead, so the request is always valid.
 */
export const MAX_SEARCH_LENGTH = 100;

/** Keeps search text within what the server will accept. */
export const clampSearchText = (text) => {
  if (typeof text !== "string") return "";
  return text.length > MAX_SEARCH_LENGTH ? text.slice(0, MAX_SEARCH_LENGTH) : text;
};

/** §3.3 — "1 to 200 ids. For more ids, make more calls." Chunk at 50 for the 85 ceiling. */
export const FACILITY_CHUNK_SIZE = 50;

/** §5 — export reads 5,000 at a time for record lists, 200 facilities for §3.4. */
export const EXPORT_PAGE_SIZE = 5000;
export const EXPORT_FACILITY_PAGE_SIZE = 200;

const toEpoch = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return undefined;
};

/**
 * §2.3 date rule, per screen.
 *
 *   "cumulative"  -> no rangeFilters at all
 *   "window"      -> from and to (lists and tiles)
 *   "upTo"        -> only to (balances need every earlier movement)
 *   "none"        -> never a date (shipment checks, and Pending Returns)
 *
 * Pending Returns deliberately sends no date: createdTime comes from the mobile
 * device's clock, and a wrong clock would otherwise push a return outside the
 * window and off the screen entirely.
 */
export const buildRangeFilters = (mode, dateRange) => {
  if (mode === "cumulative" || mode === "none") return undefined;

  const from = toEpoch(dateRange && dateRange.startDate);
  const to = toEpoch(dateRange && dateRange.endDate);

  if (mode === "upTo") {
    if (to === undefined) return undefined;
    return [{ field: DATE_FIELD, to }];
  }

  if (from === undefined && to === undefined) return undefined;
  const filter = { field: DATE_FIELD };
  if (from !== undefined) filter.from = from;
  if (to !== undefined) filter.to = to;
  return [filter];
};

/**
 * Builds a getChartV2 body. `extra` holds the per-screen blocks — pagination,
 * facilityFilter, searchText, termFilters, rangeFilters, transactionCounts,
 * stockSummary — which §2.1 says go inside aggregationRequestDto.
 *
 * requestDate is sent because the endpoint expects the field, but it does NOT
 * filter stock data (§2.1). Dates come from rangeFilters.
 */
export const buildChartRequest = ({ campaignNumber, tenantId, extra }) => {
  const body = {
    aggregationRequestDto: {
      visualizationCode: VISUALIZATION_CODE,
      visualizationType: "metric",
      queryType: "",
      requestDate: { startDate: 0, endDate: Date.now(), interval: "day", title: "home" },
      filters: { campaignNumber: campaignNumber || "" },
      aggregationFactors: null,
    },
    headers: { tenantId: tenantId || "" },
  };

  if (extra) {
    Object.keys(extra).forEach((key) => {
      if (extra[key] !== undefined) {
        body.aggregationRequestDto[key] = extra[key];
      }
    });
  }

  return body;
};

/** Digs an Errors[0].code out of whatever shape the transport hands back. */
const errorCodeOf = (error) => {
  if (!error) return undefined;
  const candidates = [error.response && error.response.data, error.data, error];
  for (const candidate of candidates) {
    const list = candidate && candidate.Errors;
    if (Array.isArray(list) && list.length && list[0] && list[0].code) {
      return list[0].code;
    }
  }
  return undefined;
};

const errorMessageOf = (error) => {
  if (!error) return undefined;
  const candidates = [error.response && error.response.data, error.data, error];
  for (const candidate of candidates) {
    const list = candidate && candidate.Errors;
    if (Array.isArray(list) && list.length && list[0] && list[0].message) {
      return list[0].message;
    }
  }
  // Some transports flatten the envelope away and leave only the text.
  if (typeof error.message === "string" && error.message) return error.message;
  return undefined;
};

/**
 * The two errors that mean "this return already changed".
 *
 * INVALID_STOCK_STATUS_CHANGE - someone already accepted or rejected it.
 * MISMATCHED_ROW_VERSION      - someone edited it after this screen loaded.
 *
 * Either way the row on screen is out of date, so a retry would not help.
 */
export const STOCK_WRITE_CONFLICT_CODES = [
  "INVALID_STOCK_STATUS_CHANGE",
  "MISMATCHED_ROW_VERSION",
];

/**
 * Finds the real error name in a stock update failure.
 *
 * /stock/v1/_update always sets Errors[0].code to "VALIDATION_ERROR", so that
 * field tells us nothing. The useful name is inside the message text, written
 * as `errorCode=SOMETHING`.
 *
 * Only for this endpoint. getChartV2 does put its code in Errors[0].code.
 */
export const stockWriteErrorCode = (error) => {
  const message = errorMessageOf(error);
  if (!message) return undefined;
  const match = /errorCode\s*=\s*([A-Za-z0-9_]+)/.exec(message);
  if (match) return match[1];
  // Tolerate a build that names the code without the `errorCode=` prefix.
  for (const known of STOCK_WRITE_CONFLICT_CODES) {
    if (message.indexOf(known) !== -1) return known;
  }
  // Last resort: the validator's own wording, in case only its plain message
  // reaches us. Its text is "Return is already ACCEPTED, its status cannot be
  // changed" - no code in it at all. Matching the sentence keeps the user on
  // the "already updated" path instead of a retry that cannot work.
  if (/already\s+(ACCEPTED|REJECTED)/i.test(message) && /status cannot be changed/i.test(message)) {
    return "INVALID_STOCK_STATUS_CHANGE";
  }
  return undefined;
};

/** True when the return has already been accepted, rejected or edited elsewhere. */
export const isStockAlreadyActioned = (error) =>
  STOCK_WRITE_CONFLICT_CODES.indexOf(stockWriteErrorCode(error)) !== -1;

/**
 * Applies the §2.4 ladder, in the order the contract gives, and returns the
 * decoded customData when the call is usable.
 *
 * The order matters. Each rung rules out a different way a response can look
 * fine and not be:
 *
 *   1-3. HTTP 400 with a code we know   -> we built the request wrong, no retry
 *        HTTP 400 with anything else    -> the server or search store broke, retry
 *   4.   HTTP 200 with no responseData  -> tenant missing, retry
 *   5.   apiVersion missing or too low  -> an old build answered with
 *                                          whole-campaign data, refuse it
 *   6.   completeness.queryFailed       -> the search store turned the query
 *                                          down; the list is empty and that is
 *                                          not the same as "no data"
 *
 * Callers must branch on `failure` before reading anything else. An empty
 * `records` with failure QUERY_FAILED is a refused query, not an empty result,
 * and showing it as 0 is the defect this ladder exists to prevent.
 *
 * @param sentNewFields false only for a call that sends none of the contract's
 *   request blocks. The server emits no `apiVersion` for those, so rung 5 would
 *   condemn every answer they give. Only the two warehouse-sync charts qualify.
 */
export const readChartResponse = ({ response, error, sentNewFields = true }) => {
  // Rungs 1-3.
  if (error) {
    const code = errorCodeOf(error);
    return {
      failure: BAD_REQUEST_CODES.indexOf(code) !== -1 ? FAILURE.BAD_REQUEST : FAILURE.RETRYABLE,
      errorCode: code,
      errorMessage: errorMessageOf(error),
      customData: null,
    };
  }

  // Rung 4. No responseData at all: the tenant header did not reach the server.
  const customData = response && response.responseData && response.responseData.customData;
  if (!customData) {
    return { failure: FAILURE.RETRYABLE, errorCode: "NO_RESPONSE_DATA", customData: null };
  }

  // Rung 5. An old backend ignored every new field we sent, so facilityFilter
  // and searchText had no effect: this is whole-campaign data wearing the wrong
  // label (§2.2). Since 31 December 2026 it also catches a build whose `balance`
  // still means the old thing, which is otherwise invisible.
  const apiVersion = customData.apiVersion;
  if (sentNewFields && !(typeof apiVersion === "number" && apiVersion >= MIN_API_VERSION)) {
    return { failure: FAILURE.STALE_BACKEND, errorCode: "STALE_BACKEND", customData: null };
  }

  // Rung 6. The search store refused the query. The answer is empty, and that
  // is NOT the same as "no data".
  //
  // Check every dataset, not only this chart's. Other charts report under their
  // own dataset name, so looking just for `stockBalanceTransformer` would miss
  // the failure and render a refused query as an empty result.
  const allCompleteness = customData.completeness || {};
  const refused = Object.keys(allCompleteness).some(
    (key) => allCompleteness[key] && allCompleteness[key].queryFailed === true
  );
  if (refused) {
    return { failure: FAILURE.QUERY_FAILED, errorCode: "QUERY_FAILED", customData: null };
  }
  const completeness = allCompleteness[DATASET];

  return { failure: FAILURE.NONE, errorCode: undefined, customData, completeness };
};

/** Pulls the four blocks out of a decoded customData. */
export const recordsOf = (customData) => {
  const raw = customData && customData.rawResponse && customData.rawResponse[DATASET];
  return Array.isArray(raw) ? raw : [];
};
export const transactionCountsOf = (customData) =>
  (customData && customData.transactionCounts && customData.transactionCounts[DATASET]) || null;
export const stockSummaryOf = (customData) =>
  (customData && customData.stockSummary && customData.stockSummary[DATASET]) || null;

/**
 * §3.1 Next-button rule: Next is offered only when a token came back AND the page
 * was full. `truncated` is true on every page including the last, so it must not
 * be used for this.
 */
export const hasNextPage = (completeness, pageSize) => {
  if (!completeness) return false;
  const token = completeness.nextPageToken;
  if (token === undefined || token === null) return false;
  return completeness.returned === pageSize;
};

/**
 * Normalises a §3.1 record into the shape the commodity screens already consume.
 *
 * What arrives here is already flat. The chart config renames the index fields
 * on the way out (`Data.eventType` -> `transactionType`,
 * `Data.additionalDetails.status` -> `status`, `Data.physicalCount` ->
 * `quantity`), so a record never carries a nested `additionalDetails` block
 * even though the filter and sort paths we send are written against one.
 *
 * The sender/receiver derivation is carried over from the deleted
 * useKibanaStockSearch. §5 says to keep it, and it has to agree exactly with
 * `facilityFilter.role` on the server, which decides direction with the same
 * rule: a record counts as saved by the receiver when its event type is
 * RECEIVED and its entry type is not RETURNED.
 */
export const mapStockRecord = (record) => {
  const stockEntryType = record.stockEntryType || "";
  // `transactionType` is the index's eventType under its renamed key. The
  // `eventType` fallback is only for a config that does not rename it.
  const eventType = record.eventType || record.transactionType || "";

  // Who sent and who received.
  //
  // A RETURNED record always keeps the sender in facilityId, whichever end
  // saved it. Every other record flips with the event type: RECEIVED means the
  // receiving end wrote it down, so facilityId is the receiver, not the sender.
  //
  // Each name is set next to its id, because which name belongs to the sender
  // changes with the direction. Screens must use senderName/receiverName and
  // never read facilityName directly, or inbound rows show the wrong name.
  let senderId;
  let receiverId;
  let senderName;
  let receiverName;
  if (stockEntryType === "RETURNED") {
    senderId = record.facilityId;
    senderName = record.facilityName;
    receiverId = record.transactingFacilityId;
    receiverName = record.transactingFacilityName;
  } else {
    const isInbound = eventType === "RECEIVED";
    senderId = isInbound ? record.transactingFacilityId : record.facilityId;
    senderName = isInbound ? record.transactingFacilityName : record.facilityName;
    receiverId = isInbound ? record.facilityId : record.transactingFacilityId;
    receiverName = isInbound ? record.facilityName : record.transactingFacilityName;
  }

  return {
    id: record.id,
    productVariantId: record.productVariantId,
    senderId,
    receiverId,
    senderName,
    receiverName,
    transactionType: record.transactionType || record.eventType,
    stockEntryType,
    quantity: record.quantity,
    facilityId: record.facilityId,
    facilityName: record.facilityName,
    transactingFacilityId: record.transactingFacilityId,
    transactingFacilityName: record.transactingFacilityName,
    productName: record.productName,
    userName: record.userName,
    nameOfUser: record.nameOfUser,
    status: record.status || "",
    additionalFields: record.additionalFields || null,
    // §2.3: the date column must show the same field the filter uses. Falling
    // back to dateOfEntry would let a record display a date that contradicts
    // the filter excluding it.
    auditDetails: { createdTime: record.createdTime },
    boundaryHierarchyCode: record.boundaryHierarchyCode,
  };
};

/**
 * Picks the best name we have for one end of a transaction.
 *
 * Order: name from the facility API, then the name on the record, then the id.
 *
 * The record's own name matters because §3.1 sends no facilities[] list. For a
 * staff member, or a facility outside the project, it is the only name we get —
 * without it the cell would show a raw UUID.
 *
 * `embedded` is ignored when it is just the id repeated, which is what the API
 * sends when it has no name.
 */
export const resolveTransactionName = (lookupName, embedded, id) => {
  if (lookupName) return lookupName;
  if (embedded && embedded !== id) return embedded;
  return id || "N/A";
};

/** Splits facility ids into §3.3-sized calls that still allow 85 products each. */
export const chunkFacilityIds = (facilityIds, size = FACILITY_CHUNK_SIZE) => {
  const ids = Array.isArray(facilityIds) ? facilityIds : [];
  const chunks = [];
  for (let i = 0; i < ids.length; i += size) {
    chunks.push(ids.slice(i, i + size));
  }
  return chunks;
};

/**
 * §3.3 availability, used by the commodity cards, the Stock Summary List and
 * both shipment checks.
 *
 * Reads the server's `balance`. Since 31 December 2026 that field is
 * totalReceived - totalIssued - totalReturned, so the server and this console
 * agree on one definition. Before that date it was built on totalAccepted and
 * left out returns a store had accepted back, which is why this used to
 * subtract by hand.
 *
 * The subtraction is kept only as a fallback for a response with no `balance`.
 * Note that an older server still sends the field, with the old meaning, so the
 * fallback cannot detect a stale backend -- see the note in the migration doc.
 *
 * This can still go negative: totalIssued counts dispatches that are ACCEPTED or
 * IN_TRANSIT, while totalReceived counts only accepted arrivals. A facility that
 * ships onward before accepting its own incoming stock therefore shows a deficit.
 * Callers must clamp the display to 0, block the shipment, and show
 * `totalInTransitIn` alongside, until the §6 product decision says whether
 * in-transit stock may be shipped onward.
 */
export const availableFromRow = (row) => {
  if (!row) return 0;
  if (typeof row.balance === "number") return row.balance;
  const received = row.totalReceived || 0;
  const issued = row.totalIssued || 0;
  const returned = row.totalReturned || 0;
  return received - issued - returned;
};
