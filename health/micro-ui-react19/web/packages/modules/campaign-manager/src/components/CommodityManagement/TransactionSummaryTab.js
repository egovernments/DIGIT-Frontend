import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Loader, Button, Toast, Tag } from "@egovernments/digit-ui-components";
import DataSyncCard from "./DataSyncCard";
import SummaryCard from "./SummaryCard";
import ReusableTableWrapper from "./ReusableTableWrapper";
import UserDetails from "./UserDetails";
import CommodityDataState from "./CommodityDataState";
import GenericChart from "./GenericChart";
import getProjectServiceUrl from "../../utils/getProjectServiceUrl";
import { I18N_KEYS } from "../../utils/i18nKeyConstants";
import usePaginatedSearch from "../../hooks/usePaginatedSearch";
import useStockRecords from "../../hooks/useStockRecords";
import useTransactionCounts from "../../hooks/useTransactionCounts";
import useCommodityExport from "../../hooks/useCommodityExport";
import { SORT_FIELDS, buildRangeFilters, resolveTransactionName, clampSearchText } from "../../utils/commodityApi";

/** §5 — do not send a search on every keystroke. */
const SEARCH_DEBOUNCE_MS = 400;

/** Shown in a tile whose figure could not be loaded. Never a 0 (§2.4). */
const NO_FIGURE = "—";

/**
 * Column key -> §3.1 sort field.
 *
 * Only the columns backed by a single stored field appear here. The rest cannot
 * be sorted correctly server-side and stay `sortable: false`, which is what they
 * already were:
 *
 *   sentFrom / sentTo   derived from stockEntryType and eventType, so one raw
 *                       field is the sender on some rows and the receiver on
 *                       others. Sorting by either would interleave directions.
 *   status              displayed as a label combining stockEntryType and
 *                       status ("Return Rejected"), so sorting the raw status
 *                       would not match the order on screen.
 *   transactionType     derived the same way.
 *   commodity           displayed from the product-variant lookup, which can
 *                       differ from the record's own productName.
 *   createdBy           `Data.nameOfUser.keyword` would sort it, but rows that
 *                       only carry a login name sort last in BOTH directions.
 *                       Left off until product signs that off.
 */
const SORT_FIELD_BY_COLUMN = {
  creationDate: SORT_FIELDS.createdTime,
  quantity: SORT_FIELDS.quantity,
};

