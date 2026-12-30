import { useMemo } from "react";
import useCommodityChart from "./useCommodityChart";
import { transactionCountsOf } from "../utils/commodityApi";

/**
 * §3.2 — the four Transaction Summary tiles, counted server-side.
 *
 * A separate call from the list. It takes the same facilityFilter and dates but
 * deliberately NO searchText, so the tiles keep showing the campaign totals
 * while the user is searching the list beneath them.
 *
 * Field meanings (§3.2), which match the rules the screen used to apply locally:
 *   total      all matching records; can exceed the sum of the rest, because
 *              DAMAGED and LOSS records appear only here
 *   completed  ISSUED with status ACCEPTED, plus all RECEIPT/EXCESS/LESS
 *   pending    ISSUED or RETURNED whose status is neither ACCEPTED nor REJECTED
 *   rejected   ISSUED or RETURNED with status REJECTED
 *   returned   RETURNED with status ACCEPTED
 */
const useTransactionCounts = ({
  campaignNumber,
  tenantId,
  rangeFilters,
  facilityFilter,
  termFilters,
  enabled = true,
}) => {
  const extra = useMemo(() => {
    const block = { pagination: { size: 0 }, transactionCounts: true };
    if (termFilters) block.termFilters = termFilters;
    if (rangeFilters) block.rangeFilters = rangeFilters;
    if (facilityFilter) block.facilityFilter = facilityFilter;
    return block;
  }, [termFilters, rangeFilters, facilityFilter]);

  const { customData, failure, errorCode, hasFailed, isLoading, isFetching, refetch } =
    useCommodityChart({
      campaignNumber,
      tenantId,
      extra,
      queryName: "commodityTransactionCounts",
      enabled,
    });

  const counts = useMemo(() => transactionCountsOf(customData), [customData]);

  return {
    counts,
    failure,
    errorCode,
    hasFailed,
    isLoading,
    isFetching,
    refetch,
  };
};

export default useTransactionCounts;
