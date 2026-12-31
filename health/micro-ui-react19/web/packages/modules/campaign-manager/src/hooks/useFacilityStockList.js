import { useCallback, useEffect, useMemo, useState } from "react";
import useCommodityChart from "./useCommodityChart";
import { productLimitFor, stockSummaryOf } from "../utils/commodityApi";

/**
 * §3.4 — the Stock Summary List: facilities below the user's own, with balances.
 *
 * The backend derives the facility list by following dispatches, the same rule
 * the screen used to apply in the browser. Staff who received stock are included,
 * which is why a row can carry `nameOfUser` instead of a facility name.
 *
 * Two things this list cannot do, by contract:
 *   - It is always sorted by facility name A to Z. There is no sort field, so
 *     sorting must be turned off on every column of this table.
 *   - Paging is by cursor (`nextPage`), so there is no last page or page number.
 *     Unlike the §3.1 record lists, the cursor's presence is the whole Next
 *     rule here: the server omits `nextPage` on the last page.
 *
 * A page counts FACILITIES, not table rows: one facility with three products
 * produces three rows.
 *
 * `page` is mandatory. Leave it out and `facilities[]` does not come back at
 * all -- no error, just a response missing the names and areas the table needs.
 * It is sent even when empty, and always alongside `facilityScope`, which the
 * server requires for both `page` and `facilitySearchText`.
 */
const useFacilityStockList = ({
  campaignNumber,
  tenantId,
  rootFacilityIds,
  includeRoots = false,
  facilitySearchText,
  dateRange,
  pageSize = 50,
  enabled = true,
}) => {
  const [tokenStack, setTokenStack] = useState([null]);
  const [pageIndex, setPageIndex] = useState(0);

  const roots = useMemo(
    () => (Array.isArray(rootFacilityIds) ? rootFacilityIds.filter(Boolean) : []),
    [rootFacilityIds]
  );

  const inputsKey = useMemo(
    () => JSON.stringify([roots, includeRoots, facilitySearchText || "", pageSize, dateRange]),
    [roots, includeRoots, facilitySearchText, pageSize, dateRange]
  );

  useEffect(() => {
    setTokenStack([null]);
    setPageIndex(0);
  }, [inputsKey]);

  const after = tokenStack[pageIndex];

  const extra = useMemo(() => {
    const stockSummary = {
      // §3.4: a user with no own facility sends an empty scope, and then every
      // receiver comes back — the same breadth the screen shows today.
      facilityScope: roots.length ? { rootFacilityIds: roots, includeRoots } : {},
      // `page` is required. Without it the facility list comes back empty -
      // no error, just nothing. Send it even if empty: page: {}.
      page: { size: pageSize },
      productLimit: productLimitFor(pageSize),
    };
    if (after) stockSummary.page.after = after;
    if (facilitySearchText) stockSummary.facilitySearchText = facilitySearchText;

    // §2.3: a balance needs all earlier movement, so only `to` is ever sent.
    const block = { pagination: { size: 0 }, stockSummary };
    const to =
      dateRange && dateRange.endDate instanceof Date
        ? dateRange.endDate.getTime()
        : dateRange && dateRange.endDate;
    if (typeof to === "number") {
      block.rangeFilters = [{ field: "Data.createdTime", to }];
    }
    return block;
  }, [roots, includeRoots, pageSize, after, facilitySearchText, dateRange]);

  const { customData, failure, errorCode, hasFailed, isLoading, isFetching, refetch } =
    useCommodityChart({
      campaignNumber,
      tenantId,
      extra,
      queryName: "commodityFacilityStockList",
      enabled,
    });

  const summary = useMemo(() => stockSummaryOf(customData), [customData]);

  const facilities = useMemo(() => (summary && summary.facilities) || [], [summary]);
  const rows = useMemo(() => (summary && summary.rows) || [], [summary]);

  /** facilityId -> its rows, so the table can expand one line per product. */
  const rowsByFacility = useMemo(() => {
    const map = {};
    rows.forEach((row) => {
      if (!map[row.facilityId]) map[row.facilityId] = [];
      map[row.facilityId].push(row);
    });
    return map;
  }, [rows]);

  const nextPage = summary && summary.nextPage;
  // §3.4: nextPage is simply absent on the last page.
  const canNext = nextPage !== undefined && nextPage !== null && nextPage !== "";
  const canPrev = pageIndex > 0;

  const goNext = useCallback(() => {
    if (!canNext) return;
    setTokenStack((prev) => {
      const next = prev.slice(0, pageIndex + 1);
      next.push(nextPage);
      return next;
    });
    setPageIndex((prev) => prev + 1);
  }, [canNext, nextPage, pageIndex]);

  const goPrev = useCallback(() => {
    setPageIndex((prev) => (prev > 0 ? prev - 1 : 0));
  }, []);

  return {
    facilities,
    rows,
    rowsByFacility,
    totalFacilities: summary && summary.totalFacilities,
    pageIndex,
    canNext,
    canPrev,
    goNext,
    goPrev,
    productsDropped: !!(summary && summary.productsDropped),
    facilitiesDropped: !!(summary && summary.facilitiesDropped),
    noMeasuresMatched: !!(summary && summary.noMeasuresMatched),
    // False only above 500,000 distinct sender/receiver pairs, in which case
    // some facilities may genuinely be missing and the user must be told.
    facilityScopeComplete: summary ? summary.facilityScopeComplete !== false : true,
    failure,
    errorCode,
    hasFailed,
    isLoading,
    isFetching,
    refetch,
  };
};

export default useFacilityStockList;
