import { useCallback, useRef, useState } from "react";
import {
  CHART_URL,
  EXPORT_FACILITY_PAGE_SIZE,
  EXPORT_PAGE_SIZE,
  FAILURE,
  buildChartRequest,
  hasNextPage,
  mapStockRecord,
  productLimitFor,
  readChartResponse,
  recordsOf,
  stockSummaryOf,
} from "../utils/commodityApi";

/**
 * §5 — export every row, not just the page on screen.
 *
 * Cursor paging means there is no single call that returns a whole list, so an
 * export has to walk the cursor itself. That walk cannot live in react-query:
 * each request depends on the token the previous one returned, so the pages are
 * strictly sequential and the hook would have to re-render between them.
 * Everything here is therefore imperative, through Digit.CustomService.
 *
 * Two rules the contract is explicit about, both about not lying to the user:
 *
 *   - **No partial file.** If any page fails, the export fails. Writing the
 *     pages that happened to succeed produces a file that looks complete and is
 *     not, which is worse than no file: the user has no way to tell.
 *   - **A refused query is not an empty list** (§2.4). The same failure ladder
 *     the screens use applies here, so a QUERY_FAILED page aborts rather than
 *     silently ending the walk and writing a short file.
 *
 * Progress is reported per page so a long export can show where it has got to,
 * and `cancel` stops the walk between pages.
 */
/** §5: three tries for one page before the export gives up. */
const EXPORT_PAGE_ATTEMPTS = 3;
/** Multiplied by the attempt number, so the waits are 1s then 2s. */
const RETRY_DELAY_MS = 1000;

