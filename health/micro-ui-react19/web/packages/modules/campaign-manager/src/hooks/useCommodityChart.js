import { useMemo } from "react";
import {
  CHART_URL,
  FAILURE,
  buildChartRequest,
  readChartResponse,
} from "../utils/commodityApi";

/**
 * Base hook for every commodity contract call (§3.1 - §3.4).
 *
 * Wraps useCustomAPIHook and applies the §2.4 error ladder, so callers get a
 * decoded `customData` plus an explicit `failure` instead of having to tell an
 * empty list apart from a refused query.
 *
 * @param {Object}  params
 * @param {string}  params.campaignNumber  Mandatory (§2.1). Omitting it used to
 *                                         return every campaign's records; the
 *                                         new backend answers 400 instead.
 * @param {string}  params.tenantId        Mandatory (§2.1).
 * @param {Object}  params.extra           Per-screen request blocks.
 * @param {string}  params.queryName       Cache namespace for this screen.
 * @param {boolean} params.enabled
 * @param {boolean} params.sentNewFields   False only for a call that uses no NEW
 *                                         field, so a missing apiVersion is fine.
 * @param {number}  params.staleTime       Override when polling for fresh data.
 */
const useCommodityChart = ({
  campaignNumber,
  tenantId,
  extra,
  queryName,
  enabled = true,
  sentNewFields = true,
  staleTime,
}) => {
  const body = useMemo(
    () => buildChartRequest({ campaignNumber, tenantId, extra }),
    [campaignNumber, tenantId, extra]
  );

  // Never call without a campaign number: on an old backend that returns records
  // for every campaign, which is worse than not rendering (§2.1).
  const canCall = enabled && !!tenantId && !!campaignNumber;

  const reqCriteria = useMemo(
    () => ({
      url: CHART_URL,
      body,
      config: {
        enabled: canCall,
        // Identity: the envelope is needed to reach apiVersion and completeness.
        select: (data) => data,
        staleTime,
      },
      changeQueryName: `${queryName}_${campaignNumber}`,
    }),
    [body, canCall, queryName, campaignNumber, staleTime]
  );

  const { data, isLoading, isFetching, error, refetch } = Digit.Hooks.useCustomAPIHook(reqCriteria);

  const decoded = useMemo(() => {
    if (!canCall) {
      return { failure: FAILURE.NONE, customData: null, completeness: null };
    }
    // Still in flight: report nothing rather than a spurious failure.
    if (isLoading || (data === undefined && !error)) {
      return { failure: FAILURE.NONE, customData: null, completeness: null };
    }
    return readChartResponse({ response: data, error, sentNewFields });
  }, [canCall, isLoading, data, error, sentNewFields]);

  return {
    customData: decoded.customData,
    completeness: decoded.completeness || null,
    failure: decoded.failure,
    errorCode: decoded.errorCode,
    errorMessage: decoded.errorMessage,
    hasFailed: decoded.failure !== FAILURE.NONE,
    isLoading,
    isFetching,
    refetch,
  };
};

export default useCommodityChart;
