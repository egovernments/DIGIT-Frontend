import { useMemo } from "react";
import { readChartResponse, FAILURE } from "../utils/commodityApi";

/**
 * Fetches warehouse manager sync stats via getChartV2 API.
 *
 * Makes two calls:
 * 1. "commodityWarehouseManagerTotal" → totalManagers (from ba-project-staff-index-v1)
 * 2. "commodityWarehouseManagerSynced" → syncedManagers, syncRate
 *
 * Both calls go through the §2.4 failure ladder. Without it a refused query
 * came back as {} and every figure showed as 0, so the card read
 * "0 of 0 synced, 0%" when the real answer was "we don't know".
 *
 * sentNewFields is false: these two calls don't send any of the new contract
 * fields, so the apiVersion check does not apply to them.
 *
 * Returns: { totalManagers, syncedManagers, syncRate, hasFailed, failure,
 *            totalFailed, syncedFailed, isLoading, error }
 * A figure that failed is null, never 0. Callers should show a dash.
 */
const useWarehouseManagerSync = ({ enabled = true, dateRange, campaignNumber } = {}) => {
  const tenantId = Digit.ULBService.getCurrentTenantId();

  const commonReqFields = useMemo(() => {
    const user = Digit.UserService.getUser();
    const RequestInfo = {
      apiId: "Rainmaker",
      authToken: user?.access_token,
      userInfo: user?.info,
      msgId: `${Date.now()}|${Digit.StoreData?.getCurrentLanguage?.() || "en_IN"}`,
      plainAccessRequest: {},
    };
    const startDate = dateRange?.startDate instanceof Date ? dateRange.startDate.getTime() : dateRange?.startDate || 0;
    const endDate = dateRange?.endDate instanceof Date ? dateRange.endDate.getTime() : dateRange?.endDate || Date.now();
    return { RequestInfo, startDate, endDate };
  }, [dateRange]);

  // --- Call 1: Total warehouse managers (commodityWarehouseManagerTotal) ---
  const totalReqCriteria = useMemo(() => {
    const { RequestInfo, startDate, endDate } = commonReqFields;
    return {
      url: `/dashboard-analytics/dashboard/getChartV2`,
      body: {
        aggregationRequestDto: {
          visualizationCode: "commodityWarehouseManagerTotal",
          visualizationType: "metric",
          queryType: "",
          requestDate: {
            startDate,
            endDate,
            interval: "day",
            title: "home",
          },
          filters: { campaignNumber: campaignNumber || "" },
          aggregationFactors: null,
        },
        headers: { tenantId: tenantId || "" },
        RequestInfo,
      },
      config: {
        enabled: enabled && !!tenantId && !!campaignNumber,
        // Keep the whole response - the ladder needs more than rawResponse.
        select: (data) => data,
      },
      changeQueryName: `warehouseManagerTotal_${tenantId}_${campaignNumber}_${startDate}_${endDate}`,
    };
  }, [tenantId, enabled, commonReqFields, campaignNumber]);

  // --- Call 2: Synced warehouse managers (commodityWarehouseManagerSynced) ---
  const syncReqCriteria = useMemo(() => {
    const { RequestInfo, startDate, endDate } = commonReqFields;
    return {
      url: `/dashboard-analytics/dashboard/getChartV2`,
      body: {
        aggregationRequestDto: {
          visualizationCode: "commodityWarehouseManagerSynced",
          visualizationType: "metric",
          queryType: "",
          requestDate: {
            startDate,
            endDate,
            interval: "day",
            title: "home",
          },
          filters: { campaignNumber: campaignNumber || "" },
          aggregationFactors: null,
        },
        headers: { tenantId: tenantId || "" },
        RequestInfo,
      },
      config: {
        enabled: enabled && !!tenantId && !!campaignNumber,
        // Keep the whole response - the ladder needs more than rawResponse.
        select: (data) => data,
      },
      changeQueryName: `warehouseManagerSync_${tenantId}_${campaignNumber}_${startDate}_${endDate}`,
    };
  }, [tenantId, enabled, commonReqFields, campaignNumber]);

  const {
    data: totalData,
    isLoading: totalLoading,
    error: totalError,
  } = Digit.Hooks.useCustomAPIHook(totalReqCriteria);
  const {
    data: syncData,
    isLoading: syncLoading,
    error: syncError,
  } = Digit.Hooks.useCustomAPIHook(syncReqCriteria);

  const isLoading = totalLoading || syncLoading;

  const result = useMemo(() => {
    // Check each call separately. Before, one failing left the other's number
    // next to a 0 - "50 managers, 0 synced" - which looks like a real count.
    const totalRead = readChartResponse({ response: totalData, error: totalError, sentNewFields: false });
    const syncRead = readChartResponse({ response: syncData, error: syncError, sentNewFields: false });

    const totalFailed = totalRead.failure !== FAILURE.NONE;
    const syncedFailed = syncRead.failure !== FAILURE.NONE;

    const totalRaw = totalRead.customData && totalRead.customData.rawResponse;
    const syncRaw = syncRead.customData && syncRead.customData.rawResponse;

    const totalManagers = totalFailed ? null : (totalRaw && totalRaw.totalManagers) || 0;
    const syncedManagers = syncedFailed ? null : (syncRaw && syncRaw.syncedManagers) || 0;

    // A rate needs both numbers. Working it out from one turns a failure
    // into a confident-looking percentage.
    let syncRate = null;
    if (!totalFailed && !syncedFailed) {
      const reported = syncRaw && syncRaw.syncRate;
      const rawSyncRate =
        typeof reported === "number" && reported
          ? reported
          : totalManagers > 0
          ? (syncedManagers / totalManagers) * 100
          : 0;
      syncRate = Math.round(rawSyncRate * 100) / 100;
    }

    return {
      totalManagers,
      syncedManagers,
      syncRate,
      totalFailed,
      syncedFailed,
      hasFailed: totalFailed || syncedFailed,
      failure: totalFailed ? totalRead.failure : syncRead.failure,
    };
  }, [totalData, syncData, totalError, syncError]);

  // For callers that only want to know "did anything break". Use the
  // per-call flags above to decide whether a figure can be shown.
  const error = !isLoading && result.hasFailed ? new Error("getChartV2 WM sync request failed") : null;

  return {
    ...result,
    isLoading,
    error,
  };
};

export default useWarehouseManagerSync;
