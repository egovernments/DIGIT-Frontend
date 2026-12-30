import { useCallback, useEffect, useRef } from "react";
import {
  CHART_URL,
  TERM_FIELDS,
  buildChartRequest,
  readChartResponse,
  recordsOf,
  FAILURE,
} from "../utils/commodityApi";

/** §4.1 — the search store trails the stock service by up to a minute. */
const POLL_INTERVAL_MS = 3000;
const POLL_TIMEOUT_MS = 60000;

/**
 * Polling every id of a 5,000-row upload twenty times is far more traffic than
 * the answer is worth. The transformer writes a batch in order, so if the first
 * ids have landed the rest have too.
 */
const MAX_IDS_PER_POLL = 10;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits until a write is visible in the index the dashboard reads (§3.1,
 * "Finding your own record after accept, reject or shipment").
 *
 * A single refetch after a write almost always misses: the stock service accepts
 * the write immediately, but the dashboard reads a search store that is 30-60
 * seconds behind. That gap is why a new shipment appeared to vanish until the
 * user refreshed the page.
 *
 * Records are matched by SERVER id, not clientReferenceId. The backend declined
 * to index clientReferenceId — not every version of their indexing service
 * writes it — and filtering on it returns 400 INVALID_REQUEST_FIELD. For a
 * shipment, the ids come from the /stock/v1/_search round-trip that
 * useBatchStockCreation already performs.
 */
const useStockIndexSync = ({ campaignNumber, tenantId }) => {
  const cancelRef = useRef(false);

  useEffect(
    () => () => {
      // Stop polling if the user navigates away mid-wait.
      cancelRef.current = true;
    },
    []
  );

  const fetchByIds = useCallback(
    async (ids) => {
      const body = buildChartRequest({
        campaignNumber,
        tenantId,
        extra: {
          termFilters: { [TERM_FIELDS.recordId]: ids },
          pagination: { size: ids.length },
        },
      });

      try {
        const response = await Digit.CustomService.getResponse({ url: CHART_URL, body });
        const decoded = readChartResponse({ response });
        if (decoded.failure !== FAILURE.NONE) return null;
        return recordsOf(decoded.customData);
      } catch (error) {
        // A failed poll is not a failed write. Keep waiting; the caller's
        // timeout decides when to stop.
        return null;
      }
    },
    [campaignNumber, tenantId]
  );

  /**
   * @param {Array}    stockIds     Server ids to watch for.
   * @param {Function} isSatisfied  Optional. Given the records found so far,
   *        returns whether the change is visible. Defaults to "any row came
   *        back", which is what a new shipment needs. Accept/reject passes a
   *        predicate that checks the status actually changed, since the record
   *        existed before the update too.
   * @returns {Promise<boolean>} true once seen, false on timeout or cancel.
   */
  const waitForRecords = useCallback(
    async (stockIds, isSatisfied) => {
      const ids = (Array.isArray(stockIds) ? stockIds : []).filter(Boolean);
      if (!ids.length) return true;
      if (!campaignNumber || !tenantId) return false;

      cancelRef.current = false;
      const sample = ids.slice(0, MAX_IDS_PER_POLL);
      const deadline = Date.now() + POLL_TIMEOUT_MS;

      while (Date.now() < deadline) {
        if (cancelRef.current) return false;
        await delay(POLL_INTERVAL_MS);
        if (cancelRef.current) return false;

        const records = await fetchByIds(sample);
        if (records) {
          const done =
            typeof isSatisfied === "function" ? isSatisfied(records) : records.length > 0;
          if (done) return true;
        }
        // Until the record is indexed this returns 0 rows and no error. That is
        // the expected intermediate state, not a failure.
      }

      return false;
    },
    [campaignNumber, tenantId, fetchByIds]
  );

  const cancel = useCallback(() => {
    cancelRef.current = true;
  }, []);

  return { waitForRecords, cancel, POLL_TIMEOUT_MS };
};

export default useStockIndexSync;