const transformStock = (stock, facilityNameMap = {}, productNameMap = {}) => {
  const getFieldValue = (fieldKey) => {
    const field = stock?.additionalFields?.fields?.find(
      (f) => f.key === fieldKey,
    );
    return field?.value || "N/A";
  };

  const productName = productNameMap[stock?.productVariantId] || getFieldValue("productName");
  const quantity = stock?.quantity || 0;
  const quantitySent = getFieldValue("quantitySent");
  const quantityReceived = getFieldValue("quantityReceived");

  // Build commodity string
  const commodity =
    productName !== "N/A" ? productName : "N/A";

  // Derive display status from stockEntryType + status
  const stockEntryType = stock?.stockEntryType || "";
  const rawStatus = stock?.status || "";
  let status = "N/A";
  if (stockEntryType === "ISSUED") {
    if (rawStatus === "ACCEPTED") status = "Completed";
    else if (rawStatus === "REJECTED") status = "Rejected";
    else status = "In-Transit"; // IN_TRANSIT or unset
  } else if (stockEntryType === "RETURNED") {
    if (rawStatus === "ACCEPTED") status = "Returned";
    else if (rawStatus === "REJECTED") status = "Return Rejected";
    else status = "Return Initiated"; // IN_TRANSIT or unset
  } else if (stockEntryType === "RECEIPT" || stockEntryType === "EXCESS" || stockEntryType === "LESS") {
    status = "Received";
  } else if (rawStatus === "LOST") {
    // §3.1: entry type LOSS carries status LOST, DAMAGED carries DAMAGED.
    // Keyed on the status rather than the entry type, because that is the
    // field the contract names. Fixed words by agreement with the backend
    // team: no localisation key, so nothing has to be seeded for them.
    status = "Lost";
  } else if (rawStatus === "DAMAGED") {
    status = "Damaged";
  }

  // Transaction type: RETURNED → "Reverse - Logistics", everything else → "Logistics"
  const txType =
    stockEntryType === "RETURNED" ? "Reverse - Logistics" : "Logistics";

  const trn = stock?.id || "N/A";

  // Format creation date
  const createdTime = stock?.auditDetails?.createdTime;
  const creationDate = createdTime
    ? new Date(createdTime).toLocaleString("en-US", {
        year: "numeric",
        month: "long",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
      })
    : "N/A";

  return {
    trn,
    creationDate,
    createdTime,
    // No facilities[] on this list, so fall back to the name on the record.
    sentFrom: resolveTransactionName(facilityNameMap[stock?.senderId], stock?.senderName, stock?.senderId),
    sentTo: resolveTransactionName(facilityNameMap[stock?.receiverId], stock?.receiverName, stock?.receiverId),
    senderId: stock?.senderId || "",
    receiverId: stock?.receiverId || "",
    nameOfUser: stock?.nameOfUser || "",
    userName: stock?.userName || "",
    createdBy: stock?.auditDetails?.createdBy || "N/A",
    status,
    commodity,
    transactionType: txType,
    rawTransactionType: stock?.transactionType || "N/A",
    productName,
    quantity,
    quantitySent: quantitySent !== "N/A" ? parseInt(quantitySent) || 0 : 0,
    quantityReceived:
      quantityReceived !== "N/A" ? parseInt(quantityReceived) || 0 : 0,
  };
};

