import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useCommodityChart from "./useCommodityChart";
import { hasNextPage, mapStockRecord, recordsOf } from "../utils/commodityApi";

/**
 * §3.1 — a paginated record list.
 *
 * Paging is cursor-based: each response carries a `nextPageToken` that is sent
 * back unchanged as `searchAfter`. Two consequences the UI has to respect:
 *
 *   - Jumping to page N is impossible. Page numbers and a last-page button
 *     cannot work and must be turned off.
 *   - Previous only works because we keep the tokens of the pages already seen.
 *
 * Any change to filters, search, sort or page size returns to page 1 (§3.1).
 *
 * Two details that are easy to get wrong:
 *
 *   - Next needs the token AND a full page. The server sends `nextPageToken`
 *     on every non-empty page, the last one included, so the token alone would
 *     always offer a Next that leads nowhere. `hasNextPage` checks both.
 *     The §3.4 facility list is the opposite: there, the token's presence is
 *     the whole rule, because it is absent on the last page.
 *   - `matched` is only exact on page 1, which is the only page that asks for
 *     it with `trackTotalHits`. Later pages get a lower bound, which the server
 *     reports as null rather than a misleading number, so the page-1 total is
 *     cached and reused until the query changes.
 *
 * @param {Object} params
 * @param {number} params.pageSize       10, 20, 50 or 100 for screens.
 * @param {Object} params.sort           { field, order }. Required for paging.
 * @param {Object} params.termFilters    §2.3 exact-match filters.
 * @param {Array}  params.rangeFilters   From buildRangeFilters().
 * @param {Object} params.facilityFilter { facilityIds, role }.
 * @param {string} params.searchText
 */
const useStockRecords = ({
  campaignNumber,
  tenantId,
  queryName,
  pageSize = 10,
  sort,
  termFilters,
  rangeFilters,
  facilityFilter,
  searchText,
  enabled = true,
  staleTime,
}) => {
  // tokenStack[i] is the searchAfter that opens page i. Page 0 opens with none.
  const [tokenStack, setTokenStack] = useState([null]);
  const [pageIndex, setPageIndex] = useState(0);
  // trackTotalHits is sent on page 1 only; the total is kept for later pages.
  const totalRef = useRef(undefined);

  // Identity of everything that invalidates the cursor stack.
  const inputsKey = useMemo(
    () =>
      JSON.stringify([
        pageSize,
        sort,
        termFilters,
        rangeFilters,
        facilityFilter,
        searchText || "",
      ]),
    [pageSize, sort, termFilters, rangeFilters, facilityFilter, searchText]
  );

  useEffect(() => {
    // A cursor is only meaningful for the query that produced it.
    setTokenStack([null]);
    setPageIndex(0);
    totalRef.current = undefined;
  }, [inputsKey]);

  const searchAfter = tokenStack[pageIndex];

  const extra = useMemo(() => {
    const pagination = { size: pageSize };
    if (sort) pagination.sort = sort;
    if (searchAfter) pagination.searchAfter = searchAfter;
    // Only page 1 asks for the exact total; later pages reuse it.
    if (pageIndex === 0) pagination.trackTotalHits = true;

    const block = { pagination };
    if (termFilters) block.termFilters = termFilters;
    if (rangeFilters) block.rangeFilters = rangeFilters;
    if (facilityFilter) block.facilityFilter = facilityFilter;
    if (searchText) block.searchText = searchText;
    return block;
  }, [pageSize, sort, searchAfter, pageIndex, termFilters, rangeFilters, facilityFilter, searchText]);

  const { customData, completeness, failure, errorCode, hasFailed, isLoading, isFetching, refetch } =
    useCommodityChart({ campaignNumber, tenantId, extra, queryName, enabled, staleTime });

  const records = useMemo(() => recordsOf(customData).map(mapStockRecord), [customData]);

  if (completeness && typeof completeness.matched === "number" && pageIndex === 0) {
    totalRef.current = completeness.matched;
  }

  // §3.1: the server sends a cursor on every non-empty page, so a full last
  // page still offers Next and the page after it comes back empty. The contract
  // allows that and says to recover from it, but when the total is known the
  // dead Next can simply be withheld -- which is what the "exact multiple of
  // the page size" case in §6 is about. `total` is undefined whenever the
  // server could not count, and then this check must not restrict paging.
  const knownTotal = totalRef.current;
  const beyondKnownTotal =
    typeof knownTotal === "number" && (pageIndex + 1) * pageSize >= knownTotal;
  const canNext = hasNextPage(completeness, pageSize) && !beyondKnownTotal;
  const canPrev = pageIndex > 0;

  const goNext = useCallback(() => {
    if (!completeness) return;
    const token = completeness.nextPageToken;
    if (token === undefined || token === null) return;
    setTokenStack((prev) => {
      const next = prev.slice(0, pageIndex + 1);
      next.push(token);
      return next;
    });
    setPageIndex((prev) => prev + 1);
  }, [completeness, pageIndex]);

  const goPrev = useCallback(() => {
    setPageIndex((prev) => (prev > 0 ? prev - 1 : 0));
  }, []);

  const goFirst = useCallback(() => {
    setTokenStack([null]);
    setPageIndex(0);
  }, []);

  // §3.1: if the page after the last turns out to be empty, stay put and stop
  // offering Next rather than showing an empty table.
  useEffect(() => {
    if (!isLoading && !hasFailed && records.length === 0 && pageIndex > 0) {
      setPageIndex((prev) => (prev > 0 ? prev - 1 : 0));
    }
  }, [isLoading, hasFailed, records.length, pageIndex]);

  return {
    records,
    total: totalRef.current,
    pageIndex,
    pageSize,
    canNext,
    canPrev,
    goNext,
    goPrev,
    goFirst,
    failure,
    errorCode,
    hasFailed,
    isLoading,
    isFetching,
    refetch,
  };
};

export default useStockRecords;
