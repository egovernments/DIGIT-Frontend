import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Toggle, HeaderComponent, LabelFieldPair, Loader, Button, Card, Toast } from "@egovernments/digit-ui-components";
import TransactionSummaryTab from "./TransactionSummaryTab";
import StockSummaryTab from "./StockSummaryTab";
import PendingTransactionsTab from "./PendingTransactionsTab";
import DateRangePicker from "./DateRangePicker";
import { useLocation } from "react-router-dom";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import useWarehouseManagerSync from "../../hooks/useWarehouseManagerSync";
import { useCommodityProject } from "./CommodityProjectContext";
import NewShipmentPopup from "./NewShipmentPopup";
import useBatchStockCreation from "../../hooks/useBatchStockCreation";
import useStockIndexSync from "../../hooks/useStockIndexSync";

const saveSheetToSession = (key, sheetData, clientRefToRowIndex) => {
  try {
    sessionStorage.setItem(key, JSON.stringify({ sheetData, clientRefToRowIndex }));
  } catch (e) {
    // ignore
  }
};

const loadSheetFromSession = (key) => {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
};

const clearSheetSession = (key) => {
  try {
    sessionStorage.removeItem(key);
  } catch (e) {
    // ignore
  }
};

/**
 * Helper to resolve a statusKey + statusParams from the batch hook
 * into a human-readable translated string.
 */
const resolveStatusText = (t, statusKey, statusParams = {}) => {
  const { current, total, attempt, maxAttempts, failedCount } = statusParams;
  switch (statusKey) {
    case "HCM_BATCH_STARTING":
      return t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_STARTING);
    case "HCM_BATCH_CREATING":
      return t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_CREATING, { current, total });
    case "HCM_BATCH_VERIFYING":
      return t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_VERIFYING, { current, total, attempt, maxAttempts });
    case "HCM_BATCH_ALL_SUCCESS":
      return t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_ALL_SUCCESS);
    case "HCM_BATCH_PROCESSING_COMPLETE":
      return t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_PROCESSING_COMPLETE, { failedCount });
    default:
      return statusKey ? t(statusKey) : "";
  }
};