const TransactionSummaryTab = ({ campaignNumber, dateRange, refreshToken, stockSummary, tenantId, campaignId, projectId, userBoundary, userBoundaries, isTopLevel }) => {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [showToast, setShowToast] = useState(null);
  const fullPageRef = useRef();

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Fetch project facilities using the selected project (passed from CommodityDashboard)
  const projectFacilityCriteria = useMemo(() => ({
    url: `${getProjectServiceUrl()}/facility/v1/_search`,
    params: { tenantId },
    body: { ProjectFacility: { projectId: [projectId] } },
    dataKey: "ProjectFacilities",
    config: {
      enabled: !!projectId && !!tenantId,
      select: (data) => {
        const ids = new Set();
        (data?.ProjectFacilities || []).forEach(pf => {
          if (pf.facilityId) ids.add(pf.facilityId);
        });
        return ids;
      },
    },
  }), [tenantId, projectId]);
  const { data: projectFacilityIds = new Set(), isLoading: projectFacilitiesLoading } = usePaginatedSearch(projectFacilityCriteria);

  /**
   * §3.1 — the facility scope the browser used to apply after loading every
   * record. Role ANY keeps the old rule exactly: a transaction counts if this
   * project's facility is on either end of it.
   *
   * A user whose project has no facilities saw nothing here before, because the
   * local filter returned false for every row. That is preserved by not running
   * the query at all. An empty id list is not an option either way: the server
   * refuses it with 400 INVALID_FACILITY_FILTER, precisely so it can never be
   * mistaken for "no restriction" and answered with the whole campaign.
   */
  const facilityFilter = useMemo(() => {
    if (projectFacilityIds.size === 0) return undefined;
    return { facilityIds: [...projectFacilityIds], role: "ANY" };
  }, [projectFacilityIds]);

  const hasFacilityScope = projectFacilityIds.size > 0;

  /**
   * §2.3 — dates filter on Data.createdTime through rangeFilters. requestDate
   * does not filter stock data. A cumulative view sends no date bound at all.
   */
  const rangeFilters = useMemo(
    () =>
      buildRangeFilters(
        dateRange && dateRange.preset === "cumulative" ? "cumulative" : "window",
        dateRange
      ),
    [dateRange]
  );

  const [sort, setSort] = useState({ field: SORT_FIELDS.createdTime, order: "desc" });

  const handleSortChange = useCallback((columnKey, direction) => {
    const field = SORT_FIELD_BY_COLUMN[columnKey];
    // A column with no backing field must not silently sort one page only.
    if (!field) return;
    setSort({ field, order: direction === "desc" ? "desc" : "asc" });
  }, []);

  /**
   * §3.2 — the four tiles, counted by the server over the whole campaign.
   *
   * A separate call from the list, and deliberately without searchText: the
   * tiles are campaign totals and should not move while the user searches the
   * list beneath them.
   */
  const {
    counts,
    hasFailed: countsFailed,
    isLoading: countsLoading,
    refetch: refetchCounts,
  } = useTransactionCounts({
    campaignNumber,
    tenantId,
    rangeFilters,
    facilityFilter,
    enabled: !projectFacilitiesLoading && hasFacilityScope,
  });

  const {
    records,
    total,
    pageIndex,
    canNext,
    canPrev,
    goNext,
    goPrev,
    goFirst,
    failure,
    errorCode,
    hasFailed,
    isLoading: recordsLoading,
    isFetching,
    refetch: refetchRecords,
  } = useStockRecords({
    campaignNumber,
    tenantId,
    queryName: "commodityTransactionList",
    pageSize,
    sort,
    rangeFilters,
    facilityFilter,
    searchText: debouncedSearch,
    // Waiting for the facility scope: calling first would briefly show every
    // facility's transactions before narrowing to this project's.
    enabled: !projectFacilitiesLoading && hasFacilityScope,
  });

  // §5 — walks the cursor to the end so an export covers the whole list.
  const { exportRecords, isExporting, progress: exportProgress } = useCommodityExport({
    campaignNumber,
    tenantId,
  });

  // §4.3 — look up names only for what is on this page, not the whole campaign.
  const { facilityIds, productVariantIds } = useMemo(() => {
    const fIds = new Set();
    const pvIds = new Set();
    records.forEach(stock => {
      if (stock.senderId) fIds.add(stock.senderId);
      if (stock.receiverId) fIds.add(stock.receiverId);
      if (stock.productVariantId) pvIds.add(stock.productVariantId);
    });
    return { facilityIds: [...fIds], productVariantIds: [...pvIds] };
  }, [records]);

  // Fetch facility details by IDs and build name lookup map
  const facilitySearchCriteria = useMemo(() => ({
    url: `/facility/v1/_search`,
    params: { tenantId },
    body: { Facility: { id: facilityIds } },
    dataKey: "Facilities",
    config: {
      enabled: !!facilityIds.length && !!tenantId,
      select: (data) => {
        const nameMap = {};
        const boundaryMap = {};
        (data?.Facilities || []).forEach(f => {
          if (f.id) {
            nameMap[f.id] = f.name || f.id;
            boundaryMap[f.id] = f.address?.locality?.code || "";
          }
        });
        // Disambiguate duplicate facility names by appending short ID suffix
        const nameCount = {};
        Object.values(nameMap).forEach(name => {
          nameCount[name] = (nameCount[name] || 0) + 1;
        });
        Object.entries(nameMap).forEach(([id, name]) => {
          if (nameCount[name] > 1) {
            const shortId = id.split("-").pop();
            nameMap[id] = `${name} (${shortId})`;
          }
        });
        return { nameMap, boundaryMap };
      },
    },
  }), [tenantId, facilityIds]);
  const { data: facilityMaps, isLoading: facilitiesLoading } = usePaginatedSearch(facilitySearchCriteria);
  const facilityNameMap = facilityMaps?.nameMap || {};

  // Fetch product variants
  const variantSearchCriteria = useMemo(() => ({
    url: `/product/variant/v1/_search`,
    params: { tenantId, limit: productVariantIds.length || 10, offset: 0 },
    body: { ProductVariant: { id: productVariantIds } },
    config: {
      enabled: !!productVariantIds.length && !!tenantId,
      select: (data) => data?.ProductVariant || [],
    },
  }), [tenantId, productVariantIds]);
  const { data: productVariants = [], isLoading: variantsLoading } = Digit.Hooks.useCustomAPIHook(variantSearchCriteria);

  // Fetch products by productIds from variants
  const productIds = useMemo(() => {
    return [...new Set(productVariants.map(v => v.productId).filter(Boolean))];
  }, [productVariants]);
  const productSearchCriteria = useMemo(() => ({
    url: `/product/v1/_search`,
    params: { tenantId, limit: productIds.length || 10, offset: 0 },
    body: { Product: { id: productIds } },
    config: {
      enabled: !!productIds.length && !!tenantId,
      select: (data) => data?.Product || [],
    },
  }), [tenantId, productIds]);
  const { data: products = [], isLoading: productsLoading } = Digit.Hooks.useCustomAPIHook(productSearchCriteria);

  // Build product name map: variantId -> "ProductName - Variation"
  const productNameMap = useMemo(() => {
    const map = {};
    productVariants.forEach(variant => {
      const product = products.find(p => p.id === variant.productId);
      const name = product?.name || "";
      const variation = variant?.variation || "";
      map[variant.id] = name && variation ? `${name} - ${variation}` : name || variation || variant.sku || variant.id;
    });
    return map;
  }, [productVariants, products]);

  /**
   * Shapes the current page for display. The facility scope now comes from
   * `facilityFilter` and the order from the `sort` sent with the request, so
   * neither is reapplied here — re-sorting would only reorder one page against
   * itself and hide the fact that sorting is campaign-wide.
   */
  const tableData = useMemo(() => {
    if (!records.length) return [];
    return records.map(stock => transformStock(stock, facilityNameMap, productNameMap));
  }, [records, facilityNameMap, productNameMap]);

  /**
   * §3.2 tile figures.
   *
   * These used to be counted from the loaded array, which meant that past the
   * 10,000-record ceiling they silently reported a fraction of the campaign.
   * The server counts them now, over everything the filters match.
   *
   * `total` can exceed the sum of the other four: DAMAGED and LOSS records are
   * counted in the total only.
   */
  const summaryStats = useMemo(() => {
    if (countsFailed || !counts) {
      return { total: NO_FIGURE, completed: NO_FIGURE, pending: NO_FIGURE, returned: NO_FIGURE };
    }
    return {
      total: counts.total || 0,
      completed: counts.completed || 0,
      pending: counts.pending || 0,
      returned: counts.returned || 0,
    };
  }, [counts, countsFailed]);

  // The lookup calls cover the current page only, so they no longer gate first
  // paint on the whole campaign.
  /**
   * The dashboard bumps this when a write lands, after waiting for the search
   * index to show it. Skipped on first render: the queries have just run.
   */
  const firstRefreshRef = useRef(true);
  useEffect(() => {
    if (firstRefreshRef.current) {
      firstRefreshRef.current = false;
      return;
    }
    refetchRecords();
    refetchCounts();
  }, [refreshToken]);

  const isLoading =
    recordsLoading ||
    countsLoading ||
    facilitiesLoading ||
    variantsLoading ||
    productsLoading ||
    projectFacilitiesLoading;

  const { dataSyncStats: syncStats } = stockSummary || {};
  // If the sync counts failed to load, show a dash. Showing 0 would look
  // like a real count of zero.
  const syncFailed = !!(syncStats && syncStats.failed);
  const syncFigure = (value) =>
    syncFailed || typeof value !== "number" ? NO_FIGURE : value.toLocaleString();
  const dataSyncStats = {
    totalManagers: syncFigure(syncStats && syncStats.totalFacilities),
    syncedManagers: syncFigure(syncStats && syncStats.syncedFacilities),
    syncRate:
      syncFailed || typeof (syncStats && syncStats.syncRate) !== "number"
        ? NO_FIGURE
        : `${syncStats.syncRate}%`,
  };

  // Search is sent with the query now (§3.1), so it matches every record in the
  // campaign rather than only the ones this page happens to hold.

  /**
   * Exports every matching record (§5), not the page on screen.
   *
   * Walks the cursor to the end with the same filters, sort and search the
   * table is showing, so the file matches what the user is looking at. Writes
   * nothing if any page fails: a short file that looks complete is worse than
   * no file, because the user cannot tell the difference.
   */
  const handleExcelDownload = useCallback(async () => {
    try {
      const { cancelled, rows } = await exportRecords({
        sort,
        rangeFilters,
        facilityFilter,
        searchText: debouncedSearch,
      });
      if (cancelled) return;
      if (!rows.length) {
        setShowToast({ key: "info", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_NO_TRANSACTIONS_FOUND) });
        return;
      }
      const XLSX = require("xlsx");
      const exportData = rows
        .map((stock) => transformStock(stock, facilityNameMap, productNameMap))
        .map((row) => {
        const exportRow = {};
        columns.forEach((col) => {
          exportRow[col.label] =
            row[col.key] !== undefined && row[col.key] !== null
              ? String(row[col.key])
              : "N/A";
        });
        return exportRow;
      });
      const ws = XLSX.utils.json_to_sheet(exportData);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Transactions");
      const timestamp = new Date().toISOString().split("T")[0];
      XLSX.writeFile(wb, `transaction_summary_${timestamp}.xlsx`);
    } catch (error) {
      console.error("Error exporting transactions:", error);
      setShowToast({ key: "error", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_EXPORT_FAILED) });
    }
  }, [exportRecords, sort, rangeFilters, facilityFilter, debouncedSearch, facilityNameMap, productNameMap, columns, t]);

  // Share and download options - DSS pattern.
  //
  // Kept with handleExcelDownload for the footer described above: the PDF and
  // image paths still work off fullPageRef and are unaffected by the contract,
  // so only the Excel path is blocked on the §5 paginated export.
  const shareOptions = navigator.share
    ? [
        { code: "ES_DSS_SHARE_PDF", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_SHARE_PDF) },
        { code: "ES_DSS_SHARE_IMAGE", label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_SHARE_IMAGE) },
      ]
    : [
        {
          icon: "EmailIcon",
          code: "ES_DSS_SHARE_PDF_EMAIL",
          label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_SHARE_PDF),
        },
        {
          icon: "WhatsappIcon",
          code: "ES_DSS_SHARE_PDF_WHATSAPP",
          label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_SHARE_PDF),
        },
        {
          icon: "EmailIcon",
          code: "ES_DSS_SHARE_IMAGE_EMAIL",
          label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_SHARE_IMAGE),
        },
        {
          icon: "WhatsappIcon",
          code: "ES_DSS_SHARE_IMAGE_WHATSAPP",
          label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_SHARE_IMAGE),
        },
      ];

  // Download options - DSS pattern (Image, PDF, and Excel)
  const downloadOptions = [
    {
      icon: "ImageIcon",
      code: "ES_DSS_DOWNLOAD_IMAGE",
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_DOWNLOAD_IMAGE),
    },
    {
      icon: "PDFSvg",
      code: "ES_DSS_DOWNLOAD_PDF",
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_DOWNLOAD_PDF),
    },
    {
      icon: "FileDownload",
      code: "ES_DSS_DOWNLOAD_EXCEL",
      label: t(I18N_KEYS.COMMODITY_MANAGEMENT.ES_DSS_DOWNLOAD_EXCEL),
    },
  ];

  // Handle share/download action selection - DSS pattern
  const onActionSelect = useCallback(
    (item) => {
      const title = t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TRANSACTION_SUMMARY);
      switch (item?.code) {
        case "ES_DSS_DOWNLOAD_IMAGE":
          setTimeout(() => Digit.Download.Image(fullPageRef, title), 500);
          break;
        case "ES_DSS_DOWNLOAD_PDF":
          setTimeout(
            () => Digit.ShareFiles.PDF(tenantId, fullPageRef, title),
            500,
          );
          break;
        case "ES_DSS_DOWNLOAD_EXCEL":
          handleExcelDownload();
          break;
        case "ES_DSS_SHARE_PDF_EMAIL":
          setTimeout(
            () => Digit.ShareFiles.PDF(tenantId, fullPageRef, title, "mail"),
            500,
          );
          break;
        case "ES_DSS_SHARE_PDF_WHATSAPP":
          setTimeout(
            () =>
              Digit.ShareFiles.PDF(tenantId, fullPageRef, title, "whatsapp"),
            500,
          );
          break;
        case "ES_DSS_SHARE_IMAGE_EMAIL":
          setTimeout(
            () => Digit.ShareFiles.Image(tenantId, fullPageRef, title, "mail"),
            500,
          );
          break;
        case "ES_DSS_SHARE_IMAGE_WHATSAPP":
          setTimeout(
            () =>
              Digit.ShareFiles.Image(tenantId, fullPageRef, title, "whatsapp"),
            500,
          );
          break;
        case "ES_DSS_SHARE_PDF":
          setTimeout(
            () => Digit.ShareFiles.PDF(tenantId, fullPageRef, title),
            500,
          );
          break;
        case "ES_DSS_SHARE_IMAGE":
          setTimeout(
            () => Digit.ShareFiles.Image(tenantId, fullPageRef, title),
            500,
          );
          break;
      }
    },
    [tenantId, t, handleExcelDownload],
  );

  const columns = [
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TRN), key: "trn", grow: 1, minWidth: "120px", sortable: false },
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CREATION_DATE), key: "creationDate", sortKey: "createdTime", sortType: "numeric", grow: 1.5, minWidth: "200px", sortable: true },
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_SENT_FROM), key: "sentFrom", grow: 1, minWidth: "160px", sortable: false },
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_SENT_TO), key: "sentTo", grow: 1, minWidth: "160px", sortable: false },
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_CREATED_BY), key: "createdBy", grow: 1, sortable: false },
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_STATUS), key: "status", grow: 0.8, minWidth: "120px", sortable: false },
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_COMMODITY), key: "commodity", grow: 0.8, sortable: false },
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_QUANTITY), key: "quantity", sortType: "numeric", grow: 0.6, minWidth: "100px", sortable: true },
  { label: t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TRANSACTION_TYPE), key: "transactionType", grow: 1, sortable: false },
];

  const getStatusTagType = (status) => {
    const typeMap = {
      Completed: "success",
      Received: "success",
      Returned: "success",
      "In-Transit": "warning",
      "Return Initiated": "warning",
      Rejected: "error",
      "Return Rejected": "error",
      Lost: "error",
      Damaged: "error",
    };
    return typeMap[status] || "monochrome";
  };

  const customCellRenderer = {
    status: (row) => (
      <Tag label={row.status} type={getStatusTagType(row.status)} showIcon={false} stroke={false} />
    ),
    sentFrom: (row) => (
      <div>
        <div className="cm-cell-link">{row.sentFrom}</div>
        <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>{row.senderId}</div>
      </div>
    ),
    sentTo: (row) => (
      <div>
        <div className="cm-cell-link">{row.sentTo}</div>
        <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>{row.receiverId}</div>
      </div>
    ),
    createdBy: (row) => {
      const maskName = (name) => {
        if (!name) return "";
        if (name.length >= 4) return "****" + name.slice(-4);
        if (name.length >= 2) return "**" + name.slice(-2);
        return name;
      };

      const displayName = row?.nameOfUser || "";
      const loginName = row?.userName || "";

      if (displayName || loginName) {
        return (
          <div>
            <div>{displayName || maskName(loginName)}</div>
            {displayName && loginName && (
              <div style={{ fontSize: "0.75rem", color: "#505A5F" }}>{maskName(loginName)}</div>
            )}
          </div>
        );
      }

      const userId = row?.createdBy;
      if (userId && userId !== "N/A") {
        return (
          <UserDetails
            uuid={userId}
            style={{ fontSize: "inherit" }}
            iconSize="14px"
            tooltipPosition="top"
            showIcon={false}
          />
        );
      }

      return "N/A";
    },
    transactionType: (row) => (
      <Tag
        label={row.transactionType}
        type={row.transactionType === "Reverse - Logistics" ? "warning" : "success"}
        showIcon={false}
        stroke={false}
      />
    ),
  };

  const handleSearch = (e) => {
    const value = e.target.value;
    setSearchQuery(clampSearchText(value));
  };

  if (isLoading) {
    return <Loader page={true} variant={"PageLoader"} />;
  }

  // §3.1 paging is by cursor, so there is no page N to jump to and no last page
  // to seek: Previous, Next and a range are all that can be offered honestly.
  const cursorPagination = {
    pageIndex,
    pageSize,
    total,
    canNext,
    canPrev,
    onNext: goNext,
    onPrev: goPrev,
    onPageSizeChange: (next) => {
      setPageSize(next);
      goFirst();
    },
    onSortChange: handleSortChange,
    isFetching,
  };


  return (
    <div ref={fullPageRef}>
      {/* Data Sync Card */}
      <DataSyncCard
        items={[
          { label: "HCM_TOTAL_WAREHOUSE_MANAGERS", value: dataSyncStats.totalManagers },
          { label: "HCM_TOTAL_WH_MANAGERS_SYNCED", value: dataSyncStats.syncedManagers },
          { label: "HCM_SYNC_RATE", value: dataSyncStats.syncRate },
        ]}
      />

      {/* Transaction Summary Card — §3.2. On a failed count the tiles show a
          dash, never a 0: a refused query is not a campaign with no activity. */}
      <SummaryCard
        title="HCM_TRANSACTION_SUMMARY"
        items={[
          { label: "HCM_TOTAL_TRANSACTIONS", value: summaryStats.total },
          { label: "HCM_TOTAL_COMPLETED", value: summaryStats.completed },
          { label: "HCM_TOTAL_PENDING", value: summaryStats.pending },
          { label: "HCM_TOTAL_RETURNED", value: summaryStats.returned },
        ]}
      />


      <GenericChart
        header={t(I18N_KEYS.COMMODITY_MANAGEMENT.HCM_TRANSACTION_LIST)}
        showSearch={true}
        className={"digit-stock-transactions-summary-tab"}
        subHeader={""}
        onChange={handleSearch}
      >
        {/* §2.4: a refused query must never render as an empty table. Show the
            failure INSTEAD of the list, not alongside it. */}
        {hasFailed ? (
          <CommodityDataState failure={failure} errorCode={errorCode} onRetry={refetchRecords} />
        ) : (
          <ReusableTableWrapper
            data={tableData}
            columns={columns}
            isLoading={false}
            noDataMessage="HCM_NO_TRANSACTIONS_FOUND"
            pagination={true}
            paginationRowsPerPageOptions={[10, 20, 50, 100]}
            customCellRenderer={customCellRenderer}
            enableExcelDownload={false}
            excelFileName="transaction_summary"
            className=""
            headerClassName=""
            cursorPagination={cursorPagination}
          />
        )}
      </GenericChart>

      {showToast && (
        <Toast
          label={showToast?.label}
          type={showToast?.key === "error" ? "error" : "success"}
          isDleteBtn={true}
          onClose={() => setShowToast(null)}
          transitionTime={5000}
        />
      )}
    </div>
  );
};

export default TransactionSummaryTab;