const useCommodityExport = ({ campaignNumber, tenantId }) => {
  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(null); // { fetched, total }
  const cancelRef = useRef(false);

  /**
   * One page of the walk, retried up to EXPORT_PAGE_ATTEMPTS times.
   *
   * §5: a page that fails is sent again with the same `searchAfter`, so the
   * rows already read stay valid; only after the last attempt does the export
   * give up, and it then writes no file at all rather than a short one.
   *
   * A BAD_REQUEST or STALE_BACKEND answer is not retried. Those describe the
   * request or the deployed backend, so the same call would fail the same way
   * three times and only delay the error the user needs to see.
   */
  const call = useCallback(
    async (extra) => {
      const body = buildChartRequest({ campaignNumber, tenantId, extra });
      let lastFailure;
      for (let attempt = 1; attempt <= EXPORT_PAGE_ATTEMPTS; attempt += 1) {
        if (cancelRef.current) break;
        let response;
        let error;
        try {
          response = await Digit.CustomService.getResponse({ url: CHART_URL, params: {}, body });
        } catch (e) {
          error = e;
        }
        const decoded = readChartResponse({ response, error, sentNewFields: true });
        if (decoded.failure === FAILURE.NONE) return decoded;

        lastFailure = decoded;
        if (decoded.failure === FAILURE.BAD_REQUEST || decoded.failure === FAILURE.STALE_BACKEND) break;
        if (attempt < EXPORT_PAGE_ATTEMPTS) {
          await new Promise((resolve) => setTimeout(resolve, attempt * RETRY_DELAY_MS));
        }
      }
      const failure = new Error((lastFailure && (lastFailure.errorCode || lastFailure.failure)) || "EXPORT_CANCELLED");
      if (lastFailure) {
        failure.failure = lastFailure.failure;
        failure.errorCode = lastFailure.errorCode;
      }
      throw failure;
    },
    [campaignNumber, tenantId]
  );

  const cancel = useCallback(() => {
    cancelRef.current = true;
  }, []);

  /**
   * Walks a §3.1 record list to the end and returns every row, mapped the same
   * way the screens map them so an exported row matches what was displayed.
   *
   * @param {Object} params  The same filters the screen is showing: sort,
   *        termFilters, rangeFilters, facilityFilter, searchText. Passing them
   *        unchanged is what makes the file match the table.
   */
  const exportRecords = useCallback(
    async ({ sort, termFilters, rangeFilters, facilityFilter, searchText }) => {
      cancelRef.current = false;
      setIsExporting(true);
      setProgress({ fetched: 0, total: undefined });

      try {
        const rows = [];
        let searchAfter;
        let total;
        let pageIndex = 0;

        // Bounded so a backend that keeps returning a token cannot spin here
        // forever. 5,000 a page makes this ten million rows, far past anything
        // a campaign holds or a spreadsheet will open.
        const MAX_PAGES = 2000;

        while (pageIndex < MAX_PAGES) {
          if (cancelRef.current) return { cancelled: true, rows: [] };

          const pagination = { size: EXPORT_PAGE_SIZE };
          if (sort) pagination.sort = sort;
          if (searchAfter) pagination.searchAfter = searchAfter;
          if (pageIndex === 0) pagination.trackTotalHits = true;

          const extra = { pagination };
          if (termFilters) extra.termFilters = termFilters;
          if (rangeFilters) extra.rangeFilters = rangeFilters;
          if (facilityFilter) extra.facilityFilter = facilityFilter;
          if (searchText) extra.searchText = searchText;

          const { customData, completeness } = await call(extra);
          const page = recordsOf(customData).map(mapStockRecord);
          rows.push(...page);

          if (pageIndex === 0 && completeness && typeof completeness.matched === "number") {
            total = completeness.matched;
          }
          setProgress({ fetched: rows.length, total });

          if (!hasNextPage(completeness, EXPORT_PAGE_SIZE)) break;
          searchAfter = completeness.nextPageToken;
          pageIndex++;
        }

        return { cancelled: false, rows, total };
      } finally {
        setIsExporting(false);
        setProgress(null);
      }
    },
    [call]
  );

  /**
   * Walks a §3.4 facility list to the end.
   *
   * Pages here count FACILITIES, not rows: one facility with three products
   * contributes three rows, so `progress.fetched` counts facilities to stay
   * consistent with what a page means.
   */
  const exportFacilityStock = useCallback(
    async ({ rootFacilityIds, includeRoots = false, facilitySearchText, dateRange }) => {
      cancelRef.current = false;
      setIsExporting(true);
      setProgress({ fetched: 0, total: undefined });

      try {
        const rows = [];
        const roots = Array.isArray(rootFacilityIds) ? rootFacilityIds.filter(Boolean) : [];
        let after;
        let total;
        let facilitiesSeen = 0;
        let pageIndex = 0;
        let noMeasuresMatched = false;
        // Kept so the file can show each facility's own area, the same way the
        // screen does. Without it the export would only know the areas of the
        // facilities currently on screen.
        const facilities = [];
        const MAX_PAGES = 2000;

        while (pageIndex < MAX_PAGES) {
          if (cancelRef.current) return { cancelled: true, rows: [] };

          const stockSummary = {
            facilityScope: roots.length ? { rootFacilityIds: roots, includeRoots } : {},
            // `page` is required. Without it the facility list comes back
            // empty and the export would write an empty file.
            page: { size: EXPORT_FACILITY_PAGE_SIZE },
            productLimit: productLimitFor(EXPORT_FACILITY_PAGE_SIZE),
          };
          if (after) stockSummary.page.after = after;
          if (facilitySearchText) stockSummary.facilitySearchText = facilitySearchText;

          const extra = { pagination: { size: 0 }, stockSummary };
          // §2.3: a balance needs every earlier movement, so only `to` is sent.
          const to =
            dateRange && dateRange.endDate instanceof Date
              ? dateRange.endDate.getTime()
              : dateRange && dateRange.endDate;
          if (typeof to === "number") {
            extra.rangeFilters = [{ field: "Data.createdTime", to }];
          }

          const { customData } = await call(extra);
          const summary = stockSummaryOf(customData);
          const pageRows = (summary && summary.rows) || [];
          rows.push(...pageRows);

          // The server could not work out the totals. The caller must write
          // dashes, not zeros. One page reporting it is enough.
          if (summary && summary.noMeasuresMatched) noMeasuresMatched = true;

          const pageFacilities = (summary && summary.facilities) || [];
          facilities.push(...pageFacilities);
          facilitiesSeen += pageFacilities.length;
          if (pageIndex === 0 && summary && typeof summary.totalFacilities === "number") {
            total = summary.totalFacilities;
          }
          setProgress({ fetched: facilitiesSeen, total });

          const nextPage = summary && summary.nextPage;
          // §3.4: nextPage is simply absent on the last page.
          if (nextPage === undefined || nextPage === null || nextPage === "") break;
          after = nextPage;
          pageIndex++;
        }

        return { cancelled: false, rows, total, noMeasuresMatched, facilities };
      } finally {
        setIsExporting(false);
        setProgress(null);
      }
    },
    [call]
  );

  return { exportRecords, exportFacilityStock, isExporting, progress, cancel };
};

export default useCommodityExport;