const CommodityDashboard = () => {
  const { t } = useTranslation();
  const tenantId = Digit.ULBService.getCurrentTenantId();
  const tenantName = tenantId?.split(".")?.[1] || tenantId;
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const campaignNumber = searchParams.get("campaignNumber");
  const projectIdFromUrl = searchParams.get("projectId");

  // Backward compat: still check URL for campaignId first
  const campaignIdFromUrl = searchParams.get("campaignId");

  // Read campaign data from navigation state (passed from HCMCommodityRowCard)
  const { projectId: projectIdFromState, campaignStartDate: campaignStartEpoch, campaignEndDate: campaignEndEpoch, projectCreatedTime, isCompleted } = location.state || {};

  // Read userBoundaries and projects from context
  const { userBoundaries, projects: contextProjects } = useCommodityProject();

  // Resolve projectId: URL param > navigation state > sessionStorage > context fallback
  // Key is scoped per campaign so switching campaigns never reuses a stale projectId
  const sessionProjectKey = campaignNumber ? `HCM_COMMODITY_SELECTED_PROJECT_ID_${campaignNumber}` : null;
  const projectId = useMemo(() => {
    const fromSession = sessionProjectKey ? sessionStorage.getItem(sessionProjectKey) : null;
    const resolved = projectIdFromUrl || projectIdFromState || fromSession || contextProjects?.find((p) => p.referenceId === campaignNumber)?.id;
    if (resolved && sessionProjectKey) {
      sessionStorage.setItem(sessionProjectKey, resolved);
    }
    return resolved;
  }, [projectIdFromUrl, projectIdFromState, contextProjects, campaignNumber, sessionProjectKey]);

  // Derive hierarchyType from the selected project's additionalDetails
  const selectedProject = useMemo(() => {
    if (!projectId || !contextProjects?.length) return null;
    return contextProjects.find((p) => p.id === projectId) || null;
  }, [projectId, contextProjects]);

  // Derive userBoundary from the selected project (not the first project in context)
  const userBoundary = useMemo(() => {
    if (!selectedProject?.address?.boundary || !selectedProject?.address?.boundaryType) return null;
    return {
      boundary: selectedProject.address.boundary,
      boundaryType: selectedProject.address.boundaryType,
    };
  }, [selectedProject]);

  const hierarchyType = selectedProject?.additionalDetails?.hierarchyType || null;

  // Load the boundary names so the Boundary column can show "Aliero" instead
  // of the code BOUNDARYTEST138_NI_01_01_ALIERO.
  //
  // t(code) only works once this store is loaded. Module.js cannot load it,
  // because the hierarchyType is not known until the project is fetched. This
  // runs once here, for the whole dashboard - NewShipmentPopup used to be the
  // only screen doing it, which is why only that popup showed real names.
  const stateCode = Digit.ULBService.getStateId();
  const language = Digit.StoreData.getCurrentLanguage();
  const boundaryModuleCode = useMemo(
    () => (hierarchyType ? [`boundary-${hierarchyType}`] : null),
    [hierarchyType]
  );
  Digit.Services.useStore({
    stateCode,
    moduleCode: boundaryModuleCode || [],
    language,
    modulePrefix: "hcm",
    config: { enabled: !!boundaryModuleCode },
  });

  // Fetch hierarchy definition based on the project's hierarchyType
  const hierarchyDefCriteria = useMemo(() => ({
    url: `/boundary-service/boundary-hierarchy-definition/_search`,
    changeQueryName: `commodityDash_${hierarchyType}`,
    body: {
      BoundaryTypeHierarchySearchCriteria: {
        tenantId,
        limit: 2,
        offset: 0,
        hierarchyType,
      },
    },
    config: { enabled: !!hierarchyType },
  }), [tenantId, hierarchyType]);

  const { data: hierarchyDefinition, isLoading: hierarchyLoading } = Digit.Hooks.useCustomAPIHook(hierarchyDefCriteria);

  // Build sorted hierarchy and determine top-level boundary type
  const sortedHierarchy = useMemo(() => {
    const boundaryHierarchy =
      hierarchyDefinition?.BoundaryHierarchy?.[0]?.boundaryHierarchy || [];
    if (!boundaryHierarchy.length) return [];
    const sorted = [];
    let current = boundaryHierarchy.find((item) => !item?.parentBoundaryType);
    while (current) {
      sorted.push(current);
      const next = boundaryHierarchy.find(
        (item) => item?.parentBoundaryType === current?.boundaryType,
      );
      if (!next) break;
      current = next;
    }
    return sorted;
  }, [hierarchyDefinition]);

  const topLevelBoundaryType = sortedHierarchy[0]?.boundaryType || null;
  const isTopLevel = !!(userBoundary?.boundaryType && topLevelBoundaryType && userBoundary.boundaryType === topLevelBoundaryType);

  // Fetch campaign details (for campaignId fallback + auditDetails.createdTime)
  const campaignReqCriteria = useMemo(() => ({
    url: `/project-factory/v1/project-type/search`,
    body: {
      CampaignDetails: {
        tenantId,
        campaignNumber,
      },
    },
    config: {
      enabled: !!campaignNumber,
      select: (data) => {
        const campaign = data?.CampaignDetails?.[0];
        return {
          id: campaign?.id,
          createdTime: campaign?.auditDetails?.createdTime,
        };
      },
    },
  }), [tenantId, campaignNumber]);

  const { data: campaignSearchData, isLoading: campaignIdLoading } = Digit.Hooks.useCustomAPIHook(campaignReqCriteria);

  const campaignId = campaignIdFromUrl || campaignSearchData?.id;
  const campaignCreatedDate = useMemo(
    () => {
      if (projectCreatedTime) return new Date(projectCreatedTime);
      if (campaignSearchData?.createdTime) return new Date(campaignSearchData.createdTime);
      return null;
    },
    [projectCreatedTime, campaignSearchData?.createdTime]
  );
  const campaignEndDate = useMemo(
    () => (campaignEndEpoch ? new Date(campaignEndEpoch) : null),
    [campaignEndEpoch]
  );

  const useKibanaFlag = true;

  const [activeTab, setActiveTab] = useState("transaction");
  const [showNewShipmentPopup, setShowNewShipmentPopup] = useState(false);
  const [showToast, setShowToast] = useState(null);
  const [dateRange, setDateRange] = useState({
    startDate: null,
    endDate: new Date(),
    preset: "cumulative",
  });

  // Scope sheet session key per campaign to prevent cross-campaign data bleed
  const sheetSessionKey = campaignNumber ? `HCM_BATCH_SHEET_DATA_${campaignNumber}` : "HCM_BATCH_SHEET_DATA";

  // --- Batch stock creation (lives here so it persists after popup closes) ---
  const {
    processBatches,
    batchStatus,
    isProcessing,
    failedRecords: batchFailedRecords,
    isComplete,
    result: batchResult,
    reset: resetBatchState,
    abort: abortBatchProcessing,
    isRecovered,
    createdIds: batchCreatedIds,
  } = useBatchStockCreation({ tenantId, campaignNumber });

  const { waitForRecords } = useStockIndexSync({ campaignNumber, tenantId });

  /**
   * Bumped when a write lands, to tell the tabs to re-read.
   *
   * The dashboard used to hold every stock record for the campaign and hand the
   * same array to all three tabs, so one refetch here refreshed all of them.
   * Each tab now fetches only the page, totals or facilities it displays, which
   * is the whole point of the contract, and this counter is what replaces that
   * shared refetch.
   */
  const [refreshToken, setRefreshToken] = useState(0);
  const refreshTabs = useCallback(() => setRefreshToken((n) => n + 1), []);

  /**
   * Waits for newly written records to appear in the search index, then tells
   * the tabs to re-read.
   *
   * The write path and the read path are different stores: a shipment is
   * created against the stock service and only reaches the index 30-60 seconds
   * later (§4.1). Refreshing the moment the write returns therefore re-reads a
   * list that provably cannot contain the new rows yet, which is what made a
   * 97-record shipment look like it had not happened until a manual refresh.
   *
   * Refreshes either way: if the index has not caught up within the poll's
   * timeout, a stale list is still better than none, and the user is told.
   */
  const awaitIndexThenRefresh = useCallback(
    (ids) => {
      if (!ids || !ids.length) {
        // Nothing to wait for, so fall back to asking again shortly.
        setTimeout(refreshTabs, 2000);
        return;
      }
      waitForRecords(ids, (rows) => ids.every((id) => rows.some((row) => row.id === id)))
        .then((seen) => {
          refreshTabs();
          if (!seen) {
            setShowToast({
              key: "warning",
              label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_SHIPMENT_SYNC_TIMEOUT),
            });
          }
        })
        .catch(() => refreshTabs());
    },
    [waitForRecords, refreshTabs, t]
  );

  // Store original sheet data and clientRef mapping for result sheet generation
  const originalSheetDataRef = useRef(null);
  const clientRefToRowIndexRef = useRef({});

  // On mount or campaign recovery, restore sheet data from sessionStorage
  useEffect(() => {
    if (isRecovered) {
      const saved = loadSheetFromSession(sheetSessionKey);
      if (saved) {
        originalSheetDataRef.current = saved.sheetData;
        clientRefToRowIndexRef.current = saved.clientRefToRowIndex;
      }
    }
  }, [isRecovered, sheetSessionKey]);

  // When campaignNumber changes while the component stays mounted, abort any in-flight
  // batch and clear the sheet refs so the new campaign starts clean
  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    abortBatchProcessing();
    originalSheetDataRef.current = null;
    clientRefToRowIndexRef.current = {};
  }, [campaignNumber]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- beforeunload warning: prevent accidental refresh/tab close during processing ---
  useEffect(() => {
    if (!isProcessing) return;
    const handler = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isProcessing]);

  // --- Back/forward navigation warning during processing ---
  // Uses popstate since this app uses legacy BrowserRouter (useBlocker requires data router)
  useEffect(() => {
    if (!isProcessing) return;

    // Push a duplicate entry so pressing back triggers popstate instead of leaving
    window.history.pushState(null, "", window.location.href);

    const handler = () => {
      const confirmed = window.confirm(t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_LEAVE_WARNING));
      if (!confirmed) {
        // User chose to stay — re-push so back button can be caught again
        window.history.pushState(null, "", window.location.href);
      }
      // If confirmed, the browser navigates away naturally
    };

    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, [isProcessing, t]);

  // Abort batch processing on unmount
  useEffect(() => {
    return () => {
      abortBatchProcessing();
    };
  }, [abortBatchProcessing]);

  // Handle batch completion — refetch stock data on success
  useEffect(() => {
    if (!isComplete || !batchResult) return;
    // Don't show toasts for recovered data (user already saw it before refresh)
    if (isRecovered) return;

    if (batchResult === "success") {
      setShowToast({ key: "success", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_UPLOAD_SUCCESS) });
      // The write has landed; the search index trails it by 30-60s (§4.1).
      // Wait for the records to appear before telling the tabs to re-read,
      // instead of refreshing immediately into a list that cannot show them yet.
      awaitIndexThenRefresh(batchCreatedIds);
    } else if (batchResult === "partial_failure") {
      setShowToast({
        key: "warning",
        label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_PARTIAL_FAILURE_TOAST, {
          succeeded: batchStatus.totalRecords - batchStatus.failedRecords,
          total: batchStatus.totalRecords,
          failed: batchStatus.failedRecords,
        }),
      });
      awaitIndexThenRefresh(batchCreatedIds);
    } else if (batchResult === "all_failed") {
      setShowToast({ key: "error", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_ALL_FAILED_TOAST) });
    }
  }, [isComplete, batchResult]);

  // Called by NewShipmentPopup after validation passes
  const handleBatchStart = useCallback(({ stockPayload, sheetData, clientRefToRowIndex }) => {
    originalSheetDataRef.current = sheetData;
    clientRefToRowIndexRef.current = clientRefToRowIndex;

    // Persist sheet data to sessionStorage for recovery
    saveSheetToSession(sheetSessionKey, sheetData, clientRefToRowIndex);

    // Close popup, start batch processing in background
    setShowNewShipmentPopup(false);
    processBatches(stockPayload);
  }, [processBatches, sheetSessionKey]);

  // Clear both session stores on reset
  const handleReset = useCallback(() => {
    resetBatchState();
    clearSheetSession(sheetSessionKey);
    originalSheetDataRef.current = null;
    clientRefToRowIndexRef.current = {};
  }, [resetBatchState, sheetSessionKey]);

  // Download result sheet with SUCCESS/CREATION_FAILED per row
  const downloadResultSheet = useCallback(async () => {
    const sheetData = originalSheetDataRef.current;
    const clientRefToRowIndex = clientRefToRowIndexRef.current;
    if (!sheetData) {
      setShowToast({ key: "error", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_NO_SHIPMENT_DATA) });
      return;
    }

    const XLSX = (await import("xlsx")).default;
    const { headers, dataRows, variantIdRow } = sheetData;

    const failedClientRefIds = new Set(batchFailedRecords.map((f) => f.stockRecord.clientReferenceId));

    const failedRowIndices = new Set();
    Object.entries(clientRefToRowIndex).forEach(([clientRefId, rowIndex]) => {
      if (failedClientRefIds.has(clientRefId)) {
        failedRowIndices.add(rowIndex);
      }
    });

    const newHeaders = [...headers, "CREATION_STATUS"];
    const newVariantIdRow = [...variantIdRow, ""];
    const newDataRows = dataRows.map((row, idx) => {
      const paddedRow = [...row];
      while (paddedRow.length < headers.length) {
        paddedRow.push("");
      }
      const hasRecords = Object.values(clientRefToRowIndex).includes(idx);
      let status;
      if (!hasRecords) {
        status = "SKIPPED";
      } else if (failedRowIndices.has(idx)) {
        status = "CREATION_FAILED";
      } else {
        status = "SUCCESS";
      }
      return [...paddedRow, status];
    });

    const wsData = [newHeaders, newVariantIdRow, ...newDataRows];
    const ws = XLSX.utils.aoa_to_sheet(wsData);
    ws["!cols"] = newHeaders.map(() => ({ wch: 30 }));
    ws["!rows"] = [null, { hidden: true }];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Stock Data");

    XLSX.writeFile(wb, `Shipment_Result_${campaignNumber || "campaign"}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }, [batchFailedRecords, campaignNumber, t]);

  const hasBatchActivity = isProcessing || isComplete;

  const effectiveDateRange = useMemo(() => {
    const now = new Date();
    const fallbackStart = campaignCreatedDate || new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
    const fallbackEnd = campaignEndDate && now < campaignEndDate ? now : (campaignEndDate || now);

    if (dateRange.preset === "cumulative") {
      return { startDate: fallbackStart, endDate: fallbackEnd, preset: "cumulative" };
    }
    if (dateRange.preset === "today") {
      return { ...dateRange };
    }
    return {
      ...dateRange,
      startDate: dateRange.startDate || fallbackStart,
      endDate: dateRange.endDate || fallbackEnd,
    };
  }, [dateRange, campaignCreatedDate, campaignEndDate]);

  // Stock IDs the user has just accepted or rejected.
  //
  // The pending list reads from the search index, which catches up a few seconds
  // after the write. Until then it still reports the record as pending, so the
  // row stays on screen and can be actioned a second time — and that second write
  // overwrites the first. Keeping the IDs here lets the tab hide those rows at once.
  //
  // This lives in the dashboard, not in the tab, because the tab unmounts on every
  // tab switch and would forget them.
  const [actionedStockIds, setActionedStockIds] = useState(() => new Set());

  const markStockActioned = useCallback((stockId) => {
    if (!stockId) return;
    setActionedStockIds((prev) => {
      if (prev.has(stockId)) return prev;
      const next = new Set(prev);
      next.add(stockId);
      return next;
    });
  }, []);

  // Forget an ID once the index confirms the record is settled, so the server is
  // the source of truth again. Only a confirmed non-pending status clears it — a
  // record briefly missing from a response stays hidden, so a row the user has
  // already actioned never flashes back. Returning `prev` avoids a re-render.
  //
  // The Pending Returns tab drives this: it is the only screen that loads the
  // pending records, and under cursor paging (contract §3.1) the dashboard no
  // longer holds every record to scan. The tab calls this with the IDs its
  // current page reports as settled.
  const clearActionedStockIds = useCallback((settledIds) => {
    if (!settledIds || !settledIds.length) return;
    setActionedStockIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      settledIds.forEach((id) => {
        if (id) next.delete(id);
      });
      return next.size === prev.size ? prev : next;
    });
  }, []);

  const {
    totalManagers,
    syncedManagers,
    syncRate,
    hasFailed: syncFailed,
    isLoading: syncLoading,
  } = useWarehouseManagerSync({
    enabled: useKibanaFlag,
    dateRange: effectiveDateRange,
    campaignNumber,
  });

  /**
   * The Data Sync card's figures.
   *
   * These used to have a second source: every stock record in the campaign was
   * loaded and the distinct facilities counted. That fallback was not worth the
   * call it cost. It set totalFacilities and syncedFacilities to the same
   * number and syncRate to a hardcoded 0, so it always read "N of N synced, 0%"
   * — a figure that says nothing and is wrong twice. useWarehouseManagerSync
   * asks the server for the real counts, so it is now the only source, and when
   * it has nothing the card says so rather than showing an invented pair.
   *
   * Three cases, kept apart:
   *   failed        -> card shows dashes
   *   nothing yet   -> no card
   *   real counts   -> card shows them
   *
   * Mixing the first into the others makes a failure look like a measurement.
   */
  const enrichedStockSummary = useMemo(() => {
    let dataSyncStats = null;
    if (syncFailed) {
      dataSyncStats = { totalFacilities: null, syncedFacilities: null, syncRate: null, failed: true };
    } else if (!syncLoading) {
      // §4.3: when both counts are 0, show 0. Hiding the card instead would
      // leave the user unable to tell "none synced" from "did not load".
      dataSyncStats = { totalFacilities: totalManagers, syncedFacilities: syncedManagers, syncRate };
    }
    return { commoditySummaries: [], dataSyncStats };
  }, [syncLoading, syncFailed, totalManagers, syncedManagers, syncRate]);

  const handleDateRangeSelect = (name, { startDate, endDate }) => {
    setDateRange({
      startDate: startDate ? new Date(startDate) : null,
      endDate: endDate ? new Date(endDate) : null,
      preset: "custom",
    });
  };

  const datePresetOptions = [
    { code: "custom", name: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CUSTOM_DATE_RANGE) },
    { code: "today", name: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TODAY) },
    { code: "cumulative", name: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CUMULATIVE) },
  ];

  const handlePresetSelect = (code) => {
    const now = new Date();
    const fallbackStart = campaignCreatedDate || new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
    const fallbackEnd = campaignEndDate && now < campaignEndDate ? now : (campaignEndDate || now);

    if (code === "today") {
      const startOfDay = new Date(now);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(now);
      endOfDay.setHours(23, 59, 59, 999);
      setDateRange({ startDate: startOfDay, endDate: endOfDay, preset: "today" });
    } else if (code === "cumulative") {
      setDateRange({ startDate: fallbackStart, endDate: fallbackEnd, preset: "cumulative" });
    } else {
      setDateRange((prev) => ({
        startDate: prev.startDate || fallbackStart,
        endDate: prev.endDate || fallbackEnd,
        preset: "custom",
      }));
    }
  };

  const tabs = [
    { key: "transaction", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TRANSACTION_SUMMARY) },
    { key: "stock", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_SUMMARY) },
    { key: "pending", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_PENDING_TRANSACTIONS) },
  ];

  if (campaignIdLoading || hierarchyLoading) {
    return <Loader page={true} variant={"PageLoader"} />;
  }

  const statusText = resolveStatusText(t, batchStatus.statusKey, batchStatus.statusParams);

  return (
    <div className="cm-dashboard">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <HeaderComponent className="cm-header">
          {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_COMMODITY_MANAGEMENT_MODULE)}{" "}
          <span className="cm-header-tenant">({tenantName})</span>
        </HeaderComponent>
        {!isCompleted && (
          <Button
            type="button"
            variation="secondary"
            label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_NEW_SHIPMENT)}
            icon="AddIcon"
            onClick={() => setShowNewShipmentPopup(true)}
            isDisabled={isProcessing}
          />
        )}
      </div>

      {/* Inline Batch Processing Status Card */}
      {hasBatchActivity && (
        <Card style={{ marginBottom: "1rem", padding: "1.5rem" }}>
          {isProcessing && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.5rem" }}>
                <span style={{ fontWeight: "600", fontSize: "1rem" }}>{statusText}</span>
                <span style={{ fontSize: "0.875rem", color: "#505A5F" }}>
                  {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_PROGRESS_LABEL, { current: batchStatus.currentBatch, total: batchStatus.total })}
                </span>
              </div>
              <div style={{ width: "100%", backgroundColor: "#D6D5D4", borderRadius: "4px", height: "8px", marginBottom: "0.75rem" }}>
                <div
                  style={{
                    width: `${batchStatus.total > 0 ? (batchStatus.completed / batchStatus.total) * 100 : 0}%`,
                    backgroundColor: "#F47738",
                    height: "8px",
                    borderRadius: "4px",
                    transition: "width 0.3s ease",
                  }}
                />
              </div>
              <p style={{ fontSize: "0.875rem", color: "#505A5F" }}>
                {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_RECORDS_STATUS, {
                  processed: batchStatus.processedRecords,
                  total: batchStatus.totalRecords,
                  failed: batchStatus.failedRecords,
                })}
              </p>
            </div>
          )}
          {isComplete && batchResult === "success" && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <p style={{ color: "#00703C", fontWeight: "600" }}>
                {isRecovered && <span style={{ marginRight: "0.5rem", color: "#505A5F", fontWeight: "400" }}>{t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_RECOVERED_LABEL)}</span>}
                {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_SUCCESS_MSG, { total: batchStatus.totalRecords })}
              </p>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <Button
                  label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_DOWNLOAD_RESULT_SHEET)}
                  variation="secondary"
                  type="button"
                  icon="FileDownload"
                  onClick={downloadResultSheet}
                />
                <Button
                  label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CLOSE)}
                  variation="secondary"
                  type="button"
                  onClick={handleReset}
                />
              </div>
            </div>
          )}
          {isComplete && batchResult === "partial_failure" && (
            <div>
              <p style={{ color: "#B4762B", fontWeight: "600", marginBottom: "0.75rem" }}>
                {isRecovered && <span style={{ marginRight: "0.5rem", color: "#505A5F", fontWeight: "400" }}>{t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_RECOVERED_LABEL)}</span>}
                {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_PARTIAL_FAILURE_MSG, { failed: batchStatus.failedRecords, total: batchStatus.totalRecords })}
              </p>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <Button
                  label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_DOWNLOAD_RESULT_SHEET)}
                  variation="primary"
                  type="button"
                  icon="FileDownload"
                  onClick={downloadResultSheet}
                />
                <Button
                  label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CLOSE)}
                  variation="secondary"
                  type="button"
                  onClick={handleReset}
                />
              </div>
            </div>
          )}
          {isComplete && batchResult === "all_failed" && (
            <div>
              <p style={{ color: "#D4351C", fontWeight: "600", marginBottom: "0.75rem" }}>
                {isRecovered && <span style={{ marginRight: "0.5rem", color: "#505A5F", fontWeight: "400" }}>{t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_RECOVERED_LABEL)}</span>}
                {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_ALL_FAILED_MSG, { total: batchStatus.totalRecords })}
              </p>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <Button
                  label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_DOWNLOAD_RESULT_SHEET)}
                  variation="primary"
                  type="button"
                  icon="FileDownload"
                  onClick={downloadResultSheet}
                />
                <Button
                  label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CLOSE)}
                  variation="secondary"
                  type="button"
                  onClick={handleReset}
                />
              </div>
            </div>
          )}
          {/* Recovered mid-processing state: batch was interrupted, show last known progress */}
          {isRecovered && !isComplete && !isProcessing && batchStatus.completed > 0 && (
            <div>
              <p style={{ color: "#B4762B", fontWeight: "600", marginBottom: "0.5rem" }}>
                {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_INTERRUPTED_MSG)}
              </p>
              <p style={{ fontSize: "0.875rem", color: "#505A5F", marginBottom: "0.75rem" }}>
                {t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_BATCH_INTERRUPTED_DETAIL, {
                  completed: batchStatus.completed,
                  total: batchStatus.total,
                  processed: batchStatus.processedRecords,
                  totalRecords: batchStatus.totalRecords,
                })}
              </p>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                {originalSheetDataRef.current && (
                  <Button
                    label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_DOWNLOAD_RESULT_SHEET)}
                    variation="primary"
                    type="button"
                    icon="FileDownload"
                    onClick={downloadResultSheet}
                  />
                )}
                <Button
                  label={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_DISMISS)}
                  variation="secondary"
                  type="button"
                  onClick={handleReset}
                />
              </div>
            </div>
          )}
        </Card>
      )}

      <div className="cm-date-section">
        <LabelFieldPair vertical={true} removeMargin={true}>
          <label className="label-styles cm-date-label">{t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_DATE_RANGE)}</label>
          <DateRangePicker
            t={t}
            formData={{
              dateRange: {
                startDate: effectiveDateRange.startDate,
                endDate: effectiveDateRange.endDate,
              },
            }}
            onSelect={handleDateRangeSelect}
            props={{ name: "dateRange" }}
            minDate={campaignCreatedDate}
            maxDate={campaignEndDate}
          />
        </LabelFieldPair>
        <Toggle
          options={datePresetOptions}
          optionsKey="name"
          selectedOption={dateRange.preset}
          onSelect={handlePresetSelect}
          style={{}}
        />
      </div>

      <div className="digit-dss-switch-tabs" style={{width:"100%"}}>
        <div className="digit-dss-switch-tab-wrapper">
          {tabs.map((tab) => (
            <div
              key={tab.key}
              className={
                activeTab === tab.key
                  ? "digit-dss-switch-tab-selected"
                  : "digit-dss-switch-tab-unselected"
              }
              onClick={() => {
                // No refetch here any more. Each tab owns its own query and
                // react-query decides whether its data is stale; forcing a
                // round trip on every tab click existed only because all three
                // tabs shared one array that any of them could have dirtied.
                setActiveTab(tab.key);
              }}
            >
              {tab.label}
            </div>
          ))}
        </div>
      </div>

      {activeTab === "transaction" && (
        // Migrated to the API contract: fetches its own tiles (§3.2) and page
        // (§3.1) rather than counting and filtering a shared array of every
        // record in the campaign. stockSummary carries only the
        // warehouse-manager sync figures now, which come from their own query.
        <TransactionSummaryTab
          refreshToken={refreshToken}
          campaignNumber={campaignNumber}
          dateRange={effectiveDateRange}
          stockSummary={enrichedStockSummary}
          tenantId={tenantId}
          campaignId={campaignId}
          projectId={projectId}
          userBoundary={userBoundary}
          userBoundaries={userBoundaries}
          isTopLevel={isTopLevel}
        />
      )}
      {activeTab === "stock" && (
        // Migrated to the API contract: §3.3 for the commodity cards and the
        // shipment stock check, §3.1 for the Transaction List, §3.4 for the
        // Stock Summary List. stockSummary stays for the warehouse-manager sync
        // card, which is a different data source.
        <StockSummaryTab
          refreshToken={refreshToken}
          stockSummary={enrichedStockSummary}
          dateRange={effectiveDateRange}
          tenantId={tenantId}
          campaignId={campaignId}
          campaignNumber={campaignNumber}
          projectId={projectId}
          isCompleted={isCompleted}
          userBoundary={userBoundary}
          userBoundaries={userBoundaries}
          isTopLevel={isTopLevel}
          sortedHierarchy={sortedHierarchy}
        />
      )}
      {activeTab === "pending" && (
        // Migrated to the API contract: fetches its own page via §3.1 rather
        // than filtering a shared array of every record in the campaign.
        <PendingTransactionsTab
          refreshToken={refreshToken}
          campaignNumber={campaignNumber}
          tenantId={tenantId}
          campaignId={campaignId}
          projectId={projectId}
          userBoundary={userBoundary}
          isTopLevel={isTopLevel}
          actionedStockIds={actionedStockIds}
          onStockActioned={markStockActioned}
          onStockSettled={clearActionedStockIds}
        />
      )}

      {showNewShipmentPopup && (
        <NewShipmentPopup
          campaignNumber={campaignNumber}
          campaignId={campaignId}
          tenantId={tenantId}
          projectId={projectId}
          userBoundary={userBoundary}
          isTopLevel={isTopLevel}
          onClose={() => setShowNewShipmentPopup(false)}
          onSuccess={(createdIds) => {
            setShowNewShipmentPopup(false);
            setShowToast({ key: "success", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STOCK_UPLOAD_SUCCESS) });
            awaitIndexThenRefresh(createdIds);
          }}
          onBatchStart={handleBatchStart}
        />
      )}

      {showToast && (
        <Toast
          label={showToast.label}
          type={showToast.key === "error" ? "error" : showToast.key === "warning" ? "warning" : "success"}
          isDleteBtn={true}
          onClose={() => setShowToast(null)}
          transitionTime={5000}
        />
      )}
    </div>
  );
};

export default CommodityDashboard;
