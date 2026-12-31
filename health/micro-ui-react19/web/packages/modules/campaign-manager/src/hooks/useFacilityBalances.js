import { useMemo } from "react";
import useCommodityChart from "./useCommodityChart";
import {
  TERM_FIELDS,
  availableFromRow,
  productLimitFor,
  stockSummaryOf,
} from "../utils/commodityApi";

/** §3.3 — "1 to 200 ids. For more ids, make more calls." */
const MAX_FACILITIES_PER_CALL = 200;

/**
 * §3.3 — balances for a known set of facilities.
 *
 * Feeds three places: the Stock Summary commodity cards, the Ship Commodity
 * stock check, and the New Shipment stock check. The two shipment screens pass
 * a single facility, so the cap below only ever bites on the cards.
 *
 * Never sends a date (§2.3): a balance needs every earlier movement. Filtering
 * these totals to a window would silently drop the stock that arrived before it.
 *
 * Rows are summed per product across facilities, `balance` included, so the
 * cards show one figure per commodity across everything the user owns.
 * `getAvailability` returns the raw figure and a clamped one: a negative
 * balance is a real state (stock left before the incoming stock was accepted),
 * not a failed measurement, so callers show 0 and block rather than refusing
 * with "could not be verified".
 *
 * @param {Array}  params.facilityIds   Facilities to total up.
 * @param {Array}  params.productVariantIds  For a shipment check, the products
 *        being shipped. Sent as termFilters so productLimit cannot drop one of
 *        them — without this a busy facility can have the very product you are
 *        shipping trimmed out of the response.
 */
const useFacilityBalances = ({
  campaignNumber,
  tenantId,
  facilityIds,
  productVariantIds,
  enabled = true,
  staleTime,
}) => {
  const ids = useMemo(() => (Array.isArray(facilityIds) ? facilityIds.filter(Boolean) : []), [facilityIds]);

  // React cannot call a hook per chunk, so a list longer than one call is
  // reported rather than silently trimmed. Showing fewer facilities without
  // saying so is the exact failure this contract exists to remove.
  const sentIds = useMemo(() => ids.slice(0, MAX_FACILITIES_PER_CALL), [ids]);
  const facilitiesTruncated = ids.length > MAX_FACILITIES_PER_CALL;

  const extra = useMemo(() => {
    if (!sentIds.length) return undefined;
    const block = {
      pagination: { size: 0 },
      stockSummary: {
        facilityIds: sentIds,
        // Always send it: the server default is only 15 (§3.3).
        productLimit: productLimitFor(sentIds.length),
      },
    };
    const products = Array.isArray(productVariantIds) ? productVariantIds.filter(Boolean) : [];
    if (products.length) {
      block.termFilters = { [TERM_FIELDS.productVariant]: products };
    }
    return block;
  }, [sentIds, productVariantIds]);

  const { customData, failure, errorCode, hasFailed, isLoading, isFetching, refetch } =
    useCommodityChart({
      campaignNumber,
      tenantId,
      extra,
      queryName: "commodityFacilityBalances",
      enabled: enabled && sentIds.length > 0,
      staleTime,
    });

  const summary = useMemo(() => stockSummaryOf(customData), [customData]);

  /** facilityId -> productVariantId -> row, for direct lookup by the dialogs. */
  const byFacility = useMemo(() => {
    const map = {};
    const rows = (summary && summary.rows) || [];
    rows.forEach((row) => {
      if (!map[row.facilityId]) map[row.facilityId] = {};
      map[row.facilityId][row.productVariantId] = row;
    });
    return map;
  }, [summary]);

  /** productVariantId -> summed row, for the commodity cards across all own facilities. */
  const byProduct = useMemo(() => {
    const map = {};
    const rows = (summary && summary.rows) || [];
    rows.forEach((row) => {
      const key = row.productVariantId;
      if (!map[key]) {
        map[key] = {
          productVariantId: key,
          totalReceived: 0,
          totalAccepted: 0,
          totalIssued: 0,
          totalRejected: 0,
          totalReturned: 0,
          totalInTransitIn: 0,
          balance: 0,
        };
      }
      const acc = map[key];
      acc.totalReceived += row.totalReceived || 0;
      acc.totalAccepted += row.totalAccepted || 0;
      acc.totalIssued += row.totalIssued || 0;
      acc.totalRejected += row.totalRejected || 0;
      acc.totalReturned += row.totalReturned || 0;
      acc.totalInTransitIn += row.totalInTransitIn || 0;
      acc.balance += row.balance || 0;
    });
    return map;
  }, [summary]);

  /**
   * Availability for one facility+product, in the shape the shipment dialogs need.
   *
   * `available` is clamped at 0 and `isNegative` says whether it was clamped.
   * A facility that ships onward before accepting its own incoming stock shows a
   * raw deficit; the contract requires showing 0, blocking, and displaying
   * `inTransitIn` alongside so the zero is explicable.
   */
  const getAvailability = useMemo(
    () => (facilityId, productVariantId) => {
      const row = byFacility[facilityId] && byFacility[facilityId][productVariantId];
      // §6 test case: "Facility with no row for a product -> taken as 0".
      if (!row) {
        return { available: 0, raw: 0, isNegative: false, inTransitIn: 0, hasRow: false };
      }
      const raw = availableFromRow(row);
      return {
        available: raw < 0 ? 0 : raw,
        raw,
        isNegative: raw < 0,
        inTransitIn: row.totalInTransitIn || 0,
        hasRow: true,
      };
    },
    [byFacility]
  );

  return {
    rows: (summary && summary.rows) || [],
    byFacility,
    byProduct,
    getAvailability,
    // §3.3: show a warning and do not allow a shipment based on a trimmed response.
    productsDropped: !!(summary && summary.productsDropped),
    facilitiesDropped: !!(summary && summary.facilitiesDropped) || facilitiesTruncated,
    // Sent only when true: nothing in the campaign carries an entry type or
    // status, so totals cannot be computed. Show a warning, never zeros.
    noMeasuresMatched: !!(summary && summary.noMeasuresMatched),
    failure,
    errorCode,
    hasFailed,
    isLoading,
    isFetching,
    refetch,
  };
};

export default useFacilityBalances;
